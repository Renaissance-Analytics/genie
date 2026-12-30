#!/usr/bin/env node
/**
 * AN ACCOUNT WHOSE SIGN-IN IS NO LONGER ACCEPTED SAYS SO, AND ITS BUTTON SIGNS IT IN, in the real app with real mouse clicks (Tynn #1325),
 * with a stand-in Claude Code (usage-on-switch-stub-claude.mjs) and a stand-in Codex (codex-accounts-stub.mjs). CI and test VMs only, never
 * a desktop. No real account, key or token exists here.
 *
 *   node scripts/signed-out-says-so-cdp.mjs            (Linux: under xvfb-run when there is no display)
 *
 * Seeded, for each provider: Main (active, signed in) and Studio (a folder of its own, signed in); for Claude also Lab, signed in. The
 * same steps for Claude Code (A, pictures 01 to 09) and for Codex (B, 10 to 15), one state per picture:
 *   1 the panel: Studio is signed in and offers Switch
 *   2 its usage is read and the sign-in is refused. Claude: the card says that Genie tries again, and five minutes later, refused once more
 *     (Tynn #1378), Not signed in and Sign in again, in the panel that stayed open. Codex: that at once
 *   3 Claude: near Main's limit the offer names Lab, never Studio
 *   4 Sign in again opens the provider's own sign-in; afterwards Studio is signed in, with the usage of now
 *   5 Settings, open: Studio is signed out (Claude Code says so itself; Codex refuses it once more): the same change, with no reopening
 *   6 and Sign in again there makes it right again
 *   6e Claude: Main is signed in and was read, and somebody else signs in to the main folder: found by the look that Lab's read brings, with
 *     no press on Main's card, which says so and why; and the same way back (Tynn #1579)
 *   7 Claude: nobody is signed in to the main folder, so Main is signed out as well; then somebody else is, and it says so,
 *     after a press of its own and without one, found by the look that Lab's read brings (Tynn #1579)
 *   8 Codex: with no network the read fails and Studio stays signed in
 * All the while a watcher in the page looks at every change of every card: none may say "Signed in" over a refused sign-in.
 */
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { callFunction } from './cdp-call.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const WIN = process.platform === 'win32', OUT = resolve('ci-out/signed-out-says-so-1325'), PORT = 9541, INSPECT = 9542, sessions = [], checks = [];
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
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-signed-out-1325-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime');
    const claudeStub = join(root, 'stub-claude'), codexStub = join(root, 'stub-codex');
    const studioClaude = join(genie, 'accounts', 'claude', CLAUDE.studio), labClaude = join(genie, 'accounts', 'claude', CLAUDE.lab), studioCodex = join(genie, 'accounts', 'codex', CODEX.studio);
    for (const dir of [workspace, OUT, claudeStub, join(codexStub, 'homes'), studioClaude, labClaude, studioCodex, join(root, '.claude'), join(root, '.codex'), join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, '.codex', 'config.toml'), 'model = "gpt-6.1-sol"\n');

    /** The stand-in's own copy, beside what it answers from; what Genie runs of it. */
    const standIn = (dir, name, module) => { const script = join(dir, module); copyFileSync(resolve('scripts', module), script); chmodSync(script, 0o755); return WIN ? standInExe(dir, name, module) : script; };
    const lines = (file) => { try { return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

    // CLAUDE CODE: who is signed in where, and what a read of each says. `null` takes the entry away: nobody is signed in there.
    const claudeAccount = (email, configDirectory, used, more = {}) => ({ loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max', ...(configDirectory ? { configDirectory } : {}), limit: { seven_day: used }, delayMs: 1_500, ...more });
    const statusFile = join(claudeStub, 'status.json');
    const claudeHolds = (dir, entry) => { const all = json(statusFile) ?? {}; if (entry === null) delete all[dir]; else all[dir] = entry; writeFileSync(statusFile, JSON.stringify(all)); };
    claudeHolds('', claudeAccount('main@example.invalid', null, 0.12));
    claudeHolds(studioClaude, claudeAccount('studio@example.invalid', studioClaude, 0.33));
    claudeHolds(labClaude, claudeAccount('lab@example.invalid', labClaude, 0.05));
    const claudeSignsInWith = (used) => writeFileSync(join(claudeStub, 'login.json'), JSON.stringify({ [studioClaude]: claudeAccount('studio@example.invalid', studioClaude, used) }));

    // CODEX: the same, per home.
    const codexHolds = (home, entry) => writeFileSync(join(codexStub, 'homes', `${createHash('sha256').update(home).digest('hex').slice(0, 16)}.json`), JSON.stringify({ home, ...entry }));
    const codexAccount = (email) => ({ type: 'chatgpt', email, planType: 'plus' });
    codexHolds(join(root, '.codex'), { account: codexAccount('main@example.invalid'), limits: limits(22, 12) });
    codexHolds(studioCodex, { account: codexAccount('studio@example.invalid'), limits: limits(9, 33) });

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
        account(CODEX.studio, 'codex', 'Studio', 'studio@example.invalid', studioCodex),
    ] }, null, 2));

    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(`app: ${e.message}`));
    page = await Cdp.connect((await until('the main window', async () => mainWindow(await targets(PORT)), 240_000)).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    await page.send('Page.enable');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await closeWhatsNew((expression) => page.evaluate(expression));
    // The sign-in page Genie opens is noted here, not opened: a real browser would lie over Genie's window (Windows does not know BROWSER).
    const main = await Cdp.connect((await until('the main inspector', async () => (await targets(INSPECT))[0], 30_000)).webSocketDebuggerUrl);
    await main.evaluate("(() => { const { shell } = process.getBuiltinModule('node:module').createRequire(process.execPath)('electron'); globalThis.__went = []; shell.openExternal = async (url) => { globalThis.__went.push(url); }; return true; })()");
    const went = () => main.evaluate('globalThis.__went');
    /** A page of the provider's was handed to the browser since there were `n`. */
    const opened = async (n) => Boolean(await maybe('the sign-in page', async () => (await went()).slice(n).some((url) => url.startsWith('https://')), 30_000));

    const has = (sel) => page.call((s) => Boolean(document.querySelector(s)), sel);
    const text = (sel) => page.call((s) => document.querySelector(s)?.textContent ?? null, sel);
    /**
     * A REAL MOUSE CLICK on what the selector finds (the one with those words, when words are given): moved there, pressed, released. Cards
     * move as readings arrive, so it is pressed only when the mouse would reach it; false when it never would within 10 seconds.
     */
    const seen = () => page.call(() => ({ visibility: document.visibilityState, focus: document.hasFocus() }));
    const click = async (sel, words = null) => {
        const find = () => page.call((s, w) => {
            const el = [...document.querySelectorAll(s)].find((e) => w === null || e.textContent.trim() === w);
            if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return null;
            el.scrollIntoView({ block: 'nearest' });
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, sel, words);
        const at = await maybe(`a click on ${sel}`, async () => { const one = await find(); if (!one) return null; await sleep(120); const two = await find(); return two && two.x === one.x && two.y === one.y ? two : null; }, 10_000);
        if (!at) { console.log(`NOT PRESSED ${sel}: ${JSON.stringify(await seen())}`); return false; }
        const from = Date.now();
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
        // A page that is not in view takes no presses: said here, where it happens.
        if (Date.now() - from > 1_000) console.log(`SLOW PRESS ${Date.now() - from} ms ${sel}: ${JSON.stringify(await seen())}`);
        return true;
    };

    // THE WATCHER: every change of the page, every account's card and row. `caught` holds what said both at once.
    const watching = await page.call(() => {
        const both = (el) => el.querySelector('[data-account-live="ready"]') !== null && /isn.t signed in|refused this account.s sign-in|on another account now/.test(el.textContent);
        const seen = { looks: 0, cards: 0, caught: [] };
        window.__signedOut1325 = seen;
        const look = () => { seen.looks += 1; for (const el of document.querySelectorAll('section[data-account], [data-settings-account]')) { seen.cards += 1; if (both(el) && seen.caught.length < 5) seen.caught.push(el.textContent.slice(0, 300)); } };
        new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
        const made = document.createElement('section');
        made.innerHTML = '<span data-account-live="ready">Signed in</span><p>This account isn\'t signed in to Claude Code</p>';
        return both(made);
    });
    check('W0', watching === true, 'CONTROL: the watcher knows a card that says both');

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
    const isIn = (c, used) => c.live === 'Signed in' && !c.reading && c.text.includes(`${used}%`) && !c.can.includes('account-sign-in');
    const isOut = (c) => c.live === 'Not signed in' && c.words.join() === 'Sign in again' && !c.can.includes('account-switch');
    /** Press it, then wait for the signed-out card; how long that took, so a later look at every account (20 s) cannot be what did it. */
    const refusedAfter = async (p, sel, pressed) => { const from = Date.now(); const ok = await pressed(); const c = await p.when('Not signed in', sel, isOut, 12_000); return { ok, c, ms: Date.now() - from }; };
    const settings = async (p) => { await p.close(); await page.evaluate(`window.location.hash = '#genie://settings/providers'; true`); await until('Settings lists Studio', () => has(p.inSettings), 30_000); await page.call((s) => { document.querySelector(s)?.scrollIntoView({ block: 'center' }); return true; }, p.inSettings); await sleep(500); };
    const checkInSettings = (p) => async () => (await click(`${p.inSettings} [data-row-menu]`)) && (await click('[data-row-item]', 'Check usage now'));

    // A: CLAUDE CODE.
    const a = place('claude', CLAUDE), claudeCalls = () => lines(join(claudeStub, 'calls.jsonl'));
    const logins = () => claudeCalls().filter((c) => c.args[0] === 'auth' && c.args[1] === 'login');
    /** The page is handed to the browser, Claude Code asks for the code, the person pastes it. */
    const finishClaude = async (sel) => {
        const field = `${sel}[data-sign-in-pending="${CLAUDE.studio}"] [data-sign-in-code] input`;
        if (!(await maybe('the code field', () => has(field), 30_000)) || !(await click(field))) return false;
        await page.send('Input.insertText', { text: 'stand-in-code' });
        return click(`${sel}[data-sign-in-pending="${CLAUDE.studio}"] [data-action="sign-in-send-code"]`);
    };
    await a.open();
    let c = await a.when('Studio read', a.inPanel, (x) => x.live === 'Signed in' && x.can.includes('account-switch') && x.can.includes('check-usage') && !x.reading, 60_000);
    check('A1', c !== null, 'the panel: Studio is signed in and offers Switch', c ?? await a.read(a.inPanel));
    await page.shot('01-claude-panel-signed-in');

    claudeHolds(studioClaude, claudeAccount('studio@example.invalid', studioClaude, 0.33, { fail: 'authentication_failed' }));
    const asked1 = await click(`${a.inPanel} [data-action="check-usage"]`);
    c = await a.when('trying again', a.inPanel, (x) => !x.reading && x.text.includes('Usage could not be read. Genie tries again in a few minutes.'), 30_000);
    check('A2a', asked1 && c !== null && c.live === 'Signed in' && !c.can.includes('account-sign-in'), 'refused once: the card says that Genie tries again, and nobody is asked to sign in', c ?? await a.read(a.inPanel));
    await page.shot('02a-claude-panel-tries-again');
    const reads = () => claudeCalls().filter((x) => x.probe && x.dir === studioClaude).length, readsBefore = reads(), waited = Date.now();
    c = await a.when('Not signed in', a.inPanel, isOut, 345_000);
    let r = { ok: reads() === readsBefore + 1 && Date.now() - waited > 240_000, c, ms: Date.now() - waited };
    check('A2', r.ok && r.c !== null, 'read once more by itself five minutes later and refused again: Not signed in and Sign in again, no Switch, in the panel that stayed open', { ms: r.ms, card: r.c ?? await a.read(a.inPanel) });
    check('A2b', json(statusFile)[studioClaude].loggedIn === true, 'while Claude Code itself still says it is signed in there: the refused read counts');
    await page.shot('02-claude-panel-refused');

    claudeHolds('', claudeAccount('main@example.invalid', null, 0.96));
    check('A3', await click(`${a.pop} [data-account="${CLAUDE.main}"] [data-action="check-usage"]`), 'Main is read again, at 96%');
    const offer = await maybe('the offer', () => text(`${a.pop} [data-switch-offer]`), 60_000);
    check('A3b', /Lab/.test(offer ?? '') && !/Studio/.test(offer ?? 'Studio'), 'the offer names Lab, which is signed in, never Studio', offer);
    await page.shot('03-claude-offer-leaves-it-out');
    claudeHolds('', claudeAccount('main@example.invalid', null, 0.12));

    claudeSignsInWith(0.07);
    let pages = (await went()).length;
    check('A4', await click(`${a.inPanel} [data-action="account-sign-in"]`) && Boolean(await maybe('Claude Code\'s own sign-in', async () => logins().find((x) => x.dir === studioClaude) ?? null, 30_000)), 'Sign in again starts Claude Code\'s own sign-in, in Studio\'s folder', logins());
    check('A4a', await opened(pages), 'and opens the sign-in page in the browser');
    await maybe('the code field', () => has(`${a.pop} [data-sign-in-code] input`), 30_000);
    await page.shot('04-claude-signing-in');
    check('A4b', await finishClaude(`${a.pop} `), 'the code is pasted and sent');
    await a.open();
    c = await a.when('Studio signed in again', a.inPanel, (x) => isIn(x, 7), 60_000);
    check('A4c', c !== null, 'Studio is signed in again, with the usage of now', c ?? await a.read(a.inPanel));
    await page.shot('05-claude-panel-signed-in-again');

    await settings(a);
    c = await a.when('Studio in Settings', a.inSettings, (x) => isIn(x, 7));
    check('A5', c !== null, 'Settings says the same', c ?? await a.read(a.inSettings));
    claudeHolds(studioClaude, null);
    r = await refusedAfter(a, a.inSettings, checkInSettings(a));
    check('A5b', r.ok && r.c !== null, 'signed out in Claude Code: the open page says Not signed in, with Sign in again', { ms: r.ms, card: r.c ?? await a.read(a.inSettings) });
    const stale = await maybe('the notice gone', async () => !(await page.call(() => [...document.querySelectorAll('[data-alert-toast]')].some((t) => (t.textContent ?? '').includes('Studio is signed in.')))), 2_000);
    check('A5c', stale === true, 'and no notice beside it still says that Studio is signed in');
    await page.shot('06-claude-settings-signed-out');
    claudeSignsInWith(0.08);
    const before = logins().length;
    check('A6', await click(`${a.inSettings} [data-action="account-sign-in"]`) && await finishClaude(`${a.inSettings} `) && logins().length === before + 1, 'Sign in again there signs it in');
    c = await a.when('signed in again in Settings', a.inSettings, (x) => isIn(x, 8), 60_000);
    check('A6b', c !== null, 'and Settings shows it, with the usage of now', c ?? await a.read(a.inSettings));
    await page.shot('07-claude-settings-signed-in-again');

    // Claude Code's main folder with nobody signed in to it: signed out too, never "on another account now".
    const inMain = `${a.pop} [data-account="${CLAUDE.main}"]`;
    await a.open();
    // A look at who is signed in, which no press on Main's card asked for: first everything asked has to be over, then Lab is read, more than
    // 20 s later, and that brings the look.
    const allQuiet = async () => {
        let calls = -1;
        const quiet = await maybe('nothing asked any more', async () => { const n = claudeCalls().length, same = n === calls; calls = n; await sleep(2_000); return same; }, 40_000);
        await sleep(21_000);
        return quiet === true;
    };
    const mainReads = () => claudeCalls().filter((x) => x.probe && x.dir === null).length;
    const readLab = () => click(`${a.pop} [data-account="${CLAUDE.lab}"] [data-action="check-usage"]`);
    // The usual case: signed in and read, and somebody else signs in elsewhere on this computer (Tynn #1579).
    const wellRead = (x) => x.live === 'Signed in' && !x.reading && /[0-9]+%/.test(x.text) && !/on another account now/.test(x.text);
    const wasIn = await a.when('Main signed in and read', inMain, wellRead);
    await page.shot('07b-claude-main-signed-in-and-read');
    let still = await allQuiet(), readsThen = mainReads();
    await page.call((s) => {
        const seen = { looks: 0, bare: [] }; window.__usual1579 = seen;
        new MutationObserver(() => { const el = document.querySelector(s); if (!el) return; seen.looks += 1; if (el.querySelector('[data-account-live="elsewhere"]') && !el.querySelector('[data-account-usage-failed]') && seen.bare.length < 3) seen.bare.push(el.textContent.slice(0, 200)); }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    }, inMain);
    claudeHolds('', claudeAccount('somebody-else@example.invalid', null, 0.5));
    let looked = await readLab();
    c = await a.when('somebody else, from signed in', inMain, (x) => x.live === 'On another account now' && /is on another account now, so this one/.test(x.text), 30_000);
    const usual = await page.call(() => window.__usual1579);
    check('A6e', wasIn !== null && still && looked && c !== null && mainReads() === readsThen && usual.looks > 0 && usual.bare.length === 0, 'Main was signed in and read, and somebody else signs in: found by a look, the badge and the line that says why come together', { ...usual, quiet: still, reads: mainReads() - readsThen, before: wasIn, card: c ?? await a.read(inMain) });
    await page.shot('07c-claude-main-somebody-else-from-signed-in');
    still = await allQuiet(); readsThen = mainReads();
    claudeHolds('', claudeAccount('main@example.invalid', null, 0.12));
    looked = await readLab();
    c = await a.when('its own again, by a look', inMain, wellRead);
    check('A6f', still && looked && c !== null && mainReads() === readsThen && !(await has(`${inMain} [data-account-usage-failed]`)), 'its own sign-in is back: the next look takes the badge and the line away together', { quiet: still, reads: mainReads() - readsThen, card: c ?? await a.read(inMain) });
    await page.shot('07d-claude-main-its-own-again-by-a-look');
    claudeHolds('', null);
    r = await refusedAfter(a, inMain, () => click(`${inMain} [data-action="check-usage"]`));
    check('A7', r.ok && r.c !== null && !/on another account now/.test(r.c.text), 'nobody is signed in to the main folder: Main says Not signed in, with Sign in again', { ms: r.ms, card: r.c ?? await a.read(inMain) });
    await page.shot('08-claude-main-nobody');
    // And with somebody else's sign-in in it: the badge, the line under it and the button agree.
    claudeHolds('', claudeAccount('somebody-else@example.invalid', null, 0.5));
    const pressed = await click(`${inMain} [data-action="check-usage"]`);
    c = await a.when('somebody else', inMain, (x) => x.live === 'On another account now' && !x.reading && /is on another account now, so this one/.test(x.text), 30_000);
    check('A8', pressed && c !== null && c.words.join() === 'Sign in again' && !c.can.includes('account-switch') && !/Signed in|Not signed in/.test(c.text), 'somebody else is signed in to it: On another account now, in the badge and in the line, with Sign in again', c ?? await a.read(inMain));
    await page.shot('09-claude-main-somebody-else');
    // The same with no press on this card: a look at who is signed in finds them, and puts why where the line of before was (Tynn #1579).
    // Badge and line come together: the card is never seen without one of the two. First everything the press asked has to be over, or it is
    // the press that finds them; then Lab is read, more than 20 s later, and that brings the look.
    claudeHolds('', null);
    r = await refusedAfter(a, inMain, () => click(`${inMain} [data-action="check-usage"]`));
    const nobodyLine = await a.when('nobody, read to the end', inMain, (x) => isOut(x) && !x.reading && /isn.t signed in to Claude Code/.test(x.text), 30_000);
    const quiet = await allQuiet(), readsOfMain = mainReads();
    await page.call((s) => {
        const seen = { looks: 0, bare: [] }; window.__line1579 = seen;
        new MutationObserver(() => { const el = document.querySelector(s); if (!el) return; seen.looks += 1; if (!el.querySelector('[data-account-usage-failed], [data-account-usage-reading]') && seen.bare.length < 3) seen.bare.push(el.textContent.slice(0, 200)); }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    }, inMain);
    const stand = () => page.call((s) => [...document.querySelectorAll(`${s} [data-action]`)].map((b) => `${b.getAttribute('data-action')} ${Math.round(b.getBoundingClientRect().top)}`).join(), inMain), stood = await stand();
    claudeHolds('', claudeAccount('somebody-else@example.invalid', null, 0.5));
    const lab = await readLab();
    c = await a.when('somebody else, with no press', inMain, (x) => x.live === 'On another account now' && /is on another account now, so this one/.test(x.text), 30_000);
    const line = await page.call(() => window.__line1579);
    check('A9', r.ok && nobodyLine !== null && quiet && lab && c !== null && mainReads() === readsOfMain && line.looks > 0 && line.bare.length === 0, 'found by a look, with no press on it: the badge and the line under it change together', { ...line, card: c ?? await a.read(inMain) });
    await page.shot('09b-claude-main-somebody-else-no-press');
    check('A9b', stood.includes('check-usage') && await stand() === stood, 'and no button of the card has moved', { before: stood, after: await stand() });
    // Its own sign-in again: the read that works says so on the badge as well, not the next look, and the line goes with nothing moving.
    claudeHolds('', claudeAccount('main@example.invalid', null, 0.12));
    const again = await click(`${inMain} [data-action="check-usage"]`), readAt = Date.now();
    c = await a.when('its own again', inMain, (x) => isIn({ ...x, can: x.can.filter((y) => y !== 'account-sign-in') }, 12), 10_000);
    check('A9c', again && c !== null && !(await has(`${inMain} [data-account-usage-failed]`)), 'its own sign-in again: the badge and the usage say so together', { ms: Date.now() - readAt, card: c ?? await a.read(inMain) });
    const usageAt = (of) => of.split(',').find((x) => x.startsWith('check-usage')), back = await stand();
    check('A9d', usageAt(back) !== undefined && usageAt(back) === usageAt(stood), 'and Check usage now stands where it stood, with Sign in again gone too', { before: stood, after: back });
    await page.shot('09c-claude-main-its-own-again');
    claudeHolds('', claudeAccount('main@example.invalid', null, 0.12));
    await a.close();

    // B: CODEX. The first answer of a refused sign-in is an error, the next one says that nobody is signed in (measured on 0.180.0).
    const b = place('codex', CODEX), codexLogins = () => lines(join(codexStub, 'calls.jsonl')).filter((x) => x.method === 'account/login/start');
    const refusedCodex = () => codexHolds(studioCodex, { account: codexAccount('studio@example.invalid'), limits: limits(9, 33), refused: true });
    const finishCodex = async (used) => {
        const n = codexLogins().length;
        return { start: async () => (await maybe('Codex\'s own sign-in', async () => codexLogins()[n] ?? null, 30_000))?.home === studioCodex, finish: () => writeFileSync(join(codexStub, 'finish-login.json'), JSON.stringify({ email: 'studio@example.invalid', plan: 'plus', limits: limits(4, used) })) };
    };
    await b.open();
    c = await b.when('Studio read', b.inPanel, (x) => x.live === 'Signed in' && x.can.includes('account-switch') && x.can.includes('check-usage') && !x.reading, 60_000);
    check('B1', c !== null, 'the panel: Studio is signed in and offers Switch', c ?? await b.read(b.inPanel));
    await page.shot('10-codex-panel-signed-in');
    refusedCodex();
    r = await refusedAfter(b, b.inPanel, () => click(`${b.inPanel} [data-action="check-usage"]`));
    check('B2', r.ok && r.c !== null, 'its sign-in is refused: Not signed in and Sign in again, no Switch, in the panel that stayed open', { ms: r.ms, card: r.c ?? await b.read(b.inPanel) });
    await page.shot('11-codex-panel-refused');
    pages = (await went()).length;
    let signing = await finishCodex(17);
    check('B4', await click(`${b.inPanel} [data-action="account-sign-in"]`) && await signing.start(), 'Sign in again starts Codex\'s own sign-in, in Studio\'s folder');
    check('B4a', await opened(pages), 'and opens the sign-in page in the browser');
    signing.finish();
    await b.open();
    c = await b.when('Studio signed in again', b.inPanel, (x) => isIn(x, 17), 60_000);
    check('B4b', c !== null, 'Studio is signed in again, with the usage of now', c ?? await b.read(b.inPanel));
    await page.shot('12-codex-panel-signed-in-again');

    await settings(b);
    refusedCodex();
    r = await refusedAfter(b, b.inSettings, checkInSettings(b));
    check('B5', r.ok && r.c !== null, 'refused once more: the open Settings page says Not signed in, with Sign in again', { ms: r.ms, card: r.c ?? await b.read(b.inSettings) });
    await page.shot('13-codex-settings-refused');
    signing = await finishCodex(18);
    check('B6', await click(`${b.inSettings} [data-action="account-sign-in"]`) && await signing.start(), 'Sign in again there starts Codex\'s own sign-in');
    signing.finish();
    c = await b.when('signed in again in Settings', b.inSettings, (x) => isIn(x, 18), 60_000);
    check('B6b', c !== null, 'and Settings shows it signed in, with the usage of now', c ?? await b.read(b.inSettings));
    await page.shot('14-codex-settings-signed-in-again');

    codexHolds(studioCodex, { account: codexAccount('studio@example.invalid'), limits: limits(4, 18), offline: true });
    const asked = await checkInSettings(b)();
    c = await b.when('the read that failed', b.inSettings, (x) => !x.reading && /could not|couldn.t|can.t/i.test(x.text), 60_000);
    check('B7', asked && c !== null && c.live === 'Signed in' && !c.can.includes('account-sign-in'), 'with no network the read fails, says so, and Studio stays signed in', c ?? await b.read(b.inSettings));
    await page.shot('15-codex-settings-offline');

    const watched = await page.call(() => window.__signedOut1325);
    check('W1', watched.looks > 50 && watched.cards > 50 && watched.caught.length === 0, 'no card ever said Signed in over a refused sign-in', watched);
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    console.error(`FAIL: ${failure}`);
    try { if (page) await page.shot('failure'); } catch { /* gone */ }
} finally {
    for (const s of sessions) { try { s.socket.close(); } catch { /* gone */ } }
    const hostPid = root ? json(join(root, '.genie', 'runtime', 'host.json'))?.pid ?? null : null;
    if (app && WIN) {
        // The app's tree, this run's genie-host and the agent's stand-in, ended and waited for by one helper (Tynn #1031).
        const ended = await endOwnRun({ app, hostPid, since: RUN_BEGAN });
        if (!ended.ok) { code = 1; console.log(`FAIL LEFT RUNNING by this row's own cleanup: ${ended.words}`); }
    } else if (app) {
        if (app.exitCode === null) { try { process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } }
        await sleep(2_000);
        if (app.exitCode === null) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
        try { if (hostPid) process.kill(hostPid, 'SIGKILL'); } catch { /* gone */ }
    }
    try { if (code !== 0 && root) { copyFileSync(join(root, '.genie', 'logs', 'genie-host.log'), join(OUT, 'genie-host.log')); for (const provider of ['claude', 'codex']) copyFileSync(join(root, `stub-${provider}`, 'calls.jsonl'), join(OUT, `calls-${provider}.jsonl`)); } } catch { /* none */ }
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, failure, checks }, null, 2));
}
console.log(code === 0 ? '\nSIGNED OUT SAYS SO OK' : `\nSIGNED OUT SAYS SO FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
