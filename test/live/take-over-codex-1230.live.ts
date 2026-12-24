/**
 * A CODEX TAKE OVER AND TYNN (Tynn #1230), MEASURED with the real Codex in a real terminal, in a test VM, against stand-ins for the
 * model and the MCP servers. Nothing reaches a provider or Tynn. Never on a person's machine.
 *
 *   node + tsx: take-over-codex-1230.live.ts <folder with the codex command> <out dir>
 *
 * Each row opens the CLI as Take Over does (Genie's own terminal host, the command and the variable take-over-launch.ts makes), sends one
 * prompt, and says which Tynn server, and which of Genie's, was asked and with whose key. The agent's key is in a variable of that terminal, as a Codex
 * session's is; it is looked for in the terminal's text, every command line, the workspace and the CLI's own folder. The control
 * shows that a Take Over given nothing uses the entry in the workspace's file.
 */
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { configureInProcessBackend, inProcessBackend, resolveDefaultShell } from '@particle-academy/fancy-term-host';
import { agentRecord, mintAgentId } from '../../src/core/identity.js';
import { codexConfigFiles } from '../../src/main/codex-server-names.js';
import { TOML_BEGIN, TOML_END } from '../../src/main/config-sync-targets.js';
import { fancyTermPort } from '../../src/main/fancy-term-port.js';
import { providerBinary, realProgramPorts } from '../../src/main/session-host.js';
import { takeOverLaunch } from '../../src/main/take-over-launch.js';
import { TerminalHost } from '../../src/main/terminal-host.js';

const [binDir, outGiven] = process.argv.slice(2) as [string, string];
const outDir = resolve(outGiven); mkdirSync(outDir, { recursive: true });
const root = realpathSync.native(mkdtempSync(join(homedir(), 'take-over-codex-')));
const say = (line: string): void => { const text = line.replaceAll(root, '<root>'); console.log(text); appendFileSync(join(outDir, 'take-over-codex.txt'), `${text}\n`); };
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
const OWN = `own-key-${randomUUID()}`, SHARED = `shared-key-${randomUUID()}`, TOKEN = `genie-token-${randomUUID()}`;

