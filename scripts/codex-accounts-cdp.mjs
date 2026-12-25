#!/usr/bin/env node
/**
 * MORE THAN ONE CODEX ACCOUNT, AS A PERSON SEES AND USES THEM, in the real app (Tynn #1190), with a stand-in Codex
 * (scripts/codex-accounts-stub.mjs). CI and test VMs only, never a desktop. No real account, key or token exists here.
 *
 *   node scripts/codex-accounts-cdp.mjs            (Linux: under xvfb-run when there is no display)
 *
 * Seeded: Main (the main Codex home, signed in) and Earlier, an account an older Genie listed by signing in over Main in the same home;
 * and the agent wren, on Codex. One state per picture:
 *   C1 Main is active and signed in; Earlier says it is signed out, with Sign in (01)
 *   C2 Add account asks a name and nothing of who pays (02); the sign-in runs in the browser (03); Main stays signed in
 *   C3 signed in, Studio is the active account, with its own usage (04)
 *   C4 wren goes on in Studio's folder with the same conversation (05)
 *   C5 Switch back to Main is one click, with no sign-in (06), and wren goes on there with the same conversation (07)
 *   C6 near Main's limit the offer names Studio, signed in, and never Earlier (08, issue #860); its Switch makes Studio active
 *   C7 Take Over opens Codex in Studio's folder (09)
 *   C8 Settings lists all three, Earlier signed out with Sign in (10); Studio's menu (11); Sign out and remove takes Studio away: the
 *      links first, so every conversation is still in the main home (12). Codex was never asked to sign Main out, and nothing else in
 *      its home changed.
 *   C9 the settings that follow (Tynn #1187): the notice after the switch says only which stop is missing (04a); Studio's folder has the
 *      instructions, skill, rules, plugin and model of Main's and no key, hook, notify command or MCP server of it; Settings names the
 *      plugin's MCP server, off (13), works from the press until the host has it (13a, on Linux), and turns it on (14); Choose (15); Separate takes everything away again (16)
 */
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { callFunction } from './cdp-call.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const WIN = process.platform === 'win32', OUT = resolve('ci-out/codex-accounts-1190'), PORT = 9511, INSPECT = 9512, sessions = [], checks = [];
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

