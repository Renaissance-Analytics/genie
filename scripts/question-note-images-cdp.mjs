#!/usr/bin/env node
/**
 * TYNN #1105, IN THE REAL APP: an image pasted (Ctrl/Cmd+V) or dropped into a question's notes box shows as a removable
 * thumbnail with the limits written under it; what is not an image by its bytes is refused in words; and on Answer the
 * image reaches the asking agent's mail as an attachment, byte for byte, under the host's own name. The pasted screenshot
 * is larger than a frame to this machine's window (1 MiB), so it proves the staged upload, not an inline copy.
 *
 * The agent is the stub (scripts/stub-codex.mjs) in ASK mode: its turn calls the real ForceTheQuestion. The mail is read
 * through the page's own bridge (inbox.thread, inbox.attachment), as the Inbox flyout reads it.
 *
 * Shots: 01-pasted, 02-refused, 03-two-images, 04-answered (the question window), 05-agent-mail (the main window).
 */
import { callFunction } from './cdp-call.mjs';
import { isGeniePage, mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedSettings } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { endOwnRun } from './end-own-tree.mjs';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';

process.env.GENIE_PAGE_PROBE ??= '1';
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron, and runs only on CI or a test machine'); process.exit(2); }
const WIN = process.platform === 'win32';
const RUN_BEGAN = Date.now();

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'question-note-images'));
const PORT = Number(process.env.QUESTION_IMAGES_CDP_PORT ?? 9375);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'question-note-images-'));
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
const AGENT = { key: 'meridian', id: `agent_${'d7'.repeat(16)}` };
const wsPath = join(homedir(), 'projects', WS.name);
mkdirSync(wsPath, { recursive: true });
writeFileSync(join(wsPath, 'project.json'), `${JSON.stringify({ name: WS.name }, null, 2)}\n`);
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: WS.id, path: wsPath }], null, 2));
writeFileSync(join(runtime, 'agents.json'), JSON.stringify([{
    id: AGENT.id, workspaceId: WS.id, provider: 'codex', name: AGENT.key, instructions: null, threadId: null,
    createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'none',
}], null, 2));
seedSettings(genieHome, { theme: 'dark' });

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