interface Body { readonly id?: number | string; readonly method?: string; readonly params?: { readonly protocolVersion?: string } }
let asked: string[] = [], turns = 0;
const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += String(chunk); });
    req.on('end', () => {
        const url = req.url ?? '';
        let body: Body = {}; try { body = JSON.parse(raw) as Body; } catch { /* none */ }
        const json = (status: number, value: unknown): void => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
        if (/^\/(own|ws|genie)\//.test(url)) {
            const header = req.headers.authorization ?? '';
            asked.push(`${url}[${header.includes(OWN) ? 'AGENT-KEY' : header.includes(SHARED) ? 'SHARED-KEY' : header === `Bearer ${TOKEN}` ? 'GENIE-TOKEN' : 'no-key'}]`);
            if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
            if (body.id === undefined) { res.writeHead(202); res.end(); return; }
            json(200, { jsonrpc: '2.0', id: body.id, result: body.method === 'initialize' ? { protocolVersion: body.params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'stand-in', version: '1' } }
                : body.method === 'tools/list' ? { tools: [{ name: 'probe_tool', description: url, inputSchema: { type: 'object', properties: {} } }] } : {} });
            return;
        }
        if (req.method !== 'POST' || !url.includes('/responses')) { json(200, { data: [], models: [] }); return; }
        turns += 1;
        const id = `resp_${randomUUID()}`;
        const send = (event: string, data: object): void => { res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`); };
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        send('response.created', { response: { id } });
        send('response.output_item.done', { item: { type: 'message', role: 'assistant', id: `msg_${randomUUID()}`, content: [{ type: 'output_text', text: 'done' }] } });
        send('response.completed', { response: { id, usage: { input_tokens: 1, input_tokens_details: null, output_tokens: 1, output_tokens_details: null, total_tokens: 2 } } });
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

function commandLines(): string {
    if (process.platform === 'win32') return execFileSync('powershell.exe', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }'], { encoding: 'utf8', maxBuffer: 1 << 26 });
    return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map((pid) => { try { return readFileSync(`/proc/${pid}/cmdline`, 'utf8'); } catch { return ''; } }).join('\n');
}
const holding = (folder: string, text: string): string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name))
    .filter((file) => { try { return readFileSync(file, 'latin1').includes(text); } catch { return false; } });

const wrong: string[] = [];
let n = 0;
/** What the workspace's file holds: nothing, a `tynn`, a `genie` for another address, or the block Genie writes there itself. */
type Entry = 'none' | 'tynn' | 'genie' | 'Genie’s block';
async function row(label: string, how: 'nothing' | 'key' | 'no key', entry: Entry, want: readonly string[]): Promise<void> {
    const dir = join(root, `row-${++n}`), ws = join(dir, 'ws'), home = join(dir, 'cli home');
    for (const folder of [join(ws, '.codex'), home]) mkdirSync(folder, { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: ws, stdio: 'ignore' });
    const file = entry === 'tynn' ? `[mcp_servers.tynn]\nurl = "${base}/ws/tynn"\nhttp_headers = { Authorization = "Bearer ${SHARED}" }\n`
        : entry === 'genie' ? `[mcp_servers.genie]\nurl = "${base}/ws/genie"\n`
            : `${TOML_BEGIN}\n[mcp_servers.genie]\nurl = "${base}/genie/mcp"\nhttp_headers = { Authorization = "Bearer ${TOKEN}" }\n${TOML_END}\n`;
    if (entry !== 'none') writeFileSync(join(ws, '.codex', 'config.toml'), file);
    writeFileSync(join(home, 'config.toml'), ['model = "gpt-5.3-codex"', 'model_provider = "standin"', 'check_for_update_on_startup = false', '[model_providers.standin]', 'name = "stand-in"', `base_url = "${base}/v1"`, 'wire_api = "responses"', 'requires_openai_auth = false',
        `[projects.${JSON.stringify(ws)}]`, 'trust_level = "trusted"', ''].join('\n'));
    const launch = how === 'nothing' ? { ok: true as const, command: 'codex', ended: () => {} } : await takeOverLaunch(agentRecord({ id: mintAgentId(), workspaceId: 'probe', provider: 'codex', name: 'probe' }), {
        configured: providerBinary, lookup: realProgramPorts(process.env), genie: () => `${base}/genie/mcp`, places: [], restrict: async () => {}, codexFiles: () => codexConfigFiles(ws, home), log: say,
        tynn: async () => (how === 'key' ? { why: null, server: { type: 'http', name: 'tynn', url: `${base}/own/tynn`, headers: [{ name: 'Authorization', value: `Bearer ${OWN}` }] } } : { server: null, why: 'refused' }),
    });
    if (!launch.ok) { say(`ROW ${label}\n    NOT OPENED: ${launch.reason}`); wrong.push(label); return; }
    asked = []; turns = 0;
    let text = '', exited = false, id = '';
    const offData = terminals.onData((t, data) => { if (id === '' || t === id) text += data; });
    const offExit = terminals.onExit((t) => { if (t === id) exited = true; });
    id = terminals.open({ workspaceId: 'probe', cwd: ws, personal: true, limited: false, cols: 140, rows: 45, command: launch.command, env: { ...('env' in launch ? launch.env : {}), CODEX_HOME: home, GENIE_MCP_TOKEN: TOKEN } } as Parameters<TerminalHost['open']>[0]).id;
    const until = async (done: () => boolean, ms: number): Promise<boolean> => { for (const end = Date.now() + ms; Date.now() < end && !exited;) { if (done()) return true; await sleep(100); } return done(); };
    await sleep(12_000);
    terminals.write(id, 'Say done.'); await sleep(800); terminals.write(id, '\r');
    const answered = await until(() => turns > 0, 45_000);
    await sleep(2000);
    const lines = commandLines(), scrollback = terminals.scrollback(id) ?? '';
    if (!exited) terminals.close(id);
    offData(); offExit(); await sleep(1500);
    launch.ended();
    const used = [...new Set(asked)].sort();
    const leaks = [...(text.includes(OWN) || scrollback.includes(OWN) ? ['the terminal’s text'] : []), ...(lines.includes(OWN) || lines.includes(TOKEN) ? ['a command line'] : []), ...holding(ws, OWN).map((f) => `the workspace: ${f}`), ...holding(home, OWN).map((f) => `the CLI’s folder: ${f}`)];
    // The gauge: this start's own address is in a command line that was read, so a key in one would be seen.
    const sees = how !== 'key' || lines.includes(`${base}/own/tynn`);
    const kept = entry === 'none' || readFileSync(join(ws, '.codex', 'config.toml'), 'utf8') === file;
    say(`ROW ${label}\n    STARTS ${launch.command}\n    ANSWERED=${answered ? 'yes' : 'NO'} | asked ${used.join(', ') || 'none'} | the key is in ${leaks.join('; ') || 'nothing looked at'} | command lines read ${sees ? 'yes' : 'NO'} | the file ${kept ? 'as it was' : 'CHANGED'}`);
    if (!answered) say(`    SCREEN ${text.replace(/[^\x20-\x7e]+/g, ' ').slice(-1500)}`);
    if (!answered || JSON.stringify(used) !== JSON.stringify(want) || leaks.length > 0 || !sees || !kept) wrong.push(label);
}

await row('CONTROL: Take Over as it was, beside an entry in the workspace', 'nothing', 'tynn', ['/ws/tynn[SHARED-KEY]']);
await row('the agent’s own key, no entry in its files', 'key', 'none', ['/genie/mcp[GENIE-TOKEN]', '/own/tynn[AGENT-KEY]']);
await row('the agent’s own key, beside an entry in the workspace', 'key', 'tynn', ['/genie/mcp[GENIE-TOKEN]', '/own/tynn[AGENT-KEY]']);
await row('no key, beside an entry in the workspace: that one off', 'no key', 'tynn', ['/genie/mcp[GENIE-TOKEN]']);
await row('no key, no entry', 'no key', 'none', ['/genie/mcp[GENIE-TOKEN]']);
await row('CONTROL: Take Over as it was, beside a genie for another address', 'nothing', 'genie', ['/ws/genie[no-key]']);
await row('beside a genie for another address: that one off, Genie’s asked', 'key', 'genie', ['/genie/mcp[GENIE-TOKEN]', '/own/tynn[AGENT-KEY]']);
await row('beside the block Genie writes there itself', 'key', 'Genie’s block', ['/genie/mcp[GENIE-TOKEN]', '/own/tynn[AGENT-KEY]']);
say(wrong.length === 0 ? 'ALL AS EXPECTED' : `NOT AS EXPECTED: ${wrong.join('; ')}`);
say('MEASURED TO THE END');
server.closeAllConnections(); server.close();
rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
process.exit(wrong.length === 0 ? 0 : 1);
