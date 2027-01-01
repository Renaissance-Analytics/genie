/**
 * AN AGENT'S APP MCP SERVERS WITH THE REAL CLI (Tynn #1033): what Claude Code and Codex make of what Genie hands them. In a test VM
 * only, against a stand-in for the model and stand-ins for the apps: nothing reaches a provider. Never on a person's machine.
 *
 *   node + tsx: app-mcp-1033.live.ts claude|codex <cli package dir> <out dir>
 *
 * Each row is one session of one agent, started with what Genie's own builders make of its record (`appMcpServersFor`, and for Codex
 * `codexGiven`). Read from the other side: the tools the model was offered, and the calls that reached the app. The first row is the
 * control: the tools ARE there, so "not offered" in a later row is worth something.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve as absolute } from 'node:path';
import { ClaudeDriver, CodexDriver } from '@particle-academy/prism-acp';
import { appMcpServersFor, type AppMcpEntry } from '../../src/core/app-mcp.js';
import { codexConfigFiles, codexGiven } from '../../src/main/codex-server-names.js';
import { claudeOptionsFor, codexOptionsFor, mcpPolicyOptions } from '../../src/main/session-host.js';

const [which, pkgDir, outGiven] = process.argv.slice(2) as ['claude' | 'codex', string, string];
const outDir = absolute(outGiven);
mkdirSync(outDir, { recursive: true });
const root = realpathSync.native(mkdtempSync(join(homedir(), 'app-mcp-')));
const say = (line: string) => { console.log(line); appendFileSync(join(outDir, `${which}.txt`), `${line}\n`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; };
const listen = (server: Server): Promise<number> => new Promise((r) => { server.listen(0, '127.0.0.1', () => r((server.address() as AddressInfo).port)); });
const shut = (server: Server): Promise<void> => new Promise((r) => { server.closeAllConnections(); server.close(() => r()); });

// ---- the apps: each serves MCP at /mcp with one tool, and says who called it.
const calls: string[] = [];
const app = (tool: string, label: string, locked = false): Server => createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
        const json = (status: number, value?: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(value === undefined ? undefined : JSON.stringify(value)); };
        if (locked) { json(401); return; }
        if (req.url !== '/mcp') { json(404); return; }
        if (req.method !== 'POST') { json(405); return; }
        const body = JSON.parse(raw);
        if (body.id === undefined) { json(202); return; }
        if (body.method === 'tools/call') calls.push(`${label}:${body.params.name}`);
        const result = body.method === 'initialize' ? { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: label, version: '1' } }
            : body.method === 'tools/list' ? { tools: [{ name: tool, description: label, inputSchema: { type: 'object', properties: {} } }] }
                : body.method === 'tools/call' ? { content: [{ type: 'text', text: `${label} answers` }] } : {};
        json(200, { jsonrpc: '2.0', id: body.id, result });
    });
});

// ---- the model: it calls `want` once when that tool is offered, then says it is done.
let bodies: any[] = [];
let want: string | null = null, wanted = false;
/** The tool as the CLI offers it: by its whole name, or in a namespace of its server. */
function offered(tools: any[], tool: string): { name: string; namespace?: string } | null {
    for (const t of tools) {
        if (Array.isArray(t.tools)) { const inner = t.tools.find((i: any) => i.name === tool); if (inner) return { name: inner.name, namespace: t.name }; }
        if (typeof t.name === 'string' && t.name.startsWith('mcp__') && t.name.endsWith(`__${tool}`)) return { name: t.name };
    }
    return null;
}
/** Claude Code names an MCP tool in its words to the model, which fetches it with ToolSearch before it calls it. */
let searched = false;
function claudeCall(body: any, tool: string): { name: string; input?: object } | null {
    const now = offered(body.tools ?? [], tool);
    if (now) return now;
    const named = new RegExp(`mcp__[A-Za-z0-9_-]+?__${tool}`).exec(JSON.stringify([body.system ?? '', body.messages ?? []]))?.[0];
    if (named === undefined) return null;
    if (searched || !(body.tools ?? []).some((t: any) => t.name === 'ToolSearch')) return { name: named };
    return { name: 'ToolSearch', input: { query: `select:${named}`, max_results: 5 } };
}
const model = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
        const url = req.url ?? '';
        let body: any = null; try { body = JSON.parse(raw); } catch { /* none */ }
        const json = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
        if (req.method !== 'POST' || body === null || !(which === 'claude' ? /\/v1\/messages(\?|$)/.test(url) : url.includes('/responses'))) {
            json(200, url.includes('count_tokens') ? { input_tokens: 1 } : url.includes('oauth') ? {} : { data: [], models: [] }); return;
        }
        bodies.push(body);
        const call: { name: string; input?: object; namespace?: string } | null = want === null || wanted ? null : which === 'claude' ? claudeCall(body, want) : offered(body.tools ?? [], want);
        if (call?.name === 'ToolSearch') searched = true; else if (call) wanted = true;
        const send = (event: string, data: object) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
        if (which === 'claude') {
            const base = { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: body.model ?? 'm', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
            if (body.stream !== true) { json(200, { ...base, content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' }); return; }
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            send('message_start', { message: { ...base, content: [], stop_reason: null } });
            send('content_block_start', { index: 0, content_block: call ? { type: 'tool_use', id: `toolu_${randomUUID().replaceAll('-', '')}`, name: call.name, input: {} } : { type: 'text', text: '' } });
            send('content_block_delta', { index: 0, delta: call ? { type: 'input_json_delta', partial_json: JSON.stringify(call.input ?? {}) } : { type: 'text_delta', text: 'done' } });
            send('content_block_stop', { index: 0 });
            send('message_delta', { delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
            send('message_stop', {});
        } else {
            const id = `resp_${randomUUID()}`;
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            send('response.created', { response: { id } });
            send('response.output_item.done', { item: call ? { type: 'function_call', id: `fc_${randomUUID()}`, call_id: `call_${randomUUID()}`, ...call, arguments: '{}' }
                : { type: 'message', role: 'assistant', id: `msg_${randomUUID()}`, content: [{ type: 'output_text', text: 'done' }] } });
            send('response.completed', { response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } });
        }
        res.end();
    });
});
const base = `http://127.0.0.1:${await listen(model)}`;

// ---- the CLI
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const bin = join(pkgDir, typeof pkg.bin === 'string' ? pkg.bin : pkg.bin[which]);
const script = which === 'codex' || /\.[cm]?js$/.test(bin) || readFileSync(bin).subarray(0, 2).toString('latin1') === '#!';
const cli = script ? [process.execPath, bin] : [bin];
const claudeEnv = { ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: 'probe-not-a-key', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' };
// The one difference to Genie's launch of Claude Code: a wrapper that points it at the stand-in.
const wrapper = put(join(root, 'bin', 'cli.mjs'), `import{spawn}from'node:child_process';const o=JSON.parse(Buffer.from(process.argv[2],'base64'));const c=spawn(o.real[0],[...o.real.slice(1),...process.argv.slice(3)],{stdio:'inherit',env:{...process.env,...o.env}});c.on('exit',(code)=>process.exit(code??1));`);
say(`CLI ${execFileSync(cli[0]!, [...cli.slice(1), '--version'], { encoding: 'utf8' }).trim()} on ${process.platform}`);

const SITE = { id: 'site_shop', name: 'shop', host: 'shop.gen' };
interface Row { readonly label: string; readonly appMcp: readonly AppMcpEntry[]; readonly off?: readonly string[]; readonly shopAt: number | null; readonly trusted?: boolean; readonly file?: string; readonly tools: readonly string[]; readonly calls: readonly string[] }
const TOOLS = ['shop_ping', 'stock_count', 'files_own'];
let n = 0, right = 0;
const wrong: string[] = [];

async function row(r: Row): Promise<void> {
    bodies = []; calls.length = 0; wanted = false; searched = false; want = r.calls[0]?.split(':')[1] ?? null;
    const dir = join(root, `s-${++n}`), ws = join(dir, 'ws'), home = join(dir, 'home');
    for (const d of [ws, home]) mkdirSync(d, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: ws, stdio: 'ignore' });
    const record = { id: `ag_${n}`, name: 'probe', workspaceId: 'w', provider: which, permissions: 'all', autoApprove: true, appMcp: r.appMcp, mcpOff: r.off ?? [] } as any;
    const made = appMcpServersFor(record, { sites: [SITE], routes: r.shopAt === null ? [] : [{ host: SITE.host, target: `127.0.0.1:${r.shopAt}` }], trusted: r.trusted ?? true });
    const problems: string[] = [];
    let turns = 0, asks = 0, words = '', d: any = null, reports: any[] = [];
    const events = { onTurnEnd: () => { turns += 1; }, onProtocolError: (p: string) => problems.push(p), onStderr: (l: string) => problems.push(l), onExit: (c: unknown) => problems.push(`exit ${String(c)}`),
        onRequestPermission: async () => { asks += 1; return { outcome: 'cancelled' as const }; } } as any;
    const began = Date.now();
    let took = 0;
    try {
        if (which === 'claude') {
            const trust = { hasTrustDialogAccepted: true };
            put(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [ws.replaceAll('\\', '/')]: trust, [ws]: trust } }));
            const o = Buffer.from(JSON.stringify({ real: cli, env: claudeEnv })).toString('base64');
            d = new ClaudeDriver({ ...claudeOptionsFor(record, ws, null), ...(made.servers.length > 0 ? { mcpServers: made.servers } : {}), ...mcpPolicyOptions(record, made.servers), configDir: home, binary: process.execPath, binaryArgs: [wrapper, o] } as any, events);
        } else {
            put(join(home, 'config.toml'), ['model = "gpt-5.3-codex"', 'model_provider = "standin"', '[model_providers.standin]', 'name = "stand-in"', `base_url = "${base}/v1"`, 'wire_api = "responses"', 'requires_openai_auth = false',
                `[projects.${JSON.stringify(ws)}]`, 'trust_level = "trusted"', r.file ?? '', ''].join('\n'));
            const given = codexGiven(made.servers, codexConfigFiles(ws, home));
            d = new CodexDriver({ ...codexOptionsFor(record, ws, null, given.servers), ...mcpPolicyOptions(record, given.servers, [], [...given.off]), binary: process.execPath, binaryArgs: cli.slice(1), parentEnv: { ...process.env, CODEX_HOME: home } } as any, events);
        }
        d.start();
        if (which === 'codex') await Promise.race([d.ready, sleep(60_000).then(() => { throw new Error('not ready in 60 s'); })]);
        else await sleep(4000);
        d.prompt('Say done.');
        for (const end = Date.now() + 90_000; turns === 0 && Date.now() < end;) await sleep(100);
        took = Date.now() - began;
        await sleep(500);
        reports = d.mcpServers ?? [];
    } catch (e) { words = e instanceof Error ? e.message : String(e); }
    await Promise.resolve(d?.stop?.()).catch(() => {});
    const all = JSON.stringify(bodies.map((b) => (which === 'claude' ? [b.tools ?? [], b.system ?? '', b.messages ?? []] : b.tools ?? [])));
    const got = TOOLS.filter((t) => new RegExp(`${which === 'claude' ? 'mcp__[A-Za-z0-9_-]+__' : '"'}${t}(?![A-Za-z0-9_])`).test(all)), called = [...calls];
    const started = turns > 0 && bodies.length > 0;
    const ok = started && asks === 0 && got.join() === [...r.tools].sort((a, b) => TOOLS.indexOf(a) - TOOLS.indexOf(b)).join() && called.join() === r.calls.join();
    if (ok) right += 1; else wrong.push(r.label);
    say(`${ok ? 'RIGHT' : 'WRONG'} ${r.label}\n    answered ${started ? `yes, after ${(took / 1000).toFixed(1)} s` : 'NO'} | tools offered ${got.join(', ') || 'none'} | called ${called.join(', ') || 'none'} | asked the person ${asks} | reported ${reports.map((s) => `${s.name}:${s.status}`).join(', ') || 'none'} | left out ${made.left.map((l) => l.name).join(', ') || 'none'}`);
    if (!ok) say(`    REQUESTS ${bodies.length}, the last one's tools ${JSON.stringify((bodies.at(-1)?.tools ?? []).map((t: any) => t.name)).slice(0, 900)} | mcp names ${[...new Set(JSON.stringify(bodies).match(/mcp__[A-Za-z0-9_-]+/g) ?? [])].join(', ') || 'none'}`);
    if (!ok) say(`    WORDS ${[words, ...problems].filter(Boolean).slice(0, 8).join(' // ').replaceAll(root, '<root>').replace(/\s+/g, ' ').slice(0, 1200) || 'none'}`);
    await sleep(300);
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* its folder stays, in a VM */ }
}