/** A screenshot-sized PNG over this window's 1 MiB frame cap: 1400x900, most of it photo-like noise. */
const bigShot = () => png(1400, 900, (x, y) => (y < 60 ? [59, 111, 216] : x > 80 && x < 1320 && y > 120 && y < 860 ? (() => { const v = noise(); return [v, (v * 7) & 0xff, (v * 13) & 0xff]; })() : [244, 245, 247]));
/** Hand `bytes` to the page as a person does: a paste (Ctrl/Cmd+V) into, or a drop onto, `selector`. Its default prevented? */
const handIn = (kind, bytes, name, type, selector) => [(kind, base64, name, type, selector) => {
  const bin = atob(base64);
  const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  const dt = new DataTransfer(); dt.items.add(new File([u], name, { type }));
  const t = document.querySelector(selector); if (!t) return null;
  t.scrollIntoView({ block: 'center' });
  const e = kind === 'paste' ? new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }) : new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true });
  t.dispatchEvent(e); return e.defaultPrevented;
}, kind, Buffer.from(bytes).toString('base64'), name, type, selector];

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
    writeFileSync(ASK_MARKER, JSON.stringify({ owner: process.pid, questions: QUESTIONS, quiet: true }));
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
    check('2. the question is drawn with its notes box', await waitOn(ask, 'the notes box', `Boolean(document.querySelector('[data-question-note="0"]'))`, 20_000));
    const limits = await ask.evaluate(`document.querySelector('[data-question-note-image-limits="0"]')?.textContent ?? ''`);
    check('3. the limits are written under the notes box: PNG, JPEG, GIF or WebP, 3 images, 5 MB', /PNG, JPEG, GIF or WebP/.test(limits) && /3 images/.test(limits) && /5 MB/.test(limits), limits);

    // PASTE: a screenshot-sized PNG (photo-like noise, so it does not compress) — over this window's 1 MiB frame cap.
    const big = bigShot();
    proof.seen.pastedBytes = big.length;
    check('4. CONTROL: the pasted image is larger than a frame to this window (1 MiB), smaller than the 5 MB cap', big.length > 1_048_576 && big.length < 5 * 1024 * 1024, big.length);
    const prevented = await ask.evaluate(handIn('paste', big, 'screenshot.png', 'image/png', '[data-question-note="0"]'));
    check('5. Ctrl/Cmd+V of an image is taken by the notes box (the paste does not land as text)', prevented === true, prevented);
    check('6. it shows as a thumbnail, decoded, with a Remove button', await waitOn(ask, 'the thumbnail', `(() => { const f = document.querySelector('[data-question-note-images="0"] [data-question-note-image]'); const i = f?.querySelector('img'); return Boolean(i && i.complete && i.naturalWidth > 0 && f.querySelector('[data-action="question-note-image-remove"]')); })()`, 15_000));
    await shot(ask, '01-pasted');

    // REFUSED: text bytes called .png, typed image/png — refused by what the bytes are.
    await ask.evaluate(handIn('paste', new TextEncoder().encode('just some notes, not a picture'), 'notes.png', 'image/png', '[data-question-note="0"]'));
    const refused = await waitOn(ask, 'the refusal', `/PNG, JPEG, GIF or WebP/.test(document.querySelector('[data-question-note-image-refusal="0"]')?.textContent ?? '')`, 10_000);
    const count1 = await ask.evaluate(`document.querySelectorAll('[data-question-note-images="0"] [data-question-note-image]').length`);
    check('7. bytes that are not an image are refused in words, and no thumbnail is added', refused && count1 === 1, { count: count1, said: await ask.evaluate(`document.querySelector('[data-question-note-image-refusal="0"]')?.textContent ?? null`) });
    await shot(ask, '02-refused');

    // DROP: a second image dropped onto the note.
    const small = mockShot([181, 86, 47]);
    const dropped = await ask.evaluate(handIn('drop', small, 'mockup.png', 'image/png', '[data-question-note-drop="0"]'));
    check('8. a dropped image file lands too', dropped === true && await waitOn(ask, 'two thumbnails', `document.querySelectorAll('[data-question-note-images="0"] [data-question-note-image] img').length === 2`, 10_000));
    await shot(ask, '03-two-images');

    // REMOVE the dropped one: only the screenshot goes.
    check('9. Remove takes a click', await click(ask, '[data-question-note-images="0"] [data-question-note-image="1"] [data-action="question-note-image-remove"]'));
    check('10. removed before sending: one thumbnail is left', await waitOn(ask, 'one thumbnail', `document.querySelectorAll('[data-question-note-images="0"] [data-question-note-image]').length === 1`, 5_000));

    // ANSWER: an option and a note, with the image.
    check('11. an option is picked', await click(ask, '[data-question-option="Table"]'));
    await click(ask, '[data-question-note="0"]');
    await ask.send('Input.insertText', { text: 'Like this, but with the filters on the left.' });
    await shot(ask, '04-answered');
    check('12. Answer takes a click', await click(ask, '[data-action="deck-submit"]'));
    const closed = await (async () => { for (const until = Date.now() + 30_000; Date.now() < until;) { if (!(await questionTarget().catch(() => null))) return true; await sleep(400); } return false; })();
    check('13. the question was answered: its window closed', closed);

    // THE AGENT'S MAIL: the answer, with the image as an attachment, byte for byte.
    const key = [AGENT.id, 'human'].sort().join('|');
    let mail = null;
    for (const until = Date.now() + 20_000; !mail && Date.now() < until;) {
        const data = JSON.parse(await main.evaluate((key) => window.genieTest.features.act({ kind: 'inbox.thread', key, limit: 20 }).then((d) => JSON.stringify(d?.inbox?.thread ?? null)), key));
        mail = (data?.messages ?? []).find((m) => m.from === 'human' && /Answer to your question/.test(m.text ?? '')) ?? null;
        if (!mail) await sleep(500);
    }
    proof.seen.mail = mail ? { text: mail.text, attachments: mail.attachments } : null;
    check('14. the asking agent got the answer, with the image under the host\'s own name', mail !== null && JSON.stringify((mail.attachments ?? []).map((a) => [a.name, a.size])) === JSON.stringify([['question-1-image-1.png', big.length]]), proof.seen.mail);
    check('15. the mail says the image under its question, and how to fetch it', mail !== null && /Images: question-1-image-1\.png/.test(mail.text) && /saveAttachment/.test(mail.text) && /Table/.test(mail.text) && /filters on the left/.test(mail.text), mail?.text);
    if (mail?.attachments?.[0]) {
        const served = JSON.parse(await main.evaluate((attachmentId) => window.genieTest.features.act({ kind: 'inbox.attachment', attachmentId }).then((d) => JSON.stringify(d?.inbox?.servedAttachment ?? null)), mail.attachments[0].id));
        const got = served?.base64 ? Buffer.from(served.base64, 'base64') : Buffer.alloc(0);
        const sha = (b) => createHash('sha256').update(b).digest('hex');
        check('16. the attachment is the pasted image, byte for byte', got.length === big.length && sha(got) === sha(big), { got: got.length, sent: big.length });
    }
    // The person's own view of it: the AgentInbox flyout on that agent's thread, the attachment listed with the answer.
    await main.evaluate((hash) => { window.location.hash = hash; return true; }, `genie://dashboard?inbox=${encodeURIComponent(key)}`);
    proof.notes.push(`the Inbox shows the attachment: ${await waitOn(main, 'the attachment in the Inbox', `document.body.innerText.includes('question-1-image-1.png')`, 15_000)}`);
    await shot(main, '05-agent-mail');

    // AN IMAGE ALONE IS AN ANSWER (Tynn #1763): the same agent asks again; nothing is picked and nothing is written.
    ask.close();
    ask = null;
    for (const f of [`${ASK_MARKER}.asked`, `${ASK_MARKER}.result`]) rmSync(f, { force: true });
    writeFileSync(ASK_MARKER, JSON.stringify({ owner: process.pid, questions: QUESTIONS, quiet: true }));
    await main.evaluate((id) => window.genieTest.prompt(id, 'ask me once more').then((r) => JSON.stringify(r)), AGENT.id);
    let again = null;
    for (const until = Date.now() + 60_000; !again && Date.now() < until;) { try { again = await questionTarget(); } catch { /* not up */ } if (!again) await sleep(500); }
    if (!check('17. the agent asked again', again !== null)) throw new Error('no second question window');
    ask = await Cdp.connect(again.webSocketDebuggerUrl);
    await ask.send('Runtime.enable');
    await ask.send('Page.enable');
    await ask.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await waitOn(ask, 'the notes box', `Boolean(document.querySelector('[data-question-note="0"]'))`, 20_000);
    const waits = await ask.evaluate(`({ disabled: document.querySelector('[data-action="deck-submit"]')?.disabled, said: document.querySelector('[data-question-remaining]')?.textContent ?? null })`);
    check('18. CONTROL: with nothing in it Answer waits, and says the three ways', waits.disabled === true && /needs an option, a note or an image/.test(waits.said ?? ''), waits);
    await ask.evaluate(handIn('paste', small, 'mockup.png', 'image/png', '[data-question-note="0"]'));
    check('19. with an image alone Answer can be pressed', await waitOn(ask, 'Answer to be offered', `document.querySelector('[data-action="deck-submit"]')?.disabled === false && !document.querySelector('[data-question-remaining]')`, 15_000));
    await shot(ask, '06-image-alone');
    check('20. and takes a click', await click(ask, '[data-action="deck-submit"]'));
    let second = null;
    for (const until = Date.now() + 30_000; !second && Date.now() < until;) {
        const data = JSON.parse(await main.evaluate((key) => window.genieTest.features.act({ kind: 'inbox.thread', key, limit: 20 }).then((d) => JSON.stringify(d?.inbox?.thread ?? null)), key));
        second = (data?.messages ?? []).find((m) => m.from === 'human' && /the answer is the image/.test(m.text ?? '')) ?? null;
        if (!second) await sleep(500);
    }
    check('21. the agent is told that the answer is the image, and has it', second !== null && second.text.includes('(no option chosen: the answer is the image)') && second.text.includes('Images: question-1-image-1.png') && second.attachments?.length === 1 && second.attachments[0].size === small.length, second && { text: second.text, attachments: second.attachments });
    await sleep(1_500);
    await shot(main, '07-agent-mail-image-alone');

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
