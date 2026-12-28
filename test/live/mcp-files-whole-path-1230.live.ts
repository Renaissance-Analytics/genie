/**
 * THE WHOLE PATH OF ONE START (Tynn #1230), in a test VM: Genie writes a workspace's agent files, prepares the agent's servers
 * and starts the REAL CLI, with a `.mcp.json` holding a Tynn entry as it is really found. Run on the released beta.69
 * (f7c34379b) and on the fix, with the same file: it knows which one it is in, and what is expected of each.
 *
 *   node + tsx: mcp-files-whole-path-1230.live.ts claude|codex <cli package dir> <out dir>
 *
 * Nothing reaches a provider or Tynn: the model, Genie's MCP server and the Tynn account are stand-ins. In this process the
 * name tynn.ai is this machine. The CLI is a process of its own, so it gets a proxy that lets nothing out and names what was
 * asked, and only made-up keys; a CLI that does not go through that proxy ends the run. It uses only what both builds have.
 */
import dns from 'node:dns';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { agentRecord, mintAgentId } from '../../src/core/identity.js';
import { hostAgentKeys } from '../../src/main/host-agent-keys.js';
import { CallerBook, genieMcpServers } from '../../src/main/mcp-callers.js';
import { SessionHost } from '../../src/main/session-host.js';
import { configWriter, writeWorkspaceConfig } from '../../src/main/workspace-config-sync.js';

const [which, pkgDir, outGiven] = process.argv.slice(2) as ['claude' | 'codex', string, string];

// ---- nothing here may reach Tynn: its name is this machine for this whole process (net, tls and fetch all ask dns.lookup)
const isTynn = (host: unknown) => /(^|\.)tynn\.ai\.?$/i.test(String(host));
const realLookup = dns.lookup as any, realPromised = dns.promises.lookup as any;
(dns as any).lookup = (host: string, options: any, done?: any) => {
    if (!isTynn(host)) return done === undefined ? realLookup(host, options) : realLookup(host, options, done);
    const answer = done ?? options;
    return process.nextTick(() => options?.all ? answer(null, [{ address: '127.0.0.1', family: 4 }]) : answer(null, '127.0.0.1', 4));
};
(dns.promises as any).lookup = async (host: string, options?: any) => {
    if (!isTynn(host)) return realPromised(host, options);
    return options?.all ? [{ address: '127.0.0.1', family: 4 }] : { address: '127.0.0.1', family: 4 };
};
syncBuiltinESMExports();
for (const answer of [(await dns.promises.lookup('tynn.ai')).address, await new Promise((r) => dns.lookup('tynn.ai', (_e, address) => r(address)))])
    if (answer !== '127.0.0.1') throw new Error('tynn.ai is not this machine: nothing here may reach Tynn');

const FIXED = existsSync('src/main/agent-config-files.ts');
const outDir = resolve(outGiven); mkdirSync(outDir, { recursive: true });
const say = (line: string) => { console.log(line); appendFileSync(join(outDir, `${which}-whole-path.txt`), `${line}\n`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'whole-path-')));
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; };

/** The Tynn entries as they are found, each with where its shape is from. `refused`: beta.69 starts no agent beside it. */
const token = 'rpk_synthetic.not-a-key';
interface Case { readonly name: string; readonly source: string; readonly refused: boolean; readonly kept: boolean; readonly servers: object;
    /** The provider's own file instead, word for word, and what is behind it: a link to the folder it is in. */ readonly text?: string; readonly linked?: boolean;
    /** In the person's own Codex settings. */ readonly person?: boolean;
    /** Genie leaves this file as it is. */ readonly left?: boolean;
    /** Codex itself will not start with it (Tynn #1246): its words name the file. */ readonly stops?: boolean }
