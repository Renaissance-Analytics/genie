#!/usr/bin/env node
/**
 * A WEEKLY LIMIT HOLDS THE AGENT AND SAYS WHICH ACCOUNT HAS ROOM; A MESSAGE SENT MEANWHILE WAITS AND IS DELIVERED AFTER THE MOVE;
 * "SEND ALL NOW" SENDS, WITH PROGRESS AND A RESULT EACH (Tynn #1089), in the real app with a stand-in Claude Code
 * (scripts/limit-hold-stub-claude.mjs). CI and test VMs only, never a desktop.
 *
 *   node scripts/limit-hold-cdp.mjs            (Linux: under xvfb-run when there is no display)
 *
 * Seeded: two Claude accounts with folders of their own — Spent (active; its week is used up) and Roomy (65 % of its week
 * left) — and the agent atlas, with "When the active account runs out" at its default, Ask me. Then:
 *   L1 atlas's turn on Spent ends on "You've hit your weekly limit": it is HELD, and its chat line and the Accounts chip say
 *      "Spent is out until <reset> · Roomy has room." with "Switch to Roomy"; nothing switches by itself (shot 01)
 *   L2 a message sent while held waits, never "Not delivered" (shot 02)
 *   L3 "Switch to Roomy" (the normal switch): atlas moves to Roomy on its thread; the message waits through the move and is
 *      never "Not delivered" at any moment (shot 03), and is delivered in Roomy's folder (shot 04)
 *   L4 Roomy runs out too: "No Claude account has room: Roomy is out until <reset>. What you send waits and goes then.", no
 *      Switch; two messages wait (shot 05). No line in the title bar: its pill is red, and one click on it says why (Tynn #1643; shots 05b).
 *      atlas stopped: both kept "Not delivered" (shot 06, the owner's screen). Roomy has
 *      room again (Check usage now); Send all now restarts atlas once and sends both: "Sending 1 of 2…" (shot 07), then each
 *      message's result at the bar, waiting for the limit while held, and until when (shots 08, 08b; Tynn #1761); Resume now, and both are Sent (shot 09)
 *   L7 the stream's notice "No Claude account has room: … is out until <time>. What you send waits and goes then." is whole, and in a
 *      window in another time zone its time is that window's own (Tynn #1735; shots 12)
 *   L5 Settings → Providers: "When the active account runs out", Ask me / Switch to the account with the most room (shot 10)
 */
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { spawn, execFileSync } from 'node:child_process';
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { callFunction } from './cdp-call.mjs';

const WIN = process.platform === 'win32', OUT = resolve('ci-out/limit-hold-1089'), PORT = 9393, INSPECT = 9394, sessions = [], checks = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const demand = (ok, reason) => { if (!ok) throw new Error(reason); };
const json = (path) => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const q = (s) => JSON.stringify(s);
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

// THE ACCOUNTS. Names are fixtures (no person). Both have folders of their own; Spent is active and its week is used up.
const SPENT = `account_${'e'.repeat(32)}`, ROOMY = `account_${'f'.repeat(32)}`;
const SESSION = '5b0c6a1e-84d2-4c3f-9e7a-1089aaaa0001';
const HOUR = 3_600_000;
// A long name (Tynn #1735): with it the stream's limit line has no room to spare.
const LONG = 'Spent, the account of the whole harbour team';

