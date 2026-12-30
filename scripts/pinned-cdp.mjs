#!/usr/bin/env node
/**
 * WHAT IS PINNED FOR THE PERSON (Tynn #1611), in the real app, agents through Genie's own MCP server:
 *
 *   1. Nothing is pinned: the Pinned tab says how something gets there.
 *   2. Two agents of two workspaces pin a text and a to-do while the person is on another page; back on the Dashboard they are counted,
 *      apart from what needs the person, and read whole. The person pins a chat message with one click.
 *   3. What is not an agent's own it can neither change nor take off. A text it changed after the person read it is marked.
 *   4. With the tab open, nothing in the list moves when a pin comes, nor when one is ticked; Undo brings it back.
 *   5. One its agent takes off stays, and says so.
 *   6. Genie and its host are ended at once and started again: all of it is as it was, and the message is still known as pinned.
 *   7. Eleven of one agent, and a hundred and one messages: refused in words, nothing dropped; the list scrolls by itself.
 *
 *   node scripts/pinned-cdp.mjs [out-dir]     test machines only
 *
 * A picture of each state, dark and light. `### pinned <check>=PASS|FAIL`, then `### pinned=`.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { callFunction } from './cdp-call.mjs';
import { movesInWords, readStill, watchStill } from './cdp-still.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, gone, hostPid, killHard, launch, makeHome, sleep, until, WIN } from './crash-cdp-lib.mjs';
import { endOwnRun } from './end-own-tree.mjs';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; test machines only'); process.exit(2); }

const BEGAN = Date.now(), OS = WIN ? 'windows' : 'linux';
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'pinned'));
const PORT = 9529, INSPECT = 9509;
mkdirSync(OUT, { recursive: true });
const failures = [];
const check = (ok, name, detail = '') => { console.log(`### pinned ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${(typeof detail === 'string' ? detail : JSON.stringify(detail)).split('\n').join(' ').slice(0, 900)}`}`); if (!ok) failures.push(name); return Boolean(ok); };

const h = makeHome('pinned');
const SPACES = { shop: 'storefront', billing: 'billing-api' };
const AGENTS = { atlas: { id: `agent_${'a1b2c3d4'.repeat(4)}`, workspaceId: 'shop' }, wren: { id: `agent_${'b1c2d3e4'.repeat(4)}`, workspaceId: 'billing' } };
const folders = Object.fromEntries(Object.keys(SPACES).map((id) => [id, join(h.root, id)]));
for (const [id, at] of Object.entries(folders)) {
    mkdirSync(at, { recursive: true });
    writeFileSync(join(at, 'project.json'), `${JSON.stringify({ name: SPACES[id] })}\n`);
    execFileSync('git', ['init', '-q'], { cwd: at, windowsHide: true, stdio: 'ignore' });
}
const runtime = join(h.genie, 'runtime'), PINS = join(runtime, 'pins.json');
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify(Object.entries(folders).map(([id, path]) => ({ id, path }))));
writeFileSync(join(runtime, 'agents.json'), JSON.stringify(Object.entries(AGENTS).map(([name, a]) => ({ ...a, name, provider: WIN ? 'claude' : 'codex', instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'manual', accessScope: 'self' }))));
writeFileSync(join(runtime, 'settings.json'), JSON.stringify({ theme: 'dark' }));
chmodSync(join(ROOT, 'scripts', 'stub-codex.mjs'), 0o755);
h.env = { ...h.env, GENIE2_CLAUDE_BINARY: join(ROOT, 'scripts', 'stub-claude-review.mjs') };
/** Where a started stand-in writes the servers it was given, and what it answers a turn with. */
const RECORD = join(tmpdir(), 'genie-stub-codex-record-servers'), REPLY = join(tmpdir(), 'genie-stub-codex-reply');
rmSync(RECORD, { force: true });