const CASES: Case[] = [
    { name: 'Genie 1, until its fix of 2026-08-18: the address as Tynn answered it, with http', refused: true, kept: true,
        source: 'Genie 1 tynnEntry (main/mcp/agent-config.ts) before cdc5587af (genie#201); that fix names this address',
        servers: { tynn: { type: 'http', url: 'http://tynn.ai/mcp/tynn', headers: { Authorization: `Bearer ${token}` } } } },
    { name: 'a person: Tynn’s documented entry for a Tynn on another address', refused: true, kept: true,
        source: 'tynn docs/mcp-tools/README.md "IDE Configuration" (https://your-domain.com/mcp/tynn)',
        servers: { tynn: { url: 'https://your-domain.invalid/mcp/tynn', headers: { Authorization: `Bearer ${token}` } } } },
    { name: 'a person: the address alone, with no header', refused: true, kept: true,
        source: 'Genie 1 test fixture main/agents/__tests__/agent-mcp.test.ts (CLAUDE_CONFIG)',
        servers: { tynn: { type: 'http', url: 'https://tynn.ai/mcp/tynn' } } },
    { name: 'the Tynn site’s onboarding text', refused: false, kept: true,
        source: 'tynn app/Services/OpenWorld/OnboardingContentService.php step 4',
        servers: { tynn: { url: 'https://tynn.ai/mcp/tynn', headers: { Authorization: `Bearer ${token}` } } } },
    { name: 'Genie 1, its last form', refused: false, kept: true,
        source: 'Genie 1 v0.7.0-beta.342 tynnEntry (main/mcp/agent-config.ts)',
        servers: { tynn: { type: 'http', url: 'https://tynn.ai/mcp/tynn', headers: { Authorization: `Bearer ${token}` } } } },
    { name: 'the Tynn site’s token page today: another name', refused: false, kept: true,
        source: 'tynn app/Services/Tokens/AgentMcpConfig.php (tynn-<project>, the token by its variable)',
        servers: { 'tynn-demo': { type: 'http', url: 'https://tynn.ai/mcp/tynn', headers: { Authorization: 'Bearer ${TYNN_MCP_TOKEN}' } } } },
];

/** What a file can hold under each of Genie's names, for the provider under test. None of it may keep an agent from Genie or its Tynn. */
if (FIXED) {
    const file = which === 'claude' ? '.mcp.json' : '.codex/config.toml', bom = String.fromCharCode(0xfeff);
    const add = (name: string, text: string, more: Partial<Case> = {}): void => { CASES.push({ name: `${file}: ${name}`, source: 'Tynn #1230, criterion 1', refused: true, kept: true, servers: {}, text, ...more }); };
    for (const name of ['tynn', 'genie']) {
        const left = name === 'genie';
        const entry = (json: object, toml: string): string => (which === 'claude' ? JSON.stringify({ mcpServers: { [name]: json } }) : `[mcp_servers.${name}]\n${toml}\n`);
        add(`${name} at another URL`, entry({ type: 'http', url: 'https://custom.example/mcp' }, 'url = "https://custom.example/mcp"'), { left });
        add(`${name} as a program`, entry({ command: 'custom-server' }, 'command = "custom-server"'), { left });
        add(`${name} with an extra header`, entry({ type: 'http', url: 'https://custom.example/mcp', headers: { 'X-Custom': 'keep' } }, 'url = "https://custom.example/mcp"\nhttp_headers = { X-Custom = "keep" }'), { left });
        add(`${name} after a byte-order mark`, `${bom}${entry({ command: 'custom-server' }, 'command = "custom-server"')}`, { left });
        if (which === 'codex') {
            add(`${name} switched off`, entry({}, 'url = "https://custom.example/mcp"\nenabled = false'), { left });
            add(`${name} behind a link`, entry({}, 'command = "custom-server"'), { left: true, linked: true });
            add(`${name} at another URL, in the person's own settings`, entry({}, 'url = "https://custom.example/mcp"'), { person: true });
            add(`${name} with no address and no command`, entry({}, 'enabled = true'), { left, stops: true });
        }
    }
    add('not valid', which === 'claude' ? '{not json' : 'model = \n[mcp_servers.keep\n', { left: true, stops: which === 'codex' });
}

