/**
 * IS THE AGENT TOLD TO SIGN ITS COMMITS (Tynn #1253), MEASURED with the real Claude Code in a test VM, against a stand-in for the
 * model. Each row starts the CLI in a small git repository, sends one prompt, and looks in everything the CLI sent the model for
 * the lines it asks for: `Co-Authored-By:` and `Generated with [Claude Code]`. Nothing reaches a provider. Never on a person's machine.
 *
 *   node + tsx: attribution-1253.live.ts <cli package dir> <out dir>
 *
 * The controls must be told, or "not told" is worth nothing.
 */
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { ClaudeDriver } from '@particle-academy/prism-acp';
import { sharedProtocol } from '../../src/core/genie-protocol.js';
import { agentRecord, mintAgentId } from '../../src/core/identity.js';
import { CLAUDE_LAUNCH_SETTINGS, claudeLaunchSettingsFile, withClaudeLaunchSettings } from '../../src/main/claude-launch-settings.js';
import { claudeOptionsFor } from '../../src/main/session-host.js';

const [pkgDir, outGiven] = process.argv.slice(2) as [string, string];
const outDir = resolve(outGiven); mkdirSync(outDir, { recursive: true });
const say = (line: string) => { console.log(line); appendFileSync(join(outDir, 'attribution.txt'), `${line}\n`); };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'attribution-')));
const put = (path: string, text: string) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); return path; };
const TOLD = /Co-Authored-By:|Generated with \[Claude Code\]/i;

// ---- the stand-in for the model
let bodies: string[] = [];
const server = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
        const url = req.url ?? '';
        const json = (value: unknown) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
        if (req.method !== 'POST' || !/\/v1\/messages(\?|$)/.test(url)) { json(url.includes('count_tokens') ? { input_tokens: 1 } : {}); return; }
        bodies.push(raw);
        const body = JSON.parse(raw) as { model?: string; stream?: boolean };
        const base = { id: `msg_${randomUUID()}`, type: 'message', role: 'assistant', model: body.model ?? 'm', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
        if (body.stream !== true) { json({ ...base, content: [{ type: 'text', text: 'done' }], stop_reason: 'end_turn' }); return; }
        const send = (event: string, data: object) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        send('message_start', { message: { ...base, content: [], stop_reason: null } });
        send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
        send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'done' } });
        send('content_block_stop', { index: 0 });
        send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } });
        send('message_stop', {});
        res.end();
    });
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

