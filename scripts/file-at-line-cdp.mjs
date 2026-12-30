#!/usr/bin/env node
/**
 * A FILE OPENED AT A LINE SHOWS THAT LINE, in the real app (Tynn #1543). On a TEST MACHINE, never a desktop; Linux and Windows.
 *
 *   node scripts/file-at-line-cdp.mjs [out-dir]   (the `file-at-line` row of linux.sh and windows.ps1)
 *
 * The built app and a stub agent that answers with links to files at a line, then asks a question that names the same files.
 * Each link and each chip is clicked with the mouse, and the line has to stand inside the part of the page a person sees: on the
 * first opening, when the file was scrolled away meanwhile, when another file is opened at the same number, when the file is
 * open in another tab, in a large file, and at the end of a file that is shorter. Scrolled away, it stays away.
 * A file then opened from its tab, with no line asked for, has none marked.
 *
 * Out: a picture of each, proof.json. Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { isGeniePage, mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'file-at-line'));
const PORT = Number(process.env.FILE_AT_LINE_CDP_PORT ?? 9687);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'file-at-line-'));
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
const AGENT = { key: 'meridian', id: `agent_${'d5'.repeat(16)}` };
// A folder of this run's own: other rows leave theirs behind, and what Genie wrote there would be committed here instead of new.
mkdirSync(join(homedir(), 'projects'), { recursive: true });
const wsPath = mkdtempSync(join(homedir(), 'projects', `${WS.name}-`));
writeFileSync(join(wsPath, 'project.json'), `${JSON.stringify({ name: WS.name }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WS.id, path: wsPath }], null, 2));
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([{
    id: AGENT.id, workspaceId: WS.id, provider: 'codex', name: AGENT.key, instructions: null, threadId: null,
    createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none',
}], null, 2));
writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2));

// THE FILES: line n of a code file says its number, so a picture shows where it stands.
mkdirSync(join(wsPath, 'notes'), { recursive: true });
const code = (name, lines) => Array.from({ length: lines }, (_, i) => `export const ${name}${i + 1} = ${i + 1};`).join('\n');
const FILES = { long: { path: 'notes/long.ts', line: 600 }, other: { path: 'notes/other.ts', line: 600 }, large: { path: 'notes/large.txt', line: 9000 }, mid: { path: 'notes/mid.txt', line: 5000 }, short: { path: 'notes/short.ts', line: 5000, last: 300 } };
writeFileSync(join(wsPath, FILES.long.path), code('part', 900));
writeFileSync(join(wsPath, FILES.other.path), code('piece', 900));
const plain = (lines) => Array.from({ length: lines }, (_, i) => `line ${i + 1} ${'abcdefghij'.repeat(8)}`).join('\n');
writeFileSync(join(wsPath, FILES.large.path), plain(12_000));
// A question shows files up to 512 KB (main/question-files.ts); this one is just under it.
writeFileSync(join(wsPath, FILES.mid.path), plain(5_600));
writeFileSync(join(wsPath, FILES.short.path), code('bit', FILES.short.last));
// A file that is changed on disk later on, for a comparison with its last commit.
const CHANGED = 'notes/changed.ts';
writeFileSync(join(wsPath, CHANGED), `${code('was', 12)}\n`);
// Two small files, one on each side of the limit for the marks of changed lines (4,000 lines, core/large-file.ts).
const MARKED = { 'notes/lines-3900.txt': 3900, 'notes/lines-4200.txt': 4200 };
for (const [path, n] of Object.entries(MARKED)) writeFileSync(join(wsPath, path), Array.from({ length: n }, (_, i) => `row ${i + 1}`).join('\n'));
for (const args of [['init', '-q', '-b', 'main'], ['add', '.'], ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'a']]) {
    const r = spawnSync('git', args, { cwd: wsPath, encoding: 'utf8' });
    if (r.status !== 0) { console.error(`git ${args[0]}: ${r.stderr}`); process.exit(2); }
}
const named = Object.values(FILES).map((f) => `${f.path}:${f.line}`);
const REPLY = `Look at these: ${named.map((n) => `[file:${n}|${n}]`).join(', ')}.`;
const QUESTIONS = [{ header: 'Parts', question: `Which of these is right? ${named.map((n) => `\`${n}\``).join(', ')}`, options: [{ label: 'The first' }, { label: 'The second' }] }];
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
const ASK_MARKER = join(tmpdir(), 'genie-stub-codex-ask'), REPLY_MARKER = join(tmpdir(), 'genie-stub-codex-reply');
for (const f of [REPLY_MARKER, ASK_MARKER, `${ASK_MARKER}.asked`, `${ASK_MARKER}.result`, join(tmpdir(), 'genie-stub-codex-plan'), join(tmpdir(), 'genie-stub-codex-ticker')]) rmSync(f, { force: true });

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
    PATH: `${nodeDir}${delimiter}${process.env.PATH ?? ''}`,
};
for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
const electron = createRequire(import.meta.url)('electron');
const logFd = openSync(join(OUT, 'electron.log'), 'a');
const app = spawn(electron, ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=basic']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: !WIN, windowsHide: false });

const processes = () => (WIN ? '' : spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
/** A process of this run: its environment names this run's GENIE_HOME (Linux, /proc). */
const ownEnv = (pid) => { try { return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`GENIE_HOME=${genieHome}`); } catch { return false; } };
async function endEverything() {
    let left = false;
    for (const f of [ASK_MARKER, REPLY_MARKER]) rmSync(f, { force: true });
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
    try { rmSync(root, { recursive: true, force: true }); } catch { /* the VM is deleted anyway */ }
    return left;
}
const finish = async (code) => { const left = await endEverything(); process.exit(left ? 1 : code); };
setTimeout(() => { say('FAIL the run\'s own deadline, 10 minutes'); finish(1); }, 10 * 60_000).unref?.();

