#!/usr/bin/env node
/**
 * AN APPROVAL'S BUTTONS STAY UNDER THE MOUSE (Tynn #1332), in the real app with a real mouse. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/approval-buttons-cdp.mjs [out-dir]
 *
 * In the chat, on the agent's page, on the Dashboard and in the notice, with the window's next picture held back:
 *   sending       the buttons stand where they stood before the press, to the pixel
 *   the next one  asked at more length: it takes no press for its first half second, by mouse or by key, and then does. On the
 *                 page its buttons move down for the longer text, so it is double-clicked where they were and where they are
 *   refused       the buttons stand where they stood before the press, whatever the refusal takes
 * Exit 0 all proven, 1 not.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/approval-buttons-1332'), PORT = 9563, INSPECT = 9564, started = Date.now(), sessions = [], checks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
/** Every state is read and drawn, also after one is wrong: a run before the fix shows them all. */
function check(id, ok, label, detail) {
    checks.push({ id, ok: Boolean(ok), label, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label} :: ${JSON.stringify(detail)}`);
}
const targets = async (port) => (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
async function until(label, read, ms = 30_000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await read().catch(() => null); if (v) return v; await sleep(150); } throw new Error(`${label} was not ready in ${ms} ms`); }

class Cdp {
    next = 0; pending = new Map();
    static async connect(url) {
        const c = new Cdp(); c.socket = new WebSocket(url);
        c.socket.addEventListener('message', (event) => { const frame = JSON.parse(event.data); const done = c.pending.get(frame.id); if (typeof done === 'function') done(frame); c.pending.delete(frame.id); });
        c.socket.addEventListener('close', () => { for (const done of c.pending.values()) done({ error: { message: 'CDP closed' } }); c.pending.clear(); });
        await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('CDP connect timed out')), 10_000); c.socket.addEventListener('open', () => { clearTimeout(t); ok(); }, { once: true }); c.socket.addEventListener('error', (e) => { clearTimeout(t); no(e); }, { once: true }); });
        sessions.push(c); return c;
    }
    send(method, params = {}) {
        const id = ++this.next;
        return new Promise((ok, no) => {
            const t = setTimeout(() => { this.pending.delete(id); no(new Error(`CDP ${method} timed out`)); }, 60_000);
            this.pending.set(id, (frame) => { clearTimeout(t); if (frame.error) no(new Error(frame.error.message)); else ok(frame.result); });
            this.socket.send(JSON.stringify({ id, method, params }));
        });
    }
    /** Fixed code text, or a fixed function whose values come in as arguments (scripts/cdp-call.mjs): never code built from values. */
    async evaluate(what, ...args) {
        const raw = async (method, params) => { try { return { result: await this.send(method, params) }; } catch (error) { return { error: { message: error.message } }; } };
        const frame = typeof what === 'function' ? await callFunction(raw, what, args) : await raw('Runtime.evaluate', { expression: what, returnByValue: true, awaitPromise: true });
        if (frame.error) throw new Error(frame.error.message);
        if (frame.result.exceptionDetails) throw new Error(frame.result.exceptionDetails.exception?.description ?? 'page exception');
        return frame.result.result.value;
    }
}

const HOLD = `(() => {
    let bridge;
    window.holdPictures = false;
    // What a picture says of the request: the window's by its Deck, an agent's by its session.
    const says = (p) => (p?.deckItems ? ['window', p.deckItems.filter((i) => i.request).map((i) => i.title.slice(0, 24))] : ['agent', p?.session?.pendingApproval?.question.slice(0, 24) ?? null]);
    const later = (tell) => (...a) => { if (window.holdPictures) window.heldPictures.push(Object.assign(() => tell(...a), { says: says(a[0]) })); else tell(...a); };
    Object.defineProperty(window, 'genieTest', { configurable: true, get: () => bridge, set: (made) => {
        const all = made.subscribe, one = made.subscribeAgent;
        made.subscribe = (tell, ...rest) => all.call(made, later(tell), ...rest);
        made.subscribeAgent = (id, tell, ...rest) => one.call(made, id, later(tell), ...rest);
        window.heldPictures = [];
        bridge = made;
    } });
})();`;

let app, page, main, root, hostRecord, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-approval-buttons-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/stub-codex.mjs'), stub); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(root, 'provider-ticks.mjs')); chmodSync(stub, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const wren = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'wren' && a.provider === 'codex');
    const atlas = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'atlas');
    demand(wren && atlas, 'the seeded agents');
    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    const target = await until('the main window', async () => mainWindow(await targets(PORT)), 240_000);
    page = await Cdp.connect(target.webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0])).webSocketDebuggerUrl);
    await page.send('Page.enable');
    // THE HOST'S PICTURES CAN BE HELD: the page is loaded again with a bridge whose pushes wait while `holdPictures` is set. The
    // host's reply to an answer, and everything the page asks, goes as ever.
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: HOLD });
    await waitForPageProbe(page);
    await page.send('Page.reload'); await sleep(1_000);
    await waitForPageProbe(page);
    await until('the held bridge', () => page.evaluate('Array.isArray(window.heldPictures)'), 60_000);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    hostRecord = json(join(runtime, 'host.json'));
    const size = async (width, height = 768) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(1_200); };
    await size(1440);

    await closeWhatsNew((expression) => page.evaluate(expression));

    const shot = async (name) => { await sleep(400); const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`); };
    /** The mouse goes there and clicks; with 2 it is a double click, the second right after the first. */
    const click = async (at, clicks = 1) => {
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at, button: 'none', clickCount: 0 });
        for (let n = 1; n <= clicks; n++) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: n });
    };
    /** A real press in the middle of what the selector finds, once it can be pressed there. */
    const press = async (selector, clicks = 1) => {
        const at = await until(selector, () => page.evaluate((sel) => {
            const el = document.querySelector(sel);
            if (!el || el.disabled || document.visibilityState !== 'visible') return null;
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector));
        await click(at, clicks);
    };

    // What the stub agent asks: the first with its turn, each next one as soon as it has its answer.
    const COMMAND = join(tmpdir(), 'genie-stub-codex-command'), asksNext = (command, next = true) => writeFileSync(next ? `${COMMAND}-next` : COMMAND, JSON.stringify({ owner: process.pid, command }));
    rmSync(COMMAND, { force: true }); rmSync(`${COMMAND}-next`, { force: true });
    const hold = () => page.evaluate(() => { window.holdPictures = true; return true; });
    const release = async () => { await page.evaluate(() => { window.holdPictures = false; for (const tell of window.heldPictures.splice(0)) tell(); return true; }); await sleep(700); };
    /** What waits at the host, asked of it now, whatever the window draws. */
    const waits = () => page.evaluate(async (id) => (await window.genieTest.agentDetail(id))?.session?.pendingApproval ?? null, wren.id);
    const waitsFor = (command) => until(`the host waits on ${command}`, async () => { const w = await waits(); return w && (w.command === command || w.question.includes(command)) ? w : null; }, 60_000);
    const LONG = 'npm run build -- --mode production --base /shop/ --out-dir release/web --report release/report.html --source-map hidden --log-level warn';
    /** How it begins: a notice and a row fold the rest away. */
    const BEGINS = LONG.slice(0, 30);
    const quietly = (on) => page.evaluate((v) => window.genieTest.features.act({ kind: 'settings.set', key: 'do_not_disturb', value: v }).then(() => true), on);
    const at = (hash) => page.evaluate((h) => { window.location.hash = h; return true; }, hash);
    const keyA = async () => { await page.evaluate(() => { document.activeElement?.blur(); return true; }); for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 }); };
    const CHAT = '[data-chat="pinned"] [data-approval]', PAGE = '[data-surface="agent"] [data-approval]', ROW = '[data-surface="dashboard"] [data-approval]', NOTICE = '[data-approval-toast] [data-approval]';
    /** The card there: what it asks, where each button stands and whether it is off, its letters, and what it says of the answer. */
    const card = (sel) => page.evaluate((s) => {
        const el = document.querySelector(s);
        if (!el) return null;
        const buttons = [...el.querySelectorAll('[data-approval-option]')], said = el.querySelector('[data-approval-sending], [data-approval-refusal]');
        return {
            asks: el.querySelector('[data-approval-question]').textContent.trim(),
            places: buttons.map((b) => { const r = b.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10); }),
            off: buttons.map((b) => b.disabled), letters: buttons.map((b) => b.querySelector('[data-key-hint]')?.textContent ?? null),
            said: said?.textContent ?? null, lines: said ? Math.round(said.getBoundingClientRect().height / parseFloat(getComputedStyle(said).lineHeight)) : 0,
        };
    }, sel);
    const live = (c) => c !== null && c.off.length === 4 && c.off.every((o) => !o), allOff = (c) => c !== null && c.off.length === 4 && c.off.every(Boolean);
    const same = (a, b) => JSON.stringify(a?.places) === JSON.stringify(b?.places);
    const asked = (sel, command) => until(`the card of ${command}`, async () => { const c = await card(sel); return c?.asks.includes(command) && live(c) ? c : null; }, 60_000);
    const elsewhere = (request) => page.evaluate((id, r) => window.genieTest.answerApproval(id, 'codex-accept', '', r), wren.id, request);

    /**
     * One place. `mouse`: Allow once is double-clicked there; else the A key is pressed twice. `lies`: the card lies on something,
     * so the next request's longer text does not move its buttons either. `letters`: what stands on its four buttons.
     */
    async function place(name, sel, first, { mouse, lies, letters }) {
        const allow = `${sel} [data-approval-option="codex-accept"]`;
        const a = await waitsFor(first);
        await asked(sel, first); await sleep(600);
        const before = await card(sel);
        const spot = { x: before.places[0][0] + before.places[0][2] / 2, y: before.places[0][1] + before.places[0][3] / 2 };
        check(`${name}-before`, before.said === null && JSON.stringify(before.letters) === JSON.stringify(letters), 'live, nothing said, a letter on the button it presses alone', before);
        if (name === 'dashboard') {
            const times = await page.evaluate((s, c) => { const row = document.querySelector(s).closest('[data-deck-item]'); return row.textContent.split(c).length - 1; }, sel, first);
            check('dashboard-says-it-once', times === 1, 'the row says what is asked once, on its card', times);
        }
        await shot(`${name}-1-before`);

        await hold(); asksNext(LONG);
        if (mouse) await press(allow, 2); else { await keyA(); await keyA(); }
        const b = await waitsFor(LONG);
        const sending = await until('it to be sent', async () => { const c = await card(sel); return c?.said === 'Sending your answer' ? c : null; }, 10_000).catch(() => card(sel));
        check(`${name}-sending`, sending?.asks.includes(first) && allOff(sending) && sending.said === 'Sending your answer' && same(before, sending), 'off and on its way, every button where it stood', { before: before.places, sending });
        await shot(`${name}-2-sending`);
        // What a screen reader is told, from the browser itself.
        const { root: top } = await page.send('DOM.getDocument', { depth: 0 }), { nodeId } = await page.send('DOM.querySelector', { nodeId: top.nodeId, selector: allow });
        const { nodes } = await page.send('Accessibility.getPartialAXTree', { nodeId, fetchRelatives: false });
        const said = nodes.find((n) => n.role?.value === 'button')?.name?.value ?? null;
        check(`${name}-keeps-its-name`, said?.startsWith('Allow once'), 'the button that turns still has its name for a screen reader', said);

        // The next picture comes, and the second half of the press with it: where the mouse is, or the key.
        // Looked at as the page changes, so a slow frame shortens nothing; the frames are kept beside it.
        await page.evaluate((s, oneByOne) => {
            window.seen = []; window.frames = []; window.cards = []; window.pictures = [];
            const WHERE = { chat: '[data-chat="pinned"]', page: '[data-surface="agent"]', dashboard: '[data-surface="dashboard"]', notice: '[data-approval-toast]' };
            const look = () => { const el = document.querySelector(s); window.seen.push([Math.round(performance.now()), el?.querySelector('[data-approval-question]')?.textContent.length ?? 0, [...el?.querySelectorAll('[data-approval-option]') ?? []].map((x) => x.disabled)]);
                window.cards.push([Math.round(performance.now()), [...document.querySelectorAll('[data-approval]')].map((c) => [Object.keys(WHERE).find((w) => c.closest(WHERE[w])) ?? 'elsewhere', c.querySelector('[data-approval-question]')?.textContent.length ?? 0, [...c.querySelectorAll('[data-approval-option]')].map((x) => x.disabled)])]); };
            const watch = new MutationObserver(look), end = performance.now() + 1_500;
            watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['disabled'] });
            const frame = () => { window.frames.push(Math.round(performance.now())); if (performance.now() < end) requestAnimationFrame(frame); else watch.disconnect(); };
            const tellOne = (tell) => { window.pictures.push([Math.round(performance.now()), ...tell.says]); tell(); };
            const next = () => { const tell = window.heldPictures.shift(); if (tell) { tellOne(tell); setTimeout(next, 100); } else window.holdPictures = false; };
            look(); frame();
            if (oneByOne) next(); else { window.holdPictures = false; for (const tell of window.heldPictures.splice(0)) tellOne(tell); }
            return true;
        }, sel, process.env.ONE_BY_ONE === '1');
        let again = null;
        if (mouse) {
            await click(spot, 2);
            const to = await until('the next one drawn', async () => { const c = await card(sel); return c?.asks.includes(BEGINS) ? c : null; }, 3_000);
            await click({ x: to.places[0][0] + to.places[0][2] / 2, y: to.places[0][1] + to.places[0][3] / 2 }, 2);
            again = { movedDown: Math.round(to.places[0][1] - before.places[0][1]), at: await page.evaluate(() => Math.round(performance.now())) };
        } else { await keyA(); await keyA(); }
        await sleep(2_000);
        const { cards, pictures, seen: all, frames } = await page.evaluate(() => ({ cards: window.cards, pictures: window.pictures, seen: window.seen, frames: window.frames }));
        const cameAt = all.find(([, length]) => length > 40)?.[0] ?? null, liveNo = all.findIndex(([, length, off]) => length > 40 && off.length === 4 && off.every((o) => !o)), liveAt = all[liveNo]?.[0] ?? null;
        // It rests from when it last came up there: it may have gone and come back.
        const gone = all.slice(0, Math.max(liveNo, 0)).findLastIndex(([, length]) => length <= 40), drawn = liveNo < 0 ? null : all[gone + 1][0], off = drawn === null ? null : liveAt - drawn;
        writeFileSync(join(OUT, `${name}-samples.json`), JSON.stringify({ seen: all, cards, pictures, frames }));
        const slowest = Math.max(...frames.slice(1).map((t, i) => t - frames[i]));
        const longer = await card(sel), now = await waits();
        check(`${name}-the-next-one`, now?.request === b.request && longer?.asks.includes(BEGINS) && live(longer) && off !== null && off >= 480 && liveAt - cameAt < 1_600 && (!mouse || (again.at >= cameAt && again.at < liveAt)) && (!lies || same(before, longer)), 'pressed again as it came: it still waits, was off for about half a second, and is live now', { waits: now?.request === b.request, ...(again ? { movedDown: again.movedDown, clickedAfter: again.at - cameAt } : {}), off, liveAfter: liveAt - cameAt, slowestFrame: slowest, longer });
        // Do Not Disturb is on everywhere but in the notice's own place: no notice flashes, and the card that came up stays.
        const held = cards.map(([, drawn]) => drawn), came = all.findIndex(([, length]) => length > 40);
        check(`${name}-comes-once`, came >= 0 && all.slice(came).every(([, length]) => length > 40) && (name === 'notice' || !held.some((drawn) => drawn.some(([where]) => where === 'notice'))), 'the next request comes up once there, and stays', { wentAway: all.slice(Math.max(came, 0)).filter(([, length]) => length <= 40).length });
        await shot(`${name}-3-the-next-one`);

        // Answered in another window while this one still draws it, and pressed here.
        // Where the card lies on something its refusal is made to take two lines; elsewhere the request is as short as the first.
        const last = `npm run check -- --${name}${lies ? ' --report release/check.html --level warn --format long' : ''}`;
        await hold(); asksNext(last);
        const taken = await elsewhere(b.request), c = await waitsFor(last);
        if (mouse) await press(allow, 1); else await keyA();
        await sleep(800); await release(); await sleep(700);
        const refused = await card(sel);
        check(`${name}-refused`, taken.ok === true && (await waits())?.request === c.request && refused?.asks.includes(last.slice(0, 20)) && live(refused) && refused.said?.includes('the agent now asks something else') && (!lies || refused.lines >= 2) && same(before, refused), 'why, and every button where it stood before the first press', { before: before.places, refused });
        await shot(`${name}-4-refused`);
        demand(a.request !== b.request && b.request !== c.request, 'each request its own');
        return c;
    }
    const FULL = ['A', null, 'D', null], NO_LETTERS = [null, null, null, null];

    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await quietly(true); await size(1280, 820);
    await at(`#genie://agent/${wren.id}?tab=stream`);
    asksNext('npm test', false);
    const COMPOSER = `[data-chat="pinned"][data-chat-subject="${wren.id}"]`;
    await press(`${COMPOSER} [data-chat-composer] [role="textbox"]`); await page.send('Input.insertText', { text: 'Check the project.' }); await press(`${COMPOSER} [data-chat-composer] [data-react-fancy-prompt-input-send]`);
    /** The one that waits, answered elsewhere: the next place starts with a request nobody refused. */
    const onTo = async (was, command) => { asksNext(command); await elsewhere(was.request); await waitsFor(command); };

    let was = await place('chat', CHAT, 'npm test', { mouse: true, lies: true, letters: FULL });
    await onTo(was, 'npm run lint');
    // Opened at the request: a row keeps what it waits for folded until then.
    await at(`#genie://dashboard?item=${encodeURIComponent(`approval:${wren.id}`)}`);
    was = await place('dashboard', ROW, 'npm run lint', { mouse: false, lies: false, letters: NO_LETTERS });
    await onTo(was, 'npm run docs');
    await at(`#genie://agent/${wren.id}?tab=stream&chat=${atlas.id}`);
    was = await place('page', PAGE, 'npm run docs', { mouse: true, lies: false, letters: FULL });
    await onTo(was, 'npm run size');
    await at(`#genie://agent/${wren.id}?tab=stream&chat=${wren.id}`);
    // What came while Do Not Disturb was on gets no notice when it is turned off; a window opened after that has them all.
    await quietly(false); await page.send('Page.reload'); await sleep(1_000);
    await waitForPageProbe(page);
    await until('the held bridge again', () => page.evaluate('Array.isArray(window.heldPictures)'), 60_000);
    await until('the page connection again', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    was = await place('notice', NOTICE, 'npm run size', { mouse: false, lies: true, letters: NO_LETTERS });
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (e) {
    failure = e.stack ?? String(e); console.error(failure);
    const last = await page?.send('Page.captureScreenshot', { format: 'png' }).catch(() => null);
    if (last) writeFileSync(join(OUT, 'stopped-here.png'), Buffer.from(last.data, 'base64'));
}
finally {
    try { await main?.evaluate("process.getBuiltinModule('node:module').createRequire(process.execPath)('electron').app.exit(0);true"); } catch {}
    for (const s of sessions) try { s.socket.close(); } catch {}
    await sleep(1000); if (app?.exitCode === null) { try { app.kill('SIGTERM'); } catch {} }
    const record = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null;
    if (hostRecord && record?.pid === hostRecord.pid && record.startedAt === hostRecord.startedAt && Number.isFinite(record.startedAt) && record.startedAt >= started) { try { process.kill(record.pid, 'SIGTERM'); } catch {} }
    const head = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: 'pipe' }).trim(); } catch { return null; } })();
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, head, platform: process.platform, failure, checks }, null, 2));
    console.log(`APPROVAL_BUTTONS_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