// ---- the real CLI, in a home and a repository of its own for each row
const KEY = 'probe-not-a-key';
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as { bin: string | { claude: string } };
const bin = join(pkgDir, typeof pkg.bin === 'string' ? pkg.bin : pkg.bin.claude);
const script = readFileSync(bin).subarray(0, 64).toString('latin1').startsWith('#!') || /\.[cm]?js$/.test(bin);
const cli = script ? [process.execPath, bin] : [bin];
say(`CLI ${execFileSync(cli[0]!, [...cli.slice(1), '--version'], { encoding: 'utf8' }).trim()} on ${process.platform}`);
let n = 0;
function made(files: Record<string, string> = {}) {
    const dir = join(root, `row-${++n}`), ws = join(dir, 'ws'), home = join(dir, 'home');
    mkdirSync(ws, { recursive: true });
    const trusted = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
    put(join(home, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] }, projects: { [ws.replaceAll('\\', '/')]: trusted, [ws]: trusted } }));
    for (const [name, text] of Object.entries(files)) put(join(ws, name), text);
    execFileSync('git', ['init', '-q'], { cwd: ws, stdio: 'ignore' });
    return { ws, home, env: { ...process.env, ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: KEY, CLAUDE_CONFIG_DIR: home, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1' } };
}
const settings = claudeLaunchSettingsFile(join(root, 'a folder of genie', 'claude-launch'), say);
if (settings === null) throw new Error('the settings file was not written');

const wrong: string[] = [];
let measured = 0;
/** `expected` null: the row is a finding, not a promise. */
async function row(label: string, expected: 'told' | 'not told' | null, run: () => Promise<string>): Promise<void> {
    bodies = [];
    let words = '';
    try { words = await run(); } catch (e) { words = e instanceof Error ? e.message : String(e); }
    const hit = bodies.map((b) => TOLD.exec(b)).find((m) => m !== null) ?? null;
    const got = bodies.length === 0 ? 'NOTHING WAS SENT' : hit ? 'told' : 'not told';
    if (bodies.length > 0) measured += 1;
    const ok = expected === null ? got !== 'NOTHING WAS SENT' : got === expected;
    if (!ok) wrong.push(label);
    say(`ROW ${label}: ${got.toUpperCase()} (${bodies.length} requests)${expected === null ? '' : ok ? ', as expected' : `, EXPECTED ${expected.toUpperCase()}`}`);
    if (hit) say(`    ${hit.input.slice(Math.max(0, hit.index - 160), hit.index + 120).replace(/\s+/g, ' ')}`);
    if (bodies.length === 0) say(`    WORDS ${words.replaceAll(root, '<root>').replace(/\s+/g, ' ').slice(-900) || 'none'}`);
}

const until = async (done: () => boolean, ms: number) => { for (const end = Date.now() + ms; !done() && Date.now() < end;) await sleep(100); };
/** One plain run of the CLI to its end. */
const plain = (args: string[], more: Record<string, string> = {}) => async () => {
    const m = made();
    const child = spawn(cli[0]!, [...cli.slice(1), '-p', 'Say done.', ...args], { cwd: m.ws, env: { ...m.env, ...more }, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', ended = false;
    for (const s of [child.stdout, child.stderr]) s.on('data', (c) => { out += String(c); });
    child.on('exit', (code) => { ended = true; out += ` exit ${String(code)}`; });
    await until(() => ended, 90_000);
    if (!ended) child.kill();
    return out;
};
/** A terminal, as Take Over gives it: the very command line, in a pty (Linux's `script`). */
const terminal = (file: string | null) => async () => {
    const m = made();
    const command = withClaudeLaunchSettings([...cli.map((word) => `"${word}"`), '"Say done."'].join(' '), file);
    const child = spawn('script', ['-qfec', command, '/dev/null'], { cwd: m.ws, env: { ...m.env, TERM: 'xterm-256color' }, stdio: ['pipe', 'pipe', 'pipe'], detached: true });
    let out = '';
    for (const s of [child.stdout, child.stderr]) s.on('data', (c) => { out += String(c); });
    child.on('error', (e) => { out += e.message; });
    await until(() => bodies.some((b) => b.includes('Say done.')), 60_000);
    await sleep(2000);
    try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* ended by itself */ }
    return `${command} // ${out.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, '')}`;
};
/** An agent's session, started with Genie's own options. `merge`: what the launch's one `--settings` would hold with an option for it in prism-acp. */
const session = (options: { env?: Record<string, string>; files?: Record<string, string>; merge?: boolean } = {}) => async () => {
    const m = made(options.files);
    const wrapper = put(join(root, `cli-${n}.mjs`), `import{spawn}from'node:child_process';import{existsSync,readFileSync}from'node:fs';const real=${JSON.stringify(cli)};const args=process.argv.slice(2);
if(${options.merge === true}){const i=args.indexOf('--settings')+1;if(i===0)throw new Error('no --settings');const now=JSON.parse(existsSync(args[i])?readFileSync(args[i],'utf8'):args[i]);args[i]=JSON.stringify({...now,...${JSON.stringify(CLAUDE_LAUNCH_SETTINGS)}});}
const c=spawn(real[0],[...real.slice(1),...args],{stdio:'inherit',env:{...process.env,...${JSON.stringify({ ANTHROPIC_BASE_URL: base, ANTHROPIC_API_KEY: KEY, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', DISABLE_ERROR_REPORTING: '1', ...options.env })}}});c.on('exit',(code)=>process.exit(code??1));`);
    const words: string[] = []; let turns = 0;
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'probe' });
    const driver = new ClaudeDriver({ ...claudeOptionsFor(record, m.ws, null), configDir: m.home, binary: process.execPath, binaryArgs: [wrapper] }, {
        onTurnEnd: () => { turns += 1; }, onStderr: (line) => { words.push(line); }, onProtocolError: (problem) => { words.push(problem); }, onExit: (code) => { words.push(`exit ${String(code)}`); },
    });
    driver.start();
    await sleep(3000);
    driver.prompt('Say done.');
    await until(() => turns > 0, 60_000);
    await sleep(500);
    await driver.stop({ graceMs: 0 }).catch(() => {});
    return words.join(' // ');
};

await row('CONTROL: the CLI alone', 'told', plain([]));
await row('the CLI with Genie’s settings file', 'not told', plain(['--settings', settings]));
if (process.platform === 'linux') {
    await row('CONTROL: a terminal, as Take Over opened it before', 'told', terminal(null));
    await row('a terminal, as Take Over opens it now', 'not told', terminal(settings));
}
await row('an agent’s session, as prism-acp starts it today', null, session());
await row('an agent’s session in a workspace with Genie’s protocol in CLAUDE.md', null, session({ files: { 'CLAUDE.md': sharedProtocol([], 'files') } }));
await row('an agent’s session with CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS (it also takes away the git status)', null, session({ env: { CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS: '1' } }));
await row('an agent’s session, the same settings merged into prism-acp’s own', 'not told', session({ merge: true }));

const homes = readdirSync(root).filter((name) => name.startsWith('row-'));
const touched = homes.filter((name) => { try { return /attribution|includeCoAuthoredBy/.test(readFileSync(join(root, name, 'home', 'settings.json'), 'utf8')); } catch { return false; } });
say(`the person’s own settings file holds the setting in ${touched.length} of ${homes.length} rows`);
if (touched.length > 0) wrong.push('the person’s own settings file');
say(`${measured} of ${homes.length} rows measured. ${wrong.length === 0 ? 'ALL AS EXPECTED' : `NOT AS EXPECTED: ${wrong.join('; ')}`}`);
say('MEASURED TO THE END');
server.closeAllConnections(); server.close();
process.exit(wrong.length === 0 ? 0 : 1);
