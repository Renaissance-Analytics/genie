#!/usr/bin/env node
/**
 * AFTER A SWITCH, THE NEW ACCOUNT'S USAGE IS READ AT ONCE, AND EVERY AGENT SAYS WHICH ACCOUNT IT IS REALLY ON (Tynn #1084), in
 * the real app, with a stand-in Claude Code (scripts/usage-on-switch-stub-claude.mjs). CI and test VMs only, never a desktop.
 *
 *   node scripts/usage-on-switch-cdp.mjs            (Linux: under xvfb-run when there is no display)
 *
 * The owner on beta.66.1: he switched to his machine-default Claude login and the panel said "Usage unknown: not read yet"
 * for good, while his (busy) agent was still on the other account and its stream showed that account's 7d figure. Seeded:
 * two Claude accounts, Main (the default home, as his is) and Aux (a folder of its own, active), and the agent atlas. Then:
 *   U1 atlas, busy on Aux, its stream's limit line names Aux
 *   U2 Switch to Main in the popover → at once Main says "Reading usage…" (shot 01), and the panel says 1 agent switching to Main
 *   U4 at once atlas's header and chat say "Switching to Main", with nothing to press (shot 03)
 *   U3 a few seconds later Main shows ITS OWN 7d window (shot 02); the probe ran in the default home, its own default model, no history
 *   U5 "Check usage now" on Aux reads Aux at once (shot 04)
 *   U6 (Tynn #1248) its call runs for longer than 30 seconds, so it is ended and atlas moves by itself, on its thread: the banner goes,
 *      the header says On Main, the chat says each step, and it carries on with no message from the person (shot 05). Nothing
 *      in the panel moves when the banner goes (Tynn #1591)
 *   U7 Switch back to Aux, whose folder cannot lead to the chats (a file is in the way): atlas does nothing, so it switches with its next
 *      message (Tynn #1480); given one, it STAYS on Main and says why, in its
 *      header, its chat line and the panel (shots 06, 07), never "switching"
 *   U9 (Tynn #1131) at 1000 and 760 px wide the header's account line and its buttons stay inside the page (shots 10)
 *   U8 Restart on Aux now asks first: a new chat (shot 08); Confirm starts atlas fresh on Aux, no --resume, with what Genie
 *      recorded of the earlier one (shot 09)
 *   U12 (Tynn #1404) before those two switches and after them: the Stream draws each row once, and follows its newest one
 *       (09-fresh-on-aux.png before, 11-own-chat-on-aux.png after);
 *   U10 (Tynn #1244) with the file gone, to Main and back to Aux: atlas goes on with its OWN chat on both, and Aux's folder leads
 *      to the machine's chats again (shot 11)
 *   U11 (Tynn #1381) a tool Claude refuses for want of the Claude Design login fails with Claude's own words; Genie adds none and
 *      offers nothing (shot 12)
 * Aux's folder starts with chats of its own (its CLI ran there while the link was missing): the host joins it to the machine's chats
 * as it starts, and sets those aside whole (U1c).
 */
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { callFunction } from './cdp-call.mjs';
import { stayed, stayFrom } from './account-cards-stay.mjs';
import { codeLiteral } from './code-literal.mjs';

const WIN = process.platform === 'win32', OUT = resolve('ci-out/usage-on-switch-1084'), PORT = 9391, INSPECT = 9392, sessions = [], checks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const q = codeLiteral;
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
    async evaluate(expression) {
        const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (r?.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'page exception');
        return r.result.value;
    }
}

// THE ACCOUNTS. Names are fixtures (no person). Main is the default home (no folder of its own), as the owner's is.
const MAIN = 'account_legacy_claude', AUX = `account_${'d'.repeat(32)}`;
const SESSION = '5b0c6a1e-84d2-4c3f-9e7a-1084aaaa0001';

