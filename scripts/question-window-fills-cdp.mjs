#!/usr/bin/env node
/**
 * THE QUESTION'S CONTENT GROWS WITH ITS WINDOW, in the real app (Tynn #1104; the owner, releases ago: "make sure that FTQ
 * windows can be maximized, not just image previews in it"). On a TEST MACHINE, never a desktop; Linux and Windows.
 *
 *   node scripts/question-window-fills-cdp.mjs [out-dir]   (the `question-window-fills` row of linux.sh and windows.ps1)
 *
 * The built app, a stub agent's real ForceTheQuestion (a long question, three options, visuals), the question window at
 * four sizes: SMALL, its DEFAULT, LARGE (resized by hand: the window's own bounds through CDP when Electron allows it,
 * else the page's viewport, and the run says which), and MAXIMIZED by its own button. At each: the form, the question
 * text, the options, the visuals gallery and the notes box are as wide as the window's content (no narrow box floating in
 * a big window), and nothing scrolls sideways (no horizontal scroll when small).
 *
 * Out: 01-default.png, 02-small.png, 03-large.png, 04-maximized.png, proof.json. Exit 0 all proven; 1 a check failed; 2
 * cannot run here.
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
import { deflateSync } from 'node:zlib';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'question-window-fills'));
const PORT = Number(process.env.QUESTION_FILLS_CDP_PORT ?? 9374);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'question-window-fills-'));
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
const wsPath = join(homedir(), 'projects', WS.name);
mkdirSync(wsPath, { recursive: true });
writeFileSync(join(wsPath, 'project.json'), `${JSON.stringify({ name: WS.name }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WS.id, path: wsPath }], null, 2));
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([{
    id: AGENT.id, workspaceId: WS.id, provider: 'codex', name: AGENT.key, instructions: null, threadId: null,
    createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none',
}], null, 2));
writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark' }, null, 2));

// THE VISUALS, in the workspace as an agent leaves them: screenshot-sized PNGs (a flat mockup with a photo-like panel of
// noise, so each is about 490 KB and does not compress away) and one HTML mockup.
const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type, 'ascii'), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
function png(width, height, pixel) {
    const raw = Buffer.alloc((width * 3 + 1) * height);
    for (let y = 0; y < height; y++) { raw[y * (width * 3 + 1)] = 0; for (let x = 0; x < width; x++) { const [r, g, b] = pixel(x, y); const o = y * (width * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
    return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
let seed = 1071;
const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >>> 16) & 0xff; };
/** A 960x600 mockup: a coloured header band, light page, three bars, and a 400x400 panel of noise. */
const mockShot = (accent) => png(960, 600, (x, y) => {
    if (y < 64) return accent;
    if (x >= 520 && x < 920 && y >= 120 && y < 520) { const v = noise(); return [v, (v * 7) & 0xff, (v * 13) & 0xff]; }
    if (x >= 40 && x < 480 && [140, 260, 380].some((t) => y >= t && y < t + 72)) return [255, 255, 255];
    return [244, 245, 247];
});
mkdirSync(join(wsPath, 'shots'), { recursive: true });
const IMAGES = [
    { file: 'shots/builds-cards.png', title: 'Builds as cards', bytes: mockShot([59, 111, 216]) },
    { file: 'shots/builds-table.png', title: 'Builds as a table', bytes: mockShot([47, 158, 107]) },
    { file: 'shots/builds-timeline.png', title: 'Builds on a timeline', bytes: mockShot([181, 86, 47]) },
];
for (const i of IMAGES) writeFileSync(join(wsPath, i.file), i.bytes);
const HTML = { file: 'shots/builds-mockup.html', title: 'Builds page mockup' };
writeFileSync(join(wsPath, HTML.file), '<!doctype html><html><head><style>body{font-family:sans-serif;margin:0;background:#f4f5f7}h1{background:#3b6fd8;color:#fff;margin:0;padding:16px 24px;font-size:22px}li{background:#fff;margin:12px 24px;padding:14px;border:1px solid #d6d9de;border-radius:8px;list-style:none}</style></head><body><h1>Builds</h1><ul><li>main: passed, 4m 12s</li><li>release: running</li><li>feature: failed</li></ul></body></html>');
const QUESTIONS = [{
    header: 'Builds page',
    question: '## Which layout should the builds page use?\n\nA screenshot and a mockup of the page, and a shot on each option. ' + 'The builds page lists every branch with its last run, how long it took and who started it; the layout decides how much of that fits before scrolling, and how it reads on a narrow window. '.repeat(3),
    visuals: [{ image: IMAGES[0].file, title: IMAGES[0].title }, { html: HTML.file, title: HTML.title }],
    options: [{ label: 'Cards', description: 'As in the screenshot' }, { label: 'Table', description: 'Rows per branch', visual: { image: IMAGES[1].file, title: IMAGES[1].title } }, { label: 'Timeline', description: 'By time', visual: { image: IMAGES[2].file, title: IMAGES[2].title } }],
}];
const stub = join(ROOT, 'scripts', 'stub-codex.mjs');
chmodSync(stub, 0o755);
const ASK_MARKER = join(tmpdir(), 'genie-stub-codex-ask');
for (const f of [ASK_MARKER, `${ASK_MARKER}.asked`, `${ASK_MARKER}.result`, join(tmpdir(), 'genie-stub-codex-plan'), join(tmpdir(), 'genie-stub-codex-ticker')]) rmSync(f, { force: true });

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
async function click(cdp, selector) {
    const at = await cdp.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); return { x, y, reaches: Boolean(hit && (hit === el || el.contains(hit))) }; }, selector);
    if (!at || !at.reaches) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
