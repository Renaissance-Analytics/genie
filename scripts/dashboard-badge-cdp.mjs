#!/usr/bin/env node
/**
 * WHAT WAITS HAS ITS OWN ROOM ON THE DASHBOARD'S ROW (Tynn #1337), in the real app with a real mouse. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/dashboard-badge-cdp.mjs [out-dir] [long|many]
 *
 * One agent waits on an approval and has a plan, so its row has a badge and a current target. At 1024, 1280 and 1440 px, with
 * the chat as wide as it opens and as narrow as it goes, and at 720 px, where it folds away: the badge stands inside the Status
 * column, over nothing, named in full; no cell lies over the next; nothing scrolls sideways; and the badge opens what waits.
 * It keeps its colour as a count, and opens the same. `long`: a long agent and workspace name beside an approval and a question.
 * `many`: twelve questions beside the approval. Exit 0 all proven, 1 not: every state is measured, also after one is wrong.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/dashboard-badge-1337'), MODE = process.argv[3] ?? 'one', PORT = 9565, INSPECT = 9566, started = Date.now(), sessions = [], checks = [];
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
    root = mkdtempSync(join(tmpdir(), 'genie-dashboard-badge-')); const workspace = join(root, MODE === 'long' ? 'customer-notifications-and-billing' : 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'stub-codex.mjs');
    copyFileSync(resolve('scripts/stub-codex.mjs'), stub); copyFileSync(resolve('scripts/provider-ticks.mjs'), join(root, 'provider-ticks.mjs')); chmodSync(stub, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub };
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const agents = json(join(runtime, 'agents.json')) ?? [], wren = agents.find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren, 'the seeded agent');
    if (MODE === 'long') { wren.name = 'release-and-migrations'; writeFileSync(join(runtime, 'agents.json'), JSON.stringify(agents)); }
    const QUESTIONS = MODE === 'long' ? 1 : MODE === 'many' ? 12 : 0;
    if (QUESTIONS) writeFileSync(join(runtime, 'attention.json'), JSON.stringify({ lists: [], finished: [], questions: Array.from({ length: QUESTIONS }, (_, i) => ({ id: `q_badge000${i}`, key: `badge-${i}`, agentId: wren.id, agentName: wren.name, workspaceId: wren.workspaceId, questions: [{ header: `Step ${i + 1}`, question: `Which way for step ${i + 1}?`, options: [{ label: 'This' }, { label: 'That' }] }], priority: 'normal', askedAt: new Date(started - 60_000).toISOString() })) }));
    const NAMES = ['1 approval', ...(QUESTIONS ? [`${QUESTIONS} question${QUESTIONS === 1 ? '' : 's'}`] : [])];
    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    if (process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE)) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    const target = await until('the main window', async () => mainWindow(await targets(PORT)), 240_000);
    page = await Cdp.connect(target.webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0])).webSocketDebuggerUrl);
    await page.send('Page.enable');
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    hostRecord = json(join(runtime, 'host.json'));
    const size = async (width, height = 768) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(1_200); };
    await size(1440);

    await closeWhatsNew((expression) => page.evaluate(expression));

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

    const COMMAND = join(tmpdir(), 'genie-stub-codex-command');
    writeFileSync(COMMAND, JSON.stringify({ owner: process.pid, command: 'npm run lint' }));
    const at = (hash) => page.evaluate((h) => { window.location.hash = h; return true; }, hash);
    await page.evaluate(() => window.genieTest.features.act({ kind: 'settings.set', key: 'do_not_disturb', value: true }).then(() => true));
    await at(`#genie://agent/${wren.id}?tab=stream`);
    const CHAT = `[data-chat="pinned"][data-chat-subject="${wren.id}"]`;
    await press(`${CHAT} [data-chat-composer] [role="textbox"]`); await page.send('Input.insertText', { text: 'Check the project.' }); await press(`${CHAT} [data-chat-composer] [data-react-fancy-prompt-input-send]`);
    await until('the request', () => page.evaluate(async (id) => (await window.genieTest.agentDetail(id))?.session?.pendingApproval, wren.id), 60_000);
    await at('#genie://dashboard');
    const BADGE = `[data-agent="${wren.id}"] [data-waiting-badge="approval"]`;
    await until('its badge', () => page.evaluate((s) => Boolean(document.querySelector(s)), BADGE));

    /** The row and the header as they stand. `over`: what a cell's own content reaches past the start of the next cell. */
    const measure = () => page.evaluate((id) => {
        const row = document.querySelector(`[data-agent="${id}"]`), badges = [...row.querySelectorAll('[data-waiting-badge]')], table = document.querySelector('[data-dashboard-table]');
        const box = (el) => { const r = el.getBoundingClientRect(); return { left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10 }; };
        const cells = [...row.querySelectorAll(':scope > [data-column]')];
        const over = cells.slice(0, -1).map((cell, i) => {
            const next = cells[i + 1].getBoundingClientRect().left, reach = Math.max(...[cell, ...cell.querySelectorAll('span, button, svg')].filter((el) => el.checkVisibility()).map((el) => el.getBoundingClientRect().right));
            return [cell.dataset.column, Math.round((reach - next) * 10) / 10];
        }).filter(([, by]) => by > 0.5);
        const free = (badge) => { const b = badge.getBoundingClientRect(); return [0.1, 0.5, 0.9].every((x) => { const hit = document.elementFromPoint(b.left + b.width * x, b.top + b.height / 2); return Boolean(hit) && (hit === badge || badge.contains(hit)); }); };
        return {
            columns: cells.map((c) => c.dataset.column), headers: [...document.querySelectorAll('[data-column-header]')].map((h) => h.dataset.columnHeader),
            status: box(row.querySelector('[data-column="status"]')), badges: badges.map((badge) => { const c = getComputedStyle(badge); return { ...box(badge), text: badge.textContent.trim(), name: badge.getAttribute('aria-label') ?? badge.textContent.trim(), title: badge.title, free: free(badge), colour: [c.color, c.backgroundColor, c.borderTopColor].join(' ') }; }), over,
            chat: document.querySelector('[data-chat="pinned"]')?.getAttribute('data-chat-place') ?? null, chatWidth: Math.round(document.querySelector('[data-chat="pinned"]')?.getBoundingClientRect().width ?? 0),
            board: Math.round(table.getBoundingClientRect().width), scrolls: table.scrollWidth > table.clientWidth + 1 || document.documentElement.scrollWidth > window.innerWidth,
        };
    }, wren.id);
    const state = async (name) => {
        const m = await measure();
        check(`${name}-badge-in-its-column`, m.badges.length === NAMES.length && m.badges.every((b) => b.left >= m.status.left - 0.5 && b.right <= m.status.right + 0.5 && b.free), 'each badge stands in the Status column, and nothing lies over it', { status: m.status, badges: m.badges });
        check(`${name}-no-cell-over-the-next`, m.over.length === 0 && !m.scrolls && JSON.stringify(m.columns) === JSON.stringify(m.headers), 'no cell lies over the next, nothing scrolls sideways, the headers are the cells', { board: m.board, chat: m.chat, chatWidth: m.chatWidth, columns: m.columns, over: m.over, scrolls: m.scrolls });
        check(`${name}-badge-named`, JSON.stringify(m.badges.map((b) => b.name)) === JSON.stringify(NAMES) && m.badges.every((b) => b.text === b.name || (b.text === b.name.split(' ')[0] && b.title.includes(b.name))), 'it is named in full, also where it shows its count', m.badges.map((b) => [b.text, b.name, b.title]));
        await shot(name);
        return m;
    };
    const chatTo = async (px) => {
        const from = await page.evaluate(() => { const r = document.querySelector('[data-chat-resize], [data-chat="pinned"] [role="separator"], [role="separator"][aria-label*="chat" i]')?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; });
        demand(from, 'the chat has a handle');
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...from, button: 'none' });
        await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...from, button: 'left', clickCount: 1 });
        for (let i = 1; i <= 8; i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: from.x + (px * i) / 8, y: from.y, button: 'left', buttons: 1 });
        await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: from.x + px, y: from.y, button: 'left', clickCount: 1 });
        await sleep(600);
    };
    const seen = {};
    if (MODE !== 'one') for (const width of [1440, 1280, 1024]) { await size(width); await state(`${MODE}-${width}`); }
    else {
    for (const width of [1440, 1280, 1024]) { await size(width); seen[width] = await state(`${width}-chat`); }
    await size(1440); await chatTo(1_000);
    for (const width of [1440, 1280, 1024]) { await size(width); seen[`${width}n`] = await state(`${width}-chat-narrow`); }
    check('CONTROL-the-chat-is-narrower', seen['1280n'].chatWidth < seen[1280].chatWidth && seen['1280n'].board > seen[1280].board, 'the two chats are not one', { wide: seen[1280].chatWidth, narrow: seen['1280n'].chatWidth });
    await size(720); const folded = await state('720-chat-folded');
    check('CONTROL-720-the-chat-is-folded', folded.chat === 'folded', 'it is folded away', folded.chat);
    // As its words and as its count alone: the same colour, and one press opens the same request under the row.
    // Only boards the hand below comes back to: with the chat at its narrowest, or folded. A chat dragged out again is as wide as it goes, which is no width seen above.
    const all = Object.entries({ ...seen, 720: folded }).filter(([at]) => at.endsWith('n') || at === '720'), inWords = all.find(([, m]) => m.badges[0].text !== '1'), counted = all.find(([, m]) => m.badges[0].text === '1');
    check('CONTROL-both-were-seen', inWords && counted, 'a badge in words and one that shows its count', { inWords: inWords?.[0], counted: counted?.[0] });
    check('a-count-keeps-its-colour', inWords && counted && inWords[1].badges[0].colour === counted[1].badges[0].colour, 'the colours are the same', [inWords?.[1].badges[0].colour, counted?.[1].badges[0].colour]);
    for (const [how, found] of [['words', inWords], ['count', counted]]) {
        if (!found) continue;
        await size(1440); await chatTo(1_000); await size(parseInt(found[0], 10));
        const text = (await measure()).badges[0].text;
        await press(BADGE); await sleep(400);
        const opened = await page.evaluate((id) => document.querySelector(`[data-waiting-items="${id}"] [data-approval-question]`)?.textContent.trim() ?? null, wren.id);
        check(`the-badge-opens-what-waits-${how}`, (text === '1') === (how === 'count') && opened === 'npm run lint', 'one press on it, and the request is under the row', { at: found[0], text, opened });
        const fits = await page.evaluate((id) => {
            const items = document.querySelector(`[data-waiting-items="${id}"]`), list = items.closest('[data-surface="dashboard"]').querySelector('[data-dashboard-list]'), edge = document.querySelector('main').getBoundingClientRect().right;
            let wide = 0;
            for (let el = items; el; el = el.parentElement) wide = Math.max(wide, el.scrollWidth - el.clientWidth);
            return { wide, past: [...items.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().right > edge).map((b) => b.textContent), board: Math.round(list.getBoundingClientRect().right), edge: Math.round(edge) };
        }, wren.id);
        check(`what-opens-stays-in-the-board-${how}`, fits.wide <= 1 && fits.past.length === 0, 'every answer is in view, and nothing scrolls sideways', fits);
        await shot(`opened-${how}`);
        await press(BADGE); await sleep(400);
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
    console.log(`DASHBOARD_BADGE_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
