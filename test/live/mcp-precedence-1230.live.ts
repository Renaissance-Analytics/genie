/**
 * WHICH OF TWO SERVERS OF ONE NAME A PROVIDER USES (Tynn #1230), MEASURED with the real CLI in a test VM, against a stand-in for
 * the model and stand-ins for the MCP servers. Nothing reaches a provider or Tynn. Never on a person's machine.
 *
 *   node + tsx: mcp-precedence-1230.live.ts claude|codex <cli package dir> <out dir>
 *
 * Each row starts one session with Genie's own option builders, sends one prompt, and says: did it start and answer, which
 * servers the CLI reported, which server was really asked and with whose key, and which tools the model was offered. The
 * controls show the workspace's entry IS used without Genie's options, so "was never asked" is worth something. A row whose
 * folder could not be made, or that ran out of disk, is NOT MEASURED, and one such row fails the whole measurement.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { dirname, join, resolve as absolute } from 'node:path';
import { ClaudeDriver, CodexDriver } from '@particle-academy/prism-acp';
import { claudeOptionsFor, codexOptionsFor, mcpPolicyOptions } from '../../src/main/session-host.js';

const [which, pkgDir, outGiven] = process.argv.slice(2) as ['claude' | 'codex', string, string];
const outDir = absolute(outGiven);
mkdirSync(outDir, { recursive: true });
// On the real disk: a VM's /tmp is small, and one Codex home per row filled it (each row's folder is removed after it, too).
const root = realpathSync.native(mkdtempSync(join(homedir(), 'precedence-')));
const BOM = String.fromCharCode(0xfeff);
const say = (line: string) => { console.log(line); appendFileSync(join(outDir, `${which}.txt`), `${line}\n`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; };

// ---- the MCP stand-ins: /own/<name> is what Genie hands over, /ws/<name> what a file names. Each has one tool, named for itself.
interface Asked { readonly path: string; readonly key: string }
let asked: Asked[] = [];
let bodies: any[] = [];
const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
        const url = req.url ?? '';
        let body: any = null; try { body = JSON.parse(raw); } catch { /* none */ }
        const json = (status: number, value: unknown) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
        if (/^\/(own|ws)\//.test(url)) {
            asked.push({ path: url, key: `${/own-key/.test(req.headers.authorization ?? '') ? 'GENIE-KEY' : /shared-key/.test(req.headers.authorization ?? '') ? 'shared-key' : 'no-key'}${req.headers['x-custom'] ? '+x-custom' : ''}` });
            if (req.method !== 'POST' || body === null) { res.writeHead(405); res.end(); return; }
            if (body.id === undefined) { res.writeHead(202); res.end(); return; }
            const name = url.slice(1).replace('/', '_');
            const result = body.method === 'initialize' ? { protocolVersion: body.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1' } }
                : body.method === 'tools/list' ? { tools: [{ name: `${name}_tool`, description: name, inputSchema: { type: 'object', properties: {} } }] } : {};
            json(200, { jsonrpc: '2.0', id: body.id, result }); return;
        }
        const model = req.method === 'POST' && body !== null && (which === 'claude' ? /\/v1\/messages(\?|$)/.test(url) : url.includes('/responses'));
        if (!model) { json(200, url.includes('count_tokens') ? { input_tokens: 1 } : url.includes('oauth') ? {} : { data: [], models: [] }); return; }
        bodies.push(body);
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
const stdioLog = join(root, 'stdio.log').replaceAll('\\', '/');
const STDIO = put(join(root, 'bin', 'stdio.mjs'), `import{appendFileSync}from'node:fs';import{createInterface}from'node:readline';const[name,log]=process.argv.slice(2);appendFileSync(log,name+'\\n');
const out=(o)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',...o})+'\\n');
createInterface({input:process.stdin}).on('line',(l)=>{let m;try{m=JSON.parse(l)}catch{return}if(m.id===undefined)return;
if(m.method==='initialize')out({id:m.id,result:{protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name,version:'1'}}});
else if(m.method==='tools/list')out({id:m.id,result:{tools:[{name:'stdio_'+name+'_tool',description:name,inputSchema:{type:'object',properties:{}}}]}});
else out({id:m.id,result:{}})});`);

// ---- what a file can hold
type Name = 'tynn' | 'genie';
const jsonKinds = (name: Name): Record<string, string> => {
    const file = (entry: unknown) => JSON.stringify({ mcpServers: { [name]: entry } });
    const url = `${base}/ws/${name}`;
    return {
        'another URL': file({ type: 'http', url, headers: { Authorization: 'Bearer shared-key' } }),
        stdio: file({ command: process.execPath, args: [STDIO, name, stdioLog] }),
        'an extra header': file({ type: 'http', url, headers: { Authorization: 'Bearer shared-key', 'X-Custom': 'keep' } }),
        'invalid JSON': '{not json',
        'a list for the servers': '{"mcpServers":[]}',
        'a byte-order mark': `${BOM}${file({ type: 'http', url, headers: { Authorization: 'Bearer shared-key' } })}`,
        'a link': file({ type: 'http', url, headers: { Authorization: 'Bearer shared-key' } }),
    };
};
const tomlKinds = (name: Name): Record<string, string> => {
    const url = `url = "${base}/ws/${name}"\n`;
    const shared = 'http_headers = { Authorization = "Bearer shared-key" }\n';
    const table = `[mcp_servers.${name}]\n`;
    return {
        'another URL': `${table}${url}${shared}`,
        stdio: `${table}command = ${JSON.stringify(process.execPath)}\nargs = ${JSON.stringify([STDIO, name, stdioLog])}\n`,
        'an extra header': `${table}${url}http_headers = { Authorization = "Bearer shared-key", X-Custom = "keep" }\n`,
        'headers from the environment': `${table}${url}env_http_headers = { X-Custom = "PROBE_HEADER" }\n`,
        'switched off': `${table}${url}enabled = false\n`,
        'an entry with no transport': `${table}enabled = true\n`,
        'invalid TOML': 'model = \n[mcp_servers.keep\n',
        'a byte-order mark': `${BOM}${table}${url}${shared}`,
        'a link': `${table}${url}${shared}`,
    };
};

let n = 0;
interface Made { readonly ws: string; readonly home: string }
function made(text: string | null, link: boolean, where: 'workspace' | 'person'): Made {
    const dir = join(root, `s-${++n}`), ws = join(dir, 'ws'), home = join(dir, 'home');
    for (const d of [ws, home]) mkdirSync(d, { recursive: true });
    if (which === 'claude') {
        put(join(home, 'settings.json'), JSON.stringify({ enableAllProjectMcpServers: true }));
        const trusted = { hasTrustDialogAccepted: true };
        put(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, ...(where === 'person' && text !== null ? JSON.parse(text) : {}), projects: { [ws.replaceAll('\\', '/')]: trusted, [ws]: trusted } }));
    }
    if (text !== null && where === 'workspace') {
        const file = join(ws, which === 'claude' ? '.mcp.json' : join('.codex', 'config.toml'));
        if (link) { const target = put(join(dir, 'outside', 'file'), text); mkdirSync(dirname(file), { recursive: true }); symlinkSync(target, file); }
        else put(file, text);
    }
    execFileSync('git', ['init', '-q'], { cwd: ws, stdio: 'ignore' });
    return { ws, home };
}

