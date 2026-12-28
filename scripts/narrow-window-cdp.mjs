#!/usr/bin/env node
/**
 * A NARROW WINDOW (Tynn #1306), in the real app with a real mouse. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/narrow-window-cdp.mjs [out-dir]
 *
 * The stub Codex asks for an approval in its first turn, and it waits in the chat while the window gets narrow:
 *   1024  the sidebar is its icons, the chat stands beside the page
 *   720   the chat is a strip that says an approval waits; one click opens the chat at it, and it is answered there
 *   720   words typed in the chat stay through a press on the page and Esc; the sidebar opens, and a press on the page closes it
 *   480   the smallest window: a page with a form, and the chat over it
 *   a chat being typed in stands over the page when the window gets narrow, its words and caret as they were
 *   back and forth over a limit: one change; at 1440 everything is where it was
 *   a workspace's settings at 1024 and 480: nothing in them is wider than the page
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

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/narrow-window-1306'), PORT = 9545, INSPECT = 9546, started = Date.now(), sessions = [], checks = [];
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
    root = mkdtempSync(join(tmpdir(), 'genie-narrow-window-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/stub-codex.mjs'), stub); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(root, 'provider-ticks.mjs')); chmodSync(stub, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const wren = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren, 'the seeded codex agent');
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

    const BOX = `[data-chat="pinned"][data-chat-subject="${wren.id}"] [data-chat-composer] [data-react-fancy-prompt-input]`;
    const FIELD = `${BOX} textarea, ${BOX} [contenteditable="true"]`, SEND = `${BOX} [data-react-fancy-prompt-input-send]`;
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
    const key = async (name) => { for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: 27 }); await sleep(300); };
    /** What a person sees of the window's three parts. */
    const seen = () => page.evaluate((field) => {
        const box = (el) => { const b = el?.getBoundingClientRect(); return b ? { left: Math.round(b.left), width: Math.round(b.width) } : null; };
        const chat = document.querySelector('[data-chat="pinned"]'), rail = document.querySelector('[data-rail]'), strip = document.querySelector('[data-chat-strip]'), main = document.querySelector('main');
        const card = chat.querySelector('[data-approval]'), b = card?.getBoundingClientRect(), input = document.querySelector(field);
        const caretIn = (el) => {
            const at = window.getSelection();
            if (!el || !at.anchorNode || !el.contains(at.anchorNode)) return null;
            const before = document.createRange(); before.selectNodeContents(el); before.setEnd(at.anchorNode, at.anchorOffset);
            return before.toString().length;
        };
        const inView = (el) => { const c = el?.getBoundingClientRect(); return Boolean(c) && c.width > 0 && c.top >= 0 && c.bottom <= window.innerHeight && el.contains(document.elementFromPoint(c.left + c.width / 2, c.top + c.height / 2)); };
        return {
            width: window.innerWidth, sidebar: rail.getAttribute('data-rail'), rail: box(rail), chat: chat.getAttribute('data-chat-place'), chatBox: box(chat), page: box(main),
            strip: strip && strip.checkVisibility({ visibilityProperty: true }) ? { name: strip.getAttribute('aria-label'), waits: strip.querySelector('[data-chat-strip-approvals]')?.innerText.trim() ?? null } : null,
            approval: card ? { seen: b.bottom <= window.innerHeight && [...card.querySelectorAll('[data-approval-option]')].every(inView), focus: Boolean(document.activeElement?.contains(card)) && document.activeElement !== document.body } : null,
            toast: document.querySelectorAll('[data-approval-toast]').length, scrolls: document.documentElement.scrollWidth > window.innerWidth,
            words: input?.value ?? input?.textContent ?? null, typing: document.activeElement === input, caret: caretIn(input),
        };
    }, FIELD);
    const state = (what, ok, ms = 8_000) => until(what, async () => { const now = await seen(); return ok(now) ? now : null; }, ms).catch(seen);

    await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://agent/${wren.id}?tab=stream`);
    await press(FIELD);
    await page.send('Input.insertText', { text: 'Bring the database up to date.' });
    await press(SEND);
    const APPROVAL = '[data-chat="pinned"] :is([data-approval], [data-approval-marker])';
    const asked = () => page.evaluate((sel) => Boolean(document.querySelector(sel)), APPROVAL);
    if (!await until('the approval', asked, 40_000).catch(() => false)) { await press('[data-action="start-agent"]'); await until('the approval after Start', asked, 90_000); }
    await sleep(1_500);
    const wide = await seen();
    check('0-CONTROL-1440', wide.sidebar === 'expanded' && wide.chat === 'docked' && wide.strip === null && wide.page.width >= 480, 'at 1440 all three stand beside each other', wide);

    await size(1024);
    let now = await state('1024', (n) => n.sidebar === 'collapsed' && n.chat === 'docked');
    check('1024-the-sidebar-is-its-icons', now.sidebar === 'collapsed' && now.chat === 'docked' && now.page.width >= 480 && !now.scrolls, 'the page has 480 px, the chat is beside it', now);
    await shot('1024');

    await size(720);
    now = await state('720', (n) => n.chat === 'folded');
    check('720-an-approval-waits-on-the-strip', now.sidebar === 'collapsed' && now.chat === 'folded' && now.page.width >= 480 && now.strip?.waits === '1' && /1 approval waits for you/.test(now.strip.name) && !now.scrolls, 'the page has 480 px, the strip says an approval waits', now);
    await shot('720-an-approval-waits');
    await press('[data-chat-strip]');
    now = await state('the chat over the page', (n) => n.chat === 'over' && n.approval?.seen);
    check('720-the-chat-opens-at-the-approval', now.chat === 'over' && now.approval?.seen && now.approval.focus && now.chatBox.width === 380 && now.page.width >= 480, 'one click: the chat stands over the page at the approval, all of whose answers are in view', now);
    await shot('720-the-chat-at-the-approval');
    await press('[data-chat="pinned"] [data-approval-option][data-tone="ok"]');
    now = await state('the approval to be answered', (n) => n.approval === null);
    check('720-answered-there', now.approval === null && now.chat === 'over', 'it was answered there, and the chat stays', now);

    await press(FIELD);
    await page.send('Input.insertText', { text: 'And then the notes' });
    const spot = await page.evaluate(() => { for (let y = window.innerHeight - 80; y > 150; y -= 20) for (let x = 80; x < window.innerWidth - 400; x += 20) { const el = document.elementFromPoint(x, y); if (el?.closest('main') && !el.closest('button, a, input, textarea, [role="button"]')) return { x, y }; } return null; });
    demand(spot, 'a place of the page beside the chat');
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...spot, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    await sleep(500); now = await seen();
    check('720-a-press-on-the-page-leaves-the-chat', now.chat === 'over' && now.words === 'And then the notes', 'the chat stays over the page', now);
    await press(FIELD); await key('Escape');
    now = await state('the chat to fold', (n) => n.chat === 'folded');
    check('720-esc-closes-it-and-keeps-the-words', now.chat === 'folded' && now.words === 'And then the notes' && now.strip?.waits === null, 'Esc folds the chat, its words are kept, and nothing waits on the strip', now);

    await press('[data-rail-tool="expand"]');
    now = await state('the sidebar over the page', (n) => n.sidebar === 'expanded');
    check('720-the-sidebar-opens-over-the-page', now.sidebar === 'expanded' && now.rail.width === 208 && now.page.width >= 480 && now.chat === 'folded', 'the whole sidebar, and the page keeps its place', now);
    await shot('720-the-sidebar');
    await press('[data-narrow-cover]');
    now = await state('the sidebar to fold', (n) => n.sidebar === 'collapsed');
    check('720-a-press-on-the-page-closes-the-sidebar', now.sidebar === 'collapsed', 'it is its icons again', now);

    await press('[data-rail="collapsed"] [data-nav="genie://settings"]');
    await until('Settings', () => page.evaluate(() => Boolean(document.querySelector('[data-surface="settings"]'))), 20_000);
    /** The form's fields and buttons that lie in the page and can be read whole across it. */
    const form = () => page.evaluate(() => {
        const main = document.querySelector('main').getBoundingClientRect();
        const all = [...document.querySelectorAll('[data-surface="settings"] :is(input, button, select, textarea, [role="switch"])')].map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0);
        return { of: all.length, cut: [...document.querySelectorAll('[data-surface="settings"] :is(input, button, select, textarea, [role="switch"])')].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && (b.left < main.left - 1 || b.right > main.right + 1); }).map((el) => el.getAttribute('aria-label') ?? el.getAttribute('data-action') ?? el.innerText), narrowWords: Math.round(Math.min(...[...document.querySelectorAll('[data-setting] > :first-child, [data-primary-workspace] > :first-child')].map((el) => el.getBoundingClientRect().width))), whole: all.filter((b) => b.left >= main.left - 1 && b.right <= main.right + 1).length, page: Math.round(main.width) };
    });
    const at720 = await form();
    check('720-room-for-a-form', at720.of > 0 && at720.whole === at720.of && at720.page >= 480, 'every control of the Settings page lies in the page', at720);
    await shot('720-a-form');
    await size(480);
    const at480 = await form(); now = await seen();
    check('480-room-for-a-form', at480.of > 0 && at480.whole === at480.of && at480.narrowWords >= 144 && now.page.width === 392 && !now.scrolls, 'at the smallest window all but the two strips is the page', { ...at480, ...now });
    await shot('480');
    await press('[data-chat-strip]');
    now = await state('the chat over the page', (n) => n.chat === 'over');
    check('480-the-chat-over-the-page', now.chat === 'over' && now.chatBox.width === 380 && now.words === 'And then the notes' && now.typing && now.caret === now.words.length, 'the chat with its words, ready to type after them', now);
    await shot('480-the-chat');
    await press('[data-chat="pinned"] [aria-label="Close chat"]');

    await size(1440);
    now = await state('all back', (n) => n.chat === 'docked' && n.sidebar === 'expanded');
    check('1440-everything-is-back', now.sidebar === 'expanded' && now.chat === 'docked' && now.strip === null && JSON.stringify([now.rail, now.chatBox]) === JSON.stringify([wide.rail, wide.chatBox]), 'the sidebar and the chat are where they were', now);

    await press(FIELD);
    await page.evaluate((sel) => { const words = document.createTreeWalker(document.querySelector(sel), NodeFilter.SHOW_TEXT).nextNode(); window.getSelection().collapse(words, 3); return true; }, FIELD);
    const before = await seen();
    await size(720);
    now = await seen();
    check('720-a-chat-being-typed-in-stays', before.typing && before.caret === 3 && now.chat === 'over' && now.typing && now.words === before.words && now.caret === before.caret, 'typing in it while the window gets narrow: over the page, the same words, caret and focus', { before: before.caret, ...now });
    await shot('720-typing-in-it');

    // Its words are taken out again: with none it folds at the limit, with some it goes over the page (shown above).
    await press(FIELD);
    for (const [key, code, commands] of [['a', 65, ['selectAll']], ['Backspace', 8, ['deleteBackward']]]) {
        await page.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, windowsVirtualKeyCode: code, modifiers: key === 'a' ? 2 : 0, commands });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code });
    }
    await until('an empty box', async () => (await seen()).words === '', 10_000);
    await press('[data-chat="pinned"] [aria-label="Close chat"]');

    await size(1000);
    await page.evaluate(() => { window.places = [document.querySelector('[data-chat="pinned"]').getAttribute('data-chat-place')]; new MutationObserver(() => window.places.push(document.querySelector('[data-chat="pinned"]').getAttribute('data-chat-place'))).observe(document.querySelector('[data-chat="pinned"]'), { attributeFilter: ['data-chat-place'] }); return true; });
    for (let turn = 0; turn < 6; turn += 1) for (const width of [912, 908, 906, 903, 906, 909, 920]) { await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(60); }
    await sleep(500);
    const places = await page.evaluate('window.places');
    check('no-jumping-at-the-limit', JSON.stringify(places) === JSON.stringify(['docked', 'folded']), 'six times back and forth over the limit: the chat folds once', places);

    // A workspace's settings (Tynn #1356): nothing in it is wider than the page, so it never scrolls sideways.
    await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://workspace/${wren.workspaceId}?view=settings`);
    await until('the workspace’s settings', () => page.evaluate(() => Boolean(document.querySelector('[data-repos] li') && document.querySelector('[data-form="add-repo"]'))), 30_000);
    for (const width of [1024, 480]) {
        await size(width);
        const room = await page.evaluate(() => {
            let pane = document.querySelector('[data-repos]').parentElement;
            while (pane && !['auto', 'scroll'].includes(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
            const right = pane.getBoundingClientRect().left + pane.clientWidth;
            const past = [...pane.querySelectorAll('*')].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.right > right + 1; });
            return { page: pane.clientWidth, tooWide: pane.scrollWidth - pane.clientWidth, past: past.filter((el) => !past.some((o) => o !== el && el.contains(o))).slice(0, 12).map((el) => `${el.closest('[data-ws-card]')?.getAttribute('data-ws-card') ?? ''}: ${el.getAttribute('data-action') ?? el.getAttribute('name') ?? el.textContent.trim().slice(0, 40)}`) };
        });
        check(`${width}-a-workspace-s-settings-fit`, room.page > 0 && room.tooWide <= 0, 'nothing in them is wider than the page', room);
        const apart = await page.evaluate(() => [...document.querySelectorAll('[data-repos] li')].filter((row) => {
            const [open, remove] = ['open-repo', 'remove-repo'].map((action) => row.querySelector(`[data-action="${action}"]`)?.getBoundingClientRect().top);
            return remove !== undefined && Math.abs(open - remove) > 2;
        }).map((row) => row.getAttribute('data-repo')));
        check(`${width}-a-repo-s-buttons-stay-together`, apart.length === 0, 'Open and Remove of a repo are on one line', apart);
        await page.evaluate(() => { document.querySelector('[data-repos]').scrollIntoView({ block: 'center' }); return true; });
        await shot(`${width}-a-workspace-s-settings`);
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
    console.log(`NARROW_WINDOW_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
