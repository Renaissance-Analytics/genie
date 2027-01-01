#!/usr/bin/env node
/**
 * NEWS IS NOT IN THE TITLE BAR, A DECISION IS (Tynn #1643), in the real app with a stand-in Claude Code (scripts/usage-on-switch-stub-claude.mjs).
 * CI and test VMs only, never a desktop.
 *
 *   node scripts/title-bar-calm-cdp.mjs            (Linux: under xvfb-run when there is no display)
 *
 * Seeded: two Claude accounts, Main and Aux (active), Main left for its 5-hour limit, which has reset, and "When the active account runs out" at
 * Ask me. The agents atlas and vega each run a command on Aux. Then:
 *   B1 the title bar offers the way back to Main, with Switch back: that is a decision; and so does the chat
 *   B2 Switch back: the title bar has only the pills, though both still follow
 *   B3 the Accounts panel says it whole, names both, and has Switch now, also in a window 480 wide
 *   C1 the chat of one that follows says so once, in its status line, which keeps its height, its one line and its Stop where it was
 *   C2 Switch now stands in that line; in a window 480 wide in its menu, where a click moves that agent and no other
 *   C3 in no frame of that did the line or the conversation under it move
 *   B5 a switch offer stands under the news in the panel; the news then says less, and Switch and Not now stay where they are
 *   B4 the panel's Switch now: vega goes on on Main, and in no frame did anything in the title bar move
 *   E  the person switches while atlas has two helpers and a command at work (Tynn #1542): what holds its move is said whole in the Accounts
 *      panel, in the agent's bar or its menu and in the chat's status line or its menu, with Move now a click away in each; no row comes and
 *      nothing moves for it; Move now moves atlas and no other
 *   D4 the chat's line that offers the switch, and the status line over it, with those names: at most four lines and two
 *   D  both accounts get long names: at 1440, 1000, 760 and 480 the title bar is as high and the page begins where it did, with and without an
 *      account that ran out and its Switch; every icon and button is whole, no part over another, and the window itself has nothing to scroll
 * Pictures of each at 1440 and 480, light and dark.
 */
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { screenFor, sizer } from './real-window.mjs';
import { READ_TITLE_BAR, titleBarWhole } from './title-bar-read.mjs';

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
const THREADS = ['5b0c6a1e-84d2-4c3f-9e7a-1643aaaa0001', '5b0c6a1e-84d2-4c3f-9e7a-1643aaaa0002'], MIN = 60_000, HOUR = 60 * MIN;
const LINE = '[data-accounts-active-out]', CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = '[data-account-popover="claude"]', NEWS = `${POP} [data-accounts-way-back]`, OFFER = `${POP} [data-switch-offer]`;

/** Where every button of the title bar is, and what its pills say. */
const BAR = () => {
    const bar = document.querySelector('[data-title-bar]'), at = (el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(); };
    const seen = [...bar.querySelectorAll('button')].filter((el) => el.getBoundingClientRect().width > 0 && getComputedStyle(el).visibility === 'visible');
    return { says: document.querySelector('[data-accounts-active-out]')?.textContent ?? null, chips: [...bar.querySelectorAll('[data-account-chip]')].map((el) => el.textContent), height: Math.round(bar.getBoundingClientRect().height), view: Math.round((document.querySelector('[data-find-box]')?.getBoundingClientRect().top ?? NaN) - bar.getBoundingClientRect().height),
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
/** The top of one chat: its status line, the buttons in it, and whether a second line stands under it. */
const TOP = (chat) => {
    const box = document.querySelector(chat), line = box?.querySelector('[data-chat-context]'); if (!line) return null;
    const at = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), width: Math.round(r.width), height: Math.round(r.height) }; };
    // How far from another: of the places as they are, not of two that are rounded (a title bar may end on half a pixel).
    const apart = (el, from, edge) => Math.round((el.getBoundingClientRect().top - from.getBoundingClientRect()[edge]) * 10) / 10;
    const own = at(line), buttons = [...line.querySelectorAll('button')].filter((el) => getComputedStyle(el).visibility === 'visible' && el.getBoundingClientRect().width > 0);
    const whole = (el) => { const r = at(el), hit = document.elementFromPoint((r.left + r.right) / 2, r.top + r.height / 2); return r.left >= own.left && r.right <= own.right && r.top >= own.top && r.top + r.height <= own.top + own.height && Boolean(hit) && (hit === el || el.contains(hit)); };
    const words = [...line.querySelectorAll('[data-chat-doing], [data-chat-account]')];
    return { second: box.querySelector('[data-chat-active-out]')?.textContent ?? null, says: words.map((el) => el.textContent), why: line.querySelector('[data-chat-account]')?.getAttribute('title') ?? null, line: own, under: apart(line, document.querySelector('[data-title-bar]'), 'height'), log: at(box.querySelector('[data-chat-frame]')).top,
        oneLine: words.every((el) => el.getBoundingClientRect().height < 24), buttons: buttons.map((el) => ({ is: el.getAttribute('data-action'), whole: whole(el), inLine: apart(el, line, 'top'), ...at(el) })), wide: Math.round(box.getBoundingClientRect().width) };
};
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

