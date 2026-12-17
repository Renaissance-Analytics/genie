#!/usr/bin/env node
/**
 * A QUESTION'S VISUALS ARE DRAWN, in the real app (Tynn #1071; the owner, beta.66: every image in a question read "could
 * not be loaded", while the same PNGs drew fine on the ArtBoard). On a TEST MACHINE, never a desktop.
 *
 *   node scripts/question-visuals-cdp.mjs [out-dir]   (the `question-visuals` row of linux.sh; it refuses anywhere but CI
 *                                                     or a test machine)
 *
 * The built app on a seeded workspace with one stub-codex agent (scripts/stub-codex.mjs, ASK MODE) whose turn asks a
 * question through Genie's own `ForceTheQuestion`, the path an agent's visuals take (posted to the workspace's ArtBoard,
 * read by the question window from genie-host): a PNG screenshot and an HTML mockup on the question, and a PNG on each of
 * two options. The PNGs are screenshot-sized (about 490 KB each), so together they are over the 1 MiB frame of the
 * window's door, as the owner's were. Every visual must be DRAWN: each image decoded with its pixels, the mockup's frame
 * there, and no "could not be loaded" anywhere in the window.
 *
 * Then, full screen (Tynn #1102; the owner: "add prev/next buttons to the expanded image previews in FTQ so I don't have
 * to close and open one just to go to the next"): Next (a real click) and Right (a real key) step through the visuals in
 * gallery order, the buttons disabled at the ends; Left steps back; Esc restores the gallery and is not Later.
 *
 * Out: 01-question.png (the question window), 02-full.png (the first image full screen), 03-next.png (the mockup, after
 * Next), 04-last.png (the last, Next disabled), proof.json.
 * Exit 0 all proven; 1 a check failed; 2 cannot run here.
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
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'question-visuals'));
const PORT = Number(process.env.QUESTION_VISUALS_CDP_PORT ?? 9373);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'question-visuals-'));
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
const AGENT = { key: 'meridian', id: `agent_${'d4'.repeat(16)}` };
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
    question: '## Which layout should the builds page use?\n\nA screenshot and a mockup of the page, and a shot on each option.',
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
/** What the window draws of each visual: its images (decoded, with pixels), the mockup's frame, and any "could not be loaded". */
const DRAWN = `JSON.stringify({
  images: [...document.querySelectorAll('[data-question-window] img')].map((i) => ({ alt: i.getAttribute('alt'), complete: i.complete, w: i.naturalWidth, h: i.naturalHeight, data: (i.getAttribute('src') ?? '').startsWith('data:image/png') })),
  frames: [...document.querySelectorAll('[data-question-window] iframe')].map((f) => f.getAttribute('title')),
  failed: [...document.querySelectorAll('[data-question-window] *')].filter((e) => e.children.length === 0 && /could not be loaded/.test(e.textContent ?? '')).map((e) => e.textContent.trim()),
  alert: document.querySelector('[data-question-visuals-error]')?.textContent ?? null,
})`;
const drawn = async () => JSON.parse(await ask.evaluate(DRAWN));
const allDrawn = `((d) => d.failed.length === 0 && d.images.filter((i) => i.complete && i.w === 960 && i.h === 600).length >= 3 && d.frames.length >= 1)(${DRAWN.replace(/^JSON\.stringify/, '')})`;