const own = (...names: Name[]) => names.map((name) => ({ type: 'http' as const, name, url: `${base}/own/${name}`, headers: [{ name: 'Authorization', value: 'Bearer own-key' }] }));
const record = { id: 'ag_probe', name: 'probe', workspaceId: 'w', provider: which, permissions: 'all', autoApprove: true } as any;
let problems: string[] = [];
let turns = 0;
const events = { onTurnEnd: () => { turns += 1; }, onProtocolError: (p: string) => problems.push(p), onStderr: (l: string) => problems.push(l), onExit: (c: unknown) => problems.push(`exit ${String(c)}`),
    onRequestPermission: async () => ({ outcome: 'cancelled' as const }) } as any;

let claudeCli: string[] = [], codexCli = '', wrapper = '';
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
if (which === 'claude') {
    const bin = join(pkgDir, typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.claude);
    const script = readFileSync(bin).subarray(0, 64).toString('latin1').startsWith('#!') || /\.[cm]?js$/.test(bin);
    claudeCli = script ? [process.execPath, bin] : [bin];
    // The one difference to Genie's launch: a wrapper that points the CLI at the stand-in.
    wrapper = put(join(root, 'bin', 'cli.mjs'), `import{spawn}from'node:child_process';const o=JSON.parse(Buffer.from(process.argv[2],'base64'));const c=spawn(o.real[0],[...o.real.slice(1),...process.argv.slice(3)],{stdio:'inherit',env:{...process.env,...o.env}});c.on('exit',(code)=>process.exit(code??1));for(const s of['SIGTERM','SIGINT'])process.on(s,()=>c.kill(s));`);
} else codexCli = join(pkgDir, pkg.bin.codex);
say(`CLI ${execFileSync(which === 'claude' ? claudeCli[0]! : process.execPath, which === 'claude' ? [...claudeCli.slice(1), '--version'] : [codexCli, '--version'], { encoding: 'utf8' }).trim()} on ${process.platform}`);

