#!/usr/bin/env node
/**
 * WHAT USES THE COMPUTER, AND WHO STARTED IT, ASKED IN THE REAL APP (Tynn #1439), on a TEST MACHINE, never a desktop. Linux and Windows.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   node scripts/computer-load-cdp.mjs [out-dir]        (Linux: in dbus-run-session, under scripts/with-test-keyring.sh)
 *
 * The app, its genie-host, its counter and its MCP server are real, on a home of their own; the provider is a stand-in. Three agents
 * start: nova in one workspace, orla in another, and the genie agent. Nova opens a terminal and adds a background process, over MCP with
 * the key Genie gave it. Then all three ask `computerLoad`. How well it counts is proven by test/live/computer-load-1439.live.ts; this
 * proves that the app tells the counter whose everything is.
 *
 * Prints a PASS/FAIL line per check, then `### computer-load=PASS|FAIL`; exits non-zero on FAIL.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, until, WIN } from './crash-cdp-lib.mjs';
import { endOwnRun } from './end-own-tree.mjs';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; it runs only on CI or a test machine'); process.exit(2); }

const BEGAN = Date.now();
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'computer-load'));
const PORT = 9527, INSPECT = 9507;
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### computer-load ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).split('\n').join(' ').slice(0, 900)}`}`); if (!ok) failures.push(name); return Boolean(ok); };
const say = (text) => console.log(`[${((Date.now() - BEGAN) / 1000).toFixed(1)}s] ${text}`);

// ── TWO WORKSPACES, an agent each, and the genie agent ──
const h = makeHome('computer-load');
const SPACES = { shop: 'Corner shop', bakery: 'Village bakery' };
const folders = { shop: join(h.root, 'shop'), bakery: join(h.root, 'bakery') };
const AGENTS = {
    nova: { id: `agent_${'a1b2c3d4'.repeat(4)}`, workspaceId: 'shop' },
    orla: { id: `agent_${'b1c2d3e4'.repeat(4)}`, workspaceId: 'bakery' },
    genie: { id: `agent_${'c1d2e3f5'.repeat(4)}`, workspaceId: '__genie__' },
};
for (const [id, at] of Object.entries(folders)) {
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, 'project.json'), `${JSON.stringify({ name: SPACES[id] }, null, 2)}\n`);
    execFileSync('git', ['init', '-q'], { cwd: at, windowsHide: true, stdio: 'ignore' });
}
// In the terminal: busy, and it leaves a program running by itself. As the background process: only there.
writeFileSync(join(folders.shop, 'stay.mjs'), 'setInterval(() => {}, 1000);\n');
writeFileSync(join(folders.shop, 'busy.mjs'), `import { spawn } from 'node:child_process';
spawn(process.execPath, ['stay.mjs', 'left-by-itself'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
setInterval(() => { const end = Date.now() + 90; while (Date.now() < end); }, 100);
`);
writeFileSync(join(h.genie, 'runtime', 'workspaces.json'), JSON.stringify(Object.entries(folders).map(([id, path]) => ({ id, path })), null, 2));
writeFileSync(join(h.genie, 'runtime', 'agents.json'), JSON.stringify(Object.entries(AGENTS).map(([name, a]) => ({ ...a, name, provider: WIN ? 'claude' : 'codex', instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'automated', accessScope: 'self', autoApprove: true })), null, 2));

chmodSync(join(ROOT, 'scripts', 'stub-codex.mjs'), 0o755);
h.env = { ...h.env, GENIE2_CLAUDE_BINARY: join(ROOT, 'scripts', 'stub-claude-review.mjs') };
/** Where a started stand-in writes the servers it was given. */
const RECORD = join(tmpdir(), 'genie-stub-codex-record-servers');
rmSync(RECORD, { force: true });

