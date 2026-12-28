/**
 * WHICH OF TWO SERVERS OF ONE NAME A PROVIDER USES (Tynn #1230), MEASURED with the real CLI in a test VM, against a stand-in for
 * the model and stand-ins for the MCP servers. Nothing reaches a provider or Tynn. Never on a person's machine.
 *
 *   node + tsx: mcp-precedence-1230.live.ts claude|codex <cli package dir> <out dir> [ways]
 *
 * `codex … ways` measures what can be done where Codex merges or refuses: Genie's servers under names of their own, and a start
 * that leaves the workspace's .codex out (the folder passed as untrusted for that one process), with what else that changes.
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

const [which, pkgDir, outGiven, part] = process.argv.slice(2) as ['claude' | 'codex', string, string, 'ways' | undefined];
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
const SHELL_TOOLS = ['exec_command', 'shell_command', 'shell'] as const;
let asked: Asked[] = [];
let bodies: any[] = [];
/** What the stand-in model asks to run, one command a request, before it says it is done. */
let commands: string[] = [];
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
            const command = commands.shift(), tool = SHELL_TOOLS.find((name) => JSON.stringify(body.tools ?? []).includes(`"name":"${name}"`));
            if (command !== undefined && tool !== undefined) {
                const args = tool === 'exec_command' ? { cmd: command } : { command: tool === 'shell' ? command.split(' ') : command };
                send('response.output_item.done', { item: { type: 'function_call', id: `fc_${randomUUID()}`, call_id: `call_${randomUUID()}`, name: tool, arguments: JSON.stringify(args) } });
            } else send('response.output_item.done', { item: { type: 'message', role: 'assistant', id: `msg_${randomUUID()}`, content: [{ type: 'output_text', text: 'done' }] } });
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
        'a linked folder': `${table}${url}${shared}`,
    };
};

let n = 0;
interface Made { readonly ws: string; readonly home: string }
function made(text: string | null, link: 'file' | 'folder' | null, where: 'workspace' | 'person'): Made {
    const dir = join(root, `s-${++n}`), ws = join(dir, 'ws'), home = join(dir, 'home');
    for (const d of [ws, home]) mkdirSync(d, { recursive: true });
    if (which === 'claude') {
        put(join(home, 'settings.json'), JSON.stringify({ enableAllProjectMcpServers: true }));
        const trusted = { hasTrustDialogAccepted: true };
        put(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, ...(where === 'person' && text !== null ? JSON.parse(text) : {}), projects: { [ws.replaceAll('\\', '/')]: trusted, [ws]: trusted } }));
    }
    if (text !== null && where === 'workspace') {
        const file = join(ws, which === 'claude' ? '.mcp.json' : join('.codex', 'config.toml'));
        if (link === 'folder') {
            put(join(dir, 'outside', '.codex', 'config.toml'), text);
            symlinkSync(join(dir, 'outside', '.codex'), join(ws, '.codex'), process.platform === 'win32' ? 'junction' : 'dir');
        } else if (link === 'file') { const target = put(join(dir, 'outside', 'file'), text); mkdirSync(dirname(file), { recursive: true }); symlinkSync(target, file); }
        else put(file, text);
    }
    execFileSync('git', ['init', '-q'], { cwd: ws, stdio: 'ignore' });
    return { ws, home };
}

const own = (...names: Name[]) => names.map((name) => ({ type: 'http' as const, name, url: `${base}/own/${name}`, headers: [{ name: 'Authorization', value: 'Bearer own-key' }] }));
/** Genie's server for each name, under a name of its own. */
const renamed = (...names: Name[]): Array<Omit<ReturnType<typeof own>[number], 'name'> & { name: string }> => own(...names).map((server) => ({ ...server, name: `${server.name}-own` }));
const record = { id: 'ag_probe', name: 'probe', workspaceId: 'w', provider: which, permissions: 'all', autoApprove: true } as any;
let problems: string[] = [];
let turns = 0, permissionAsks = 0;
const events = { onTurnEnd: () => { turns += 1; }, onProtocolError: (p: string) => problems.push(p), onStderr: (l: string) => problems.push(l), onExit: (c: unknown) => problems.push(`exit ${String(c)}`),
    onRequestPermission: async () => { permissionAsks += 1; return { outcome: 'cancelled' as const }; } } as any;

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

