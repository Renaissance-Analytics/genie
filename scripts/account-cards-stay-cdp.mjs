#!/usr/bin/env node
/**
 * NOTHING ON THE ACCOUNTS PAGE MOVES WHEN SOMETHING IS SAID OF AN ACCOUNT, in the real app with real mouse clicks (Tynn #1591), with a
 * stand-in Claude Code (usage-on-switch-stub-claude.mjs) and a stand-in Codex (codex-accounts-stub.mjs). CI and test VMs only, never a
 * desktop. No real account, key or token exists here.
 *
 *   node scripts/account-cards-stay-cdp.mjs            (Linux: under xvfb-run when there is no display)
 *
 * Seeded: Main (active), Studio and Lab for Claude, Main and Studio for Codex, each signed in and read. In a window of 1440 and one of 480:
 *   P  the panel: Studio's read fails, Studio is signed out, nobody and then somebody else is signed in as Main, Main's own again; Main near
 *      its limit and with room again, which brings the switch offer and takes it away; readings that rank Studio and Lab the other way round
 *   S  Settings: the same of Main and Studio
 *   R  before that: Genie is started anew, and the first readings after it move nothing either. Only an account's very first reading does
 *      (its limits come into its card); what moved then is written down as NOTE
 *   C  a usage read of Codex's Studio, which has a folder of its own, puts a wrong badge right, both ways
 *   L  a long name with a long address (Codex's Studio), in both widths
 * From the first state on, every frame is measured: where each card stands, and each button of it. A button that comes later has to come back
 * to the same place each time. Each state is photographed, light and dark.
 */
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { callFunction } from './cdp-call.mjs';
import { stayed, stayFrom } from './account-cards-stay.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const WIN = process.platform === 'win32', OUT = resolve('ci-out/account-cards-stay-1591'), PORT = 9543, INSPECT = 9544, sessions = [], checks = [];
/** When this row began: nothing older is ever taken for one of its own processes (end-own-tree.mjs). */
const RUN_BEGAN = Date.now();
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
        await new Promise((ok, no) => { const t = setTimeout(() => no(new Error('CDP connect timed out')), 10_000); c.socket.addEventListener('open', () => { clearTimeout(t); ok(); }, { once: true }); c.socket.addEventListener('error', () => { clearTimeout(t); no(new Error('CDP socket error')); }, { once: true }); });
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
    async evaluate(expression) {
        const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page exception');
        return r.result.value;
    }
    /** A fixed function run in the page with its values as arguments (cdp-call.mjs): never text with values in it. */
    async call(fn, ...args) {
        const frame = await callFunction(async (m, p) => { try { return { result: await this.send(m, p) }; } catch (e) { return { error: { message: e.message } }; } }, fn, args);
        if (frame?.error) throw new Error(frame.error.message);
        if (frame?.result?.exceptionDetails) throw new Error(frame.result.exceptionDetails.exception?.description ?? 'page exception');
        return frame?.result?.result?.value;
    }
    async shot(name) { const s = await this.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`); }
}

/** On Windows a stand-in is an .exe, as the real one is (Tynn #1165): built on the test VM from the stub the drain row uses. */
function standInExe(stubDir, name, module) {
    writeFileSync(join(stubDir, 'node-path.txt'), process.execPath);
    writeFileSync(join(stubDir, 'stub-claude-cli-1067.mjs'), `import './${module}';\n`);
    const out = join(stubDir, `${name}.exe`), csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const built = spawnSync(csc, ['/nologo', '/target:exe', '/platform:x64', `/out:${out}`, resolve('scripts', 'stub-cli-exe-1067.cs')], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
    demand(built.status === 0, `csc could not build the stand-in .exe: ${((built.stdout ?? '') + (built.stderr ?? '')).slice(-400)}`);
    return out;
}

// THE ACCOUNTS. Names are fixtures (no person).
const CLAUDE = { main: 'account_legacy_claude', studio: `account_${'a'.repeat(32)}`, lab: `account_${'b'.repeat(32)}` };
const CODEX = { main: 'account_legacy_codex', studio: `account_${'c'.repeat(32)}` };
const limits = (fiveHour, week) => ({ primary: { usedPercent: fiveHour, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 9_000 }, secondary: { usedPercent: week, windowDurationMins: 10_080, resetsAt: Math.floor(Date.now() / 1000) + 4 * 86_400 }, planType: 'plus' });

let app, page, root, failure = null, code = 1;
/** Ends the app and its genie-host, and only them; false when something of them is left. */
async function endApp() {
    const hostPid = root ? json(join(root, '.genie', 'runtime', 'host.json'))?.pid ?? null : null;
    if (app && WIN) {
        // The app's tree, this run's genie-host and the agent's stand-in, ended and waited for by one helper (Tynn #1031).
        const ended = await endOwnRun({ app, hostPid, since: RUN_BEGAN });
        if (!ended.ok) { console.log(`FAIL LEFT RUNNING by this row's own cleanup: ${ended.words}`); return false; }
    } else if (app) {
        if (app.exitCode === null) { try { process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } }
        await sleep(2_000);
        if (app.exitCode === null) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
        try { if (hostPid) process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ }
    }
    return true;
}
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-cards-stay-1591-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime');
    const claudeStub = join(root, 'stub-claude'), codexStub = join(root, 'stub-codex');
    const studioClaude = join(genie, 'accounts', 'claude', CLAUDE.studio), labClaude = join(genie, 'accounts', 'claude', CLAUDE.lab), studioCodex = join(genie, 'accounts', 'codex', CODEX.studio);
    for (const dir of [workspace, OUT, claudeStub, join(codexStub, 'homes'), studioClaude, labClaude, studioCodex, join(root, '.claude'), join(root, '.codex'), join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, '.codex', 'config.toml'), 'model = "gpt-6.1-sol"\n');

    /** The stand-in's own copy, beside what it answers from; what Genie runs of it. */
    const standIn = (dir, name, module) => { const script = join(dir, module); copyFileSync(resolve('scripts', module), script); chmodSync(script, 0o755); return WIN ? standInExe(dir, name, module) : script; };

    // CLAUDE CODE: who is signed in where, and what a read of each says. `null` takes the entry away: nobody is signed in there.
    const claudeAccount = (email, configDirectory, used, more = {}) => ({ loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max', ...(configDirectory ? { configDirectory } : {}), limit: { seven_day: used }, delayMs: 1_500, ...more });
    const statusFile = join(claudeStub, 'status.json');
    const claudeHolds = (dir, entry) => { const all = json(statusFile) ?? {}; if (entry === null) delete all[dir]; else all[dir] = entry; writeFileSync(statusFile, JSON.stringify(all)); };
    claudeHolds('', claudeAccount('main@example.invalid', null, 0.12));
    claudeHolds(studioClaude, claudeAccount('studio@example.invalid', studioClaude, 0.33));
    claudeHolds(labClaude, claudeAccount('lab@example.invalid', labClaude, 0.05));

    // CODEX: the same, per home.
    const codexHolds = (home, entry) => writeFileSync(join(codexStub, 'homes', `${createHash('sha256').update(home).digest('hex').slice(0, 16)}.json`), JSON.stringify({ home, ...entry }));
    /** Codex's Studio has a long name and a long address. */
    const LONG = { name: 'Studio of the research and development department', email: 'studio-of-the-research-department@example.invalid' };
    const codexAccount = (email) => ({ type: 'chatgpt', email, planType: 'plus' });
    codexHolds(join(root, '.codex'), { account: codexAccount('main@example.invalid'), limits: limits(22, 12) });
    codexHolds(studioCodex, { account: codexAccount(LONG.email), limits: limits(9, 33) });

    const browser = join(root, 'browser-recorder.sh');
    writeFileSync(browser, '#!/bin/sh\nexit 0\n'); chmodSync(browser, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', BROWSER: browser,
        GENIE2_CLAUDE_BINARY: standIn(claudeStub, 'claude', 'usage-on-switch-stub-claude.mjs'), GENIE2_CODEX_BINARY: standIn(codexStub, 'codex', 'codex-accounts-stub.mjs') };
    for (const key of Object.keys(env)) if (['CODEX_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN'].includes(key.toUpperCase())) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const createdAt = new Date(Date.now() - 86_400_000).toISOString();
    const account = (id, provider, label, email, configDir) => ({ id, provider, legacy: configDir === undefined, label, labelEdited: true, home: join(root, `.${provider}`), identity: { name: null, email, plan: provider === 'claude' ? 'max' : 'plus' }, createdAt, ...(configDir ? { configDir, ...(provider === 'claude' ? { method: 'subscription' } : {}) } : {}) });
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: CLAUDE.main, codex: CODEX.main }, accounts: [
        account(CLAUDE.main, 'claude', 'Main', 'main@example.invalid'), account(CODEX.main, 'codex', 'Main', 'main@example.invalid'),
        account(CLAUDE.studio, 'claude', 'Studio', 'studio@example.invalid', studioClaude), account(CLAUDE.lab, 'claude', 'Lab', 'lab@example.invalid', labClaude),
        account(CODEX.studio, 'codex', LONG.name, LONG.email, studioCodex),
    ] }, null, 2));

    const electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    const start = async () => {
        const fd = openSync(join(OUT, 'electron.log'), 'a');
        app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(`app: ${e.message}`));
        page = await Cdp.connect((await until('the main window', async () => mainWindow(await targets(PORT)), 240_000)).webSocketDebuggerUrl);
        await waitForPageProbe(page);
        await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
        await page.send('Page.enable');
        await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
        await closeWhatsNew((expression) => page.evaluate(expression));
    };
    await start();
    const has = (sel) => page.call((s) => Boolean(document.querySelector(s)), sel);
    const text = (sel) => page.call((s) => document.querySelector(s)?.textContent ?? null, sel);
    /**
     * A REAL MOUSE CLICK on what the selector finds (the one with those words, when words are given): moved there, pressed, released. Cards
     * move as readings arrive, so it is pressed only when the mouse would reach it; false when it never would within 10 seconds.
     */
    let missed = 0;
    const seen = () => page.call(() => ({ visibility: document.visibilityState, focus: document.hasFocus() }));
    const click = async (sel, words = null) => {
        const find = () => page.call((s, w) => {
            const el = [...document.querySelectorAll(s)].find((e) => w === null || e.textContent.trim() === w);
            // An entry of a menu is off while the same is under way; a press on it does nothing, and the menu stays.
            if (!el || el.disabled || el.closest('[aria-disabled="true"]')) return null;
            el.scrollIntoView({ block: 'nearest' });
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, sel, words);
        const at = await maybe(`a click on ${sel}`, async () => { const one = await find(); if (!one) return null; await sleep(120); const two = await find(); return two && two.x === one.x && two.y === one.y ? two : null; }, 10_000);
        if (!at) {
            // What stands there instead, by its words, and a picture of it.
            const there = await page.call((s) => { const el = document.querySelector(s); if (!el) return 'not there'; const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { disabled: el.disabled === true, box: [r.left, r.top, r.width, r.height].map(Math.round), hit: hit ? hit.outerHTML.slice(0, 300) : null }; }, sel);
            console.log(`NOT PRESSED ${sel}: ${JSON.stringify({ ...await seen(), there })}`); await page.shot(`not-pressed-${++missed}`);
            return false;
        }
        const from = Date.now();
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
        // A page that is not in view takes no presses: said here, where it happens.
        if (Date.now() - from > 1_000) console.log(`SLOW PRESS ${Date.now() - from} ms ${sel}: ${JSON.stringify(await seen())}`);
        return true;
    };

    /** One provider's panel and its Settings, and Studio in each. */
    const place = (provider, ids) => {
        const chip = `[data-title-bar] [data-account-chip="${provider}"]`, pop = `[data-account-popover="${provider}"]`;
        const inPanel = `${pop} [data-account="${ids.studio}"]`, inSettings = `[data-settings-account="${ids.studio}"]`;
        const read = (sel) => page.call((s) => { const el = document.querySelector(s); return el === null ? null : { live: el.querySelector('[data-account-live]')?.textContent ?? null, reading: el.querySelector('[data-account-usage-reading]') !== null,
            can: [...el.querySelectorAll('[data-action]')].map((b) => b.getAttribute('data-action')), words: [...el.querySelectorAll('[data-action="account-sign-in"]')].map((b) => b.textContent.trim()), text: el.textContent }; }, sel);
        return {
            pop, inPanel, inSettings, read,
            open: async () => { if (!(await has(pop))) await click(chip); await until('the panel', () => has(pop), 15_000); await sleep(400); },
            close: async () => { if (await has(pop)) await click(chip); await until('the panel away', async () => !(await has(pop)), 15_000); },
            when: (label, sel, ok, ms = 30_000) => maybe(label, async () => { const c = await read(sel); return c && ok(c) ? c : null; }, ms),
        };
    };
    const settings = async (p) => { await p.close(); await page.evaluate(`window.location.hash = '#genie://settings/providers'; true`); await until('Settings lists Studio', () => has(p.inSettings), 30_000); await page.call((s) => { document.querySelector(s)?.scrollIntoView({ block: 'center' }); return true; }, p.inSettings); await sleep(500); };

    const WIDTHS = [[1440, 900], [480, 900]];
    const size = async (width, height) => { await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); await sleep(800); };
    const theme = (to) => page.call((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); }, to);
    /** No colour still changes, for eight frames together; not within five seconds is a failure. */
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
    const shots = async (name) => { for (const to of ['light', 'dark']) { await theme(to); await page.call(AT_REST); if (!name.startsWith('restart')) await maybe('nothing being read', async () => !(await has('[data-account-usage-reading]')), 15_000); await page.shot(`${name}-${to}`); } };
    /** What moves from here on, in any frame (account-cards-stay.mjs). */
    const stay = (scope, cards) => page.call(stayFrom, scope, cards);
    const still = async (id, label, more = true) => { const s = await page.call(stayed); check(id, more && s.frames > 20 && s.measured > 5 && s.moved.length === 0, label, s); };

    const a = place('claude', CLAUDE), b = place('codex', CODEX);
    const inPanel = (id) => `${a.pop} section[data-account="${id}"]`, inSettings = (id) => `[data-settings-account="${id}"]`;
    const main = (used, email = 'main@example.invalid') => claudeHolds('', email === null ? null : claudeAccount(email, null, used));
    const studio = (used, more = {}) => claudeHolds(studioClaude, used === null ? null : claudeAccount('studio@example.invalid', studioClaude, used, more));
    const lab = (used) => claudeHolds(labClaude, claudeAccount('lab@example.invalid', labClaude, used));
    /** What each state looks like once it is there and nothing is being read. */
    const own = (used) => (x) => x.live === 'Signed in' && !x.reading && x.text.includes(`${used}%`);
    const nobody = (x) => x.live === 'Not signed in' && !x.reading && x.words.join() === 'Sign in again';
    const somebody = (x) => x.live === 'On another account now' && !x.reading;
    /** In the panel the line says it, with why, and no badge says it a second time (Tynn #1738). */
    const somebodyOnce = (x) => x.live === null && !x.reading && x.text.split('On another account').length === 2;
    const cannot = (x) => x.live === 'Signed in' && !x.reading && /organization/.test(x.text);
    const other = (sel) => page.call((s) => [...document.querySelectorAll(`${s} [data-accounts-others-list] section[data-account]`)].map((el) => el.getAttribute('data-account')).join(), sel);
    /** The line of a card says it in one line that fits, and Why opens the rest with a real click. */
    const line = (sel) => page.call((s) => { const el = document.querySelector(`${s} [data-account-line]`), said = el?.querySelector('[data-usage-short]') ?? el; return el ? { lines: document.querySelectorAll(`${s} [data-account-line]`).length, high: Math.round(el.getBoundingClientRect().height), words: said.textContent, cut: said.scrollWidth > said.clientWidth } : null; }, sel);

    // STARTED ANEW. The very first readings of all, then a second start: from the first frame of the panel until each account was read again.
    const three = async (used) => { let ok = true; for (const [id, at] of [[CLAUDE.main, used[0]], [CLAUDE.studio, used[1]], [CLAUDE.lab, used[2]]]) ok = (await a.when(`${id} read`, inPanel(id), own(at), 90_000)) !== null && ok; return ok; };
    const readAll = async () => { for (const id of [CLAUDE.main, CLAUDE.studio, CLAUDE.lab]) await click(`${inPanel(id)} [data-action="check-usage"]`); };
    await stay(a.pop, 'section[data-account]');
    await a.open();
    await readAll();
    const first = await three([12, 33, 5]), then = await page.call(stayed);
    console.log(`NOTE the very first readings: ${JSON.stringify(then)}`);
    await page.shot('restart-1-before');
    demand(await endApp(), 'the first Genie did not end');
    page.socket.close();
    await until('its port free', async () => { try { await targets(PORT); return false; } catch { return true; } }, 30_000);
    main(0.13); studio(0.34); lab(0.06);
    await start();
    await stay(a.pop, 'section[data-account]');
    await a.open();
    const known = await page.call((s) => [...document.querySelectorAll(`${s} section[data-account]`)].map((el) => el.textContent), a.pop);
    await page.shot('restart-2-just-opened');
    await readAll();
    check('R1', first && await three([13, 34, 6]), 'started anew: each account is read again', known);
    await still('R2', 'and from the first frame of the panel no card and no button of one has moved');
    await page.shot('restart-3-read-again');
    await a.close();

    for (const [width, height] of WIDTHS) {
        const w = String(width), P = `P${w}-`, S = `S${w}-`, last = width === WIDTHS.at(-1)[0];
        main(0.12); studio(0.33); lab(0.05);
        await size(width, height);
        await a.open();
        const press = (id) => click(`${inPanel(id)} [data-action="check-usage"]`);
        const now = (id, ok) => a.when(`${id} at ${w}`, inPanel(id), ok, 60_000);
        let ready = true;
        for (const [id, used] of [[CLAUDE.main, 12], [CLAUDE.studio, 33], [CLAUDE.lab, 5]]) ready = (await press(id)) && (await now(id, own(used))) !== null && ready;
        check(`${P}0`, ready, 'the panel: three accounts, signed in and read', { main: await a.read(inPanel(CLAUDE.main)), studio: await a.read(inPanel(CLAUDE.studio)) });
        const wide = await page.call((s) => { const el = document.querySelector(s), r = el.getBoundingClientRect(); return { right: Math.round(r.right), left: Math.round(r.left), page: document.documentElement.clientWidth, sideways: [...el.querySelectorAll('[data-accounts-pane], [data-accounts-others-list]')].some((p) => p.scrollWidth > p.clientWidth) }; }, a.pop);
        check(`${P}0b`, wide.left >= 0 && wide.right <= wide.page && !wide.sideways, 'the panel is whole in the window, with nothing to scroll sideways', wide);
        await shots(`${w}-panel-1-signed-in`);
        await stay(a.pop, 'section[data-account]');

        studio(0.33, { fail: 'oauth_org_not_allowed' });
        let c = (await press(CLAUDE.studio)) ? await now(CLAUDE.studio, cannot) : null, says = await line(inPanel(CLAUDE.studio));
        check(`${P}1`, c !== null && says?.lines === 1 && !says.cut, "Studio's usage could not be read: one line says so, whole", { says, card: c });
        await shots(`${w}-panel-2-could-not-be-read`);
        studio(null);
        c = (await press(CLAUDE.studio)) ? await now(CLAUDE.studio, nobody) : null;
        check(`${P}2`, c !== null, 'Studio is signed out', c ?? await a.read(inPanel(CLAUDE.studio)));
        await shots(`${w}-panel-3-signed-out`);
        studio(0.33);
        c = (await press(CLAUDE.studio)) ? await now(CLAUDE.studio, own(33)) : null;
        check(`${P}3`, c !== null, 'and in again', c ?? await a.read(inPanel(CLAUDE.studio)));

        main(0, null);
        c = (await press(CLAUDE.main)) ? await now(CLAUDE.main, nobody) : null;
        check(`${P}4`, c !== null, 'nobody is signed in as Main', c ?? await a.read(inPanel(CLAUDE.main)));
        await shots(`${w}-panel-4-main-nobody`);
        main(0.5, 'somebody-else@example.invalid');
        c = (await press(CLAUDE.main)) ? await now(CLAUDE.main, somebodyOnce) : null; says = await line(inPanel(CLAUDE.main));
        check(`${P}5`, c !== null && says?.lines === 1 && !says.cut, 'somebody else is: said once, on the line, and no badge beside it', { says, card: c });
        await shots(`${w}-panel-5-main-somebody-else`);
        // Gone again, with no press on this card (criterion 2): everything asked is over, and more than 20 s later Lab's read brings the look that finds it.
        const calls = () => { try { return readFileSync(join(claudeStub, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
        const readsOfMain = () => calls().filter((x) => x.probe && x.dir === null).length;
        await sleep(21_000);
        const readsThen = readsOfMain();
        main(0, null);
        c = (await press(CLAUDE.lab)) ? await now(CLAUDE.main, nobody) : null;
        const back = await page.call((s) => document.querySelector(`${s} [data-usage-failure-next]`)?.textContent ?? null, inPanel(CLAUDE.main));
        check(`${P}6`, c !== null && readsOfMain() === readsThen && /Sign in to this account/.test(back ?? ''), "somebody else's sign-in is gone again, found with no press on the card: it names the way back", { back, reads: readsOfMain() - readsThen, card: c ?? await a.read(inPanel(CLAUDE.main)) });
        main(0.12);
        c = (await press(CLAUDE.main)) ? await now(CLAUDE.main, own(12)) : null;
        check(`${P}7`, c !== null, "Main's own sign-in again", c ?? await a.read(inPanel(CLAUDE.main)));

        const offer = `${a.pop} [data-switch-offer]`;
        main(0.96);
        c = (await press(CLAUDE.main)) ? await maybe('the offer', () => text(offer), 30_000) : null;
        check(`${P}8`, /Lab/.test(c ?? ''), 'Main is near its limit: a switch is offered', c);
        await sleep(500); await shots(`${w}-panel-6-offer`);
        main(0.4);
        let gone = (await press(CLAUDE.main)) && Boolean(await maybe('the offer gone', async () => (await now(CLAUDE.main, own(40))) !== null && !(await has(offer)), 30_000));
        check(`${P}9`, gone, 'a new reading has more room: the offer is gone, with nothing pressed on it');
        await shots(`${w}-panel-7-offer-gone`);
        main(0.97);
        c = (await press(CLAUDE.main)) ? await maybe('the offer again', () => text(offer), 30_000) : null;
        check(`${P}10`, /Lab/.test(c ?? ''), 'near it once more: it is offered again', c);
        if (last) {
            gone = (await click(`${offer} [data-action="switch-offer-dismiss"]`)) && Boolean(await maybe('put away', async () => !(await has(offer)), 15_000));
            main(0.4); await press(CLAUDE.main); await now(CLAUDE.main, own(40));
            main(0.98); await press(CLAUDE.main); c = await now(CLAUDE.main, own(98)); await sleep(3_000);
            check(`${P}11`, gone && c !== null && !(await has(offer)), 'after Not now it does not come back in that window');
        }
        main(0.12); await press(CLAUDE.main); await now(CLAUDE.main, own(12));

        const order = await other(a.pop);
        studio(0.02); lab(0.9);
        const both = (await press(CLAUDE.studio)) && (await now(CLAUDE.studio, own(2))) !== null && (await press(CLAUDE.lab)) && (await now(CLAUDE.lab, own(90))) !== null;
        await sleep(1_000);
        check(`${P}12`, both && order.split(',').length === 2 && await other(a.pop) === order, 'Studio has more room than Lab now, and the two keep their places while the panel is open', { before: order, after: await other(a.pop) });
        await still(`${P}13`, 'IN ALL OF THIS no card of the panel and no button of one has moved, in any frame');
        await a.close(); await a.open(); await sleep(1_000);
        check(`${P}14`, await other(a.pop) === order.split(',').reverse().join(), 'CONTROL: opened again, they stand in the new order', await other(a.pop));

        // SETTINGS.
        main(0.12); studio(0.33); lab(0.05);
        for (const [id, used] of [[CLAUDE.main, 12], [CLAUDE.studio, 33], [CLAUDE.lab, 5]]) { await press(id); await now(id, own(used)); }
        await settings(a);
        const set = async (id, ok) => ((await click(`${inSettings(id)} [data-row-menu]`)) && (await click('[data-row-item]', 'Check usage now')) ? a.when(`${id} in Settings at ${w}`, inSettings(id), ok, 60_000) : null);
        const there = async (id) => page.call((s) => { document.querySelector(s)?.scrollIntoView({ block: 'center' }); }, inSettings(id));
        const names = await page.call(() => [...document.querySelectorAll('[data-settings-account] [data-account-name]')].map((el) => { const r = el.previousElementSibling?.getBoundingClientRect(); return { name: el.textContent, whole: el.scrollWidth <= el.clientWidth, round: r !== undefined && Math.abs(r.width - r.height) < 1 }; }));
        check(`${S}0`, names.length >= 3 && names.every((n) => n.round && (n.whole || n.name === LONG.name)), 'Settings: each name is whole, its letter is round, and its address gives way', names);
        await there(CLAUDE.studio); await shots(`${w}-settings-1-signed-in`);
        await stay('body', '[data-settings-account]');
        studio(0.33, { fail: 'oauth_org_not_allowed' });
        c = await set(CLAUDE.studio, cannot); says = await line(inSettings(CLAUDE.studio));
        check(`${S}1`, c !== null && says?.lines === 1 && !says.cut, "Settings: Studio's usage could not be read", { says, card: c });
        await shots(`${w}-settings-2-could-not-be-read`);
        studio(null);
        c = await set(CLAUDE.studio, nobody); says = await line(inSettings(CLAUDE.studio));
        check(`${S}2`, c !== null && says?.lines === 1, 'Studio is signed out', { says, card: c });
        await shots(`${w}-settings-3-signed-out`);
        main(0.5, 'somebody-else@example.invalid');
        c = await set(CLAUDE.main, somebody); says = await line(inSettings(CLAUDE.main));
        const badges = await page.call((s) => { const el = document.querySelector(`${s} [data-account-badges]`), live = el?.querySelector('[data-account-live]'); return el && live ? live.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1 : null; }, inSettings(CLAUDE.main));
        check(`${S}3`, c !== null && says?.lines === 1 && badges === true, 'somebody else is signed in as Main, and its badge is whole', { says, badges, card: c });
        await there(CLAUDE.main); await shots(`${w}-settings-4-main-somebody-else`);
        main(0, null);
        c = await set(CLAUDE.main, nobody);
        check(`${S}4`, c !== null, 'and then nobody', c ?? await a.read(inSettings(CLAUDE.main)));
        main(0.12); studio(0.33);
        c = [await set(CLAUDE.main, own(12)), await set(CLAUDE.studio, own(33))];
        check(`${S}5`, c.every((x) => x !== null), 'both signed in again', c);
        await still(`${S}6`, 'IN ALL OF THIS no row of Settings and no button of one has moved, in any frame');
        // CONTROL: the measuring finds a card that is one line taller.
        await page.call((s) => { const made = document.createElement('div'); made.id = 'made1591'; made.style.height = '20px'; document.querySelector(s).append(made); }, inSettings(CLAUDE.main));
        await sleep(500);
        const found = await page.call(stayed);
        await page.call(() => { document.getElementById('made1591')?.remove(); window.__stay1591.on = false; });
        check(`${S}7`, found.moved.some((m) => m.key.endsWith(' card')), 'CONTROL: a row made 20 pixels taller is found by it', found.moved.map((m) => m.key));
        await page.evaluate("window.location.hash = '#/'; true"); await sleep(500);
    }

    // CODEX'S STUDIO, in a folder of its own: a read says on the badge whose sign-in it found, long before the next look (20 s and more).
    await size(1440, 900);
    await b.open();
    let c = await b.when('Studio read', b.inPanel, (x) => x.live === 'Signed in' && !x.reading && x.can.includes('check-usage'), 60_000);
    await sleep(21_000);
    codexHolds(studioCodex, { account: null, limits: null });
    let from = Date.now(), pressed = await click(`${b.inPanel} [data-action="check-usage"]`);
    const out = await b.when('signed out', b.inPanel, (x) => x.live === 'Not signed in' && !x.reading, 12_000);
    check('C1', c !== null && pressed && out !== null, 'nobody is signed in to it any more: the read says so on the badge', { ms: Date.now() - from, card: out ?? await b.read(b.inPanel) });
    await shots('codex-1-signed-out');
    codexHolds(studioCodex, { account: codexAccount(LONG.email), limits: limits(9, 44) });
    from = Date.now(); pressed = await click(`${b.inPanel} [data-action="check-usage"]`);
    c = await b.when('signed in again', b.inPanel, (x) => x.live === 'Signed in' && !x.reading && x.text.includes('44%'), 12_000);
    check('C2', pressed && c !== null, 'signed in again, not through Genie: the read that works says that too', { ms: Date.now() - from, card: c ?? await b.read(b.inPanel) });
    await shots('codex-2-signed-in');

    // A long name with a long address: whole in the window, nothing under anything else, and all of the name to be read when the mouse is on it.
    const fits = (sel) => page.call((s) => {
        const card = document.querySelector(s), of = card.getBoundingClientRect(), name = card.querySelector('[data-account-name]') ?? [...card.querySelectorAll('*')].find((el) => el.children.length === 0 && /^Studio of/.test(el.textContent));
        const boxes = [...card.querySelectorAll('button')].map((b) => b.getBoundingClientRect()).filter((b) => b.width > 0), n = name.getBoundingClientRect();
        return { name: name.textContent, title: name.closest('[title]')?.getAttribute('title') ?? null, outside: boxes.filter((b) => b.right > of.right + 1 || b.left < of.left - 1).length, under: boxes.filter((b) => b.left < n.right - 1 && n.left < b.right - 1 && b.top < n.bottom - 1 && n.top < b.bottom - 1).length, inWindow: of.left >= 0 && of.right <= document.documentElement.clientWidth };
    }, sel);
    const good = (f) => f.outside === 0 && f.under === 0 && f.inWindow && (f.title ?? '').includes(LONG.name);
    for (const [width, height] of WIDTHS) {
        await size(width, height); await b.open();
        let f = await fits(b.inPanel);
        check(`L${width}-panel`, good(f), 'a long name in the panel', f); await shots(`${width}-panel-8-long-name`);
        await settings(b); f = await fits(b.inSettings);
        check(`L${width}-settings`, good(f), 'a long name in Settings', f); await shots(`${width}-settings-5-long-name`);
        await page.evaluate("window.location.hash = '#/'; true"); await sleep(500);
    }
    code = checks.every((x) => x.ok) ? 0 : 1;
} catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    console.error(`FAIL: ${failure}`);
    try { if (page) await page.shot('failure'); } catch { /* gone */ }
} finally {
    for (const s of sessions) { try { s.socket.close(); } catch { /* gone */ } }
    if (!(await endApp())) code = 1;
    try { if (code !== 0 && root) { copyFileSync(join(root, '.genie', 'logs', 'genie-host.log'), join(OUT, 'genie-host.log')); for (const provider of ['claude', 'codex']) copyFileSync(join(root, `stub-${provider}`, 'calls.jsonl'), join(OUT, `calls-${provider}.jsonl`)); } } catch { /* none */ }
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, failure, checks }, null, 2));
}
console.log(code === 0 ? '\nACCOUNT CARDS STAY OK' : `\nACCOUNT CARDS STAY FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