const KEYS = { ArrowRight: 39, ArrowLeft: 37, Escape: 27 };
async function press(cdp, key) {
    for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: KEYS[key], nativeVirtualKeyCode: KEYS[key] });
    await sleep(300);
}
/** The full screen now: its visual's title, the position, each step button (enabled / disabled / none), what it draws. */
const STEP = `JSON.stringify((() => {
  const full = document.querySelector('[data-question-visual-full]');
  const b = (a) => { const el = document.querySelector('[data-action="' + a + '"]'); return el ? (el.disabled ? 'disabled' : 'enabled') : 'none'; };
  const img = full?.querySelector('img');
  return {
    title: full?.getAttribute('aria-label') ?? null,
    position: document.querySelector('[data-question-visual-position]')?.textContent?.trim() ?? null,
    prev: b('question-visual-prev'), next: b('question-visual-next'),
    img: img ? { alt: img.getAttribute('alt'), w: img.naturalWidth } : null,
    frame: full?.querySelector('iframe')?.getAttribute('title') ?? null,
    question: Boolean(document.querySelector('[data-question-window]:not([data-question-window="empty"])')),
  };
})())`;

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
    // DRAWN: every visual, decoded. A failed read says "could not be loaded" on each, with the window's alert naming why.
    const ok = await waitOn(ask, 'every visual drawn', allDrawn, 30_000);
    const d = await drawn();
    proof.seen.drawn = d;
    check('2. no visual says "could not be loaded", and the window raises no visuals alert', d.failed.length === 0 && d.alert === null, { failed: d.failed, alert: d.alert });
    for (const i of IMAGES) {
        const img = d.images.find((x) => x.alt === i.title);
        check(`3. "${i.title}" is drawn: a PNG, decoded at 960x600`, ok && img?.complete === true && img.w === 960 && img.h === 600 && img.data === true, img ?? null);
    }
    check(`4. "${HTML.title}" is drawn in its frame`, d.frames.includes(HTML.title), d.frames);
    check('5. CONTROL: the images were over the door’s 1 MiB frame together, as the owner’s were', IMAGES.reduce((n, i) => n + Math.ceil(i.bytes.length / 3) * 4, 0) > 1024 * 1024, IMAGES.map((i) => i.bytes.length));
    await shot(ask, '01-question');
    check('6. a click opens the screenshot full screen', await click(ask, `[data-question-visuals="0"] figure:nth-of-type(1) [data-action="question-visual-full"]`));
    const full = await waitOn(ask, 'the full-screen image', `(() => { const i = document.querySelector('[data-question-visual-full] img'); return Boolean(i && i.complete && i.naturalWidth === 960); })()`, 10_000);
    check('7. full screen draws the image too', full);
    await shot(ask, '02-full');

    // PREVIOUS / NEXT (Tynn #1102): full screen steps through the gallery in its order (the question's own, then its
    // options'), by a click and by Left / Right, disabled at the ends; Esc restores the gallery and is not Later.
    const ORDER = [IMAGES[0].title, HTML.title, IMAGES[1].title, IMAGES[2].title];
    const at = async () => JSON.parse(await ask.evaluate(STEP));
    const first = await at();
    proof.seen.stepFirst = first;
    check('8. full screen on the first: "1 of 4", Previous disabled, Next enabled', first.title === ORDER[0] && first.position === '1 of 4' && first.prev === 'disabled' && first.next === 'enabled', first);
    check('9. Next takes a click', await click(ask, '[data-action="question-visual-next"]'));
    await sleep(300);
    const second = await at();
    proof.seen.stepSecond = second;
    check('10. it shows the mockup, "2 of 4", in its frame', second.title === ORDER[1] && second.position === '2 of 4' && second.frame === HTML.title && second.prev === 'enabled', second);
    await shot(ask, '03-next');
    await press(ask, 'ArrowRight');
    await press(ask, 'ArrowRight');
    const last = await at();
    proof.seen.stepLast = last;
    check('11. Right twice: the last, "4 of 4", drawn, Next disabled', last.title === ORDER[3] && last.position === '4 of 4' && last.next === 'disabled' && last.prev === 'enabled' && last.img?.w === 960, last);
    await shot(ask, '04-last');
    await press(ask, 'ArrowRight');
    check('12. Right at the end stays on the last', (await at()).title === ORDER[3]);
    await press(ask, 'ArrowLeft');
    const back = await at();
    check('13. Left steps back, "3 of 4"', back.title === ORDER[2] && back.position === '3 of 4', back);
    await press(ask, 'Escape');
    const restored = await at();
    proof.seen.stepRestored = restored;
    check('14. Esc restores the gallery, and is not Later: the question is still shown', restored.title === null && restored.question, restored);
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
