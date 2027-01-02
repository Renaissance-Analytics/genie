#!/usr/bin/env node
/**
 * A NOTICE THAT COMES UNDER DO NOT DISTURB, AND THE LETTERS THAT ANSWER A REQUEST (Tynn #1342), in the real app. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/notices-letters-cdp.mjs [out-dir]
 *
 *   notice   an agent's turn passes the person's rate-limit alert: a notice that only informs. It comes with Do Not Disturb on
 *            and is still kept by the host after more than its twelve seconds. With Do Not Disturb off it is on the screen, and
 *            its twelve seconds start there
 *   letters  two agents wait and one has the notice. In the other's chat A and D are not offered and answer nothing; it says
 *            the request is behind "+1 more", a press shows it, and then they are and do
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

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/notices-letters-1342'), PORT = 9567, INSPECT = 9568, started = Date.now(), sessions = [], checks = [];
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

let app, page, main, root, hostRecord, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-notices-letters-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/stub-codex.mjs'), stub); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(root, 'provider-ticks.mjs')); chmodSync(stub, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub, GENIE_PLAYWRIGHT_AUTO_INSTALL: '0' };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const agents = json(join(runtime, 'agents.json')) ?? [], wren = agents.find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren, 'the seeded agent');
    const heron = { ...wren, id: `agent_${'c3d4e5f6'.repeat(4)}`, name: 'heron' };
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify([...agents, heron]));
    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    const target = await until('the main window', async () => mainWindow(await targets(PORT)), 240_000);
    page = await Cdp.connect(target.webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0])).webSocketDebuggerUrl);
    await page.send('Page.enable');
    await waitForPageProbe(page);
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

    const at = (hash) => page.evaluate((h) => { window.location.hash = h; return true; }, hash);
    const quietly = (on) => page.evaluate((v) => window.genieTest.features.act({ kind: 'settings.set', key: 'do_not_disturb', value: v }).then(() => true), on);
    const toasts = () => page.evaluate(() => [...document.querySelectorAll('[data-approval-toast]')].map((el) => el.getAttribute('data-approval-toast')));
    const chat = () => page.evaluate(() => {
        const el = document.querySelector('[data-chat="pinned"]');
        // Every chat keeps its own box in the page, hidden while another is shown: what counts is the one on the screen.
        const says = [...el.querySelectorAll('[data-chat-composer] [role="textbox"]')].filter((box) => box.getBoundingClientRect().width > 0).map((box) => box.getAttribute('aria-placeholder'));
        return { on: el.getAttribute('data-chat-subject'), says, offered: says.length === 1 && says[0].includes('or answer with A / D'), marker: el.querySelector('[data-approval-marker]')?.textContent.trim() ?? null, shows: el.querySelector('[data-action="approval-show"]') !== null };
    });
    const waits = (id) => page.evaluate(async (a) => (await window.genieTest.agentDetail(a))?.session?.pendingApproval?.request ?? null, id);
    const keyA = async () => { await page.evaluate(() => { document.activeElement?.blur(); return true; }); for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 }); };
    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await size(1280, 820);

    /** The chat of one agent, kept beside a page of nobody's: opening its page picks it. */
    const beside = async (who) => {
        await at(`#genie://agent/${who.id}?tab=stream`); await until(`${who.name}'s page`, () => page.evaluate((id) => document.querySelector('[data-chat="pinned"]')?.getAttribute('data-chat-subject') === id && document.querySelector('[data-surface="agent"]') !== null, who.id));
        await at('#genie://settings'); await until('Settings', () => page.evaluate((id) => document.querySelector('[data-chat="pinned"]')?.getAttribute('data-chat-subject') === id && document.querySelector('[data-surface="settings"]') !== null, who.id));
    };

    // ---- A notice that only informs comes while Do Not Disturb is on.
    const TIME = 12_000, ALERT = 'genie:limit-alert:', LIMITS = join(tmpdir(), 'genie-stub-codex-limits'), REPLY = join(tmpdir(), 'genie-stub-codex-reply');
    /** What the host keeps: a notice that was put away is not in it. */
    const kept = () => (json(join(root, '.genie', 'limit-alert-notices.json')) ?? []).map((n) => n.title);
    const drawn = () => page.evaluate((id) => [...document.querySelectorAll('[data-notice-toast]')].filter((el) => el.getAttribute('data-notice-toast').startsWith(id)).map((el) => el.textContent), ALERT);
    const says = async (who, text) => {
        const COMPOSER = `[data-chat="pinned"][data-chat-subject="${who.id}"] [data-chat-composer]`;
        await press(`${COMPOSER} [role="textbox"]`); await page.send('Input.insertText', { text }); await press(`${COMPOSER} [data-react-fancy-prompt-input-send]`);
    };
    await page.evaluate((value) => window.genieTest.features.act({ kind: 'settings.set', key: 'rate_limit_alerts', value }).then(() => true), JSON.stringify([{ id: 'half', thresholdPct: 50, window: '5h', sound: 'off' }]));
    await quietly(true); await beside(wren);
    check('notice-none-yet', kept().length === 0 && (await drawn()).length === 0, 'CONTROL: no notice before', kept());
    writeFileSync(LIMITS, JSON.stringify({ owner: process.pid, usedPercent: 60, resetsAt: Math.floor(Date.now() / 1000) + 3 * 3600 }));
    writeFileSync(REPLY, JSON.stringify({ owner: process.pid, text: 'All checks passed.' }));
    await says(wren, 'Check the project.');
    const came = await until('the notice to be kept', async () => (kept().length === 1 ? kept() : null), 60_000);
    rmSync(LIMITS, { force: true });
    check('notice-came', came[0].includes('60%'), 'CONTROL: the host has the notice, and Do Not Disturb is on', came);
    await sleep(TIME + 4_000);
    check('notice-kept', kept().length === 1, 'sixteen seconds later it is still kept: nobody has seen it', kept());
    await shot('notice-1-do-not-disturb');
    rmSync(REPLY, { force: true });
    await quietly(false); const off = Date.now();
    const seen = await until('the notice on the screen', async () => { const d = await drawn(); return d.length === 1 ? d : null; }, 5_000).catch(() => []);
    check('notice-there', seen.length === 1 && seen[0].includes('60%'), 'with Do Not Disturb off it is on the screen', seen);
    await shot('notice-2-do-not-disturb-off');
    await sleep(Math.max(0, off + 9_000 - Date.now()));
    check('notice-still-there', (await drawn()).length === 1 && kept().length === 1, 'nine seconds later it still is', kept());
    const left = await until('the notice to go', async () => (kept().length === 0 && (await drawn()).length === 0 ? Date.now() - off : null), 15_000).catch(() => null);
    check('notice-its-time', left !== null && left > TIME - 1_000 && left < TIME + 6_000, 'CONTROL: it goes when its twelve seconds are over, counted from then', { left });

    // ---- Two agents wait.
    const COMMAND = join(tmpdir(), 'genie-stub-codex-command');
    rmSync(COMMAND, { force: true }); rmSync(`${COMMAND}-next`, { force: true });
    for (const [who, command] of [[wren, 'npm test'], [heron, 'npm run docs']]) {
        await beside(who);
        writeFileSync(COMMAND, JSON.stringify({ owner: process.pid, command }));
        await says(who, 'Check the project.');
        await until(`${who.name} to ask`, () => waits(who.id), 60_000);
    }
    const [shownFirst] = await until('one notice', async () => { const t = await toasts(); return t.length === 1 ? t : null; }, 20_000);
    const first = shownFirst.includes(wren.id) ? wren : heron, second = first === wren ? heron : wren;
    const on = async (who) => { await beside(who); return until(`${who.name}'s chat`, async () => { const c = await chat(); return c.on === who.id && c.marker !== null ? c : null; }, 20_000); };

    await on(first); await sleep(1_800);
    const own = await chat();
    check('letters-own-chat', own.offered && !own.shows, 'CONTROL: in the chat of the one that has the notice A and D are offered', own);
    await shot('letters-1-own-chat');

    await on(second); await sleep(1_800);
    const other = await chat(), asked = [await waits(first.id), await waits(second.id)];
    check('letters-behind', other.says.length === 1 && !other.offered && other.shows && other.marker.includes('+1 more'), 'in the other one’s they are not: it says where the request is', other);
    await shot('letters-2-behind');
    await keyA(); await sleep(1_500);
    const still = [await waits(first.id), await waits(second.id)];
    check('letters-answer-nothing', asked.every(Boolean) && JSON.stringify(asked) === JSON.stringify(still), 'A answers neither', { asked, still });

    // The same, as it looks: light and dark, wide and narrow. Its words and its button whole each time.
    const isDark = () => page.evaluate(() => document.documentElement.classList.contains('dark')), wasDark = await isDark();
    const theme = async (dark) => { await page.evaluate((value) => window.genieTest.features.act({ kind: 'settings.set', key: 'theme', value }).then(() => true), dark ? 'dark' : 'light'); await until('the theme', async () => ((await isDark()) === dark ? true : null), 10_000); };
    const marker = () => page.evaluate(() => {
        const whole = (el) => { const r = el?.getBoundingClientRect(); return Boolean(r) && r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight && el.scrollWidth <= el.clientWidth + 1; };
        const el = document.querySelector('[data-chat="pinned"] [data-approval-marker]');
        return { words: el?.textContent.trim() ?? null, whole: whole(el), button: whole(el?.querySelector('[data-action="approval-show"]')) };
    });
    for (const width of [1440, 1024]) for (const dark of [false, true]) {
        await size(width, width === 1440 ? 900 : 768); await theme(dark);
        if (await page.evaluate(() => document.querySelector('[data-chat-strip]')?.getBoundingClientRect().width > 0)) { await press('[data-chat-strip]'); await sleep(600); }
        const seen = await marker(), name = `letters-2-behind-${width}-${dark ? 'dark' : 'light'}`;
        check(name, seen.whole && seen.button, 'where the request is, and its button, are whole', seen);
        await shot(name);
    }
    await theme(wasDark); await size(1440); await size(1280, 820);
    await until('the chat as it was', async () => ((await marker()).whole ? true : null), 10_000);

    await press(other.shows ? '[data-action="approval-show"]' : '[data-toast-more]');
    await sleep(1_800);
    const open = await chat(), both = await toasts();
    check('letters-shown', open.offered && !open.shows && both.length === 2, 'a press shows it, and A and D are offered', { open, both });
    await shot('letters-3-shown');
    await press('[data-toast-fewer]'); await sleep(800);
    const folded = await chat();
    // The one that is open stays open when the list is folded, and the letters with it (Tynn #1744).
    check('letters-list-folded', folded.says.length === 1 && folded.offered && !folded.shows, 'the list folded away leaves it open, and the letters with it', folded);
    await press('[data-toast-more]'); await sleep(300);
    await press(`[data-toast-line*="${first.id}"]`); await sleep(1_800);
    const other_ = await chat();
    check('letters-other-opened', !other_.offered, 'with the other one opened they are not offered any more', other_);
    await shot('letters-3b-the-other-opened');
    await press(other_.shows ? '[data-action="approval-show"]' : `[data-toast-line*="${second.id}"]`); await sleep(1_800);
    await keyA();
    const answered = await until('the answer', async () => (await waits(second.id)) !== asked[1], 20_000).catch(() => false);
    check('letters-answer', answered && (await waits(first.id)) === asked[0], 'and A answers that one, and it alone', { answered });
    await sleep(800); await shot('letters-4-answered');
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
    console.log(`NOTICES_LETTERS_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