let app, page, main, root, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-calm-1643-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime'), stubDir = join(root, 'stub'), stub = join(stubDir, 'claude.mjs'), auxDir = join(genie, 'accounts', 'claude', AUX);
    for (const dir of [workspace, OUT, stubDir, auxDir]) mkdirSync(dir, { recursive: true });
    copyFileSync(resolve('scripts/usage-on-switch-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
    const reads = (five) => writeFileSync(join(stubDir, 'status.json'), JSON.stringify({
        '': { loggedIn: true, authMethod: 'claude.ai', email: 'main@example.invalid', subscriptionType: 'max', limit: { five_hour: five, seven_day: 0.12 }, delayMs: 0, spent: five >= 1 },
        [auxDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'aux@example.invalid', subscriptionType: 'max', configDirectory: auxDir, limit: { five_hour: 0.2, seven_day: 0.33 }, delayMs: 0, holdMs: 20 * MIN },
    }));
    reads(0.1);
    const calls = () => { try { return readFileSync(join(stubDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub };
    for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    seedWhatsNewSeen(genie); // it would open late, over the page
    const seeded = json(join(runtime, 'agents.json')) ?? [], first = seeded.find((a) => a.name === 'atlas' && a.provider === 'claude');
    demand(first, 'the seeded claude agent');
    const atlas = { ...first, threadId: THREADS[0] }, vega = { ...first, id: `agent_${'a1b2c3e1'.repeat(4)}`, name: 'vega', threadId: THREADS[1] };
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify([atlas, vega, ...seeded.filter((a) => a.id !== first.id)], null, 2));
    /** The runs of one agent, by its conversation: the folder of each. */
    const runsOf = (a) => calls().filter((c) => !c.probe && c.args.includes('--print') && c.args[c.args.indexOf('--resume') + 1] === a.threadId).map((c) => c.dir);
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
    for (const id of THREADS) writeFileSync(join(root, '.claude', 'projects', '-workspace', `${id}.jsonl`), `${JSON.stringify({ type: 'summary', sessionId: id })}\n`);

    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: false, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    page = await Cdp.connect((await until('the main window', async () => mainWindow(await targets(PORT)), 240_000)).webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0], 30_000)).webSocketDebuggerUrl);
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
    const made = sizer({ page, main, screen: screenFor(1920, 1080) });
    const size = async (width) => { await made(width); await sleep(800); await page.evaluate(AT_REST); };
    const theme = async (look) => { await page.evaluate((l) => { document.documentElement.classList.toggle('dark', l === 'dark'); document.documentElement.setAttribute('data-theme', l); return true; }, look); await sleep(100); await page.evaluate(AT_REST); };
    /** A second more, and until enough frames were seen: a test machine without a graphics card draws few in a second. */
    const watchOn = async () => { await sleep(1_000); await maybe('enough frames', () => page.evaluate(() => [window.__calm1643, ...Object.values(window.__held1643 ?? {})].every((s) => !s?.on || s.frames > 20)), 15_000); };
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

    // Both, busy on Aux with a command; atlas last, so its chat is the one shown.
    const chatOf = (a) => `[data-chat="pinned"][data-chat-subject="${a.id}"]`, CHAT = chatOf(atlas);
    const show = async (a) => { await page.evaluate((h) => { window.location.hash = h; return true; }, `#genie://agent/${a.id}?tab=stream`); await until(`${a.name}'s chat`, () => there(`${chatOf(a)} [data-chat-composer]`), 60_000); };
    const say = async (a, words) => {
        const box = `${chatOf(a)} [data-chat-composer] [data-react-fancy-prompt-input]`, field = `${box} textarea, ${box} [contenteditable="true"]`;
        await show(a);
        await until('the composer takes focus', () => page.evaluate((s) => { const f = document.querySelector(s); f?.focus(); return Boolean(f) && document.activeElement === f; }, field), 60_000);
        await page.send('Input.insertText', { text: words });
        await click(`${box} [data-react-fancy-prompt-input-send]`);
    };
    for (const a of [vega, atlas]) {
        await say(a, 'U1643 a long piece of work');
        if (!(await maybe(`${a.name} started`, async () => runsOf(a).length > 0, 30_000)) && await there('[data-action="start-agent"]')) await click('[data-action="start-agent"]');
        await until(`${a.name} mid-turn`, () => page.evaluate((s) => document.querySelector(s)?.getAttribute('data-chat-busy') === 'true', chatOf(a)), 90_000);
        await until('its command', async () => /npm run build|Build it/.test((await text('[data-surface="agent"]')) ?? ''), 60_000);
    }
    /** The chat of atlas in that width: beside the page, or over it in a narrow window. */
    const chatIn = async (width) => {
        await size(width);
        const folded = () => page.evaluate((s) => document.querySelector(s)?.getAttribute('data-chat-place') === 'folded', CHAT);
        if (await folded()) { await click('[data-chat-strip]'); await until('the chat is open', async () => !(await folded()), 10_000); }
        await away(); await sleep(400); await page.evaluate(AT_REST);
    };
    const chatPictures = async (name, look) => {
        for (const width of [1440, 480]) { await chatIn(width); await look(width, await page.evaluate(TOP, CHAT)); for (const l of ['light', 'dark']) { await theme(l); await shot(`${name}-${width}-${l}`); } await theme('light'); }
        await size(1440);
    };

    // B1: the decision.
    const offer = await maybe('the offer', async () => { const t = await text(LINE); return /has reset/.test(t ?? '') ? t : null; }, 60_000);
    check('B1a', /^Main’s 5-hour limit has reset[.]Switch back$/.test(offer ?? ''), 'the title bar offers the way back, with Switch back', offer);
    const views = {};
    await pictures('01-asks', async (width) => { const b = await page.evaluate(BAR); views[width] = b.view; check(`B1b-${width}`, /Switch back$/.test(b.says ?? '') && b.beside === 2, 'and in this width', b.says); });

    const asked = {};
    await chatPictures('04-chat-asks', (width, t) => { asked[width] = t; check(`B1c-${width}`, /has reset[.]Switch back$/.test(t?.second ?? '') && t.says.at(-1) === '· on Aux' && t.oneLine, 'the chat asks it too, in a line of its own', t); });

    // B2: Switch back. Nobody is cut for it, so both still follow.
    await click(`${LINE} [data-action="switch-account"]`); await away();
    demand(await maybe('Main active', () => page.evaluate(() => /Main|main@/.test(document.querySelector('[data-title-bar] [data-account-chip="claude"]')?.textContent ?? '')), 30_000), 'Main is the active account');
    await panel(true);
    const news = await maybe('the news in the panel', async () => { const t = await text(NEWS); return /2 agents follow/.test(t ?? '') ? t : null; }, 30_000);
    check('B2a', /^Back on Main: its 5-hour limit has reset[.] 2 agents follow when they are quiet: /.test(news ?? '') && /atlas is working/.test(news) && /vega is working/.test(news), 'both still follow, and the panel says so by their names', news);
    // Main is read once it is active: its share stands in the pill before anything is measured.
    await maybe('Main read', async () => /12%/.test((await text(CHIP)) ?? ''), 30_000);
    await panel(false);
    const bars = {};
    await pictures('02-title-bar', async (width) => { bars[width] = await page.evaluate(BAR); check(`B2b-${width}`, bars[width].says === null && bars[width].beside === 1 && bars[width].chips.length > 0, 'meanwhile the title bar has only the pills', bars[width]); check(`B2c-${width}`, views[width] > 0 && bars[width].view === views[width], 'and the agent view is as far under the title bar as before: its own bar got no second row for it', { was: views[width], now: bars[width].view }); });

    // B3: the panel, whole, with its button.
    await pictures('03-panel', async (width) => {
        await panel(false); await panel(true);
        const seen = await page.evaluate((s) => {
            const box = document.querySelector(s), button = box?.querySelector('[data-action="switch-now"]'); if (!box) return null;
            (button ?? box).scrollIntoView({ block: 'nearest' });
            const fits = (el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1; }, r = button?.getBoundingClientRect(), hit = r ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null;
            return { words: box.textContent, fits: fits(box), button: button?.textContent ?? null, reached: Boolean(button && hit && (hit === button || button.contains(hit))) };
        }, NEWS);
        check(`B3-${width}`, seen !== null && /atlas/.test(seen.words) && /vega/.test(seen.words) && seen.fits && seen.button === 'Switch now' && seen.reached, 'the panel says it whole, with Switch now where a click reaches it', seen);
    });

    // C1: the chat says it once.
    await panel(false);
    await chatPictures('05-chat-follows', (width, t) => {
        const was = asked[width], stop = (x) => x?.buttons.find((b) => b.is === 'stop-turn'), narrow = width === 480;
        check(`C1a-${width}`, t?.second === null && t.says.at(-1) === '· switching to Main when it is quiet' && /5-hour limit has reset/.test(t.why ?? ''), 'its status line says it, with no second line, and why in the tooltip', t);
        check(`C1b-${width}`, t?.oneLine && t.line.height === was.line.height && t.under === was.under && Boolean(stop(t)) && stop(t).left === stop(was).left && stop(t).inLine === stop(was).inLine, 'the line is one line, as high and as far under the title bar as before (which has lost its offer: a row of its own in a narrow window), and Stop is where it was in it', { was: { line: was.line, under: was.under, stop: stop(was) }, now: { line: t?.line, under: t?.under, stop: stop(t) } });
        check(`C1c-${width}`, t?.buttons.map((b) => b.is).join() === (narrow ? 'chat-more,stop-turn' : 'switch-now,stop-turn') && t.buttons.every((b) => b.whole), narrow ? 'its menu and Stop are whole, where a click reaches them' : 'Switch now and Stop are whole, where a click reaches them', t?.buttons);
    });

    // C2: in the narrow window, from the menu, with real clicks.
    await chatIn(480);
    demand(await page.evaluate(HOLD, 'chat', [`${CHAT} [data-chat-context]`, `${CHAT} [data-chat-frame]`]), 'the top of the chat is watched');
    if (await there(`${CHAT} [data-action="chat-more"]`)) {
        await click(`${CHAT} [data-action="chat-more"]`); await until('its menu', () => there('[data-menu-switch-now]'), 10_000); await sleep(400);
        check('C2a', /^Back on Main: its 5-hour limit has reset[.] This agent follows when it is quiet[.]$/.test((await text('[data-menu-account]')) ?? ''), 'the menu says it whole', await text('[data-menu-account]'));
        for (const l of ['light', 'dark']) { await theme(l); await shot(`06-chat-menu-480-${l}`); }
        await theme('light');
        await click('[data-menu-switch-now]'); await away();
    }
    const one = await maybe('atlas on Main', async () => runsOf(atlas).at(-1) === null, 60_000);
    check('C2b', one && runsOf(atlas).length === 2 && runsOf(vega).length === 1, 'Switch now there: atlas goes on on Main, in its own conversation, and vega is not touched', { atlas: runsOf(atlas), vega: runsOf(vega) });
    const calm = await maybe('its line', async () => { const t = await page.evaluate(TOP, CHAT); return t?.says.at(-1) === '· on Main' ? t : null; }, 60_000);
    await watchOn();
    const heldChat = await page.evaluate(HELD, 'chat');
    check('C3', calm !== null && calm.second === null && calm.line.height === asked[480].line.height && heldChat.frames > 20 && heldChat.gone === 0 && heldChat.moved.length === 0, 'and in no frame did its status line or the conversation under it move', { ...heldChat, now: calm });
    await size(1440);

    // B5: a switch offer comes under the news, in the open panel; the news then says less.
    await panel(true);
    const left = await maybe('only vega', async () => { const t = await text(NEWS); return /1 agent follows when it is quiet: vega is working[.]/.test(t ?? '') ? t : null; }, 20_000);
    check('B5a', left !== null, 'only vega follows now', left ?? await text(NEWS));
    reads(0.96);
    await click(`${POP} [data-account="${MAIN}"] [data-action="check-usage"]`); await away();
    const near = await maybe('the offer', () => text(OFFER), 60_000);
    check('B5b', /Switch.*Not now$/.test(near ?? '') && await page.evaluate((a, b) => { const x = document.querySelector(a), y = document.querySelector(b); return Boolean(x && y && (x.compareDocumentPosition(y) & Node.DOCUMENT_POSITION_FOLLOWING)); }, NEWS, OFFER), 'Main is near its limit: a switch is offered, under the news', near);
    await page.evaluate((s) => { document.querySelector(s)?.scrollIntoView({ block: 'nearest' }); return true; }, `${NEWS} [data-action="switch-now"]`);
    await sleep(500); await page.evaluate(AT_REST); await shot('07-panel-offer-under-news-1440-light');

    // B4: the panel's Switch now, with a real click, and every frame of the title bar and of the offer meanwhile.
    demand(await page.evaluate(WATCH), 'the title bar is watched');
    const offered = await page.evaluate(HOLD, 'offer', [`${OFFER} [data-action="switch-offer-switch"]`, `${OFFER} [data-action="switch-offer-dismiss"]`]);
    if (await there(`${NEWS} [data-action="switch-now"]`)) await click(`${NEWS} [data-action="switch-now"]`);
    const moved = await maybe('vega on Main', async () => runsOf(vega).at(-1) === null, 60_000);
    check('B4a', moved && runsOf(vega).length === 2 && runsOf(atlas).length === 2, 'Switch now: vega goes on on Main, in its own conversation', { atlas: runsOf(atlas), vega: runsOf(vega) });
    const after = await maybe('nobody follows', async () => { const t = await text(NEWS); return t !== null && !/follow/.test(t) ? t : null; }, 60_000);
    check('B4b', /^Back on Main: its 5-hour limit has reset[.]$/.test(after ?? ''), 'then it says only that it went back, with nothing to press', after);
    await watchOn();
    const watched = await page.evaluate(WATCHED), heldOffer = await page.evaluate(HELD, 'offer');
    check('B4c', watched.frames > 20 && watched.line === 0 && watched.moved.length === 0, 'in no frame was there a line in the title bar, and nothing in it moved', watched);
    check('B5c', offered !== null && heldOffer.frames > 20 && heldOffer.gone === 0 && heldOffer.moved.length === 0, 'the news over it says less, and in no frame did Switch or Not now move', { at: offered, ...heldOffer });
    await shot('08-panel-offer-stays-1440-light');
    reads(0.1);
    await click(`${POP} [data-account="${MAIN}"] [data-action="check-usage"]`); await away();
    demand(await maybe('the offer gone', async () => !(await there(OFFER)) && /12%/.test((await text(CHIP)) ?? ''), 60_000), 'Main has room again, as before');
    await panel(false);
    for (const width of [1440, 480]) { await size(width); const b = await page.evaluate(BAR); check(`B4d-${width}`, b.says === null && b.height === bars[width].height && JSON.stringify(b.places) === JSON.stringify(bars[width].places), 'the title bar is as it was while they followed', { was: bars[width].places, now: b.places }); }

    // E: a switch the person makes while atlas has helpers and a command at work.
    const HOLDS = 'when its 2 helpers and its command are done', ROW = `${POP} [data-accounts-holds="${atlas.id}"]`, MENU = '[data-surface="agent"] [data-action="agent-more"]';
    const switchTo = async (id) => { await panel(true); await click(`${POP} [data-account="${id}"] [data-action="account-switch"]`); await away(); };
    await size(1440);
    await until('its turn is over', () => page.evaluate((s) => document.querySelector(s)?.getAttribute('data-chat-busy') !== 'true', CHAT), 60_000);
    await switchTo(AUX); await panel(false);
    await say(atlas, 'U1643 start two helpers and a command');
    demand(await maybe('atlas on Aux', async () => runsOf(atlas).at(-1) === auxDir, 90_000), `atlas is on Aux again: ${JSON.stringify(runsOf(atlas))}`);
    demand(await maybe('they work', async () => (await text('[data-surface="agent"] [data-shells-count]')) === '3', 60_000), 'two helpers and a command of atlas are at work');
    await until('its turn is over', () => page.evaluate((s) => document.querySelector(s)?.getAttribute('data-chat-busy') !== 'true', CHAT), 60_000);
    /** Its page, with the chat beside it or folded away: where the bar's end and the page under it are. */
    const pageIn = async (width) => {
        await size(width);
        if (await page.evaluate((s) => document.querySelector(s)?.getAttribute('data-chat-place') === 'over', CHAT)) { await click(`${CHAT} [aria-label="Close chat"]`); await sleep(500); }
        await away(); await page.evaluate(AT_REST);
        return page.evaluate((menu) => { const y = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? [r.left, r.top].map(Math.round).join() : null; }; return { bar: document.querySelector('[data-title-bar]').getBoundingClientRect().height, body: y('[data-surface="agent"] [data-view-body]'), views: y('[data-surface="agent"] [data-agent-subviews]'), more: y(menu) }; }, MENU);
    };
    const chatWas = {}, pageWas = {}, ran = runsOf(atlas).length, others = runsOf(vega).length;
    for (const width of [1440, 480]) { pageWas[width] = await pageIn(width); await chatIn(width); chatWas[width] = await page.evaluate(TOP, CHAT); }
    await size(1440);
    await switchTo(MAIN);
    /** Whether all of its words show, and a click reaches its button. */
    const REACH = (box, press) => {
        const el = document.querySelector(box), b = el?.querySelector(press) ?? document.querySelector(press); if (!el || !b) return null;
        b.scrollIntoView({ block: 'nearest' });
        const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return { words: el.textContent, whole: el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth, press: b.textContent,
            // The words beside or over the button, line by line: none lies under it.
            clear: [...el.querySelectorAll('span')].filter((s) => !b.contains(s) && s.textContent.trim() && !s.querySelector('span')).every((s) => { const line = document.createRange(); line.selectNodeContents(s); return s.scrollWidth <= s.clientWidth + 1 && [...line.getClientRects()].every((q) => q.right <= r.left || q.left >= r.right || q.bottom <= r.top || q.top >= r.bottom); }), reached: Boolean(hit) && (hit === b || b.contains(hit)) && r.left >= 0 && r.right <= innerWidth };
    };
    demand(await maybe('it is held', () => there(ROW), 30_000), 'the panel names atlas');
    await pictures('09-held-panel', async (width) => {
        await panel(false); await panel(true);
        const seen = await page.evaluate(REACH, ROW, '[data-action="move-held"]');
        check(`E1-${width}`, seen?.words === `atlas switches to Main ${HOLDS}Move now` && seen.whole && seen.clear && seen.reached, 'the panel says whole what holds it, with Move now where a click reaches it and over none of the words', seen);
    });
    await panel(false);
    for (const width of [1440, 480]) {
        const at = await pageIn(width);
        check(`E2a-${width}`, JSON.stringify(at) === JSON.stringify(pageWas[width]), 'the title bar, the agent view, its views and its menu button are where they were', { was: pageWas[width], now: at });
        for (const l of ['light', 'dark']) { await theme(l); await shot(`10-held-page-${width}-${l}`); }
        await theme('light');
        await click(MENU); await until('its menu', () => there('[data-menu-move-held]'), 10_000); await sleep(400);
        const seen = await page.evaluate(REACH, '[data-menu-account]', '[data-menu-move-held]');
        check(`E2b-${width}`, seen?.words === `Switching to Main ${HOLDS}` && seen.whole && seen.reached, 'its menu says whole what holds it, with Move now under it', seen);
        for (const l of ['light', 'dark']) { await theme(l); await shot(`11-held-menu-${width}-${l}`); }
        await theme('light');
        for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await until('its menu closed', async () => !(await there('[data-menu-move-held]')), 10_000);
    }
    // A bar with room for them has the words and the button itself.
    await pageIn(1920);
    const wide = await page.evaluate(REACH, '[data-surface="agent"] [data-account-line]', '[data-action="move-held"]');
    check('E2c', wide?.words === `Switching to Main ${HOLDS}Move now` && wide.whole && wide.reached, 'in a wide window the bar itself says it, with Move now beside it', wide);
    await shot('12-held-page-1920-light');
    await chatPictures('13-held-chat', (width, t) => {
        const was = chatWas[width];
        check(`E3a-${width}`, t?.second === null && t.says.at(-1) === `· switching to Main ${HOLDS}` && (t.why ?? '').includes(HOLDS), 'the chat says it in its status line, with no second line, and whole in the tooltip', t);
        check(`E3b-${width}`, t?.oneLine && t.line.height === was.line.height && t.under === was.under && t.log === was.log, 'the line is as high as before, and the conversation begins where it did', { was: [was.line, was.under, was.log], now: [t?.line, t?.under, t?.log] });
        check(`E3c-${width}`, t?.buttons.map((b) => b.is).join() === (width === 480 ? 'chat-more' : 'move-held') && t.buttons.every((b) => b.whole), width === 480 ? 'its menu is whole, where a click reaches it' : 'Move now is whole, where a click reaches it', t?.buttons);
    });
    await chatIn(480);
    demand(await page.evaluate(HOLD, 'held', [`${CHAT} [data-chat-context]`, `${CHAT} [data-chat-frame]`]), 'the top of the chat is watched');
    await click(`${CHAT} [data-action="chat-more"]`); await until('its menu', () => there('[data-menu-move-held]'), 10_000); await sleep(400);
    const inChat = await page.evaluate(REACH, '[data-menu-account]', '[data-menu-move-held]');
    check('E4a', (inChat?.words ?? '').includes(HOLDS) && inChat.whole && inChat.reached, 'its menu says whole what holds it, with Move now under it', inChat);
    for (const l of ['light', 'dark']) { await theme(l); await shot(`14-held-chat-menu-480-${l}`); }
    await theme('light');
    check('E4b', runsOf(atlas).length === ran && runsOf(vega).length === others, 'until then nothing was started again', { atlas: runsOf(atlas), vega: runsOf(vega) });
    await click('[data-menu-move-held]'); await away();
    const moves = await maybe('atlas on Main', async () => runsOf(atlas).length > ran && runsOf(atlas).at(-1) === null, 60_000);
    check('E4c', moves && runsOf(vega).length === others, 'Move now there: atlas goes on on Main, and vega is not touched', { atlas: runsOf(atlas), vega: runsOf(vega) });
    const ends = await maybe('its line', async () => { const t = await page.evaluate(TOP, CHAT); return t?.says.at(-1) === '· on Main' ? t : null; }, 60_000);
    await watchOn();
    const heldMove = await page.evaluate(HELD, 'held');
    check('E4d', ends !== null && heldMove.frames > 20 && heldMove.gone === 0 && heldMove.moved.length === 0, 'and in no frame did its status line or the conversation under it move', { ...heldMove, now: ends });
    await size(1440);

    // D: names as people give them. How many rows the title bar has is the window's width alone.
    const rename = async (id, label) => { const r = await page.evaluate((i, l) => window.genieTest.accountsAct({ kind: 'rename', id: i, label: l }), id, label); demand(r?.ok === true, `${label}: ${JSON.stringify(r)}`); };
    await rename(MAIN, 'Riverside Print Works, shared storefront team'); await rename(AUX, 'Riverside Print Works, weekend and holiday shift');
    await until('the long name in the pill', async () => /Riverside/.test((await text(CHIP)) ?? ''), 20_000);
    const rows = async (name) => {
        const seen = {};
        for (const width of [1440, 1024, 1000, 760, 480]) {
            await size(width); await away(); const b = seen[width] = await page.evaluate(READ_TITLE_BAR);
            check(`${name}-${width}`, titleBarWhole(b), 'one row or two, every button whole, no part over another, nothing for the window to scroll', b);
            // The window's own buttons: three on Windows, 138 px in a window of that width.
            if (WIN) check(`${name}-${width}-own-buttons`, b.inset >= 120 && b.inset <= 160, 'the window’s own buttons take the room they have in a window of this width', { inset: b.inset });
            // A window of 1024 has one row, also with its own buttons in it, whatever stands there.
            // On one row there is room to say which account it is, beside its figure and the Switch.
            const names = await page.evaluate((s) => Math.round(document.querySelector(`${s} [data-account-chip-label]`)?.getBoundingClientRect().width ?? 0), CHIP);
            if (width >= 1024) check(`${name}-${width}-names-the-account`, names >= 60, 'the pill says which account it is', { px: names });
            if (width >= 1024) check(`${name}-${width}-one-row`, b.height === 36 && !b.second, 'one row of 36 px', { height: b.height, second: b.second });
            for (const look of ['light', 'dark']) { await theme(look); await shot(`${name}-${width}-${look}`); }
            await theme('light');
        }
        await size(1440); return seen;
    };
    const before = await rows('D1-long-names');
    // Over its limit, and an agent waits for it: the offer comes beside the pill.
    reads(1); await panel(false); await say(atlas, 'one more thing');
    demand(await maybe('it ran out', async () => / is out until /.test((await text(LINE)) ?? ''), 60_000), 'the title bar offers the switch');
    const out = await rows('D2-ran-out');
    for (const width of [1440, 1024, 1000, 760, 480]) check(`D3-${width}`, out[width].height === before[width].height && out[width].pageBegins === before[width].pageBegins && out[width].second === before[width].second, 'the page begins where it did before the offer came', { before: [before[width].height, before[width].pageBegins], with: [out[width].height, out[width].pageBegins] });
    // The chat's two lines about it: the words have the room, not the names on the buttons.
    const LINES = (chat) => {
        const box = document.querySelector(chat), row = box.querySelector('[data-chat-active-out]'), line = box.querySelector('[data-chat-context]'), button = row.querySelector('[data-action="switch-account"]'), words = row.querySelector('span');
        const wide = (el) => Math.round(el.getBoundingClientRect().width), high = (el) => Math.round(el.getBoundingClientRect().height);
        const first = document.createRange(); first.selectNodeContents(line.querySelector('[data-chat-account]').parentElement.firstChild);
        return { chat: wide(box), status: high(line), doing: Math.round(first.getBoundingClientRect().width), row: high(row), words: wide(words), said: words.textContent, button: button.textContent, aloud: button.getAttribute('aria-label'), title: button.getAttribute('title'),
            inside: [...row.querySelectorAll('button'), ...line.querySelectorAll('button, [data-chat-account]')].every((el) => el.getBoundingClientRect().right <= box.getBoundingClientRect().right + 1) };
    };
    for (const width of [1440, 1000, 480]) {
        await chatIn(width);
        const l = await page.evaluate(LINES, CHAT);
        check(`D4a-${width}`, l.status <= 50, 'the status line has two lines of words at most', l);
        // Whatever the hour this runs at: a limit that is over on another day says the day as well.
        const day = await page.evaluate((chat) => {
            const line = document.querySelector(chat).querySelector('[data-chat-context]'), words = line.querySelector('[data-chat-account]').parentElement.firstChild, was = words.data;
            words.data = 'Paused · rate limit · resumes Wed, Dec 30, 10:30 PM';
            const range = document.createRange(); range.selectNodeContents(words);
            const box = line.getBoundingClientRect(), said = range.getBoundingClientRect(), high = Math.round(box.height);
            words.data = was;
            return { was, high, whole: said.height > 0 && said.bottom <= box.bottom + 1 && said.right <= box.right + 1 };
        }, CHAT);
        check(`D4a-day-${width}`, /rate limit · resumes /.test(day.was ?? '') && day.high <= 50 && day.whole, 'also with the day in it, whole', day);
        check(`D4b-${width}`, l.row <= 90 && l.words >= l.chat / 2 && l.inside, 'the words of the row have more than half of its width, on four lines at most', l);
        check(`D4c-${width}`, l.button === 'Switch' && /^Switch to Riverside Print Works, /.test(l.aloud ?? '') && /Riverside/.test(l.title ?? ''), 'its button is short, and named whole on hover and aloud', l);
        for (const look of ['light', 'dark']) { await theme(look); await shot(`D4-chat-ran-out-${width}-${look}`); }
        await theme('light');
    }
    await size(1440);
    // Which widths a window really had: on Windows one that was not is a failure, and is named (scripts/real-window.mjs).
    const widths = made.said(); console.log(`WIDTHS ${widths.words}`);
    check('real-widths', widths.ok, 'on Windows every width was the window’s own', widths.words);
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