/** On Windows the stand-in is an .exe, as Codex is (Tynn #1165): built on the test VM from the stub the drain row uses. */
function standInExe(stubDir) {
    writeFileSync(join(stubDir, 'node-path.txt'), process.execPath);
    writeFileSync(join(stubDir, 'stub-claude-cli-1067.mjs'), "import './codex-accounts-stub.mjs';\n");
    const out = join(stubDir, 'codex.exe'), csc = join(process.env.SystemRoot ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
    const built = spawnSync(csc, ['/nologo', '/target:exe', '/platform:x64', `/out:${out}`, resolve('scripts', 'stub-cli-exe-1067.cs')], { encoding: 'utf8', timeout: 120_000, windowsHide: true });
    demand(built.status === 0, `csc could not build the stand-in .exe: ${((built.stdout ?? '') + (built.stderr ?? '')).slice(-400)}`);
    return out;
}

// THE ACCOUNTS. Names are fixtures (no person).
const MAIN = 'account_legacy_codex', EARLIER = `account_${'e'.repeat(32)}`;
const inDays = (days) => Math.floor(Date.now() / 1000) + days * 86_400;
const limits = (fiveHour, week) => ({ primary: { usedPercent: fiveHour, windowDurationMins: 300, resetsAt: Math.floor(Date.now() / 1000) + 9_000 }, secondary: { usedPercent: week, windowDurationMins: 10_080, resetsAt: inDays(4) }, planType: 'plus' });

let app, page, root, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-codex-1190-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime'), mainHome = join(root, '.codex');
    for (const dir of [workspace, OUT, mainHome, join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
    // Main's settings (Tynn #1187), with a planted key wherever Codex takes one.
    const PLANTED = 'fixtureplanted1187', NOTES = join('plugins', 'cache', 'fixture', 'notes', '1.0.0');
    const seed = (name, text) => { mkdirSync(dirname(join(mainHome, name)), { recursive: true }); writeFileSync(join(mainHome, name), text); };
    seed('config.toml', `model = "gpt-6.1-sol"\napproval_policy = "never"\nnotify = ["say", "${PLANTED}"]\n\n[mcp_servers.tickets]\ncommand = "node"\nenv = { TICKETS_TOKEN = "${PLANTED}" }\n\n[plugins."notes@fixture"]\nenabled = true\n`);
    seed('AGENTS.md', 'Fixture instructions.\n');
    seed('hooks.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: `echo ${PLANTED}` }] }] } }));
    seed(join('skills', 'review', 'SKILL.md'), '---\nname: review\ndescription: Fixture.\n---\nFixture.\n');
    seed(join('rules', 'default.rules'), `prefix_rule(pattern=["npm", "test"], decision="allow")\nprefix_rule(pattern=["deploy", "--token=${PLANTED}"], decision="forbidden")\n`);
    seed(join(NOTES, '.codex-plugin', 'plugin.json'), JSON.stringify({ name: 'notes', version: '1.0.0', description: 'Fixture.' }));
    seed(join(NOTES, '.mcp.json'), JSON.stringify({ mcpServers: { notebook: { command: 'node', args: ['--version'] } } }));
    /** Every file of the main home and what is in it, but for the conversations. */
    const mainNow = () => { const seen = []; const walk = (dir, at) => { for (const e of readdirSync(dir, { withFileTypes: true })) { const path = join(dir, e.name), name = `${at}${e.name}`; if (['sessions', 'archived_sessions'].includes(name)) continue; if (e.isDirectory()) walk(path, `${name}/`); else seen.push(`${name} ${createHash('sha256').update(readFileSync(path)).digest('hex')}`); } }; walk(mainHome, ''); return JSON.stringify(seen.sort()); };
    const mainBefore = mainNow();

    const stubDir = join(root, 'stub'); mkdirSync(join(stubDir, 'homes'), { recursive: true });
    const script = join(stubDir, 'codex-accounts-stub.mjs');
    copyFileSync(resolve('scripts/codex-accounts-stub.mjs'), script); chmodSync(script, 0o755);
    const stub = WIN ? standInExe(stubDir) : script;
    const homeFile = (home) => join(stubDir, 'homes', `${createHash('sha256').update(home).digest('hex').slice(0, 16)}.json`);
    const holds = (home, account, limit) => writeFileSync(homeFile(home), JSON.stringify({ home, account, limits: limit }));
    const mainAccount = { type: 'chatgpt', email: 'main@example.invalid', planType: 'plus' };
    holds(mainHome, mainAccount, limits(22, 12));
    const calls = () => { try { return readFileSync(join(stubDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

    const browser = join(root, 'browser-recorder.sh');
    writeFileSync(browser, `#!/bin/sh\nprintf '%s\\n' "$1" >> "${join(root, 'browser-opened.log')}"\n`); chmodSync(browser, 0o755);
    const env = { ...process.env, HOME: root, USERPROFILE: root, APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', GENIE2_CODEX_BINARY: stub, BROWSER: browser };
    for (const key of Object.keys(env)) if (['CODEX_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY'].includes(key.toUpperCase())) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const wren = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'wren' && a.provider === 'codex');
    demand(wren, 'the seeded codex agent');
    const created = new Date(Date.now() - 86_400_000).toISOString();
    const account = (id, provider, legacy, label, email) => ({ id, provider, legacy, label, labelEdited: email !== null, home: join(root, `.${provider}`), identity: { name: null, email, plan: email === null ? null : 'plus' }, createdAt: created });
    const bookFile = join(runtime, 'accounts.json');
    writeFileSync(bookFile, JSON.stringify({ version: 1, active: { codex: MAIN }, accounts: [
        account('account_legacy_claude', 'claude', true, 'Account 1', null),
        account(MAIN, 'codex', true, 'Main', 'main@example.invalid'),
        account(EARLIER, 'codex', false, 'Earlier', 'earlier@example.invalid'),
    ] }, null, 2));
    const activeNow = () => json(bookFile)?.active?.codex;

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

    const CHIP = '[data-title-bar] [data-account-chip="codex"]', POP = '[data-account-popover="codex"]';
    const has = (sel) => page.call((s) => Boolean(document.querySelector(s)), sel);
    const text = (sel) => page.call((s) => document.querySelector(s)?.textContent ?? null, sel);
    // The element itself is what is pressed: the popover reflows as readings arrive.
    const press = (sel) => page.call((s) => { const el = document.querySelector(s); if (!el || el.disabled) return false; el.scrollIntoView({ block: 'nearest' }); el.click(); return true; }, sel);
    const openPopover = async () => { if (!(await has(POP))) await press(CHIP); await until('the popover', () => has(POP), 15_000); await sleep(400); };
    const closePopover = async () => { if (await has(POP)) await press(CHIP); await until('the popover away', async () => !(await has(POP)), 15_000); };
    const row = (id) => `${POP} [data-account="${id}"]`;
    const inPane = (pane, id) => has(`${POP} [data-accounts-pane="${pane}"] [data-account="${id}"]`);
    /** What one account's card shows: its state, its windows and what can be pressed. */
    const card = (id) => page.call((s) => { const el = document.querySelector(s); return el === null ? null : { pane: el.closest('[data-accounts-pane]')?.getAttribute('data-accounts-pane') ?? null, live: el.querySelector('[data-account-live]')?.getAttribute('data-account-live') ?? null,
        windows: [...el.querySelectorAll('[data-account-window]')].map((w) => w.getAttribute('data-account-window')), can: [...el.querySelectorAll('[data-action]')].map((b) => b.getAttribute('data-action')), text: el.textContent }; }, row(id));
    const cardWhen = (label, id, ok, ms = 60_000) => maybe(label, async () => { const c = await card(id); return c && ok(c) ? c : null; }, ms);

    const CHAT = `[data-chat="pinned"][data-chat-subject="${wren.id}"]`, BOX = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input]`;
    const FIELD = `${BOX} textarea, ${BOX} [contenteditable="true"]`, SEND = `${BOX} [data-react-fancy-prompt-input-send]`;
    /** Say something to wren, as a person does, and wait for the turn that answers it. */
    const say = async (words) => {
        const before = calls().filter((c) => c.method === 'turn/start').length;
        await page.call((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, wren.id);
        await until('wren with its composer', () => has(FIELD), 60_000);
        await until('the composer takes focus', () => page.call((s) => { const f = document.querySelector(s); f?.focus(); return Boolean(f) && document.activeElement === f; }, FIELD), 15_000);
        await page.send('Input.insertText', { text: words });
        await until('the send button', () => press(SEND), 15_000);
        await sleep(3_000);
        if (calls().filter((c) => c.method === 'turn/start').length === before && await has('[data-action="start-agent"]')) await press('[data-action="start-agent"]');
        const turn = await maybe('its turn', async () => calls().filter((c) => c.method === 'turn/start')[before] ?? null, 90_000);
        const answer = turn === null ? null : await maybe('its answer', async () => { const t = await text(CHAT); return t?.includes(`Message ${turn.said} of this conversation.`) ? t : null; }, 30_000);
        await sleep(800);
        return { turn, answered: answer !== null };
    };
    const runsOn = async (id, label) => maybe(`wren on ${label}`, async () => { const t = await text(`[data-agent-runs-on="${id}"]`); return t?.trim() === `On ${label}` ? t : null; }, 60_000);

    // C1: Main is active; Earlier, whose sign-in Main's took the place of, is signed out.
    await openPopover();
    const main1 = await cardWhen('Main read', MAIN, (c) => c.live === 'ready' && c.windows.length > 0);
    check('C1a', main1?.pane === 'active' && main1.text.includes('Main') && /22% used/.test(main1.text), 'Main is the active account, signed in, with its own usage', main1 ?? await card(MAIN));
    const earlier1 = await cardWhen('Earlier read', EARLIER, (c) => c.can.includes('account-sign-in'));
    check('C1b', earlier1 !== null && !earlier1.can.includes('account-switch') && earlier1.text.includes('Earlier'), 'Earlier kept its name and is signed out: Sign in, no Switch', earlier1 ?? await card(EARLIER));
    await page.shot('01-main-active-earlier-signed-out');
    await closePopover();
    const first = await say('Start with the migration brief.');
    check('C1c', first.turn?.main === true && first.answered, 'wren is spoken to on Main, in the main home', first);
    const thread = first.turn?.threadId;

    // C2: Add account.
    await openPopover();
    const FORM = `${POP} [data-add-account]`;
    check('C2a', await press(`${POP} [data-action="account-add"]`) && await maybe('the form', () => has(FORM), 5_000) && !(await has(`${POP} [data-action="account-use-another"]`)), 'one Add account button opens the form');
    check('C2b', !(await has(`${FORM} [data-add-account-method]`)), 'it does not ask who pays: that is Claude\'s question');
    await page.call((s) => { document.querySelector(s)?.focus(); return true; }, `${FORM} input[data-add-account-name], ${FORM} [data-add-account-name] input`);
    await page.send('Input.insertText', { text: 'Studio' });
    await sleep(300);
    await page.shot('02-add-account-form');
    check('C2c', await press(`${FORM} [data-action="account-add-sign-in"]`), 'Sign in in browser takes a click');
    const pending = await maybe('the sign-in under way', () => text(`${POP} [data-sign-in-pending]`), 30_000);
    const login = await maybe('Codex\'s own sign-in', async () => calls().find((c) => c.method === 'account/login/start') ?? null, 30_000);
    const studio = json(bookFile).accounts.find((a) => a.label === 'Studio');
    demand(studio?.configDir, 'the book has no Studio with a folder of its own');
    check('C2d', /Studio/.test(pending ?? '') && login?.home === studio.configDir, 'it says Studio is being signed in; Codex\'s own sign-in runs in Studio\'s folder', { pending, login });
    check('C2e', activeNow() === MAIN && (await card(MAIN))?.live === 'ready', 'meanwhile Main is still active and signed in');
    await page.shot('03-signing-in-studio');

    // C3: finished in the browser.
    writeFileSync(join(stubDir, 'finish-login.json'), JSON.stringify({ email: 'studio@example.invalid', plan: 'pro', limits: limits(4, 31) }));
    const studioCard = await cardWhen('Studio active', studio.id, (c) => c.pane === 'active' && c.live === 'ready' && /31% used/.test(c.text));
    check('C3a', studioCard !== null && activeNow() === studio.id, 'Studio is the active account, signed in, with its own usage', studioCard ?? await card(studio.id));
    const mainOther = await cardWhen('Main beside it', MAIN, (c) => c.pane === 'others' && c.can.includes('account-switch'));
    check('C3b', mainOther !== null, 'Main is still signed in: it has Switch', mainOther ?? await card(MAIN));
    // C9: what stayed with Main, said once, and what is in Studio's folder.
    const inStudio = (name) => { try { return readFileSync(join(studio.configDir, name), 'utf8'); } catch { return null; } };
    const holdsPlanted = (dir) => readdirSync(dir, { withFileTypes: true }).some((e) => (e.isDirectory() ? holdsPlanted(join(dir, e.name)) : e.isFile() && readFileSync(join(dir, e.name)).includes(PLANTED)));
    const notice = await maybe('the notice', () => text(`${POP} [data-settings-left="codex"]`), 15_000);
    check('C9a', /^1 deny rule that may hold a key stayed with Main: nothing on Studio stops what it denies\. The approval setting/.test(notice ?? '') && !/hook|notify|MCP server/.test(notice ?? ''), 'after the switch: that a rule which stops something is not there, and nothing else (Tynn #1243)', notice);
    await page.shot('04a-notice-after-switch');
    check('C9b', await press(`${POP} [data-action="settings-left-dismiss"]`) && await maybe('the notice away', async () => !(await has(`${POP} [data-settings-left]`)), 15_000), 'Dismiss puts it away');
    const settled = inStudio('config.toml') ?? '';
    check('C9c', inStudio('AGENTS.md') === 'Fixture instructions.\n' && lstatSync(join(studio.configDir, 'skills', 'review')).isSymbolicLink() && inStudio(join('rules', 'genie.rules')) === 'prefix_rule(pattern=["npm","test"], decision="allow")\n' && inStudio(join(NOTES, '.mcp.json')) !== null
        && settled.includes('model = "gpt-6.1-sol"') && /\[features\]\nhooks = false/.test(settled) && /mcp_servers\.notebook\]\nenabled = false/.test(settled) && !/tickets|notify|approval_policy/.test(settled), 'Studio\'s folder has Main\'s instructions, skill, rule, plugin and model; hooks off, the plugin\'s MCP server off', settled);
    check('C9d', !holdsPlanted(studio.configDir) && holdsPlanted(mainHome), 'the key planted in Main\'s settings is in no file of Studio\'s (and is in Main\'s)');
    await page.shot('04-studio-active');
    await closePopover();

    // C4: wren, in Studio's folder.
    const second = await say('Carry on where you were.');
    check('C4a', second.turn?.home === studio.configDir && second.turn.threadId === thread && second.turn.said > (first.turn?.said ?? 0) && second.answered, 'wren answers in Studio\'s folder, in the same conversation', { first: first.turn, second });
    check('C4b', await runsOn(studio.id, 'Studio'), 'its header says On Studio', await text('[data-agent-runs-on]'));
    await page.shot('05-agent-on-studio');

    // C5: and back.
    const loginsBefore = calls().filter((c) => c.method === 'account/login/start').length;
    await openPopover();
    check('C5a', await press(`${row(MAIN)} [data-action="account-switch"]`) && await maybe('Main active', () => inPane('active', MAIN), 20_000) && activeNow() === MAIN, 'Switch on Main is one click');
    await cardWhen('Studio beside it', studio.id, (c) => c.pane === 'others' && c.can.includes('account-switch'), 30_000);
    await page.shot('06-back-on-main');
    await closePopover();
    const third = await say('And once more.');
    check('C5b', third.turn?.main === true && third.turn.threadId === thread && third.turn.said > (second.turn?.said ?? 0) && third.answered, 'wren answers in the main home, still in the same conversation', { third });
    check('C5c', await runsOn(MAIN, 'Main'), 'its header says On Main', await text('[data-agent-runs-on]'));
    check('C5d', calls().filter((c) => c.method === 'account/login/start').length === loginsBefore, 'nobody had to sign in again');
    check('C5e', calls().filter((c) => c.method === 'thread/resume').every((c) => c.found) && calls().filter((c) => c.method === 'thread/resume').length >= 2, 'each move resumed a conversation that was there', calls().filter((c) => c.method === 'thread/resume'));
    await page.shot('07-agent-back-on-main');

    // C6: near Main's limit (issue #860).
    holds(mainHome, mainAccount, limits(96, 12));
    await openPopover();
    await until('Check usage now', () => press(`${row(MAIN)} [data-action="check-usage"]`), 15_000);
    const offer = await maybe('the offer', () => text(`${POP} [data-switch-offer]`), 60_000);
    check('C6a', /Room: Studio \(/.test(offer ?? '') && !/Earlier/.test(offer ?? 'Earlier'), 'the offer names Studio, which is signed in, and never Earlier, which is not', offer);
    await page.shot('08-offer-names-studio');
    check('C6b', await press(`${POP} [data-action="switch-offer-switch"]`) && await maybe('Studio active', () => inPane('active', studio.id), 20_000) && activeNow() === studio.id, 'its Switch makes Studio the active account');
    await closePopover();

    // C7: Take Over.
    await page.call((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, wren.id);
    check('C7a', Boolean(await maybe('Take over', () => press('[data-surface="agent"] [data-action="take-over"]'), 30_000)), 'Take over takes a click');
    // Codex itself, with nothing beside what a Take Over gives it (Tynn #1230): Genie's tools for this session, and no way for its key to reach a command.
    const ran = await maybe('Codex in a terminal', async () => calls().find((c) => Array.isArray(c.args) && (c.args.length === 0 || c.args[0] === '-c')) ?? null, 60_000);
    const given = (ran?.args ?? []).map((a) => a.replace(/(127[.]0[.]0[.]1:)[0-9]+/, '$1PORT').replace(/takeover_[0-9a-f-]{36}$/, 'takeover_ID'));
    const wanted = ['mcp_servers.genie.url=http://127.0.0.1:PORT/mcp', 'mcp_servers.genie.bearer_token_env_var=GENIE_MCP_TOKEN', 'mcp_servers.genie.http_headers.Mcp-Param-Genie-Session=takeover_ID',
        'features.shell_snapshot=false', 'shell_environment_policy.set.GENIE_MCP_TOKEN='].flatMap((set) => ['-c', set]);
    check('C7b', ran?.home === studio.configDir && JSON.stringify(given) === JSON.stringify(wanted), 'Codex runs in Studio\'s own folder, with exactly the settings of a Take Over', { home: ran?.home, args: given });
    const takeOverWindow = await maybe('its window', async () => (await targets(PORT)).find((t) => t.type === 'page' && t.webSocketDebuggerUrl && /#genie:\/\/(?:[^/?#]+\/)?takeover\//.test(String(t.url))) ?? null, 30_000);
    demand(takeOverWindow, 'no Take Over window');
    const tui = await Cdp.connect(takeOverWindow.webSocketDebuggerUrl);
    const shown = await maybe('its words', () => tui.evaluate(`/Signed in as studio@example\\.invalid/.test((document.querySelector('.xterm-rows')?.textContent ?? '').replace(/\\u00a0/g, ' '))`), 30_000);
    check('C7c', shown === true, 'and says it is signed in as Studio', shown === true ? undefined : await tui.evaluate(`document.body.innerText.slice(0, 300)`).catch((e) => e.message));
    await tui.shot('09-take-over-on-studio');
    await tui.evaluate('window.close()').catch(() => undefined);
    await maybe('its window closed', async () => !(await targets(PORT)).some((t) => /takeover\//.test(String(t.url))), 20_000);

    // C8: Settings. Studio is not the active account any more, and wren is off it.
    await openPopover();
    check('C8a', await press(`${row(MAIN)} [data-action="account-switch"]`) && await maybe('Main active', () => inPane('active', MAIN), 20_000), 'back to Main');
    await closePopover();
    const fourth = await say('Last one.');
    check('C8b', fourth.turn?.main === true && fourth.turn.threadId === thread, 'wren is back on Main, in the same conversation', fourth);
    await page.evaluate(`window.location.hash = '#genie://settings/providers'; true`);
    const setting = (id) => `[data-settings-account="${id}"]`;
    await until('Settings lists the accounts', () => has(setting(studio.id)), 30_000);
    const out = await maybe('Earlier signed out', () => text(`${setting(EARLIER)} [data-account-signed-out]`), 60_000);
    check('C8c', /Sign in/.test(out ?? '') && await has(`${setting(EARLIER)} [data-action="account-sign-in"]`) && !(await has(`${setting(MAIN)} [data-account-signed-out]`)), 'Earlier says it is signed out, with Sign in; Main does not', out);
    const middle = () => page.call((s) => { document.querySelector(s)?.scrollIntoView({ block: 'center' }); return true; }, setting(EARLIER));
    await middle(); await sleep(400);
    await page.shot('10-settings');
    // C9 in Settings, one state at a time.
    const FOLLOW = '[data-account-settings-follow="codex"]', SERVER = `${FOLLOW} [data-follow-server="notes@fixture/notebook"]`;
    const toFollow = async () => { await page.call((s) => { document.querySelector(s)?.scrollIntoView({ block: 'center' }); return true; }, FOLLOW); await sleep(500); };
    const mode = async (label, value) => await page.call((s, l) => { const b = [...document.querySelectorAll(`${s} button, ${s} [role="radio"]`)].find((e) => e.textContent.trim() === l); b?.click(); return Boolean(b); }, FOLLOW, label) && Boolean(await maybe(label, () => has(`${FOLLOW}[data-mode="${value}"]`), 15_000));
    await toFollow();
    const same = await text(FOLLOW);
    check('C9e', await has(`${FOLLOW}[data-mode="same"]`) && /Your hooks, the notify command, environment variables and your own MCP servers stay with Main\./.test(same ?? '') && await has(`${FOLLOW} [data-follow-missing]`) && await has(`${SERVER}[data-on="false"]`), 'Settings: Same on every account; what stays with Main; the plugin\'s MCP server by name, off', same);
    await page.shot('13-settings-same');
    // The host held still for a moment, so that its answer has not come yet (Linux: Windows has no such signal).
    const SWITCH = `${SERVER} button, ${SERVER} [role="switch"], ${SERVER} input`, hostNow = json(join(root, '.genie', 'runtime', 'host.json'))?.pid;
    demand(WIN || hostNow, 'no host to hold still');
    if (!WIN) process.kill(hostNow, 'SIGSTOP');
    let pressed;
    try {
        pressed = await press(SWITCH);
        if (!WIN) {
            const saving = await maybe('Saving', () => text(`${SERVER} [data-follow-server-saving]`), 5_000);
            check('C9k', /Saving/.test(saving ?? '') && await page.call((s) => document.querySelector(s)?.disabled === true, SWITCH) && await has(`${SERVER}[data-on="false"]`), 'pressed, with no answer yet: it says Saving, takes no second press, and still shows what the host has', saving);
            await toFollow(); await page.shot('13a-plugin-server-saving');
        }
    } finally { if (!WIN) process.kill(hostNow, 'SIGCONT'); }
    check('C9f', pressed && await maybe('it is on', () => has(`${SERVER}[data-on="true"]`), 15_000) && /mcp_servers\.notebook\]\nenabled = true/.test(inStudio('config.toml') ?? ''), 'its switch turns it on in Studio\'s folder', inStudio('config.toml'));
    await toFollow(); await page.shot('14-plugin-server-on');
    check('C9g', await mode('Choose', 'choose') && (await page.call((s) => document.querySelectorAll(s).length, `${FOLLOW} [data-follow-part]`)) === 5, 'Choose lists the five parts');
    await toFollow(); await page.shot('15-settings-choose');
    check('C9h', await mode('Separate', 'separate') && inStudio('AGENTS.md') === null && inStudio(join('rules', 'genie.rules')) === null && !existsSync(join(studio.configDir, NOTES)) && !/hooks|plugins|gpt-6/.test(inStudio('config.toml') ?? 'hooks'), 'Separate takes away what Genie put there', inStudio('config.toml'));
    await toFollow(); await page.shot('16-settings-separate');
    await middle();
    const items = async (id) => { await press(`${setting(id)} [data-row-menu]`); await maybe('the menu', () => has('[data-row-item]'), 5_000); return page.call(() => [...document.querySelectorAll('[data-row-item]')].map((e) => e.textContent.trim())); };
    const mainItems = await items(MAIN);
    check('C8d', !mainItems.includes('Sign out and remove') && !mainItems.some((i) => /Sign in/.test(i)), 'Main\'s menu cannot sign it out or in: that stays Codex\'s own', mainItems);
    await press(`${setting(MAIN)} [data-row-menu]`); await sleep(300);
    const studioItems = await items(studio.id);
    check('C8e', studioItems.includes('Sign out and remove'), 'Studio\'s menu has Sign out and remove', studioItems);
    await page.shot('11-studio-menu');
    const conversations = () => { const found = []; const walk = (dir) => { for (const e of readdirSync(dir, { withFileTypes: true })) { if (e.isDirectory()) walk(join(dir, e.name)); else found.push(e.name); } }; walk(join(mainHome, 'sessions')); return found.sort(); };
    const before = conversations();
    check('C8f', lstatSync(join(studio.configDir, 'sessions')).isSymbolicLink() && before.some((n) => n.includes(String(thread))), 'CONTROL: Studio\'s sessions is a link, and wren\'s conversation is in the main home', before);
    check('C8g', await page.call(() => { const el = [...document.querySelectorAll('[data-row-item]')].find((e) => e.textContent.trim() === 'Sign out and remove'); el?.click(); return Boolean(el); }), 'Sign out and remove takes a click');
    const gone = await maybe('Studio gone', async () => !(await has(setting(studio.id))) && !existsSync(studio.configDir), 30_000);
    check('C8h', gone && json(bookFile).accounts.every((a) => a.id !== studio.id), 'Studio is gone from the page, the book and the disk', gone ? undefined : await text(setting(studio.id)));
    check('C8i', JSON.stringify(conversations()) === JSON.stringify(before), 'every conversation is still in the main home', conversations());
    const logouts = calls().filter((c) => Array.isArray(c.args) && c.args[0] === 'logout');
    check('C8j', logouts.length === 1 && logouts[0].home === studio.configDir, 'Codex was asked to sign out once, in Studio\'s folder, never in the main home', logouts);
    check('C8k', mainNow() === mainBefore, 'nothing else in the main home changed', mainNow());
    await middle(); await sleep(400);
    await page.shot('12-after-removal');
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
    try { if (code !== 0 && root) { copyFileSync(join(root, '.genie', 'logs', 'genie-host.log'), join(OUT, 'genie-host.log')); copyFileSync(join(root, 'stub', 'calls.jsonl'), join(OUT, 'calls.jsonl')); } } catch { /* none */ }
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, failure, checks }, null, 2));
}
console.log(code === 0 ? '\nCODEX ACCOUNTS OK' : `\nCODEX ACCOUNTS FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