// ---- the model and Genie's own MCP server
let genieAsked = 0, modelTurns = 0;
const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
        const url = req.url ?? '';
        let body: any = null; try { body = JSON.parse(raw); } catch { /* none */ }
        const json = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
        if (url === '/mcp') {
            // Only a session's own entry carries its key: the one in the files does not.
            if (req.headers['mcp-param-genie-session']) genieAsked += 1;
            if (req.method !== 'POST' || body === null) { res.writeHead(405); res.end(); return; }
            if (body.id === undefined) { res.writeHead(202); res.end(); return; }
            json(200, { jsonrpc: '2.0', id: body.id, result: body.method === 'initialize' ? { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'genie', version: '1' } }
                : body.method === 'tools/list' ? { tools: [{ name: 'imDone', description: 'stand-in', inputSchema: { type: 'object', properties: {} } }] } : {} }); return;
        }
        const model = req.method === 'POST' && body !== null && (which === 'claude' ? /\/v1\/messages(\?|$)/.test(url) : url.includes('/responses'));
        if (!model) { json(200, url.includes('count_tokens') ? { input_tokens: 1 } : { data: [], models: [] }); return; }
        modelTurns += 1;
        const send = (event: string, data: object) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
        if (which === 'claude') {
            const base = { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: body.model ?? 'm', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
            if (body.stream !== true) { json(200, { ...base, content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' }); return; }
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            send('message_start', { message: { ...base, content: [], stop_reason: null } });
            send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
            send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'done' } });
            send('content_block_stop', { index: 0 });
            send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
            send('message_stop', {});
        } else {
            const id = `resp_${randomUUID()}`;
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            send('response.created', { response: { id } });
            send('response.output_item.done', { item: { type: 'message', role: 'assistant', id: `msg_${randomUUID()}`, content: [{ type: 'output_text', text: 'done' }] } });
            send('response.completed', { response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } });
        }
        res.end();
    });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const endpoint = { url: `${base}/mcp`, token: 'synthetic-genie' };

