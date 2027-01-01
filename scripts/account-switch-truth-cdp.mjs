#!/usr/bin/env node
/**
 * A SWITCH TELLS THE TRUTH (Tynn #1160), in the real app with a stand-in Claude Code (scripts/limit-hold-stub-claude.mjs).
 * CI and test VMs only, never a desktop.
 *
 *   node scripts/account-switch-truth-cdp.mjs            (Linux: under xvfb-run when there is no display)
 *
 * Seeded: three Claude accounts with folders of their own. Spent is active and its week is used up; Roomy is signed in with
 * 65 % of its week left; Away has more room, but nobody is signed in to it; Metered, signed in, has the most, but is paid per use, so it is
 * never suggested nor switched to by itself (Tynn #1205). Then:
 *   T1 the switch offer names Roomy and never Away (shot 01)
 *   T2 Sign in to Away fails: the popover keeps why, with Retry; Retry signs in again; Dismiss puts it away (shot 02)
 *   T3 Switch to Roomy while Claude Code cannot be asked: refused in the popover with Retry, Spent still active (shot 03)
 *   T4 "Switch to the account with the most room", and atlas runs out on Spent: the automatic switch fails, and says so with
 *      its reason; never "switched", no sign-in started, Spent still active (shot 04)
 *   T5 Roomy is signed out too: no switch, no sign-in, and the line says which account is not signed in (shot 05)
 *   T6 Roomy is signed in again: Genie switches, and says it only once the account book has Roomy active (shot 06)
 *   T6e the person's own Switch to Metered says who is billed and for how many agents, and Cancel changes nothing (shot 07; Tynn #1205)
 *   T6j all that time nothing read Metered's usage, though Roomy's was read by itself; its own button says it costs a little and reads it once (shot 08)
 *   T7 Take Over on atlas: Claude Code opens in Roomy's own folder, the active account's (Tynn #1183)
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32', OUT = resolve('ci-out/account-switch-truth-1160'), PORT = 9441, INSPECT = 9442, sessions = [], checks = [];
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
    /** Fixed code, or a function with its values as arguments: never code built from values (cdp-call.mjs). */
    async evaluate(what, ...args) {
        const raw = (method, params) => this.send(method, params).then((result) => ({ result }), (error) => ({ error: { message: error.message } }));
        const f = typeof what === 'function' ? await callFunction(raw, what, args) : await raw('Runtime.evaluate', { expression: what, returnByValue: true, awaitPromise: true });
        if (f.error) throw new Error(f.error.message);
        if (f.result.exceptionDetails) throw new Error(f.result.exceptionDetails.exception?.description ?? 'page exception');
        return f.result.result.value;
    }
}

// THE ACCOUNTS. Names are fixtures (no person).
const SPENT = `account_${'e'.repeat(32)}`, ROOMY = `account_${'f'.repeat(32)}`, AWAY = `account_${'a'.repeat(32)}`, METERED = `account_${'d'.repeat(32)}`;
const SESSION = '5b0c6a1e-84d2-4c3f-9e7a-1089aaaa0001';
const HOUR = 3_600_000;