let app = null, finishing = false;
async function finish() {
    if (finishing) return;
    finishing = true;
    rmSync(RECORD, { force: true });
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [h.lifecycle, 'lifecycle.log'], [join(h.root, 'electron-load.log'), 'electron.log']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    const host = hostPid(h);
    if (WIN) {
        const ended = await endOwnRun({ app: app?.child ?? null, hostPid: host, since: BEGAN });
        check(ended.ok, 'z-everything-started-is-ended', ended.ok ? '' : ended.words);
    } else {
        for (const pid of [app?.child?.pid, host].filter((p) => Number.isInteger(p))) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', pid); }
    }
    if (failures.length > 0) { try { for (const line of readFileSync(join(OUT, 'lifecycle.log'), 'utf8').split('\n').slice(-40)) console.log(line.slice(0, 240)); } catch { console.log('--- no lifecycle log'); } }
    console.log(`### computer-load=${failures.length === 0 ? 'PASS' : 'FAIL'}${failures.length ? `  failed: ${failures.join(', ')}` : ''}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-6-min-cap'); void finish(); }, 6 * 60_000).unref();

/** Genie's MCP server as one agent has it: with the key that agent was started with. */
function doorOf(name, server) {
    let session = null, calls = 0;
    const post = async (body) => {
        const r = await fetch(server.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...server.headers, Authorization: `Bearer ${server.bearer}`, ...(session ? { 'Mcp-Session-Id': session } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
        const answer = await r.text(), line = answer.split('\n').find((l) => l.startsWith('data:'));
        session ??= r.headers.get('mcp-session-id');
        try { return JSON.parse(line ? line.slice(5) : answer); } catch { return null; }
    };
    return async (tool, args = {}) => {
        if (calls === 0) {
            await post({ jsonrpc: '2.0', id: ++calls, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } } });
            await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
        }
        const said = (await post({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name: tool, arguments: args } }))?.result?.content?.[0]?.text;
        if (typeof said !== 'string') throw new Error(`${name}: ${tool} gave no answer`);
        return JSON.parse(said);
    };
}

try {
    app = launch(h, { port: PORT, inspect: INSPECT, label: 'load' });
    const { cdp } = await attach({ port: PORT, inspect: INSPECT, label: 'load' });
    await closeWhatsNew((expression) => cdp.evaluate(expression));
    const page = async (fn, ...args) => {
        const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
        return f.result.result.value;
    };
    for (const [id, path] of Object.entries(folders)) await page((ws, at) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: ws, workspacePath: at }).then(() => true), id, path);

    const ask = {};
    for (const [name, a] of Object.entries(AGENTS)) {
        writeFileSync(RECORD, '');
        await page((id) => window.genieTest.agents.restart(id, 'graceful').then(() => true), a.id);
        const server = await until(() => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).servers?.genie).find((s) => s?.enabled && s.bearer), 60_000, 200);
        if (!server) throw new Error(`${name} was not given Genie's MCP server`);
        ask[name] = doorOf(name, server);
        say(`${name} runs`);
    }

    const terminal = await ask.nova('manageTerminals', { action: 'create', command: 'node busy.mjs --password hunter22-made-up' });
    check(terminal.ok === true, '0a-nova-opened-a-terminal', JSON.stringify(terminal));
    const added = await ask.nova('processes', { action: 'add', name: 'queue', command: 'node stay.mjs as-the-queue' });
    check(added.ok === true, '0b-nova-added-a-background-process', JSON.stringify(added));

    const commands = (o) => (o?.running ?? []).map((p) => p.command ?? '').join(' | ');
    const find = (answer, kind, name) => answer?.owners?.find((o) => o.kind === kind && (name === undefined || o.name === name));
    const all = await until(async () => {
        const a = await ask.genie('computerLoad');
        return a.ok && find(a, 'agent', 'nova') && find(a, 'agent', 'orla') && find(a, 'terminal')?.processors > 0.4 && find(a, 'process', 'queue') ? a : null;
    }, 60_000, 2_000) ?? await ask.genie('computerLoad');
    writeFileSync(join(OUT, 'genie.json'), JSON.stringify(all, null, 2));
    const nova = find(all, 'agent', 'nova'), orla = find(all, 'agent', 'orla'), term = find(all, 'terminal'), queue = find(all, 'process', 'queue');
    check(nova?.workspace === SPACES.shop && orla?.workspace === SPACES.bakery, '1a-the-genie-agent-sees-both-agents-with-their-workspace', JSON.stringify([nova, orla].map((o) => ({ name: o?.name, workspace: o?.workspace }))));
    check(nova?.running?.length > 0 && orla?.running?.length > 0 && [nova, orla].every((o) => /stub-(codex|claude-review)/.test(commands(o))), '1b-each-with-its-own-program-and-its-command', `${commands(nova)} || ${commands(orla)}`);
    check(term?.agent === AGENTS.nova.id && term.workspace === SPACES.shop && /busy[.]mjs/.test(commands(term)), '1c-the-terminal-is-novas-with-what-runs-in-it', JSON.stringify({ agent: term?.agent, workspace: term?.workspace, commands: commands(term) }));
    check(/left-by-itself/.test(commands(term)), '1d-also-the-program-that-left-its-parents-group', commands(term));
    check(term?.processors > 0.4 && term.processors < 1.6, '1e-and-its-cpu', term?.processors);
    check(queue?.agent === AGENTS.nova.id && queue.workspace === SPACES.shop && /as-the-queue/.test(commands(queue)), '1f-the-background-process-is-novas', JSON.stringify({ agent: queue?.agent, workspace: queue?.workspace, commands: commands(queue) }));
    check(!JSON.stringify(all).includes('hunter22') && commands(term).includes('[hidden]'), '1g-the-password-in-a-command-is-hidden');
    check(typeof all.inUse === 'number' && all.inUse > 0 && Array.isArray(all.others), '1h-the-computers-own-use-stands-beside-it', JSON.stringify({ inUse: all.inUse, nobodyNamed: all.inUseByNobodyNamed, notCounted: all.notCounted }));

    const own = await ask.nova('computerLoad'), ownText = JSON.stringify(own);
    writeFileSync(join(OUT, 'nova.json'), JSON.stringify(own, null, 2));
    check(find(own, 'agent', 'nova') && find(own, 'terminal') && find(own, 'process', 'queue') && !ownText.includes('orla') && !ownText.includes(SPACES.bakery) && own.others === undefined && own.inUse === undefined, '2a-nova-sees-its-own-and-nobody-elses', ownText.slice(0, 500));
    const other = await ask.orla('computerLoad'), otherText = JSON.stringify(other);
    check(find(other, 'agent', 'orla') && !otherText.includes('nova') && !otherText.includes('busy.mjs') && !otherText.includes(SPACES.shop) && !find(other, 'terminal'), '2b-orla-sees-nothing-of-nova', otherText.slice(0, 500));

    // Stopped as a person stops it, with Ctrl+C.
    const stopped = await ask.nova('manageTerminals', { action: 'write', id: term?.id, text: String.fromCharCode(3), enter: false });
    check(stopped.ok === true, '3a-nova-stopped-its-program', JSON.stringify(stopped));
    const after = await until(async () => { const a = await ask.genie('computerLoad'); return JSON.stringify(a.owners.map(commands)).includes('busy.mjs') ? null : a; }, 40_000, 2_000);
    check(after !== null, '3b-what-has-ended-is-not-shown-as-running');
} catch (e) { check(false, 'the-row-ran-to-its-end', e?.stack ?? e); }
await finish();
