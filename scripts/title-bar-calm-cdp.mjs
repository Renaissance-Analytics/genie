#!/usr/bin/env node
/**
 * NEWS IS NOT IN THE TITLE BAR, A DECISION IS (Tynn #1643), in the real app with a stand-in Claude Code (scripts/usage-on-switch-stub-claude.mjs).
 * CI and test VMs only, never a desktop.
 *
 *   node scripts/title-bar-calm-cdp.mjs            (Linux: under xvfb-run when there is no display)
 *
 * Seeded: two Claude accounts, Main and Aux (active), Main left for its 5-hour limit, which has reset, and "When the active account runs out" at
 * Ask me. The agent atlas runs a command on Aux. Then:
 *   B1 the title bar offers the way back to Main, with Switch back: that is a decision
 *   B2 Switch back: the title bar has only the pills, though atlas still follows
 *   B3 the Accounts panel says it whole, names atlas, and has Switch now, also in a window 480 wide
 *   B4 Switch now: atlas goes on on Main, and in no frame of all that did anything in the title bar move
 * Pictures of each at 1440 and 480, light and dark.
 */
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32', OUT = resolve('ci-out/title-bar-calm-1643'), PORT = 9601, INSPECT = 9602, sessions = [], checks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
function check(id, ok, label, detail) {
    checks.push({ id, ok: Boolean(ok), label, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'} ${id} ${label}${detail === undefined ? '' : ` :: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`);
}
const targets = async (port) => (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
async function until(label, read, ms = 30_000) { const end = Date.now() + ms; while (Date.now() < end) { const v = await read().catch(() => null); if (v) return v; await sleep(150); } throw new Error(`${label} was not ready in ${ms} ms`); }
const maybe = (label, read, ms) => until(label, read, ms).catch(() => null);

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

// THE ACCOUNTS. Names are fixtures (no person). Main is the default home, Aux has a folder of its own.
const MAIN = 'account_legacy_claude', AUX = `account_${'d'.repeat(32)}`;
const SESSION = '5b0c6a1e-84d2-4c3f-9e7a-1084aaaa0001', MIN = 60_000, HOUR = 60 * MIN;
const LINE = '[data-accounts-active-out]', CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = '[data-account-popover="claude"]', NEWS = `${POP} [data-accounts-way-back]`;

/** Where every button of the title bar is, and what its pills say. */
const BAR = () => {
    const bar = document.querySelector('[data-title-bar]'), at = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); };
    const seen = [...bar.querySelectorAll('button')].filter((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility === 'visible');
    return { says: document.querySelector('[data-accounts-active-out]')?.textContent ?? null, chips: [...bar.querySelectorAll('[data-account-chip]')].map((el) => el.textContent), height: Math.round(bar.getBoundingClientRect().height),
        beside: document.querySelector('[data-accounts-chip-wrap]:has([data-account-chip="claude"])')?.childElementCount ?? null, places: seen.map((el, i) => `${i} ${el.getAttribute('aria-label') ?? el.textContent}: ${at(el)}`) };
};
/** In every frame from here on: the line, and whether a button of the bar stands anywhere else than at first. */
const WATCH = () => {
    const seen = { frames: 0, line: 0, moved: [], on: true }, places = () => [...document.querySelectorAll('[data-title-bar] button')].map((el, i) => { const r = el.getBoundingClientRect(); return `${i}: ${Math.round(r.left)},${Math.round(r.top)}`; });
    const first = places().join(' ');
    window.__calm1643 = seen;
    const look = () => { if (!seen.on) return; seen.frames++; if (document.querySelector('[data-accounts-active-out]')) seen.line++; const now = places().join(' '); if (now !== first && seen.moved.length < 5) seen.moved.push(now); requestAnimationFrame(look); };
    look();
    return first.length > 0;
};
const WATCHED = () => { const s = window.__calm1643; s.on = false; return { frames: s.frames, line: s.line, moved: s.moved }; };
/** No colour or place still changes, for eight frames together; not within five seconds is a failure. */
const AT_REST = () => new Promise((ok, no) => {
    const end = performance.now() + 5_000; let quiet = 0;
    const look = () => {
        quiet = document.getAnimations().some((a) => a instanceof CSSTransition && a.playState === 'running') ? 0 : quiet + 1;
        if (quiet >= 8) return ok(true);
        if (performance.now() > end) return no(new Error('the page did not come to rest in five seconds'));
        requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
});

let app, page, root, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-calm-1643-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime'), stubDir = join(root, 'stub'), stub = join(stubDir, 'claude.mjs'), auxDir = join(genie, 'accounts', 'claude', AUX);
    for (const dir of [workspace, OUT, stubDir, auxDir]) mkdirSync(dir, { recursive: true });
    copyFileSync(resolve('scripts/usage-on-switch-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
    writeFileSync(join(stubDir, 'status.json'), JSON.stringify({
        '': { loggedIn: true, authMethod: 'claude.ai', email: 'main@example.invalid', subscriptionType: 'max', limit: { five_hour: 0.1, seven_day: 0.12 }, delayMs: 0 },
        [auxDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'aux@example.invalid', subscriptionType: 'max', configDirectory: auxDir, limit: { five_hour: 0.2, seven_day: 0.33 }, delayMs: 0 },
    }));
    const calls = () => { try { return readFileSync(join(stubDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub };
    for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const atlas = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'atlas' && a.provider === 'claude');
    demand(atlas, 'the seeded claude agent');
    const now = Date.now(), created = new Date(now - 24 * HOUR).toISOString();
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: AUX }, accounts: [
        { id: MAIN, provider: 'claude', legacy: true, label: 'Main', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'main@example.invalid', plan: 'max' }, createdAt: created },
        { id: 'account_legacy_codex', provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(root, '.codex'), identity: { name: null, email: null, plan: null }, createdAt: created },
        { id: AUX, provider: 'claude', legacy: false, label: 'Aux', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'aux@example.invalid', plan: 'max' }, createdAt: created, configDir: auxDir, method: 'subscription' },
    ] }, null, 2));
    // Main was left for its 5-hour limit an hour ago; it has reset, and a reading since then says there is room.
    writeFileSync(join(genie, 'switch-back.json'), JSON.stringify([{ provider: 'claude', left: MAIN, taken: AUX, at: now - HOUR, spent: [{ window: '5h', resetsAtMs: now - 2 * MIN }],
        windows: [{ window: '5h', leftPct: 90, resetsAtMs: now + 4 * HOUR, over: false }, { window: '7d', leftPct: 88, resetsAtMs: now + 72 * HOUR, over: false }], dueAt: now - 2 * MIN, dueWindow: '5h', readAt: now - MIN }]));
    mkdirSync(join(root, '.claude', 'projects', '-workspace'), { recursive: true });
    writeFileSync(join(root, '.claude', 'projects', '-workspace', `${SESSION}.jsonl`), `${JSON.stringify({ type: 'summary', sessionId: SESSION })}\n`);

    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    page = await Cdp.connect((await until('the main window', async () => mainWindow(await targets(PORT)), 240_000)).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    await page.send('Page.enable');

    const there = (selector) => page.evaluate((s) => Boolean(document.querySelector(s)), selector);
    const text = (selector) => page.evaluate((s) => document.querySelector(s)?.textContent ?? null, selector);
    const shot = async (name) => { const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`); };
    /** A real click, where the thing is once it stands still and nothing lies over it. */
    const click = async (selector) => {
        let was = '';
        const at = await until(selector, async () => {
            const now = await page.evaluate((s) => {
                const el = document.querySelector(s); if (!el || el.disabled) return null;
                el.scrollIntoView({ block: 'nearest' });
                const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
                return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
            }, selector), same = now !== null && JSON.stringify(now) === was;
            was = JSON.stringify(now); return same ? now : null;
        }, 20_000);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    };
    const away = () => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 400, button: 'none', clickCount: 0 });
    const size = async (width) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(800); await page.evaluate(AT_REST); };
    const theme = async (look) => { await page.evaluate((l) => { document.documentElement.classList.toggle('dark', l === 'dark'); document.documentElement.setAttribute('data-theme', l); return true; }, look); await sleep(100); await page.evaluate(AT_REST); };
    /** Both widths, light and dark. `at`: what is looked at in each width. */
    const pictures = async (name, at) => {
        for (const width of [1440, 480]) {
            await size(width); await at?.(width);
            for (const look of ['light', 'dark']) { await theme(look); await shot(`${name}-${width}-${look}`); }
            await theme('light');
        }
        await size(1440);
    };
    const panel = async (open) => { if (await there(POP) !== open) { await click(CHIP); await until(`the panel ${open ? 'open' : 'closed'}`, async () => (await there(POP)) === open, 10_000); } await away(); await sleep(400); };
    await size(1440);
    await closeWhatsNew((expression) => page.evaluate(expression));

    // atlas, busy on Aux with a command.
    const CHAT = `[data-chat="pinned"][data-chat-subject="${atlas.id}"]`, BOX = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input]`, FIELD = `${BOX} textarea, ${BOX} [contenteditable="true"]`;
    await page.evaluate((h) => { window.location.hash = h; return true; }, `#genie://agent/${atlas.id}?tab=stream`);
    await until('atlas with its composer', () => there(FIELD), 60_000);
    demand(await page.evaluate((s) => { const f = document.querySelector(s); f?.focus(); return document.activeElement === f; }, FIELD), 'the composer takes focus');
    await page.send('Input.insertText', { text: 'U1643 a long piece of work' });
    await click(`${BOX} [data-react-fancy-prompt-input-send]`);
    if (!(await maybe('atlas started', async () => calls().some((c) => !c.probe && c.args.includes('--print')), 30_000)) && await there('[data-action="start-agent"]')) await click('[data-action="start-agent"]');
    await until('atlas mid-turn', () => page.evaluate((s) => document.querySelector(s)?.getAttribute('data-chat-busy') === 'true', CHAT), 90_000);
    await until('its command', async () => /npm run build|Build it/.test((await text('[data-surface="agent"]')) ?? ''), 60_000);

    // B1: the decision.
    const offer = await maybe('the offer', async () => { const t = await text(LINE); return /has reset/.test(t ?? '') ? t : null; }, 60_000);
    check('B1a', /^Main’s 5-hour limit has reset[.]Switch back$/.test(offer ?? ''), 'the title bar offers the way back, with Switch back', offer);
    await pictures('01-asks', async (width) => { const b = await page.evaluate(BAR); check(`B1b-${width}`, /Switch back$/.test(b.says ?? '') && b.beside === 2, 'and in this width', b.says); });

    // B2: Switch back. atlas is not cut for it, so it still follows.
    await click(`${LINE} [data-action="switch-account"]`); await away();
    demand(await maybe('Main active', () => page.evaluate(() => /Main|main@/.test(document.querySelector('[data-title-bar] [data-account-chip="claude"]')?.textContent ?? '')), 30_000), 'Main is the active account');
    await panel(true);
    const news = await maybe('the news in the panel', async () => { const t = await text(NEWS); return /follows/.test(t ?? '') ? t : null; }, 30_000);
    check('B2a', /^Back on Main: its 5-hour limit has reset[.] 1 agent follows when it is quiet: atlas runs /.test(news ?? ''), 'atlas still follows, and the panel says so by its name', news);
    // Main is read once it is active: its share stands in the pill before anything is measured.
    await maybe('Main read', async () => /12%/.test((await text(CHIP)) ?? ''), 30_000);
    await panel(false);
    const bars = {};
    await pictures('02-title-bar', async (width) => { bars[width] = await page.evaluate(BAR); check(`B2b-${width}`, bars[width].says === null && bars[width].beside === 1 && bars[width].chips.length > 0, 'meanwhile the title bar has only the pills', bars[width]); });

    // B3: the panel, whole, with its button.
    await pictures('03-panel', async (width) => {
        await panel(false); await panel(true);
        const seen = await page.evaluate((s) => {
            const box = document.querySelector(s), button = box?.querySelector('[data-action="switch-now"]'); if (!box) return null;
            (button ?? box).scrollIntoView({ block: 'nearest' });
            const fits = (el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1; }, r = button?.getBoundingClientRect(), hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
            return { words: box.textContent, fits: fits(box), button: button?.textContent ?? null, reached: Boolean(button && hit && (hit === button || button.contains(hit))) };
        }, NEWS);
        check(`B3-${width}`, seen !== null && /atlas runs /.test(seen.words) && seen.fits && seen.button === 'Switch now' && seen.reached, 'the panel says it whole, with Switch now where a click reaches it', seen);
    });

    // B4: Switch now, with a real click, and every frame of the title bar meanwhile.
    await panel(true);
    demand(await page.evaluate(WATCH), 'the title bar is watched');
    if (await there(`${NEWS} [data-action="switch-now"]`)) { await click(`${NEWS} [data-action="switch-now"]`); await away(); }
    const moved = await maybe('atlas on Main', async () => calls().some((c) => !c.probe && c.dir === null && c.args.includes('--resume') && c.args[c.args.indexOf('--resume') + 1] === SESSION), 60_000);
    check('B4a', moved, 'Switch now: atlas goes on on Main, on its own thread');
    const after = await maybe('nobody follows', async () => { const t = await text(NEWS); return t !== null && !/follow/.test(t) ? t : null; }, 60_000);
    check('B4b', /^Back on Main: its 5-hour limit has reset[.]$/.test(after ?? ''), 'then it says only that it went back, with nothing to press', after);
    await sleep(1_000);
    const watched = await page.evaluate(WATCHED);
    check('B4c', watched.frames > 20 && watched.line === 0 && watched.moved.length === 0, 'in no frame was there a line in the title bar, and nothing in it moved', watched);
    await panel(false);
    for (const width of [1440, 480]) { await size(width); const b = await page.evaluate(BAR); check(`B4d-${width}`, b.says === null && b.height === bars[width].height && JSON.stringify(b.places) === JSON.stringify(bars[width].places), 'the title bar is as it was while atlas followed', { was: bars[width].places, now: b.places }); }
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    console.error(`FAIL: ${failure}`);
    try { if (page) { const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, 'failure.png'), Buffer.from(s.data, 'base64')); } } catch { /* gone */ }
} finally {
    for (const s of sessions) { try { s.socket.close(); } catch { /* gone */ } }
    if (app && app.exitCode === null) { try { if (WIN) execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } }
    await sleep(2_000);
    if (app && app.exitCode === null && !WIN) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    try { const host = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null; if (host?.pid) process.kill(host.pid, 'SIGKILL'); } catch { /* gone */ }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, failure, checks }, null, 2));
}
console.log(code === 0 ? '\nTITLE BAR CALM OK' : `\nTITLE BAR CALM FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