// ---- the only way out the CLI is given: it answers 403 to everything and keeps the names that were asked
let asked: string[] = [];
const proxy = createServer((req, res) => { asked.push(String(req.url)); res.writeHead(403); res.end(); });
proxy.on('connect', (req, socket) => { asked.push(String(req.url)); socket.on('error', () => {}); socket.end('HTTP/1.1 403 Forbidden\r\ncontent-length: 0\r\n\r\n'); });
await new Promise<void>((r) => proxy.listen(0, '127.0.0.1', r));
const out = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`, direct = '127.0.0.1,localhost';
const noWayOut = { HTTPS_PROXY: out, https_proxy: out, HTTP_PROXY: out, http_proxy: out, ALL_PROXY: out, all_proxy: out, NO_PROXY: direct, no_proxy: direct };

// ---- the real CLI, started by Genie as a configured script that adds only the stand-in model and a home of its own
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const bin = join(pkgDir, typeof pkg.bin === 'string' ? pkg.bin : pkg.bin[which]);
const script = readFileSync(bin).subarray(0, 64).toString('latin1').startsWith('#!') || /\.[cm]?js$/.test(bin);
const home = join(root, 'cli-home'); mkdirSync(home, { recursive: true });
if (which === 'codex') process.env['CODEX_HOME'] = home;
const env = which === 'claude'
    ? { ...noWayOut, ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: 'probe-not-a-key', CLAUDE_CONFIG_DIR: home, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' }
    : { ...noWayOut, CODEX_HOME: home };
process.env[`GENIE2_${which.toUpperCase()}_BINARY`] = put(join(root, 'cli.mjs'), `import{spawn}from'node:child_process';const real=${JSON.stringify(script ? [process.execPath, bin] : [bin])};const c=spawn(real[0],[...real.slice(1),...process.argv.slice(2)],{stdio:'inherit',env:{...process.env,...${JSON.stringify(env)}}});c.on('exit',(code)=>process.exit(code??1));for(const s of['SIGTERM','SIGINT'])process.on(s,()=>c.kill(s));`);

const wrong: string[] = [];
let n = 0;
for (const c of CASES) {
    const dir = join(root, `case-${++n}`), ws = join(dir, 'ws'); mkdirSync(ws, { recursive: true });
    put(join(ws, 'project.json'), JSON.stringify({ tynn: { projectId: 'project-42' } }));
    const before = JSON.stringify({ mcpServers: { ...c.servers, keep: { command: 'user-server' } } }); put(join(ws, '.mcp.json'), before);
    const own = which === 'claude' ? '.mcp.json' : '.codex/config.toml';
    if (c.text !== undefined && c.linked === true) { put(join(dir, 'outside', 'config.toml'), c.text); symlinkSync(join(dir, 'outside'), join(ws, '.codex'), process.platform === 'win32' ? 'junction' : 'dir'); }
    else if (c.text !== undefined && c.person !== true) put(join(ws, own), c.text);
    if (which === 'claude') {
        const trusted = { hasTrustDialogAccepted: true };
        put(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [ws.replaceAll('\\', '/')]: trusted, [ws]: trusted } }));
        put(join(home, 'settings.json'), JSON.stringify({ enableAllProjectMcpServers: true }));
    } else put(join(home, 'config.toml'), ['model = "gpt-5.3-codex"', 'model_provider = "standin"', '[model_providers.standin]', 'name = "stand-in"', `base_url = "${base}/v1"`, 'wire_api = "responses"', 'requires_openai_auth = false', `[projects.${JSON.stringify(ws)}]`, 'trust_level = "trusted"', c.person === true ? c.text ?? '' : '', ''].join('\n'));

    // 1. Genie's sync of the workspace, then 2. the preparation and 3. the start, under one lock, as genie-host does them.
    const withConfig = configWriter();
    const results = await withConfig(ws, () => writeWorkspaceConfig({ workspacePath: ws, endpoint, flags: { mcp_sync_claude: true, mcp_sync_cursor: true, mcp_sync_codex: true, mcp_sync_hooks: true } }));
    const rows: any[] = []; const held = new Map<string, string>(); let minted = 0;
    const account = { status: () => ({ signedIn: true }), userId: () => 'user-7', savedUserId: () => null, request: async (path: string, init: { method: string; body?: any }) => {
        const answer = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
        if (init.method === 'GET') return answer({ project_id: 'project-42', agents: rows });
        if (path.endsWith('/agents')) { const row = { id: `remote-${rows.length}`, name: init.body.name, external_id: init.body.external_id, status: 'active', tokens: [] as object[] }; rows.push(row); return answer({ agent: row }); }
        const row = rows.find((r) => r.name === init.body.agent_name); const publicId = String(++minted).padStart(26, '0'); row.tokens.push({ public_id: publicId, active: true });
        return answer({ token: `rpk_${publicId}.${'a'.repeat(64)}`, mcp_url: 'https://tynn.ai/mcp/tynn', agent: { id: row.id } });
    } };
    // The vault's folder is its own, as in Genie's: with anything else in it no key is made.
    mkdirSync(join(dir, 'agent-credentials')); let note: string | null = null;
    const keys = hostAgentKeys({ vaultFile: join(dir, 'agent-credentials', 'agents.json'), withConfig, tynn: () => account as never, workspaces: () => [{ id: 'workspace', path: ws }],
        keychain: { probe: async () => ({ ok: true as const }), get: async (name: string) => { const value = held.get(name); return value === undefined ? { kind: 'missing' as const } : { kind: 'value' as const, value }; }, set: async (name: string, value: string) => { held.set(name, value); return { ok: true as const }; }, delete: async (name: string) => { held.delete(name); return { ok: true as const }; } } });
    const book = new CallerBook();
    const host = new SessionHost({ userData: join(dir, 'home'), prepareMcpServers: async (record, cwd, signal) => {
        const got = await keys(record, cwd, signal);
        note = got.note;
        if (got.note) host.notice(record.id, got.note);
        return [...genieMcpServers(endpoint, book.keyFor(record.id)), ...got.servers];
    } });
    genieAsked = 0; modelTurns = 0; asked = [];
    const agent = agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: which, name: `whole-path-${n}` });
    const started = host.start(agent, ws);
    host.prompt(agent.id, 'Say done.', 'you');
    const failure = () => host.probe(agent.id)?.failure?.reason ?? host.refusals.get(agent.id) ?? (started.ok ? null : started.reason);
    for (const end = Date.now() + 75_000; modelTurns === 0 && failure() === null && Date.now() < end;) await sleep(100);
    await sleep(2000);
    // A CLI that was handed a Tynn server asks for it. Not seen at the proxy: it may have gone past it.
    const tynnAsked = () => asked.some((a) => a.includes('tynn.ai') || a.includes('your-domain.invalid'));
    const handedTynn = () => host.probe(agent.id)?.mcpServers?.includes('tynn') === true;
    for (const end = Date.now() + 20_000; modelTurns > 0 && handedTynn() && !tynnAsked() && Date.now() < end;) await sleep(100);
    const text = (file: string) => { try { return readFileSync(join(ws, file), 'utf8'); } catch { return ''; } };
    const written = { claude: text('.mcp.json').includes(endpoint.url), codex: text('.codex/config.toml').includes(endpoint.url), cursor: text('.cursor/mcp.json').includes(endpoint.url), hook: text('.claude/settings.local.json').includes('imDone') };
    const names = Object.keys(c.servers); let now: Record<string, unknown> = {}; try { now = JSON.parse(text('.mcp.json')).mcpServers; } catch { /* said below */ }
    const kept = names.every((name) => JSON.stringify(now[name]) === JSON.stringify((c.servers as Record<string, unknown>)[name]));
    const got = { ran: modelTurns > 0, genie: genieAsked > 0, handed: [...(host.probe(agent.id)?.mcpServers ?? [])] };
    const refused = c.refused && !FIXED;
    // A file that is left alone is byte for byte as it was; one Genie writes beside keeps what was in it.
    const custom = asked.some((a) => a.includes('custom.example'));
    const fileKept = c.text === undefined || c.person === true || (c.left === true ? text(own) === c.text : which === 'codex' ? text(own).startsWith(c.text) : text(own).includes('custom'));
    const wrote = Object.entries(written).every(([k, v]) => v === !(c.left === true && k === which));
    say(`CASE ${c.name}\n    from ${c.source}`);
    say(`    AGENT ${got.ran ? 'RAN' : 'DID NOT RUN'} | Genie's MCP asked by the session: ${got.genie ? 'yes' : 'NO'} | handed ${got.handed.join(', ') || 'nothing'} | written ${Object.entries(written).map(([k, v]) => `${k}=${v ? 'yes' : 'NO'}`).join(' ')} | the entry ${kept ? 'kept' : 'taken out'}`);
    say(`    SYNC ${results.map((r) => `${r.label}: ${r.ok ? 'ok' : r.error}`).join(' | ')}`);
    if (note !== null) say(`    NOTE ${note}`);
    if (failure() !== null) say(`    WORDS ${String(failure()).replaceAll(root, '<root>').slice(0, 600)}`);
    say(`    THE FILE ${fileKept ? 'as it was' : 'CHANGED'} | its own server ${custom ? 'ASKED' : 'not asked'}`);
    const words = String(failure() ?? ''), named = /^Codex did not start: .*config[.]toml/.test(words) && !/[|]|custom-server/.test(words);
    const expected = refused ? !got.ran && !got.genie && !Object.values(written).some(Boolean)
        : c.stops === true ? !got.ran && named && fileKept && wrote
            : got.ran && got.genie && got.handed.includes('tynn') && got.handed.includes('genie') && wrote && fileKept && !custom && kept === c.kept;
    say(`    ${expected ? 'AS EXPECTED' : 'NOT AS EXPECTED'} of ${FIXED ? 'the fix' : 'beta.69'}: ${refused ? 'agent refused, no file written' : c.stops === true ? 'Codex does not start, and its words name the file' : 'agent runs with Genie’s MCP and its Tynn, the file is not touched, the others written'}`);
    if (!expected) wrong.push(c.name);
    say(`    ASKED OF THE PROXY (all refused): ${[...new Set(asked)].join(', ') || 'nothing'}`);
    host.stopAll(); await host.drained(5000); await host.settled();
    if (got.ran && got.handed.includes('tynn') && !tynnAsked()) { say('STOPPED: the CLI did not ask the proxy for its Tynn server, so nothing more is started'); process.exit(3); }
}
say(`${which} on ${process.platform}, ${FIXED ? 'the fix' : 'beta.69'}: ${CASES.length} cases, ${wrong.length === 0 ? 'ALL AS EXPECTED' : `NOT AS EXPECTED: ${wrong.join('; ')}`}`);
say('RUN TO THE END');
server.closeAllConnections(); server.close(); proxy.closeAllConnections(); proxy.close();
process.exit(wrong.length === 0 ? 0 : 1);