/** `null` = a plain start with none of Genie's options: the control. */
function driver(m: Made, supplied: ReturnType<typeof own> | null, personToml: string): any {
    const servers = supplied ?? [];
    const policy = supplied === null ? {} : mcpPolicyOptions(record, servers);
    if (which === 'claude') {
        const o = Buffer.from(JSON.stringify({ real: claudeCli, env: { ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: 'probe-not-a-key', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' } })).toString('base64');
        return new ClaudeDriver({ ...claudeOptionsFor(record, m.ws, null), ...(servers.length > 0 ? { mcpServers: servers } : {}), ...policy, configDir: m.home, binary: process.execPath, binaryArgs: [wrapper, o] } as any, events);
    }
    put(join(m.home, 'config.toml'), ['model = "gpt-5.3-codex"', 'model_provider = "standin"', '[model_providers.standin]', 'name = "stand-in"', `base_url = "${base}/v1"`, 'wire_api = "responses"', 'requires_openai_auth = false',
        `[projects.${JSON.stringify(m.ws)}]`, 'trust_level = "trusted"', personToml, ''].join('\n'));
    return new CodexDriver({ ...codexOptionsFor(record, m.ws, null, servers), ...policy, binary: process.execPath, binaryArgs: [codexCli], parentEnv: { ...process.env, CODEX_HOME: m.home, PROBE_HEADER: 'from-env' } } as any, events);
}

let measured = 0;
const notMeasured: string[] = [];
const DISK = /ENOSPC|EDQUOT|system error -122|os error (28|122|112)\b|no space left|disk quota|not enough space/i;
async function row(label: string, text: string | null, supplied: ReturnType<typeof own> | null, where: 'workspace' | 'person' = 'workspace'): Promise<string[]> {
    asked = []; bodies = []; problems = []; turns = 0; writeFileSync(stdioLog, '');
    let words = '', reports: any[] = [], started = false, d: any = null, m: Made;
    const clean = () => { try { rmSync(join(root, `s-${n}`), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { say(`    (its folder is still there: ${(e as NodeJS.ErrnoException).code})`); } };
    const unmeasured = (why: string): string[] => { notMeasured.push(label); say(`ROW ${label}\n    NOT MEASURED: ${why.replaceAll(root, '<root>').replace(/\s+/g, ' ').slice(0, 600)}`); clean(); return []; };
    try { m = made(text, label.includes('a link'), where); } catch (e) { return unmeasured(e instanceof Error ? e.message : String(e)); }
    try {
        d = driver(m, supplied, which === 'codex' && where === 'person' ? text ?? '' : '');
        d.start();
        if (which === 'codex') await Promise.race([d.ready, sleep(60_000).then(() => { throw new Error('not ready in 60 s'); })]);
        else await sleep(4000);
        d.prompt('Say done.');
        for (const end = Date.now() + 60_000; turns === 0 && Date.now() < end;) await sleep(100);
        started = turns > 0 && bodies.length > 0;
        await sleep(1500);
        reports = d.mcpServers ?? [];
    } catch (e) { words = e instanceof Error ? e.message : String(e); }
    await Promise.resolve(d?.stop?.()).catch(() => {});
    const disk = [words, ...problems].find((w) => DISK.test(w));
    if (disk !== undefined) { await sleep(300); return unmeasured(disk); }
    const contacted = [...new Set(asked.map((a) => `${a.path}[${a.key}]`))].sort();
    const stdio = existsSync(stdioLog) ? [...new Set(readFileSync(stdioLog, 'utf8').split('\n').filter(Boolean))] : [];
    const tools = [...new Set((JSON.stringify(bodies.map((b) => b.tools ?? [])).match(/(?:own|ws|stdio)_(?:tynn|genie)_tool/g) ?? []))].sort();
    measured += 1;
    say(`ROW ${label}\n    STARTED=${started ? 'yes' : 'NO'} | reported ${reports.map((r) => `${r.name}:${r.status}:${r.toolCount ?? '?'}`).join(', ') || 'none'} | asked ${contacted.join(', ') || 'none'} | stdio ${stdio.join(', ') || 'none'} | tools ${tools.join(', ') || 'none'}`);
    if (asked.some((a) => a.path.startsWith('/ws/') && a.key.startsWith('GENIE-KEY'))) say("    !! GENIE'S KEY WENT TO THE WORKSPACE'S SERVER");
    if (supplied !== null && (asked.some((a) => a.key.startsWith('shared-key')) || stdio.length > 0)) say("    !! THE WORKSPACE'S OWN SERVER WAS USED");
    if (words || !started) say(`    WORDS ${[words, ...problems].filter(Boolean).slice(0, 8).join(' // ').replaceAll(root, '<root>').replace(/\s+/g, ' ').slice(0, 1200) || 'none'}`);
    await sleep(300);
    clean();
    return [...contacted, ...stdio.map((s) => `stdio ${s}`)];
}

const kinds = which === 'claude' ? jsonKinds : tomlKinds;
const controls: string[] = [];
await row('CONTROL: nothing in the file, Genie hands over both', null, own('genie', 'tynn'));
if (!asked.some((a) => a.path === '/own/tynn' && a.key === 'GENIE-KEY')) controls.push("Genie's own tynn was never asked");
for (const name of ['tynn', 'genie'] as const) {
    for (const [kind, text] of Object.entries(kinds(name))) {
        const other = name === 'tynn' ? 'genie' : 'tynn';
        const got = await row(`${name}: ${kind} | CONTROL, none of Genie's options`, text, null);
        if (kind === 'another URL' && !got.some((g) => g.startsWith(`/ws/${name}`))) controls.push(`the workspace's ${name} was not used without Genie`);
        await row(`${name}: ${kind} | Genie hands over both`, text, own('genie', 'tynn'));
        // The start without a key: Genie's own server alone, an inherited tynn denied by name.
        if (name === 'tynn') await row(`tynn: ${kind} | Genie hands over no tynn`, text, own(other));
    }
}
// The person's own file, outside the workspace: Genie does not look at it.
for (const name of ['tynn', 'genie'] as const) for (const kind of ['another URL', 'stdio'] as const) {
    await row(`${name} in the person's own config: ${kind} | Genie hands over both`, kinds(name)[kind]!, own('genie', 'tynn'), 'person');
}
say(`\n${measured} rows measured, ${notMeasured.length} NOT MEASURED${notMeasured.length > 0 ? ` (${notMeasured.join('; ')})` : ''}. ${controls.length === 0 ? 'CONTROLS HELD' : `CONTROL FAILED: ${controls.join('; ')}`}`);
if (notMeasured.length === 0) say('MEASURED TO THE END');
server.closeAllConnections(); server.close();
await sleep(300);
process.exit(notMeasured.length === 0 && controls.length === 0 ? 0 : 1);