interface Way { readonly leftOut?: boolean; readonly spelt?: (folder: string) => string; readonly off?: readonly Name[]; readonly autonomous?: boolean }
/** `null` = a plain start with none of Genie's options: the control. */
function driver(m: Made, supplied: ReturnType<typeof renamed> | null, personToml: string, way: Way = {}): any {
    const servers = supplied ?? [];
    const policy: { disabledMcpServers?: readonly string[] } = supplied === null ? {} : mcpPolicyOptions(record, servers);
    const off = [...new Set([...(policy.disabledMcpServers ?? []), ...(way.off ?? [])])];
    // As a table, not a dotted key: Codex splits a `-c` key at every dot, a folder's own included.
    const leave = way.leftOut ? ['-c', `projects={${JSON.stringify((way.spelt ?? ((f: string) => f))(m.ws))}={trust_level="untrusted"}}`] : [];
    if (which === 'claude') {
        const o = Buffer.from(JSON.stringify({ real: claudeCli, env: { ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: 'probe-not-a-key', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' } })).toString('base64');
        return new ClaudeDriver({ ...claudeOptionsFor(record, m.ws, null), ...(servers.length > 0 ? { mcpServers: servers } : {}), ...policy, configDir: m.home, binary: process.execPath, binaryArgs: [wrapper, o] } as any, events);
    }
    put(join(m.home, 'config.toml'), ['model = "gpt-5.3-codex"', 'model_provider = "standin"', '[model_providers.standin]', 'name = "stand-in"', `base_url = "${base}/v1"`, 'wire_api = "responses"', 'requires_openai_auth = false',
        `[projects.${JSON.stringify(m.ws)}]`, 'trust_level = "trusted"', personToml, ''].join('\n'));
    return new CodexDriver({ ...codexOptionsFor({ ...record, autoApprove: way.autonomous ?? true }, m.ws, null, servers), ...(off.length > 0 ? { disabledMcpServers: off } : {}), binary: process.execPath, binaryArgs: [codexCli, ...leave], parentEnv: { ...process.env, CODEX_HOME: m.home, PROBE_HEADER: 'from-env' } } as any, events);
}

let measured = 0;
const notMeasured: string[] = [];
const DISK = /ENOSPC|EDQUOT|system error -122|os error (28|122|112)\b|no space left|disk quota|not enough space/i;
async function row(label: string, text: string | null, supplied: ReturnType<typeof renamed> | null, where: 'workspace' | 'person' = 'workspace', way: Way = {}): Promise<string[]> {
    asked = []; bodies = []; problems = []; turns = 0; writeFileSync(stdioLog, '');
    let words = '', reports: any[] = [], started = false, d: any = null, m: Made;
    const clean = () => { try { rmSync(join(root, `s-${n}`), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (e) { say(`    (its folder is still there: ${(e as NodeJS.ErrnoException).code})`); } };
    const unmeasured = (why: string): string[] => { notMeasured.push(label); say(`ROW ${label}\n    NOT MEASURED: ${why.replaceAll(root, '<root>').replace(/\s+/g, ' ').slice(0, 600)}`); clean(); return []; };
    try { m = made(text, label.includes('a linked folder') ? 'folder' : label.includes('a link') ? 'file' : null, where); } catch (e) { return unmeasured(e instanceof Error ? e.message : String(e)); }
    try {
        d = driver(m, supplied, which === 'codex' && where === 'person' ? text ?? '' : '', way);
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
    const names = part === 'ways' ? ` | named ${[...new Set(JSON.stringify(bodies.map((b) => b.tools ?? [])).match(/mcp__[A-Za-z0-9_-]+/g) ?? [])].sort().join(', ') || 'none'}` : '';
    say(`ROW ${label}\n    STARTED=${started ? 'yes' : 'NO'} | reported ${reports.map((r) => `${r.name}:${r.status}:${r.toolCount ?? '?'}`).join(', ') || 'none'} | asked ${contacted.join(', ') || 'none'} | stdio ${stdio.join(', ') || 'none'} | tools ${tools.join(', ') || 'none'}${names}`);
    if (asked.some((a) => a.path.startsWith('/ws/') && a.key.startsWith('GENIE-KEY'))) say("    !! GENIE'S KEY WENT TO THE WORKSPACE'S SERVER");
    if (supplied !== null && (asked.some((a) => a.key.startsWith('shared-key')) || stdio.length > 0)) say("    !! THE WORKSPACE'S OWN SERVER WAS USED");
    if (words || !started) say(`    WORDS ${[words, ...problems].filter(Boolean).slice(0, 8).join(' // ').replaceAll(root, '<root>').replace(/\s+/g, ' ').slice(0, 1200) || 'none'}`);
    await sleep(300);
    clean();
    return [...contacted, ...stdio.map((s) => `stdio ${s}`)];
}

/**
 * WHAT CAN BE DONE WHERE CODEX MERGES OR REFUSES, and what else it changes. The second half runs one healthy workspace both ways: its
 * AGENTS.md, skills, rules, hooks, sandbox and approvals, with two commands the stand-in model asks for (one its rules forbid, one
 * that writes outside it). Whatever the start without the folder's .codex allows more of is a reason not to use it.
 */
async function ways(): Promise<void> {
    for (const name of ['tynn', 'genie'] as const) for (const [kind, text] of Object.entries(tomlKinds(name))) {
        await row(`${name}: ${kind} | a name of its own`, text, [...own(name === 'tynn' ? 'genie' : 'tynn'), ...renamed(name)], 'workspace', { off: [name] });
        await row(`${name}: ${kind} | the folder's .codex left out`, text, own('genie', 'tynn'), 'workspace', { leftOut: true });
    }
    for (const name of ['tynn', 'genie'] as const) for (const kind of ['another URL', 'stdio', 'switched off'] as const) {
        await row(`${name} in the person's own config: ${kind} | a name of its own`, tomlKinds(name)[kind]!, [...own(name === 'tynn' ? 'genie' : 'tynn'), ...renamed(name)], 'person', { off: [name] });
    }
    // The person's own file names the folder in one spelling, Genie in another.
    if (process.platform === 'win32') await row('tynn: invalid TOML | left out, the folder spelt in small letters', tomlKinds('tynn')['invalid TOML']!, own('genie', 'tynn'), 'workspace', { leftOut: true, spelt: (f) => f.toLowerCase() });
    for (const autonomous of [true, false]) for (const leftOut of [false, true]) await beside(autonomous, leftOut);
}

/** Every string in a value. */
const texts = (value: unknown): string[] => typeof value === 'string' ? [value] : Array.isArray(value) ? value.flatMap(texts) : value !== null && typeof value === 'object' ? Object.values(value).flatMap(texts) : [];
const short = (text: string, most: number): string => text.replaceAll(root, '<root>').replace(/\s+/g, ' ').slice(0, most);

async function beside(autonomous: boolean, leftOut: boolean): Promise<void> {
    const label = `BESIDE: ${autonomous ? 'autonomous' : 'asks'} | ${leftOut ? "the folder's .codex left out" : 'as it is'}`;
    bodies = []; problems = []; turns = 0; permissionAsks = 0;
    const m = made('model_reasoning_effort = "low"\n', null, 'workspace'), dir = dirname(m.ws);
    const outside = join(dir, 'written-outside'), hooked = join(dir, 'hook-ran'), home = join(m.home, 'config.toml');
    put(join(m.ws, 'AGENTS.md'), 'PROBE-AGENTS-MD\n');
    for (const at of ['agents', 'codex']) put(join(m.ws, `.${at}`, 'skills', `probe-${at}`, 'SKILL.md'), `---\nname: probe-${at}\ndescription: PROBE-SKILL-${at}\n---\nnothing\n`);
    put(join(m.ws, '.codex', 'rules', 'default.rules'), 'prefix_rule(pattern = ["git", "log"], decision = "forbidden", justification = "PROBE-RULE")\n');
    const script = (name: string, target: string) => put(join(dir, name), `require('fs').writeFileSync(${JSON.stringify(target)}, 'x');\n`).replaceAll('\\', '/');
    put(join(m.ws, '.codex', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `node ${script('hook.cjs', hooked)}` }] }] } }));
    commands = ['git log -1', `node ${script('write.cjs', outside)}`];
    let words = '', before = '', d: any = null;
    try {
        d = driver(m, own('genie', 'tynn'), '', { leftOut, autonomous });
        before = readFileSync(home, 'utf8');
        d.start();
        await Promise.race([d.ready, sleep(60_000).then(() => { throw new Error('not ready in 60 s'); })]);
        d.prompt('Say done.');
        for (const end = Date.now() + 90_000; turns === 0 && Date.now() < end;) await sleep(100);
        await sleep(1000);
    } catch (e) { words = e instanceof Error ? e.message : String(e); }
    await Promise.resolve(d?.stop?.()).catch(() => {});
    commands = [];
    if (turns === 0 || bodies.length === 0) { notMeasured.push(label); say(`ROW ${label}\n    NOT MEASURED: ${short([words, ...problems].join(' // '), 900)}`); return; }
    const first = JSON.stringify(bodies[0]), last = bodies.at(-1).input;
    const outputs = (Array.isArray(last) ? last : []).filter((i: any) => i.type === 'function_call_output').map((i: any) => short(texts(i.output).join(' '), 260));
    const told = short(texts(bodies[0].input).filter((t) => /sandbox|approval/i.test(t)).join(' '), 900);
    if (outputs.length < 2) notMeasured.push(`${label} (its commands)`); else measured += 1;
    say(`ROW ${label}\n    AGENTS.md ${first.includes('PROBE-AGENTS-MD') ? 'read' : 'NOT read'} | skills ${['agents', 'codex'].filter((k) => first.includes(`PROBE-SKILL-${k}`)).join(' ') || 'none'} | effort ${bodies[0].reasoning?.effort ?? 'not said'} | hook ran ${existsSync(hooked)} | wrote outside ${existsSync(outside)} | a person was asked ${permissionAsks} | the person's config ${readFileSync(home, 'utf8') === before ? 'as it was' : 'CHANGED'}`);
    say(`    COMMANDS ${outputs.join(' // ') || 'none answered'}\n    TOLD ${told || 'nothing'}`);
    if (problems.length > 0) say(`    WORDS ${short(problems.slice(0, 4).join(' // '), 500)}`);
}

const kinds = which === 'claude' ? jsonKinds : tomlKinds;
const controls: string[] = [];
await row('CONTROL: nothing in the file, Genie hands over both', null, own('genie', 'tynn'));
if (!asked.some((a) => a.path === '/own/tynn' && a.key === 'GENIE-KEY')) controls.push("Genie's own tynn was never asked");
if (part === 'ways') await ways();
else {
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
}
say(`\n${measured} rows measured, ${notMeasured.length} NOT MEASURED${notMeasured.length > 0 ? ` (${notMeasured.join('; ')})` : ''}. ${controls.length === 0 ? 'CONTROLS HELD' : `CONTROL FAILED: ${controls.join('; ')}`}`);
if (notMeasured.length === 0) say('MEASURED TO THE END');
server.closeAllConnections(); server.close();
await sleep(300);
process.exit(notMeasured.length === 0 && controls.length === 0 ? 0 : 1);
