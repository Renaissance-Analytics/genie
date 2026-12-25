/**
 * TAKE OVER AND TYNN (Tynn #1230), MEASURED with the real Claude Code in a real terminal, in a test VM, against stand-ins for the
 * model and the MCP servers. Nothing reaches a provider or Tynn. Never on a person's machine.
 *
 *   node + tsx: take-over-tynn-1230.live.ts <folder with the claude command> <out dir>
 *
 * The workspace's `.mcp.json` holds an old `tynn` entry with a shared key, and a `genie` entry for another address. Each row opens the CLI as Take Over does (Genie's own
 * terminal host, the command take-over-launch.ts makes), sends one prompt, opens /mcp, and says which server was asked and with whose key. The
 * agent's key goes the way a session's goes: in a file of Genie's own, private, named by `--mcp-config`. It is looked for in the
 * terminal's text, every command line, the workspace, and what the CLI left in its own folder; the file is removed while the CLI
 * runs, and a tool is called after that. Genie's own server is named in the same file, its token only by the variable's name: the row
 * says whether the CLI fills it in, and that the workspace's `genie` is not asked. The control shows the shared key IS used by a Take Over with neither.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { configureInProcessBackend, inProcessBackend, parseCommandLine, resolveDefaultShell } from '@particle-academy/fancy-term-host';
import { fancyTermPort } from '../../src/main/fancy-term-port.js';
import { agentRecord, mintAgentId } from '../../src/core/identity.js';
import { restrictPrivateDirectories, sharedWindowsHelper } from '../../src/main/private-credentials.js';
import { providerBinary, realProgramPorts } from '../../src/main/session-host.js';
import { takeOverLaunch } from '../../src/main/take-over-launch.js';
import { TerminalHost } from '../../src/main/terminal-host.js';

const [binDir, outGiven] = process.argv.slice(2) as [string, string];
const outDir = resolve(outGiven); mkdirSync(outDir, { recursive: true });
const root = realpathSync.native(mkdtempSync(join(homedir(), 'take-over-')));
const say = (line: string): void => { const text = line.replaceAll(root, '<root>'); console.log(text); appendFileSync(join(outDir, 'take-over.txt'), `${text}\n`); };
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const OWN = `own-key-${randomUUID()}`, SHARED = `shared-key-${randomUUID()}`, TOKEN = `genie-token-${randomUUID()}`;
const ESC = String.fromCharCode(27), BEL = String.fromCharCode(7);
/** What a terminal shows, without its control sequences and its line breaks. */
const plain = (text: string): string => text.replace(new RegExp(`${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, 'g'), '').replace(new RegExp(`${ESC}\\[[0-9;?<>=]*[A-Za-z]`, 'g'), ' ');

interface ToolUse { readonly type: string; readonly name?: string }
interface Body { readonly id?: number | string; readonly method?: string; readonly params?: { readonly protocolVersion?: string }; readonly model?: string; readonly stream?: boolean; readonly tools?: readonly ToolUse[]; readonly messages?: readonly unknown[] }

const asked: Array<{ readonly path: string; readonly key: string; readonly method: string }> = [];
let prompts = 0, callTool = false;
const offered = new Set<string>();
const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += String(chunk); });
    req.on('end', () => {
        const url = req.url ?? '';
        let body: Body = {}; try { body = JSON.parse(raw) as Body; } catch { /* none */ }
        const json = (status: number, value: unknown): void => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
        if (/^\/(own|ws|genie)\//.test(url)) {
            const header = req.headers.authorization ?? '';
            asked.push({ path: url, key: header.includes(OWN) ? 'AGENT-KEY' : header.includes(SHARED) ? 'SHARED-KEY' : header === `Bearer ${TOKEN}` ? 'GENIE-TOKEN' : 'no-key', method: body.method ?? String(req.method) });
            if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
            if (body.id === undefined) { res.writeHead(202); res.end(); return; }
            const name = url.slice(1).replace('/', '_');
            json(200, { jsonrpc: '2.0', id: body.id, result: body.method === 'initialize' ? { protocolVersion: body.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name, version: '1' } }
                : body.method === 'tools/list' ? { tools: [{ name: 'probe_tool', description: name, inputSchema: { type: 'object', properties: {} } }] }
                    : body.method === 'tools/call' ? { content: [{ type: 'text', text: 'probe answered' }] } : {} });
            return;
        }
        if (req.method !== 'POST' || !/\/v1\/messages(\?|$)/.test(url)) { json(200, url.includes('count_tokens') ? { input_tokens: 1 } : { data: [] }); return; }
        const main = (body.tools?.length ?? 0) > 0;
        if (main) prompts += 1;
        for (const t of body.tools ?? []) if (t.name !== undefined && /^mcp__|^ToolSearch$/.test(t.name)) offered.add(t.name);
        const tool = main && callTool ? body.tools?.find((t) => t.name === 'mcp__tynn__probe_tool') : undefined;
        if (tool) callTool = false;
        const base = { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: body.model ?? 'm', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
        const block = tool ? { type: 'tool_use', id: `toolu_${randomUUID().replaceAll('-', '')}`, name: 'mcp__tynn__probe_tool', input: {} } : { type: 'text', text: 'done' };
        const stop = tool ? 'tool_use' : 'end_turn';
        if (body.stream !== true) { json(200, { ...base, content: [block], stop_reason: stop }); return; }
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const send = (event: string, data: object): void => { res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`); };
        send('message_start', { message: { ...base, content: [], stop_reason: null } });
        send('content_block_start', { index: 0, content_block: tool ? block : { type: 'text', text: '' } });
        send('content_block_delta', { index: 0, delta: tool ? { type: 'input_json_delta', partial_json: '{}' } : { type: 'text_delta', text: 'done' } });
        send('content_block_stop', { index: 0 });
        send('message_delta', { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 1 } });
        send('message_stop', {});
        res.end();
    });
});
await new Promise<void>((r) => { server.listen(0, '127.0.0.1', r); });
const address = server.address();
const base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;

