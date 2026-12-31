#!/usr/bin/env node
/**
 * NOTHING THE PERSON TYPES IN A QUESTION IS LOST (Tynn #1250), in the real app with real key presses.
 *
 *   node scripts/question-draft-kept-cdp.mjs [out-dir]   (the `question-draft-kept` row; CI or a test machine only)
 *
 * The owner, 2026-12-23: "I was just typing in the FTQ and the agent updated the question and I lost everything I was typing."
 * The agent is the stub (scripts/stub-codex.mjs) in ASK mode: it asks, updates and withdraws through Genie's own
 * ForceTheQuestion, with its own key, WHILE keys are being pressed here one at a time, in the middle of a sentence. Each time
 * the text, the field, the focus and the cursor's place are read back: in the question window, then on the Dashboard, where
 * the update also moves the question's row under another one.
 *
 * Shots: 01-updated-while-typing, 02-new-version, 03-withdrawn-while-typing (the question window), 04-deck-updated-while-typing,
 * 05-deck-withdrawn-while-typing, 06-agent-mail (the main window). Then Genie's window process is KILLED while a question holds
 * text in both places, and opened again: 07-window-after-restart, 08-deck-after-restart (point 5: on disk, on this device). Exit 0 all proven; 1 a check failed; 2 cannot run here.
 */