const ANSWERS = '**1. Can the new checkout ship on Friday?**\nYes. All tests pass and the payment provider has approved the account.\n\n**2. Do old carts survive the change?**\nYes, for 30 days. After that a cart opens empty, and the customer is told why.\n\n**3. What does it cost each month?**\n\n| | now | after |\n|---|---|---|\n| Hosting | $40 | $46 |\n| Payments | 1.4 % | 1.4 % |\n\nStill open: refunds older than 90 days. The provider answers on Monday.';
const TODO = { kind: 'todo', title: 'Switch on the live payments', steps: ['Open the [payment dashboard](https://pay.example.com/live) and sign in.', 'Press **Activate live payments**.', 'Copy the store number it shows, and write it to me in this chat.'] };
const BOARD = '[data-surface="dashboard"]', TAB = '[data-dashboard-tab="pinned"]', LIST = '[data-pins-list]';

let app = null, cdp = null, finishing = false;
const page = async (fn, ...args) => {
    const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
    if (f.error || f.result.exceptionDetails) throw new Error(JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400));
    return f.result.result.value;
};
const p = { evaluate: page };
const size = (width, height) => cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
const shot = async (name) => { await sleep(500); const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${OS}-${name}.png`), Buffer.from(r.result.data, 'base64')); };
const theme = async (to) => { await page((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to); await sleep(300); };
const both = async (name) => { await shot(`${name}-dark`); await theme('light'); await shot(`${name}-light`); await theme('dark'); };
const there = (selector) => page((s) => document.querySelector(s) !== null, selector);
const textOf = (selector) => page((s) => document.querySelector(s)?.textContent.trim() ?? null, selector);
const attr = (selector, name) => page((s, n) => document.querySelector(s)?.getAttribute(n) ?? null, selector, name);
/** As a person presses: with the mouse, on what lies there. */
async function press(selector) {
    const at = await until(() => page((s) => {
        const e = document.querySelector(s);
        if (!e || e.disabled) return null;
        e.scrollIntoView({ block: 'nearest' });
        const b = e.getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2, hit = document.elementFromPoint(x, y);
        return b.width > 0 && hit !== null && e.contains(hit) ? { x, y } : null;
    }, selector), 15_000, 150);
    if (!at) return false;
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
    return true;
}
const goTo = (route) => page((to) => { window.location.hash = `#${to}`; return true; }, route);
const rows = () => page((l) => [...document.querySelectorAll(`${l} [data-pin]`)].map((b) => ({ id: b.getAttribute('data-pin'), title: b.querySelector('[data-pin-title]').textContent, from: b.querySelector('[data-pin-from]').textContent.trim(), mark: b.querySelector('[data-pin-mark]')?.textContent ?? null, off: b.hasAttribute('data-pin-off') })), LIST);
const rowNamed = async (title) => (await rows()).find((r) => r.title === title) ?? null;
const open = async (title) => { const r = await rowNamed(title); if (!r || !(await press(`${LIST} [data-pin="${r.id}"]`))) return false; return Boolean(await until(() => page((id) => document.querySelector('[data-pin-reader]')?.getAttribute('data-pin-reader') === id, r.id), 5_000, 100)); };
/** Does anything of the list, the tabs or the page's head move while `happens`? */
async function stands(name, happens) {
    await watchStill(p, { tab: [`${BOARD} [data-dashboard-tab]`, 'data-dashboard-tab'], pin: [`${LIST} [data-pin]`, 'data-pin'], reader: ['[data-pin-reader]', 'data-surface'] }, BOARD);
    await sleep(500);
    const came = await happens();
    await sleep(1_200);
    const seen = await readStill(p), words = movesInWords(seen.moves);
    check(came === true, `${name}-CONTROL-it-happened`, came === true ? '' : came);
    check(seen.things >= 4 && words === '', name, words === '' ? { stood: seen.things } : words);
}

/** Genie's MCP server as one agent has it: with the key that agent was started with. */
function doorOf(name, server) {
    let session = null, calls = 0;
    const post = async (body) => {
        const r = await fetch(server.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...server.headers, Authorization: `Bearer ${server.bearer}`, ...(session ? { 'Mcp-Session-Id': session } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
        const answer = await r.text(), line = answer.split('\n').find((l) => l.startsWith('data:'));
        session ??= r.headers.get('mcp-session-id');
        try { return JSON.parse(line ? line.slice(5) : answer); } catch { return null; }
    };
    return async (args) => {
        if (calls === 0) {
            await post({ jsonrpc: '2.0', id: ++calls, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } } });
            await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
        }
        const answer = await post({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name: 'pin', arguments: args } }), said = answer?.result?.content?.[0]?.text;
        if (typeof said !== 'string') throw new Error(`${name}: pin gave no answer: ${JSON.stringify(answer).slice(0, 200)}`);
        return JSON.parse(said);
    };
}
async function start(label) {
    app = launch(h, { port: PORT, inspect: INSPECT, label });
    ({ cdp } = await attach({ port: PORT, inspect: INSPECT, label }));
    await size(1440, 900);
    // A window behind another one is not looked at, and marks nothing seen: this one is in front.
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await closeWhatsNew((e) => cdp.evaluate(e));
    for (const [id, path] of Object.entries(folders)) await page((ws, at) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: ws, workspacePath: at }).then(() => true), id, path);
}
async function endAtOnce() {
    const host = hostPid(h), was = app;
    app = null;
    for (const pid of [was?.child?.pid, host].filter((x) => Number.isInteger(x))) { killHard(pid); await gone(pid, 15_000); }
    if (WIN) await endOwnRun({ app: was?.child ?? null, hostPid: host, since: BEGAN });
    await sleep(2_000);
    return host === null ? false : await gone(host, 5_000);
}
async function finish() {
    if (finishing) return;
    finishing = true;
    for (const f of [RECORD, REPLY]) rmSync(f, { force: true });
    const host = hostPid(h);
    if (WIN) { const ended = await endOwnRun({ app: app?.child ?? null, hostPid: host, since: BEGAN }); check(ended.ok, 'z-everything-started-is-ended', ended.ok ? '' : ended.words); }
    else for (const pid of [app?.child?.pid, host].filter((x) => Number.isInteger(x))) { killHard(pid); if (!(await gone(pid, 10_000))) check(false, 'z-everything-started-is-ended', pid); }
    for (const [from, to] of [[h.hostLog, 'genie-host.log'], [h.lifecycle, 'lifecycle.log']]) { try { if (existsSync(from)) copyFileSync(from, join(OUT, to)); } catch { /* held */ } }
    console.log(`### pinned=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
    process.exit(failures.length === 0 ? 0 : 1);
}
setTimeout(() => { check(false, 'the-9-min-cap'); void finish(); }, 9 * 60_000).unref();

try {
    await start('first');
    const pin = {};
    for (const [name, a] of Object.entries(AGENTS)) {
        writeFileSync(RECORD, '');
        await page((id) => window.genieTest.agents.restart(id, 'graceful').then(() => true), a.id);
        const server = await until(() => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).servers?.genie).find((s) => s?.enabled && s.bearer), 60_000, 200);
        if (!server) throw new Error(`${name} was not given Genie's MCP server`);
        pin[name] = doorOf(name, server);
    }

    // 1. NOTHING PINNED
    await goTo('genie://dashboard');
    check(await press(`${BOARD} ${TAB}`) && await until(() => there('[data-pinned="empty"]'), 10_000, 100), '1-an-empty-tab-says-how-something-gets-here', await textOf('[data-pinned="empty"]') ?? 'none');
    check(!(await there('[data-pins-badge]')) && !(await there('[data-pins-count]')), '1b-and-nothing-is-counted');
    await both('1-empty');

    // 2. PINNED WHILE THE PERSON IS ELSEWHERE
    // While this one is there, the stand-in ends each turn without a word.
    rmSync(RECORD, { force: true });
    writeFileSync(REPLY, JSON.stringify({ owner: process.pid, text: 'The staging copy runs at `https://store.example.com`. The test login is in the README, under **Staging**.' }));
    await page((id) => window.genieTest.prompt(id, 'Where can I look at the new checkout?').then(() => true), AGENTS.atlas.id);
    await goTo('genie://settings');
    const info = await pin.atlas({ action: 'add', kind: 'info', title: 'Answers to your three questions', text: ANSWERS });
    const todo = await pin.wren({ action: 'add', ...TODO });
    check(info.ok === true && todo.ok === true, '2-two-agents-pinned', { info, todo });
    check(await until(async () => (await attr('[data-pins-badge]', 'data-pins-badge')) === '2', 10_000, 100), '2b-the-sidebar-counts-them-on-every-page', await attr('[data-pins-badge]', 'data-pins-badge'));
    await goTo('genie://dashboard');
    await until(() => there(`${BOARD} [data-pins-count="2"]`), 10_000, 100);
    check(await there(`${BOARD} [data-pins-fresh]`) && (await attr('[data-deck-badge]', 'data-deck-badge')) === null, '2c-the-tab-has-its-own-count-and-nothing-needs-the-person');
    // The person's own pin, from the chat beside the Dashboard.
    await until(() => press(`${BOARD} [data-dashboard-table] [role="row"][data-agent="${AGENTS.atlas.id}"]`), 20_000, 300);
    const SAID = '[data-chat-message][data-who="agent"] [data-pin-message]';
    check(await until(() => there(SAID), 40_000, 300), '2d-each-message-has-a-pin');
    check(await press(SAID) && await until(async () => (await attr(SAID, 'aria-pressed')) === 'true', 5_000, 50), '2e-one-click-pins-a-message', await attr(SAID, 'aria-pressed'));
    let looks = null;
    await until(async () => { looks = await page((s) => { const svg = document.querySelector(`${s} svg`), probe = document.body.appendChild(document.createElement('i')); probe.style.color = 'var(--violet-400)'; const want = getComputedStyle(probe).color; probe.remove(); return { want, is: svg && getComputedStyle(svg).color }; }, SAID); return looks.is === looks.want; }, 3_000, 100);
    check(looks.is === looks.want, '2e2-and-a-pinned-one-has-the-accent', looks);
    await press(`${BOARD} ${TAB}`);
    await until(async () => (await rows()).length === 3, 10_000, 100);
    const three = await rows();
    check(three.length === 3 && three[2].title === 'Answers to your three questions' && three[1].from.startsWith('wren · billing-api · ') && three[2].from.startsWith('atlas · storefront · '), '2f-each-says-its-agent-and-workspace', three);
    await open('Answers to your three questions');
    const whole = await page(() => { const r = document.querySelector('[data-pin-reader]'), t = r.querySelector('table'); return { cells: t?.querySelectorAll('td').length ?? 0, last: r.textContent.includes('The provider answers on Monday.'), wide: r.scrollWidth <= r.clientWidth + 1, page: document.documentElement.scrollWidth <= window.innerWidth }; });
    check(whole.cells === 6 && whole.last && whole.wide && whole.page, '2g-the-text-is-shown-whole', whole);
    await both('2-open');
    await open(TODO.title);
    check((await page(() => [...document.querySelectorAll('[data-pin-reader] ol > li')].length)) === 3 && (await textOf('[data-action="pin-off"]')) === 'Done', '2h-a-to-do-has-its-numbered-steps-and-done');
    await both('2-todo');

    // 3. EACH ITS OWN
    const others = await pin.wren({ action: 'change', id: info.pin.id, title: 'Mine now' }), taken = await pin.wren({ action: 'remove', id: info.pin.id });
    check(others.ok === false && taken.ok === false && (await rowNamed('Answers to your three questions'))?.mark === null, '3-another-agents-pin-is-not-to-be-changed-or-taken-off', { others, taken });
    await pin.atlas({ action: 'change', id: info.pin.id, text: ANSWERS.replace('for 30 days', 'for 60 days') });
    check(await until(async () => (await rowNamed('Answers to your three questions'))?.mark === 'changed', 10_000, 100), '3b-one-changed-after-it-was-read-says-so', await rows());
    await shot('3-changed-in-the-list-dark');
    await open('Answers to your three questions');
    check((await textOf('[data-pin-says="changed"]'))?.startsWith('atlas changed this') && (await textOf('[data-pin-text]')).includes('for 60 days'), '3c-and-over-the-text', await textOf('[data-pin-says]'));
    await both('3-changed');

    // 4. NOTHING MOVES
    await stands('4-nothing-moves-when-a-pin-comes', async () => { const r = await pin.wren({ action: 'add', kind: 'info', title: 'The invoice run is over', text: 'All 214 went out.' }); return r.ok === true && await until(async () => (await rows()).length === 4, 10_000, 100) ? true : r; });
    await open(TODO.title);
    await stands('4b-nothing-moves-when-a-to-do-is-ticked', async () => await press('[data-action="pin-off"]') && await until(() => there('[data-pin-gone]'), 5_000, 50) ? true : 'not ticked');
    check((await textOf('[data-pin-gone]')) === 'Done' && (await rowNamed(TODO.title))?.off === true, '4c-it-says-done-with-undo-beside-it', await textOf('[data-pin-reader]'));
    await both('4-done');
    check(await press('[data-action="pin-back"]') && await until(async () => (await rowNamed(TODO.title))?.off === false, 5_000, 50), '4d-undo-brings-it-back');

    // 5. ITS AGENT TAKES ONE OFF
    await pin.wren({ action: 'remove', id: todo.pin.id });
    check(await until(async () => (await rowNamed(TODO.title))?.mark === 'taken off', 10_000, 100) && (await textOf('[data-pin-says="withdrawn"]'))?.startsWith('wren took this off'), '5-one-its-agent-takes-off-stays-and-says-so', await rows());
    await both('5-taken-off-by-its-agent');
    const before = (await rows()).map((r) => [r.id, r.title, r.from]).sort();

    // 6. ALL OF IT ENDED AT ONCE, AND STARTED AGAIN
    check(await endAtOnce(), '6-CONTROL-the-host-was-ended');
    await start('second');
    await goTo('genie://dashboard');
    await until(() => press(`${BOARD} ${TAB}`), 30_000, 300);
    await until(async () => (await rows()).length >= 4, 20_000, 200);
    check(JSON.stringify((await rows()).map((r) => [r.id, r.title, r.from]).sort()) === JSON.stringify(before), '6b-after-a-restart-all-is-as-it-was', { before, now: await rows() });
    await press(`${BOARD} [data-dashboard-tab="agents"]`);
    await until(() => press(`${BOARD} [data-dashboard-controls] [data-dashboard-filter="stopped"]`), 15_000, 300);
    await until(() => press(`${BOARD} [data-dashboard-table] [role="row"][data-agent="${AGENTS.atlas.id}"]`), 20_000, 300);
    check(await until(async () => (await attr(SAID, 'aria-pressed')) === 'true', 40_000, 300), '6c-and-the-message-is-still-known-as-pinned', await attr(SAID, 'aria-pressed'));
    await shot('6-after-a-restart-dark');

    // 7. FULL
    await endAtOnce();
    const kept = JSON.parse(readFileSync(PINS, 'utf8')), at = Date.now() - 3_600_000;
    const from = { agentId: AGENTS.atlas.id, agentName: 'atlas', workspaceId: 'shop', workspaceName: 'storefront' };
    // The person's own message is not among the hundred: what is pressed is one more.
    const messages = Array.from({ length: 100 }, (_, i) => ({ id: `pin_m${i}`, kind: 'message', title: `Note ${i + 1} from the checkout work, with a longer first line than fits here`, text: `Note ${i + 1} from the checkout work, with a longer first line than fits here`, who: 'agent', from: 'atlas', ...from, at: at - i * 60_000, pinnedAt: at - i * 60_000, rev: 1, seen: 1 }));
    writeFileSync(PINS, JSON.stringify({ v: 1, pins: [...kept.pins.filter((x) => x.kind !== 'message'), ...messages] }));
    await start('third');
    writeFileSync(RECORD, '');
    await page((id) => window.genieTest.agents.restart(id, 'graceful').then(() => true), AGENTS.atlas.id);
    const again = await until(() => readFileSync(RECORD, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).servers?.genie).find((s) => s?.enabled && s.bearer), 60_000, 200);
    const atlas = doorOf('atlas', again);
    let last = null;
    for (let i = 0; i < 9; i += 1) last = await atlas({ action: 'add', kind: 'info', title: `Report ${i + 1}`, text: `Report number ${i + 1}.` });
    const no = await atlas({ action: 'add', kind: 'info', title: 'One too many', text: 'x' });
    check(last?.ok === true && no.ok === false && /10 pins/.test(no.error) && /nothing was dropped/.test(no.error) && (await atlas({ action: 'list' })).pins.length === 10, '7-an-agents-eleventh-is-refused-in-words-and-nothing-is-dropped', { last: last?.ok, no });
    await goTo('genie://dashboard');
    await until(() => press(`${BOARD} ${TAB}`), 30_000, 300);
    // Ten of atlas's, wren's two and the hundred.
    await until(async () => (await rows()).length === 112, 20_000, 200);
    const many = await page((l, board) => { const e = document.querySelector(l), m = document.querySelector(board).closest('main'), tabs = document.querySelector(`${board} [data-dashboard-top]`).getBoundingClientRect().top; e.scrollTop = e.scrollHeight; const end = [...e.querySelectorAll('[data-pin]')].at(-1).getBoundingClientRect(); return { rows: e.querySelectorAll('[data-pin]').length, scrolls: e.scrollHeight > e.clientHeight, page: m.scrollHeight - m.clientHeight, tabsStood: document.querySelector(`${board} [data-dashboard-top]`).getBoundingClientRect().top === tabs, lastSeen: end.bottom <= window.innerHeight + 1 }; }, LIST, BOARD);
    check(many.rows === 112 && many.scrolls && many.page <= 1 && many.tabsStood && many.lastSeen, '7b-many-scroll-in-their-own-list', many);
    await page((l) => { document.querySelector(l).scrollTop = 0; return true; }, LIST);
    await both('7-many');
    await until(() => press(`${BOARD} [data-dashboard-tab="agents"]`), 10_000, 300);
    await until(() => press(`${BOARD} [data-dashboard-table] [role="row"][data-agent="${AGENTS.atlas.id}"]`), 20_000, 300);
    await until(() => there(SAID), 40_000, 300);
    await press(SAID);
    const REFUSED = '[data-action-refused="pin.message"]';
    check(await until(async () => /^100 messages are pinned.*Nothing was dropped.*Take one off/.test((await textOf(REFUSED)) ?? ''), 10_000, 100) && (await attr(SAID, 'aria-pressed')) === 'false', '7c-one-message-too-many-is-refused-at-its-button', await textOf(REFUSED));
    await both('7-limit-reached');
    await press(`${REFUSED} [data-action="refusal-dismiss"]`);

    // A SMALLER WINDOW: the tab beside the chat.
    await press(`${BOARD} ${TAB}`);
    await size(1050, 800);
    await sleep(800);
    const small = await page(() => { const box = document.querySelector('[data-pinned]')?.getBoundingClientRect(), list = document.querySelector('[data-pins-list]')?.getBoundingClientRect(), r = document.querySelector('[data-pin-reader]')?.getBoundingClientRect(); return box && list && r ? { width: Math.round(box.width), stacked: r.top >= list.bottom - 1, reader: Math.round(r.height), inside: r.right <= box.right + 1 && r.bottom <= window.innerHeight + 1 && document.documentElement.scrollWidth <= window.innerWidth } : null; });
    check(small !== null && small.reader > 150 && small.inside, '8-in-a-smaller-window-the-list-and-the-text-both-have-room', small);
    await both('8-smaller-window');
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { await shot('99-at-the-failure'); } catch { /* gone */ }
}
await finish();
