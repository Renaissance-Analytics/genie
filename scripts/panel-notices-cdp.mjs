#!/usr/bin/env node
/**
 * NOTHING TO PRESS IN THE ACCOUNTS PANEL MOVES WHEN A NOTICE OVER IT GETS LONGER (Tynn #1591, #1643), in the real app with a stand-in Claude Code
 * (scripts/usage-on-switch-stub-claude.mjs). CI and test VMs only, never a desktop.
 *
 *   node scripts/panel-notices-cdp.mjs <width> [how many agents more, that only wait for work]
 *
 * Seeded: two Claude accounts, Main and Aux (active); vega, lyra and rigel do nothing on Aux. In a window that wide:
 *   P0 usage is read while the panel is open: with nobody in it the bars come at once; with the keyboard or the mouse on Switch nothing moves (Tynn #1738);
 *   P1i switched to Main by hand, everyone does nothing: the panel has no notice (Tynn #1749)
 *   P1 switched to Main while vega waits for an answer: the panel says that alone, and under it a switch offer (Main is near its limit)
 *   P2 lyra gets a message and Claude Code does not start on Main: the notice says so too and is longer; it stands at the end now, its old place
 *      is empty, and in no frame did Switch or Not now move
 *   P3 the mouse leaves the panel: the empty place is closed
 */
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const NAMES = ['vega', 'lyra', 'rigel', ...Array.from({ length: Number(process.argv[3] ?? 0) }, (_, i) => `mira-${i + 1}`)], THREADS = NAMES.map((_n, i) => `5b0c6a1e-84d2-4c3f-9e7a-1643bbbb00${String(i).padStart(2, '0')}`), HOUR = 3_600_000;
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
    const main = (five, more = {}, aux = {}) => writeFileSync(join(stubDir, 'status.json'), JSON.stringify({
        '': { loggedIn: true, authMethod: 'claude.ai', email: 'main@example.invalid', subscriptionType: 'max', limit: { five_hour: five, seven_day: 0.12 }, delayMs: 0, ...more },
        [auxDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'aux@example.invalid', subscriptionType: 'max', configDirectory: auxDir, limit: { five_hour: 0.2, seven_day: 0.33 }, delayMs: 0, ...aux },
    }));
    main(0.1, { held: true }, { held: true });
    const calls = () => { try { return readFileSync(join(stubDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub };
    for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    seedWhatsNewSeen(genie); // it would open late, over the page
    const manifest = join(workspace, 'project.json'); writeFileSync(manifest, JSON.stringify({ ...json(manifest), name: 'Riverside Print Studio' }, null, 2));
    const seeded = json(join(runtime, 'agents.json')) ?? [], first = seeded.find((a) => a.name === 'atlas' && a.provider === 'claude');
    demand(first, 'the seeded claude agent');
    const agents = NAMES.map((name, i) => ({ ...first, id: `agent_${`a1b2c3${String(i).padStart(2, '0')}`.repeat(4)}`, name, threadId: THREADS[i] })), [vega, lyra] = agents;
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
    // P0: the usage of both accounts is read while the panel is open, one window more each time, and the mouse stands on Switch: nothing one can press moves (Tynn #1738).
    await size(WIDTH); await click(CHIP); await until('the panel', () => there(POP), 10_000); await page.evaluate(AT_REST);
    const CARD = `${POP} [data-account="${MAIN}"]`, SWITCH = `${CARD} [data-action="account-switch"]`;
    const places = () => page.evaluate((p) => Object.fromEntries([...document.querySelectorAll(`${p} [data-action]`)].flatMap((el) => { const name = `${el.closest('[data-account]')?.getAttribute('data-account') ?? 'panel'} ${el.getAttribute('data-action')}`, r = el.getBoundingClientRect(); return [[name, Math.round(r.top)], [`${name}, across`, Math.round(r.right)]]; })), POP);
    /** What stands in Main's card, by name, each with its height. */
    const parts = () => page.evaluate((s) => [...document.querySelector(s).children].map((el) => `${[el, ...el.querySelectorAll('*')].flatMap((e) => [...e.attributes]).find((a) => a.name.startsWith('data-ac'))?.name ?? el.textContent.slice(0, 20)} ${Math.round(el.getBoundingClientRect().height)}`), CARD);
    /** Of each account: how many windows it has, and how many of them, or their one line, can be seen. */
    const seen = () => page.evaluate((p, ids) => ids.map((id) => {
        const card = document.querySelector(`${p} [data-account="${id}"]`), all = [...card.querySelectorAll('[data-account-window]')], line = card.querySelector('[data-held-line]');
        return { all: all.length, bars: all.filter((w) => getComputedStyle(w).visibility === 'visible').length, line: line ? { says: line.textContent, high: line.getBoundingClientRect().height } : null };
    }), POP, [MAIN, AUX]);
    const unread = await maybe('neither read yet', () => page.evaluate((p) => document.querySelectorAll(`${p} [data-account-usage-unknown]`).length === 2, POP), 20_000);
    /** Every account has that many windows now, and is read. */
    const readAll = async (n) => {
        const limit = Object.fromEntries(['seven_day', 'five_hour', 'seven_day_opus', 'seven_day_sonnet'].slice(0, n).map((w, i) => [w, 0.1 + i / 10]));
        main(0.1, { limit }, { limit });
        const came = (ms) => maybe(`${n} windows`, async () => (await seen()).every((c) => c.all === n), ms);
        // The first read begins by itself as the panel opens.
        let read = n === 1 && await came(20_000);
        for (let go = 0; go < 3 && !read; go += 1) {
            for (const id of [MAIN, AUX]) await page.evaluate((a) => window.genieTest.accountsAct(a), { kind: 'read-usage', provider: 'claude', id, manual: true });
            read = await came(10_000);
        }
        await sleep(400); await page.evaluate(AT_REST);
        return Boolean(read);
    };
    const moves = (early, late) => Object.keys(early).filter((k) => !(Math.abs((late[k] ?? NaN) - early[k]) <= 0.5)).map((k) => ({ what: k, from: early[k], to: late[k] ?? 'gone' }));
    const whole = (cards, n) => cards.every((c) => c.bars === n && c.line === null), inLine = (cards, n) => cards.every((c) => c.line !== null && c.line.high >= 12 && c.line.says.split(' · ').length === n && c.line.says.split(' · ')[0].endsWith(`${10 * n}% used`));
    // The mouse is still on the chip it opened the panel with, and nobody is in the panel: the bars come at once.
    await pictures('0-unread');
    const one = await readAll(1), alone = await seen();
    check('P0-nobody', unread && one && whole(alone, 1), 'nobody is in the panel: what is read stands there with its bars at once', { unread, one, alone });
    // The keyboard goes to Switch; no mouse in the panel.
    const press = async (key, shift = 0) => { for (const type of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: 9, modifiers: shift }); await sleep(60); };
    const onIt = () => page.evaluate((s) => document.activeElement === document.querySelector(s) && document.activeElement.matches(':focus-visible'), SWITCH);
    for (let n = 0; n < 60 && !(await onIt()); n += 1) await press('Tab');
    const there1 = await onIt(), before1 = await places(), second = await readAll(2);
    check('P0-key', there1 && second && await onIt() && moves(before1, await places()).length === 0 && inLine(await seen(), 2), 'the keyboard is on Switch as usage comes: the button stays, and the keyboard on it', { there1, second, after: await onIt(), moved: moves(before1, await places()), cards: await seen() });
    await shot('0-key-line'); await press('Tab'); await sleep(300);
    check('P0-key-on', whole(await seen(), 2), 'the keyboard has gone on: the bars stand, and no mouse was needed', await seen());
    await shot('0-key-on'); await page.evaluate(() => { document.activeElement?.blur(); return true; });
    // The mouse stands on Switch.
    const aimed = await until('Switch in view', () => page.evaluate((s) => { const el = document.querySelector(s); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, SWITCH), 10_000);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...aimed, button: 'none', clickCount: 0 });
    const early = await places(), partsEarly = await parts();
    for (const n of [3, 4]) {
        const read = await readAll(n), moved = moves(early, await places());
        const reached = await page.evaluate((x, y) => document.elementFromPoint(x, y)?.closest('[data-action]')?.getAttribute('data-action') ?? 'plain text', aimed.x, aimed.y);
        check(`P0-${n}`, read && reached === 'account-switch' && moved.length === 0, `${n} windows of each account, one more than before: Switch stays under the mouse, and no button moves`, { read, reached, buttons: Object.keys(early).length / 2, moved, partsEarly, partsLate: await parts() });
        check(`P0-${n}s`, inLine(await seen(), n), 'and what was read can be seen', await seen());
    }
    await pictures('0-read-4');
    await away(); await sleep(400);
    const left = await seen(); check('P0-whole', whole(left, 4), 'the mouse has left the panel: every window stands with its bar', left);
    await pictures('0-whole'); main(0.1);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until('the panel closed', async () => !(await there(POP)), 10_000); await size(1440);
    // Each is spoken to on Aux, and has been quiet for longer than 15 seconds then.
    const say = async (a, words) => {
        const box = `${chatOf(a)} [data-chat-composer] [data-react-fancy-prompt-input]`, field = `${box} textarea, ${box} [contenteditable="true"]`;
        await page.evaluate((h) => { window.location.hash = h; return true; }, `#genie://agent/${a.id}?tab=stream`);
        await until('the composer takes focus', () => page.evaluate((s) => { const f = document.querySelector(s); f?.focus(); return Boolean(f) && document.activeElement === f; }, field), 60_000);
        await page.send('Input.insertText', { text: words });
        await click(`${box} [data-react-fancy-prompt-input-send]`);
    };
    for (const [i, a] of agents.entries()) {
        await say(a, `U1643 good morning, ${a.name}`);
        // A workspace runs eight at once unless it is set higher (core/settings.ts `agent_cap`): the ninth is refused, and why names the workspace as the sidebar does (Tynn #1784).
        if (i === 8) {
            const named = await page.evaluate((id) => window.genieTest.snapshot().then((s) => s.workspaces.find((w) => w.id === id)?.name ?? null), first.workspaceId);
            const why = await maybe('why it is refused', () => page.evaluate(() => /[^.;]{0,60} is at its cap of 8 running agents[^“]*“[^”]+” in the workspace's Settings/.exec(document.body.innerText)?.[0] ?? null), 30_000);
            check('C1', named === 'Riverside Print Studio' && named !== first.workspaceId && (why ?? '').includes(`${named} is at its cap`), 'the ninth agent is refused, by the name of its workspace, and says where the cap is set', { named, why });
            for (const w of [1440, 480]) { await size(w); for (const l of ['light', 'dark']) { await theme(l); await shot(`cap-${w}-${l}`); } } await theme('light'); await size(1440);
            demand(await page.evaluate((id) => window.genieTest.workspaces.setSetting(id, 'agent_cap', '16').then((r) => r?.ok === true), first.workspaceId), 'the workspace runs more than eight');
            await say(a, `U1643 good morning, ${a.name}`);
        }
        if (!(await maybe(`${a.name} started`, async () => runsOf(a).length > 0, 30_000)) && await there('[data-action="start-agent"]')) await click('[data-action="start-agent"]');
        await until(`${a.name} answered`, () => page.evaluate((s) => { const c = document.querySelector(s); return c?.getAttribute('data-chat-busy') === 'false' && /working/.test(c.textContent); }, chatOf(a)), 60_000);
    }
    await sleep(18_000);
    // P1i: everyone does nothing. Its page says that it switches with its next work; the panel has nothing to say of it.
    const last = agents.at(-1), onIts = () => text('[data-agent-runs-on]');
    const switchTo = async (id) => { if (!(await there(POP))) await click(CHIP); await until('the panel', () => there(POP), 10_000); await sleep(400); await click(`${POP} [data-account="${id}"] [data-action="account-switch"]`); return Boolean(await maybe('it is the active one', () => there(`${POP} [data-account="${id}"][data-active="true"]`), 30_000)); };
    const toMain = await switchTo(MAIN), itself = await maybe('its own page', async () => { const t = await onIts(); return /next work/.test(t ?? '') ? t : null; }, 30_000);
    await sleep(1_000);
    const quiet = await page.evaluate((p) => ({ places: document.querySelectorAll(`${p} [data-notice-place]`).length, says: /next work/.test(document.querySelector(p).textContent), first: document.querySelector(`${p} [data-accounts-pane="active"] [data-account]`)?.getAttribute('data-account') }), POP);
    check('P1i', toMain && itself === 'Switching to Main with its next work' && quiet.places === 0 && !quiet.says && quiet.first === MAIN, `${agents.length} agents do nothing: the panel has no notice, and ${last.name}'s own page says when it switches`, { toMain, itself, ...quiet });
    await size(WIDTH); await pictures('1-idle'); await size(1440);
    const back = await switchTo(AUX);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await until('the panel closed', async () => !(await there(POP)), 10_000);
    // With all its tools nobody is asked: this one is to ask before a shell command. That may start it again, on its chat.
    demand(await page.evaluate((id) => window.genieTest.agents.setPermissions(id, 'ask').then((r) => r?.ok === true), vega.id), 'vega asks before a shell command');
    await sleep(3_000);
    await say(vega, 'U1643 ask me before you build');
    const waits = await maybe('vega waits for an answer', () => page.evaluate((id) => window.genieTest.snapshot().then((s) => s.deckItems.some((d) => d.agentId === id)), vega.id), 30_000);
    if (!waits) await shot('1-nobody-asked');
    await size(WIDTH);

    // P1: switched by hand, then Main is near its limit.
    const again = await switchTo(MAIN);
    const all = await maybe('the one that waits', async () => { const t = await text(STILL); return t === '1 agent switches to Main after you answer' ? t : null; }, 30_000);
    main(0.96, { noStart: true });
    await click(`${POP} [data-account="${MAIN}"][data-active="true"] [data-action="check-usage"]`);
    const near = await maybe('the offer', () => text(OFFER), 60_000), before = await page.evaluate(PLACES);
    check('P1', back && waits && again && all !== null && /Switch.*Not now$/.test(near ?? '') && before.map((p) => p.has).join() === 'switching,offer', 'the one that waits for an answer is named, the others are not, and under it a switch is offered', { back, waits, again, all: all ?? await text(STILL), near, before });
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
    check('P2a', /1 agent switches to Main after you answer/.test(longer ?? '') && /Restart on Main now/.test(longer ?? ''), 'lyra stays: the notice says so too, with why and its button', longer);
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
    try { if (root) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, failure, checks }, null, 2));
}
console.log(code === 0 ? '\nPANEL NOTICES OK' : `\nPANEL NOTICES FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