import { callFunction } from './cdp-call.mjs';
import { isGeniePage, mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedSettings } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'question-draft-kept'));
const PORT = Number(process.env.QUESTION_DRAFT_CDP_PORT ?? 9498);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'question-draft-kept-'));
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
const AGENT = { key: 'meridian', id: `agent_${'d8'.repeat(16)}` };
const wsPath = join(homedir(), 'projects', WS.name);
mkdirSync(wsPath, { recursive: true });
writeFileSync(join(wsPath, 'project.json'), `${JSON.stringify({ name: WS.name }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WS.id, path: wsPath }], null, 2));
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([{
    id: AGENT.id, workspaceId: WS.id, provider: 'codex', name: AGENT.key, instructions: null, threadId: null,
    createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none',
}], null, 2));
seedSettings(genieHome, { theme: 'dark' });

const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
const ASK_MARKER = join(tmpdir(), 'genie-stub-codex-ask');
for (const f of [ASK_MARKER, `${ASK_MARKER}.asked`, `${ASK_MARKER}.result`, `${ASK_MARKER}.then`, join(tmpdir(), 'genie-stub-codex-plan'), join(tmpdir(), 'genie-stub-codex-ticker')]) rmSync(f, { force: true });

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
    /** Code text, or a function run in the page with `args` as its arguments (scripts/cdp-call.mjs), or [fn, ...args]. */
    async evaluate(expression, ...args) {
        if (Array.isArray(expression)) [expression, ...args] = expression;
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
const launch = () => spawn(electron, ['.', ...(WIN ? [] : ['--no-sandbox', '--password-store=basic']), `--remote-debugging-port=${PORT}`, `--user-data-dir=${data}`], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd], detached: !WIN, windowsHide: false });
let app = launch();

const processes = () => (WIN ? '' : spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.indexOf(' '); return { pid: Number(l.slice(0, i)), args: l.slice(i + 1) }; });
/** A process of this run: its environment names this run's GENIE_HOME (Linux, /proc). */
const ownEnv = (pid) => { try { return readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').includes(`GENIE_HOME=${genieHome}`); } catch { return false; } };
async function endEverything() {
    let left = false;
    rmSync(ASK_MARKER, { force: true });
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
/**
 * A press where the thing is, once it stands still: a bar that comes in above it (mail not read yet) moved it between the look
 * and the press, and the press picked an option instead. A note is pressed to type in: it must have the cursor after.
 */
async function click(cdp, selector) {
    const top = (sel) => { const el = document.querySelector(sel); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return `${r.left} ${r.top}`; };
    for (let was = '', still = 0, tries = 0; still < 3 && tries < 40; tries++) { const now = await cdp.evaluate(top, selector); still = now !== null && now === was ? still + 1 : 0; was = now; await sleep(100); }
    const at = await cdp.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, reaches: Boolean(hit && (hit === el || el.contains(hit))) }; }, selector);
    if (!at || !at.reaches) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return cdp.evaluate((sel) => { const el = document.querySelector(sel); return !(el instanceof HTMLTextAreaElement) || document.activeElement === el; }, selector);
}

const question = (header, text, labels) => [{ header, question: text, options: labels.map((label) => ({ label })) }];
const ENGINE = question('Engine', 'Which engine should the build use?', ['Postgres', 'SQLite']);
const ENGINE_2 = question('Engine', 'Which engine should the build **and the tests** use?', ['Postgres', 'MySQL']);
const REGION = question('Region', 'Which region should the preview run in?', ['East', 'West']);
const CACHE = question('Cache', 'Which cache should the preview use?', ['Redis', 'Memory']);
const CACHE_2 = question('Cache', 'Which cache should the preview **and the workers** use?', ['Redis', 'Valkey']);

/** The agent calls ForceTheQuestion again, from its own process (scripts/stub-codex.mjs, ASK MODE's `.then`). */
const agentCalls = (args) => { writeFileSync(`${ASK_MARKER}.then.part`, JSON.stringify(args)); renameSync(`${ASK_MARKER}.then.part`, `${ASK_MARKER}.then`); };
const answers = () => { try { return readFileSync(`${ASK_MARKER}.result`, 'utf8'); } catch { return ''; } };
/** The ids Genie gave the questions asked so far, in order. */
const ids = () => [...new Set(answers().match(/q_[0-9a-zA-Z-]{8,}/g) ?? [])];
async function nthId(n) { for (const until = Date.now() + 30_000; Date.now() < until;) { if (ids().length >= n) return ids()[n - 1]; await sleep(200); } throw new Error(`the agent's question ${n} was never asked: ${answers().slice(-300)}`); }

const ARROW_LEFT = { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37, nativeVirtualKeyCode: 37 };
const ARROW_RIGHT = { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39, nativeVirtualKeyCode: 39 };
async function press(cdp, key) {
    const k = typeof key === 'string' ? { key, text: key, unmodifiedText: key } : key;
    await cdp.send('Input.dispatchKeyEvent', { type: k.text ? 'keyDown' : 'rawKeyDown', ...k });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k, text: undefined, unmodifiedText: undefined });
}
async function type(cdp, text, gapMs = 40) { for (const ch of text) { await press(cdp, ch); await sleep(gapMs); } }
/** Everything a person would see of the question in `scope`, and where their cursor is. */
const seen = async (cdp, scope) => JSON.parse(await cdp.evaluate((sel) => {
    const at = document.querySelector(sel);
    const note = at?.querySelector('[data-question-note="0"]') ?? null;
    const words = (s) => at?.querySelector(s)?.textContent ?? null;
    return JSON.stringify({
        shown: Boolean(at), text: note?.value ?? null, typing: note !== null && document.activeElement === note, cursor: note ? [note.selectionStart, note.selectionEnd] : null,
        question: words('[data-question-text="0"]'), changed: words('[data-question-changed]'), left: words('[data-question-left]'), gone: words('[data-question-picks-gone]'),
        picked: [...(at?.querySelectorAll('[data-question-option][aria-pressed="true"]') ?? [])].map((o) => o.getAttribute('data-question-option')),
        actions: [...(at?.querySelectorAll('form [data-action]') ?? [])].map((b) => b.getAttribute('data-action')),
    });
}, scope));
const has = (cdp, label, selector, ms) => waitOn(cdp, label, [(sel) => Boolean(document.querySelector(sel)), selector], ms);
/**
 * THE SENTENCE: "use the one", the cursor moved back into it, and then more words typed there while `happens` reaches the page.
 * The keys go on until `sign` is on screen and some way past it.
 */
async function typeWhile(cdp, scope, happens, sign, words) {
    await type(cdp, 'use the one');
    for (let i = 0; i < 3; i++) await press(cdp, ARROW_LEFT);
    const before = await seen(cdp, scope);
    await type(cdp, words.slice(0, 4));
    happens();
    let typed = words.slice(0, 4);
    let arrivedAt = -1;
    for (const ch of words.slice(4)) {
        await press(cdp, ch); typed += ch; await sleep(60);
        if (arrivedAt < 0 && await cdp.evaluate((sel) => Boolean(document.querySelector(sel)), `${scope} ${sign}`)) arrivedAt = typed.length;
    }
    return { before, arrivedAt, keys: words.length, want: { text: `use the ${words}one`, cursor: [8 + words.length, 8 + words.length] } };
}
/**
 * GENIE'S CARDS OVER THE DASHBOARD'S FOOT ("Asks: Cache"), raised by the app's own alert path right here: the real ones are gone
 * after 8 s, and what is checked is what a person can reach while they are up. Each is of a real question, by its id, so it goes
 * with it as the real one does. Answers the cards' box.
 */