let app, page, root, failure = null, code = 1;
try {
    demand(process.env.CI === 'true' || process.env.GENIE_TEST_MACHINE === '1', 'refused: run only in CI or a test VM');
    demand(existsSync('dist/main/entry.js'), 'run from a built checkout');
    for (const port of [PORT, INSPECT]) { let busy = false; try { await targets(port); busy = true; } catch (e) { if (e.name === 'TimeoutError') busy = true; } demand(!busy, `debugger port ${port} occupied; no app touched`); }
    root = mkdtempSync(join(tmpdir(), 'genie-limit-1089-'));
    const workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime');
    mkdirSync(workspace); mkdirSync(OUT, { recursive: true });
    const stubDir = join(root, 'stub'); mkdirSync(stubDir);
    const stub = join(stubDir, 'claude.mjs');
    copyFileSync(resolve('scripts/limit-hold-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
    const spentDir = join(genie, 'accounts', 'claude', SPENT), roomyDir = join(genie, 'accounts', 'claude', ROOMY);
    mkdirSync(spentDir, { recursive: true }); mkdirSync(roomyDir, { recursive: true });
    // Roomy's CLI is slow to start (4 s), so the move and the restart can be seen.
    writeFileSync(join(stubDir, 'status.json'), JSON.stringify({
        [spentDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'spent@example.invalid', subscriptionType: 'max', configDirectory: spentDir, spent: true },
        [roomyDir]: { loggedIn: true, authMethod: 'claude.ai', email: 'roomy@example.invalid', subscriptionType: 'max', configDirectory: roomyDir, used: 0.35, initDelayMs: 4_000 },
    }));
    const calls = () => { try { return readFileSync(join(stubDir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
    const said = (folder, words) => calls().some((c) => c.dir === folder && typeof c.said === 'string' && c.said.includes(words));
    const env = { ...process.env, HOME: root, USERPROFILE: root, GENIE_HOME: genie, GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub };
    for (const key of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[key];
    execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', timeout: 15_000, windowsHide: true });
    const atlas = (json(join(runtime, 'agents.json')) ?? []).find((a) => a.name === 'atlas' && a.provider === 'claude');
    demand(atlas, 'the seeded claude agent');
    // Not alone (Tynn #1735): the pictures are of a workspace in use. The others are Codex agents, which no limit here concerns.
    const places = ['harbour-site', 'invoices'].map((id) => { const path = join(root, id); mkdirSync(path, { recursive: true }); return { id, path }; });
    writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([...json(join(runtime, 'workspaces.json')), ...places], null, 2));
    const others = [['ember', 'tynn'], ['lark', 'tynn'], ['meridian', 'harbour-site'], ['briar', 'harbour-site'], ['juno', 'invoices'], ['linden', 'invoices']]
        .map(([name, workspaceId], i) => ({ ...atlas, id: `agent_${String(i + 1).padStart(32, 'c')}`, name, workspaceId, provider: 'codex' }));
    writeFileSync(join(runtime, 'agents.json'), JSON.stringify([...json(join(runtime, 'agents.json')), ...others], null, 2));
    const created = new Date(Date.now() - 86_400_000).toISOString();
    writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: SPENT }, accounts: [
        // The machine-default Claude login the book always has (no reading of its own: its room is unknown, never offered).
        { id: 'account_legacy_claude', provider: 'claude', legacy: true, label: 'Default', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: null, plan: null }, createdAt: created },
        { id: 'account_legacy_codex', provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(root, '.codex'), identity: { name: null, email: null, plan: null }, createdAt: created },
        { id: SPENT, provider: 'claude', legacy: false, label: LONG, labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'spent@example.invalid', plan: 'max' }, createdAt: created, configDir: spentDir, method: 'subscription' },
        { id: ROOMY, provider: 'claude', legacy: false, label: 'Roomy', labelEdited: true, home: join(root, '.claude'), identity: { name: null, email: 'roomy@example.invalid', plan: 'max' }, createdAt: created, configDir: roomyDir, method: 'subscription' },
    ] }, null, 2));
    // Each account's own last reading, as the host saves them (Tynn #1070): Spent's week used up, Roomy's 65 % left.
    const now = Date.now();
    const win = (leftPct, resetsAtMs) => ({ window: '7d', usedPct: 100 - leftPct, leftPct, resetsAtMs, over: false });
    const reading = (accountId, w) => ({ source: { provider: 'claude', accountId }, runId: 'seed', room: { plan: null, window: '7d', leftPct: w.leftPct, resetsAtMs: w.resetsAtMs, over: false, windows: [w] } });
    writeFileSync(join(genie, 'headroom-board.json'), JSON.stringify({ format: 2, readings: [reading(SPENT, win(0, now + 144 * HOUR)), reading(ROOMY, win(65, now + 72 * HOUR))] }));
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
    const press = (selector) => page.evaluate(`(() => { const el = document.querySelector(${q(selector)}); if (!el || el.disabled) return false; el.scrollIntoView({ block: 'nearest' }); el.click(); return true; })()`);
    /** A fixed function whose values come in as arguments (scripts/cdp-call.mjs). */
    const call = async (fn, ...args) => {
        const frame = await callFunction(async (m, p) => { try { return { result: await page.send(m, p) }; } catch (e) { return { error: { message: e.message } }; } }, fn, args);
        if (frame?.error) throw new Error(frame.error.message);
        if (frame?.result?.exceptionDetails) throw new Error(frame.result.exceptionDetails.exception?.description ?? 'page exception');
        return frame?.result?.result?.value;
    };
    const text = (selector) => page.evaluate(`document.querySelector(${q(selector)})?.textContent ?? null`);
    await closeWhatsNew((expression) => page.evaluate(expression));

    const CHAT = `[data-chat="pinned"][data-chat-subject="${atlas.id}"]`;
    const BOX = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input]`;
    const FIELD = `${BOX} textarea, ${BOX} [contenteditable="true"]`;
    const type = async (words) => {
        demand(await page.evaluate(`(() => { const f = document.querySelector(${q(FIELD)}); f?.focus(); return document.activeElement === f; })()`), 'the composer takes focus');
        await page.send('Input.insertText', { text: words });
        demand(await press(`${BOX} [data-react-fancy-prompt-input-send]`), 'the send button');
        await sleep(400);
    };
    const chatText = () => text(CHAT);
    // The thread at its end before a shot: the bar's progress and results are at the bottom (Jump to latest when not there).
    const toEnd = async () => { await press(`${CHAT} [data-chat-jump]`); await sleep(400); };
    await page.evaluate(`window.location.hash = '#genie://agent/${atlas.id}?tab=stream'; true`);
    await until('atlas with its composer', () => page.evaluate(`Boolean(document.querySelector(${q(FIELD)}))`), 60_000);

    // L1: the week runs out on Spent.
    await type('L1089 start the work');
    if (!(await maybe('atlas started', async () => calls().some((c) => !c.probe && c.args?.includes('--print')), 30_000)) && await page.evaluate(`Boolean(document.querySelector('[data-action="start-agent"]'))`)) {
        await press('[data-action="start-agent"]');
    }
    const outLine = await maybe('the active-out line', () => text(`${CHAT} [data-chat-active-out]`), 90_000);
    check('L1a', (outLine ?? '').startsWith(`${LONG} is out until `) && /· Roomy has room\./.test(outLine), 'held: the chat line says Spent is out until its reset and Roomy has room', outLine);
    check('L1b', /has room[.]Switch$/.test(outLine ?? '') && await call((sel) => document.querySelector(sel)?.getAttribute('aria-label'), `${CHAT} [data-chat-active-out] [data-action="switch-account"]`) === 'Switch to Roomy', 'with one click, Switch, named Switch to Roomy on hover and aloud', outLine);
    const chipLine = await maybe('the chip line', () => text('[data-accounts-active-out]'), 15_000);
    check('L1c', (chipLine ?? '').includes(`${LONG} is out until `) && /· Roomy has room\./.test(chipLine) && /Switch to Roomy/.test(chipLine ?? ''), 'the Accounts chip says the same, with Switch to Roomy', chipLine);
    check('L1d', /weekly limit/.test((await chatText()) ?? ''), 'the provider\'s own words are in the chat');
    check('L1e', !calls().some((c) => c.dir === roomyDir && !c.probe && c.args?.includes('--print')), 'Ask me: nothing switched by itself (no run on Roomy)');
    // The sidebar's mark of the pause: there while atlas is held, gone once it runs on Roomy (L3h).
    const pauseMark = () => page.evaluate(`Boolean(document.querySelector('[data-sound-cue="limited"]'))`);
    check('L1f', Boolean(await maybe('the pause mark', pauseMark, 10_000)), 'the sidebar shows the pause while atlas is held');
    await shot('01-held-ask');

    // L2: a message while held waits.
    await type('why do I keep getting this?');
    const waits = await maybe('the message waits', () => text(`${CHAT} [data-chat-queued]`), 15_000);
    check('L2a', Boolean(waits), 'the message is shown waiting', waits);
    check('L2b', !/Not delivered/.test((await chatText()) ?? ''), 'never "Not delivered"');
    await shot('02-message-waits');

    // L3: Switch to Roomy, the normal switch; the message waits through the move, and is delivered in Roomy's folder.
    check('L3a', await press(`${CHAT} [data-chat-active-out] [data-action="switch-account"]`), 'Switch to Roomy takes a click');
    let sawNotDelivered = false, movingShot = false;
    const end = Date.now() + 60_000;
    while (Date.now() < end && !said(roomyDir, 'why do I keep getting this?')) {
        const t = (await chatText().catch(() => '')) ?? '';
        if (/Not delivered/.test(t) && !sawNotDelivered) {
            sawNotDelivered = true;
            // WHAT THE WINDOW HAD at that moment: the session and the prompt rows, for the reason.
            await shot('03x-not-delivered-during-move');
            const seen = await page.evaluate(`window.genieTest.agentDetail(${q(atlas.id)}).then((d) => JSON.stringify({ session: d?.session ? { running: d.session.running, starting: d.session.starting, account: d.session.account } : null, rows: (d?.rows ?? []).filter((r) => ['run', 'prompt_delivery'].includes(r.event.kind) || (r.event.kind === 'message' && r.event.pending)).slice(-8).map((r) => ({ kind: r.event.kind, id: r.event.id ?? r.event.pending?.id, status: r.event.status, text: r.event.text?.slice(0, 30), moved: r.event.moved, quiet: r.event.quiet })) }))`).catch((e) => String(e));
            console.log(`  NOT DELIVERED SEEN: ${seen}`);
        }
        const note = await text(`${CHAT} [data-chat-queued]`).catch(() => null);
        if (!movingShot && note && !/Queued · waiting for the provider/.test(note)) { await shot('03-moving'); movingShot = true; console.log(`  the note during the move: ${note}`); }
        await sleep(100);
    }
    check('L3b', said(roomyDir, 'why do I keep getting this?'), 'the message reached atlas on Roomy, in Roomy\'s own folder');
    check('L3c', !sawNotDelivered, 'at no moment of the move did the chat say "Not delivered"');
    check('L3d', !said(spentDir, 'why do I keep getting this?'), 'the spent account\'s process was never sent it');
    check('L3e', movingShot, 'the move was seen: atlas starting on Roomy while the message waited');
    const reply = await maybe('the reply', async () => ((await chatText()) ?? '').includes('got: why do I keep getting this?') || null, 30_000);
    check('L3f', Boolean(reply), 'atlas answered it on Roomy');
    check('L3g', !(await page.evaluate(`Boolean(document.querySelector(${q(`${CHAT} [data-chat-active-out]`)}))`)), 'the active-out line is gone once Roomy is active');
    check('L3h', Boolean(await maybe('no pause mark', async () => !(await pauseMark()), 10_000)), 'the sidebar\'s pause mark is gone: atlas is not held any more');
    await shot('04-delivered-after-move');

    // L4: Roomy runs out too — nothing has room, said plainly — and two messages wait. The agent is stopped, so they are kept
    // "Not delivered. Kept for you to send again." (the owner's screen). Roomy gets room back; Send all now sends both, with
    // progress and a result each.
    const status = JSON.parse(readFileSync(join(stubDir, 'status.json'), 'utf8'));
    const pillIs = () => page.evaluate(`(() => { const el = document.querySelector('[data-title-bar] [data-account-chip="claude"]'), r = el.getBoundingClientRect(); return { left: Math.round(r.left), width: Math.round(r.width), text: el.querySelector('[data-account-chip-used]')?.textContent, window: el.querySelector('[data-account-chip-window]')?.textContent }; })()`);
    const pillWas = await pillIs();
    status[roomyDir] = { ...status[roomyDir], spent: true };
    writeFileSync(join(stubDir, 'status.json'), JSON.stringify(status));
    await type('L1089 hold again');
    const noRoom = await maybe('the no-room line', async () => { const t = await text(`${CHAT} [data-chat-active-out]`); return t && /^No Claude account has room: Roomy is out until .+\. What you send waits and goes then\.$/.test(t) ? t : null; }, 60_000);
    check('L4a', Boolean(noRoom), 'no account with room: said plainly, with the reset, and no Switch', noRoom ?? await text(`${CHAT} [data-chat-active-out]`));
    check('L4a2', !(await page.evaluate(`Boolean(document.querySelector(${q(`${CHAT} [data-chat-active-out] [data-action="switch-account"]`)}))`)), 'nothing to switch to');
    // The pill and the panel name the limit that is out, the reading from before the refusal notwithstanding (Tynn #1643).
    const pillNow = await maybe('the pill says out', async () => { const now = await pillIs(); return now.text === 'out' ? now : null; }, 10_000) ?? await pillIs();
    check('L4m', pillWas.text === '35% used' && pillNow.text === 'out' && pillNow.window === '7d' && pillNow.left === pillWas.left && pillNow.width === pillWas.width, 'the pill says which limit is out, in the room its figure had', { before: pillWas, now: pillNow });
    await type('L1089 first kept');
    await type('L1089 second kept');
    const queued = await maybe('two waiting', () => page.evaluate(`document.querySelectorAll(${q(`${CHAT} [data-chat-queued]`)}).length === 2 || null`), 15_000);
    check('L4b', Boolean(queued), 'both wait while it is held');
    await shot('05-no-room-messages-wait');
    // Nothing to decide, so no line in the title bar: the pill is red, and one click on it gives the reason (Tynn #1643).
    const PILL = '[data-title-bar] [data-account-chip="claude"]', PANEL = '[data-account-popover="claude"]', 
        there = (sel) => call((x) => Boolean(document.querySelector(x)), sel);
    const looks = async (look) => { await call((l) => { document.documentElement.classList.toggle('dark', l === 'dark'); document.documentElement.setAttribute('data-theme', l); return true; }, look); await sleep(700); };
    for (const width of [1440, 480]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(1_000);
        const pill = await call((sel) => {
            const el = document.querySelector(sel), used = el.querySelector('[data-account-chip-used]') ?? el.querySelector('[data-account-chip-label]'), probe = document.createElement('span');
            probe.style.color = 'var(--danger)'; document.body.append(probe); const red = getComputedStyle(probe).color; probe.remove();
            const r = el.getBoundingClientRect(), s = used.getBoundingClientRect();
            return { level: el.getAttribute('data-level'), text: used.textContent, color: getComputedStyle(used).color, red, ring: getComputedStyle(el).boxShadow.includes(red), seen: r.left >= 0 && r.right <= innerWidth && s.width > 0 && s.right <= r.right + 1 };
        }, PILL);
        check(`L4k-${width}`, !(await there('[data-accounts-active-out]')) && pill.level === 'danger' && pill.color === pill.red && pill.seen, 'no line in the title bar; its pill is there, and red', pill);
        for (const look of ['light', 'dark']) { await looks(look); await shot(`05b-no-room-title-bar-${width}-${look}`); }
        await press(PILL); await maybe('its panel', () => there(PANEL), 10_000); await sleep(600);
        const why = await call((sel) => { const el = document.querySelector(sel); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return { words: el.textContent, whole: el.scrollWidth <= el.clientWidth + 1 && r.left >= 0 && r.right <= innerWidth }; }, `${PANEL} [data-accounts-news]`);
        const row = await call((sel) => { const r = document.querySelector(sel); return r ? { level: r.getAttribute('data-level'), says: r.querySelector('.tabular-nums')?.textContent } : null; }, `${PANEL} [data-account="${ROOMY}"] [data-account-window="7d"]`);
        check(`L4n-${width}`, pill.text === 'out' && row?.says === 'out' && row.level === 'danger', 'the pill and the panel say the same of it: out', { pill: pill.text, panel: row });
        check(`L4l-${width}`, /^No Claude account has room: Roomy is out until .+[.] What you send waits and goes then[.]/.test(why?.words ?? '') && why.whole, 'one click on it says why, whole', why);
        for (const look of ['light', 'dark']) { await looks(look); await shot(`05b-no-room-panel-${width}-${look}`); }
        await press(PILL); await maybe('its panel closed', async () => !(await there(PANEL)), 10_000);
        await looks('light');
    }
    await page.send('Emulation.clearDeviceMetricsOverride'); await sleep(1_000);
    await page.evaluate(`window.genieTest.stopAgent(${q(atlas.id)}); true`);
    const kept = await maybe('two not delivered', async () => /2 not delivered/.test((await text(`${CHAT} [data-chat-queue="undelivered"]`)) ?? '') || null, 30_000);
    check('L4c', Boolean(kept), 'stopped: both kept "Not delivered", one Send all now', await text(`${CHAT} [data-chat-queue]`));
    // Roomy has room again: its usage read at once, by the panel's own "Check usage now".
    status[roomyDir] = { ...status[roomyDir], spent: false };
    writeFileSync(join(stubDir, 'status.json'), JSON.stringify(status));
    const CHIP = '[data-title-bar] [data-account-chip="claude"]', POP = '[data-account-popover="claude"]';
    if (!(await page.evaluate(`Boolean(document.querySelector(${q(POP)}))`))) await press(CHIP);
    await maybe('the popover', () => page.evaluate(`Boolean(document.querySelector(${q(POP)}))`), 10_000);
    const weekRow = `${POP} [data-account="${ROOMY}"] [data-account-window="7d"]`, tall = () => call((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height), checked: document.querySelector(`${sel} [data-account-checked]`)?.textContent ?? null }; }, weekRow), rowWas = await maybe('the panel in its place', async () => { const r = await tall(); return r.top > 0 ? r : null; }, 10_000) ?? await tall();
    const readBefore = calls().filter((c) => c.probe && c.dir === roomyDir).length;
    await press(`${POP} [data-account="${ROOMY}"] [data-action="check-usage"]`);
    const probes = () => calls().filter((c) => c.probe && c.dir === roomyDir).length, probed = await maybe('Roomy is read again', async () => probes() > readBefore || null, 60_000);
    await sleep(1_500);
    // Its agents wait until the reset the refusal named; a look after it that found room is said beside that, with the way to go on now.
    const roomy = await text(weekRow), rowNow = await tall();
    check('L4d', Boolean(probed) && /Out until .+[.][^]*Just checked: 35% used[.]/.test(roomy ?? '') && await there(`${weekRow} [data-action="account-resume"]`), 'Roomy read again: out until its reset, what was read just now, and Resume now beside it', roomy);
    check('L4d2', rowWas.checked === null && rowNow.top === rowWas.top && rowNow.height === rowWas.height, 'before that it said only that it is out; its row is as tall as it was', { rowWas, rowNow });
    for (const width of [1440, 480]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(1_000);
        const whole = await call((sel) => {
            const row = document.querySelector(sel), pane = row.closest('[data-accounts-pane]').getBoundingClientRect();
            return [...row.querySelectorAll('[data-account-out-until], [data-account-checked], [data-action="account-resume"]')].map((e) => { e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return { words: e.textContent, whole: b.width > 0 && b.left >= pane.left && b.right <= pane.right && e.scrollWidth <= e.clientWidth + 1 }; });
        }, weekRow);
        check(`L4p-${width}`, whole.length === 3 && whole.every((x) => x.whole), 'until when, what was read and Resume now are each seen whole', whole);
        const room = await call((sel) => {
            const at = (e) => e.getBoundingClientRect(), row = document.querySelector(sel), said = at(row.querySelector('[data-account-checked]')), go = at(row.querySelector('[data-action="account-resume"]'));
            const ask = at(row.closest('[data-account]').querySelector('[data-action="check-usage"]'));
            return { overTheRow: Math.round(at(row).top - ask.bottom), under: go.top >= said.bottom ? Math.round(go.top - said.bottom) : null };
        }, weekRow);
        check(`L4t-${width}`, room.overTheRow >= 4 && room.overTheRow <= 20 && (room.under === null || room.under >= 4), 'no empty space between Check usage now and the first limit, and Resume now does not touch the words over it', room);
        for (const look of ['light', 'dark']) { await looks(look); await shot(`06b-out-just-checked-${width}-${look}`); }
        await looks('light');
    }
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(800);
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(500);
    await shot('06-kept-not-delivered');
    check('L4e', await press(`${CHAT} [data-action="send-all"]`), 'Send all now takes a click');
    const progress = await maybe('the progress', () => text(`${CHAT} [data-send-all-progress="running"]`), 10_000);
    check('L4f', /Sending \d of 2…/.test(progress ?? ''), 'it says how far it is', progress);
    if (progress) { await toEnd(); await shot('07-sending'); }
    // atlas starts again, still held by Roomy's refusal: both handed over and WAITING — said so at the bar, never "Sent".
    const done = await maybe('the results', () => page.evaluate(`(() => { const r = [...document.querySelectorAll(${q(`${CHAT} [data-send-all-result]`)})]; return r.length === 2 ? r.map((e) => [e.getAttribute('data-outcome'), e.textContent]) : null; })()`), 90_000);
    check('L4g', Array.isArray(done) && done.every(([o]) => o === 'waiting' || o === 'sent'), "each message's result at the bar, as the chat has it (held: waiting)", done);
    check('L4g2', !/Not delivered/.test((await chatText()) ?? ''), 'neither is "Not delivered" any more');
    await toEnd();
    await shot('08-send-all-results');
    // They wait for the limit, not for a turn, and the bar says so in the words of the chat's own line (Tynn #1761).
    const barSays = await text(`${CHAT} [data-send-all-progress]`), lineSays = /rate limit · (?:resumes|next try) .*?(?:\s[AP]M)/.exec(await text(CHAT) ?? '')?.[0] ?? null;
    check('L4u', lineSays !== null && barSays?.includes(`waiting (${lineSays})`) && barSays.split(`Waiting: ${lineSays}`).length === done.filter(([o]) => o === 'waiting').length + 1 && !/current turn/.test(barSays), 'what waits says that it waits for the limit, and until when, as the chat does', { bar: barSays, line: lineSays });
    // Quick: the results stand for half a minute.
    for (const width of [1440, 480]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        for (const look of ['light', 'dark']) { await call((l) => { document.documentElement.classList.toggle('dark', l === 'dark'); document.documentElement.setAttribute('data-theme', l); return true; }, look); await sleep(300); await toEnd(); await shot(`08b-wait-for-the-limit-${width}-${look}`); }
        const whole = await call((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return [...e.querySelectorAll('span')].every((s) => { const b = s.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth + 1; }) && r.width > 0; }, `${CHAT} [data-send-all-progress]`);
        check(`L4v-${width}`, whole === true, 'its words are inside the window', whole);
    }
    await looks('light');
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    // The person: Roomy has room again, so Resume now. Both go, and the bar says Sent.
    await maybe('Resume now', () => page.evaluate(`Boolean(document.querySelector(${q(`${CHAT} [data-action="resume-limit"]`)}))`), 30_000);
    check('L4h', await press(`${CHAT} [data-action="resume-limit"]`), 'Resume now takes a click');
    const both = await maybe('both received', async () => (said(roomyDir, 'L1089 first kept') && said(roomyDir, 'L1089 second kept')) || null, 60_000);
    check('L4i', Boolean(both), 'atlas received both, on Roomy');
    const sentNow = await maybe('both sent', () => page.evaluate(`(() => { const r = [...document.querySelectorAll(${q(`${CHAT} [data-send-all-result]`)})]; return r.length === 2 && r.every((e) => e.getAttribute('data-outcome') === 'sent') ? r.map((e) => e.textContent) : null; })()`), 30_000);
    check('L4j', Boolean(sentNow), 'the bar now says Sent for each', sentNow);
    await toEnd();
    await shot('09-send-all-delivered');

    // The same from the panel: refused once more, its limit reset early, looked at, and let go there (Tynn #1643).
    const spend = (spent) => { status[roomyDir] = { ...status[roomyDir], spent }; writeFileSync(join(stubDir, 'status.json'), JSON.stringify(status)); };
    spend(true);
    await type('L1089 refused once more');
    await maybe('out again', async () => (await pillIs()).text === 'out' || null, 60_000);
    await type('L1089 waits for the panel');
    await maybe('it waits', () => there(`${CHAT} [data-chat-queued]`), 15_000);
    spend(false);
    await press(PILL); await maybe('the panel', () => there(PANEL), 10_000);
    await maybe('its old look is not said', async () => !(await there(`${weekRow} [data-account-checked]`)) || null, 5_000);
    check('L4q', !(await there(`${weekRow} [data-account-checked]`)) && (await pillIs()).text === 'out', 'refused after that look: what it said is not shown any more', await text(weekRow));
    await press(`${POP} [data-account="${ROOMY}"] [data-action="check-usage"]`);
    await maybe('looked at again', () => there(`${weekRow} [data-action="account-resume"]`), 60_000);
    check('L4r', await press(`${weekRow} [data-action="account-resume"]`), 'the panel’s Resume now takes a click');
    const went = await maybe('it went on', async () => said(roomyDir, 'L1089 waits for the panel') || null, 60_000), after = await pillIs();
    check('L4s', Boolean(went) && after.text === '35% used' && !(await there(`${weekRow} [data-account-out]`)), 'what waited is sent, and pill and panel say the share again', { went: Boolean(went), pill: after, panel: await text(weekRow) });
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

    // L6: the stream's own line of the week that ran out says the DAY it resets, six days away, whole beside a long account name (Tynn #1735).
    await call((id) => { window.location.hash = '#genie://agent/' + id + '?tab=stream'; return true; }, atlas.id);
    /** A line in the stream with all of these words: the text that has `end` in it, and whether all of it is seen. */
    const streamLine = (words, end) => call((words, end) => {
        const row = [...document.querySelectorAll('[data-main]')].filter((e) => words.every((w) => (e.textContent ?? '').includes(w)) && !/Account switched/.test(e.textContent));
        const at = row.sort((a, b) => a.textContent.length - b.textContent.length)[0];
        // It is of the first turn, and only rows near the view are on the page: up to the top, then look again.
        if (!at) { let box = document.querySelector('[data-main]')?.parentElement; while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight + 1)) box = box.parentElement; if (box) box.scrollTop = 0; return null; }
        at.scrollIntoView({ block: 'center' });
        const walk = document.createTreeWalker(at, NodeFilter.SHOW_TEXT); let node = null;
        for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.includes(end)) node = n;
        if (!node) return { words: at.textContent, whole: false };
        const range = document.createRange(); range.selectNodeContents(node);
        let box = node.parentElement; const cut = [];
        while (box && box !== document.body) { const c = getComputedStyle(box); if (c.overflowX !== 'visible' && box.scrollWidth > box.clientWidth + 1 || c.overflowY === 'hidden' && at.contains(box) && box.scrollHeight > box.clientHeight + 1) cut.push(box.className); box = box.parentElement; }
        const last = [...range.getClientRects()].pop();
        const seen = last ? document.elementFromPoint(last.right - 3, last.top + last.height / 2) : null;
        return { words: node.data, whole: cut.length === 0 && last.right <= innerWidth && Boolean(seen && (at.contains(seen) || seen.contains(at))), cut, right: Math.round(last?.right ?? -1), lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size };
    }, words, end);
    const limitLine = () => streamLine(['7d window', LONG], 'resets');
    for (const width of [1440, 480]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(1_000);
        // In a narrow window the chat stands over the page: closed, as a person closes it to read the stream.
        if (width === 480 && await call(() => Boolean(document.querySelector('[data-chat="pinned"] [aria-label="Close chat"]')))) { await press('[data-chat="pinned"] [aria-label="Close chat"]'); await sleep(600); }
        const line = await maybe('the limit line', limitLine, 20_000); await sleep(400); const now = await limitLine();
        check(`L6-${width}`, line && /resets \w{3},\s\w{3}\s\d{1,2},\s\d{1,2}:\d{2}\s[AP]M$/.test(now?.words ?? '') && now.whole, 'the stream says the day the week resets, and the line is whole', now);
        for (const look of ['light', 'dark']) { await looks(look); await limitLine(); await sleep(300); await shot(`11-limit-line-${width}-${look}`); }
        await looks('light');
    }

    // L7: the notice that says what becomes of what is sent is whole, and its time is the reader's, wherever the host is (Tynn #1735).
    const outNotice = () => streamLine(['No Claude account has room', 'Roomy is out until'], 'is out until');
    /** The instant its words name, as minutes of one same year, read as if they were UTC. */
    const minutes = (words) => { const m = /is out until (?:\w{3},\s)?(?:(\w{3})\s(\d{1,2}),\s)?(\d{1,2}:\d{2})\s([AP]M)[.] What you send waits and goes then[.]/.exec(words ?? ''); return m?.[1] ? Date.parse(`${m[1]} ${m[2]}, 2026 ${m[3]} ${m[4]} UTC`) / 60_000 : null; };
    const zoneOf = () => call(() => ({ name: Intl.DateTimeFormat().resolvedOptions().timeZone, behind: new Date().getTimezoneOffset() }));
    const here = await zoneOf(), YEAR = 365 * 24 * 60;
    for (const width of [1440, 480]) {
        await page.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(1_000);
        await maybe('the notice', outNotice, 20_000); await sleep(400); const now = await outNotice();
        check(`L7a-${width}`, now?.whole && minutes(now.words) !== null, 'the notice is whole, with the day the limit resets', now);
        for (const look of ['light', 'dark']) { await looks(look); await outNotice(); await sleep(300); await shot(`12-out-notice-${width}-${look}`); }
        await looks('light');
    }
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false }); await sleep(800);
    const at = minutes((await outNotice())?.words);
    await page.send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tokyo' });
    await page.send('Page.reload'); await sleep(3_000); await waitForPageProbe(page);
    await call((id) => { window.location.hash = '#genie://agent/' + id + '?tab=stream'; return true; }, atlas.id);
    await maybe('the notice in Tokyo', outNotice, 30_000); await sleep(400);
    const there9 = await outNotice(), zone = await zoneOf(), moved = minutes(there9?.words) - at;
    check('L7b', at !== null && zone.name === 'Asia/Tokyo' && zone.behind !== here.behind && ((moved % YEAR) + YEAR) % YEAR === (((here.behind - zone.behind) % YEAR) + YEAR) % YEAR, 'a window in another time zone says its own time', { here, zone, words: there9?.words, moved });
    await shot('13-out-notice-tokyo');
    await page.send('Emulation.setTimezoneOverride', { timezoneId: here.name });

    // L5: the setting.
    await page.evaluate(`window.location.hash = '#genie://settings'; true`);
    if (await maybe('the providers nav', () => page.evaluate(`Boolean(document.querySelector('[data-settings-nav="providers"]'))`), 15_000)) await press('[data-settings-nav="providers"]');
    const setting = await maybe('the setting', () => text('[data-when-active-out]'), 15_000);
    check('L5a', /When the active account runs out/.test(setting ?? '') && /Ask me/.test(setting ?? '') && /Switch to the account with the most room/.test(setting ?? ''), 'Settings → Providers: When the active account runs out — Ask me / Switch to the account with the most room', setting);
    await page.evaluate(`document.querySelector('[data-when-active-out]')?.scrollIntoView({ block: 'center' }); true`);
    await sleep(300);
    await shot('10-setting');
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
console.log(code === 0 ? '\nLIMIT HOLD OK' : `\nLIMIT HOLD FAILED${failure ? `: ${failure}` : ''}`);
process.exit(code);
