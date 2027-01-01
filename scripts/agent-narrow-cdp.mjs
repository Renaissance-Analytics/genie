#!/usr/bin/env node
/**
 * THE AGENT VIEW WITH THE CHAT AND THE PLAN OPEN, FROM A SMALL WINDOW TO A WIDE ONE (Tynn #1297, #1306), in the real app. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/agent-narrow-cdp.mjs [out-dir]
 *
 * The built Genie, a message typed and sent with the mouse, and the stub Claude of the finished-call row (three calls at once).
 * What is said of every width is measured from the drawn letters and boxes:
 *   1440, 1280, 1024, and 720 and 480 with the chat folded: a row shows at least 25 letters of what happened (or all of it), how each call ended is in view, the agent's name
 *   can be read in the bar, nothing in the bar touches or covers anything else, and every control of 1920 is there; the edited file's name
 *   is in view, and its whole path is said on hover
 *   the ⋯ menu, opened with a click at 1280: the account's words are in it
 *   1920: every filter is in view; the boxes of every part of the view, written to layout-<width>.json, to be held against the same file of main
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

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/agent-narrow-1297'), PORT = 9521, INSPECT = 9522, started = Date.now(), sessions = [], checks = [];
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
    root = mkdtempSync(join(tmpdir(), 'genie-agent-narrow-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'finished-call-stub-claude.mjs');
    copyFileSync(resolve('scripts/finished-call-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
    const EDITED = 'docs/team/releases/2026/spring/release-notes.md', NAME = 'release-notes.md';
    writeFileSync(join(root, 'edited-file'), EDITED);
    const endCall = (n) => writeFileSync(join(root, `end-${n}`), '');
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const atlas = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'atlas' && a.provider === 'claude');
    demand(atlas, 'the seeded claude agent');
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

    const BOX = `[data-chat="pinned"][data-chat-subject="${atlas.id}"] [data-chat-composer] [data-react-fancy-prompt-input]`;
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
    const theme = async (to) => {
        await page.evaluate((v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'theme', value: v }).then(() => true, String), to);
        await until(`the ${to} theme`, () => page.evaluate((dark) => document.documentElement.classList.contains('dark') === dark, to === 'dark'), 10_000);
    };
    /** Every row of the Stream as it is drawn: how many letters of what happened can be read, and whether its end is in view. */
    const rows = () => page.evaluate(() => {
        const drawn = (el, x, y) => { const top = document.elementFromPoint(x, y); return top !== null && (el === top || el.contains(top) || top.contains(el)); };
        return [...document.querySelectorAll('[data-surface="agent"] [data-stream-row]')].map((row) => {
            // Before this change what happened had no name of its own: it is the cell after the kind.
            const main = row.querySelector('[data-main]') ?? row.querySelector('.min-w-0.flex-1'), box = main.getBoundingClientRect(), whole = (main.textContent ?? '').replace(/\s+/g, ' ').trim();
            const over = (el) => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
            const cut = over(main) || [...main.children].some(over);
            let letters = 0, file = 0;
            const walk = document.createTreeWalker(main, NodeFilter.SHOW_TEXT);
            for (let node = walk.nextNode(); node; node = walk.nextNode()) for (let i = 0; i < node.data.length; i += 1) {
                // A letter behind the edge of its own part is not read, though something else is drawn at its place.
                const part = node.parentElement.getBoundingClientRect();
                const range = document.createRange(); range.setStart(node, i); range.setEnd(node, i + 1);
                const r = range.getBoundingClientRect();
                if (r.width > 0 && r.left >= Math.max(box.left, part.left) - 1 && r.right <= Math.min(box.right, part.right) + 1 && r.top >= box.top - 3 && r.bottom <= box.bottom + 3 && drawn(main, r.left + r.width / 2, r.top + r.height / 2)) { letters += 1; if (node.parentElement.matches('[data-file]')) file += 1; }
            }
            // Where words are cut, "…" takes the place of the last of them.
            const end = row.querySelector('[data-meta]'), e = end?.getBoundingClientRect();
            const time = row.querySelector('[data-time]') ?? [...row.querySelectorAll('span')].find((s) => s.childElementCount === 0 && /^\d/.test(s.textContent));
            return {
                kind: row.querySelector('[data-kind]')?.getAttribute('data-kind') ?? null, whole, letters: Math.min(whole.length, cut ? Math.max(0, letters - 2) : letters), of: whole.length, file, lines: main.querySelector('[data-file]')?.getClientRects().length ? Math.round(main.querySelector('[data-file]').getBoundingClientRect().height / 16) : 0, path: main.getAttribute('title'),
                time: time?.innerText.trim() ?? null, hover: time?.getAttribute('title') ?? null,
                says: end?.textContent ?? null, seen: e ? [e.left + 1, e.right - 1].every((x) => drawn(end, x, e.top + e.height / 2)) : null,
            };
        });
    });
    const says = async () => (await rows()).filter((r) => ['Bash', 'mcp__notes__search', 'Edit'].includes(r.kind)).map((r) => r.says);
    const reads = async (want) => { const now = await says(); return now.length === want.length && now.every((s, i) => want[i].test(s ?? '')); };
    /** The bar: the agent's name as it is drawn, every control, and which two of its parts touch or cover each other. */
    const bar = () => page.evaluate(() => {
        const top = document.querySelector('[data-surface="agent"] [data-top-bar]'), strip = top.querySelector('[data-bar-tabs]').getBoundingClientRect();
        const tab = top.querySelector('[data-workspace-tab^="agent:"][aria-selected="true"]'), t = tab.getBoundingClientRect();
        const seen = [...document.querySelectorAll('[data-surface="agent"] :is([data-bar-trailing], [data-agent-row]) :is([data-action], [data-tab], [data-pill])')].filter((el) => { const b = el.getBoundingClientRect(); return b.width > 2 && b.height > 2; });
        const name = (el) => ['data-action', 'data-tab', 'data-pill'].map((a) => el.getAttribute(a) && `${a.slice(5)}:${el.getAttribute(a)}`).find(Boolean);
        const boxes = seen.map((el) => ({ name: name(el), b: el.getBoundingClientRect(), words: el.matches('[data-pill]') }));
        const touching = [];
        for (let i = 0; i < boxes.length; i += 1) for (let k = i + 1; k < boxes.length; k += 1) {
            const [one, two] = [boxes[i], boxes[k]], gap = one.words || two.words ? 2 : 0;
            if (one.b.left < two.b.right + gap && two.b.left < one.b.right + gap && one.b.top < two.b.bottom && two.b.top < one.b.bottom) touching.push(`${one.name} / ${two.name}`);
        }
        const page = document.querySelector('[data-surface="agent"]').getBoundingClientRect();
        const list = top.querySelector('[role="tablist"]');
        return {
            name: tab.innerText.trim(), nameSeen: t.left >= strip.left - 1 && t.right <= strip.right + 1, scrollbar: list.offsetHeight - list.clientHeight > 2 || top.querySelector('[data-bar-tabs]').offsetHeight - top.querySelector('[data-bar-tabs]').clientHeight > 2,
            controls: [...document.querySelectorAll('[data-surface="agent"] :is([data-bar-trailing], [data-agent-row]) :is([data-action], [data-tab])')].map(name), touching, outside: boxes.filter((x) => x.b.right > page.right + 1 || x.b.left < page.left - 1).map((x) => x.name),
        };
    });
    /** The filters: each is wholly in view, and none is cut by a scrollbar. */
    const chips = () => page.evaluate(() => {
        const lane = document.querySelector('[data-surface="agent"] [data-chip-lane]'), l = lane.getBoundingClientRect();
        return [...lane.querySelectorAll('button')].map((el) => { const b = el.getBoundingClientRect(); return { words: el.innerText.replace(/\s+/g, ' ').trim(), seen: b.left >= l.left - 1 && b.right <= l.right + 1 && b.top >= l.top - 1 && b.bottom <= l.bottom + 1 }; });
    });
    /** The boxes of every named part of the view, for a comparison with the same file of another build. */
    const layout = async (width) => {
        const parts = await page.evaluate(() => {
            const out = {}, count = {};
            for (const el of document.querySelectorAll('[data-surface="agent"] *')) {
                const names = el.getAttributeNames().filter((a) => a.startsWith('data-') && !a.startsWith('data-react-fancy'));
                if (names.length === 0) continue;
                const key = names.sort()[0], n = (count[key] = (count[key] ?? 0) + 1), b = el.getBoundingClientRect();
                out[`${key}#${n}`] = [b.left, b.top, b.width, b.height].map((v) => Math.round(v * 10) / 10);
            }
            return out;
        });
        writeFileSync(join(OUT, `layout-${width}.json`), JSON.stringify(parts, null, 1));
        console.log(`FACT layout ${width}: ${Object.keys(parts).length} named parts`);
    };

    await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://agent/${atlas.id}?tab=stream`);
    await press(FIELD);
    await page.send('Input.insertText', { text: 'Build it, look up the checklist and update the notes.' });
    await press(SEND);
    // The seeded agent is not started yet: its Start, when the chat offers one, is what a person presses next.
    const OK = /^ok · [0-9.]+s$/, APPLIED = /^(applied|new file)/;
    const began = await until('three calls in the Stream', async () => (await says()).length === 3, 90_000).catch(() => false);
    if (!began && await page.evaluate((sel) => Boolean(document.querySelector(sel)), '[data-action="start-agent"]')) { await press('[data-action="start-agent"]'); await until('three calls in the Stream', async () => (await says()).length === 3, 90_000); }
    await sleep(1_500);
    endCall(1); endCall(2); endCall(3);
    await until('all three to say how they ended', () => reads([OK, OK, APPLIED]), 20_000);
    await until('the turn to be over', () => page.evaluate(() => !document.querySelector('[data-surface="agent"] [data-pill$="running"]')), 20_000);
    // A press on the empty part of the sidebar: the person has left the chat, which would stay open over a narrow page (Tynn #1306).
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: 100, y: 700, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    await sleep(6_000);

    await size(1920);
    const wide = await bar(), columns = await page.evaluate(() => ({ plan: Boolean(document.querySelector('[data-plan-column]')), chat: Boolean(document.querySelector('[data-chat="pinned"]')), account: document.querySelector('[data-agent-runs-on]')?.textContent.trim() ?? null }));
    check('0-CONTROL-the-chat-and-the-plan-are-open', columns.plan && columns.chat && columns.account !== null, 'at 1920 the plan, the chat and the account’s words are on the page', columns);
    const all = await chips();
    check('1920-every-filter', all.length >= 6 && all.every((f) => f.seen), 'every filter is in view', all);
    const touched = await page.evaluate(() => {
        const card = document.querySelector('[data-index-item^="file:"]'), name = card?.querySelector('[data-file]'), b = name?.getBoundingClientRect(), c = card?.getBoundingClientRect();
        return { says: card?.innerText.trim() ?? null, name: name?.textContent ?? null, seen: Boolean(b) && b.width > 0 && b.left >= c.left && b.right <= c.right && name.scrollWidth <= name.clientWidth + 1, hover: card?.querySelector('[title]')?.getAttribute('title')?.replaceAll(String.fromCharCode(92), '/') ?? null };
    });
    check('1920-files-touched', touched.name === NAME && touched.seen && touched.hover === EDITED, 'under Files touched the file’s name is in view, its path on hover', touched);
    await layout(1920); await shot('1920');

    for (const width of [1440, 1280, 1024, 720, 480]) {
        await size(width);
        const now = await rows(), top = await bar(), filters = await chips();
        console.log(`FACT rows at ${width} :: ${JSON.stringify(now)}`);
        check(`${width}-25-letters`, now.length > 0 && now.every((r) => r.letters >= Math.min(25, r.of)), 'every row shows 25 letters of what happened, or all of it', now.map((r) => `${r.letters}/${r.of}`));
        check(`${width}-how-it-ended-is-in-view`, now.filter((r) => r.says).length >= 3 && now.every((r) => r.seen !== false), 'every call’s end can be read', now.filter((r) => r.says).map((r) => [r.says, r.seen]));
        check(`${width}-the-time`, now.every((r) => /^\d?\d\D\d\d$/.test(r.time ?? '') && /\d\d\D\d\d\D\d\d/.test(r.hover ?? '')), 'hours and minutes, the whole time on hover', now.map((r) => [r.time, r.hover]));
        check(`${width}-the-name`, top.nameSeen && top.name === 'atlas' && !top.scrollbar, 'the agent’s name is in view in the bar, with no scrollbar over it', { name: top.name, seen: top.nameSeen, scrollbar: top.scrollbar });
        check(`${width}-nothing-touches`, top.touching.length === 0 && top.outside.length === 0, 'nothing in the bar touches, covers or leaves it', { touching: top.touching, outside: top.outside });
        check(`${width}-no-control-lost`, wide.controls.every((c) => top.controls.includes(c)), 'every control of 1920 is in the bar and the row under it', top.controls);
        check(`${width}-every-filter`, filters.length >= 6 && filters.every((f) => f.seen), 'every filter is in view', filters);
        const edited = now.find((r) => r.kind === 'Edit');
        check(`${width}-the-edited-file`, edited?.whole.replaceAll('\\', '/') === EDITED && edited.file === NAME.length && edited.lines === 1 && edited.path?.replaceAll('\\', '/').endsWith(`/workspace/${EDITED}`), 'its path from the workspace, its whole name in view on one line, the whole path on hover', edited && { says: edited.whole, lines: edited.lines, name: `${edited.file}/${NAME.length}`, hover: edited.path });
        await shot(String(width));
    }
    await size(1280);
    await press('[data-surface="agent"] [data-action="agent-more"]');
    const said = await until('the menu', () => page.evaluate(() => { const el = document.querySelector('[data-menu-account]'), b = el?.getBoundingClientRect(); return b && b.width > 0 && el.contains(document.elementFromPoint(b.left + 14, b.top + b.height / 2)) ? el.textContent : null; }), 10_000).catch(() => null);
    check('1280-the-menu-says-the-account', said === columns.account, 'the ⋯ menu says which account it is on', { said, bar: columns.account });
    await shot('1280-the-menu');
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await theme('light'); await shot('1280-light'); await theme('dark');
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
    console.log(`AGENT_NARROW_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