const proof = { checks: [], notes: [], seen: {} };
const check = (name, ok, detail) => { proof.checks.push({ name, ok: Boolean(ok), detail }); say(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); return Boolean(ok); };

let main;
let ask;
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
const questionTarget = async () => (await targets()).find((t) => t.type === 'page' && t.webSocketDebuggerUrl && isGeniePage(t.url, 'question')) ?? null;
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
/** Where line `n` stands: `inView` = its middle is inside every box around it that cuts off, so a person sees it. */
function lineAt(sel, n) {
    const box = document.querySelector(sel), area = box?.querySelector('textarea');
    if (!area) return { inView: false, why: 'no editor' };
    const css = getComputedStyle(area), row = parseFloat(css.lineHeight), y = area.getBoundingClientRect().top + parseFloat(css.paddingTop) + (n - 0.5) * row;
    let top = 0, bottom = innerHeight;
    for (let e = area.parentElement; e; e = e.parentElement) if (getComputedStyle(e).overflowY !== 'visible') { const r = e.getBoundingClientRect(); top = Math.max(top, r.top); bottom = Math.min(bottom, r.bottom); }
    return { inView: y > top && y < bottom, y: Math.round(y), top: Math.round(top), bottom: Math.round(bottom), marked: box.querySelector('[data-fancy-code-highlight-line]')?.getAttribute('data-fancy-code-highlight-line') ?? null, lines: area.value.split('\n').length };
}
/** Everything around the text that scrolls, to its top: what a person does with the wheel. */
function toTheTop(sel) {
    for (let e = document.querySelector(sel)?.querySelector('textarea') ?? null; e; e = e.parentElement) if (e.scrollTop > 0) e.scrollTop = 0;
    return true;
}
/** One place that shows files (`cdp`, the box of a file, what opens it): each of the four files at its line, and what moves it. */
async function place(cdp, name, box, opener, large) {
    const reads = async (file, line) => { const at = await cdp.evaluate(lineAt, box(file), line); return at; };
    const opens = async (key, what) => {
        const f = FILES[key], line = f.last ?? f.line;
        const clicked = await click(cdp, opener(f));
        await waitOn(cdp, `${f.path} in ${name}`, [(sel) => Boolean(document.querySelector(sel)?.querySelector('textarea')?.value), box(f)], 20_000);
        for (const until = Date.now() + 5_000; Date.now() < until && !(await reads(f, line)).inView;) await sleep(250);
        const at = await reads(f, line);
        check(`${name}: ${what}: line ${line} is in view`, clicked && at.inView && at.lines >= line, { clicked, ...at });
        if (f.last === undefined) check(`${name}: ${what}: line ${line} is marked`, at.marked === String(line), at.marked);
        await shot(cdp, `${name}-${what.replaceAll(' ', '-')}`);
    };
    const away = async (key) => {
        await cdp.evaluate(toTheTop, box(FILES[key]));
        await sleep(400);
        const at = await reads(FILES[key], FILES[key].line);
        check(`${name}: CONTROL: scrolled to the top, line ${FILES[key].line} is not in view`, !at.inView && at.lines > 1, at);
    };
    await opens('long', 'a file opened at a line');
    await away('long');
    await opens('long', 'the same link after scrolling away');
    await opens('other', 'another file at the same number');
    await opens('long', 'back to the first file');
    await opens(large, 'a large file');
    await opens('short', 'a line past the end');
    await opens('long', 'the first file again');
    await away('long');
    await sleep(3_000);
    const stays = await reads(FILES.long, FILES.long.line);
    check(`${name}: scrolled away, it is not pulled back`, !stays.inView, stays);
}