async function cardsUp(questions) {
    await main.evaluate((ws, agent, all) => { for (const [detail, deckId] of all) window.genieAlertProbe({ kind: 'question', workspace: ws, agent, detail, deckId }); return true; }, WS.id, AGENT.key, questions);
    await sleep(500);
    return main.evaluate(() => { const c = document.querySelector('[data-toast-column]'); const r = c?.getBoundingClientRect(); return r ? { cards: c.querySelectorAll('[data-alert-toast]').length, top: Math.round(r.top), bottom: Math.round(r.bottom) } : null; });
}
/** What lies on top of a field, at its middle and at its last line: the field itself, or what covers it. */
const over = (selector) => main.evaluate((sel) => {
    const el = document.querySelector(sel), r = el.getBoundingClientRect();
    const at = (y) => { const hit = document.elementFromPoint(r.left + r.width / 2, y); return hit === el ? 'itself' : hit?.closest('[data-toast-column]') ? 'a card' : (hit?.tagName ?? 'nothing'); };
    return { middle: at(r.top + r.height / 2), lastLine: at(r.bottom - 14), top: Math.round(r.top), bottom: Math.round(r.bottom) };
}, selector);
/**
 * WHAT TAKES A ROW AWAY (Tynn #1250): from here on, each press and key in the page with what it landed on and how high the row's
 * note stood, and when the row, its picks or its note changed. `rowStory` answers it, up to a little after the row went.
 */
const watchRow = (selector) => main.evaluate((sel) => {
    const began = performance.now(), story = window.rowStory = [];
    const what = (el) => { const at = (a) => el?.closest?.(`[${a}]`)?.getAttribute(a); return at('data-question-note') !== undefined && at('data-question-note') !== null ? 'its note' : at('data-question-option') ? `option ${at('data-question-option')}` : at('data-action') ? `button ${at('data-action')}` : (el?.tagName ?? 'none').toLowerCase(); };
    const state = () => { const row = document.querySelector(sel), note = row?.querySelector('[data-question-note="0"]'); return row ? { left: row.querySelector('[data-question-left]') !== null, picked: [...row.querySelectorAll('[data-question-option][aria-pressed="true"]')].map((o) => o.getAttribute('data-question-option')).join(), written: (note?.value ?? '').length > 0, noteTop: Math.round(note?.getBoundingClientRect().top ?? -1) } : 'no row'; };
    let last = JSON.stringify(state());
    const add = (entry) => { if (story.length < 400) story.push({ ms: Math.round(performance.now() - began), ...entry }); };
    add({ row: state() });
    for (const type of ['mousedown', 'click', 'keydown', 'focusin']) window.addEventListener(type, (e) => add({ [type]: e.key ?? what(e.target), ...(e.key ? { on: what(e.target) } : {}) }), true);
    const look = () => { const now = JSON.stringify(state()); if (now !== last) { last = now; add({ row: JSON.parse(now) }); } };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, attributes: true });
    return true;
}, selector);
const rowStory = () => main.evaluate(() => { const all = window.rowStory ?? [], went = all.findIndex((e) => e.row === 'no row'); return (went < 0 ? all : all.slice(0, went + 4)).map((e) => JSON.stringify(e)); });
const WORDS = 'fast and local kind of engine, because it starts in a second here, the small ';
const kept = (now, run) => now.text === run.want.text && now.typing && JSON.stringify(now.cursor) === JSON.stringify(run.want.cursor);
const inTime = (run) => run.arrivedAt > 0 && run.arrivedAt < run.keys;
/** What the person sent the agent, newest last. */
const mailTo = async () => { const key = [AGENT.id, 'human'].sort().join('|'); const data = JSON.parse(await main.evaluate((k) => window.genieTest.features.act({ kind: 'inbox.thread', key: k, limit: 20 }).then((d) => JSON.stringify(d?.inbox?.thread ?? null)), key)); return (data?.messages ?? []).filter((m) => m.from === 'human').map((m) => m.text ?? ''); };
async function mailWith(pattern) { for (const until = Date.now() + 20_000; Date.now() < until;) { const m = (await mailTo()).find((t) => pattern.test(t)); if (m) return m; await sleep(400); } return null; }

