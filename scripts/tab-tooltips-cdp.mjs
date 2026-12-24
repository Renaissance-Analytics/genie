#!/usr/bin/env node
/**
 * A TOOLTIP NEVER STAYS UP AFTER A QUICK PRESS (Tynn #1309, react-fancy 6.33.3), in the real app with a real mouse. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/tab-tooltips-cdp.mjs [out-dir]
 *
 *   1  two of a workspace's tabs are pressed at once on arrival, one after the other, and then the page: no tooltip stands after 3 s
 *   2  the mouse rests on one tab: its tooltip, and only that one
 * Exit 0 all proven, 1 not.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/tab-tooltips-1309'), PORT = 9543, INSPECT = 9544, started = Date.now(), sessions = [], checks = [];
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
    root = mkdtempSync(join(tmpdir(), 'genie-tab-tooltips-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1' };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    const target = await until('the main window', async () => mainWindow(await targets(PORT)), 240_000);
    page = await Cdp.connect(target.webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0])).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    hostRecord = json(join(runtime, 'host.json'));
    await page.send('Page.enable');
    const size = async (width) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(1_200); };
    await size(1440);
    await closeWhatsNew((expression) => page.evaluate(expression));

    const shot = async (name) => { const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`); };
    const mouse = (type, at) => page.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    /** The tooltips a person sees, in words. */
    const tips = () => page.evaluate(() => [...document.querySelectorAll('[data-react-fancy-tooltip]')].filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true })).map((el) => el.innerText.trim()));
    /** The middle of what the selector finds, where a press reaches it. */
    const middle = (selector) => until(selector, () => page.evaluate((sel) => {
        const el = document.querySelector(sel);
        if (!el || document.visibilityState !== 'visible') return null;
        const b = el.getBoundingClientRect(), at = { x: b.left + b.width / 2, y: b.top + b.height / 2 }, hit = document.elementFromPoint(at.x, at.y);
        return hit && el.contains(hit) ? at : null;
    }, selector));
    /** A place of the page that is no control, below the bar. */
    const empty = () => page.evaluate(() => {
        for (let y = window.innerHeight - 60; y > 200; y -= 20) for (let x = 320; x < 860; x += 20) {
            const el = document.elementFromPoint(x, y);
            if (el && !el.closest('button, a, input, textarea, select, [role="button"], [tabindex], [contenteditable="true"], [data-chat], [data-rail]')) return { x, y };
        }
        return null;
    });
    /** Every arrival and every focus on a tab, by the page's own clock: how quick the press really was. */
    await page.evaluate(() => {
        window.tabTimes = [];
        for (const type of ['mouseover', 'mousedown', 'focusin']) document.addEventListener(type, (e) => {
            const tab = e.target.closest?.('[data-workspace-tab]')?.getAttribute('data-workspace-tab') ?? null;
            const last = window.tabTimes.at(-1);
            if (last?.type !== type || last.tab !== tab) window.tabTimes.push({ type, tab, at: Math.round(performance.now()) });
        }, true);
        return true;
    });

    const TABS = '[data-workspace-tabs] [data-workspace-tab="ID"]', FILES = TABS.replace('ID', 'files'), OTHER = TABS.replace('ID', 'settings');
    const workspaceRow = await middle('[data-rail="expanded"] [data-workspace]');
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(type, workspaceRow);
    const files = await middle(FILES), other = await middle(OTHER);
    await mouse('mouseMoved', { x: 700, y: 600 });
    await sleep(1_500);
    check('0-CONTROL-nothing-stands-before', (await tips()).length === 0, 'no tooltip before the first press', await tips());

    for (let turn = 1; turn <= 5; turn += 1) {
        for (const at of [files, other]) for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(type, at);
        const place = await until('an empty place of the page', empty, 5_000);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(type, place);
        await sleep(3_000);
        const left = await tips();
        check(`1-quick-presses-${turn}`, left.length === 0, 'two tabs pressed on arrival, then the page: no tooltip stands 3 s later', left);
        if (turn === 5) await shot('1-after-quick-presses');
    }
    const times = await page.evaluate('window.tabTimes'), quick = times.map((t, i) => (t.type === 'mousedown' && t.tab ? t.at - (times.slice(0, i).findLast((b) => b.type === 'mouseover' && b.tab === t.tab)?.at ?? -Infinity) : null)).filter((n) => n !== null);
    check('1-CONTROL-the-presses-were-quick', quick.length === 10 && quick.every((ms) => ms < 200) && times.some((t) => t.type === 'focusin' && t.tab), 'each tab was pressed within 200 ms of the mouse arriving on it, and took the focus', quick);

    await mouse('mouseMoved', files);
    const one = await until('the tooltip of the tab the mouse rests on', async () => { const now = await tips(); return now.length > 0 ? now : null; }, 8_000).catch(() => []);
    await sleep(600);
    check('2-resting-shows-its-tooltip', one.length === 1 && (await tips()).length === 1 && /files/i.test(one[0]), 'one tooltip, of the tab the mouse rests on', await tips());
    await shot('2-resting-on-a-tab');
    await mouse('mouseMoved', { x: 700, y: 600 });
    await sleep(1_500);
    check('2-going-away-takes-it-away', (await tips()).length === 0, 'the mouse goes away and so does the tooltip', await tips());
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (e) { failure = e.stack ?? String(e); console.error(failure); }
finally {
    try { await main?.evaluate("process.getBuiltinModule('node:module').createRequire(process.execPath)('electron').app.exit(0);true"); } catch {}
    for (const s of sessions) try { s.socket.close(); } catch {}
    await sleep(1000); if (app?.exitCode === null) { try { app.kill('SIGTERM'); } catch {} }
    const record = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null;
    if (hostRecord && record?.pid === hostRecord.pid && record.startedAt === hostRecord.startedAt && Number.isFinite(record.startedAt) && record.startedAt >= started) { try { process.kill(record.pid, 'SIGTERM'); } catch {} }
    const head = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: 'pipe' }).trim(); } catch { return null; } })();
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, head, platform: process.platform, failure, checks }, null, 2));
    console.log(`TAB_TOOLTIPS_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