const settings = { get: (key: string) => (key === 'track_cwd' || key === 'detached_terminals' ? 'off' : undefined) };
configureInProcessBackend({
    settings, snapshots: { writeSnapshot: () => null, readSnapshot: () => null, deleteSnapshot: () => {}, encrypting: () => false },
} as unknown as Parameters<typeof configureInProcessBackend>[0]);
const terminals = new TerminalHost(fancyTermPort(inProcessBackend(), { defaultShell: () => resolveDefaultShell(settings) }));
process.env['PATH'] = `${resolve(binDir)}${delimiter}${process.env['PATH'] ?? ''}`;

/** Every command line running now. */
function commandLines(): string {
    if (process.platform === 'win32') return execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }'], { encoding: 'utf8', maxBuffer: 1 << 26 });
    return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map((pid) => { try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8'); } catch { return ''; } }).join('\n');
}
/** The files under a folder that hold the text. */
function holding(folder: string, text: string): string[] {
    return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
        .filter((file) => { try { return readFileSync(file, 'latin1').includes(text); } catch { return false; } });
}

const wrong: string[] = [];
let n = 0;
async function row(label: string, how: 'neither' | 'handed' | 'denied', want: { readonly own: boolean; readonly shared: boolean }, name = 'person'): Promise<void> {
    const dir = join(root, `row-${++n}`), ws = join(dir, 'ws'), home = join(dir, 'cli home'), genie = join(dir, name, 'a folder of genie');
    for (const folder of [ws, home, genie]) mkdirSync(folder, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: ws, stdio: 'ignore' });
    const old = JSON.stringify({ mcpServers: { tynn: { type: 'http', url: `${base}/ws/tynn`, headers: { Authorization: `Bearer ${SHARED}` } }, genie: { type: 'http', url: `${base}/ws/genie` } } });
    writeFileSync(join(ws, '.mcp.json'), old);
    const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
    writeFileSync(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', projects: { [ws.replaceAll('\\', '/')]: trusted, [ws]: trusted } }));
    writeFileSync(join(home, 'settings.json'), JSON.stringify({ enableAllProjectMcpServers: true, permissions: { allow: ['mcp__tynn'] } }));
    const launch = how === 'neither' ? { ok: true as const, command: 'claude', ended: () => {} } : await takeOverLaunch(agentRecord({ id: mintAgentId(), workspaceId: 'probe', provider: 'claude', name: 'probe' }), {
        configured: providerBinary, lookup: realProgramPorts(process.env), genie: () => `${base}/genie/mcp`, places: [genie], restrict: (folder) => restrictPrivateDirectories([folder]), log: say,
        tynn: async () => (how === 'handed' ? { why: null, server: { type: 'http', name: 'tynn', url: `${base}/own/tynn`, headers: [{ name: 'Authorization', value: `Bearer ${OWN}` }] } } : { server: null, why: 'refused' }),
    });
    if (!launch.ok) { say(`ROW ${label}\n    NOT OPENED: ${launch.reason}`); wrong.push(label); return; }
    const words = parseCommandLine(launch.command), at = words.args.indexOf('--mcp-config'), mcpFile = at < 0 ? null : words.args[at + 1]!;
    say(`    STARTS ${[words.command, ...words.args].join(' | ')}`);
    asked.length = 0; prompts = 0; callTool = false; offered.clear();
    let text = '', exited = false, id = '';
    const offData = terminals.onData((t, data) => { if (id === '' || t === id) text += data; });
    const offExit = terminals.onExit((t) => { if (t === id) exited = true; });
    id = terminals.open({
        workspaceId: 'probe', cwd: ws, personal: true, limited: false, cols: 140, rows: 45,
        command: launch.command,
        env: { GENIE_MCP_TOKEN: TOKEN, ANTHROPIC_BASE_URL: base, ANTHROPIC_AUTH_TOKEN: 'probe-not-a-key', CLAUDE_CONFIG_DIR: home, ENABLE_TOOL_SEARCH: 'false', DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' },
    } as Parameters<TerminalHost['open']>[0]).id;
    const until = async (done: () => boolean, ms: number): Promise<boolean> => { for (const end = Date.now() + ms; Date.now() < end && !exited;) { if (done()) return true; await sleep(100); } return done(); };
    await sleep(12_000);
    terminals.write(id, 'Say done.'); await sleep(500); terminals.write(id, '\r');
    const answered = await until(() => prompts > 0, 60_000);
    const lines = commandLines();
    // The key's file goes while the CLI runs; a tool is asked for after that.
    if (mcpFile !== null) rmSync(mcpFile, { force: true });
    asked.push({ path: '(the file is gone)', key: '', method: '' });
    if (how !== 'denied') { callTool = true; await sleep(2000); terminals.write(id, 'Use the probe tool.'); await sleep(500); const before = prompts; terminals.write(id, '\r'); await until(() => asked.some((a) => a.method === 'tools/call'), 45_000); say(`    THE SECOND PROMPT: ${prompts - before} request(s) with tools; offered ${[...offered].join(', ') || 'none'}`); }
    await sleep(2000); terminals.write(id, '/mcp'); await sleep(1500); terminals.write(id, '\r'); await sleep(3000);
    const beforeMcp = text.length; terminals.write(id, '\r'); await sleep(3000);
    const shown = plain(text), mcpScreen = plain(text.slice(beforeMcp)).replace(/\s+/g, ' ');
    const scrollback = terminals.scrollback(id) ?? '';
    terminals.write(id, ESC); await sleep(500); terminals.write(id, ESC); await sleep(500);
    terminals.write(id, '/exit'); await sleep(500); terminals.write(id, '\r');
    const ended = await until(() => exited, 15_000);
    if (!exited) terminals.close(id);
    offData(); offExit(); await sleep(1000);
    launch.ended();
    const left = readdirSync(genie);
    const gone = asked.findIndex((a) => a.path === '(the file is gone)');
    const used = [...new Set(asked.filter((a) => a.key !== '').map((a) => `${a.path}[${a.key}]`))].sort();
    const late = asked.slice(gone + 1).filter((a) => a.method === 'tools/call').map((a) => `${a.path}[${a.key}]`);
    const leaks = [
        ...(text.includes(OWN) || shown.includes(OWN) || shown.replace(/\s+/g, '').includes(OWN) || scrollback.includes(OWN) ? ['the terminal’s text'] : []),
        ...(lines.includes(OWN) || lines.includes(TOKEN) ? ['a command line'] : []),
        ...holding(ws, OWN).map((file) => `the workspace: ${file}`), ...holding(home, OWN).map((file) => `the CLI’s folder: ${file}`), ...holding(genie, OWN).map((file) => `Genie’s folder: ${file}`),
    ];
    // The gauge: the command lines read hold this start's own settings file, so a key in one would be seen.
    const seesOwnLine = lines.includes('a folder of genie');
    say(`ROW ${label}\n    ANSWERED=${answered ? 'yes' : 'NO'} | asked ${used.join(', ') || 'none'} | a tool after its file was gone ${late.join(', ') || 'none'} | the key is in ${leaks.join('; ') || 'nothing looked at'} | LEFT BEHIND ${left.join(', ') || 'nothing'} | .mcp.json ${readFileSync(join(ws, '.mcp.json'), 'utf8') === old ? 'as it was' : 'CHANGED'} | ended by /exit ${ended}`);
    say(`    /mcp SHOWS ${mcpScreen.slice(0, 500) || 'nothing'}`);
    if (!answered) say(`    SCREEN ${shown.replace(/\s+/g, ' ').slice(-1200)}`);
    const own = used.some((u) => u === '/own/tynn[AGENT-KEY]'), shared = used.some((u) => u.includes('SHARED-KEY'));
    const genies = used.includes('/genie/mcp[GENIE-TOKEN]'), theirs = used.some((u) => u.startsWith('/ws/genie')), wrongGenie = how === 'neither' ? genies || !theirs : !genies || theirs;
    if (!answered || wrongGenie || own !== want.own || shared !== want.shared || leaks.length > 0 || left.length > 0 || (how !== 'neither' && !seesOwnLine) || (how === 'handed' && !late.includes('/own/tynn[AGENT-KEY]')) || (how === 'neither' && !late.includes('/ws/tynn[SHARED-KEY]'))) wrong.push(label);
}

await row('CONTROL: Take Over as it was, with neither', 'neither', { own: false, shared: true });
await row('the agent’s own key handed over', 'handed', { own: true, shared: false });
await row('no key: the name denied', 'denied', { own: false, shared: false });
await row('the key, in a folder named R&D 100% (a ^ b)', 'handed', { own: true, shared: false }, 'R&D 100% (a ^ b)');
await row('no key, in a folder named R&D 100% (a ^ b)', 'denied', { own: false, shared: false }, 'R&D 100% (a ^ b)');
say(wrong.length === 0 ? 'ALL AS EXPECTED' : `NOT AS EXPECTED: ${wrong.join('; ')}`);
say('MEASURED TO THE END');
sharedWindowsHelper()?.stop();
server.closeAllConnections(); server.close();
rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(wrong.length === 0 ? 0 : 1);