let app, page, root, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-switch-1160-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime');
    mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stubDir = join(root, 'stub'); mkdirSync(stubDir);
    const stub = join(stubDir, 'claude.mjs');
    copyFileSync(resolve('scripts/limit-hold-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
    let binary = stub;
    if (WIN) {
        // A Take Over types the CLI's path into a terminal, where a script does not run as itself: an .exe, as the real one is (Tynn #1183).
        writeFileSync(join(stubDir, 'node-path.txt'), process.execPath);
        writeFileSync(join(stubDir, 'stub-claude-cli-1067.mjs'), "import './claude.mjs';\n");
        binary = join(stubDir, 'claude.exe');
        const csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
        const built = spawnSync(csc, ['/nologo', '/target:exe', '/platform:x64', `/out:${binary}`, resolve('scripts', 'stub-cli-exe-1067.cs')], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
        demand(built.status === 0, `csc could not build the stand-in .exe: ${((built.stdout ?? '') + (built.stderr ?? '')).slice(-400)}`);
    }
    const spentDir = join(genie, 'accounts', 'claude', SPENT), roomyDir = join(genie, 'accounts', 'claude', ROOMY), awayDir = join(genie, 'accounts', 'claude', AWAY), meteredDir = join(genie, 'accounts', 'claude', METERED);
    mkdirSync(spentDir, { recursive: true }); mkdirSync(roomyDir, { recursive: true }); mkdirSync(awayDir, { recursive: true }); mkdirSync(meteredDir, { recursive: true });
    const roomyIn = { loggedIn: true, authMethod: 'claude.ai', email: 'roomy@example.invalid', subscriptionType: 'max', configDirectory: roomyDir, used: 0.35 };
    const table = { [spentDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'spent@example.invalid', subscriptionType: 'max', configDirectory: spentDir, spent: true }, [roomyDir]: roomyIn,
        [meteredDir]: { loggedIn: true, authMethod: 'api_key', apiKeySource: '/login managed key', email: 'metered@example.invalid', orgId: 'org-metered', orgName: 'Example Org', configDirectory: meteredDir, used: 0.02 } };
    /** Who is signed in where from now on; Away has no entry, so `auth status` there says nobody is. */
    const setRoomy = (state) => { if (state === null) delete table[roomyDir]; else table[roomyDir] = state; writeFileSync(join(stubDir, 'status.json'), JSON.stringify(table)); };
    setRoomy(roomyIn);
    const calls = () => { try { return readFileSync(join(stubDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    const logins = () => calls().filter((c) => c.args?.[0] === 'auth' && c.args?.[1] === 'login');
    const bookFile = join(runtime, 'accounts.json');
    const active = () => json(bookFile)?.active?.claude;
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: binary };
    for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const atlas = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'atlas' && a.provider === 'claude');
    demand(atlas, 'the seeded claude agent');
    const created = new Date(Date.now() - 86_400_000).toISOString();
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: SPENT }, accounts: [
        // The machine-default Claude login the book always has (no reading of its own: its room is unknown, never offered).
        { id: 'account_legacy_claude', provider: 'claude', legacy: true, label: 'Default', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: null, plan: null }, createdAt: created },
        { id: 'account_legacy_codex', provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(root, '.codex'), identity: { name: null, email: null, plan: null }, createdAt: created },
        { id: SPENT, provider: 'claude', legacy: false, label: 'Spent', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'spent@example.invalid', plan: 'max' }, createdAt: created, configDir: spentDir, method: 'subscription' },
        { id: ROOMY, provider: 'claude', legacy: false, label: 'Roomy', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'roomy@example.invalid', plan: 'max' }, createdAt: created, configDir: roomyDir, method: 'subscription' },
        { id: AWAY, provider: 'claude', legacy: false, label: 'Away', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'away@example.invalid', plan: 'max' }, createdAt: created, configDir: awayDir, method: 'subscription' },
        { id: METERED, provider: 'claude', legacy: false, label: 'Metered', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'metered@example.invalid', plan: null }, createdAt: created, configDir: meteredDir, method: 'console' },
    ] }, null, 2));
    // Each account's own last reading, as the host saves them (Tynn #1070): Spent's week used up, Roomy's 65 % left, Away's 95 %.
    const now = Date.now();
    const win = (leftPct, resetsAtMs) => ({ window: '7d', usedPct: 100 - leftPct, leftPct, resetsAtMs, over: false });
    const reading = (accountId, w) => ({ source: { provider: 'claude', accountId }, runId: 'seed', room: { plan: null, window: '7d', leftPct: w.leftPct, resetsAtMs: w.resetsAtMs, over: false, windows: [w] } });
    writeFileSync(join(genie, 'headroom-board.json'), JSON.stringify({ format: 2, readings: [reading(SPENT, win(0, now + 144 * HOUR)), reading(ROOMY, win(65, now + 72 * HOUR)), reading(AWAY, win(95, now + 72 * HOUR)), reading(METERED, win(98, now + 72 * HOUR))] }));
    // Its conversation is in the shared session store, so it can move to Roomy on its own thread.
    mkdirSync(join(root, '.claude', 'projects', '-workspace'), { recursive: true });
    writeFileSync(join(root, '.claude', 'projects', '-workspace', `${SESSION}.jsonl`), `${JSON.stringify({ type: 'summary', sessionId: SESSION })}\n`);

    const fd = openSync(join(OUT, 'electron.log'), 'w'), electron = resolve('node_modules/electron', WIN ? 'dist/electron.exe' : 'dist/electron');
    const args = ['.', `--remote-debugging-port=${PORT}`, `--inspect=${INSPECT}`, `--user-data-dir=${join(root, 'profile')}`]; if (!WIN) args.push('--no-sandbox');
    const xvfb = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    app = spawn(xvfb ? 'xvfb-run' : electron, xvfb ? ['--auto-servernum', '--server-args=-screen 0 1440x900x24', electron, ...args] : args, { env, windowsHide: true, detached: !WIN, stdio: ['ignore', fd, fd] }); closeSync(fd); app.on('error', (e) => console.error(e.message));
    page = await Cdp.connect((await until('the main window', async () => mainWindow(await targets(PORT)), 240_000)).webSocketDebuggerUrl);
    await waitForPageProbe(page);
    await until('the page connection', () => page.evaluate('window.genieTest.localProtocol.state().phase === "ready"'), 60_000);
    await page.send('Page.enable');
    const shot = async (name) => { const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.data, 'base64')); console.log(`SHOT ${name}.png`); };
    const press = (selector) => page.evaluate((sel) => { const el = document.querySelector(sel); if (!el || el.disabled) return false; el.scrollIntoView({ block: 'nearest' }); el.click(); return true; }, selector);
    const there = (selector) => page.evaluate((sel) => Boolean(document.querySelector(sel)), selector);
    const text = (selector) => page.evaluate((sel) => document.querySelector(sel)?.textContent ?? null, selector);
    await closeWhatsNew((expression) => page.evaluate(expression));

    const CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = '[data-account-popover="claude"]', LINE = '[data-accounts-active-out]';
    const CHAT = `[data-chat="pinned"][data-chat-subject="${atlas.id}"]`;
    const BOX = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input]`;
    const FIELD = `${BOX} textarea, ${BOX} [contenteditable="true"]`;
    /** The accounts read again, as a window does: the host asks Claude Code again when its last answer is 20 s old. */
    const reread = () => page.evaluate(async () => { await (window.genieTest ?? window.genie).accounts?.(); });
    const eventually = (label, read, ms) => maybe(label, async () => { await reread(); return read(); }, ms);
    const openPopover = async () => { if (!(await there(POP))) await press(CHIP); await until('the popover', () => there(POP), 10_000); await sleep(400); };
    const closePopover = async () => { if (await there(POP)) await press(CHIP); await sleep(300); };
    await page.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; }, atlas.id);
    await until('atlas with its composer', () => there(FIELD), 60_000);

    // T1: the offer.
    await openPopover();
    const offer = await eventually('the offer', async () => { const t = await text(`${POP} [data-switch-offer]`); return t && /Roomy/.test(t) ? t : null; }, 60_000);
    check('T1a', Boolean(offer), 'the offer suggests Roomy, signed in with room', offer ?? await text(POP));
    check('T1b', !/Away/.test((await text(`${POP} [data-switch-offer]`)) ?? 'Away'), 'and never Away, which nobody is signed in to, though it has the most room');
    check('T1c', !/Metered/.test((await text(`${POP} [data-switch-offer]`)) ?? 'Metered'), 'nor Metered, which is paid per use, though it has more');
    const apart = await text(`${POP} [data-accounts-per-use]`);
    check('T1d', /Paid per use/.test((await text(`${POP} [data-account="${METERED}"] [data-account-per-use]`)) ?? '') && /Metered/.test(apart ?? '') && !/Roomy|Away/.test(apart ?? ''), 'Metered is listed apart, and says Paid per use', apart);
    await shot('01-offer-names-signed-in');

    // T2: a sign-in that fails.
    const FAILED = `${POP} [data-sign-in-failed="${AWAY}"]`;
    check('T2a', await press(`${POP} [data-account="${AWAY}"] [data-action="account-sign-in"]`), 'Sign in to Away takes a click');
    const why = await eventually('the failed sign-in', () => text(FAILED), 30_000);
    check('T2b', /Signing in to Away did not finish/.test(why ?? '') && /Retry/.test(why ?? ''), 'it failed: the popover says why, with Retry', why);
    await shot('02-failed-sign-in-retry');
    const before = logins().length;
    check('T2c', await press(`${FAILED} [data-action="account-retry"]`), 'Retry takes a click');
    check('T2d', Boolean(await maybe('a second login', async () => logins().length === before + 1, 20_000)), 'Retry runs the sign-in again', `${before} -> ${logins().length}`);
    await eventually('the second failure', () => there(FAILED), 30_000);
    // ONE NOTICE FOR IT (Tynn #1165), however often it fails; Dismiss in the popover puts that away too.
    const notices = () => page.evaluate(() => [...document.querySelectorAll('[data-alert-toast]')].map((t) => t.textContent ?? '').filter((t) => /Signing in to Away did not finish/.test(t)).length);
    const seenOnce = await maybe('its notice', async () => (await notices()) > 0, 10_000); await sleep(1_500);
    check('T2f', Boolean(seenOnce) && await notices() === 1, 'failed twice, it has one notice', String(await notices()));
    await shot('02b-one-notice');
    await press(`${FAILED} [data-action="account-dismiss"]`);
    check('T2e', Boolean(await eventually('dismissed', async () => !(await there(FAILED)), 15_000)), 'Dismiss puts it away');
    check('T2g', Boolean(await maybe('no notice', async () => (await notices()) === 0, 10_000)), 'and its notice with it', String(await notices()));
    const signInsAsked = logins().length;

    // T3: a refused switch.
    setRoomy({ broken: true });
    await eventually('Roomy no longer known to be signed in', async () => !(await there(`${POP} [data-account="${ROOMY}"] [data-account-live]`)), 60_000);
    check('T3a', await press(`${POP} [data-account="${ROOMY}"] [data-action="account-switch"]`), 'Switch to Roomy takes a click');
    const refusal = await maybe('the refusal', () => text(`${POP} [data-account-refused]`), 30_000);
    check('T3b', /could not ask Claude Code whether Roomy is signed in/.test(refusal ?? '') && /Retry/.test(refusal ?? ''), 'refused: the popover says why, with Retry', refusal);
    check('T3c', active() === SPENT, 'Spent is still the active account');
    await shot('03-refusal-retry');
    await closePopover();

    // T3 in Settings (Tynn #1165): the same refusal, with Retry, in the account's row.
    await page.evaluate(() => { window.location.hash = '#genie://settings/providers'; });
    const ROW = `[data-settings-account="${ROOMY}"]`;
    await until('the accounts in Settings', () => there(ROW), 30_000);
    check('T3d', await press(`${ROW} [data-action="account-switch"]`), 'Switch to Roomy in Settings takes a click');
    const inSettings = await maybe('the refusal in Settings', () => text(`${ROW} [data-account-refused]`), 30_000);
    check('T3e', /could not ask Claude Code whether Roomy is signed in/.test(inSettings ?? '') && /Retry/.test(inSettings ?? ''), 'refused: the row says why, with Retry', inSettings);
    await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'center' }), ROW);
    await shot('03b-refusal-in-settings');
    const probes = () => calls().filter((c) => c.args?.[0] === 'auth' && c.args?.[1] === 'status').length;
    const probed = probes();
    check('T3f', await press(`${ROW} [data-account-refused] [data-action="account-retry"]`) && Boolean(await maybe('asked again', async () => probes() > probed && /could not ask/.test((await text(`${ROW} [data-account-refused]`)) ?? ''), 30_000)), 'Retry asks Claude Code again, and is refused again', `${probed} -> ${probes()}`);
    check('T3g', await press(`${ROW} [data-account-refused] [data-action="account-dismiss"]`) && !(await there(`${ROW} [data-account-refused]`)), 'Dismiss puts it away');
    await page.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; }, atlas.id);
    await until('atlas with its composer again', () => there(FIELD), 30_000);

    // T4: the automatic switch fails.
    await page.evaluate(async () => { await (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: 'when_active_account_out', value: 'switch' }); });
    demand(await page.evaluate((sel) => { const f = document.querySelector(sel); f?.focus(); return document.activeElement === f; }, FIELD), 'the composer takes focus');
    await page.send('Input.insertText', { text: 'T1160 start the work' });
    demand(await press(`${BOX} [data-react-fancy-prompt-input-send]`), 'the send button');
    if (!(await maybe('atlas started', async () => calls().some((c) => !c.probe && c.args?.includes('--print')), 30_000))) await press('[data-action="start-agent"]');
    const failed = await maybe('the failed switch', async () => { const t = await text(LINE); return /could not switch/.test(t ?? '') ? t : null; }, 90_000);
    check('T4a', /^Spent is out until .+\. Genie could not switch to Roomy: Genie could not ask Claude Code whether Roomy is signed in\./.test(failed ?? ''), 'the automatic switch failed, said with its reason', failed ?? await text(LINE));
    check('T4b', /could not switch to Roomy/.test((await text(`${CHAT} [data-chat-active-out]`)) ?? ''), 'and said where atlas is held');
    check('T4c', active() === SPENT && !/Genie switched to/.test(await text('body')), 'Spent is still active, and nowhere is a switch announced');
    check('T4d', logins().length === signInsAsked, 'no sign-in was started');
    await shot('04-automatic-switch-failed');

    // T5: nobody is signed in to an account with room.
    setRoomy(null);
    // No line in the title bar, which has nothing to decide: the panel says it (Tynn #1643), and the chat of the agent it holds.
    const NEWS = `${POP} [data-accounts-news]`;
    await openPopover();
    const nobody = await eventually('the signed-out line', async () => { const t = await text(NEWS); return /not signed in/.test(t ?? '') ? t : null; }, 90_000);
    check('T5a', /^No other signed-in Claude subscription has room: Spent is out until .+\. Away has room but is not signed in\./.test(nobody ?? ''), 'only a signed-out account and one paid per use have room: said so, and neither is offered', nobody ?? await text(NEWS));
    check('T5b', !(await there(LINE)) && !(await there(`${NEWS} button`)) && /has room/.test((await text(`${CHAT} [data-chat-active-out]`)) ?? '') && !(await there(`${CHAT} [data-chat-active-out] [data-action="switch-account"]`)), 'no Switch to a signed-out account, so no line in the title bar; the chat says it');
    check('T5d', await page.evaluate((s) => document.querySelector(s)?.getAttribute('data-level') === 'danger', CHIP), 'its pill is red');
    check('T5c', logins().length === signInsAsked && active() === SPENT && json(bookFile).accounts.length === 6, 'no sign-in was started, no account added, Spent still active');
    await shot('05-automatic-signed-out');
    await closePopover();

    // T6: signed in again, Genie switches, and says so once it has.
    setRoomy(roomyIn);
    let activeWhenSaid = null;
    const switched = await eventually('the switch', async () => { const t = await text('body'); if (!/so Genie switched to Roomy/.test(t ?? '')) return null; activeWhenSaid = active(); return true; }, 90_000);
    check('T6a', Boolean(switched), 'Roomy signed in again: Genie switched to it and says so');
    await openPopover();
    const switchedNews = await maybe('the panel', async () => { const t = await text(NEWS); return /so Genie switched to Roomy/.test(t ?? '') ? t : null; }, 15_000);
    check('T6g', Boolean(switchedNews) && !(await there(LINE)), 'the panel says it, and the title bar does not', switchedNews);
    check('T6b', activeWhenSaid === ROOMY, 'the book already had Roomy active when it was said', activeWhenSaid);
    check('T6c', Boolean(await maybe('atlas told', () => page.evaluate(async (id) => { const d = await window.genieTest.agentDetail(id); return JSON.stringify(d?.rows ?? []).includes('so Genie switched to Roomy'); }, atlas.id), 20_000)), 'atlas, which it was made for, is told in its own stream');
    check('T6d', logins().length === signInsAsked, 'still with no sign-in started');
    await shot('06-automatic-switch-happened');

    // T6e: the person's own switch to the one paid per use (Tynn #1205): who is billed, for how many agents, before anything starts.
    const ASK = `${POP} [data-per-use-confirm]`;
    await openPopover();
    check('T6e', await press(`${POP} [data-account="${METERED}"] [data-action="account-switch"]`), 'Switch to Metered takes a click');
    const asked = await maybe('the question', () => text(ASK), 20_000);
    check('T6f', /^Metered is paid per use: everything your Claude agents do on it is billed to Example Org[.] This starts now, for 1 agent[.]/.test(asked ?? ''), 'it says who is billed and for how many agents', asked ?? await text(POP));
    check('T6g', active() === ROOMY, 'and nothing has changed yet', active());
    await shot('07-paid-per-use-question');
    check('T6h', await press(`${ASK} [data-action="per-use-cancel"]`) && Boolean(await maybe('the question gone', async () => !(await there(ASK)), 5_000)), 'Cancel takes a click');
    await sleep(1_500);
    check('T6i', active() === ROOMY, 'Roomy is still the active account', active());
    // T6j: its usage is a turn somebody pays for, so only the person asks for one (Tynn #1205). Roomy's own is the control: the same gauge.
    // The stand-in writes one line for a launch and one for each message it is sent: a turn is a message, never the launch before it.
    const turnsOn = (dir) => calls().filter((c) => c.probe && c.dir === dir && c.said !== undefined).length;
    const launchesOn = (dir) => calls().filter((c) => c.probe && c.dir === dir && c.args !== undefined).length;
    check('T6j', turnsOn(roomyDir) > 0 && turnsOn(meteredDir) === 0, 'the open panel read Roomy by itself, and never Metered', { Roomy: turnsOn(roomyDir), Metered: turnsOn(meteredDir) });
    const PAID = `${POP} [data-account="${METERED}"] [data-account-usage-paid]`;
    check('T6k', /^Paid per use: read only when you ask/.test((await text(PAID)) ?? '') && /costs a little/.test((await text(`${PAID} [data-action="check-usage"]`)) ?? ''), 'Metered says it is read only when asked for, and what that costs', await text(PAID));
    await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'center' }), PAID);
    await sleep(300); await shot('08-paid-per-use-usage');
    check('T6l', await press(`${PAID} [data-action="check-usage"]`) && Boolean(await maybe('Metered read', async () => turnsOn(meteredDir) === 1, 30_000)), 'its button reads it');
    await sleep(3_000);
    check('T6m', turnsOn(meteredDir) === 1 && launchesOn(meteredDir) === 1, 'one press, one paid read: one launch, one turn', { turns: turnsOn(meteredDir), launches: launchesOn(meteredDir) });
    await closePopover();

    // T7: the TUI of a Take Over is the active account's too. The stand-in logs each launch with its folder. A TUI is
    // started with the two files of its Take Over and nothing else: its settings and its MCP servers (Tynn #1230).
    const opened = await page.evaluate(async (id) => window.genieTest.takeOver(id), atlas.id);
    check('T7a', opened?.ok === true, 'Take Over opens', opened);
    const tui = await maybe('the TUI', async () => calls().find((c) => c.args?.length === 4 && c.args[0] === '--settings' && c.args[2] === '--mcp-config' && /[\\/]take-over-\d+-[^\\/]+[\\/]settings\.json$/.test(c.args[1]) && c.args[3] === c.args[1].replace(/settings\.json$/, 'mcp.json')), 30_000);
    check('T7b', tui?.dir === roomyDir, 'Claude Code runs in Roomy\'s own folder', tui?.dir ?? String(tui && 'the default folder'));
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    console.error(`FAIL: ${failure}`);
    try { if (page) { const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, 'failure.png'), Buffer.from(s.data, 'base64')); } } catch { /* gone */ }
    // The host's own log, for the reason (it is in the run's home, which the runner does not bring back).
    try { const hostLog = root ? join(root, '.genie', 'logs', 'genie-host.log') : null; if (hostLog && existsSync(hostLog)) { copyFileSync(hostLog, join(OUT, 'genie-host.log')); console.log(readFileSync(hostLog, 'utf8').split(/\r?\n/).slice(-40).join('\n')); } } catch { /* gone */ }
} finally {
    for (const s of sessions) { try { s.socket.close(); } catch { /* gone */ } }
    if (app && app.exitCode === null) { try { if (WIN) execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } }
    await sleep(2_000);
    if (app && app.exitCode === null && !WIN) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    try { const hostJson = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null; if (hostJson?.pid) process.kill(hostJson.pid, 'SIGKILL'); } catch { /* gone */ }
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, failure, checks }, null, 2));
}
console.log(code === 0 ? '\nACCOUNT SWITCH TRUTH OK' : `\nACCOUNT SWITCH TRUTH FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
