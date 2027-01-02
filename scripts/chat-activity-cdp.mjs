#!/usr/bin/env node
/**
 * FROM A MESSAGE TO ITS ANSWER THE CHAT SAYS WHAT THE AGENT IS DOING (Tynn #1549), in the real app, with stand-ins for Claude Code and Codex.
 *
 *   1. Claude, idle in a long chat, its account switched, a message sent: switching or starting, working, the answer. Never a moment without words.
 *      The Stream says once that the message waits, for the switch while it is known, then that it was sent; never an unsent draft (Tynn #1612).
 *   2. Claude stopped, a message sent: starting, working, the answer.
 *   3. Codex compacts in the middle of a turn: the line comes as it begins, its words stand once, and it becomes the finished one.
 *   4. The same while the person reads further up: nothing of what is read moves.
 *   5. The same on the Dashboard and the agent's own page. 6. The same on a phone (Linux).
 *
 *   node scripts/chat-activity-cdp.mjs [out-dir]
 *
 * One picture of each state, at 1440 and 480, light and dark. `### chat-activity <check>=PASS|FAIL`, then `### chat-activity=`.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedWhatsNewSeen } from './cdp-whats-new.mjs';
import { endOwnRun } from './end-own-tree.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { Page, until } from './two-genies-relay.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1') {
    console.error('refusing: this starts Electron; test machines only (GENIE_TEST_MACHINE=1)');
    process.exit(2);
}
const PORT = Number(process.env.CHAT_ACTIVITY_CDP_PORT ?? 9591);
const WIN = process.platform === 'win32', OS = WIN ? 'windows' : 'linux', BEGAN = Date.now();
const OUT = resolve(process.argv[2] ?? 'ci-out/chat-activity');
const failures = [];
const require = createRequire(import.meta.url), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail = '') => { console.log(`### chat-activity ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'chat-act-')), workspace = join(root, 'workspace'), genie = join(root, '.genie'), runtime = join(genie, 'runtime'), stubDir = join(root, 'stub'), bin = join(root, 'bin'), log = join(OUT, 'electron.log');
const FIRST = `account_${'a'.repeat(32)}`, SECOND = `account_${'b'.repeat(32)}`;
const folder = { [FIRST]: join(genie, 'accounts', 'claude', FIRST), [SECOND]: join(genie, 'accounts', 'claude', SECOND) };
for (const dir of [workspace, stubDir, bin, runtime, folder[FIRST], folder[SECOND], join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
const stub = join(stubDir, 'claude.mjs');
copyFileSync(resolve('scripts/limit-hold-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
let binary = stub;
if (WIN) {
    writeFileSync(join(stubDir, 'node-path.txt'), process.execPath);
    writeFileSync(join(stubDir, 'stub-claude-cli-1067.mjs'), "import './claude.mjs';\n");
    binary = join(stubDir, 'claude.exe');
    const built = spawnSync(join(process.env.SystemRoot ?? 'C:/Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'), ['/nologo', '/target:exe', '/platform:x64', `/out:${binary}`, resolve('scripts', 'stub-cli-exe-1067.cs')], { encoding: 'utf8', windowsHide: true });
    if (built.status !== 0) throw new Error(`the stand-in was not built: ${built.stdout}${built.stderr}`);
}
/** Who is signed in where, and how slow each account's Claude Code is. */
const slow = (first, second) => {
    const one = (id, email, times) => ({ loggedIn: true, authMethod: 'claude.ai', email, subscriptionType: 'max', configDirectory: folder[id], used: 0.2, ...times });
    writeFileSync(join(stubDir, 'status.json'), JSON.stringify({ [folder[FIRST]]: one(FIRST, 'first@example.invalid', first), [folder[SECOND]]: one(SECOND, 'second@example.invalid', second) }));
};
slow({}, { initDelayMs: 14_000, answerDelayMs: 16_000 });
const codexStub = resolve('scripts/stub-codex.mjs');
chmodSync(codexStub, 0o755);
const REPLY = join(tmpdir(), 'genie-stub-codex-reply'), COMPACT = join(tmpdir(), 'genie-stub-codex-compact');
const LONG = 'A long thing to say, so the chat is longer than its window. '.repeat(14);
writeFileSync(REPLY, JSON.stringify({ owner: process.pid, text: `got it. ${LONG}` }));
const env = {
    ...process.env, HOME: root, USERPROFILE: root, APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), GENIE_HOME: genie,
    XDG_CONFIG_HOME: join(root, '.config'), XDG_DATA_HOME: join(root, '.local', 'share'), GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: binary, GENIE2_CODEX_BINARY: codexStub,
};
if (!WIN) {
    writeFileSync(join(bin, 'tailscale'), `#!/bin/sh
[ "$1" = status ] && echo '{"BackendState":"Running","Self":{"TailscaleIPs":["127.0.0.1"]},"CurrentTailnet":{"MagicDNSEnabled":false}}' && exit 0
exit 1
`);
    chmodSync(join(bin, 'tailscale'), 0o755);
    env.PATH = `${bin}:${process.env.PATH}`;
}
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[name];
execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', windowsHide: true });
seedWhatsNewSeen(genie);
const agents = JSON.parse(readFileSync(join(runtime, 'agents.json'), 'utf8')), atlas = agents.find((a) => a.name === 'atlas'), wren = agents.find((a) => a.name === 'wren');
const createdAt = new Date(Date.now() - 86_400_000).toISOString(), nobody = { name: null, email: null, plan: null };
const account = (id, label, email) => ({ id, provider: 'claude', legacy: false, label, labelEdited: true, home: join(root, '.claude'), identity: { name: null, email, plan: 'max' }, createdAt, configDir: folder[id], method: 'subscription' });
writeFileSync(join(runtime, 'accounts.json'), JSON.stringify({ version: 1, active: { claude: FIRST }, accounts: [
    { id: 'account_legacy_claude', provider: 'claude', legacy: true, label: 'Default', labelEdited: true, home: join(root, '.claude'), identity: nobody, createdAt },
    { id: 'account_legacy_codex', provider: 'codex', legacy: true, label: 'Account 1', labelEdited: false, home: join(root, '.codex'), identity: nobody, createdAt },
    account(FIRST, 'First', 'first@example.invalid'), account(SECOND, 'Second', 'second@example.invalid'),
] }, null, 2));
// The conversation is in the shared store, so it can move to the other account on its own thread.
mkdirSync(join(root, '.claude', 'projects', '-workspace'), { recursive: true });
writeFileSync(join(root, '.claude', 'projects', '-workspace', '5b0c6a1e-84d2-4c3f-9e7a-1089aaaa0001.jsonl'), `${JSON.stringify({ type: 'summary', sessionId: '5b0c6a1e-84d2-4c3f-9e7a-1089aaaa0001' })}\n`);

