#!/usr/bin/env node
/**
 * NOTHING TO PRESS IN THE ACCOUNTS PANEL MOVES WHEN A NOTICE OVER IT GETS LONGER (Tynn #1591, #1643), in the real app with a stand-in Claude Code
 * (scripts/usage-on-switch-stub-claude.mjs). CI and test VMs only, never a desktop.
 *
 *   node scripts/panel-notices-cdp.mjs <width>
 *
 * Seeded: two Claude accounts, Main and Aux (active); vega, lyra and rigel do nothing on Aux. In a window that wide:
 *   P1 switched to Main by hand: the panel says that three switch with their next work, and under it a switch offer (Main is near its limit)
 *   P2 lyra gets a message and Claude Code does not start on Main: the notice says so too and is longer; it stands at the end now, its old place
 *      is empty, and in no frame did Switch or Not now move
 *   P3 the mouse leaves the panel: the empty place is closed
 */
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32', WIDTH = Number(process.argv[2]), OUT = resolve('ci-out/panel-notices-1643', String(WIDTH)), PORT = 9603, INSPECT = 9604, sessions = [], checks = [];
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
const NAMES = ['vega', 'lyra', 'rigel'], THREADS = NAMES.map((_n, i) => `5b0c6a1e-84d2-4c3f-9e7a-1643bbbb000${i}`), HOUR = 3_600_000;
const CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = '[data-account-popover="claude"]', STILL = `${POP} [data-accounts-still-on]`, OFFER = `${POP} [data-switch-offer]`;