/** The main window of the app that is running, connected and past its What's New. */
async function mainOpened(label) {
    const page = await (async () => { const until = Date.now() + 90_000; while (Date.now() < until) { try { const p = mainWindow(await targets()); if (p) return p; } catch { /* not up */ } await sleep(500); } return null; })();
    if (!page) throw new Error('the Electron window never appeared on its debugger port');
    main = await Cdp.connect(page.webSocketDebuggerUrl);
    await main.send('Runtime.enable');
    await main.send('Page.enable');
    await main.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await waitForPageProbe(main);
    check(label, await has(main, 'the Dashboard', '[data-surface="dashboard"]', 60_000));
    if (await has(main, "the What's new window (if it shows)", '[data-action="whats-new-close"]', 15_000)) {
        const closed = await closeWhatsNew((e) => main.evaluate(e));
        check("0b. the What's new window is closed with its Close button", closed.closed);
    }
}
/** The question window, connected, with its form drawn; `null` when none opens in time. */
async function questionOpened(ms = 60_000) {
    let t = null;
    for (const until = Date.now() + ms; !t && Date.now() < until;) { try { t = await questionTarget(); } catch { /* not up */ } if (!t) await sleep(500); }
    if (t === null) return null;
    const cdp = await Cdp.connect(t.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    await cdp.send('Page.enable');
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    return cdp;
}

let failed = false;
try {
    await mainOpened('0. the app is up, on a seeded home of its own');

    writeFileSync(ASK_MARKER, JSON.stringify({ owner: process.pid, questions: ENGINE, quiet: true }));
    await main.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), AGENT.id);
    await waitOn(main, `${AGENT.key}'s session`, [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), AGENT.id], 60_000);
    await main.evaluate((id) => window.genieTest.prompt(id, 'ask me which engine to use').then((r) => JSON.stringify(r)), AGENT.id);
    ask = await questionOpened() ?? undefined;
    if (!check('1. the agent asked and the question window opened', ask !== undefined, answers().slice(-300))) throw new Error('no question window');
    const engineId = await nthId(1);
    const WINDOW = '[data-question-window]';
    await has(ask, 'the question', `${WINDOW} [data-question-note="0"]`, 20_000);

    // THE UPDATE ARRIVES MID-SENTENCE.
    check('2. SQLite is picked and the cursor is in the note', await click(ask, '[data-question-option="SQLite"]') && await click(ask, '[data-question-note="0"]'));
    const updated = await typeWhile(ask, WINDOW, () => agentCalls({ action: 'update', questionId: engineId, questions: ENGINE_2 }), '[data-question-changed]', WORDS);
    proof.seen.updated = { ...updated, now: await seen(ask, WINDOW) };
    check('3. CONTROL: the keys were typed into the middle of the sentence, and the update came between two of them', JSON.stringify(updated.before.cursor) === '[8,8]' && inTime(updated), { arrivedAt: updated.arrivedAt, keys: updated.keys });
    check('4. updated while typing: every character is there, and the cursor is where it was', kept(proof.seen.updated.now, updated), proof.seen.updated.now);
    check('5. the version begun on is still the one shown, and the window says who changed it', /should the build use\?/.test(proof.seen.updated.now.question ?? '') && /meridian changed this question/.test(proof.seen.updated.now.changed ?? '') && proof.seen.updated.now.picked[0] === 'SQLite', proof.seen.updated.now);
    await shot(ask, '01-updated-while-typing');

    // THE NEW VERSION, one press away.
    check('6. "Show the new version" takes a click', await click(ask, '[data-action="question-show-new"]'));
    await sleep(300);
    const fresh = proof.seen.fresh = await seen(ask, WINDOW);
    check('7. the new wording, the note carried over whole, the pick that is gone named', /and the tests use\?/.test(fresh.question ?? '') && fresh.text === updated.want.text && fresh.picked.length === 0 && /SQLite/.test(fresh.gone ?? '') && fresh.changed === null, fresh);
    await shot(ask, '02-new-version');

    // WITHDRAWN MID-SENTENCE.
    check('8. the cursor is in the note again', await click(ask, '[data-question-note="0"]'));
    await ask.evaluate((sel) => { const f = document.querySelector(sel); f.select(); }, '[data-question-note="0"]');
    const withdrawn = await typeWhile(ask, WINDOW, () => agentCalls({ action: 'cancel', questionId: engineId }), '[data-question-left]', WORDS);
    const after = proof.seen.withdrawn = await seen(ask, WINDOW);
    check('9. withdrawn while typing: every character is there, and the cursor is where it was', inTime(withdrawn) && kept(after, withdrawn), { arrivedAt: withdrawn.arrivedAt, ...after });
    check('10. it says so, and offers to send it, to copy it and to close it', /no longer asked/.test(after.left ?? '') && ['question-tell', 'question-copy', 'question-let-go'].every((a) => after.actions.includes(a)) && !after.actions.includes('deck-submit'), after.actions);
    await shot(ask, '03-withdrawn-while-typing');
    check('11. Send takes a click', await click(ask, '[data-action="question-tell"]'));
    const told = proof.seen.told = await mailWith(/no longer asked when I sent this/);
    check('12. the agent got what was written, as a message', told !== null && told.includes(withdrawn.want.text), told);
    let closed = false;
    for (const until = Date.now() + 20_000; !closed && Date.now() < until;) { closed = (await questionTarget()) === null; if (!closed) await sleep(300); }
    check('13. with nothing left in it, the window closed', closed);
    ask.close(); ask = undefined;

    // THE DASHBOARD: two questions, the first one updated and moved under the second while its note is typed in.
    agentCalls({ action: 'ask', questions: CACHE });
    const cacheId = await nthId(2);
    agentCalls({ action: 'ask', questions: REGION });
    const regionId = await nthId(3);
    const CACHE_ROW = `[data-deck-item="${cacheId}"]`;
    const REGION_ROW = `[data-deck-item="${regionId}"]`;
    // Its badge on the agent's row opens what waits under it.
    const BADGE = `[data-waiting-badges="${AGENT.id}"] [data-waiting-badge]`;
    // Pressed once, when the page has both and the badge stands still: the second one's arrival moves what is above it.
    check('13b. the badge counts both', await waitOn(main, 'both on the badge', [(sel) => {
        const el = document.querySelector(sel), r = el?.getBoundingClientRect(), at = r ? `${r.left},${r.top},${r.width}` : null, still = at !== null && at === window.badgeAt;
        window.badgeAt = at;
        return still && el.textContent.includes('2 questions');
    }, BADGE], 30_000));
    const badgeOpen = () => main.evaluate((sel) => document.querySelector(sel)?.getAttribute('aria-expanded') ?? null, BADGE);
    if (!(await main.evaluate((sel) => Boolean(document.querySelector(sel)), CACHE_ROW))) {
        const was = await badgeOpen(), pressed = await click(main, BADGE);
        await sleep(500);
        check('13c. one press on it opens what waits', pressed && was === 'false' && (await badgeOpen()) === 'true', { was, pressed, now: await badgeOpen() });
    }
    check('14. both questions are on the Dashboard, under their agent', await has(main, 'the first', `${CACHE_ROW} [data-question-note="0"]`) && await has(main, 'the second', `${REGION_ROW} [data-question-note="0"]`));
    const order = () => main.evaluate((a, b) => { const x = document.querySelector(a), y = document.querySelector(b); return x && y ? (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING ? 'first' : 'second') : null; }, CACHE_ROW, REGION_ROW);
    const orderBefore = await order();
    check('15. Memory is picked and the cursor is in the note', await click(main, `${CACHE_ROW} [data-question-option="Memory"]`) && await click(main, `${CACHE_ROW} [data-question-note="0"]`));
    const moved = await typeWhile(main, CACHE_ROW, () => agentCalls({ action: 'update', questionId: cacheId, questions: CACHE_2, priority: 'low' }), '[data-question-changed]', WORDS);
    const deck = proof.seen.deck = { now: await seen(main, CACHE_ROW), orderBefore, orderAfter: await order(), arrivedAt: moved.arrivedAt };
    check('16. CONTROL: the update came between two keys, and moved the row under the other one', inTime(moved) && orderBefore === 'first' && deck.orderAfter === 'second', deck);
    check('17. on the Dashboard: every character is there, and the cursor is where it was', kept(deck.now, moved), deck.now);
    check('18. the version begun on is still the one shown, and the row says who changed it', /preview use\?/.test(deck.now.question ?? '') && /meridian changed this question/.test(deck.now.changed ?? ''), deck.now);
    // THE CARDS THAT SAY WHO ASKS stand over the page's foot, where this row is now. What is typed in and Answer stay clear of them.
    const cards = await cardsUp([['Cache', cacheId], ['Region', regionId]]);
    for (const key of [ARROW_LEFT, ARROW_RIGHT]) { await press(main, key); await sleep(150); }
    const noteOver = proof.seen.noteOver = { cards, note: await over(`${CACHE_ROW} [data-question-note="0"]`) };
    check('18b. CONTROL: cards are up over the page', cards !== null && cards.cards >= 2 && cards.bottom > cards.top, cards);
    check('18c. the note being typed in is not under a card', noteOver.note.middle === 'itself' && noteOver.note.lastLine === 'itself', noteOver);
    await shot(main, '04-deck-updated-while-typing');

    // AN ANSWER TO THE VERSION BEGUN ON IS TOLD AS THAT.
    check('19. with the cards still up, Answer takes a click', await main.evaluate(() => document.querySelectorAll('[data-alert-toast]').length >= 2) && await click(main, `${CACHE_ROW} [data-action="deck-submit"]`), await over(`${CACHE_ROW} [data-action="deck-submit"]`).catch(() => null));
    const old = proof.seen.oldAnswer = await mailWith(/Answer to version 1 of your question/);
    check('20. the agent is told which version was answered, with its wording and the pick', old !== null && /at version 2 now/.test(old) && /Which cache should the preview use\?/.test(old) && /Memory/.test(old) && old.includes(moved.want.text), old);

    // A CARD THAT LEAVES DOES NOT MOVE THE PAGE: at the end of it, everything slid down by the card's height, under the next press.
    // Only a page with something under the cards has room to scroll (Tynn #1435), so the window is as low as puts this row's end there, on every system.
    const low = await main.evaluate((sel) => {
        const scroller = document.querySelector('[data-surface="dashboard"]').closest('main'), row = document.querySelector(sel);
        const end = row.getBoundingClientRect().bottom + scroller.scrollTop - scroller.getBoundingClientRect().top;
        return { width: window.innerWidth, height: Math.round(window.innerHeight - scroller.clientHeight + end + 24) };
    }, REGION_ROW);
    await main.send('Emulation.setDeviceMetricsOverride', { ...low, deviceScaleFactor: 0, mobile: false });
    await sleep(500);
    await cardsUp([['Region', regionId], ['Region', regionId]]);
    const page = (go) => main.evaluate((sel, act) => {
        const scroller = document.querySelector('[data-surface="dashboard"]').closest('main');
        if (act === 'end') scroller.scrollTop = scroller.scrollHeight;
        if (act === 'cards') for (const x of document.querySelectorAll('[data-alert-toast-dismiss]')) x.click();
        return new Promise((done) => setTimeout(() => done({ note: Math.round(document.querySelector(sel).getBoundingClientRect().top), scrolled: Math.round(scroller.scrollTop), cards: document.querySelectorAll('[data-alert-toast]').length }), 400));
    }, `${REGION_ROW} [data-question-note="0"]`, go);
    await sleep(1_500);
    const slide = proof.seen.slide = { low, with: await page('end'), without: await page('cards') };
    check('20b. the cards leave, and the page stays where it is', slide.with.cards > 0 && slide.without.cards === 0 && slide.with.scrolled > 0 && slide.with.note === slide.without.note, slide);
    await main.send('Emulation.clearDeviceMetricsOverride');
    await sleep(500);

    await watchRow(REGION_ROW);
    check('21. the cursor is in the other question\'s note', await click(main, `${REGION_ROW} [data-question-note="0"]`));
    // ITS CARD GOES WITH IT (Tynn #1255), and not only when its 8 seconds are over.
    await cardsUp([['Region', regionId]]);
    await main.evaluate(() => {
        const up = () => [...document.querySelectorAll('[data-alert-toast]')].some((t) => t.textContent.includes('Asks: Region')), start = performance.now();
        window.regionCard = up() ? null : 'never up';
        const look = setInterval(() => { if (window.regionCard !== null) return clearInterval(look); if (!up()) window.regionCard = Math.round(performance.now() - start); }, 50);
        return true;
    });
    const gone = await typeWhile(main, REGION_ROW, () => agentCalls({ action: 'cancel', questionId: regionId }), '[data-question-left]', WORDS);
    const row = proof.seen.deckWithdrawn = await seen(main, REGION_ROW);
    check('22. withdrawn while typing on the Dashboard: every character is there, and the cursor is where it was', inTime(gone) && kept(row, gone), { arrivedAt: gone.arrivedAt, ...row });
    const story = proof.seen.regionRow = await rowStory();
    if (!row.shown || !kept(row, gone)) for (const line of story) say(`NOTE the row's story ${line}`);
    const cardLeft = await main.evaluate(() => window.regionCard);
    check('22a. and no card asks it any more: it went with the question', typeof cardLeft === 'number' && cardLeft < 7_000, cardLeft);
    await shot(main, '05-deck-withdrawn-while-typing');
    // EMPTIED TO WRITE IT ANEW, it is still the person's to close.
    const REGION_NOTE = `${REGION_ROW} [data-question-note="0"]`;
    const noteTop = () => main.evaluate((sel) => Math.round(document.querySelector(sel).getBoundingClientRect().top), REGION_NOTE);
    const noteWhere = () => main.evaluate((sel) => { const at = document.querySelector(sel), scrolls = []; for (let e = at.parentElement; e; e = e.parentElement) if (e.scrollTop !== 0) scrolls.push(e.scrollTop); return { top: at.getBoundingClientRect().top, form: at.closest('form').getBoundingClientRect().top, scrolls, zoom: devicePixelRatio }; }, REGION_NOTE);
    const noteFirst = await noteWhere();
    // At every width it can have, not only this window's: where a sentence breaks is another place in another font (gate 1231-151042).
    const leftHeights = (zoom = 1) => main.evaluate((sel, large) => {
        const said = document.querySelector(sel + ' [data-question-left]'), form = said.closest('form'), was = form.style.width, all = {};
        said.style.zoom = String(large);
        for (let w = 240; w <= 760; w += 4) { form.style.width = w + 'px'; all[w] = Math.round(said.getBoundingClientRect().height); }
        form.style.width = was; said.style.zoom = '';
        return all;
    }, REGION_ROW, zoom);
    const heightsWritten = await leftHeights(), largeWritten = await leftHeights(2);
    // Measured after the widths were tried: trying them moves the page under the note by itself. Between this and the next look only the note is emptied.
    await sleep(500);
    const topWritten = await noteTop(), noteBefore = await noteWhere();
    await main.evaluate((sel) => { document.querySelector(sel).select(); return true; }, REGION_NOTE);
    await press(main, { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await sleep(500);
    const emptied = proof.seen.emptied = await seen(main, REGION_ROW);
    check('22b. the note emptied: the question is still there, saying so, with the cursor in it', emptied.shown && emptied.text === '' && emptied.left !== null && await main.evaluate((sel) => document.activeElement === document.querySelector(sel), REGION_NOTE), emptied);
    // IT SAYS WHAT IS TRUE (Tynn #1266): nothing is written now, so nothing that was is "still here"; and the note stays where it is.
    const topEmptied = await noteTop(), noteAfter = await noteWhere();
    check('22b2. emptied, it no longer says that what was written is still here, and the note did not move', /no longer asked/.test(emptied.left ?? '') && !/What you wrote/.test(emptied.left ?? '') && /It stays until you close it\.$/.test(emptied.left ?? '') && topEmptied === topWritten, { says: emptied.left, topWritten, topEmptied, noteFirst, noteBefore, noteAfter });
    const heightsEmptied = await leftHeights(), other = Object.keys(heightsWritten).filter((w) => heightsWritten[w] !== heightsEmptied[w]);
    check('22b3. and at no width between 240 and 760 px would it move', other.length === 0 && new Set(Object.values(heightsWritten)).size > 1, { heights: [...new Set(Object.values(heightsWritten))], movesAt: other.map((w) => w + ': ' + heightsWritten[w] + ' to ' + heightsEmptied[w]) });
    const largeEmptied = await leftHeights(2);
    check('22b4. nor with letters twice as large', JSON.stringify(largeWritten) === JSON.stringify(largeEmptied) && Object.keys(largeWritten).every((w) => largeWritten[w] > heightsWritten[w]), { heights: [...new Set(Object.values(largeWritten))] });
    // The sentence whose room is kept is nobody's to read: not by a search in the page, a copy, the Tab key or a screen reader. CONTROL: the one that is said is there for each.
    const spoken = JSON.stringify((await main.send('Accessibility.getFullAXTree')).result?.nodes ?? []);
    const unseen = await main.evaluate((sel, note) => {
        const said = document.querySelector(sel + ' [data-question-left]'), range = document.createRange(), s = getSelection();
        range.selectNode(said); s.removeAllRanges(); s.addRange(range);
        const copied = s.toString();
        s.removeAllRanges(); const finds = (t) => { s.removeAllRanges(); return window.find(t, true, false, true); };
        const found = { said: finds('It stays until you close it'), under: finds('What you wrote is still here') };
        s.removeAllRanges(); document.querySelector(note).focus();
        return { copied, found, tab: said.querySelectorAll('*').length === [...said.querySelectorAll('*')].filter((e) => e.tabIndex < 0).length, room: getComputedStyle(said, '::before').visibility };
    }, REGION_ROW, REGION_NOTE);
    check('22b5. what keeps the room is not found, copied, reached with Tab or read out', /It stays until/.test(unseen.copied) && !/What you wrote/.test(unseen.copied) && unseen.found.said && !unseen.found.under && unseen.tab && unseen.room === 'hidden' && /It stays until you close it/.test(spoken) && !/What you wrote is still here/.test(spoken), { ...unseen, spoken: { said: /It stays until you close it/.test(spoken), under: /What you wrote is still here/.test(spoken) } });
    await shot(main, '05b-deck-withdrawn-emptied');
    await type(main, 'the east one');
    const anew = proof.seen.anew = await seen(main, REGION_ROW);
    check('22c. and what is typed next is kept', anew.text === 'the east one', anew);
    check('22c2. and it says again that what was written is still here', /What you wrote is still here\.$/.test(anew.left ?? ''), anew.left);
    await shot(main, '05c-deck-withdrawn-written-anew');
    check('23. Close takes a click', await click(main, `${REGION_ROW} [data-action="question-let-go"]`));
    check('24. and only then it leaves', await waitOn(main, 'the row to go', [(sel) => !document.querySelector(sel), REGION_ROW], 10_000));

    await main.evaluate((hash) => { window.location.hash = hash; return true; }, `genie://dashboard?inbox=${encodeURIComponent([AGENT.id, 'human'].sort().join('|'))}`);
    check('25. the agent\'s inbox shows the version answered', await waitOn(main, 'the answer in the Inbox', () => document.body.innerText.includes('Answer to version 1 of your question'), 15_000));
    await shot(main, '06-agent-mail');

    // GENIE KILLED AND OPENED AGAIN, with something written in both places. Killed, not quit: nothing gets to say goodbye.
    await main.evaluate(() => { window.location.hash = 'genie://dashboard'; return true; });
    agentCalls({ action: 'ask', questions: question('Queue', 'Which queue should the workers use?', ['Redis', 'Database']) });
    const queueId = await nthId(4);
    const QUEUE_ROW = `[data-deck-item="${queueId}"]`;
    ask = await questionOpened() ?? undefined;
    if (!check('26. the question window opened on the next question', ask !== undefined && await has(ask, 'its form', `[data-question-window="${queueId}"] [data-question-note="0"]`))) throw new Error('no question window');
    await click(ask, '[data-question-option="Database"]');
    await click(ask, '[data-question-note="0"]');
    await type(ask, 'one less thing to run');
    if (!(await main.evaluate((sel) => Boolean(document.querySelector(sel)), QUEUE_ROW))) await click(main, BADGE);
    await has(main, 'the question on the Dashboard', `${QUEUE_ROW} [data-question-note="0"]`);
    await click(main, `${QUEUE_ROW} [data-question-note="0"]`);
    await type(main, 'ask me again on Monday');
    // Longer than the pause after which it is written.
    await sleep(1_000);
    ask.close(); ask = undefined; main.close();
    const was = app;
    app.kill('SIGKILL');
    for (const until = Date.now() + 20_000; app.exitCode === null && app.signalCode === null && Date.now() < until;) await sleep(100);
    app = launch();
    await mainOpened('27. Genie was killed and is open again');
    ask = await questionOpened() ?? undefined;
    const back = proof.seen.back = ask && await has(ask, 'its form', `[data-question-window="${queueId}"] [data-question-note="0"]`) ? await seen(ask, WINDOW) : null;
    check('28. the question window has the text and the pick', app !== was && was.pid !== undefined && (was.exitCode !== null || was.signalCode !== null) && back?.text === 'one less thing to run' && back.picked[0] === 'Database' && back.left === null, back);
    if (ask) await shot(ask, '07-window-after-restart');
    await has(main, "the agent's badge", BADGE);
    if (!(await main.evaluate((sel) => Boolean(document.querySelector(sel)), QUEUE_ROW))) await click(main, BADGE);
    await has(main, 'the question on the Dashboard', `${QUEUE_ROW} [data-question-note="0"]`);
    const backRow = proof.seen.backRow = await seen(main, QUEUE_ROW);
    check('29. the Dashboard has what was written there', backRow.text === 'ask me again on Monday' && backRow.left === null, backRow);
    await shot(main, '08-deck-after-restart');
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