let failed = false;
try {
    const page = await (async () => { const until = Date.now() + 90_000; while (Date.now() < until) { try { const p = mainWindow(await targets()); if (p) return p; } catch { /* not up */ } await sleep(500); } return null; })();
    if (!page) throw new Error('the Electron window never appeared on its debugger port');
    main = await Cdp.connect(page.webSocketDebuggerUrl);
    await main.send('Runtime.enable');
    await main.send('Page.enable');
    await waitForPageProbe(main);
    check('0. the app is up, on a seeded home of its own', await waitOn(main, 'the Dashboard', `Boolean(document.querySelector('[data-surface="dashboard"]'))`, 60_000));
    if (await waitOn(main, "the What's new window (if it shows)", `Boolean(document.querySelector('[data-action="whats-new-close"]'))`, 15_000)) {
        const closed = await closeWhatsNew((e) => main.evaluate(e));
        check("0b. the What's new window is closed with its Close button", closed.closed);
    }

    await main.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    // THE CHAT: the agent answers with a link to each file at its line.
    writeFileSync(REPLY_MARKER, JSON.stringify({ owner: process.pid, text: REPLY }));
    await main.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, AGENT.id);
    await main.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), AGENT.id);
    await waitOn(main, `${AGENT.key}'s session`, [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), AGENT.id], 60_000);
    await main.evaluate((id) => window.genieTest.prompt(id, 'where is it?').then((r) => JSON.stringify(r)), AGENT.id);
    const link = (f) => `[data-chat-message][data-who="agent"] a[href*="${f.path.split('/').pop()}"]`;
    if (!check('1. the agent answered with a link to each file', await waitOn(main, 'the links', [(sels) => sels.every((sel) => document.querySelector(sel) !== null), Object.values(FILES).map(link)], 60_000))) throw new Error('no links in the chat');
    await place(main, 'chat', (f) => `[data-file-column="${f.path}"]`, link, 'large');
    const byHand = await click(main, `[data-file-tab="${FILES.other.path}"] button`);
    await waitOn(main, 'the other file from its tab', [(sel) => Boolean(document.querySelector(sel)?.querySelector('textarea')?.value), `[data-file-column="${FILES.other.path}"]`], 20_000);
    await sleep(500);
    const plainly = await main.evaluate(lineAt, `[data-file-column="${FILES.other.path}"]`, 1);
    check('chat: another file opened from its tab has no line marked', byHand && plainly.lines === 900 && plainly.marked === null, { byHand, ...plainly });
    await shot(main, 'chat-a-file-from-its-tab');

    // THE QUESTION: it names the same files, and each is a chip.
    rmSync(REPLY_MARKER, { force: true });
    writeFileSync(ASK_MARKER, JSON.stringify({ owner: process.pid, questions: QUESTIONS }));
    await main.evaluate((id) => window.genieTest.prompt(id, 'ask me which is right').then((r) => JSON.stringify(r)), AGENT.id);
    let qt = null;
    for (const until = Date.now() + 60_000; !qt && Date.now() < until;) { try { qt = await questionTarget(); } catch { /* not up */ } if (!qt) await sleep(500); }
    if (!check('2. the agent asked, and the question window opened', qt !== null)) throw new Error('no question window');
    ask = await Cdp.connect(qt.webSocketDebuggerUrl);
    await ask.send('Runtime.enable');
    await ask.send('Page.enable');
    await ask.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await waitOn(ask, 'the chips', `document.querySelectorAll('[data-question-file]').length >= 5`);
    await place(ask, 'question', (f) => `[data-question-drawer="${f.path}"]`, (f) => `[data-question-file="${f.path}"]`, 'mid');

    // ONE LOOK IN ONE WINDOW (Tynn #1548): Genie's setting one way and the computer the other, changed while the window and its file are open.
    await click(ask, `[data-question-file="${FILES.long.path}"]`);
    await waitOn(ask, 'the file for its look', [(sel) => Boolean(document.querySelector(sel)?.querySelector('textarea')?.value), `[data-question-drawer="${FILES.long.path}"]`], 20_000);
    for (const [look, computer] of [['light', 'dark'], ['dark', 'light']]) {
        await ask.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: computer }] });
        await main.evaluate((v) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true), look);
        const both = () => ask.evaluate((sel) => {
            const light = (e) => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor.match(/[\d.]+/g)?.map(Number) ?? []; if (c.length === 3 || c[3] > 0.5) return (c[0] + c[1] + c[2]) / 3 > 127 ? 'light' : 'dark'; } return null; };
            return { computer: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', window: light(document.querySelector('[data-question-file]')), file: light(document.querySelector(sel)?.querySelector('[data-fancy-code-panel]')) };
        }, `[data-question-drawer="${FILES.long.path}"]`);
        for (const until = Date.now() + 8_000; Date.now() < until;) { const at = await both(); if (at.window === look && at.file === look) break; await sleep(250); }
        const at = await both();
        check(`look: Genie ${look}, the computer ${computer}: the open window and the file in it are ${look}`, at.computer === computer && at.window === look && at.file === look, at);
        await shot(ask, `look-genie-${look}-computer-${computer}`);
    }

    // A COMPARISON, in Genie's own window (Tynn #1548): the file with its last commit, asked for with Show diff.
    const column = `[data-file-column="${CHANGED}"]`, compared = '[data-blind-diff] [data-fancy-diff]';
    await main.evaluate((id, f) => { window.location.hash = `#genie://workspace/${id}?files=${encodeURIComponent(f)}`; return true; }, WS.id, CHANGED);
    await waitOn(main, 'the file to compare', [(sel) => Boolean(document.querySelector(sel)?.querySelector('textarea')?.value), column], 20_000);
    writeFileSync(join(wsPath, CHANGED), `${code('was', 4)}\n${code('now', 5)}\n`);
    await waitOn(main, 'Show diff', `Boolean(document.querySelector('[data-action="show-diff"]'))`, 30_000);
    const asked = await click(main, '[data-action="show-diff"]');
    check('comparison: Show diff shows one', await waitOn(main, 'the comparison', [(sel) => document.querySelector(sel) !== null, compared], 20_000) && asked);
    for (const [look, computer] of [['light', 'dark'], ['dark', 'light']]) {
        await main.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: computer }] });
        await main.evaluate((v) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true), look);
        const both = () => main.evaluate((sel) => {
            const bright = (colour) => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = colour; c.fillRect(0, 0, 1, 1); const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data; return a < 128 ? null : (r + g + b) / 3 > 127; };
            const ground = (e) => { for (; e; e = e.parentElement) { const is = bright(getComputedStyle(e).backgroundColor); if (is !== null) return is ? 'light' : 'dark'; } return null; };
            // What a person sees behind it: every ground up to the window's, laid over each other.
            const over = (e) => { const all = []; for (; e; e = e.parentElement) all.unshift(getComputedStyle(e).backgroundColor); const c = document.createElement('canvas').getContext('2d'); for (const colour of ['#fff', ...all]) { c.fillStyle = colour; c.fillRect(0, 0, 1, 1); } const [r, g, b] = c.getImageData(0, 0, 1, 1).data; return (r + g + b) / 3 > 127 ? 'light' : 'dark'; };
            const diff = document.querySelector(sel);
            // The lines that were removed and added: their own ground, and the words on it.
            const changed = [...diff?.querySelectorAll('[data-fancy-diff-hunk-type]:not([data-fancy-diff-hunk-type="equal"]) [role="row"]') ?? []].map((e) => ({ own: getComputedStyle(e).backgroundColor, ground: over(e), words: bright(getComputedStyle(e).color) ? 'light' : 'dark' }));
            return { lines: changed.length, unlike: changed.filter((l) => l.ground !== (document.documentElement.classList.contains('dark') ? 'dark' : 'light') || l.words === l.ground || l.own === 'rgba(0, 0, 0, 0)').slice(0, 2), computer: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', window: document.documentElement.classList.contains('dark') ? 'dark' : 'light', ground: ground(diff), words: diff && bright(getComputedStyle(diff).color) ? 'light' : 'dark' };
        }, compared);
        const right = (at) => at.computer === computer && at.window === look && at.ground === look && at.words !== look && at.lines > 0 && at.unlike.length === 0;
        for (const until = Date.now() + 8_000; Date.now() < until && !right(await both());) await sleep(250);
        const at = await both();
        check(`comparison: Genie ${look}, the computer ${computer}: it is ${look}, its words readable on it, also on the lines that changed`, right(at), at);
        await shot(main, `comparison-genie-${look}-computer-${computer}`);
    }

    // THE MARKS OF CHANGED LINES (Tynn #1528): typed into a file of 3,900 lines the line is marked; in one of 4,200 there are none, and the tab says so.
    for (const [path, n] of Object.entries(MARKED)) {
        const tab = `[data-file-column="${path}"]`;
        await main.evaluate((id, f) => { window.location.hash = `#genie://workspace/${id}?files=${encodeURIComponent(f)}`; return true; }, WS.id, path);
        await waitOn(main, path, [(sel) => Boolean(document.querySelector(sel)?.querySelector('textarea')?.value), tab], 20_000);
        await main.evaluate((sel) => { const t = document.querySelector(sel).querySelector('textarea'); t.focus(); t.setSelectionRange(0, 0); return true; }, tab);
        await main.send('Input.insertText', { text: 'new ' });
        await sleep(1_000);
        const at = await main.evaluate((sel) => { const e = document.querySelector(sel); return { typed: e.querySelector('textarea').value.startsWith('new row 1'), marks: e.querySelectorAll('[data-diff]').length, says: document.querySelector('[data-file-large]')?.textContent ?? null }; }, tab);
        check(`marks: ${n} lines: ${n > 4000 ? 'none, and the tab says so' : 'the changed line has its mark, and the tab says nothing'}`, at.typed && (n > 4000 ? at.marks === 0 && at.says === 'Shown without change marks.' : at.marks > 0 && at.says === null), at);
        await shot(main, `marks-${n}-lines`);
    }

    // THE REPOSITORY PANEL (Tynn #1548): the same file with its last commit, before beside after. Each line stands on its own, what is
    // new has a green ground and what is gone a red one, on the window's own ground in both looks. And a button elsewhere in Genie keeps
    // its own frame when it is reached with the keys: the panel's sheet is loaded for the whole window.
    const file = `[data-git-path="${CHANGED}"]`, lines = '[data-repo-panel] [data-git-diff-lines="split"]';
    await main.evaluate((id) => { window.location.hash = `#genie://workspace/${id}?view=terminals`; return true; }, WS.id);
    const presses = async (label, sel) => { for (const until = Date.now() + 20_000; Date.now() < until; await sleep(250)) if (await click(main, sel)) return true; check(`repository: ${label}`, false); return false; };
    await presses('the menu of panels', '[data-action="add-plugin-pane"]');
    await presses('its line in the menu', '[data-plugin-panel="ai.genie.repository/changes"]');
    await presses('the changed file', `${file} label`);
    check('repository: the changed file shows its lines', await waitOn(main, 'its lines', [(sel) => document.querySelector(sel) !== null, lines], 20_000));
    /** The panel as it is drawn now: its colours, and what stands beside what. */
    function panelNow() {
        const $ = (sel) => document.querySelector(`[data-repo-panel] ${sel}`), $$ = (sel) => [...document.querySelectorAll(`[data-repo-panel] ${sel}`)];
        const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
        const paint = (colours) => { c.fillStyle = '#fff'; c.fillRect(0, 0, 1, 1); for (const colour of colours) { c.fillStyle = colour; c.fillRect(0, 0, 1, 1); } return [...c.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const at = (e) => { const over = []; for (; e; e = e.parentElement) over.unshift(getComputedStyle(e).backgroundColor); return paint(over); };
        const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, middle: r.top + r.height / 2, height: r.height }; };
        const words = (e) => { const r = document.createRange(); r.selectNodeContents(e); return box(r); };
        const [added, gone, same] = ['addition', 'deletion', 'context'].map((kind) => $$(`[data-git-diff-line][data-kind="${kind}"]`));
        const all = $$('[data-git-diff-lines]').flatMap((h) => { const right = h.querySelector('[data-git-diff-side="after"]'); return [...(right ?? h).querySelectorAll('[data-git-diff-line]')]; });
        const sides = ['before', 'after'].map((side) => $(`[data-git-diff-side="${side}"]`)).map((e) => (e ? box(e) : null));
        const files = $$('li[data-git-path]').map((e) => { const [name, label] = [words(e.querySelector('label')), box(e.lastElementChild)]; return { sameLine: Math.abs(name.middle - label.middle) < 4, apart: Math.round(label.left - name.right), inside: label.right <= box(e).right + 1 }; });
        // Each line number with the room to the edges of its column, and the width a number of five digits needs there.
        const numbers = $$('[data-git-line-no]').filter((e) => e.textContent.trim() !== '').map((e) => { const [own, text] = [box(e), words(e)], digits = e.textContent.trim().length; return { left: Math.round(text.left - own.left), right: Math.round(own.right - text.right), five: (text.right - text.left) / digits * 5 + 16 <= own.right - own.left }; });
        const head = $('[data-git-working-tree] header'), list = $('[data-git-working-tree]'), button = $('[data-action="repo-diff-mode"]'), changes = $('[data-repo-diff-head] strong'), edge = getComputedStyle(button);
        return {
            added: at(added[0]), gone: at(gone[0]), same: at(same[0]), words: paint([getComputedStyle(added[0]).color]), list: at(list), listWords: paint([getComputedStyle(list).color]),
            lines: all.length, rows: new Set(all.map((e) => Math.round(e.getBoundingClientRect().top))).size, beside: Boolean(sides[0] && sides[1] && sides[1].left >= sides[0].right - 1),
            numbers: numbers.length, numbersWrong: numbers.filter((n) => n.left < 8 || n.right < 8 || !n.five).slice(0, 2),
            files: files.length, filesWrong: files.filter((f) => !f.sameLine || f.apart < 4 || !f.inside).length,
            branch: Math.round(box(head.lastElementChild).left - words(head.firstElementChild).right), changes: Math.round(box(button).left - words(changes).right),
            button: { says: button.innerText.trim(), edge: `${edge.borderTopWidth} ${edge.borderTopColor}`, ground: edge.backgroundColor, height: Math.round(box(button).height), onlyOne: $$('[data-git-diff-mode-toggle]').every((e) => e.offsetParent === null) },
        };
    }
    for (const width of [1440, 480]) {
        await main.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        await sleep(700);
        for (const look of ['light', 'dark']) {
            await main.evaluate((v) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true), look);
            await waitOn(main, `Genie ${look}`, [(v) => document.documentElement.classList.contains('dark') === (v === 'dark'), look], 10_000);
            for (const way of ['side-by-side', 'one-below-the-other']) {
                const name = `repository, ${width}, Genie ${look}, ${way}`;
                await sleep(500);
                const drawn = await main.evaluate(panelNow), dark = look === 'dark', split = way === 'side-by-side';
                const mean = (c) => (c[0] + c[1] + c[2]) / 3, ground = (c) => (dark ? mean(c) < 90 : mean(c) > 165);
                check(`${name}: what is new is green and what is gone is red`, drawn.added[1] > drawn.added[0] + 12 && drawn.gone[0] > drawn.gone[1] + 12, drawn);
                check(`${name}: each line on its own${split ? ', before beside after' : ''}`, drawn.lines === (split ? 8 : 16) && drawn.rows === drawn.lines && drawn.beside === split, drawn);
                check(`${name}: the ground is ${look}, its words readable on it`, ground(drawn.same) && ground(drawn.list) && !ground(drawn.words) && !ground(drawn.listWords), drawn);
                check(`${name}: each line number has room on both sides, five digits too`, drawn.numbers > 0 && drawn.numbersWrong.length === 0, drawn);
                check(`${name}: each file has its label beside it, and nothing runs together`, drawn.files > 2 && drawn.filesWrong === 0 && drawn.branch >= 8 && drawn.changes >= 8, drawn);
                check(`${name}: one button, which says what it does`, drawn.button.says === (split ? 'Show one below the other' : 'Show side by side') && drawn.button.onlyOne && drawn.button.height >= 24, drawn.button);
                await main.evaluate(() => { document.querySelector('[data-repo-diff-head]').scrollIntoView({ block: 'nearest' }); return true; });
                await shot(main, `repository-${width}-genie-${look}-${way}`);
                if (width === 480) { await main.evaluate(() => { document.querySelector('[data-repo-body]').scrollTop = 0; return true; }); await shot(main, `repository-${width}-genie-${look}-${way}-its-files`); }
                await presses('the button over the changes', '[data-action="repo-diff-mode"]');
            }
        }
    }
    await main.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    // Reached with Tab, for only then a frame is drawn; the button is outside the panel.
    await main.evaluate(() => { document.querySelector('[data-action="add-plugin-pane"]').focus(); return true; });
    for (const [type, modifiers] of [['rawKeyDown', 8], ['keyUp', 8], ['rawKeyDown', 0], ['keyUp', 0]]) await main.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers });
    const framed = await main.evaluate(() => {
        const e = document.activeElement, css = getComputedStyle(e), bare = document.body.appendChild(document.createElement('button'));
        bare.focus();
        const own = getComputedStyle(bare), of = (s) => ({ style: s.outlineStyle, width: s.outlineWidth, offset: s.outlineOffset });
        const read = { at: e.getAttribute('data-action') ?? e.tagName, keys: e !== document.body && css !== null, button: of(css), bare: { ...of(own), byKeys: bare.matches(':focus-visible') } };
        bare.remove();
        return read;
    });
    check('a button elsewhere keeps the frame it had', framed.bare.byKeys && framed.bare.style === 'auto' && framed.bare.offset === '0px', framed);
} catch (error) {
    failed = true;
    say(`FAIL ${error?.stack ?? error}`);
    proof.error = String(error?.message ?? error);
    for (const [c, n] of [[ask, '99-failed-question'], [main, '99-failed-main']]) { try { if (c) await shot(c, n); } catch { /* no window */ } }
    try { if (existsSync(`${ASK_MARKER}.result`)) proof.notes.push(readFileSync(`${ASK_MARKER}.result`, 'utf8')); } catch { /* none */ }
}
for (const c of [ask, main]) c?.close();
proof.ok = !failed && proof.checks.every((c) => c.ok);
writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
say(proof.ok ? 'ALL PROVEN' : `NOT PROVEN: ${proof.checks.filter((c) => !c.ok).map((c) => c.name).join('; ') || proof.error}`);
await finish(proof.ok ? 0 : 1);
