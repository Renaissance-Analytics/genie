#!/usr/bin/env node
/**
 * AN AGENT THAT DOES NOTHING SWITCHES ACCOUNTS WITH ITS NEXT WORK (Tynn #1480), in the real app with a stand-in Claude Code
 * (scripts/usage-on-switch-stub-claude.mjs). CI and test VMs only, never a desktop.
 *
 *   node scripts/idle-waits-cdp.mjs            (Linux: under xvfb-run when there is no display)
 *
 * Seeded: two Claude accounts, Main (the default home) and Aux (a folder of its own, active), and four agents, each with a conversation of
 * its own. All four are spoken to on Aux; then atlas is given a long piece of work and the others do nothing. Then:
 *   I1 Switch to Main: the panel counts the one that is switching and the three that switch with their next work apart (shot 01)
 *   I2 vega's header and chat say so (shot 02)
 *   I3 Sign out and remove on Aux while atlas works there: refused, with why; nobody was moved for it (shot 03)
 *   I4 atlas moves; the other three have no new process and were sent nothing; the panel has only them, as a note (shot 04)
 *   I5 a message to vega is answered on Main, in its own conversation, once (shot 05)
 *   I6 Sign out and remove while Claude Code does not start on Main: Aux stays, and it names who could not leave and why (shot 06)
 *   I7 Retry once it does: the row shows that it works (shot 07); then the two are on Main, were sent nothing, and Aux is gone (shot 08)
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/idle-waits-1480'), PORT = 9463, INSPECT = 9464, sessions = [], checks = [];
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

// THE ACCOUNTS AND THE AGENTS. Names are fixtures (no person).
const MAIN = 'account_legacy_claude', AUX = `account_${'d'.repeat(32)}`;
const thread = (n) => `5b0c6a1e-84d2-4c3f-9e7a-1480aaaa000${n}`;

let app, page, root, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-idle-1480-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime'), stubDir = join(root, 'stub'), stub = join(stubDir, 'claude.mjs');
    const auxDir = join(genie, 'accounts', 'claude', AUX), chats = join(root, '.claude', 'projects', '-workspace');
    for (const dir of [workspace, OUT, stubDir, auxDir, chats]) mkdirSync(dir, { recursive: true });
    copyFileSync(resolve('scripts/usage-on-switch-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
    const statusFile = join(stubDir, 'status.json');
    writeFileSync(statusFile, JSON.stringify({
        '': { loggedIn: true, authMethod: 'claude.ai', email: 'main@example.invalid', subscriptionType: 'max', limit: { seven_day: 0.12 }, delayMs: 300 },
        [auxDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'aux@example.invalid', subscriptionType: 'max', configDirectory: auxDir, limit: { seven_day: 0.33 }, delayMs: 300 },
    }));
    const lines = (name) => { try { return readFileSync(join(stubDir, name), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    /** The runs of one agent, by its conversation: the folder of each. */
    const runsOf = (a) => lines('calls.jsonl').filter((c) => !c.probe && c.args.includes('--print') && c.args[c.args.indexOf('--resume') + 1] === a.threadId).map((c) => c.dir);
    const saidTo = (a) => lines('said.jsonl').filter((s) => s.session === a.threadId);
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub };
    for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const seeded = json(join(runtime, 'agents.json')) ?? [], first = seeded.find((a) => a.name === 'atlas' && a.provider === 'claude');
    demand(first, 'the seeded claude agent');
    const agents = ['atlas', 'vega', 'lyra', 'rigel'].map((name, i) => ({ ...first, id: i === 0 ? first.id : `agent_${`a1b2c3e${i}`.repeat(4)}`, name, threadId: thread(i + 1) }));
    const [atlas, vega, lyra, rigel] = agents;
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify([...agents, ...seeded.filter((a) => a.id !== first.id)], null, 2));
    for (const a of agents) writeFileSync(join(chats, `${a.threadId}.jsonl`), `${JSON.stringify({ type: 'summary', sessionId: a.threadId })}\n`);
    const created = new Date(Date.now() - 86_400_000).toISOString();
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: AUX }, accounts: [
        { id: MAIN, provider: 'claude', legacy: true, label: 'Main', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'main@example.invalid', plan: 'max' }, createdAt: created },
        { id: 'account_legacy_codex', provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(root, '.codex'), identity: { name: null, email: null, plan: null }, createdAt: created },
        { id: AUX, provider: 'claude', legacy: false, label: 'Aux', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'aux@example.invalid', plan: 'max' }, createdAt: created, configDir: auxDir, method: 'subscription' },
    ] }, null, 2));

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
    const text = (selector) => page.evaluate((sel) => document.querySelector(sel)?.textContent?.trim() ?? null, selector);
    await closeWhatsNew((expression) => page.evaluate(expression));

    const CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = '[data-account-popover="claude"]', STILL = `${POP} [data-accounts-still-on]`;
    const chatOf = (a) => `[data-chat="pinned"][data-chat-subject="${a.id}"]`, boxOf = (a) => `${chatOf(a)} [data-chat-composer] [data-react-fancy-prompt-input]`;
    const fieldOf = (a) => `${boxOf(a)} textarea, ${boxOf(a)} [contenteditable="true"]`;
    const openPopover = async () => { if (!(await there(POP))) await press(CHIP); await until('the popover', () => there(POP), 10_000); await sleep(400); };
    const closePopover = async () => { if (await there(POP)) await press(CHIP); await sleep(300); };
    const open = async (a) => {
        await page.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; }, a.id);
        await until(`${a.name} with its composer`, () => there(fieldOf(a)), 60_000);
    };
    /** Whether its chat shows a turn. Its answer there is what was streamed ("working"), never the whole message at the end. */
    const busy = (a) => page.evaluate((sel) => document.querySelector(sel)?.getAttribute('data-chat-busy') ?? null, chatOf(a));
    const say = async (a, words) => {
        await open(a);
        await until('the composer takes focus', () => page.evaluate((sel) => { const f = document.querySelector(sel); f?.focus({ preventScroll: true }); return Boolean(f) && document.activeElement === f; }, fieldOf(a)), 10_000);
        await page.send('Input.insertText', { text: words });
        await until('Send', () => press(`${boxOf(a)} [data-react-fancy-prompt-input-send]`), 10_000);
    };
    const stillLines = () => page.evaluate((sel) => [...document.querySelectorAll(`${sel} p`)].map((p) => p.textContent.trim()), STILL);
    const settings = async () => { await page.evaluate(`window.location.hash = '#genie://settings/providers'; true`); await until('the accounts in Settings', () => there(ROW), 30_000); };
    const ROW = `[data-settings-account="${AUX}"]`;
    const toRow = async () => { await page.evaluate((sel) => document.querySelector(sel)?.scrollIntoView({ block: 'center' }), ROW); await sleep(300); };
    const remove = async () => {
        await press(`${ROW} [data-row-menu]`);
        await until('Sign out and remove', () => there('[data-row-item="sign-out"]'), 5_000);
        return press('[data-row-item="sign-out"]');
    };

    // All four are spoken to on Aux; atlas last, with a long piece of work once the others have been quiet for longer than 15 seconds.
    for (const a of [vega, lyra, rigel, atlas]) {
        await say(a, `I1480 good morning, ${a.name}`);
        if (!(await maybe(`${a.name} started`, async () => runsOf(a).length > 0, 30_000))) await press('[data-action="start-agent"]');
        await until(`${a.name} answered`, async () => saidTo(a).length === 1 && (await busy(a)) === 'false' && /working/.test((await text(chatOf(a))) ?? ''), 60_000);
    }
    demand(agents.every((a) => runsOf(a).length === 1 && runsOf(a)[0] === auxDir), `each has one run, in the folder of Aux: ${JSON.stringify(agents.map(runsOf))}`);
    await sleep(18_000);
    await say(atlas, 'I1480 a long piece of work');
    await until('atlas mid-turn', async () => saidTo(atlas).length === 2 && (await busy(atlas)) === 'true', 30_000);
    const sent = Object.fromEntries(agents.map((a) => [a.name, saidTo(a).length]));

    // I1: the switch.
    await openPopover();
    check('I1a', Boolean(await maybe('Switch on Main', () => press(`${POP} [data-account="${MAIN}"] [data-action="account-switch"]`), 30_000)), 'Switch on Main takes a click');
    const at = Date.now(), WAITING = '3 agents switch to Main with their next work';
    const both = await maybe('both lines', async () => { const l = await stillLines(); return l.length === 2 ? l : null; }, 15_000);
    check('I1b', JSON.stringify(both) === JSON.stringify(['1 agent switching to Main', WAITING]), 'the panel counts the one that works and the three that do nothing apart', both ?? await stillLines());
    await shot('01-counted-apart');
    await closePopover();

    // I2: one that does nothing says so itself.
    await open(vega);
    const header = await maybe('its header', async () => { const t = await text('[data-agent-runs-on]'); return /next work/.test(t ?? '') ? t : null; }, 10_000);
    check('I2a', header === 'Switching to Main with its next work', "vega's header: with its next work", header ?? await text('[data-agent-runs-on]'));
    check('I2b', (await text(`${chatOf(vega)} [data-chat-account]`)) === '· switching to Main with its next work', 'and its chat', await text(`${chatOf(vega)} [data-chat-account]`));
    // The line under the tab fades from one to the other: the picture is taken once it rests.
    await sleep(1_000);
    const underlined = await page.evaluate(() => [...document.querySelectorAll('[data-workspace-tab^="agent:"]')].filter((t) => !/^(rgba[(]0, 0, 0, 0[)]|transparent)$/.test(getComputedStyle(t).borderBottomColor)).map((t) => [t.getAttribute('data-workspace-tab'), t.getAttribute('aria-selected')]));
    check('I2c', JSON.stringify(underlined) === JSON.stringify([[`agent:${vega.id}`, 'true']]), "only vega's tab has the line under it", underlined);
    await shot('02-header-and-chat');

    // I3: the old account is not removed under the one that works, and nobody is moved for the asking.
    await settings();
    check('I3a', await remove(), 'Sign out and remove takes a click');
    const inUse = await maybe('the refusal', () => text(`${ROW} [data-account-refused]`), 15_000);
    check('I3b', /1 agent is still using this account; it can be removed when it finishes its turn\./.test(inUse ?? ''), 'refused: one works there', inUse);
    check('I3c', [vega, lyra, rigel].every((a) => runsOf(a).length === 1), 'and none of the others was moved for it', agents.map(runsOf));
    await toRow(); await shot('03-one-works-there');
    console.log(`  ${Date.now() - at} ms after the switch`);
    await press(`${ROW} [data-account-refused] [data-action="account-dismiss"]`);

    // I4: atlas moves within moments of its bound; the others stay as they are.
    check('I4a', Boolean(await maybe('atlas on Main', async () => runsOf(atlas).length === 2 && runsOf(atlas)[1] === null, 60_000)), 'atlas moved to Main, on its conversation', runsOf(atlas));
    check('I4b', Boolean(await maybe('atlas told', async () => saidTo(atlas).some((s) => s.dir === null && /carry on from where you left off/.test(s.text)), 30_000)), 'and carries on by itself', saidTo(atlas).map((s) => s.text.slice(0, 200)));
    await sleep(20_000);
    check('I4c', [vega, lyra, rigel].every((a) => runsOf(a).length === 1 && saidTo(a).length === sent[a.name]), 'the other three: no new process, and nothing was sent to them', { runs: agents.map(runsOf), said: agents.map((a) => saidTo(a).length) });
    await open(vega);
    await openPopover();
    const only = await maybe('only those', async () => { const l = await stillLines(); return l.length === 1 ? l : null; }, 15_000);
    check('I4d', JSON.stringify(only) === JSON.stringify([WAITING]), 'the panel has only them', only ?? await stillLines());
    await shot('04-only-those-that-wait');
    await closePopover();

    // I5: work moves one.
    await say(vega, 'I1480 the next thing');
    check('I5a', Boolean(await maybe('vega on Main', async () => (await text(`[data-agent-runs-on="${MAIN}"]`)) === 'On Main', 60_000)), "vega's header: On Main", await text('[data-agent-runs-on]'));
    const got = await maybe('its message', async () => { const s = saidTo(vega).filter((x) => x.text.includes('I1480 the next thing')); return s.length > 0 ? s : null; }, 30_000);
    await sleep(3_000);
    check('I5b', got?.length === 1 && got[0].dir === null && saidTo(vega).length === sent.vega + 1 && JSON.stringify(runsOf(vega)) === JSON.stringify([auxDir, null]), 'its message went to Main once, in its own conversation, and nothing else did', { runs: runsOf(vega), said: saidTo(vega) });
    await shot('05-moved-with-its-message');

    // I6: Claude Code does not start on Main for the two that are left.
    const change = (entry) => { const s = json(statusFile); s[''] = { ...s[''], ...entry }; writeFileSync(statusFile, JSON.stringify(s)); };
    change({ noStart: true });
    await settings();
    check('I6a', await remove(), 'Sign out and remove takes a click');
    const stuck = await maybe('the refusal', () => text(`${ROW} [data-account-refused]`), 120_000);
    check('I6b', /Aux was not removed: (lyra|rigel) could not move off it, because it could not start on Main: [^;]+; (lyra|rigel) could not move off it, because it could not start on Main: [^;]+[.][ ]*Retry[ ]*Dismiss$/.test(stuck ?? ''), 'Aux is kept, and both are named with why', stuck);
    check('I6c', existsSync(auxDir) && Boolean(json(statusFile)[auxDir]) && json(join(runtime, 'accounts.json')).accounts.some((a) => a.id === AUX), 'nobody was signed out, its folder and its account are there');
    await toRow(); await shot('06-who-could-not-leave');

    // I7: and once it does.
    change({ noStart: false });
    await sleep(1_000);
    check('I7a', await remove(), 'Sign out and remove again takes a click');
    const leaving = await maybe('the row says so', () => there(`${ROW} [data-account-leaving]`), 5_000);
    check('I7b', Boolean(leaving), 'the row shows that it works');
    if (leaving) { await toRow(); await shot('07-it-works'); }
    check('I7c', Boolean(await maybe('Aux gone', async () => !(await there(ROW)), 120_000)) && !existsSync(auxDir) && !json(join(runtime, 'accounts.json')).accounts.some((a) => a.id === AUX), 'Aux is signed out and removed', await text(ROW));
    check('I7d', [lyra, rigel].every((a) => runsOf(a).at(-1) === null && saidTo(a).length === sent[a.name]), 'lyra and rigel are on Main, in their conversations, and were sent nothing', { runs: [lyra, rigel].map(runsOf), said: [lyra, rigel].map((a) => saidTo(a).length) });
    await shot('08-removed');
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
console.log(code === 0 ? '\nIDLE WAITS OK' : `\nIDLE WAITS FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
