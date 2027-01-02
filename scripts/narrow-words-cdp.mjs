#!/usr/bin/env node
/**
 * WORDS AND BUTTONS IN A NARROW COLUMN (Tynn #1306), in the real app with a real mouse. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/narrow-words-cdp.mjs queued|first-run|tabs|notice [out-dir]
 *
 * With the chat open, at Genie's own window size (1280 x 820), 1024 x 768 and 960 x 768:
 *   queued     a message sent while the turn waits: Withdraw and Edit under it stand on one line each, whole
 *   first-run  nothing set up: "Pick a folder to work in" has room for its words and its buttons are whole (Tynn #1072), and
 *              Settings keeps 400 px beside the chat (Tynn #1025); both also with the chat pulled as wide as it goes
 *   tabs       a workspace with eight agents at 1024, 1440 and 1920 px: the strip says how many tabs are out of view, a click lists
 *              them by name and state and opens one, and the tab on screen is always wholly in view
 *   notice     an approval that arrives is said once (Tynn #1316): its card, or the open chat, and never the small notice as well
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

const WIN = process.platform === 'win32', MODE = process.argv[2], OUT = resolve(process.argv[3] ?? 'ci-out/narrow-words-1306'), PORT = 9547, INSPECT = 9548, started = Date.now(), sessions = [], checks = [];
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
    demand(['queued', 'first-run', 'tabs', 'notice'].includes(MODE), 'say which: queued, first-run, tabs or notice');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-narrow-words-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/stub-codex.mjs'), stub); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(root, 'provider-ticks.mjs')); chmodSync(stub, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub };
    if (MODE !== 'first-run') execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const wren = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren || MODE === 'first-run', 'the seeded codex agent');
    // Eight agents, named for what they do: the seeded two and six more like the first.
    const MORE = ['release-manager', 'docs-writer', 'api-reviewer', 'test-runner', 'support-triage', 'data-importer'].map((name, i) => ({ name, id: `agent_${String(i + 1).repeat(32)}` }));
    if (MODE === 'tabs') {
        const all = json(join(runtime, 'agents.json')), like = all.find((a) => a.name === 'atlas');
        writeFileSync(join(runtime, 'agents.json'), JSON.stringify([...all, ...MORE.map((m) => ({ ...like, ...m }))]));
    }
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
    const size = async (width, height = 768) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(1_200); };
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
    /** Each of these as it is drawn: its words, on how many lines, and whether it lies whole in its row and can be seen there. */
    const drawn = (selector) => page.evaluate((sel) => [...document.querySelectorAll(sel)].map((el) => {
        const range = document.createRange(); range.selectNodeContents(el);
        const tops = []; for (const r of range.getClientRects()) if (r.width > 0 && !tops.some((t) => Math.abs(t - r.top) < 6)) tops.push(r.top);
        const b = el.getBoundingClientRect(), row = el.closest('li, [data-chat-queued]').getBoundingClientRect(), hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
        return { words: el.textContent.trim(), lines: tops.length, width: Math.round(b.width), whole: b.left >= row.left - 1 && b.right <= row.right + 1 && b.right <= window.innerWidth && Boolean(hit) && (el === hit || el.contains(hit) || hit.contains(el)) };
    }), selector);
    const SIZES = [[1280, 820], [1024, 768], [960, 768]];

    if (MODE === 'queued') {
        const BOX = `[data-chat="pinned"][data-chat-subject="${wren.id}"] [data-chat-composer]`, FIELD = `${BOX} [role="textbox"]`, SEND = `${BOX} [data-react-fancy-prompt-input-send]`;
        await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://agent/${wren.id}?tab=stream`);
        const say = async (text) => { await press(FIELD); await page.send('Input.insertText', { text }); await press(SEND); };
        await say('Bring the database up to date.');
        await until('the approval', () => page.evaluate(() => Boolean(document.querySelector('[data-chat="pinned"] :is([data-approval], [data-approval-marker])'))), 90_000);
        await say('Then write it in the notes.');
        await until('the queued message', async () => (await drawn('[data-chat-queued] button')).length === 2, 60_000);
        for (const [width, height] of SIZES) {
            await size(width, height);
            const buttons = await drawn('[data-chat-queued] button'), words = await drawn('[data-chat-queued] > span');
            check(`${width}-withdraw-and-edit-are-whole`, JSON.stringify(buttons.map((b) => [b.words, b.lines, b.whole])) === JSON.stringify([['Withdraw', 1, true], ['Edit', 1, true]]), 'each on one line, wholly in view', buttons);
            check(`${width}-why-it-waits`, words.length === 1 && words[0].whole && words[0].lines <= 2, 'why it waits, beside them', words);
            await shot(`queued-${width}`);
        }
    } else if (MODE === 'notice') {
        await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
        await size(1024);
        await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://agent/${wren.id}?tab=stream`);
        // Every small notice that is drawn from here on, however short it stands.
        await page.evaluate(() => {
            window.smallNotices = [];
            const read = () => { for (const el of document.querySelectorAll('[data-alert-toast]')) if (!window.smallNotices.includes(el.innerText)) window.smallNotices.push(el.innerText); };
            new MutationObserver(read).observe(document.body, { childList: true, subtree: true });
            return true;
        });
        const said = () => page.evaluate(() => ({ cards: document.querySelectorAll('[data-approval-toast]').length, small: window.smallNotices, inFront: document.hasFocus(), chat: document.querySelector('[data-chat="pinned"]').getAttribute('data-chat-place'), inChat: document.querySelectorAll('[data-chat="pinned"] [data-approval]').length }));
        const BOX = `[data-chat="pinned"][data-chat-subject="${wren.id}"] [data-chat-composer]`;
        await press(`${BOX} [role="textbox"]`); await page.send('Input.insertText', { text: 'Bring the database up to date.' }); await press(`${BOX} [data-react-fancy-prompt-input-send]`);
        await until('the approval', async () => (await said()).cards === 1, 90_000); await sleep(800);
        let now = await said();
        check('1024-the-card-alone', now.inFront && now.cards === 1 && !now.small.some((s) => /approval/i.test(s)), 'its card, and no small notice at any moment', now);
        await shot('notice-1024');
        await size(720); await press('[data-chat-strip]');
        now = await until('the chat over the page', async () => { const n = await said(); return n.chat === 'over' && n.inChat === 1 ? n : null; }).catch(said); await sleep(800);
        now = await said();
        check('720-the-open-chat-alone', now.inFront && now.cards === 0 && now.inChat === 1 && !now.small.some((s) => /approval/i.test(s)), 'in the chat, with no card and no small notice', now);
        await shot('notice-720-the-chat');

        // The page behind the chat has the request too: nothing of it is reached unseen, by a key or through the chat.
        const behind = await page.evaluate(() => {
            const chat = document.querySelector('[data-chat="pinned"]'), left = chat.getBoundingClientRect().left;
            const under = [...document.querySelectorAll('[data-toast-region] :is(button, input, a[href])')].filter((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.top >= 0 && r.bottom <= window.innerHeight && r.left + r.width / 2 > left && r.right <= window.innerWidth; });
            return { under: under.length, through: under.filter((el) => { const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return el.contains(hit); }).map((el) => el.textContent.trim()) };
        });
        check('720-no-press-goes-through-the-chat', behind.under > 0 && behind.through.length === 0, 'what lies under the chat gets no press', behind);
        const tabbed = async (shift) => {
            const went = [];
            for (let i = 0; i < 70; i++) {
                for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: shift ? 8 : 0 });
                went.push(await page.evaluate(() => { const el = document.activeElement, r = el.getBoundingClientRect(), left = document.querySelector('[data-chat="pinned"]').getBoundingClientRect().left; return { in: el.closest('[data-chat="pinned"]') ? 'chat' : el.closest('[data-toast-region]') ? 'page' : 'other', name: (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 40), unseen: Boolean(el.closest('[data-toast-region]')) && r.left + r.width / 2 > left }; }));
            }
            return { page: went.filter((w) => w.in === 'page').length, chat: went.filter((w) => w.in === 'chat').length, unseen: went.filter((w) => w.unseen).map((w) => w.name) };
        };
        for (const [name, shift] of [['tab', false], ['shift-tab', true]]) {
            const went = await tabbed(shift);
            check(`720-${name}-stops-at-nothing-unseen`, went.page > 0 && went.chat > 0 && went.unseen.length === 0, 'the page and the chat are both gone through, and nothing under the chat has the focus', went);
        }

        // Answered on the page: both cards say so and go in the same draw.
        await page.evaluate(() => {
            window.bothCards = [];
            const read = () => {
                const at = ['[data-toast-region] [data-surface="agent"] [data-approval]', '[data-chat="pinned"] [data-approval]'].map((sel) => document.querySelector(sel));
                const now = at.map((el) => (el === null ? 'gone' : el.querySelector('[data-approval-sending]') ? 'sending' : 'asks')).join('+');
                if (window.bothCards.at(-1) !== now) window.bothCards.push(now);
            };
            read(); new MutationObserver(read).observe(document.body, { childList: true, subtree: true, attributes: true });
            return true;
        });
        await press('[data-surface="agent"] [data-approval] [data-approval-option][data-tone="ok"]');
        const seen = await until('both to go', async () => { const all = await page.evaluate(() => window.bothCards); return all.at(-1) === 'gone+gone' ? all : null; }).catch(() => page.evaluate(() => window.bothCards));
        check('720-answered-in-one-place-gone-in-both', seen[0] === 'asks+asks' && seen.includes('sending+sending') && seen.at(-1) === 'gone+gone' && seen.every((s) => s.split('+')[0] === s.split('+')[1]), 'both say it is being sent, and both go at once', seen);
        await shot('notice-720-answered');
    } else if (MODE === 'tabs') {
        const at = MORE[5];
        /** The strip as it is drawn: every tab and whether it is wholly in view, the one on screen, and what the button says. */
        const strip = () => page.evaluate(() => {
            const bar = document.querySelector('[data-surface="agent"] [data-top-bar], [data-top-bar]'), room = bar.querySelector('[data-bar-tabs]').getBoundingClientRect(), list = bar.querySelector('[role="tablist"]'), view = list.getBoundingClientRect(), more = bar.querySelector('[data-action="more-tabs"]');
            const tabs = [...list.querySelectorAll('[data-workspace-tab]')].map((el) => { const b = el.getBoundingClientRect(); return { tab: el.getAttribute('data-workspace-tab'), on: el.getAttribute('aria-selected') === 'true', whole: !el.hasAttribute('data-not-drawn') && b.left >= view.left - 1 && b.right <= view.right + 1 }; });
            const m = more?.getBoundingClientRect();
            return { tabs: tabs.length, on: tabs.find((t) => t.on) ?? null, away: tabs.filter((t) => !t.whole).map((t) => t.tab), says: more?.getAttribute('aria-label') ?? null, button: m ? m.width > 0 && m.left >= Math.max(...[...list.querySelectorAll('[data-workspace-tab]:not([data-not-drawn])')].map((el) => el.getBoundingClientRect().right)) - 1 && m.right <= room.right + 1 : null, scrollbar: list.offsetHeight - list.clientHeight > 2 };
        });
        const menu = () => page.evaluate(() => [...document.querySelectorAll('[data-hidden-tab]')].map((el) => { const b = el.getBoundingClientRect(); return { tab: el.getAttribute('data-hidden-tab'), words: el.innerText.replace(/\s+/g, ' ').trim(), seen: b.width > 0 && b.left >= 0 && b.right <= window.innerWidth && b.top >= 0 && b.bottom <= window.innerHeight }; }));
        for (const [width, height] of [[1024, 768], [1440, 900], [1920, 1080]]) {
            await size(width, height);
            await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://agent/${at.id}?tab=stream`);
            await until('its page', async () => (await strip()).on?.tab === `agent:${at.id}`, 30_000); await sleep(600);
            const now = await strip();
            check(`${width}-the-agents-tab-is-in-view`, now.tabs >= 13 && now.on.whole && !now.scrollbar, 'the tab on screen is wholly in view, with no scrollbar', now);
            check(`${width}-the-strip-says-there-is-more`, now.away.length === 0 ? now.says === null : now.button === true && now.says?.startsWith(`${now.away.length} more tab`), 'how many tabs are out of view, or no button when none is', now);
            await shot(`tabs-${width}`);
            // With the agent's own controls in one menu (Tynn #1664) all of them fit at 1920, and there is nothing to list.
            if (width === 1920) { check('1920-all-are-in-view', now.away.length === 0 && now.says === null, 'eight agents fit here, and no button says there is more', now); continue; }
            check(`${width}-CONTROL-some-are-out-of-view`, now.away.length > 0, 'eight agents do not fit here', now.away);
            await press('[data-action="more-tabs"]');
            await until('the menu', async () => (await menu()).length > 0); await sleep(300);
            const listed = await menu();
            check(`${width}-the-menu-lists-them`, JSON.stringify(listed.map((l) => l.tab)) === JSON.stringify(now.away) && listed.every((l) => l.seen && l.words !== ''), 'every tab out of view, in order, each in the window', listed);
            await shot(`tabs-${width}-the-menu`);
            const agent = now.away.find((t) => t.startsWith('agent:'));
            demand(agent, 'an agent out of view');
            await press(`[data-hidden-tab="${agent}"]`);
            const there = await until('its page', async () => { const s = await strip(); return s.on?.tab === agent && s.on.whole ? s : null; }, 20_000).catch(strip);
            check(`${width}-a-click-opens-an-agent`, there.on?.tab === agent && there.on.whole, 'its page is open and its tab in view', there.on);
            if (there.away.includes('settings')) { await press('[data-action="more-tabs"]'); await press('[data-hidden-tab="settings"]'); } else await press('[data-workspace-tab="settings"]');
            const last = await until('the workspace’s Settings', async () => { const s = await strip(); return s.on?.tab === 'settings' && s.on.whole ? s : null; }, 20_000).catch(strip);
            check(`${width}-and-the-last-tab`, last.on?.tab === 'settings' && last.on.whole, 'the workspace’s Settings, by a click', { before: there.away.includes('settings') ? 'out of view' : 'in view', on: last.on });
            await shot(`tabs-${width}-the-last`);
        }
    } else {
        await page.evaluate((hash) => { window.location.hash = hash; return true; }, '#genie://dashboard');
        await until('the two steps', async () => (await drawn('[data-step="pick-folder"] .flex-1')).length === 1, 60_000);
        const step = async (name) => {
            const words = await drawn('[data-step="pick-folder"] .flex-1'), buttons = await drawn('[data-step] button');
            check(`${name}-the-step-has-room`, words.length === 1 && words[0].whole && words[0].lines <= 2 && words[0].width >= 128, 'what the step asks, on two lines at most', words);
            check(`${name}-its-buttons-are-whole`, buttons.length >= 3 && buttons.every((b) => b.whole && b.lines === 1), 'each on one line, wholly in its row', buttons);
            await shot(`first-run-${name}`);
        };
        const settings = async (name) => {
            const now = await page.evaluate(() => {
                const at = document.querySelector('main').getBoundingClientRect(), chat = document.querySelector('[data-chat="pinned"]');
                const controls = [...document.querySelectorAll('[data-surface="settings"] :is(input, button, select, [role="switch"])')].map((el) => el.getBoundingClientRect()).filter((r) => r.width > 0);
                const words = [...document.querySelectorAll('[data-setting] > :first-child, [data-primary-workspace] > :first-child')].map((el) => Math.round(el.getBoundingClientRect().width));
                return { page: Math.round(at.width), chat: chat.getAttribute('data-chat-place'), chatWidth: Math.round(chat.getBoundingClientRect().width), controls: controls.length, whole: controls.filter((r) => r.left >= at.left - 1 && r.right <= at.right + 1).length, words: Math.min(...words) };
            });
            check(`${name}-settings-keeps-its-width`, now.page >= 400 && now.chat === 'docked' && now.controls > 0 && now.whole === now.controls && now.words >= 144, 'at least 400 px beside the chat, every control in it, 9 rem for a setting’s words', now);
            await shot(`settings-${name}`);
        };
        const to = async (hash, selector) => { await page.evaluate((h) => { window.location.hash = h; return true; }, hash); await until(selector, () => page.evaluate((sel) => Boolean(document.querySelector(sel)), selector), 20_000); await sleep(300); };
        const both = async (name) => { await to('#genie://dashboard', '[data-step="pick-folder"]'); await step(name); await to('#genie://settings', '[data-primary-workspace]'); await settings(name); };
        for (const [width, height] of SIZES) { await size(width, height); await both(String(width)); }

        // The chat pulled as wide as it goes, by its edge.
        await size(1280, 820);
        const edge = await page.evaluate(() => { const r = document.querySelector('[data-chat-resize]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        const before = await page.evaluate(() => document.querySelector('[data-chat="pinned"]').getBoundingClientRect().width);
        await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...edge, button: 'left', buttons: 1, clickCount: 1 });
        for (const x of [edge.x - 60, edge.x - 200, 60]) { await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: edge.y, button: 'left', buttons: 1 }); await sleep(120); }
        await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 60, y: edge.y, button: 'left', buttons: 0, clickCount: 1 });
        await sleep(600);
        const after = await page.evaluate(() => document.querySelector('[data-chat="pinned"]').getBoundingClientRect().width);
        check('CONTROL-the-chat-is-wider', after > before + 40, 'pulled by its edge the chat is wider', { before, after });
        await both('1280-widest-chat');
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
    console.log(`NARROW_WORDS_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