/** In every frame from here on: whether what `parts` name stands anywhere else than at first, or is not there. */
const HOLD = (name, parts) => {
    const seen = { frames: 0, gone: 0, moved: [], on: true };
    const places = () => parts.map((s) => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)}`; });
    const first = places(); (window.__held1643 ??= {})[name] = seen;
    const look = () => { if (!seen.on) return; seen.frames++; const now = places(); if (now.includes(null)) seen.gone++; else if (now.join(' ') !== first.join(' ') && seen.moved.length < 5) seen.moved.push(now.join(' ')); requestAnimationFrame(look); };
    look();
    return first.includes(null) ? null : first.join(' ');
};
const HELD = (name) => { const s = window.__held1643[name]; s.on = false; return { frames: s.frames, gone: s.gone, moved: s.moved }; };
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
    demand(WIDTH >= 400, 'say how wide the window is');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-panel-1643-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime'), stubDir = join(root, 'stub'), stub = join(stubDir, 'claude.mjs'), auxDir = join(genie, 'accounts', 'claude', AUX);
    for (const dir of [workspace, OUT, stubDir, auxDir]) mkdirSync(dir, { recursive: true });
    copyFileSync(resolve('scripts/usage-on-switch-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
    const main = (five, more = {}) => writeFileSync(join(stubDir, 'status.json'), JSON.stringify({
        '': { loggedIn: true, authMethod: 'claude.ai', email: 'main@example.invalid', subscriptionType: 'max', limit: { five_hour: five, seven_day: 0.12 }, delayMs: 0, ...more },
        [auxDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'aux@example.invalid', subscriptionType: 'max', configDirectory: auxDir, limit: { five_hour: 0.2, seven_day: 0.33 }, delayMs: 0 },
    }));
    main(0.1);
    const calls = () => { try { return readFileSync(join(stubDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub };
    for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    seedWhatsNewSeen(genie); // it would open late, over the page
    const seeded = json(join(runtime, 'agents.json')) ?? [], first = seeded.find((a) => a.name === 'atlas' && a.provider === 'claude');
    demand(first, 'the seeded claude agent');
    const agents = NAMES.map((name, i) => ({ ...first, id: `agent_${`a1b2c3e${i}`.repeat(4)}`, name, threadId: THREADS[i] })), lyra = agents[1];
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify([...agents, ...seeded.filter((a) => a.id !== first.id)], null, 2));
    /** The runs of one agent, by its conversation: the folder of each. */
    const runsOf = (a) => calls().filter((c) => !c.probe && c.args.includes('--print') && c.args[c.args.indexOf('--resume') + 1] === a.threadId).map((c) => c.dir);
    const now = Date.now(), created = new Date(now - 24 * HOUR).toISOString();
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: AUX }, accounts: [
        { id: MAIN, provider: 'claude', legacy: true, label: 'Main', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'main@example.invalid', plan: 'max' }, createdAt: created },
        { id: 'account_legacy_codex', provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(root, '.codex'), identity: { name: null, email: null, plan: null }, createdAt: created },
        { id: AUX, provider: 'claude', legacy: false, label: 'Aux', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'aux@example.invalid', plan: 'max' }, createdAt: created, configDir: auxDir, method: 'subscription' },
    ] }, null, 2));
    mkdirSync(join(root, '.claude', 'projects', '-workspace'), { recursive: true });
    for (const id of THREADS) writeFileSync(join(root, '.claude', 'projects', '-workspace', `${id}.jsonl`), `${JSON.stringify({ type: 'summary', sessionId: id })}\n`);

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
    /** The mouse goes to a place in the window where the panel is not. */
    const away = async () => {
        const to = await page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [[2, innerHeight - 2], [innerWidth - 2, innerHeight - 2], [2, 2]].find(([x, y]) => x < r.left || x > r.right || y < r.top || y > r.bottom) ?? null; }, POP);
        demand(to, 'a place outside the panel');
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: to[0], y: to[1], button: 'none', clickCount: 0 });
    };
    const size = async (width) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(800); await page.evaluate(AT_REST); };
    const theme = async (look) => { await page.evaluate((l) => { document.documentElement.classList.toggle('dark', l === 'dark'); document.documentElement.setAttribute('data-theme', l); return true; }, look); await sleep(100); await page.evaluate(AT_REST); };
    await size(1440);
    await closeWhatsNew((expression) => page.evaluate(expression));

    /** The places of the notices, top to bottom: what stands in each and how high it is; and what a click reaches. */
    const PLACES = () => [...document.querySelectorAll('[data-account-popover="claude"] [data-notice-place]')].map((el) => ({ has: el.querySelector('[data-switch-offer]') ? 'offer' : el.querySelector('[data-accounts-still-on]') ? 'switching' : null, height: Math.round(el.getBoundingClientRect().height) }));
    const pictures = async (name) => { for (const l of ['light', 'dark']) { await theme(l); await shot(`${name}-${WIDTH}-${l}`); } await theme('light'); };
    const chatOf = (a) => `[data-chat="pinned"][data-chat-subject="${a.id}"]`;
    // Each is spoken to on Aux, and has been quiet for longer than 15 seconds then.
    for (const a of agents) {
        const box = `${chatOf(a)} [data-chat-composer] [data-react-fancy-prompt-input]`, field = `${box} textarea, ${box} [contenteditable="true"]`;
        await page.evaluate((h) => { window.location.hash = h; return true; }, `#genie://agent/${a.id}?tab=stream`);
        await until('the composer takes focus', () => page.evaluate((s) => { const f = document.querySelector(s); f?.focus(); return Boolean(f) && document.activeElement === f; }, field), 60_000);
        await page.send('Input.insertText', { text: `U1643 good morning, ${a.name}` });
        await click(`${box} [data-react-fancy-prompt-input-send]`);
        if (!(await maybe(`${a.name} started`, async () => runsOf(a).length > 0, 30_000)) && await there('[data-action="start-agent"]')) await click('[data-action="start-agent"]');
        await until(`${a.name} answered`, () => page.evaluate((s) => { const c = document.querySelector(s); return c?.getAttribute('data-chat-busy') === 'false' && /working/.test(c.textContent); }, chatOf(a)), 60_000);
    }
    await sleep(18_000);
    await size(WIDTH);

    // P1: switched by hand, then Main is near its limit.
    await click(CHIP); await until('the panel', () => there(POP), 10_000); await sleep(400);
    await click(`${POP} [data-account="${MAIN}"] [data-action="account-switch"]`);
    const all = await maybe('the three', async () => { const t = await text(STILL); return /3 agents switch to Main with their next work/.test(t ?? '') ? t : null; }, 30_000);
    main(0.96, { noStart: true });
    await click(`${POP} [data-account="${MAIN}"][data-active="true"] [data-action="check-usage"]`);
    const near = await maybe('the offer', () => text(OFFER), 60_000), before = await page.evaluate(PLACES);
    check('P1', all !== null && /Switch.*Not now$/.test(near ?? '') && before.map((p) => p.has).join() === 'switching,offer', 'three switch with their next work, and under it a switch is offered', { all, near, before });
    // "resets in 3h" is "resets in 2h 59m" a minute later: each stands on one line, so nothing under it moves for that.
    const times = await page.evaluate((p) => [...document.querySelectorAll(`${p} [data-account="account_legacy_claude"] :is([data-account-resets-in], [data-account-reset-at])`)].map((el) => {
        const r = el.getBoundingClientRect(), was = el.textContent, before = el.parentElement.getBoundingClientRect().height;
        if (el.hasAttribute('data-account-resets-in')) el.textContent = 'resets in 23h 59m';
        const longest = el.parentElement.getBoundingClientRect().height; el.textContent = was;
        return { says: was, high: Math.round(r.height), before: Math.round(before), longest: Math.round(longest), whole: el.scrollWidth <= el.clientWidth + 1 || el.clientWidth === 0 };
    }), POP);
    check('P1b', times.length >= 2 && times.every((t) => t.high > 0 && t.high < 24 && t.before === t.longest), 'when each window resets is on one line, however long the words', times);
    // The mouse stands on Not now, as of a person about to press it.
    const aim = await until('Not now in view', () => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, `${OFFER} [data-action="switch-offer-dismiss"]`), 10_000).catch(() => ({ x: 5, y: 400 }));
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...aim, button: 'none', clickCount: 0 });
    await sleep(600); await page.evaluate(AT_REST); await pictures('1-before');

    // P2: longer by itself.
    const at = await page.evaluate(HOLD, 'offer', [`${OFFER} [data-action="switch-offer-switch"]`, `${OFFER} [data-action="switch-offer-dismiss"]`]);
    await page.evaluate(async (id) => { await window.genieTest.prompt(id, 'U1643 the next thing'); return true; }, lyra.id);
    const longer = await maybe('the longer notice', async () => { const t = await text(STILL); return /1 agent stays on Aux: /.test(t ?? '') ? t : null; }, 90_000);
    await sleep(1_500);
    const held = await page.evaluate(HELD, 'offer'), after = await page.evaluate(PLACES), under = await page.evaluate((p) => document.elementFromPoint(p.x, p.y)?.closest('button')?.getAttribute('data-action') ?? null, aim);
    check('P2a', /2 agents switch to Main with their next work/.test(longer ?? '') && /Restart on Main now/.test(longer ?? ''), 'lyra stays: the notice says so too, with why and its button', longer);
    check('P2b', at !== null && held.frames > 20 && held.gone === 0 && held.moved.length === 0 && under === 'switch-offer-dismiss', 'and in no frame did Switch or Not now move: Not now is still under the mouse', { at, ...held, under });
    check('P2c', after.map((p) => p.has).join() === ',offer,switching' && after[0].height === before[0]?.height && after[2].height > after[0].height, 'the longer notice stands at the end, and its old place is empty, as high as it was', { before, after });
    await pictures('2-longer');
    await page.evaluate((s) => { document.querySelector(s)?.scrollIntoView({ block: 'nearest' }); return true; }, `${STILL} [data-action="move-now"]`); await sleep(400);
    await pictures('3-longer-scrolled');

    // P3: the mouse leaves the panel.
    await away(); await sleep(600);
    const closed = await page.evaluate(PLACES);
    check('P3', closed.map((p) => p.has).join() === 'offer,switching', 'the mouse has left the panel: the empty place is closed', closed);
    await page.evaluate((s) => { document.querySelector(s)?.scrollIntoView({ block: 'nearest' }); return true; }, `${STILL} [data-action="move-now"]`); await sleep(400);
    await pictures('4-closed');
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
console.log(code === 0 ? '\nPANEL NOTICES OK' : `\nPANEL NOTICES FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
