#!/usr/bin/env node
/**
 * GENIE'S OWN ERRORS IN ITS WINDOW (Tynn #1361), in the real app. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/own-errors-cdp.mjs [out-dir]
 *
 *   update   the record the updater leaves when an update was not installed is there before Genie starts: the main window says it
 *            at once, needs the person, and opens the updater's log. The window closed and opened again: still there. Dismiss, and
 *            closed and opened once more: gone, and so is the record
 *   error    an error is thrown in the window's own process: said as information with Open the log, Report and Dismiss, once
 *            however often it comes, with how often
 *   copy     the copy of the background host cannot be made (a file stands where its folder goes): said with Try again, which tries it
 *            and says that it still could not. Only an installed Genie makes that copy, so this one runs under a name of its own
 * Only the last step of "Open the log" is held: which file it opens is read, and no editor is started. Exit 0 all proven, 1 not.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { closeSync, existsSync, linkSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/own-errors-1361'), PORT = 9569, INSPECT = 9570, started = Date.now(), sessions = [], checks = [];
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

let app, page, main, root, installed = null, hostRecord, failure = null, code = 1, runs = 0;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-own-errors-')); const workspace = join(root, 'workspace'), home = join(root, '.genie'), runtime = join(home, 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: home, GENIE_PAGE_PROBE: '1', GENIE_PLAYWRIGHT_AUTO_INSTALL: '0' };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });

    // What the updater leaves when an update was not installed (main/updater-process.ts), and its log.
    const RECORD = join(runtime, 'update-failed.json'), LOG = join(home, 'logs', 'genie-updater.log'), running = json('package.json').version;
    mkdirSync(join(home, 'logs'), { recursive: true });
    // Its own sentence (updater-helper.ts), with a program whose path has a name longer than a line of the notice.
    const LONG = 'averylongfoldername'.repeat(4), WHY = `Genie was still running from its install after 30 s — pid 4242 (/opt/genie/${LONG}/genie). Nothing was replaced; open Genie and install the update again.`;
    // The version after the one that runs: of one that is in by now Genie says nothing.
    const NEXT = running.replace(/\d+$/, (n) => String(Number(n) + 1)), NEXT_LONG = '2026.12.27-901';
    writeFileSync(LOG, `updater: the update was not installed: ${WHY}\n`);
    writeFileSync(RECORD, JSON.stringify({ at: Date.now() - 60_000, reason: WHY, log: LOG, to: NEXT, from: running }));

    let electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    /** Genie opened as the person opens it: its window, on the host that runs or on a new one. */
    const open = async () => {
        const fd = openSync(join(OUT, `electron-${++runs}.log`), 'w');
        app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
        page = await Cdp.connect((await until('the main window', async () => mainWindow(await targets(PORT)), 240_000)).webSocketDebuggerUrl);
        main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0])).webSocketDebuggerUrl);
        await page.send('Page.enable');
        await waitForPageProbe(page);
        await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
        hostRecord ??= json(join(runtime, 'host.json'));
        // Which file would be opened, and no editor on the test machine.
        await main.evaluate(() => { globalThis.opened = []; process.getBuiltinModule('node:module').createRequire(process.execPath)('electron').shell.openPath = async (path) => { globalThis.opened.push(path); return ''; }; return true; });
        await page.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
        await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
        await closeWhatsNew((expression) => page.evaluate(expression));
    };
    /** The main window closed as its close button does it: the window's process ends, genie-host goes on. */
    const close = async () => {
        await main.evaluate(() => { const { BrowserWindow } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); setTimeout(() => { for (const w of BrowserWindow.getAllWindows()) w.close(); }, 50); return true; });
        // Let go first: a process that is being debugged waits for its debugger before it ends.
        for (const s of sessions.splice(0)) try { s.socket.close(); } catch {}
        await until('the window process to end', async () => app.exitCode !== null || app.signalCode !== null, 60_000);
        for (const port of [PORT, INSPECT]) await until(`port ${port} to be free`, () => targets(port).then(() => false, () => true), 30_000);
    };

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

    const go = async (hash, surface) => { await page.evaluate((h) => { window.location.hash = h; return true; }, hash); await until(surface, () => page.evaluate((s) => document.querySelector(`[data-surface="${s}"]`) !== null, surface)); await sleep(600); };
    /** Genie's own errors on the page (never the host's), as they are read, with their buttons; and the count beside Dashboard. */
    const drawn = () => page.evaluate(() => [...document.querySelectorAll('[data-notice-toast]')].filter((el) => /was not installed|recovered from an internal error/.test(el.textContent)).map((el) => ({ id: el.getAttribute('data-notice-toast'), kind: el.getAttribute('data-notice-class'), text: el.textContent, buttons: [...el.querySelectorAll('[data-approval-option]')].map((b) => b.textContent.trim()) })));
    /** How the opened notice's detail is set: its font, the words cut although they fit a line, those longer than one, and what is past its edge. */
    const detail = () => page.evaluate(() => {
        const el = document.querySelector('[data-notice-toast] [data-deck-detail]');
        if (!el) return null;
        const cut = [], longer = [], text = el.firstChild, room = el.clientWidth;
        for (const word of text.data.matchAll(/[A-Za-z0-9’]+/g)) {
            const range = document.createRange();
            range.setStart(text, word.index); range.setEnd(text, word.index + word[0].length);
            const parts = [...range.getClientRects()].filter((r) => r.width > 0);
            if (parts.reduce((sum, r) => sum + r.width, 0) > room) longer.push(word[0]);
            else if (new Set(parts.map((r) => Math.round(r.top))).size > 1) cut.push(word[0]);
        }
        return { cut, longer, past: el.scrollWidth - el.clientWidth, sameFont: getComputedStyle(el).fontFamily === getComputedStyle(document.body).fontFamily };
    });
    const readable = (read) => read !== null && read.cut.length === 0 && read.past <= 0 && read.sameFont;
    /** Whether the folded title is read whole: nothing of it past its own edges, or the notice's; and on how many lines. */
    const title = () => page.evaluate(() => {
        const label = document.querySelector('[data-notice-toast] [data-deck-preview]');
        if (!label) return null;
        const range = document.createRange();
        range.selectNodeContents(label);
        const lines = [...range.getClientRects()].filter((r) => r.width > 0), within = [label, label.closest('[data-notice-toast]')].map((el) => el.getBoundingClientRect());
        const out = lines.filter((r) => within.some((w) => r.left < w.left - 1 || r.right > w.right + 1 || r.top < w.top - 1 || r.bottom > w.bottom + 1)).length;
        return { text: label.textContent, lines: new Set(lines.map((r) => Math.round(r.top))).size, out, over: label.scrollHeight > label.clientHeight + 1 || label.scrollWidth > label.clientWidth + 1 };
    });
    const whole = (read, to) => read !== null && read.text === `Genie’s update to ${to} was not installed.` && read.lines >= 1 && read.lines <= 2 && read.out === 0 && !read.over;
    const badge = () => page.evaluate(() => Number(document.querySelector('[data-deck-badge]')?.getAttribute('data-deck-badge') ?? 0));
    const opened = () => main.evaluate('globalThis.opened');
    const pressOn = (id, option) => press(`[data-notice-toast="${id}"] [data-approval-option="${option}"]`);
    const showAll = (id) => press(`[data-notice-toast="${id}"] [data-action="deck-expand"]`).catch((e) => console.log(`NOTE ${e.message}`));
    const one = (label, ms = 20_000) => until(label, async () => { const now = await drawn(); return now.length > 0 ? now : null; }, ms).catch(() => []);
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const isUpdate = (list, to = NEXT) => list.length === 1 && list[0].kind === 'action' && list[0].text.includes(`update to ${to} was not installed`) && same(list[0].buttons, ['Open the log', 'Dismiss']);

    // ---- An update that was not installed.
    await open(); await go('#genie://settings', 'settings');
    const first = await one('the failed update');
    check('update-said', isUpdate(first), 'the main window says it as it opens, with Open the log and Dismiss', first);
    check('update-counts', (await badge()) >= 1, 'it counts beside Dashboard', { badge: await badge() });
    const said = await title();
    check('update-title', whole(said, NEXT), 'its title is read whole while it is folded', said);
    await shot('update-1-said');
    if (first.length > 0) { await pressOn(first[0].id, 'open-update-log').catch((e) => console.log(`NOTE ${e.message}`)); await sleep(800); }
    const log = await opened(), after = await drawn();
    check('update-log', same(log, [LOG]) && isUpdate(after), 'Open the log opens the updater’s own log, and the notice stays', { log, after: after.length });
    if (first.length > 0) { await showAll(first[0].id); await shot('update-2-why'); }
    const why = await drawn(), whyRead = await detail();
    check('update-why', why[0]?.text.includes(WHY) === true && why[0].text.split('was not installed').length === 2, 'Show all says why, and that it was not installed only once', why);
    check('update-why-words', readable(whyRead) && same(whyRead.longer, [LONG]), 'in the normal font, no word cut but the one longer than a line, nothing past the edge', whyRead);

    await close(); await open(); await go('#genie://settings', 'settings');
    const second = await one('the failed update again');
    check('update-still-there', isUpdate(second) && json(RECORD) !== null, 'the window closed and opened again: still there, once', second);
    const hostNow = json(join(runtime, 'host.json'));
    check('same-host', Boolean(hostNow) && hostNow.pid === hostRecord?.pid, 'CONTROL: genie-host ran on', { was: hostRecord?.pid, now: hostNow?.pid });
    await shot('update-3-opened-again');
    const counted = await badge();
    if (second.length > 0) { await pressOn(second[0].id, 'dismiss'); await until('it to go', async () => (await drawn()).length === 0).catch(() => null); }
    check('update-dismissed', second.length === 1 && (await drawn()).length === 0 && json(RECORD) === null, 'Dismiss puts it away, and its record is gone', { drawn: await drawn(), record: json(RECORD) });
    check('update-counted-off', (await badge()) === counted - 1, 'and it counts no more', { was: counted, now: await badge() });

    await close(); await open(); await go('#genie://settings', 'settings'); await sleep(4_000);
    check('update-stays-gone', (await drawn()).length === 0, 'closed and opened once more: it stays gone', await drawn());
    await shot('update-4-stays-gone');

    // The same with a version as the launcher counts them, the longest there is.
    await close();
    writeFileSync(RECORD, JSON.stringify({ at: Date.now(), reason: WHY, log: LOG, to: NEXT_LONG, from: running }));
    await open(); await go('#genie://settings', 'settings');
    const long = await one('the update with a long version'), longSaid = await title();
    check('update-title-long', isUpdate(long, NEXT_LONG) && whole(longSaid, NEXT_LONG), 'a long version: its title is read whole too', longSaid);
    await shot('update-5-long-version');
    if (long.length > 0) { await pressOn(long[0].id, 'dismiss'); await until('it to go', async () => (await drawn()).length === 0).catch(() => null); }

    // ---- An error in the window's own process.
    const fail = () => main.evaluate("setTimeout(() => { throw new Error('a list could not be read'); }, 0); true");
    await fail();
    const info = await one('the error', 5_000);
    check('error-said', info.length === 1 && info[0].kind === 'info' && same(info[0].buttons, ['Open the log', 'Report', 'Dismiss']), 'said at once as information, with Open the log, Report and Dismiss', info);
    await shot('error-1-said');
    await fail(); await fail(); await sleep(1_000);
    if (info.length > 0) await showAll(info[0].id);
    const again = await drawn(), againRead = await detail();
    check('error-once', again.length === 1 && again[0].text.includes('This happened 3 times'), 'three times is one notice, with how often', again);
    check('error-words', readable(againRead) && same(againRead.longer, []), 'in the normal font, and no word is cut', againRead);
    await shot('error-2-three-times');
    if (again.length > 0) { await pressOn(again[0].id, 'dismiss').catch((e) => console.log(`NOTE ${e.message}`)); await sleep(1_000); }
    check('error-dismissed', again.length === 1 && (await drawn()).length === 0, 'Dismiss puts it away', await drawn());

    // ---- The background host's copy (Tynn #693): an installed Genie is one whose program is not named electron.
    await close();
    installed = resolve('node_modules/electron/dist', WIN ? 'genie-own-errors.exe' : 'genie-own-errors');
    rmSync(installed, { force: true }); linkSync(electron, installed); electron = installed;
    rmSync(join(home, 'host'), { recursive: true, force: true }); writeFileSync(join(home, 'host'), 'in the way');
    await open(); await go('#genie://settings', 'settings');
    const copyCard = () => page.evaluate(() => { const el = [...document.querySelectorAll('[data-notice-toast]')].find((e) => e.textContent.includes('could not copy its background host')); return el ? { id: el.getAttribute('data-notice-toast'), kind: el.getAttribute('data-notice-class'), text: el.textContent, buttons: [...el.querySelectorAll('[data-approval-option]')].map((b) => b.textContent.trim()) } : null; });
    const copy = await until('the copy that was not made', copyCard, 20_000).catch(() => null);
    check('copy-said', copy !== null && copy.kind === 'action' && copy.text.includes('its next update will stop running agents, terminals and sites') && same(copy.buttons, ['Try again', 'Open the log', 'Dismiss']), 'it says so and what it means, with Try again, Open the log and Dismiss', copy);
    await shot('copy-1-said');
    /** Try again, pressed with a real click in the card as it is: whether the card showed that it works, what it says of it then, and which way its details go. */
    const tryAgain = async () => {
        await page.evaluate((id) => { const card = document.querySelector(`[data-notice-toast="${id}"]`); window.__changed = 0; new MutationObserver((l) => { window.__changed += l.length; }).observe(card, { subtree: true, childList: true, attributes: true, characterData: true }); return true; }, copy.id);
        await pressOn(copy.id, 'retry').catch((e) => console.log(`NOTE ${e.message}`));
        await until('its answer', () => page.evaluate(() => window.__changed > 0 && /Genie still could not make the copy[.]/.test(document.body.textContent)), 20_000).catch(() => null);
        await sleep(1_000);
        return page.evaluate((id) => {
            const card = document.querySelector(`[data-notice-toast="${id}"]`), said = [...(card?.querySelectorAll('*') ?? [])].filter((el) => el.textContent.includes('Genie still could not make the copy')).at(-1), r = said?.getBoundingClientRect(), column = card?.closest('[data-toast-column]')?.getBoundingClientRect();
            // The card may be higher than its room: what counts is that the whole sentence is in the card's column and nothing lies over it.
            const free = [0.1, 0.5, 0.9].every((part) => { const hit = r && document.elementFromPoint(r.left + Math.min(r.width, 200) * part, r.top + r.height / 2); return Boolean(hit) && (hit === said || said.contains(hit)); });
            return { changed: window.__changed > 0, says: said?.textContent.trim() ?? null, inSight: Boolean(r && column) && r.height > 0 && free && r.top >= column.top && r.bottom <= column.bottom && column.top >= 0 && column.bottom <= innerHeight, at: r && column ? [r.top, r.bottom, column.top, column.bottom].map(Math.round) : null, details: card?.querySelector('[data-action="deck-expand"]')?.textContent.trim() ?? null };
        }, copy.id);
    };
    const STILL = 'Genie still could not make the copy. The error is in this item.';
    const triedClosed = copy === null ? null : await tryAgain(), afterClosed = await copyCard();
    check('copy-tried-closed', triedClosed?.changed && triedClosed.says === STILL && triedClosed.inSight && triedClosed.details === 'Show all' && same(afterClosed?.buttons, copy?.buttons), 'Try again in the closed card tries it, says that it still could not, and can be pressed again', { ...triedClosed, card: afterClosed });
    await shot('copy-2-tried-closed');
    if (copy !== null) { await showAll(copy.id); await shot('copy-3-why'); }
    const copyWhy = await copyCard();
    check('copy-why', /EEXIST|ENOTDIR/.test(copyWhy?.text ?? '') && copyWhy.text.includes('Try again makes the copy now.'), 'Show all says why, and what Try again does', copyWhy);
    const triedOpen = copy === null ? null : await tryAgain(), afterOpen = await copyCard();
    check('copy-tried-open', triedOpen?.changed && triedOpen.says === STILL && triedOpen.inSight && triedOpen.details === 'Show less' && /EEXIST|ENOTDIR/.test(afterOpen?.text ?? '') && same(afterOpen?.buttons, copy?.buttons), 'and in the open card: the same words, and the error is in it', { ...triedOpen, card: afterOpen });
    await shot('copy-4-tried-open');
    if (copy !== null) { await pressOn(copy.id, 'dismiss').catch((e) => console.log(`NOTE ${e.message}`)); await until('it to go', async () => (await copyCard()) === null, 10_000).catch(() => null); }
    check('copy-dismissed', copy !== null && (await copyCard()) === null, 'Dismiss puts it away', await copyCard());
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
    if (installed !== null) try { rmSync(installed, { force: true }); } catch { /* it still runs: the machine goes with it */ }
    const record = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null;
    if (hostRecord && record?.pid === hostRecord.pid && record.startedAt === hostRecord.startedAt && Number.isFinite(record.startedAt) && record.startedAt >= started) { try { process.kill(record.pid, 'SIGTERM'); } catch {} }
    const head = (() => { try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: 'pipe' }).trim(); } catch { return null; } })();
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, head, platform: process.platform, failure, checks }, null, 2));
    console.log(`OWN_ERRORS_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
