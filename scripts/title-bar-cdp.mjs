#!/usr/bin/env node
/**
 * THE TITLE BAR, AND SETTINGS' FOLDED MENU, AT ANY WIDTH (Tynn #1317), in the real app with a real mouse. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/title-bar-cdp.mjs bar|settings [out-dir]
 *
 *   bar       at 1440, 1280, 1024, 720 and 480 px, in a workspace, with an account's limits: the version goes first, then the
 *             address; every icon, the names and the account pill are whole, inside the window and not under its own buttons. On
 *             Windows the window is then really made 720 px wide, and 480: Windows itself says that the bar's empty part moves the
 *             window and that no button does, and a real mouse drags it, at 720 by each of the two rows, at 480 by the second, where
 *             the first has no empty part left; a double-click there maximizes it
 *   settings  a workspace's Settings has no sideways scrolling beside the chat; and Genie's own,
 *             at 1024, 1280 and 1920 px, and in a low window: the menu has no sideways scrolling, and its icons are in the middle
 * Exit 0 all proven, 1 not.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { READ_TITLE_BAR, TITLE_BAR_AT_REST, buttonsAsTheyAre, buttonsFollow, titleBarWhole } from './title-bar-read.mjs';

const WIN = process.platform === 'win32', MODE = process.argv[2], OUT = resolve(process.argv[3] ?? 'ci-out/title-bar-1317'), PORT = 9551, INSPECT = 9552, started = Date.now(), sessions = [], checks = [];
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
    demand(['bar', 'settings'].includes(MODE), 'say which: bar or settings');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-title-bar-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/stub-codex.mjs'), stub); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(root, 'provider-ticks.mjs')); chmodSync(stub, 0o755);
    // The stand-in's account has used a part of its limits, so the title bar has its pill.
    const NONE = 'rateLimits: { primary: null, secondary: null }', text = readFileSync(stub, 'utf8'), nowS = Math.floor(Date.now() / 1000);
    demand(text.split(NONE).length === 2, 'the stand-in says its limits once');
    writeFileSync(stub, text.replace(NONE, `rateLimits: ${JSON.stringify({ primary: { usedPercent: 38, windowDurationMins: 300, resetsAt: nowS + 9_000 }, secondary: { usedPercent: 61, windowDurationMins: 10_080, resetsAt: nowS + 345_600 }, planType: 'plus' })}`));
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const wren = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren, 'the seeded codex agent');
    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    // Not `windowsHide`: Windows would keep its first window hidden.
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    const target = await until('the main window', async () => mainWindow(await targets(PORT)), 240_000);
    page = await Cdp.connect(target.webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0])).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    hostRecord = json(join(runtime, 'host.json'));
    await page.send('Page.enable');
    const size = async (width, height = 768) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(1_200); };
    const taken = await buttonsFollow(page);
    // Windows draws three. On Linux the desktop's own setting says which are there: 39 px on the test machine, one button's width.
    demand(taken >= (WIN ? 60 : 30) && taken <= 200, `the window's own buttons are as wide as ${WIN ? 'three buttons are' : 'one to three buttons are'}: ${taken}`);
    await size(1440);

    await closeWhatsNew((expression) => page.evaluate(expression));

    const shot = async (name) => { await sleep(400); const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`); };
    /** A real press in the middle of what the selector finds, once it can be pressed there. */
    const press = async (selector) => {
        const at = await until(selector, () => page.evaluate((sel) => {
            const el = document.querySelector(sel);
            if (!el || el.disabled || document.visibilityState !== 'visible') return null;
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector));
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    };
    const at = async (hash, selector) => { await page.evaluate((h) => { window.location.hash = h; return true; }, hash); await until(selector, () => page.evaluate((sel) => Boolean(document.querySelector(sel)), selector), 20_000); await sleep(400); };

    if (MODE === 'settings') {
        const menu = () => page.evaluate(() => {
            const column = document.querySelector('[data-settings-sidebar]'), sidebar = column.querySelector('[data-react-fancy-sidebar]'), nav = sidebar.querySelector('nav'), c = column.getBoundingClientRect();
            const width = (el) => Math.round(el.getBoundingClientRect().width * 10) / 10, middle = c.left + c.width / 2;
            const items = [...column.querySelectorAll('[data-settings-nav]')], icons = items.map((el) => el.querySelector('svg').getBoundingClientRect());
            return { menu: document.querySelector('[data-surface="settings"]').getAttribute('data-settings-menu'), column: width(column), room: column.clientWidth, sidebar: width(sidebar), nav: width(nav), item: width(items[0]),
                scrollArea: column.scrollWidth, sideways: column.scrollWidth - column.clientWidth, down: column.scrollHeight - column.clientHeight, offMiddle: Math.max(...icons.map((r) => Math.round(Math.abs(r.left + r.width / 2 - middle) * 10) / 10)), items: items.length };
        });
        for (const [width, height] of [[1024, 820], [1280, 820], [1920, 1000], [1024, 480]]) {
            await size(width, height); await at('#genie://settings', '[data-settings-sidebar] [data-settings-nav]');
            const m = await menu(), name = height === 480 ? `${width}-low` : String(width);
            check(`${name}-no-sideways-scrolling`, m.sideways <= 0 && m.items > 5, 'the menu is as wide as its column', m);
            if (m.menu === 'icons') check(`${name}-icons-in-the-middle`, m.offMiddle <= 1.5, 'each icon in the middle of the column', m);
            await shot(`settings-${name}`);
        }
        // A workspace's own Settings, beside the chat: nothing in it stands past its right edge.
        const past = () => page.evaluate(() => {
            const list = document.querySelector('[data-repos]'); let el = list;
            while (el && !['auto', 'scroll'].includes(getComputedStyle(el).overflowX)) el = el.parentElement;
            const edge = el.getBoundingClientRect().left + el.clientWidth;
            return { room: el.clientWidth, sideways: el.scrollWidth - el.clientWidth, past: [...el.querySelectorAll('*')].filter((x) => x.getBoundingClientRect().width > 0 && x.getBoundingClientRect().right > edge + 1).slice(0, 8).map((x) => `${x.tagName.toLowerCase()} ${[...x.attributes].filter((a) => a.name.startsWith('data-') || a.name === 'name').map((a) => a.name + '=' + a.value).join(' ')} +${Math.round(x.getBoundingClientRect().right - edge)}`) };
        });
        for (const [width, height] of [[1280, 820], [1024, 768], [960, 768]]) {
            await size(width, height); await at('#genie://workspace/tynn?view=settings', '[data-form="add-repo"]');
            const m = await past();
            check(`${width}-workspace-settings-no-sideways-scrolling`, m.sideways <= 0 && m.past.length === 0, 'its rows go on a second line where they do not fit', m);
            await page.evaluate(() => { document.querySelector('[data-form="add-repo"]').scrollIntoView({ block: 'center' }); return true; });
            await shot(`workspace-settings-${width}`);
        }
        check('CONTROL-the-menu-was-folded', checks.filter((c) => c.id.endsWith('icons-in-the-middle')).length >= 2, 'its icons alone at two widths or more', checks.map((c) => c.detail.menu));
    } else {
        // Its limits are read when its session starts: a message starts it.
        await at(`#genie://agent/${wren.id}?tab=stream`, '[data-chat="pinned"] [role="textbox"]');
        const BOX = `[data-chat="pinned"][data-chat-subject="${wren.id}"] [data-chat-composer]`;
        await press(`${BOX} [role="textbox"]`); await page.send('Input.insertText', { text: 'Bring the database up to date.' }); await press(`${BOX} [data-react-fancy-prompt-input-send]`);
        await until('the account pill', () => page.evaluate(() => Boolean(document.querySelector('[data-title-account-pills] button'))), 120_000);
        const seen = {};
        for (const width of [1440, 1280, 1024, 720, 480]) {
            await size(width, 820); const b = seen[width] = await page.evaluate(READ_TITLE_BAR);
            check(`${width}-nothing-cut-or-pushed-out`, titleBarWhole(b) && b.inset === taken, 'all inside the window, whole, none over another, the page under it', b);
            check(`${width}-icons-names-and-pill-stay`, b.icons === seen[1440].icons && b.icons >= 7 && Boolean(b.workspace) && b.workspace === seen[1440].workspace && Boolean(b.machine) && b.machine === seen[1440].machine && b.pills.length === seen[1440].pills.length && b.pills.length > 0, 'as many as in a wide window', { icons: b.icons, workspace: b.workspace, machine: b.machine, pills: b.pills });
            check(`${width}-the-version-goes-first`, !(b.version && !b.address), 'no version where the address is gone', { version: b.version, address: b.address, second: b.second });
            await shot(`bar-${width}`);
        }
        check('one-row-while-it-fits', seen[1440].second === null && seen[1440].height === 36 && seen[480].second !== null && seen[480].height > 36 && seen[480].height <= 72, 'one at 1440, two at 480', { wide: [seen[1440].second, seen[1440].height], narrow: [seen[480].second, seen[480].height] });

        // Between those sizes too: a wrong pixel in what the bar measures shows only in a few widths.
        const wrong = []; let sizes = 0;
        for (let width = 1440; width >= 480; width -= 8) {
            await page.send('Emulation.setDeviceMetricsOverride', { width, height: 820, deviceScaleFactor: 1, mobile: false }); await sleep(150); await page.evaluate(TITLE_BAR_AT_REST);
            const b = await page.evaluate(READ_TITLE_BAR); sizes++;
            if (b.width !== width || !titleBarWhole(b)) wrong.push(b);
        }
        check('every-width-between-them-too', sizes === 121 && wrong.length === 0, `whole, and on as many rows as it says, at ${sizes} widths`, wrong.slice(0, 4));

        if (WIN) {
            await page.send('Emulation.clearDeviceMetricsOverride'); await page.evaluate(buttonsAsTheyAre);
            const win = async (width) => JSON.parse(await main.evaluate((width) => { const { BrowserWindow, screen } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); const w = BrowserWindow.getAllWindows().find((x) => x.isVisible()); if (width) { if (w.isMaximized()) w.unmaximize(); w.setMinimumSize(300, 300); w.setBounds({ x: 60, y: 60, width, height: 600 }); w.focus(); } return JSON.stringify({ hwnd: w.getNativeWindowHandle().readBigUInt64LE(0).toString(), content: w.getContentBounds(), bounds: w.getBounds(), max: w.isMaximized(), scale: screen.getPrimaryDisplay().scaleFactor }); }, width));
            const px = (p, w) => `${Math.round((w.content.x + p.x) * w.scale)},${Math.round((w.content.y + p.y) * w.scale)}`;
            const os = (...args) => execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', resolve('scripts/title-bar-hand.ps1'), ...args], { encoding: 'utf8', timeout: 60_000, windowsHide: true }).trim();
            /** An empty part of each row, and the middle of every button of the bar. */
            const places = () => page.evaluate(() => {
                const bar = document.querySelector('[data-title-bar]'), box = bar.getBoundingClientRect(), inset = Number(bar.getAttribute('data-controls-inset'));
                const busy = [...bar.querySelectorAll('button')].filter((el) => getComputedStyle(el).visibility === 'visible').map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
                const empty = (y, right) => { for (let x = right - 6; x > 6; x -= 4) if (!busy.some((r) => x > r.left - 5 && x < r.right + 5 && y > r.top - 2 && y < r.bottom + 2)) return { x, y }; return null; };
                return { first: empty(18, window.innerWidth - inset), second: empty(box.bottom - 8, window.innerWidth), buttons: busy.map((r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 })) };
            });
            const dragged = async (id, from, at) => {
                os('drag', from.hwnd, px(at, from), '90'); await sleep(800);
                const to = await win(0);
                check(id, Math.abs(to.bounds.x - from.bounds.x - 90) <= 12 && Math.abs(to.bounds.y - from.bounds.y - 90) <= 12, 'by 90 px each way', { from: from.bounds, to: to.bounds });
                return to;
            };
            // At 720 both rows have an empty part; at 480 the first row is full, and the second is what a person takes hold of.
            for (const [width, rows] of [[720, ['first', 'second']], [480, ['second']]]) {
                await win(width); await sleep(1_500);
                let now = await win(0); const b = await page.evaluate(READ_TITLE_BAR), at = await places();
                await shot(`bar-${width}-real-window`);
                check(`${width}-real-window-nothing-cut-or-pushed-out`, titleBarWhole(b) && b.width <= width + 2 && b.second !== null, 'the window itself made narrow', b);
                demand(rows.every((row) => at[row]), `an empty place in ${rows.join(' and ')} at ${width}: ${JSON.stringify(at)}`);
                const hit = os('hit', now.hwnd, [...rows.map((row) => at[row]), ...at.buttons].map((p) => px(p, now)).join(' ')).split(String.fromCharCode(10)).map(Number);
                check(`${width}-its-empty-part-moves-the-window-and-no-button-does`, at.buttons.length > 0 && hit.length === at.buttons.length + rows.length && hit.slice(0, rows.length).every((h) => h === 2) && hit.slice(rows.length).every((h) => h === 1), `Windows’ own answer in ${rows.join(' and ')}: 2 = the title bar, 1 = the page`, hit);
                for (const row of rows) now = await dragged(`${width}-a-drag-by-the-${row}-row-moves-the-window`, now, at[row]);
                if (width !== 480) continue;
                os('double', now.hwnd, px(at.second, now)); await sleep(1_200);
                const big = await win(0);
                check('a-double-click-on-the-second-row-maximizes', !now.max && big.max, 'and not before', { before: now.max, after: big.max });
            }
        }
    }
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
    console.log(`TITLE_BAR_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
