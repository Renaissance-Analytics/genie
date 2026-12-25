#!/usr/bin/env node
/**
 * AN APPROVAL ANSWERS THE REQUEST IT WAS SHOWN FOR (Tynn #1332), in the real app with a real mouse. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/approval-request-cdp.mjs [out-dir]
 *
 * The window's next picture is held back, so what stands between the press and the card going can be seen and pressed:
 *   the chat and the page   Allow double-clicked: every button off, "Sending your answer"; a second press answers nothing
 *   the next request        drawn with the next picture, its buttons live
 *   answered elsewhere      the press is not taken, and the card of the request asked now says so; so does its notice
 *   the notice              answered with the A key in the chat: off until it goes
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

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/approval-request-1332'), PORT = 9561, INSPECT = 9562, started = Date.now(), sessions = [], checks = [];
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
    const later = (tell) => (...a) => { if (window.holdPictures) window.heldPictures.push(() => tell(...a)); else tell(...a); };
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
    root = mkdtempSync(join(tmpdir(), 'genie-approval-request-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/stub-codex.mjs'), stub); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(root, 'provider-ticks.mjs')); chmodSync(stub, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const wren = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren, 'the seeded codex agent');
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
    /** Each approval card in the window: where it is, what it asks, its buttons, and what it says under them. */
    const cards = () => page.evaluate(() => [...document.querySelectorAll('[data-approval]')].filter((el) => el.getBoundingClientRect().width > 0).map((el) => ({
        where: el.closest('[data-approval-toast]') ? 'notice' : el.closest('[data-chat="pinned"]') ? 'chat' : 'page',
        asks: el.querySelector('[data-approval-question]').textContent.trim(),
        off: [...el.querySelectorAll('[data-approval-option]')].map((b) => b.disabled),
        sending: Boolean(el.querySelector('[data-approval-sending]')), refusal: el.querySelector('[data-approval-refusal]')?.textContent ?? null,
    })));
    const going = (c) => c.off.length >= 2 && c.off.every(Boolean) && c.sending && c.refusal === null, live = (c) => c.off.length >= 2 && c.off.every((o) => !o) && !c.sending;
    const FIRST = 'npm test', SECOND = 'npm run build', THIRD = 'npm run lint', CHAT = `[data-chat="pinned"][data-chat-subject="${wren.id}"]`, ALLOW = `${CHAT} [data-approval-option][data-tone="ok"]`;

    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await size(1024);
    await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://agent/${wren.id}?tab=stream`);
    asksNext(FIRST, false); asksNext(SECOND);
    await press(`${CHAT} [data-chat-composer] [role="textbox"]`); await page.send('Input.insertText', { text: 'Check the project.' }); await press(`${CHAT} [data-chat-composer] [data-react-fancy-prompt-input-send]`);
    await waitsFor(FIRST);
    // The chat over the page: both draw the request.
    await size(720); await press('[data-chat-strip]');
    let now = await until('the card in the open chat', async () => { const c = await cards(); return c.some((x) => x.where === 'chat') ? c : null; }, 90_000);
    await sleep(600); now = await cards();
    check('CONTROL-before-the-press', now.some((c) => c.where === 'chat') && now.every((c) => c.asks.includes(FIRST) && live(c)), 'the first request, its buttons live', now);
    await shot('1-asked');

    await hold();
    await press(ALLOW, 2);
    const second = await waitsFor(SECOND);
    now = await until('the press to show', async () => { const c = await cards(); return c.length > 0 && c.every(going) ? c : null; }, 10_000).catch(cards);
    check('pressed-the-buttons-are-off', now.length > 0 && now.every((c) => c.asks.includes(FIRST) && going(c)), 'every card of it off and on its way, with the host’s yes in and the next picture not', now);
    await shot('2-on-its-way');
    const spot = await page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, ALLOW);
    await click(spot, 2); await sleep(300);
    await page.evaluate(() => { document.activeElement?.blur(); return true; });
    const keyA = async () => { for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 }); };
    await keyA(); await sleep(2_500);
    const still = await waits(); now = await cards();
    check('pressed-again-it-answers-nothing', still?.request === second.request && now.every(going), 'double-clicked, double-clicked again and the A key: the next request still waits, the buttons are still off', { waits: still, cards: now });
    await release(); now = await cards();
    check('the-next-request-is-live', now.length > 0 && now.every((c) => c.asks.includes(SECOND) && live(c) && c.refusal === null), 'the next picture draws the next request, its buttons live', now);
    await shot('3-the-next-one');

    // Answered in another window while this one still draws it.
    await hold(); asksNext(THIRD);
    const elsewhere = await page.evaluate((id, option, request) => window.genieTest.answerApproval(id, option, '', request), wren.id, second.options.find((o) => o.tone === 'ok').id, second.request);
    const third = await waitsFor(THIRD);
    await press(ALLOW); await sleep(1_500);
    now = await waits();
    check('answered-elsewhere-it-answers-nothing', elsewhere.ok === true && now?.request === third.request, 'the press is not taken for the request asked now', { elsewhere, waits: now });
    await release(); now = await cards();
    check('its-card-says-so', now.some((c) => c.where === 'chat') && now.every((c) => c.asks.includes(THIRD) && live(c)) && now.some((c) => c.where === 'chat' && c.refusal?.includes('the agent now asks something else') && c.refusal.includes(THIRD)), 'the request asked now is drawn, live, and says what became of the press', now);
    await shot('4-asks-something-else');

    // The same request in its notice, answered in the chat with the A key.
    await size(1280, 820);
    now = await until('the notice', async () => { const c = await cards(); return c.some((x) => x.where === 'notice') ? c : null; }, 20_000); await sleep(600); now = await cards();
    check('its-notice-says-so', now.some((c) => c.where === 'notice' && c.asks.includes(THIRD) && live(c) && c.refusal?.includes('the agent now asks something else')), 'the notice of it, live, with the same words', now);
    await shot('5-the-notice');
    await hold();
    await page.evaluate(() => { document.activeElement?.blur(); return true; });
    await keyA();
    await until('the answer at the host', async () => (await waits()) === null, 20_000); await sleep(400);
    now = await cards();
    check('its-notice-is-off-until-it-goes', now.some((c) => c.where === 'notice') && now.every(going), 'answered with the A key: the notice is off and says it is on its way', now);
    await shot('6-the-notice-on-its-way');
    await release(); now = await cards();
    check('and-goes', now.length === 0, 'with the next picture no card is left', now);
    await shot('7-gone');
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
    console.log(`APPROVAL_REQUEST_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
