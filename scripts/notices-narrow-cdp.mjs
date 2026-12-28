#!/usr/bin/env node
/**
 * NOTICES IN A NARROW WINDOW (Tynn #1435, genie#2263), in the real app with a real mouse. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/notices-narrow-cdp.mjs [out-dir]
 *
 * Two notices that need the person and one that only tells, then a long command an agent asks for, with the chat open:
 *   1024x768, 1050x720  one card, the others a line each, in half the page at most and never over the page's header; every
 *                       button of the page can be pressed; a line opens on a click
 *   the long command    all of it shown: it scrolls in its card, and Allow and Deny are in view
 *   the councils page and Settings under the same cards
 *   1440x900            whole cards as before (the control); 1440x560, a low window, one card again
 *   nothing that waits goes by itself, and the number beside Dashboard counts all of it; Allow answers it, and the next opens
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

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/notices-narrow-1435'), PORT = 9589, INSPECT = 9590, started = Date.now(), sessions = [], checks = [];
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
    root = mkdtempSync(join(tmpdir(), 'genie-notices-narrow-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/stub-codex.mjs'), stub); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(root, 'provider-ticks.mjs')); chmodSync(stub, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const wren = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren, 'the seeded codex agent');
    // TWO THAT NEED THE PERSON, as an earlier run of Genie left them: an update that was not installed, and a leaked secret.
    const home = join(root, '.genie'), LOG = join(home, 'logs', 'genie-updater.log'); mkdirSync(join(home, 'logs'), { recursive: true });
    writeFileSync(LOG, 'updater: the update was not installed');
    writeFileSync(join(runtime, 'update-failed.json'), JSON.stringify({ at: started - 60_000, reason: 'Genie was still running from its install after 30 s. Nothing was replaced; open Genie and install the update again.', log: LOG, to: '2.0.0-beta.99', from: json('package.json').version }));
    writeFileSync(join(home, 'security-notices.json'), JSON.stringify({ alerts: [{ key: 'acme/storefront:secret-scanning:3', ref: 'acme/storefront#3', title: 'Example API token in a fixture', repo: 'acme/storefront', severity: 'high', url: 'https://github.com/acme/storefront/security/secret-scanning/3', at: started - 4 * 60_000, handled: null, github: { state: 'open', reason: null } }], dismissed: [] }));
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
    const size = async (width, height) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(700); };
    await size(1024, 768);

    await closeWhatsNew((expression) => page.evaluate(expression));


    await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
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
    const go = async (route, surface) => { await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#${route}`); await until(route, () => page.evaluate((s) => Boolean(document.querySelector(`[data-surface="${s}"]`)), surface), 20_000); await sleep(600); };
    /** What lies over the page: the column, its cards and lines, and what of the page's header it covers. */
    const over = () => page.evaluate(() => {
        const box = (el) => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), top: Math.round(b.top), right: Math.round(b.right), bottom: Math.round(b.bottom) }; };
        const region = document.querySelector('[data-toast-region]'), column = document.querySelector('[data-toast-column]'), r = region.getBoundingClientRect(), c = column.getBoundingClientRect();
        const inView = (el) => { const b = el.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y); return b.width > 0 && y > 0 && y < innerHeight && Boolean(hit) && (hit === el || el.contains(hit)); };
        const cards = [...column.querySelectorAll('[data-approval-toast], [data-notice-toast], [data-alert-toast]')].filter((el) => el.getBoundingClientRect().height > 0);
        const header = document.querySelector('main [data-view-header]')?.getBoundingClientRect() ?? null;
        return {
            page: `${Math.round(r.width)}x${Math.round(r.height)}`, share: Math.round((c.height / r.height) * 100) / 100, column: box(column),
            cards: cards.map((el) => ({ id: el.getAttribute('data-approval-toast') ?? el.getAttribute('data-notice-toast') ?? el.getAttribute('data-alert-toast'), box: box(el), whole: el.scrollHeight <= el.clientHeight + 1, answers: [...el.querySelectorAll('[data-approval-option]')].map((b) => ({ name: b.innerText.trim(), inView: inView(b) })) })),
            lines: [...column.querySelectorAll('[data-toast-line]')].map((el) => ({ id: el.getAttribute('data-toast-line'), says: el.innerText.trim(), high: Math.round(el.getBoundingClientRect().height), inView: inView(el) })),
            belowHeader: header === null || c.top >= header.bottom, badge: Number(document.querySelector('[data-nav="genie://dashboard"] [data-deck-badge]')?.getAttribute('data-deck-badge') ?? 0),
        };
    });
    /** The page's own buttons that no scrolling brings out from under the cards. */
    const covered = () => page.evaluate(() => {
        const lost = [], main = document.querySelector('main'), all = [...main.querySelectorAll('button, a[href], input')].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0 && !el.closest('[aria-hidden="true"]'); });
        for (const el of all) {
            el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            const b = el.getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
            if (hit?.closest('[data-toast-column]')) lost.push(el.getAttribute('data-action') ?? el.innerText.trim().slice(0, 40));
        }
        for (let el = main; el; el = el.parentElement) el.scrollTop = 0;
        for (const el of main.querySelectorAll('*')) if (el.scrollTop > 0) el.scrollTop = 0;
        return { of: all.length, lost };
    });
    const one = (o) => o.cards.length === 1 && o.share <= 0.51 && o.belowHeader && o.lines.every((l) => l.high <= 32) && o.cards[0].answers.length > 0 && o.cards[0].answers.every((a) => a.inView);
    const fail = (what) => main.evaluate(what === 1 ? "setTimeout(() => { throw new Error('a list could not be read'); }, 0); true" : "setTimeout(() => { throw new Error('a picture could not be read'); }, 0); true");

    // THREE NOTICES. The one that only tells is there for 12 s, so the sizes come right after one another.
    await go('genie://dashboard', 'dashboard');
    await until('the two that wait', async () => { const o = await over(); return o.cards.length + o.lines.length >= 2; }, 60_000);
    await fail(1);
    let now = await until('the third', async () => { const o = await over(); return o.cards.length + o.lines.length === 3 ? o : null; }, 10_000).catch(over);
    check('three-at-1024', one(now) && now.lines.length === 2 && now.lines.every((l) => l.inView), 'one card with its buttons, two lines, half the page at most, the header free', now);
    await shot('1-three-notices-1024');
    await size(1050, 720); now = await over();
    check('three-at-1050', one(now) && now.lines.length === 2 && now.lines.every((l) => l.inView), 'the same at 1050x720', now);
    await shot('2-three-notices-1050');
    await size(1440, 900); now = await over();
    check('CONTROL-three-at-1440', now.lines.length === 0 && now.cards.length === 3 && now.belowHeader && now.cards.every((c) => c.whole), 'at 1440 three whole cards, no line, the header free', now);
    await shot('3-three-notices-1440');
    await size(1024, 768); await sleep(13_000);
    now = await over();
    const waiting = [...now.cards, ...now.lines].map((x) => x.id);
    check('what-waits-stays', waiting.length === 2 && now.badge === 2, 'the one that only tells has gone, the two that wait have not, and both are counted', now);
    let free = await covered();
    check('dashboard-free-1024', free.of > 0 && free.lost.length === 0, 'every button of the Dashboard can be pressed', free);
    const line = now.lines[0]?.id, card = now.cards[0]?.id;
    await press(`[data-toast-line="${line}"]`); await sleep(400);
    now = await over();
    check('a-line-opens', now.cards.length === 1 && now.cards[0].id === line && now.lines.map((l) => l.id).join() === card && one(now), 'a click on the line opens it and folds the other', now);
    await shot('4-the-other-opened-1024');

    // A LONG COMMAND.
    const command = ['set -euo pipefail', ...Array.from({ length: 40 }, (_, i) => `node scripts/build-page.mjs --page ${i + 1} --out build/pages/${i + 1} --check`)].join(String.fromCharCode(10));
    writeFileSync(join(tmpdir(), 'genie-stub-codex-command'), JSON.stringify({ owner: process.pid, command }));
    await page.evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then((r) => JSON.stringify(r)), wren.id);
    await until('the agent to run', () => page.evaluate((id) => window.genieTest.agentDetail(id).then((d) => d?.session?.running === true), wren.id), 60_000);
    await page.evaluate((id) => window.genieTest.prompt(id, 'build the pages').then((r) => JSON.stringify(r)), wren.id);
    const ASK = `approval:${wren.id}`;
    now = await until('the approval', async () => { const o = await over(); return [...o.cards, ...o.lines].some((x) => x.id === ASK) ? o : null; }, 60_000);
    check('an-arrival-takes-nobody-s-place', now.cards.length === 1 && now.cards[0].id === line && now.lines.some((l) => l.id === ASK) && now.badge === 3, 'the open card stays open; the approval is a line, and counts', now);
    await press(`[data-toast-line="${ASK}"]`);
    await press('[data-approval-toast] [data-approval-show-all]'); await sleep(400);
    now = await over();
    const scrolls = () => page.evaluate(() => { const b = document.querySelector('[data-approval-toast] [data-approval-body]'); return { high: b.clientHeight, of: b.scrollHeight }; });
    let body = await scrolls();
    check('a-long-command-1024', one(now) && now.cards[0].id === ASK && now.lines.length === 2 && body.of > body.high && body.high >= 60, 'all of it scrolls in the card; its answers are in view', { ...now, body });
    await shot('5-a-long-command-1024');
    await size(1050, 720); now = await over(); body = await scrolls();
    check('a-long-command-1050', one(now) && body.high >= 60, 'the same at 1050x720', { ...now, body });
    await shot('6-a-long-command-1050');
    await size(1440, 560); now = await over();
    check('a-low-window', one(now), 'a low window: one card too', now);
    await shot('7-a-low-window');
    await size(1440, 900); now = await over();
    check('a-long-command-1440', now.lines.length === 0 && now.cards.some((c) => c.id === ASK && c.answers.every((a) => a.inView)), 'at 1440: whole cards, and its answers in view', now);
    await shot('8-a-long-command-1440');

    // OTHER PAGES UNDER THE SAME CARDS.
    await size(1024, 768);
    for (const [route, surface, name] of [['genie://councils', 'councils', '9-the-councils-page-1024'], ['genie://settings', 'settings', '10-settings-1024']]) {
        await go(route, surface); now = await over(); free = await covered();
        check(`${surface}-free`, one(now) && free.of > 0 && free.lost.length === 0, 'every control of the page can be reached', { ...now, free });
        await shot(name);
    }
    await go('genie://dashboard', 'dashboard');

    // ANSWERED: by a real press.
    await sleep(1_500);
    await press('[data-approval-toast] [data-approval-option][data-tone="ok"]');
    now = await until('the answer', async () => { const o = await over(); return [...o.cards, ...o.lines].every((x) => x.id !== ASK) ? o : null; }, 20_000).catch(over);
    check('answered', one(now) && now.lines.length === 1 && waiting.every((id) => [...now.cards, ...now.lines].some((x) => x.id === id)), 'the approval is gone, the next card is open, and the two still wait', now);
    await shot('11-answered-1024');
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
    console.log(`NOTICES_NARROW_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