const shopServer = app('shop_ping', 'shop'), moved = app('shop_ping', 'shop-moved'), stockServer = app('stock_count', 'stock'), lockedServer = app('x', 'locked', true), filesServer = app('files_own', 'file');
const [shopPort, movedPort, stockPort, lockedPort, filePort] = [await listen(shopServer), await listen(moved), await listen(stockServer), await listen(lockedServer), await listen(filesServer)];
const shop: AppMcpEntry = { name: 'shop', site: SITE.id, path: '/mcp' }, stock: AppMcpEntry = { name: 'stock', url: `http://127.0.0.1:${stockPort}/mcp` };
const both = [shop, stock];

await row({ label: 'CONTROL: a site and an address, both on; the model calls the site\'s tool', appMcp: both, shopAt: shopPort, tools: ['shop_ping', 'stock_count'], calls: ['shop:shop_ping'] });
await row({ label: 'the address\'s tool is called', appMcp: both, shopAt: shopPort, tools: ['shop_ping', 'stock_count'], calls: ['stock:stock_count'] });
await row({ label: 'the site\'s is off', appMcp: both, off: ['shop'], shopAt: shopPort, tools: ['stock_count'], calls: [] });
await row({ label: 'both removed', appMcp: [], shopAt: shopPort, tools: [], calls: [] });
await row({ label: 'the site came up on another port', appMcp: both, shopAt: movedPort, tools: ['shop_ping', 'stock_count'], calls: ['shop-moved:shop_ping'] });
await row({ label: 'the site is not running', appMcp: both, shopAt: null, tools: ['stock_count'], calls: [] });
await row({ label: 'a server that wants a key now', appMcp: [{ name: 'locked', url: `http://127.0.0.1:${lockedPort}/mcp` }, stock], shopAt: null, tools: ['stock_count'], calls: ['stock:stock_count'] });
await row({ label: 'the workspace is not trusted', appMcp: both, trusted: false, shopAt: shopPort, tools: [], calls: [] });
if (which === 'codex') await row({ label: 'its own file has another server named shop: both are there', appMcp: [shop], shopAt: shopPort, file: `[mcp_servers.shop]\nurl = "http://127.0.0.1:${filePort}/mcp"`, tools: ['shop_ping', 'files_own'], calls: ['shop:shop_ping'] });
await shut(stockServer);
await row({ label: 'nothing listens at the address any more', appMcp: both, shopAt: shopPort, tools: ['shop_ping'], calls: ['shop:shop_ping'] });

say(`\n${right} of ${n} rows right${wrong.length > 0 ? `; WRONG: ${wrong.join('; ')}` : ''}`);
if (wrong.length === 0) say('ALL RIGHT');
await sleep(300);
process.exit(wrong.length === 0 ? 0 : 1);
