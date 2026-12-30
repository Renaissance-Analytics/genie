#!/usr/bin/env node
/**
 * WHAT THE PERSON TYPED STAYS (Tynn #1287), in the real app. CI/test VM only.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/typed-text-cdp.mjs [out-dir]
 *
 * The built Genie, real presses and typing, a real git and the host's own refusals. One picture a state:
 *   1 a number being typed while the same number is changed elsewhere   2 a repo that was refused: its name and folder stay
 *   3 it was added: the form is empty   4 a commit git refused: the message stays, with git's words   5 it was made: the field is empty
 *   6 a customer's questions, half answered   7 Genie's window process killed and Genie opened again: they are there
 * Exit 0 all proven, 1 not.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { WHICH_RUN } from './host-record.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/typed-text-1287'), FIRST = { PORT: 9531, INSPECT: 9532 }, SECOND = { PORT: 9533, INSPECT: 9534 }, started = Date.now(), sessions = [], checks = [];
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

let { PORT, INSPECT } = FIRST;
let app, page, main, root, hostRecord, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [...Object.values(FIRST), ...Object.values(SECOND)]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-typed-text-')); const workspace = join(root, 'workspace'), runtime = join(root, '.genie', 'runtime'); mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: join(root, '.genie'), GENIE_PAGE_PROBE: '1' };
    // Whoever runs this is not the one who commits here.
    for (const name of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL']) delete env[name];
    const git = (...args) => execFileSync('git', args, { cwd: workspace, env, encoding: 'utf8', timeout: 15_000, windowsHide: true });
    git('init', '-q', '-b', 'main'); git('config', 'user.useConfigOnly', 'true');
    // A machine can have a name for everybody's commits: an empty one here goes before it, and git refuses it.
    git('config', 'user.name', ''); git('config', 'user.email', '');
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const agents = json(join(runtime, 'agents.json')) ?? [], atlas = agents.find((a) => a.name === 'atlas'), wren = agents.find((a) => a.name === 'wren');
    demand(atlas && wren, 'the two seeded agents');
    git('add', 'project.json');
    const electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const ozone = process.platform === 'linux' && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE) ? [`--ozone-platform=${process.env.XDG_SESSION_TYPE}`] : [];
    const args = () => ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`, ...(WIN ? [] : ['--no-sandbox']), ...ozone];
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    const boot = async () => {
    const fd = openSync(join(OUT, 'electron.log'), 'a');
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args()] : args(), { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    const target = await until('the main window', async () => mainWindow(await targets(PORT)), 240_000);
    page = await Cdp.connect(target.webSocketDebuggerUrl);
    main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0])).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    hostRecord = json(join(runtime, 'host.json'));
    await page.send('Page.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await closeWhatsNew((expression) => page.evaluate(expression));
    };
    await boot();
    await page.evaluate((path) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: 'tynn', workspacePath: path }).then(() => true), workspace);

    /** What a field holds, and whether a person sees it on the picture. */
    const field = (sel) => page.evaluate((s) => {
        const e = document.querySelector(s), b = e?.getBoundingClientRect();
        return e ? { value: e.value, seen: b.width > 0 && e.contains(document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)) } : null;
    }, sel);
    const words = (sel) => page.evaluate((s) => document.querySelector(s)?.innerText ?? null, sel);
    const shot = async (name) => { await sleep(500); writeFileSync(join(OUT, `${name}.png`), Buffer.from((await page.send('Page.captureScreenshot', { format: 'png' })).data, 'base64')); console.log(`SHOT ${name}.png`); };
    const go = (hash) => page.evaluate((h) => { window.location.hash = h; return true; }, `#${hash}`);
    const show = (sel) => page.evaluate((s) => { const e = document.querySelector(s); e?.scrollIntoView({ block: 'center' }); return Boolean(e); }, sel);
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
    /** Typed over what the field holds, as a person does it. */
    const type = async (selector, text) => { await press(selector); await page.evaluate((sel) => { document.querySelector(sel).select(); return true; }, selector); await page.send('Input.insertText', { text }); };

    // 1. A NUMBER BEING TYPED, while the same number is changed elsewhere.
    const CAP = '[data-app-wake-cap-input]', cap = () => page.evaluate(() => document.querySelector('[data-app-wake-cap]')?.getAttribute('data-app-wake-cap') ?? null);
    const elsewhere = (id, n) => page.evaluate((agent, to) => window.genieTest.agents.setAppWakeCap(agent, to), id, n);
    const settingsOf = async (agent) => {
        await go(`genie://agent/${agent.id}?tab=settings`);
        await until(`the settings of ${agent.name}`, () => page.evaluate((name) => document.querySelector('[data-app-wake-cap-input]')?.getAttribute('aria-label')?.endsWith(name), agent.name));
        await show(CAP);
    };
    await settingsOf(wren);
    const before = await cap();
    await elsewhere(wren.id, 11);
    await until('the new number', async () => (await cap()) === '11', 15_000).catch(() => null);
    check('1-CONTROL-untouched-it-follows', before === '6' && (await field(CAP))?.value === '11', 'a field nobody types in shows the number set elsewhere', { before, cap: await cap(), field: await field(CAP) });
    await settingsOf(atlas);
    await type(CAP, '9');
    await elsewhere(atlas.id, 12);
    await until('the new number', async () => (await cap()) === '12', 15_000).catch(() => null);
    await sleep(1_000);
    const typed = await field(CAP);
    check('1-a-number-being-typed-stays', (await cap()) === '12' && typed?.value === '9' && typed.seen, 'the number was changed elsewhere, and what is typed is still there', { cap: await cap(), typed });
    await shot('1-typed-while-changed-elsewhere');
    await press('[data-action="app-wake-cap-set"]');
    await until('the typed number', async () => (await cap()) === '9', 15_000).catch(() => null);
    check('1-and-it-can-be-set', (await cap()) === '9' && (await field(CAP))?.value === '9', 'Set gives the typed number', { cap: await cap(), field: await field(CAP) });

    // 2, 3. A REPO TO ADD: refused, then added.
    const NAME = '[data-form="add-repo"] [name="name"]', FOLDER = '[data-form="add-repo"] [name="path"]', ADD = '[data-form="add-repo"] button[type="submit"]', NO = '[data-form-refused]';
    await go('genie://workspace/tynn?view=settings');
    await until('the form', () => show(ADD)); await sleep(500);
    await type(NAME, 'Handbook'); await type(FOLDER, 'repos/handbook');
    await press(ADD);
    await until('the no', async () => (await words(NO)) !== null, 15_000).catch(() => null);
    const held = { name: await field(NAME), folder: await field(FOLDER), said: await words(NO), again: await words('[data-ops-outcome]') };
    check('2-a-refused-repo-keeps-its-words', held.name?.value === 'Handbook' && held.folder?.value === 'repos/handbook' && held.name.seen && /does not exist/.test(held.said ?? '') && held.again === null, 'the name, the folder and why not, once', held);
    await shot('2-a-repo-refused');
    mkdirSync(join(workspace, 'repos', 'handbook'), { recursive: true });
    await press(ADD);
    await until('an empty form', async () => (await field(NAME))?.value === '', 15_000).catch(() => null);
    const added = { name: await field(NAME), folder: await field(FOLDER), said: await words(NO), kept: (json(join(workspace, 'project.json'))?.repos ?? []).some((r) => r.path === 'repos/handbook') };
    check('3-an-added-repo-empties-the-form', added.name?.value === '' && added.folder?.value === '' && added.said === null && added.kept, 'the host said yes', added);
    await shot('3-a-repo-added');

    // 4, 5. A COMMIT: refused by git, which has no name to sign it with, then made.
    const SUMMARY = '[data-git-commit-composer] input', TEXT = '[data-git-commit-composer] textarea', COMMIT = '[data-git-commit-composer] button[type="submit"]', ERROR = '[data-repo-error]';
    await go('genie://workspace/tynn?view=terminals');
    await press('[data-action="add-plugin-pane"]');
    await press('[data-plugin-panel="ai.genie.repository/changes"]');
    await until('the repository', async () => (await words('[data-repo-branch]'))?.startsWith('main') || (await words(ERROR)) !== null, 30_000);
    await type(SUMMARY, 'List the handbook'); await type(TEXT, 'The new folder is part of the project now.');
    await press(COMMIT);
    await until('the no', async () => (await words(ERROR)) !== null, 30_000).catch(() => null);
    const no = { summary: await field(SUMMARY), text: await field(TEXT), said: await words(ERROR) };
    check('4-a-refused-commit-keeps-its-message', no.summary?.value === 'List the handbook' && no.text?.value === 'The new folder is part of the project now.' && no.summary.seen && no.text.seen && no.said !== null, 'the message, and why not in the words of git', no);
    await shot('4-a-commit-refused');
    git('config', 'user.name', 'Test Person'); git('config', 'user.email', 'person@example.com');
    await press(COMMIT);
    await until('an empty field', async () => (await field(SUMMARY))?.value === '', 30_000).catch(() => null);
    let made = null; try { made = git('log', '-1', '--format=%B').trim(); } catch { /* none was made */ }
    const yes = { summary: await field(SUMMARY), text: await field(TEXT), said: await words(ERROR), made };
    check('5-a-made-commit-empties-the-field', yes.summary?.value === '' && yes.text?.value === '' && yes.said === null && made === ['List the handbook', '', 'The new folder is part of the project now.'].join(String.fromCharCode(10)), 'git made it', yes);
    await shot('5-a-commit-made');

    // 6, 7. A CUSTOMER'S QUESTIONS: half answered, the page left, then the window's process killed. Only this device has them; that
    // they are on its disk is what 7 shows, for a page that is only left stays drawn.
    const ASKED = '[data-review="builtin:customer-questionnaire"]', QUESTIONS = `${ASKED} textarea`, SAYS = `${ASKED} [data-form-question="1"] input`;
    const LINES = ['Do you encrypt data at rest?', 'Who can read the logs?'].join(String.fromCharCode(10));
    const openForm = async () => {
        await go('genie://workspace/tynn?view=compliance');
        // A page that was left stays as it was, with its form open and scrolled down (KeptTabs); one opened anew starts closed.
        await until('the tabs of the page', () => show('[data-compliance-tab="runs"]'));
        await press('[data-compliance-tab="runs"]');
        await until('the questionnaire', () => show(ASKED));
        if (!(await show(QUESTIONS))) await press(`${ASKED} [data-action="fill-review"]`);
        await until('its form', () => show(QUESTIONS));
    };
    const form = () => page.evaluate((sel) => {
        const at = document.querySelector(sel), text = at?.querySelector('textarea'), first = at?.querySelector('[data-form-question="1"] input');
        return at ? { questions: text?.value ?? null, listed: at.querySelectorAll('[data-form-question]').length, says: first?.value ?? null } : null;
    }, ASKED);
    await openForm();
    check('6-CONTROL-it-starts-empty', (await form())?.questions === '', 'nothing was typed here before', await form());
    await type(QUESTIONS, LINES);
    await until('both questions', async () => (await form())?.listed === 2, 15_000).catch(() => null);
    await show(`${ASKED} [data-form-question="1"]`);
    await press(`${ASKED} [data-form-question="1"] [role="combobox"], ${ASKED} [data-form-question="1"] select, ${ASKED} [data-form-question="1"] button`);
    // The way a list is picked from with the keys, whichever way it is drawn.
    for (const key of ['ArrowDown', 'Enter']) for (const kind of ['rawKeyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type: kind, key, code: key, windowsVirtualKeyCode: key === 'Enter' ? 13 : 40, nativeVirtualKeyCode: key === 'Enter' ? 13 : 40 });
    await until('a place for the answer', () => show(SAYS), 15_000);
    await type(SAYS, 'Yes, with keys we hold');
    const whole = (f) => f?.questions === LINES && f.listed === 2 && f.says === 'Yes, with keys we hold';
    await go('genie://workspace/tynn?view=settings');
    await until('the other page', () => show('[data-form="add-repo"] button[type="submit"]'));
    await openForm();
    check('6-left-and-come-back', whole(await form()), 'the questions and the answer are there', await form());
    await shot('6-questions-half-answered');
    await sleep(1_000);
    const pid = await main.evaluate('process.pid'), run = await main.evaluate(WHICH_RUN);
    process.kill(pid, 'SIGKILL');
    await until('the window to be gone', async () => { try { await targets(PORT); return false; } catch { return true; } });
    await sleep(1_500);
    // Windows still has the first port in use for a while after its process was killed.
    ({ PORT, INSPECT } = SECOND);
    await boot();
    demand((await main.evaluate(WHICH_RUN)) !== run, 'Genie was opened again');
    demand(!(await show(QUESTIONS)), 'the form is not drawn before it is opened');
    await openForm();
    check('7-genie-killed-and-opened-again', whole(await form()), 'the questions and the answer are there', await form());
    await shot('7-after-genie-was-opened-again');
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
    console.log(`TYPED_TEXT_RESULT code=${code} passed=${checks.filter((c) => c.ok).length}/${checks.length}`);
    process.exitCode = code;
}