/** The window's content box and what is in it: each part's width, and how far anything reaches or scrolls sideways. */
const GEOM = `JSON.stringify((() => {
  const main = document.querySelector('[data-question-scroll]');
  const cs = getComputedStyle(main);
  const inner = main.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const w = (s) => { const e = document.querySelector(s); return e ? Math.round(e.getBoundingClientRect().width) : null; };
  const mainRight = main.getBoundingClientRect().right;
  const over = [...document.querySelectorAll('[data-deck-form] *')].filter((e) => e.getBoundingClientRect().right > mainRight + 1).map((e) => e.tagName.toLowerCase() + (e.getAttribute('data-question-option') ? '[' + e.getAttribute('data-question-option') + ']' : ''));
  return { vw: innerWidth, vh: innerHeight, inner: Math.round(inner), form: w('[data-deck-form]'), text: w('[data-question-text="0"]'), options: w('[data-deck-form] [role="group"]'), gallery: w('[data-question-visuals="0"]'), note: w('[data-question-note="0"]'),
    opt: (() => {
      // An option's preview as PAINTED (Tynn #1104 review): object-contain draws the picture at its own ratio inside the img box,
      // so the box's width says nothing; the picture's size, and its frame's, do.
      const frame = document.querySelector('[data-option-visual]'); const img = frame?.querySelector('img');
      if (!frame || !img || !img.naturalWidth) return null;
      const f = frame.getBoundingClientRect(), r = img.getBoundingClientRect();
      const k = Math.min(r.width / img.naturalWidth, r.height / img.naturalHeight);
      return { w: Math.round(img.naturalWidth * k), h: Math.round(img.naturalHeight * k), frameW: Math.round(f.width), frameH: Math.round(f.height) };
    })(),
    mainScrollX: main.scrollWidth - main.clientWidth, docScrollX: document.documentElement.scrollWidth - innerWidth, over: over.slice(0, 5),
    max: document.querySelector('[data-question-window]')?.getAttribute('data-question-maximized') ?? null };
})())`;
const geom = async () => JSON.parse(await ask.evaluate(GEOM));
/** Every part as wide as the content box (within 4 px), and nothing past its right edge or scrolling sideways. */
/** An option's preview: the whole picture shows (not cut by its frame), and the frame is capped so the options stay on screen. */
function previewWhole(label, g) {
    check(`${label}: an option's preview shows its whole picture, within a frame of at most 45% of the window's height`, g.opt !== null && g.opt.h <= g.opt.frameH + 1 && g.opt.frameH <= Math.ceil(0.45 * g.vh) + 1, { opt: g.opt, vh: g.vh });
}
function fills(label, g) {
    const parts = ['form', 'text', 'options', 'gallery', 'note'];
    const short = parts.filter((p) => g[p] === null || g[p] < g.inner - 4);
    check(`${label}: the form, question text, options, visuals and notes box are as wide as the window's content (${g.inner} px)`, short.length === 0, { short, ...g });
    check(`${label}: nothing scrolls sideways or reaches past the window`, g.mainScrollX <= 0 && g.docScrollX <= 0 && g.over.length === 0, { mainScrollX: g.mainScrollX, docScrollX: g.docScrollX, over: g.over });
}
/** The window to `width` x `height`: its own bounds when Electron's CDP gives them, else the page's viewport. */
let resizeMode = null;
async function size(width, height) {
    try {
        const win = await ask.send('Browser.getWindowForTarget');
        if (win.error || typeof win.result?.windowId !== 'number') throw new Error(JSON.stringify(win.error ?? win.result));
        const set = await ask.send('Browser.setWindowBounds', { windowId: win.result.windowId, bounds: { windowState: 'normal', width, height } });
        if (set.error) throw new Error(JSON.stringify(set.error));
        resizeMode = 'window bounds';
    } catch (error) {
        await ask.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        resizeMode = `viewport (window bounds refused: ${String(error?.message ?? error).slice(0, 120)})`;
    }
    proof.notes.push(`resized to ${width}x${height} by ${resizeMode}`);
    await sleep(800);
}
async function unsize() { try { await ask.send('Emulation.clearDeviceMetricsOverride'); } catch { /* none */ } }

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

    // THE ASK: the agent's turn calls ForceTheQuestion with its own key and its visuals, and ends.
    writeFileSync(ASK_MARKER, JSON.stringify({ owner: process.pid, questions: QUESTIONS }));
    await main.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), AGENT.id);
    await waitOn(main, `${AGENT.key}'s session`, [(id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), AGENT.id], 60_000);
    await main.evaluate((id) => window.genieTest.prompt(id, 'ask me which layout to use').then((r) => JSON.stringify(r)), AGENT.id);

    let qt = null;
    for (const until = Date.now() + 60_000; !qt && Date.now() < until;) { try { qt = await questionTarget(); } catch { /* not up */ } if (!qt) await sleep(500); }
    let result = '(the stub wrote nothing)';
    try { result = readFileSync(`${ASK_MARKER}.result`, 'utf8').trim(); } catch { /* none */ }
    proof.notes.push(`what Genie answered the stub's ForceTheQuestion: ${result}`);
    if (!check('1. the agent asked through ForceTheQuestion with its visuals, and the question window opened', qt !== null, result.slice(-300))) throw new Error('no question window');
    ask = await Cdp.connect(qt.webSocketDebuggerUrl);
    await ask.send('Runtime.enable');
    await ask.send('Page.enable');
    await ask.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    check('2. its visuals are drawn', await waitOn(ask, 'the visuals', `document.querySelectorAll('[data-question-visuals="0"] [data-question-visual] img').length >= 3 && [...document.querySelectorAll('[data-question-visuals="0"] img')].every((i) => i.complete && i.naturalWidth > 0)`, 30_000));
    await sleep(500);

    // DEFAULT: the size the window opens at.
    const def = await geom();
    proof.seen.default = def;
    fills('3. default size', def);
    previewWhole('3b. default size', def);
    await shot(ask, '01-default');

    // SMALL: everything still fits across; nothing scrolls sideways.
    await size(420, 560);
    const small = await geom();
    proof.seen.small = small;
    fills('4. small (420 x 560)', small);
    await shot(ask, '02-small');

    // LARGE, resized by hand (not Genie's Maximize): the content grows with it.
    await size(1500, 950);
    const large = await geom();
    proof.seen.large = large;
    check('5. CONTROL: the large window is wider than the default one, and not maximized by Genie', large.inner > def.inner + 300 && large.max === 'off', { def: def.inner, large: large.inner, max: large.max });
    fills('6. large, resized (1500 x 950)', large);
    previewWhole('6b. large', large);
    // GROWS (Tynn #1104 review): an option's preview scales with its frame — wider than at the default size, or at its height cap.
    check('6c. an option\'s preview grows with the window: wider than at the default size, or as tall as its cap', def.opt !== null && large.opt !== null && (large.opt.w > def.opt.w + 150 || large.opt.frameH >= Math.floor(0.45 * large.vh) - 1), { def: def.opt, large: large.opt, vh: large.vh });
    await shot(ask, '03-large');

    // MAXIMIZED by its own button.
    await unsize();
    await size(def.vw, def.vh);
    await unsize();
    check('7. Maximize takes a click', await click(ask, '[data-question-drag] [data-action="question-maximize"]'));
    await waitOn(ask, 'maximized', `document.querySelector('[data-question-window]')?.getAttribute('data-question-maximized') === 'on'`, 10_000);
    await sleep(1_000);
    const max = await geom();
    proof.seen.maximized = max;
    check('8. maximized: the window is on, and wider than its default', max.max === 'on' && max.inner > def.inner, { def: def.inner, max: max.inner });
    fills('9. maximized', max);
    previewWhole('9b. maximized', max);
    await shot(ask, '04-maximized');
    proof.notes.push(`resize mode: ${resizeMode}`);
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