let app, page, root, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-usage-1084-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime');
    mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stubDir = join(root, 'stub'); mkdirSync(stubDir);
    const stub = join(stubDir, 'claude.mjs');
    copyFileSync(resolve('scripts/usage-on-switch-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
    const auxDir = join(genie, 'accounts', 'claude', AUX);
    mkdirSync(auxDir, { recursive: true });
    // Aux's folder has chats of its own, not atlas's: they are set aside and the folder joined to the machine's chats (U1c).
    mkdirSync(join(auxDir, 'projects', '-elsewhere'), { recursive: true });
    writeFileSync(join(auxDir, 'projects', '-elsewhere', '0d1e2f30-4a5b-4c6d-8e7f-1084bbbb0002.jsonl'), '{}\n');
    // Who is signed in where, and each folder's limits (the share used), as the stand-in reports them.
    writeFileSync(join(stubDir, 'status.json'), JSON.stringify({
        '': { loggedIn: true, authMethod: 'claude.ai', email: 'main@example.invalid', subscriptionType: 'max', limit: { seven_day: 0.12 } },
        [auxDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'aux@example.invalid', subscriptionType: 'max', configDirectory: auxDir, limit: { seven_day: 0.33 } },
    }));
    const said = () => { try { return readFileSync(join(stubDir, 'said.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    const calls = () => { try { return readFileSync(join(stubDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub };
    for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const atlas = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'atlas' && a.provider === 'claude');
    demand(atlas, 'the seeded claude agent');
    // The book: Main (default home) and Aux (its own folder), Aux active. No reading of Main exists anywhere.
    const created = new Date(Date.now() - 86_400_000).toISOString();
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: AUX }, accounts: [
        { id: MAIN, provider: 'claude', legacy: true, label: 'Main', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'main@example.invalid', plan: 'max' }, createdAt: created },
        { id: 'account_legacy_codex', provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(root, '.codex'), identity: { name: null, email: null, plan: null }, createdAt: created },
        { id: AUX, provider: 'claude', legacy: false, label: 'Aux', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'aux@example.invalid', plan: 'max' }, createdAt: created, configDir: auxDir, method: 'subscription' },
    ] }, null, 2));
    // Its chat is among the machine's (the default home's, which an account's folder leads to), so it can move.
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
    // A button pressed as a person's click reaches it (React's onClick). The popover reflows as readings arrive, so a mouse
    // event at coordinates read a moment earlier can land on another row; the element itself is what is pressed.
    const press = (selector) => page.evaluate(`(() => { const el = document.querySelector(${q(selector)}); if (!el) return false; el.scrollIntoView({ block: 'nearest' }); el.click(); return true; })()`);
    const click = async (selector) => {
        const at = await page.evaluate(`(() => { const el = document.querySelector(${q(selector)}); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
        if (!at) return false;
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
        return true;
    };
    const text = (selector) => page.evaluate(`document.querySelector(${q(selector)})?.textContent ?? null`);
    await closeWhatsNew((expression) => page.evaluate(expression));

    // U1: atlas, busy on Aux.
    const CHAT = `[data-chat="pinned"][data-chat-subject="${atlas.id}"]`;
    const BOX = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input]`;
    const FIELD = `${BOX} textarea, ${BOX} [contenteditable="true"]`;
    await page.evaluate(`window.location.hash = '#genie://agent/${atlas.id}?tab=stream'; true`);
    await until('atlas with its composer', () => page.evaluate(`Boolean(document.querySelector(${q(FIELD)}))`), 60_000);
    demand(await page.evaluate(`(() => { const f = document.querySelector(${q(FIELD)}); f?.focus(); return document.activeElement === f; })()`), 'the composer takes focus');
    await page.send('Input.insertText', { text: 'U1084 a long piece of work' });
    demand(await page.evaluate(`(() => { const b = document.querySelector(${q(`${BOX} [data-react-fancy-prompt-input-send]`)}); if (!b || b.disabled) return false; b.click(); return true; })()`), 'the send button');
    if (!(await maybe('atlas started', async () => calls().some((c) => !c.probe && c.args.includes('--print')), 30_000)) && await page.evaluate(`Boolean(document.querySelector('[data-action="start-agent"]'))`)) {
        await page.evaluate(`document.querySelector('[data-action="start-agent"]').click(); true`);
    }
    await until('atlas mid-turn', () => page.evaluate(`document.querySelector(${q(CHAT)})?.getAttribute('data-chat-busy') === 'true'`), 90_000);
    const agentRun = calls().find((c) => !c.probe && c.args.includes('--print'));
    check('U1a', agentRun?.dir === auxDir, 'atlas runs in Aux\'s own folder', agentRun?.dir);
    const auxChats = join(auxDir, 'projects'), linked = () => lstatSync(auxChats, { throwIfNoEntry: false })?.isSymbolicLink() === true;
    check('U1c', linked() && existsSync(join(auxDir, 'projects-own', '-elsewhere', '0d1e2f30-4a5b-4c6d-8e7f-1084bbbb0002.jsonl')), 'Aux\'s folder leads to the machine\'s chats, and the ones it had are kept beside it', readdirSync(auxDir));
    const line = await maybe('the stream\'s limit line', async () => page.evaluate(`[...document.querySelectorAll('[data-surface="agent"] *')].map((e) => e.textContent).find((t) => /window left on Aux/.test(t ?? '') && t.length < 160) ?? null`), 30_000);
    check('U1b', Boolean(line), 'the stream\'s rate-limit line names the account it came from (on Aux)', line);

    // U2: Switch to Main.
    const CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = '[data-account-popover="claude"]';
    if (!(await page.evaluate(`Boolean(document.querySelector(${q(POP)}))`))) await click(CHIP);
    await until('the popover', () => page.evaluate(`Boolean(document.querySelector(${q(POP)}))`), 10_000);
    const mainLive = await maybe('Main signed in (live)', () => page.evaluate(`Boolean(document.querySelector(${q(`${POP} [data-account="${MAIN}"] [data-action="account-switch"]`)}))`), 30_000);
    check('U2a', mainLive, 'Main offers Switch (Claude Code says the default home is signed in to it)');
    // Main is being read when it is pressed (the panel asked): the press shows at once, and waits for that reading a few seconds at most.
    const pressed = Date.now();
    check('U2a2', await press(`${POP} [data-account="${MAIN}"] [data-action="account-switch"]`), 'Switch on Main takes a click');
    const shows = await maybe('the press shown', () => page.evaluate(`(() => { const s = document.querySelector(${q(`${POP} [data-account="${MAIN}"]`)}); if (s?.getAttribute('data-active') === 'true') return 'active'; return s?.querySelector('[data-action="account-switch"]')?.getAttribute('aria-busy') === 'true' ? 'working' : null; })()`), 1_000);
    check('U2a3', Boolean(shows), 'from the press on, Main shows that it is being switched to', shows);
    if (shows === 'working') await shot('00-switching-to-main');
    await maybe('Main active', () => page.evaluate(`Boolean(document.querySelector(${q(`${POP} [data-accounts-pane="active"] [data-account="${MAIN}"]`)}))`), 10_000);
    const took = Date.now() - pressed;
    check('U2a4', took < 7_000, 'Main is the active one within a few seconds, though it is being read', `${took} ms`);
    const reading = await maybe('Main active, being read', () => page.evaluate(`(() => { const s = document.querySelector(${q(`${POP} [data-accounts-pane="active"] [data-account="${MAIN}"]`)}); return s && s.querySelector('[data-account-usage-reading]') ? s.textContent : null; })()`), 6_000);
    check('U2b', Boolean(reading), 'right after the switch, Main (now active) says "Reading usage…"', reading);
    const stillOn = await maybe('the still-on banner', () => text(`${POP} [data-accounts-still-on]`), 10_000);
    check('U2c', stillOn === '1 agent switching to Main', 'the panel says 1 agent is switching to Main, with nothing to press', stillOn);
    await shot('01-right-after-switch');

    // U4: at once atlas says that it switches. Its call is open, and it moves 30 seconds after the switch at the latest.
    await click(CHIP); await sleep(300);
    const header = await maybe('the header', () => text(`[data-agent-runs-on="${AUX}"]`), 15_000);
    check('U4a', header === 'Switching to Main', 'the agent header: Switching to Main', header);
    const chat = await maybe('the chat', () => text(`${CHAT} [data-chat-account]`), 15_000);
    check('U4b', chat === '· switching to Main', 'the chat: switching to Main', chat);
    check('U4c', !(await page.evaluate(`Boolean(document.querySelector('[data-action="move-now"]'))`)), 'there is no button for it');
    await shot('03-switching');
    await click(CHIP);
    await until('the popover once more', () => page.evaluate(`Boolean(document.querySelector(${q(POP)}))`), 10_000);

    // U3: a few seconds later, Main's own window.
    const windows = await maybe('Main\'s own windows', () => page.evaluate(`(() => { const s = document.querySelector(${q(`${POP} [data-account="${MAIN}"]`)}); const w = s ? [...s.querySelectorAll('[data-account-window]')] : []; return w.length > 0 ? { windows: w.map((x) => x.getAttribute('data-account-window')), text: s.textContent } : null; })()`), 30_000);
    check('U3a', windows?.windows?.includes('7d') && /12% used/.test(windows.text) && !/not read yet|Reading usage/.test(windows.text), 'a few seconds later Main shows its OWN 7d window (12% used), not Aux\'s 33%', windows);
    const mainProbe = calls().find((c) => c.probe && c.dir === null);
    check('U3b', Boolean(mainProbe) && !mainProbe.args.includes('--model') && mainProbe.args.includes('--max-turns') && mainProbe.args.includes('--no-session-persistence') && mainProbe.args[mainProbe.args.indexOf('--tools') + 1] === '', 'the probe ran in the default home, on its own default model, one turn, no tools, nothing kept', mainProbe?.args.join(' '));
    await shot('02-a-few-seconds-later');

    const call = async (fn, ...args) => {
        const frame = await callFunction(async (m, p) => { try { return { result: await page.send(m, p) }; } catch (e) { return { error: { message: e.message } }; } }, fn, args);
        if (frame?.error) throw new Error(frame.error.message);
        if (frame?.result?.exceptionDetails) throw new Error(frame.result.exceptionDetails.exception?.description ?? 'page exception');
        return frame?.result?.result?.value;
    };
    // U5: Check usage now on Aux. From here on it is measured whether anything in the panel moves.
    const goes = await call((sel) => Boolean(document.querySelector(sel)), `${POP} [data-accounts-still-on]`);
    await call(stayFrom, POP, 'section[data-account]');
    const auxBefore = calls().filter((c) => c.probe && c.dir === auxDir).length;
    check('U5a', await press(`${POP} [data-account="${AUX}"] [data-action="check-usage"]`), 'Aux has Check usage now');
    const auxReading = await maybe('Aux reading', () => page.evaluate(`Boolean(document.querySelector(${q(`${POP} [data-account="${AUX}"] [data-account-usage-reading]`)}))`), 5_000);
    check('U5b', auxReading, 'Aux says "Reading usage…" at once');
    await shot('04-check-usage-now');
    const auxDone = await maybe('Aux read', async () => calls().filter((c) => c.probe && c.dir === auxDir).length > auxBefore && !(await page.evaluate(`Boolean(document.querySelector(${q(`${POP} [data-account="${AUX}"] [data-account-usage-reading]`)}))`)), 30_000);
    check('U5c', auxDone, 'Check usage now read Aux, in Aux\'s own folder, at once');

    // U6: atlas moves by itself.
    const moved = await maybe('atlas on Main', () => page.evaluate(`!document.querySelector(${q(`${POP} [data-accounts-still-on]`)}) && document.querySelector('[data-agent-runs-on="${MAIN}"]')?.textContent.trim() === 'On Main'`), 90_000);
    const stood = await call(stayed), onMain = await text('[data-agent-runs-on]');
    check('U6b', moved, 'atlas moved to Main: the banner is gone and the header says On Main', onMain);
    check('U6f', goes && moved && stood.frames > 20 && stood.measured > 3 && stood.moved.length === 0, 'the banner went by itself, and no card and no button of one has moved for it (Tynn #1591)', { goes, ...stood });
    await maybe('atlas relaunched', async () => calls().some((c) => !c.probe && c.args.includes('--resume')), 60_000);
    const relaunch = calls().find((c) => !c.probe && c.args.includes('--resume') && c.args[c.args.indexOf('--resume') + 1] === SESSION);
    check('U6c', relaunch !== undefined && relaunch.dir === null, 'on its own thread (--resume), in the default home', relaunch ? `${relaunch.dir} ${relaunch.args.join(' ')}` : JSON.stringify(calls().filter((c) => !c.probe).map((c) => [c.dir, c.args.slice(0, 6).join(' ')])));
    const told = await maybe('atlas told', async () => said().find((s) => s.dir === null && s.text.includes('npm run build'))?.text ?? null, 30_000);
    check('U6d', /still running and was stopped part-way/.test(told ?? '') && /carry on from where you left off/.test(told ?? ''), 'it is told which call was ended, and to carry on, with no message from the person', told);
    const steps = await maybe('the steps', () => page.evaluate(`(() => { const t = document.querySelector(${q(CHAT)})?.textContent ?? ''; const a = t.indexOf('Restarting on Main.'), b = t.indexOf('Running on Main now.'); return a >= 0 && b > a; })()`), 15_000);
    check('U6e', steps, 'the chat says each step: Restarting on Main, then Running on Main now');
    await click(CHIP); await sleep(300);
    await shot('05-on-main-by-itself');

    const focusOn = (field) => { const f = document.querySelector(field); f?.focus(); return Boolean(f) && document.activeElement === f; };
    const pressSend = (button) => { const b = document.querySelector(button); if (!b || b.disabled) return false; b.click(); return true; };
    const say = async (words) => {
        await until('the composer', () => call(focusOn, FIELD), 30_000);
        await page.send('Input.insertText', { text: words });
        return call(pressSend, `${BOX} [data-react-fancy-prompt-input-send]`);
    };
    /** The header of an agent that does nothing: it moves with its next work (Tynn #1480). */
    const waitsForWork = (label) => maybe('it waits for work', () => call((words) => document.querySelector('[data-agent-runs-on]')?.textContent.trim() === words, `Switching to ${label} with its next work`), 40_000);

    // U7: back to Aux, with a file where its folder leads to the chats: Genie cannot look for atlas's there, so it stays, and says why.
    // A link is taken off as a link (a junction on Windows with rmdir), never what it leads to.
    try { unlinkSync(auxChats); } catch { rmdirSync(auxChats); }
    writeFileSync(auxChats, 'in the way');
    if (!(await page.evaluate(`Boolean(document.querySelector(${q(POP)}))`))) await click(CHIP);
    await until('the popover (U7)', () => page.evaluate(`Boolean(document.querySelector(${q(POP)}))`), 10_000);
    check('U7a', await press(`${POP} [data-account="${AUX}"] [data-action="account-switch"]`), 'Switch on Aux takes a click');
    check('U7e', await waitsForWork('Aux'), 'it does nothing, so it switches with its next work', await text('[data-agent-runs-on]'));
    await click(CHIP); await sleep(300);
    await say('U1480 before it stays');
    if (!(await call((sel) => Boolean(document.querySelector(sel)), POP))) await click(CHIP);
    const WHY = 'Genie could not look for its chat on this computer';
    const staysBanner = await maybe('the stays banner', async () => { const t = await text(`${POP} [data-accounts-still-on]`); return t && t.includes('stays on Main') ? t : null; }, 60_000);
    check('U7b', (staysBanner ?? '').includes(`1 agent stays on Main: ${WHY}`) && !(staysBanner ?? '').includes('switching') && (staysBanner ?? '').includes('Restart on Aux now'), 'the panel: 1 agent stays on Main, and why; Restart on Aux now', staysBanner);
    await shot('06-stays-panel');
    await click(CHIP); await sleep(300);
    const staysHeader = await maybe('the stays header', () => text(`[data-agent-runs-on="${MAIN}"][data-stays="true"]`), 15_000);
    check('U7c', staysHeader === `Stays on Main: ${WHY}`, 'the header: Stays on Main, and why (never "switching")', staysHeader);
    const staysChat = await maybe('the stays chat line', () => text(`${CHAT} [data-chat-account]`), 15_000);
    check('U7d', (staysChat ?? '').includes(`stays on Main: ${WHY}`), 'the chat line says it stays, and why', staysChat);
    await shot('07-stays-header-and-chat');

    // U9 (Tynn #1131): in a narrow window what an account asks stays on screen. It stands in the row over the work (Tynn #1664): its
    // words give way, all of them in the tooltip, and its button is whole: nothing ends past the agent page's right edge. The page code
    // runs as a fixed function with its values as arguments (scripts/cdp-call.mjs).
    const measureBar = (runsOn) => {
        const box = (s) => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), top: Math.round(b.top), width: Math.round(b.width) }; };
        return { page: box('[data-surface="agent"]'), words: document.querySelector(`[data-agent-runs-on="${runsOn}"]`) ? box('[data-agent-row] [data-row-says]') : null, restart: box('[data-surface="agent"] [data-action="move-now"]'), more: box('[data-surface="agent"] [data-action="agent-more"]') };
    };
    for (const width of [1000, 760]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 760, deviceScaleFactor: 1, mobile: false });
        await sleep(800);
        const fit = await call(measureBar, MAIN);
        const inside = (b) => Boolean(b && fit.page && b.left >= fit.page.left - 1 && b.right <= fit.page.right + 1);
        check(`U9a-${width}`, inside(fit.restart), `at ${width} px, Restart on Aux now is inside the agent page`, fit);
        check(`U9b-${width}`, inside(fit.words), `at ${width} px, the account words end inside the agent page (truncated if they must)`, fit.words);
        check(`U9c-${width}`, inside(fit.more), `at ${width} px, the bar's More is inside the agent page`, fit.more);
        await shot(`10-stays-header-${width}`);
    }
    await page.send('Emulation.clearDeviceMetricsOverride');
    await sleep(500);

    // U8: Restart on Aux now asks first, then starts atlas FRESH on Aux.
    check('U8a', await press('[data-surface="agent"] [data-action="move-now"][data-fresh="true"], [data-action="move-now"][data-fresh="true"]'), 'the header offers Restart on Aux now');
    const ask = await maybe('the confirm', () => text('[data-move-fresh-confirm]'), 5_000);
    check('U8b', (ask ?? '').includes('Restart fresh on Aux? It starts a new chat with what Genie recorded of this one. The rest of this chat is not carried over.'), 'it asks first, and says what the new chat has', ask);
    await shot('08-confirm-fresh');
    const before = calls().filter((c) => !c.probe && c.args.includes('--print')).length;
    check('U8c', await press('[data-move-fresh-confirm] [data-action="move-fresh-confirm"]'), 'Confirm takes a click');
    const onAux = await maybe('atlas on Aux', () => page.evaluate(`(() => { const t = document.querySelector('[data-agent-runs-on="${AUX}"]')?.textContent ?? ''; return t.trim() === 'On Aux' ? t : null; })()`), 60_000);
    check('U8d', Boolean(onAux), 'atlas is on Aux: the header says On Aux', onAux);
    await page.evaluate(`(() => { const f = document.querySelector(${q(FIELD)}); f?.focus(); return document.activeElement === f; })()`);
    await page.send('Input.insertText', { text: 'U1084 fresh start' });
    await page.evaluate(`(() => { const b = document.querySelector(${q(`${BOX} [data-react-fancy-prompt-input-send]`)}); if (!b || b.disabled) return false; b.click(); return true; })()`);
    const fresh = await maybe('the fresh launch', async () => calls().filter((c) => !c.probe && c.args.includes('--print')).slice(before).find((c) => c.dir === auxDir) ?? null, 60_000);
    check('U8e', Boolean(fresh) && !fresh.args.includes('--resume'), 'a NEW chat in Aux\'s own folder (no --resume)', fresh ? `${fresh.dir} ${fresh.args.join(' ')}` : JSON.stringify(calls().slice(-4)));
    const chatSays = (words) => maybe(words, () => call((sel, w) => (document.querySelector(sel)?.textContent ?? '').includes(w), CHAT, words), 30_000);
    check('U8f', await chatSays('atlas started a new chat. It starts with the last'), 'its chat says it is a new one, and what it starts with');
    // That line opens to the exact text (Tynn #1244: one line, not a second one for what was carried), and it is what Claude Code was sent.
    const carriedText = (sel) => [...(document.querySelector(sel)?.querySelectorAll('[data-chat-carried]') ?? [])].find((e) => e.querySelector('summary')?.textContent.includes('started a new chat'))?.querySelector('pre')?.textContent ?? null;
    const sentFirst = () => said().find((s) => s.dir === auxDir && s.text.includes('U1084 fresh start'))?.text ?? null;
    const carriedIn = await maybe('what it carried', async () => { const whole = await call(carriedText, CHAT); return whole?.startsWith('Conversation so far, from Genie\'s record:') && sentFirst()?.includes(whole) ? whole : null; }, 30_000);
    check('U8g', carriedIn !== null, 'its first message carried what Genie recorded, and the line opens to that text', carriedIn?.slice(0, 120) ?? { line: (await call(carriedText, CHAT))?.slice(0, 300) ?? null, sent: sentFirst()?.slice(0, 300) ?? null });
    await shot('09-fresh-on-aux');

    // U12 (Tynn #1404): the Stream draws each row once, as many as it counts, and where it says Following live its newest row is in view.
    const drawnRows = () => {
        const list = document.querySelector('[data-stream="rows"] [data-react-fancy-virtual-list]');
        if (!list) return null;
        const drawn = [...list.querySelectorAll('[data-react-fancy-virtual-row-id]')], ids = drawn.map((row) => row.getAttribute('data-react-fancy-virtual-row-id'));
        const rows = Number(list.getAttribute('data-react-fancy-virtual-list-rows')), start = Number(list.querySelector('[data-react-fancy-virtual-list-start]')?.getAttribute('data-react-fancy-virtual-list-start'));
        const newest = drawn.at(-1)?.getBoundingClientRect().bottom ?? 0, box = list.getBoundingClientRect();
        return {
            rows, start, drawn: drawn.length, twice: ids.filter((id, i) => ids.indexOf(id) !== i), all: Number((document.querySelector('[data-chips] [data-chip="all"]')?.textContent ?? '').replace(/[^0-9]/g, '')),
            following: document.querySelector('[data-stream-status] [data-follow="live"]') !== null, inView: newest > box.top && newest <= box.bottom + 1,
        };
    };
    const eachOnce = async (id, when) => {
        const good = (s) => s !== null && s.rows > 0 && s.twice.length === 0 && s.rows === s.all && s.following && s.start + s.drawn === s.rows && s.inView;
        const seen = await maybe('the rows', async () => { const s = await call(drawnRows); return good(s) ? s : null; }, 10_000);
        check(id, seen !== null, `${when}: each row is drawn once, as many as are counted, and Following live shows the newest one`, seen ?? await call(drawnRows));
    };
    await eachOnce('U12a', 'before the switches');

    // U10 (Tynn #1244): the file is gone. To Main and back to Aux, on its own chat each time: the machine's, not an account's.
    unlinkSync(auxChats);
    const launches = () => calls().filter((c) => !c.probe && c.args.includes('--print'));
    const has = (selector) => Boolean(document.querySelector(selector));
    const switchTo = async (id, label, words) => {
        if (!(await call(has, POP))) await click(CHIP);
        await until('Switch', () => press(`${POP} [data-account="${id}"] [data-action="account-switch"]`), 30_000);
        const waited = await waitsForWork(label);
        await click(CHIP); await sleep(300);
        await say(words);
        return Boolean(await maybe('atlas there', () => call(has, `[data-agent-runs-on="${id}"]:not([data-stays]):not([data-moves-to]):not([data-restarting])`), 90_000)) && waited;
    };
    const resumedIn = (from, where) => maybe('atlas resumed', async () => launches().slice(from).find((c) => c.dir === where && c.args.includes('--resume') && c.args[c.args.indexOf('--resume') + 1] === SESSION) ?? null, 60_000);
    let from = launches().length;
    check('U10a', await switchTo(MAIN, 'Main', 'U1244 on Main'), 'atlas moved to Main with its next message');
    check('U10b', await resumedIn(from, null), 'on its own chat there (--resume)', launches().slice(from).map((c) => [c.dir, c.args.slice(0, 6).join(' ')]));
    from = launches().length;
    check('U10c', await switchTo(AUX, 'Aux', 'U1244 on Aux'), 'and back to Aux with the next one: it does not stay');
    check('U10d', await resumedIn(from, auxDir), 'on its own chat there too (--resume), in Aux\'s folder', launches().slice(from).map((c) => [c.dir, c.args.slice(0, 6).join(' ')]));
    await eachOnce('U12b', 'after the switches');
    check('U10e', linked(), 'whose folder leads to the machine\'s chats again');
    await shot('11-own-chat-on-aux');

    // U11 (Tynn #1381): Claude refuses a tool for want of its Design login, in its own words. Genie adds none, and opens nothing for it.
    await say('U1333 ask Claude Design');
    const refused = (id) => window.genieTest.agentDetail(id).then((d) => ({ row: JSON.stringify(d?.rows ?? []).includes('/design-login cannot run in this non-interactive session'), over: d?.session?.turnState !== 'working' }));
    check('U11a', await maybe('the refused call', async () => { const r = await call(refused, atlas.id); return r.row && r.over; }, 30_000), 'the failed call holds Claude\'s own words, and the turn is over');
    await sleep(1_500);
    const offered = () => document.querySelectorAll('[data-action="design-login"]').length + (/Claude Design login needed|Log in to Claude Design/.test(document.body.textContent ?? '') ? 1 : 0);
    check('U11b', await call(offered) === 0, 'nothing on the page says that a login is needed, or offers one');
    // The chat at its end, then the failed call on the agent's page.
    await click(`${CHAT} [data-chat-jump]`); await sleep(400);
    await shot('12-design-refused');
    await click('[data-chips] [data-facet="errors"]'); await sleep(600);
    // The failed call's row, found and opened as a person does: the wheel over the list (from its end up), then a click on the row.
    const LIST = '[data-stream="rows"] [data-react-fancy-virtual-list]', WORDS = '/design-login cannot run in this non-interactive session';
    const mouse = (type, at, more = {}) => page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, ...more });
    const list = await call((sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height } : null; }, LIST);
    demand(list, 'the Stream has its list on the page');
    const wheel = async (deltaY) => { await mouse('mouseWheel', list, { deltaX: 0, deltaY }); await sleep(200); };
    /** The middle of the failed call's row once it is wholly in the list's view, or null. */
    const rowAt = () => call((sel) => {
        const box = document.querySelector(sel).getBoundingClientRect();
        const row = [...document.querySelectorAll(`${sel} [data-stream-row][data-expandable]`)].find((el) => { const r = el.getBoundingClientRect(); return el.textContent.includes('DesignSync') && r.top >= box.top && r.bottom <= box.bottom; });
        if (!row) return null;
        const r = row.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, LIST);
    /** Claude's words, every line of them in the list's view with nothing over it: 0 = so, 1 or -1 = turn the wheel down or up, null = not on the page. */
    const wordsOff = () => call((sel, words) => {
        const out = document.querySelector(`${sel} [data-tool-output]`), text = out?.firstChild, from = text?.nodeType === Node.TEXT_NODE ? text.data.indexOf(words) : -1;
        if (from < 0) return null;
        const range = document.createRange(); range.setStart(text, from); range.setEnd(text, from + words.length);
        const box = document.querySelector(sel).getBoundingClientRect(), lines = [...range.getClientRects()];
        if (lines.length === 0) return null;
        if (lines.some((r) => r.top < Math.max(0, box.top))) return -1;
        if (lines.some((r) => r.bottom > Math.min(innerHeight, box.bottom))) return 1;
        return lines.every((r) => r.left >= 0 && r.right <= innerWidth && out.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))) ? 0 : null;
    }, LIST, WORDS);
    await wheel(100_000);
    let row = await rowAt();
    for (let i = 0; !row && i < 80; i += 1) { await wheel(-Math.round(list.h / 2)); row = await rowAt(); }
    // CONTROL: while the row is closed its words are not there, and this says so.
    const closed = await wordsOff();
    if (row) for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await mouse(type, row, { button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    await sleep(800);
    let off = row ? await wordsOff() : null;
    for (let i = 0; (off === 1 || off === -1) && i < 20; i += 1) { await wheel(off * 60); off = await wordsOff(); }
    await shot('13-design-refused-row');
    check('U11c', closed === null && off === 0, "and the failed call's row, opened, shows Claude's own words on the screen", { row: row !== null, closed, off });
    code = checks.every((c) => c.ok) ? 0 : 1;
} catch (error) {
    failure = error instanceof Error ? error.message : String(error);
    console.error(`FAIL: ${failure}`);
    try { if (page) { const s = await page.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, 'failure.png'), Buffer.from(s.data, 'base64')); } } catch { /* gone */ }
} finally {
    for (const s of sessions) { try { s.socket.close(); } catch { /* gone */ } }
    if (app && app.exitCode === null) { try { if (WIN) execFileSync('taskkill', ['/PID', String(app.pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(-app.pid, 'SIGTERM'); } catch { /* gone */ } }
    await sleep(2_000);
    if (app && app.exitCode === null && !WIN) { try { process.kill(-app.pid, 'SIGKILL'); } catch { /* gone */ } }
    try { const hostJson = root ? json(join(root, '.genie', 'runtime', 'host.json')) : null; if (hostJson?.pid) process.kill(hostJson.pid, 'SIGKILL'); } catch { /* gone */ }
    writeFileSync(join(OUT, 'result.json'), JSON.stringify({ code, failure, checks }, null, 2));
}
console.log(code === 0 ? '\nUSAGE ON SWITCH OK' : `\nUSAGE ON SWITCH FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
