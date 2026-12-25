#!/usr/bin/env node
/**
 * A FINISHED CALL SAYS SO AT ONCE, WHEREVER ITS ROW STANDS (Tynn #1296), in the real app. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/finished-call-cdp.mjs [out-dir]
 *
 * The built Genie, a message typed and sent with the mouse, and a stub Claude (finished-call-stub-claude.mjs) that starts a
 * command, an MCP call and an edit at once and ends each when this row says so. One picture a state:
 *   1 all three run (the gauge: "running" is seen)   2 the first has ended, the two after it still run   3 all have ended
 *   4 a second turn's edit and command, cut off by the end of the process: neither says it runs, nor that it was applied
 *   5 the agent's turns and files after that: the edit that got no answer is in neither   6 the workspace's Dashboard: no call of
 *   the agent runs (Tynn #1298)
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

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/finished-call-1296'), PORT = 9517, INSPECT = 9518, started = Date.now(), sessions = [], checks = [];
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
    root = mkdtempSync(join(tmpdir(), 'genie-finished-call-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stub = join(root, 'finished-call-stub-claude.mjs');
    copyFileSync(resolve('scripts/finished-call-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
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
    // Wide enough for the Stream beside the chat: at a test machine's 1024 px what a row says is out of view.
    const wide = () => page.send('Emulation.setDeviceMetricsOverride', { width: 1680, height: 900, deviceScaleFactor: 1, mobile: false });
    await wide();

    await closeWhatsNew((expression) => page.evaluate(expression));

    const BOX = `[data-chat="pinned"][data-chat-subject="${atlas.id}"] [data-chat-composer] [data-react-fancy-prompt-input]`;
    const FIELD = `${BOX} textarea, ${BOX} [contenteditable="true"]`, SEND = `${BOX} [data-react-fancy-prompt-input-send]`;
    const shot = async (name) => { await sleep(500); const rows = await calls(); check(`${name}-on-screen`, rows.length > 0 && rows.every((c) => c.seen), 'what every call says is on the picture', rows.map((c) => c.seen)); const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`); };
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
    /** The Stream's call rows as a person reads them: the tool, what the row says of it, its note. */
    const calls = () => page.evaluate(() => [...document.querySelectorAll('[data-surface="agent"] [data-stream-row]')].flatMap((row) => {
        const kind = row.querySelector('[data-kind]')?.getAttribute('data-kind') ?? '';
        const meta = row.querySelector('[data-meta]'), r = meta?.getBoundingClientRect();
        // Seen, not only there: both ends of the word are what is drawn at their place.
        const seen = Boolean(r) && [r.left + 1, r.right - 1].every((x) => meta.contains(document.elementFromPoint(x, r.top + r.height / 2)));
        return ['Bash', 'mcp__notes__search', 'Edit'].includes(kind) ? [{ kind, says: meta?.textContent ?? null, seen, note: row.querySelector('[data-note]')?.textContent ?? null }] : [];
    }));
    const says = async () => (await calls()).map((c) => c.says);
    const reads = async (want) => { const now = await says(); return now.length === want.length && now.every((s, i) => want[i].test(s ?? '')); };

    await page.evaluate((hash) => { window.location.hash = hash; return true; }, `#genie://agent/${atlas.id}?tab=stream`);
    await press(FIELD);
    await page.send('Input.insertText', { text: 'Build it, look up the checklist and update the notes.' });
    await press(SEND);
    // The seeded agent is not started yet: its Start, when the chat offers one, is what a person presses next.
    const RUNS = /^running$/, OK = /^ok · [0-9.]+s$/, APPLYING = /^applying$/, APPLIED = /^(applied|new file)/, NONE = /^no answer$/;
    const began = await until('three calls in the Stream', async () => (await calls()).length === 3, 90_000).catch(() => false);
    if (!began && await page.evaluate((sel) => Boolean(document.querySelector(sel)), '[data-action="start-agent"]')) { await press('[data-action="start-agent"]'); await until('three calls in the Stream', async () => (await calls()).length === 3, 90_000); }
    await sleep(1_500);
    const one = await calls();
    check('1-all-three-run', one.length === 3 && RUNS.test(one[0].says ?? '') && RUNS.test(one[1].says ?? ''), 'gauge: the command and the MCP call say they run', one);
    check('1-nothing-about-the-kind', one.length === 3 && one.every((c) => c.note === null), 'no row says a kind was not reported', one.map((c) => c.note));
    check('1-the-edit-is-being-applied', APPLYING.test(one[2]?.says ?? ''), 'an edit under way does not say it was applied', one[2] ?? null);
    await shot('1-all-three-run');

    endCall(1);
    await until('the first call to say it ended', () => reads([OK, RUNS, APPLYING]), 5_000).catch(() => null);
    const two = await says();
    check('2-the-first-has-ended', OK.test(two[0] ?? '') && RUNS.test(two[1] ?? '') && APPLYING.test(two[2] ?? ''), 'the first says its result and its time while the two after it run', two);
    await shot('2-the-first-has-ended');

    endCall(2); endCall(3);
    await until('all three to say so', () => reads([OK, OK, APPLIED]), 5_000).catch(() => null);
    const three = await says();
    check('3-all-have-ended', OK.test(three[0] ?? '') && OK.test(three[1] ?? '') && APPLIED.test(three[2] ?? ''), 'every call says how it ended', three);
    await shot('3-all-have-ended');
    // The same rows at the machine's own width: what is cut there is written down, not judged (Tynn #1297).
    await page.send('Emulation.clearDeviceMetricsOverride'); await sleep(1_000);
    const own = { width: await page.evaluate('innerWidth'), rows: (await calls()).map(({ kind, says: word, seen }) => ({ kind, says: word, seen })) };
    console.log(`FACT the machine's own width :: ${JSON.stringify(own)}`);
    writeFileSync(join(OUT, 'own-width.png'), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    await wide(); await sleep(500);

    await until('the turn to be over', () => page.evaluate(() => !document.querySelector('[data-surface="agent"] [data-pill$="running"]')), 20_000).catch(() => null);
    await press(FIELD);
    await page.send('Input.insertText', { text: 'Now change the note again and run the tests.' });
    await press(SEND);
    await until('the second turn’s two calls', () => reads([OK, OK, APPLIED, APPLYING, RUNS]), 60_000).catch(() => null);
    const under = await says();
    check('4-gauge-two-more-run', under.length === 5 && APPLYING.test(under[3] ?? '') && RUNS.test(under[4] ?? ''), 'before the process ends, both say they are under way', under);
    // The same calls where they are counted (Tynn #1298): Files touched and the turn's line, and the Dashboard's lane.
    const beside = () => page.evaluate(() => ({ files: [...document.querySelectorAll('[data-index-item^="file:"]')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()), turn: document.querySelector('[data-index-item="turn:2"]')?.innerText.replace(/\s+/g, ' ').trim() ?? null }));
    const lane = () => page.evaluate(() => [...document.querySelectorAll('[data-feed-item="command"], [data-feed-item="edit"], [data-feed-item="tool"]')].map((e) => e.innerText.replace(/\s+/g, ' ').trim()));
    const go = async (route, sel) => { await page.evaluate((hash) => { window.location.hash = hash; return true; }, route); await until(sel, () => page.evaluate((s) => Boolean(document.querySelector(s)), sel)); await sleep(700); };
    const AGENT = `#genie://agent/${atlas.id}?tab=stream`, BOARD = '#genie://workspace/tynn', picture = async (name) => writeFileSync(join(OUT, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
    const running = await beside();
    check('5-gauge-the-open-edit-is-listed', running.files.length === 2 && running.files.some((f) => f.includes('plan.md')) && /1 edit/.test(running.turn ?? ''), 'while it runs, the file and the turn have it', running);
    await go(BOARD, '[data-dash-lane]');
    const busy = await until('the lane to say what runs', async () => { const l = await lane(); return l.filter((t) => t.includes('running')).length === 2 ? l : null; }, 10_000).catch(() => null) ?? await lane();
    check('6-gauge-two-run', busy.filter((t) => t.includes('running')).length === 2, 'while they run, the Dashboard says so', busy);
    await go(AGENT, '[data-stream-row]');
    writeFileSync(join(root, 'end-all'), '');
    await until('both to say no answer came', () => reads([OK, OK, APPLIED, NONE, NONE]), 20_000).catch(() => null);
    const four = await says();
    check('4-cut-off-says-no-answer', four.length === 5 && NONE.test(four[3] ?? '') && NONE.test(four[4] ?? ''), 'the process ended in the middle: neither runs, neither was applied', four);
    await shot('4-cut-off');
    const left = await beside();
    check('5-the-unanswered-edit-is-not-counted', left.files.length === 1 && left.files[0].includes('notes.md') && /0 edits/.test(left.turn ?? ''), 'Files touched and the turn have only what was answered', left);
    await picture('5-turns-and-files');
    await go(BOARD, '[data-dash-lane]');
    const quiet = await until('the lane to say no answer came', async () => { const l = await lane(); return l.filter((t) => t.includes('no answer')).length === 2 ? l : null; }, 10_000).catch(() => null) ?? await lane();
    check('6-nothing-runs-on-the-dashboard', quiet.length >= 5 && !quiet.some((t) => t.includes('running')) && quiet.filter((t) => t.includes('no answer')).length === 2, 'the two cut off got no answer, and nothing runs', quiet);
    await picture('6-the-dashboard');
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
    console.log(`FINISHED_CALL_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
