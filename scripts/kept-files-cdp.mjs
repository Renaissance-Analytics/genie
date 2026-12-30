#!/usr/bin/env node
/**
 * SETTINGS, STORAGE: WHAT HELPERS' CHATS AND LONG RESULTS TAKE, AND A LIMIT (Tynn #1526), in the real app. On a TEST MACHINE, never a
 * desktop; Linux and Windows.
 *
 *   node scripts/kept-files-cdp.mjs [out-dir]   (the `kept-files` row of linux.sh and windows.ps1)
 *
 * The built app, agents with large files beside their chats, one of them running. Every press is a real one: the page as delivered, the
 * question with what goes now and what goes later, the limit, and on the disk only what the question named is gone. The running agent
 * loses nothing until it stops. Then a Claude Code that runs and does not say which chats it has open, an organisation's setting, and on Linux a disk that is nearly full: one notice, which opens the page.
 *
 * Out: a picture of each in both looks, proof.json. Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, statfsSync, symlinkSync, truncateSync, writeFileSync, writeSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'kept-files'));
const PORT = Number(process.env.KEPT_FILES_CDP_PORT ?? 9691);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'kept-files-'));
const home = join(root, 'home');
const data = join(root, 'user-data');
const genieHome = join(home, '.genie');
const runtime = join(genieHome, 'runtime');
mkdirSync(runtime, { recursive: true });
mkdirSync(data, { recursive: true });
mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
mkdirSync(join(home, 'AppData', 'Local'), { recursive: true });

// THE SEED. Fixture names only (no person).
const WS = { id: 'orbitapi', name: 'orbit-api' };
const DAY = 86_400_000, MB = 1024 ** 2;
const wsPath = join(homedir(), 'projects', WS.name);
mkdirSync(wsPath, { recursive: true });
writeFileSync(join(wsPath, 'project.json'), `${JSON.stringify({ name: WS.name }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WS.id, path: wsPath }], null, 2));
const agent = (n, name, provider) => ({ id: `agent_${n.repeat(16)}`, name, provider, chat: `${n.repeat(4)}-${n.repeat(2)}-4${n[0].repeat(3)}-8${n[0].repeat(3)}-${n.repeat(6)}` });
// The one that runs here is a stand-in for Codex, and kept a chat of Claude Code from before it changed its provider.
const ATLAS = agent('a1', 'atlas', 'claude'), MERIDIAN = agent('b2', 'meridian', 'codex'), BIRCH = agent('c3', 'birch', 'claude');
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([ATLAS, MERIDIAN, BIRCH].map((a) => ({
    id: a.id, workspaceId: WS.id, provider: a.provider, name: a.name, instructions: null, threadId: a.provider === 'claude' ? a.chat : null,
    ...(a.provider === 'claude' ? {} : { threadIds: { claude: a.chat } }),
    createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none',
})), null, 2));
writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2));

const claude = join(home, '.claude'), project = join(claude, 'projects', 'orbit-api');
/** A file of a size, nearly all of it a hole, that ends like a helper's chat last written so many days ago. */
function large(path, mb, last) {
    mkdirSync(dirname(path), { recursive: true });
    const end = `\n${last}`, size = Math.round(mb * MB);
    closeSync(openSync(path, 'w'));
    if (WIN) spawnSync('fsutil', ['sparse', 'setflag', path]);
    truncateSync(path, size - end.length);
    const fd = openSync(path, 'r+');
    writeSync(fd, end, size - end.length);
    closeSync(fd);
    return path;
}
const helper = (a, name, mb, days) => {
    const path = large(join(project, a.chat, 'subagents', `agent-${name}.jsonl`), mb, `${JSON.stringify({ type: 'assistant', timestamp: new Date(Date.now() - days * DAY).toISOString() })}\n`);
    writeFileSync(path.replace(/[.]jsonl$/, '.meta.json'), JSON.stringify({ agentType: 'general-purpose' }));
    return path;
};
const chatOf = (a) => join(project, `${a.chat}.jsonl`);
mkdirSync(project, { recursive: true });
for (const a of [ATLAS, MERIDIAN, BIRCH]) writeFileSync(chatOf(a), `${JSON.stringify({ type: 'user', sessionId: a.chat, timestamp: new Date().toISOString() })}\n`);
const FILES = {
    oldest: helper(ATLAS, 'a0001', 900, 60), old: helper(ATLAS, 'a0002', 700, 40), newer: helper(ATLAS, 'a0003', 500, 20), today: helper(ATLAS, 'a0004', 300, 0),
    long: large(join(project, ATLAS.chat, 'tool-results', 'toolu_01.txt'), 200, 'the end\n'),
    open: helper(MERIDIAN, 'b0001', 800, 50), openNewer: helper(MERIDIAN, 'b0002', 1500, 30),
    small: helper(BIRCH, 'c0001', 40, 90), result: large(join(project, BIRCH.chat, 'tool-results', 'toolu_02.txt'), 120, 'the end\n'),
};
const there = (names) => Object.fromEntries(names.map((n) => [n, existsSync(FILES[n])]));
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
// THE CLAUDE CODE OF THIS COMPUTER is a stand-in where its own installer puts it, newer than any there is, so that Genie does not update it.
// Its folder of settings has the place where the real one says which chats are open.
const SESSIONS = join(claude, 'sessions');
mkdirSync(SESSIONS, { recursive: true });
const bin = join(home, '.local', 'bin');
mkdirSync(join(bin, 'state'), { recursive: true });
copyFileSync(join(ROOT, 'scripts', 'stub-claude-cli-1067.mjs'), join(bin, 'stub-claude-cli-1067.mjs'));
writeFileSync(join(bin, 'state', 'version.txt'), '999.0.0');
writeFileSync(join(bin, 'node-path.txt'), process.execPath);
if (WIN) {
    const csc = join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const built = spawnSync(csc, ['/nologo', '/target:exe', '/platform:x64', `/out:${join(bin, 'claude.exe')}`, join(ROOT, 'scripts', 'stub-cli-exe-1067.cs')], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
    if (built.status !== 0) { console.error(`csc could not build the stand-in: ${(built.stdout + built.stderr).slice(-400)}`); process.exit(2); }
} else {
    const program = join(home, '.local', 'share', 'claude', 'versions', '999.0.0');
    mkdirSync(dirname(program), { recursive: true });
    writeFileSync(program, `#!/bin/sh\nexec "${process.execPath}" "${join(bin, 'stub-claude-cli-1067.mjs')}" "$@"\n`);
    chmodSync(program, 0o755);
    symlinkSync(program, join(bin, 'claude'));
}
/** One that says nothing: a program of that name, in a folder of its own, that only waits. */
const SILENT = join(root, 'another', WIN ? 'claude.exe' : 'claude');
mkdirSync(dirname(SILENT), { recursive: true });
copyFileSync(process.execPath, SILENT);
chmodSync(SILENT, 0o755);

class Cdp {
    #socket; #next = 1; #pending = new Map();
    static async connect(url) {
        const cdp = new Cdp();
        cdp.#socket = new WebSocket(url);
        cdp.#socket.addEventListener('message', (event) => {
            const frame = JSON.parse(event.data);
            const done = cdp.#pending.get(frame.id);
            if (typeof done === 'function') { cdp.#pending.delete(frame.id); done(frame); }
        });
        await new Promise((resolveOpen, reject) => { cdp.#socket.addEventListener('open', resolveOpen, { once: true }); cdp.#socket.addEventListener('error', () => reject(new Error('CDP socket error')), { once: true }); });
        return cdp;
    }
    send(method, params = {}, ms = 15_000) {
        const id = this.#next++;
        return new Promise((r, reject) => {
            const timer = setTimeout(() => { this.#pending.delete(id); reject(new Error(`no answer to ${method} within ${ms} ms`)); }, ms);
            this.#pending.set(id, (frame) => { clearTimeout(timer); r(frame); });
            this.#socket.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Code text, or a function run in the page with `args` as its arguments (scripts/cdp-call.mjs). */
    async evaluate(expression, ...args) {
        const asked = typeof expression === 'function' ? callFunction((m, p) => this.send(m, p), expression, args) : this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        const frame = await Promise.race([asked, sleep(30_000).then(() => { throw new Error(`no answer in 30 s: ${String(expression).slice(0, 80)}`); })]);
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
    close() { try { this.#socket.close(); } catch { /* closed */ } }
}

const nodeDir = dirname(process.execPath);
const env = {
    ...process.env,
    HOME: home, USERPROFILE: home, GENIE_HOME: genieHome,
    APPDATA: join(home, 'AppData', 'Roaming'),
    LOCALAPPDATA: join(home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'),
    GENIE2_CODEX_BINARY: stub, GENIE_PAGE_PROBE: '1',
    PATH: `${bin}${delimiter}${nodeDir}${delimiter}${process.env.PATH ?? ''}`,
};
for (const key of ['ANTHROPIC_API_KEY', 'GENIE2_CLAUDE_BINARY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
const electron = createRequire(import.meta.url)('electron');
const logFd = openSync(join(OUT, 'electron.log'), 'a');
const launch = () => spawn(electron, ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=basic']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: !WIN, windowsHide: false });
let app = launch();

const FILLER = join(root, 'filler');
const processes = () => (WIN ? '' : spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
/** A process of this run: its environment names this run's GENIE_HOME (Linux, /proc). */
const ownEnv = (pid) => { try { return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`GENIE_HOME=${genieHome}`); } catch { return false; } };
async function endEverything(last = true) {
    let left = false;
    let hostPid = null;
    try { hostPid = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    for (const p of processes()) if (p.args.includes(data) || p.args.includes(genieHome) || p.pid === hostPid) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (WIN) {
        const ended = await endOwnRun({ app, hostPid, since: RUN_BEGAN, log: say });
        if (!ended.ok) { left = true; say(`FAIL LEFT RUNNING by this row's own cleanup: ${ended.words}`); }
    } else {
        try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ }
        // Anything this run started carries its GENIE_HOME: one started while the app was going down (genie-host, its
        // children) is found by that and ended too, until none is left (10 s), and what stays is said.
        const ours = () => processes().filter((p) => p.pid !== process.pid && (p.args.includes(data) || p.args.includes(genieHome) || p.pid === hostPid || ownEnv(p.pid)));
        for (const until = Date.now() + 10_000; ours().length > 0 && Date.now() < until;) {
            for (const p of ours()) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
            await sleep(250);
        }
        const stayed = ours();
        if (stayed.length > 0) { left = true; say(`FAIL LEFT RUNNING by this row's own cleanup: ${stayed.map((p) => `${p.pid} ${p.args.slice(0, 120)}`).join('; ')}`); }
    }
    if (last) { try { rmSync(FILLER, { force: true }); rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ } }
    return left;
}
const finish = async (code) => { const left = await endEverything(); process.exit(left ? 1 : code); };
setTimeout(() => { say('FAIL the run\'s own deadline, 10 minutes'); finish(1); }, 10 * 60_000).unref?.();

const proof = { checks: [], notes: [], seen: {} };
const check = (name, ok, detail) => { proof.checks.push({ name, ok: Boolean(ok), detail }); say(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); return Boolean(ok); };

let main;
async function waitOn(cdp, label, expression, ms = 30_000) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
        try { if (await cdp.evaluate(...[].concat(expression))) return true; } catch { /* no document yet */ }
        await sleep(300);
    }
    proof.notes.push(`timed out waiting for ${label}`);
    say(`NOTE timed out waiting for ${label}`);
    return false;
}
const targets = async () => (await fetch(`http://127.0.0.1:${PORT}/json/list`, { signal: AbortSignal.timeout(5_000) })).json();
async function shot(cdp, name) {
    await sleep(700);
    const r = await cdp.send('Page.captureScreenshot', { format: 'png' });
    if (!r.result?.data) throw new Error(`${name}: no image came back`);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(r.result.data, 'base64'));
    say(`shot ${name}`);
}
async function click(cdp, selector) {
    const at = await cdp.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, reaches: Boolean(hit && (hit === el || el.contains(hit))) }; }, selector);
    if (!at || !at.reaches) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
/** The window that is up, connected, with its What's new closed. */
async function connected() {
    const page = await (async () => { const until = Date.now() + 90_000; while (Date.now() < until) { try { const p = mainWindow(await targets()); if (p) return p; } catch { /* not up */ } await sleep(500); } return null; })();
    if (!page) throw new Error('the Electron window never appeared on its debugger port');
    main = await Cdp.connect(page.webSocketDebuggerUrl);
    await main.send('Runtime.enable');
    await main.send('Page.enable');
    await waitForPageProbe(main);
    const up = await waitOn(main, 'the Dashboard', `Boolean(document.querySelector('[data-surface="dashboard"]'))`, 60_000);
    if (await waitOn(main, "the What's new window (if it shows)", `Boolean(document.querySelector('[data-action="whats-new-close"]'))`, 15_000)) await closeWhatsNew((e) => main.evaluate(e));
    await main.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });
    return up;
}
const go = (to) => main.evaluate((h) => { window.location.hash = h; return true; }, `#${to}`);
const words = (sel) => main.evaluate((q) => document.querySelector(q)?.innerText.replace(/[ \u00a0]+/g, ' ') ?? null, sel);
const seen = (label, sel, ms = 30_000) => waitOn(main, label, [(q) => document.querySelector(q) !== null, sel], ms);
const gone = (label, sel, ms = 30_000) => waitOn(main, label, [(q) => document.querySelector(q) === null, sel], ms);
async function press(sel) { for (const until = Date.now() + 20_000; Date.now() < until; await sleep(250)) if (await click(main, sel)) return; throw new Error(`could not press ${sel}`); }
async function both(name) {
    for (const look of ['light', 'dark']) {
        await main.evaluate((v) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true), look);
        await waitOn(main, `Genie ${look}`, [(v) => document.documentElement.classList.contains('dark') === (v === 'dark'), look], 10_000);
        await shot(main, `${name}-${look}`);
    }
}
/** The two choices as drawn: which one holds, and whether they can be pressed. */
const choices = () => main.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-kept-choice]')].map((e) => { const i = e.querySelector('input'); return [e.getAttribute('data-kept-choice'), { on: i.checked, off: i.disabled }]; })));
const rows = () => main.evaluate(() => [...document.querySelectorAll('[data-kept-agent]')].map((e) => e.innerText.split(String.fromCharCode(10)).map((l) => l.trim()).filter(Boolean)));
const LIMIT = '[data-kept-choice="limit"] input', EVERYTHING = '[data-kept-choice="everything"] input';

let failed = false;
try {
    check('0. the app is up, on a seeded home of its own', await connected());
    await main.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), MERIDIAN.id);
    check('0. one agent runs', await waitOn(main, 'its session', [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), MERIDIAN.id], 60_000));

    // 1. AS DELIVERED: everything is kept.
    await go('genie://settings/storage');
    await seen('the sizes', '[data-kept-agent]');
    const first = { total: await words('[data-kept-total]'), rows: await rows(), choices: await choices() };
    check('1. as delivered: the sizes, the largest agent first, and Keep everything holds', first.total === '4.9 GB' && first.rows.map((r) => r[0].split(' ')[0]).join() === 'atlas,meridian,birch' && first.choices.everything?.on && !first.choices.limit?.on, first);
    await both('1-as-delivered');

    // 2. THE QUESTION says what goes now and what goes later. Put away, nothing is set and nothing went.
    await press(LIMIT);
    await seen('the count', '[data-kept-now]', 60_000);
    const question = { now: await words('[data-kept-now]'), later: await words('[data-kept-later]'), button: await words('[data-action="kept-set"]') };
    check('2. the question: 1 file of atlas now, one of the running agent later, and the button says how much', /^1 file, 900([.]0)? MB, of 1 agent$/.test(question.now ?? '') && /^800([.]0)? MB of meridian, when it next stops$/.test(question.later ?? '') && /remove 900([.]0)? MB$/.test(question.button ?? ''), question);
    await both('2-the-question');
    await press('[data-action="kept-cancel"]');
    await gone('the question', '[data-kept-question]');
    const cancelled = { choices: await choices(), files: there(Object.keys(FILES)) };
    check('2. put away: nothing is set, every file is there', cancelled.choices.everything?.on && Object.values(cancelled.files).every(Boolean), cancelled);

    // 3. SET. A file that came after the question opened stays, though it is the oldest.
    await press(LIMIT);
    await seen('the count again', '[data-kept-now]', 60_000);
    FILES.since = helper(ATLAS, 'a0005', 600, 100);
    const chats = [ATLAS, MERIDIAN, BIRCH].map((a) => readFileSync(chatOf(a), 'utf8'));
    await press('[data-action="kept-set"]');
    await seen('what was removed', '[data-kept-last]', 60_000);
    const set = { last: await words('[data-kept-last]'), waits: await words('[data-kept-waits]'), choices: await choices(), files: there(Object.keys(FILES)), fields: await words('[data-kept-choice="limit"]') };
    check('3. what the question named is gone, and nothing else', set.files.oldest === false && Object.entries(set.files).every(([n, is]) => n === 'oldest' || is) && !existsSync(FILES.oldest.replace(/[.]jsonl$/, '.meta.json')), set.files);
    check('3. the page says so, and what is still kept for the running agent', /1 file, 900([.]0)? MB, of 1 agent/.test(set.last ?? '') && /800([.]0)? MB is still kept because 1 agent is open/.test(set.waits ?? '') && set.choices.limit?.on && !set.choices.everything?.on, set);
    check('3. the names of the two values stand on one line, and each agent names its workspace', await main.evaluate(() => { const tall = [...document.querySelectorAll('[data-kept-choice="limit"] span.whitespace-nowrap')].map((e) => { const r = document.createRange(); r.selectNode(e.firstChild); return r.getClientRects().length; }); return tall.length === 2 && tall.every((n) => n === 1); }) && (await rows()).every((r) => /orbit-api$/.test(r[0])), await rows());
    check("3. no agent's own chat was touched", [ATLAS, MERIDIAN, BIRCH].every((a, i) => readFileSync(chatOf(a), 'utf8') === chats[i]));
    await both('3-the-limit-on');
    const values = () => main.evaluate(() => [...document.querySelectorAll('[data-kept-choice="limit"] span.whitespace-nowrap > :last-child')].map((e) => Math.round(e.getBoundingClientRect().width)));
    const wide = await values();
    const high = await main.evaluate(() => [...document.querySelectorAll('[data-kept-choice="limit"] span.whitespace-nowrap')].map((e) => Math.round(e.getBoundingClientRect().height)));
    check('3. in a wide window each value stands beside its name', high.length === 2 && high.every((h) => h < 44), high);
    await main.send('Emulation.setDeviceMetricsOverride', { width: 480, height: 1000, deviceScaleFactor: 1, mobile: false });
    await both('3-the-limit-on-narrow');
    const narrow = await values();
    check('3. in a narrow window the two values are as wide as in a wide one', wide.length === 2 && narrow.every((w, i) => w >= wide[i]), { wide, narrow });
    await main.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false });

    // 4. THE RUNNING AGENT stops: now its part goes.
    await main.evaluate((id) => Promise.resolve(window.genieTest.stopAgent(id)).then((r) => JSON.stringify(r ?? null)), MERIDIAN.id);
    for (const until = Date.now() + 30_000; existsSync(FILES.open) && Date.now() < until;) await sleep(250);
    const stopped = there(['open', 'openNewer']);
    check('4. it stopped: its oldest file went, the newer one stays', !stopped.open && stopped.openNewer, stopped);
    check('4. the page has nothing left to wait for', await gone('the line about open agents', '[data-kept-waits]'));

    // 4b. A CLAUDE CODE THAT RUNS AND DOES NOT SAY which chats it has open: nothing goes, and the page says why. Then it ends.
    renameSync(SESSIONS, `${SESSIONS}-away`);
    const silent = spawn(SILENT, ['-e', 'setInterval(() => {}, 1000)'], { env, stdio: 'ignore', windowsHide: true });
    const old = helper(MERIDIAN, 'b0003', 2100, 100);
    await press('[data-action="kept-measure"]');
    const said = await seen('why nothing is removed', '[data-kept-unsure="chats"]', 60_000), line = await words('[data-kept-unsure]');
    check('4b. one runs that does not say what it has open: one line says so, no limit can be set, the one that is set can be ended', said && line === 'Genie removes nothing now, because Claude Code is running and does not say which chats it has open.' && (await choices()).limit?.off && !(await choices()).everything?.off, { line, choices: await choices() });
    await both('4-which-chats-are-open-is-not-known');
    await main.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), MERIDIAN.id);
    const ran = await waitOn(main, 'its session', [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), MERIDIAN.id], 60_000);
    await main.evaluate((id) => Promise.resolve(window.genieTest.stopAgent(id)).then((r) => JSON.stringify(r ?? null)), MERIDIAN.id);
    const ended = await waitOn(main, 'its end', [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running !== true), MERIDIAN.id], 30_000);
    await sleep(5_000);
    check('4b. the agent ran and stopped, and its oldest file is still there', ran && ended && existsSync(old), { ran, ended });
    silent.kill('SIGKILL');
    renameSync(`${SESSIONS}-away`, SESSIONS);
    await press('[data-action="kept-measure"]');
    check('4b. it has ended: the line goes, and a limit can be set', await gone('the line', '[data-kept-unsure]', 60_000) && !(await choices()).limit?.off, await choices());

    // 5. KEEP EVERYTHING is one press.
    await press(EVERYTHING);
    check('5. Keep everything holds again', await waitOn(main, 'keep everything', [(q) => document.querySelector(q)?.checked === true, EVERYTHING], 20_000), await choices());

    // 5b. THE WAY THERE from a workspace's own Storage tab is a button.
    await go(`genie://workspace/${WS.id}?view=storage`);
    check("5b. a workspace's Storage tab has the button", await seen('the button', '[data-action="storage-settings"]') && (await words('[data-action="storage-settings"]')) === 'Open Storage settings', await words('[data-storage]'));
    const frames = await main.evaluate(() => ['storage-measure', 'storage-settings'].map((n) => { const s = getComputedStyle(document.querySelector(`[data-action="${n}"]`)); return `${s.borderTopWidth} ${s.borderTopColor}`; }));
    check('5b. it has the frame of the button beside it', frames[0] === frames[1] && !frames[0].startsWith('0px'), frames);
    await both('3-the-workspace-storage-tab');
    await press('[data-action="storage-settings"]');
    check('5b. it opens the page', await seen('the page', '[data-kept-files]'));

    // 6. AN ORGANISATION says how long: neither can be chosen, and the page says why.
    const organisation = join(claude, 'remote-settings.json');
    writeFileSync(organisation, JSON.stringify({ cleanupPeriodDays: 30 }));
    await press('[data-action="kept-measure"]');
    check('6. an organisation decides: said, and nothing can be chosen', await seen('its line', '[data-kept-organisation="says"]') && Object.values(await choices()).every((c) => c.off), await choices());
    await both('4-an-organisation');
    rmSync(organisation, { force: true });

    // 7. THE DISK IS NEARLY FULL: only where a file can be given its room at once.
    if (!WIN) {
        await main.close();
        if (await endEverything(false)) throw new Error('the first Genie did not end');
        const free = () => { const s = statfsSync(project); return s.bavail * s.bsize; };
        const filled = spawnSync('fallocate', ['-l', String(Math.max(1, Math.round(free() - 3.2 * 1024 * MB))), FILLER], { encoding: 'utf8' });
        check('7. CONTROL: under 5 GB is free', filled.status === 0 && free() < 5 * 1024 * MB && free() > MB, { free: free(), said: filled.stderr });
        app = launch();
        await connected();
        const ITEM = '[data-deck-item="genie:disk-nearly-full"]';
        await go('genie://dashboard');
        check('7. one notice on the Dashboard', await seen('the notice', ITEM, 90_000) && (await main.evaluate((q) => document.querySelectorAll(q).length, ITEM)) === 1, await words(ITEM));
        await both('5-the-disk-is-nearly-full');
        const open = await main.evaluate((q) => { const b = [...document.querySelectorAll(`${q} button`)].find((e) => e.innerText.trim() === 'Open Storage'); b?.setAttribute('data-row-press', ''); return Boolean(b); }, ITEM);
        if (open) await press('[data-row-press]');
        check('7. Open Storage opens the page', open && await seen('the page', '[data-kept-files]'));
        await go('genie://dashboard');
        check('7. and the notice is put away', await gone('the notice', ITEM));
    } else proof.notes.push('the nearly full disk is proven on Linux');
} catch (error) {
    failed = true;
    say(`FAIL ${error?.stack ?? error}`);
    proof.error = String(error?.message ?? error);
    try { if (main) await shot(main, '99-failed'); } catch { /* no window */ }
}
main?.close();
proof.ok = !failed && proof.checks.every((c) => c.ok);
writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
say(proof.ok ? 'ALL PROVEN' : `NOT PROVEN: ${proof.checks.filter((c) => !c.ok).map((c) => c.name).join('; ') || proof.error}`);
await finish(proof.ok ? 0 : 1);