const out = openSync(log, 'a'), args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox'])];
if (!WIN && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '')) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
const app = spawn(require('electron'), args, { env, stdio: ['ignore', out, out], detached: !WIN });
let phoneApp = null, phone = null, p = null;
const hostPid = () => { try { return JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid ?? null; } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stop() {
    const host = hostPid();
    if (phoneApp?.pid) { try { process.kill(-phoneApp.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (WIN) return (await endOwnRun({ app, hostPid: host, since: BEGAN })).ok;
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        try { process.kill(-app.pid, signal); } catch { /* gone */ }
        if (host !== null && alive(host)) { try { process.kill(host, signal); } catch { /* gone */ } }
        await sleep(3_000);
    }
    return host === null || !alive(host);
}

const CHAT = (id) => `[data-chat="pinned"][data-chat-subject="${id}"]`, BOX = (id) => `${CHAT(id)} [data-chat-composer] [data-react-fancy-prompt-input]`;
const FIELD = (id) => `${BOX(id)} textarea, ${BOX(id)} [contenteditable="true"]`;
const COMPACTING = 'Compacting the conversation';
const press = (sel) => p.evaluate((s) => { const el = document.querySelector(s); if (!el || el.disabled) return false; el.scrollIntoView({ block: 'nearest' }); el.click(); return true; }, sel);
const has = (sel, words) => p.evaluate((s, w) => document.querySelector(s)?.textContent.includes(w) === true, sel, words);
const theme = (page, to) => page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
/** This state at both widths, light and dark, and on the phone when one is open and its chat shows the same. */
async function pictures(name, widths = [1440, 480], onPhone = true) {
    for (const width of widths) {
        await p.size(width, 900);
        for (const to of ['dark', 'light']) { await theme(p, to); await p.shot(join(OUT, `${OS}-${name}_${width}_${to}.png`)); }
    }
    await p.size(1440, 900); await theme(p, 'dark');
    if (phone && onPhone) for (const to of ['dark', 'light']) { await theme(phone, to); await phone.shot(join(OUT, `${OS}-${name}_phone_${to}.png`)); }
}
async function open(id) {
    await p.evaluate((a) => { window.location.hash = `#genie://agent/${a}?tab=stream`; return true; }, id);
    if (!(await until(() => p.evaluate((sel) => document.querySelector(sel) !== null, FIELD(id)), 60_000))) throw new Error('the chat has no composer');
}
async function send(id, text) {
    await p.evaluate((sel) => { document.querySelector(sel).focus(); return true; }, FIELD(id));
    await p.send('Input.insertText', { text });
    if (!(await until(() => press(`${BOX(id)} [data-react-fancy-prompt-input-send]`), 10_000))) throw new Error(`not sent: ${text.slice(0, 40)}`);
}
/** Ten times a second, in the page: what the chat's end says, and whether the answer is there. Each change is kept with its time. */
const watch = (id, message, answer) => p.evaluate((sel, mine, ends, compacting, agent) => {
    clearInterval(window.__watch);
    const seen = window.__seen = [], silence = window.__silence = [], stream = window.__stream = [];
    window.__watch = setInterval(() => {
        const queued = [...document.querySelectorAll('[data-stream]')].flatMap((el) => el.textContent.match(/Queued input (?:kept as an unsent draft|waits for the switch to [^·]*· sent then|waits · sent when the agent can take it|sent)/g) ?? []);
        if (JSON.stringify(stream.at(-1)) !== JSON.stringify(queued)) stream.push(queued);
        const c = document.querySelector(sel);
        const s = c?.querySelector('[data-chat-scroll]');
        if (!s || c.getBoundingClientRect().width === 0) return;
        const all = c.textContent, line = c.querySelector('[data-chat-activity]')?.dataset.chatActivity ?? null;
        const box = s.getBoundingClientRect(), first = [...s.querySelectorAll('[data-chat-message]')].find((m) => m.getBoundingClientRect().bottom > box.top + 1);
        const now = { sent: all.includes(mine), line: line || null, runs: all.includes(compacting), answered: all.includes(ends), twice: (line ?? '').startsWith('Switching') && /Restarting on|moving to/.test(all) };
        const key = JSON.stringify(now), last = seen.at(-1);
        const reading = first ? { id: first.dataset.chatMessage, top: Math.round(first.getBoundingClientRect().top - box.top) } : null;
        if (window.__reading && reading && (reading.id !== window.__reading.id || Math.abs(reading.top - window.__reading.top) > 2)) window.__moved ??= { from: window.__reading, to: reading, while: key };
        // Without words: what the host says of the agent then.
        if (now.sent && !now.answered && !now.runs && now.line === null && last?.key === key && performance.now() - last.from > 400 && silence.length < 3 && !(silence.at(-1)?.at > last.from)) {
            silence.push({ at: performance.now() });
            const said = silence.at(-1);
            void window.genieTest.agentDetail(agent).then((d) => { const { account, activeOut, running, starting, turnState, failure, limit, accountPaused, signedOut, keyRefused, overloadRetry, pendingApproval } = d?.session ?? {}; Object.assign(said, { none: !d?.session, account, activeOut, running, starting, turnState, failure, limit, accountPaused, signedOut, keyRefused, overloadRetry, pendingApproval, last: d?.rows?.slice(-4).map((x) => x.event) }); });
        }
        if (last?.key === key) last.to = performance.now(); else seen.push({ key, ...now, from: performance.now(), to: performance.now() });
    }, 100);
    return true;
}, CHAT(id), message, answer, COMPACTING, id);
const seen = () => p.evaluate(() => window.__seen.map(({ key: _key, from, to, ...now }) => ({ ...now, from: Math.round(from), ms: Math.round(to - from) })));
const answered = async (what, ms = 90_000) => { if (!(await until(async () => (await seen()).at(-1)?.answered === true, ms))) check(false, `${what}-the-answer-came`, await seen()); };
/** From the message to its answer: never without words (a third of a second for the first of them), and never two of them at once. */
async function told(what, wants) {
    const all = await seen(), silence = await p.evaluate(() => window.__silence);
    if (silence.length > 0) console.log(`${what}: without words while ${JSON.stringify(silence)}`);
    console.log(`${what}: ${all.map((s) => `${((s.from - all[0].from) / 1000).toFixed(1)} ${s.answered ? 'answered' : !s.sent ? 'not sent' : s.runs ? COMPACTING : s.line ?? 'NOTHING'}`).join(' > ')}`);
    const open = all.filter((s) => s.sent && !s.answered);
    const silent = open.filter((s) => s.line === null && !s.runs), says = [...new Set(open.map((s) => (s.runs ? COMPACTING : s.line)).filter(Boolean))];
    check(open.length > 0 && silent.every((s) => s.ms <= 300), `${what}-always-says-what-it-does`, { says, silent: silent.map((s) => s.ms) });
    check(wants.every((w) => says.some((s) => w.test(s))), `${what}-each-step-has-its-words`, { says, wants: wants.map(String) });
    check(!all.some((s) => s.twice || (s.runs && s.line !== null)), `${what}-the-words-stand-once`);
    check(all.at(-1)?.line === null && all.at(-1)?.runs === false, `${what}-and-nothing-once-it-has-answered`, all.at(-1));
}
/** What the Stream said of queued messages, from the message on: each change, in order. */
async function streamed(what) {
    const all = await p.evaluate(() => window.__stream), waits = (rows) => rows.filter((r) => r.includes(' waits '));
    console.log(`${what}: the Stream said ${JSON.stringify(all)}`);
    check(all.every((rows) => !rows.some((r) => r.includes('draft'))), `${what}-the-stream-calls-it-no-draft`, all);
    return { all, most: Math.max(0, ...all.map((rows) => waits(rows).length)), last: all.at(-1) ?? [] };
}
const state = (test, ms = 40_000) => until(async () => { const s = (await seen()).at(-1); return s !== undefined && !s.answered && test(s); }, ms, 100);
const compactFor = (text) => writeFileSync(COMPACT, JSON.stringify({ owner: process.pid, before: 8_000, ms: 24_000, after: 12_000, text }));
const stands = (id) => p.evaluate((sel) => {
    const s = document.querySelector(`${sel} [data-chat-scroll]`), box = s.getBoundingClientRect(), first = [...s.querySelectorAll('[data-chat-message]')].find((m) => m.getBoundingClientRect().bottom > box.top + 1);
    return { below: Math.round(s.scrollHeight - s.clientHeight - s.scrollTop), reading: { id: first.dataset.chatMessage, top: Math.round(first.getBoundingClientRect().top - box.top) } };
}, CHAT(id));

try {
    const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 120_000, 500);
    if (!target) throw new Error('the window never appeared on its debugger port');
    p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    await closeWhatsNew((e) => p.evaluate(e));

    // 1. Claude: a long chat, another account, a message.
    await open(atlas.id);
    for (let n = 1; n <= 4; n += 1) {
        await send(atlas.id, `Message ${n}. ${LONG}`);
        // Genie was still looking at its account when the first one was sent: it says so and keeps the words, and the person sends them again.
        if (n === 1 && await until(() => p.evaluate((sel) => (document.querySelector(sel)?.textContent ?? '').includes('Your message was not sent; send it now.'), CHAT(atlas.id)), 6_000)) { console.log('the first message was held while the agent started, and is sent again'); await press(`${BOX(atlas.id)} [data-react-fancy-prompt-input-send]`); }
        if (!(await until(() => has(CHAT(atlas.id), `got: Message ${n}.`), 60_000))) throw new Error(`message ${n} was not answered`);
    }
    await pictures('0-idle', [1440]);
    const POP = '[data-account-popover="claude"]';
    if (!(await p.evaluate((s) => document.querySelector(s) !== null, POP))) await press('[data-title-bar] [data-account-chip="claude"]');
    if (!(await until(() => press(`${POP} [data-account="${SECOND}"] [data-action="account-switch"]`), 40_000))) throw new Error('Second offers no Switch');
    await until(() => p.evaluate((s) => document.querySelector(s) !== null, `${POP} [data-accounts-pane="active"] [data-account="${SECOND}"]`), 20_000);
    await press('[data-title-bar] [data-account-chip="claude"]');
    await watch(atlas.id, 'Tell me where we are', 'got: Tell me where we are');
    await send(atlas.id, 'Tell me where we are');
    const moving = await state((s) => s.sent && /^(Switching to|Starting)/.test(s.line ?? ''));
    check(moving, '1a-it-says-that-it-switches', (await seen()).at(-1));
    // The row is written as the old process ends, which has up to half a minute for it.
    const named = await until(() => p.evaluate(() => window.__stream.at(-1)?.some((r) => r === 'Queued input waits for the switch to Second · sent then') === true), 40_000, 100);
    check(named, '1a-the-stream-says-that-it-waits-for-the-switch', await p.evaluate(() => window.__stream));
    if (moving) await pictures('1a-switching');
    if (await state((s) => s.line === 'Working')) await pictures('1b-working');
    await answered('1');
    await told('1', [/^Switching to Second$/, /^Working$/]);
    const inStream = await streamed('1');
    check(inStream.most === 1 && inStream.last.filter((r) => r.includes(' waits ')).length === 1 && inStream.last.at(-1) === 'Queued input sent', '1-the-stream-says-once-that-it-waits-and-then-that-it-was-sent', inStream);
    await sleep(1_000);
    await pictures('1c-answered', [1440]);

    // 2. Claude, stopped: a message starts it.
    await p.evaluate((id) => window.genieTest.stopAgent(id).then(() => true, (e) => String(e)), atlas.id);
    await sleep(3_000);
    await watch(atlas.id, 'And what is next', 'got: And what is next');
    await send(atlas.id, 'And what is next');
    if (await state((s) => s.sent && s.line === 'Working')) await pictures('2-started-and-working');
    await answered('2');
    await told('2', [/^Starting$/, /^Working$/]);
    await streamed('2');

    // 3. Codex compacts in the middle of a turn.
    await open(wren.id);
    for (let n = 1; n <= 4; n += 1) {
        const before = await p.evaluate((sel) => document.querySelectorAll(`${sel} [data-chat-message]`).length, CHAT(wren.id));
        await send(wren.id, `Message ${n}. ${LONG}`);
        if (!(await until(() => p.evaluate((sel, b) => document.querySelectorAll(`${sel} [data-chat-message]`).length >= b + 2, CHAT(wren.id), before), 90_000))) throw new Error(`wren did not answer message ${n}`);
        await sleep(1_000);
    }
    rmSync(REPLY, { force: true });
    if (!WIN) {
        const act = (action) => p.evaluate((a) => window.genieTest.features.act(a).then((d) => d.remote), action);
        await act({ kind: 'settings.set', key: 'remote_access', value: true });
        const url = await until(() => p.evaluate(() => window.genieTest.features.snapshot().then((d) => d.remote?.url ?? null)), 30_000), pin = (await act({ kind: 'remote.issuePin' })).pin?.code;
        if (!url || !pin) throw new Error('Genie does not listen for a phone');
        const main = join(root, 'phone.cjs'), phoneLog = openSync(join(OUT, 'phone.log'), 'a');
        writeFileSync(main, `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { new BrowserWindow({ width: 390, height: 844, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }).loadURL(process.env.PHONE_PAGE, { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' }); });`);
        phoneApp = spawn(require('electron'), [main, ...args.slice(2), `--remote-debugging-port=${PORT + 1}`, `--user-data-dir=${join(root, 'phone-data')}`], { env: { ...process.env, PHONE_PAGE: `${String(url).replace(/^ws/, 'http').replace(/[/]genie$/, '/mobile')}#pin=${pin}` }, stdio: ['ignore', phoneLog, phoneLog], detached: true });
        const page = await until(async () => (await (await fetch(`http://127.0.0.1:${PORT + 1}/json/list`)).json()).find((t) => t.type === 'page' && t.url.includes('/mobile')), 60_000);
        if (!page) throw new Error('the phone never opened its page');
        if (!(await until(() => press('[data-action="allow-pair"]'), 30_000))) throw new Error('nobody could let the phone in');
        phone = await Page.connect(page.webSocketDebuggerUrl);
        await phone.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
        const there = await until(() => phone.evaluate((sel) => { const b = document.querySelector(sel); if (!b) return false; b.click(); return true; }, `[data-mobile-agent="${wren.id}"]`), 30_000)
            && await until(() => phone.evaluate(() => document.querySelector('[data-mobile-panel="chat"]') !== null), 20_000);
        check(there, '6a-the-chat-is-on-the-phone');
    }
    const phoneSays = () => (phone ? phone.evaluate((c) => { const t = document.querySelector('[data-mobile-panel="chat"]')?.textContent ?? ''; return { line: document.querySelector('[data-mobile-panel="chat"] [data-chat-activity]')?.dataset.chatActivity ?? null, runs: t.includes(c) }; }, COMPACTING) : null);
    compactFor('Done with the first part.');
    await watch(wren.id, 'Go on with the first part', 'Done with the first part.');
    await send(wren.id, 'Go on with the first part');
    if (await state((s) => s.runs)) {
        await sleep(1_000);
        const there = await phoneSays();
        if (there) check(there.runs && !there.line, '6b-the-phone-says-once-that-it-compacts', there);
        await pictures('3a-compacting');
    }
    if (await state((s) => !s.runs && s.line === 'Working' )) await pictures('3b-compacted-and-working', [1440]);
    await answered('3');
    await told('3', [/^Working$/, /^Compacting the conversation$/]);
    check(await has(CHAT(wren.id), 'Compacted the context'), '3-the-line-became-the-finished-one');
    await sleep(1_000);
    await pictures('3c-answered', [1440]);

    // 4. The person reads further up while the last line changes.
    compactFor('Done with the second part.');
    await watch(wren.id, 'Go on with the second part', 'Done with the second part.');
    await send(wren.id, 'Go on with the second part');
    await state((s) => s.sent && s.line === 'Working');
    await sleep(1_000);
    const middle = await p.evaluate((sel) => { const b = document.querySelector(`${sel} [data-chat-scroll]`).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, CHAT(wren.id));
    await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...middle, button: 'none' });
    await p.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...middle, deltaX: 0, deltaY: -700 });
    await sleep(1_500);
    const up = await stands(wren.id);
    check(up.below > 300 && (await seen()).at(-1)?.line === 'Working', '4-CONTROL-scrolled-up-before-it-compacts', up);
    await p.evaluate((reading) => { window.__moved = undefined; window.__reading = reading; return true; }, up.reading);
    await p.shot(join(OUT, `${OS}-4a-reading-while-it-works_1440_dark.png`));
    if (await state((s) => s.runs)) await p.shot(join(OUT, `${OS}-4b-reading-while-it-compacts_1440_dark.png`));
    await answered('4');
    await sleep(1_500);
    await p.shot(join(OUT, `${OS}-4c-reading-when-it-has-answered_1440_dark.png`));
    const moved = await p.evaluate(() => { const m = window.__moved ?? null; window.__reading = undefined; return m; });
    check(moved === null, '4-nothing-of-what-is-read-moves', moved ?? '');
    await told('4', [/^Working$/, /^Compacting the conversation$/]);

    // 5. Where no chat line is in view: the Dashboard, and the agent's own page.
    compactFor('Done with the third part.');
    await watch(wren.id, 'Go on with the third part', 'Done with the third part.');
    await send(wren.id, 'Go on with the third part');
    await state((s) => s.runs);
    await p.evaluate(() => { window.location.hash = '#genie://dashboard'; return true; });
    const said = await until(() => p.evaluate(() => { const main = [...document.querySelectorAll('main, [data-surface="dashboard"]')].map((e) => e.textContent).join(' '); return main.includes('Compacting'); }), 10_000);
    await pictures('5a-dashboard', [1440], false);
    // At 480 the open chat lies over the board: shut, as a person does who wants to see it.
    await p.size(480, 900);
    check(Boolean(await until(() => press('[aria-label="Close chat"]'), 10_000)), '5b-CONTROL-the-chat-is-shut');
    await sleep(1_000);
    await pictures('5a-dashboard-chat-shut', [480], false);
    check(Boolean(said), '5a-the-dashboard-says-that-it-compacts');
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { console.log(JSON.stringify(await seen())); } catch { /* none */ }
    try { await p?.shot(join(OUT, '99-at-the-failure.png')); await phone?.shot(join(OUT, '99-phone-at-the-failure.png')); } catch { /* gone */ }
} finally {
    p?.close(); phone?.close();
    check(await stop(), 'z-everything-started-is-ended');
    for (const marker of [REPLY, COMPACT]) rmSync(marker, { force: true });
    if (failures.length > 0) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### chat-activity=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
