#!/usr/bin/env node
/**
 * WHAT AN AGENT'S HELPERS ARE DOING, ABOVE THE MESSAGE BOX (Tynn #1426), in the real app and on its phone page. TEST MACHINE only
 * (Linux, under scripts/with-test-keyring.sh); the agents are scripts/helpers-stub-claude.mjs, whose every frame this script writes.
 *
 *   node scripts/helpers-cdp.mjs <out-dir> [number]        (`number`: only 0, a minute)
 *
 *   0. "N in the background" (Tynn #1624): one helper that is in a command is 1, in the agent's bar, the chat, the Dashboard and the Shells tab.
 *   1. No helper: nothing is drawn. 2. Five at work. 3. One waits for a command it started. 4. A click opens one's own steps.
 *   5. Folded: it stays so when the page is changed and when a helper is added; another agent's is its own.
 *   6. Twelve, one of them failed, in a low window: the list scrolls, the box and some of the chat stay in view.
 *   7. The same on a phone, also a low one. 8. After ten quiet minutes the finished one's result is in the chat; its whole report opens.
 *
 * Out: a chat of 520 x 800 and a phone of 390 x 844, light and dark; the window at 1440 and 1024; proof.json. Exit 0 all passed.
 */
import { callFunction } from './cdp-call.mjs';
import { mainWindow } from './cdp-main-window.mjs';
import { closeWhatsNew, seedSettings } from './cdp-whats-new.mjs';
import { waitForPageProbe } from './page-probe-cdp.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this launches Electron; a test machine only'); process.exit(2); }
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..'), OUT = resolve(process.argv[2] ?? join(ROOT, 'ci-out', 'helpers')), PORT = 9531;
const AGENTS = { builder: `agent_${'a'.repeat(32)}`, planner: `agent_${'b'.repeat(32)}`, sorter: `agent_${'c'.repeat(32)}` };
const require = createRequire(import.meta.url), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'helpers-')), home = join(root, 'home'), runtime = join(home, '.genie', 'runtime'), workspace = join(root, 'sample-project'), bin = join(root, 'bin'), temp = join(root, 'tmp');
for (const folder of [runtime, workspace, bin, temp]) mkdirSync(folder, { recursive: true });
writeFileSync(join(workspace, 'project.json'), JSON.stringify({ name: 'sample-project' }));
writeFileSync(join(runtime, 'workspaces.json'), JSON.stringify([{ id: 'sample', path: workspace }]));
writeFileSync(join(runtime, 'agents.json'), JSON.stringify(Object.entries(AGENTS).map(([name, id]) => ({ id, workspaceId: 'sample', provider: 'claude', name, instructions: null, threadId: null, createdAt: new Date().toISOString(), lastUsedAt: null, mode: 'auto', accessScope: 'none' }))));
seedSettings(join(home, '.genie'), { theme: 'dark', default_agent: 'claude' });
const stub = join(root, 'helpers-stub-claude.mjs');
copyFileSync(join(ROOT, 'scripts', 'helpers-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
writeFileSync(join(bin, 'tailscale'), `#!/bin/sh
[ "$1" = status ] && echo '{"BackendState":"Running","Self":{"TailscaleIPs":["127.0.0.1"]},"CurrentTailnet":{"MagicDNSEnabled":false}}' && exit 0
exit 1
`);
chmodSync(join(bin, 'tailscale'), 0o755);

const proof = { checks: [] };
const check = (name, ok, detail) => { proof.checks.push({ name, ok: Boolean(ok), detail }); say(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ` ${JSON.stringify(detail)}`}`); return Boolean(ok); };
async function until(ms, read) {
    const end = Date.now() + ms;
    for (;;) { let value = null; try { value = await read(); } catch { /* not there yet */ } if (value) return value; if (Date.now() > end) return null; await sleep(200); }
}
class Cdp {
    #socket; #next = 1; #pending = new Map();
    static async connect(url) {
        const cdp = new Cdp();
        cdp.#socket = new WebSocket(url);
        cdp.#socket.addEventListener('message', (event) => { const frame = JSON.parse(event.data), done = cdp.#pending.get(frame.id); if (typeof done === 'function') { cdp.#pending.delete(frame.id); done(frame); } });
        await new Promise((ok, no) => { cdp.#socket.addEventListener('open', ok, { once: true }); cdp.#socket.addEventListener('error', () => no(new Error('CDP socket error')), { once: true }); });
        return cdp;
    }
    send(method, params = {}) {
        const id = this.#next++;
        return new Promise((ok, no) => {
            const timer = setTimeout(() => { this.#pending.delete(id); no(new Error(`no answer to ${method}`)); }, 30_000);
            this.#pending.set(id, (frame) => { clearTimeout(timer); ok(frame); });
            this.#socket.send(JSON.stringify({ id, method, params }));
        });
    }
    async evaluate(expression, ...args) {
        const frame = typeof expression === 'function' ? await callFunction((m, p) => this.send(m, p), expression, args) : await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
        if (frame.error) throw new Error(`CDP error: ${JSON.stringify(frame.error)}`);
        if (frame.result?.exceptionDetails) throw new Error(`page threw: ${frame.result.exceptionDetails.exception?.description ?? 'unknown'}`);
        return frame.result?.result?.value;
    }
}
let app = null, phoneApp = null, desk = null, phone = null, cdp = null;
async function finish(code) {
    let host = null;
    try { host = JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid; } catch { /* none */ }
    try { writeFileSync(join(OUT, 'genie-host.log'), readFileSync(join(home, '.genie', 'logs', 'genie-host.log'))); } catch { /* none */ }
    for (const child of [phoneApp, app]) if (child?.pid) { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } }
    for (const line of (spawnSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8' }).stdout ?? '').split('\n')) {
        const pid = Number(line.trim().split(' ')[0]);
        if (pid > 0 && pid !== process.pid && (pid === host || line.includes(root))) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
    }
    writeFileSync(join(OUT, 'proof.json'), `${JSON.stringify(proof, null, 2)}\n`);
    say(code === 0 ? 'ALL PROVEN' : `NOT PROVEN: ${proof.checks.filter((c) => !c.ok).map((c) => c.name).join('; ')}`);
    process.exit(code);
}
setTimeout(() => { check('the run ends within 25 minutes', false); void finish(1); }, 1_500_000).unref();

const ev = (expression, ...args) => cdp.evaluate(expression, ...args);
const there = (selector, ms = 20_000) => until(ms, () => ev((sel) => document.querySelector(sel) !== null, selector));
const textOf = (selector) => ev((sel) => document.querySelector(sel)?.textContent ?? null, selector);
const says = (selector, want, ms = 20_000) => until(ms, async () => (await textOf(selector))?.includes(want));
const goTo = (route) => ev((to) => { window.location.hash = `#${to}`; return true; }, route);
/** A real press in the middle of it, once nothing lies on top of it. */
async function press(selector) {
    const at = await until(20_000, () => ev((sel) => {
        const b = document.querySelector(sel);
        if (!b || b.disabled) return null;
        b.scrollIntoView({ block: 'nearest' });
        const r = b.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
        return b.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
    }, selector));
    if (!at) { say(`NOTE nothing to press: ${selector}`); return false; }
    for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1, button: 'none' });
    return true;
}
const theme = (to) => ev((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
async function shot(name, clip) {
    await sleep(700);
    const taken = await cdp.send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    if (!taken.result?.data) throw new Error(`${name}: no image came back`);
    writeFileSync(join(OUT, `${name}.png`), Buffer.from(taken.result.data, 'base64'));
    say(`SCREENSHOT ${name}.png`);
}
const both = async (name, clip) => { for (const to of ['light', 'dark']) { await theme(to); await shot(`${name}_${to}`, clip); } };
const size = async (width, height, more = {}) => { await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false, ...more }); await sleep(700); };
const CHAT = '[data-chat="pinned"]';
const chatBox = () => ev((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; }, CHAT);
/** The mockup's size: a chat of 520 x 800. */
async function chatShots(name) {
    await size(1440, 900);
    const now = await chatBox();
    await size(1440, 900 + Math.round(800 - now.height));
    const box = await chatBox();
    check(`${name}: the chat is 520 x 800`, Math.round(box.width) === 520 && Math.round(box.height) === 800, box);
    await both(`${name}_chat-520`, box);
}
async function windowShots(name) { for (const [width, height] of [[1440, 900], [1024, 768]]) { await size(width, height); await both(`${name}_window-${width}`); } await size(1440, 900); }

/** What is in view: the panel, its list, the box and how much of the chat, all inside the window. */
const measures = (scroller, composer) => ev((s, c) => {
    const at = (sel) => { const r = document.querySelector(sel)?.getBoundingClientRect(); return r ? { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) } : null; };
    const list = document.querySelector('[data-helpers-list]');
    return { panel: at('[data-chat-helpers]'), chat: at(s), box: at(c), window: { width: innerWidth, height: innerHeight }, wide: document.documentElement.scrollWidth, list: list ? { shown: list.clientHeight, whole: list.scrollHeight, across: list.scrollWidth - list.clientWidth } : null };
}, scroller, composer);
const roomy = (m, chatAtLeast) => Boolean(m.panel && m.chat && m.box) && m.box.bottom <= m.window.height && m.box.top >= m.panel.bottom - 1 && m.chat.bottom - m.chat.top >= chatAtLeast && m.wide <= m.window.width && (m.list === null || m.list.across <= 0);
/** The last line can be reached inside the list. */
const lastSeen = () => ev(() => {
    const rows = [...document.querySelectorAll('[data-helper]')], last = rows.at(-1), list = document.querySelector('[data-helpers-list]');
    list.scrollTop = list.scrollHeight;
    const r = last.getBoundingClientRect(), l = list.getBoundingClientRect(), is = r.top >= l.top - 1 && r.bottom <= l.bottom + 6;
    list.scrollTop = 0;
    return is;
});

// ── what an agent's CLI says ──
const write = (name, ...frames) => appendFileSync(join(root, `frames-${name}`), frames.flat().map((f) => `${JSON.stringify(f)}\n`).join(''));
const usage = { input_tokens: 10, output_tokens: 20 };
let n = 0;
const event = (e) => ({ type: 'stream_event', parent_tool_use_id: null, event: e });
/** One message. The agent's own arrives in parts before it stands whole, as the CLI sends it (without them it is not shown); a helper's comes whole. */
function message(content, parent = null) {
    const id = `msg_${++n}`, whole = { type: 'assistant', parent_tool_use_id: parent, message: { id, model: 'claude-opus-5-5', content, usage } };
    if (parent !== null) return [whole];
    const parts = content.flatMap((b, index) => [
        event({ type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : { ...b, input: {} } }),
        event({ type: 'content_block_delta', index, delta: b.type === 'text' ? { type: 'text_delta', text: b.text } : { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } }),
        event({ type: 'content_block_stop', index }),
    ]);
    const stop_reason = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
    return [event({ type: 'message_start', message: { id, usage } }), ...parts, event({ type: 'message_delta', delta: { stop_reason }, usage }), event({ type: 'message_stop' }), whole];
}
const words = (text) => message([{ type: 'text', text }]);
const call = (id, tool, input, parent = null) => message([{ type: 'tool_use', id, name: tool, input }], parent);
const result = (id, content, parent = null) => ({ type: 'user', parent_tool_use_id: parent, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content }] } });
const live = { builder: new Map(), planner: new Map(), sorter: new Map() };
const list = (who) => ({ type: 'system', subtype: 'background_tasks_changed', tasks: [...live[who]].map(([task_id, t]) => ({ task_id, ...t })) });
function begin(who, id, on) {
    live[who].set(id, { task_type: 'local_agent', description: on });
    write(who, call(`toolu_${id}`, 'Agent', { description: on, prompt: `${on}. Say in the end what you did.`, run_in_background: true }), result(`toolu_${id}`, 'It works in the background.'), { type: 'system', subtype: 'task_started', task_id: id, tool_use_id: `toolu_${id}`, task_type: 'local_agent', description: on }, list(who));
}
const step = (who, id, tool, input) => { const c = `toolu_${id}_${++n}`; write(who, call(c, tool, input, `toolu_${id}`), result(c, 'ok', `toolu_${id}`)); };
function command(who, id) {
    const c = `toolu_${id}_own`;
    live[who].set(`${id}-own`, { task_type: 'local_bash', description: 'Run the tests' });
    write(who, call(c, 'Bash', { command: 'npm test', description: 'Run the tests', run_in_background: true }, `toolu_${id}`), result(c, 'It runs.', `toolu_${id}`), { type: 'system', subtype: 'task_started', task_id: `${id}-own`, tool_use_id: c, task_type: 'local_bash', description: 'Run the tests' }, list(who));
}
function finishHelper(who, id, status, summary) { live[who].delete(id); write(who, { type: 'system', subtype: 'task_notification', task_id: id, tool_use_id: `toolu_${id}`, status, summary }, list(who)); }

const PARTS = [
    ['h1', 'Find out why start-up takes four seconds and make it faster', 'Bash', { command: 'npm run measure', description: 'Ran the start-up test again' }],
    ['h2', 'Check every link in the help pages and repair the broken ones', 'Edit', { file_path: join(workspace, 'help.md'), old_string: 'a', new_string: 'b' }],
    ['h3', 'Take new screenshots of the settings pages, light and dark', 'mcp__playwright__browser_navigate', { url: 'http://127.0.0.1/' }],
    ['h4', 'Go through last week’s reports and put the copies together', 'Read', { file_path: join(workspace, 'reports.md') }],
    ['h5', 'Write the release notes from what was merged since the last version', 'Grep', { pattern: 'merged' }],
];
const REPORT = `Eleven reports were copies of four others and are put together now. Three new ones are left to look at.

## What was put together

${Array.from({ length: 11 }, (_, i) => `- Report ${i + 1} is now part of report ${20 + (i % 4)}, with its pictures and its date.`).join('\n')}

## What is left

1. The window opens on the wrong screen after a restart.
2. A long name is cut in the list.
3. The sound plays twice.`;

try {
    const env = { ...process.env, HOME: home, USERPROFILE: home, GENIE_HOME: join(home, '.genie'), XDG_CONFIG_HOME: join(home, '.config'), XDG_DATA_HOME: join(home, '.local', 'share'), TMPDIR: temp, GENIE_PAGE_PROBE: '1', GENIE2_CLAUDE_BINARY: stub, PATH: `${bin}${delimiter}${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ''}` };
    const log = openSync(join(OUT, 'electron.log'), 'a');
    app = spawn(require('electron'), ['.', '--no-sandbox', '--password-store=basic', `--remote-debugging-port=${PORT}`, `--user-data-dir=${join(root, 'user-data')}`], { cwd: ROOT, env, stdio: ['ignore', log, log], detached: true });
    const page = await until(90_000, async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()));
    if (!page) throw new Error('the window never appeared on its debugger port');
    desk = cdp = await Cdp.connect(page.webSocketDebuggerUrl);
    await waitForPageProbe(cdp);
    await size(1440, 900);
    if (!await there('[data-surface="dashboard"]', 60_000)) throw new Error('the Dashboard never came');
    await closeWhatsNew((expression) => ev(...[].concat(expression)), { log: say });
    // The width a person drags the chat to, read at the next load.
    await ev(() => { localStorage.setItem('genie.chat.width', '520'); location.reload(); return true; });
    await sleep(2_000);
    await waitForPageProbe(cdp);

    for (const [name, id] of Object.entries(AGENTS)) {
        const r = await ev((a) => window.genieTest.agents.restart(a, 'graceful').then((x) => JSON.stringify(x)), id);
        const went = await until(60_000, () => ev((a, t) => window.genieTest.prompt(a, t).then((x) => x?.ok === true), id, name === 'builder' ? 'Get the next version ready: faster start-up, the broken links, new screenshots, and sort last week’s reports. (builder-work)' : `Go through all the pages. (${name}-work)`));
        check(`${name} is at work`, went, r);
    }
    say('0. the number');
    write('sorter', words('One helper sorts the reports.'));
    begin('sorter', 's1', 'Sort the reports of last week');
    // It waits for this one: not in the live set, which is the background's.
    write('sorter', call('toolu_s1_own', 'Bash', { command: 'npm run sort', description: 'Sort them by date' }, 'toolu_s1'), { type: 'system', subtype: 'task_started', task_id: 's1-own', tool_use_id: 'toolu_s1_own', parent_task_id: 's1', task_type: 'local_bash', description: 'Sort them by date', is_backgrounded: false },
        { type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn', num_turns: 1, result: 'One helper sorts the reports.', usage });
    await goTo(`genie://agent/${AGENTS.sorter}?tab=stream`);
    const said = (selector) => ev((sel) => [...(document.querySelector(sel)?.textContent ?? '').matchAll(/([0-9]+) in the background/g)].map((m) => m[1]), selector);
    const BAR = '[data-surface="agent"] [data-pill]', one = async (selector) => (await until(20_000, async () => (await said(selector)).length > 0)) && (await said(selector)).every((x) => x === '1');
    check('0a. the agent’s bar says 1', await one(BAR), await textOf(BAR));
    check('0b. and so does the chat', await one(CHAT), await said(CHAT));
    await windowShots('0-one-in-the-background');
    await goTo(`genie://agent/${AGENTS.sorter}?tab=shells`);
    check('0c. the Shells tab lists both, and marks the one it waits for', await there('[data-shell="s1-own"] [data-shell-waited-for]') && await there('[data-agent-shells="1"] [data-shell="s1"]') && await ev(() => document.querySelector('[data-shells-count]')?.dataset.shellsCount === '1'), await textOf('[data-agent-shells]'));
    await windowShots('0-shells');
    await goTo('genie://dashboard');
    check('0d. the Dashboard says 1', await there('[data-surface="dashboard"]') && await one('[data-surface="dashboard"]'), await said('[data-surface="dashboard"]'));
    await windowShots('0-dashboard');
    if (process.argv[3] === 'number') await finish(proof.checks.every((c) => c.ok) ? 0 : 1);

    say('1. none');
    write('builder', words('I look at what there is to do first.'));
    await goTo(`genie://agent/${AGENTS.builder}?tab=stream`);
    check('1a. the agent’s words are in the chat, and no panel', await says(CHAT, 'I look at what there is', 40_000) && await ev(() => document.querySelector('[data-chat-helpers]') === null));
    await chatShots('4-none');

    say('2. five at work');
    write('builder', words('I split this into five parts, one helper each. I’ll come back to you when they are done or when I need a decision.'));
    for (const [id, on] of PARTS) begin('builder', id, on);
    for (const [id, , tool, input] of PARTS) step('builder', id, tool, input);
    check('2a. the panel counts five', await says('[data-helpers-count]', '5 helpers at work'), await textOf('[data-helpers-count]'));
    check('2b. each says what it did last, in words', await says('[data-helper="h5"]', 'Searched the project') && await says('[data-helper="h3"]', 'Opened a page in the browser') && await says('[data-helper="h4"]', 'Read a file'), await textOf('[data-helpers-list]'));
    check('2c. all five are in view, with no scrollbar', await ev(() => { const l = document.querySelector('[data-helpers-list]'); return l.scrollHeight <= l.clientHeight; }), await measures('[data-chat-scroll]', '[data-chat-composer]'));
    await chatShots('1-five-at-work');
    await windowShots('1-five-at-work');

    say('3. one waits');
    command('builder', 'h1');
    finishHelper('builder', 'h1', 'completed', 'I wait for the tests.');
    check('3a. it says what it waits for', await says('[data-helper="h1"]', 'Waits for a command it started') && await says('[data-helpers-count]', '5 helpers · 4 at work, 1 waits'), await textOf('[data-chat-helpers]'));
    await chatShots('2-one-waits');

    say('4. one finishes; its result comes after ten quiet minutes. Meanwhile, one is opened');
    finishHelper('builder', 'h4', 'completed', REPORT);
    const finishedAt = Date.now();
    check('4a. it is said in the panel at once', await says('[data-helper="h4"]', 'Finished · Eleven reports were copies'), await textOf('[data-helper="h4"]'));
    check('4a2. on one line, cut, beside those at work', await ev(() => document.querySelectorAll('[data-helper-mark="works"]').length >= 2 && [...document.querySelectorAll('[data-helper="h4"] span[title]')].every((s) => s.scrollWidth > s.clientWidth && s.clientHeight <= 18)));
    await chatShots('2-one-finished-its-result-at-once');
    check('4b. a click opens one on its own steps', await press('[data-helper="h2"]') && await says('[data-helper-work="h2"]', 'Check every link'), await textOf('[data-helper-work]'));
    const own = await ev(() => [...document.querySelectorAll('[data-surface="agent"] [data-stream-row]')].map((r) => r.textContent));
    check('4c. and only its own', own.length === 1 && own.some((t) => t.includes('help.md')) && (await textOf('[data-helper-work]')).includes('1 step') && !own.some((t) => t.includes('reports.md')), own);
    await windowShots('5-its-steps');
    check('4d. back to all the work', await press('[data-action="leave-helper"]') && await until(10_000, () => ev(() => document.querySelector('[data-helper-work]') === null && document.querySelectorAll('[data-surface="agent"] [data-stream-row]').length > 5)));

    say('5. folded');
    check('5a. one line', await press('[data-action="fold-helpers"]') && await until(5_000, () => ev(() => document.querySelector('[data-helpers-list]') === null)));
    await chatShots('6-folded');
    begin('builder', 'h6', 'Look for words that are spelled wrong');
    check('5b. one more is counted, and it stays folded', await says('[data-helpers-count]', '6 helpers') && await ev(() => document.querySelector('[data-helpers-list]') === null), await textOf('[data-helpers-count]'));
    await goTo('genie://dashboard');
    await there('[data-surface="dashboard"]');
    // The chat stays open beside every page: only another agent's takes its place, and then the fold is read again.
    await goTo(`genie://agent/${AGENTS.planner}?tab=changes`);
    await there(`[data-chat-subject="${AGENTS.planner}"]`);
    await goTo(`genie://agent/${AGENTS.builder}?tab=changes`);
    await there(`[data-chat-subject="${AGENTS.builder}"]`);
    check('5c. and after another page and another agent', await says('[data-helpers-count]', '6 helpers') && await ev(() => document.querySelector('[data-helpers-list]') === null));

    say('6. twelve');
    write('planner', words('Each part of the pages has a helper.'));
    const LONG = ['pages of the settings and of everything they open', 'pictures of the help, in both colours', 'lists with more than a hundred lines in them', 'names that are longer than their place'];
    for (let i = 1; i <= 12; i += 1) { begin('planner', `p${i}`, `Part ${i}: go through the ${LONG[i % 4]} and write down what is wrong`); step('planner', `p${i}`, i % 2 ? 'Read' : 'Grep', i % 2 ? { file_path: join(workspace, 'a.md') } : { pattern: 'a' }); }
    // So its row says a time.
    await sleep(4_000);
    finishHelper('planner', 'p3', 'failed', 'The pages did not open.');
    await goTo(`genie://agent/${AGENTS.planner}?tab=stream`);
    check('6a. another agent’s panel is open though this one is folded', await there('[data-helpers-list]') && await until(20_000, () => ev(() => document.querySelectorAll('[data-helper]').length === 12)));
    check('6b. a failure is said', await says('[data-helper="p3"]', '· The pages did not open.'), await textOf('[data-helper="p3"]'));
    await chatShots('7-twelve');
    for (const [name, width, height] of [['1280x560', 1280, 560], ['1024x480', 1024, 480]]) {
        await size(width, height);
        const m = await measures('[data-chat-scroll]', '[data-chat-composer]');
        check(`6c. in a window of ${name} the box is whole and some of the chat is there`, roomy(m, 80) && m.list.whole > m.list.shown, m);
        check(`6d. the last can be reached there (${name})`, await lastSeen());
        await both(`7-twelve_low-window-${name}`);
    }
    await size(1440, 900);
    check('6e. a failure is in the chat after a minute, and has left the panel', await there('[data-helper-end="failed"]', 90_000) && await ev(() => document.querySelector('[data-helper="p3"]') === null), await textOf('[data-helper-end="failed"]'));
    await chatShots('8-a-failure-in-the-chat-and-gone-from-the-panel');
    begin('planner', 'p13', 'Part 13: read all of it once more');

    say('7. a phone');
    const remote = (action) => ev((a) => window.genieTest.features.act(a).then((d) => d.remote), action);
    await remote({ kind: 'settings.set', key: 'remote_access', value: true });
    const listening = await until(30_000, () => ev(() => window.genieTest.features.snapshot().then((d) => d.remote?.url ?? null)));
    const pin = (await remote({ kind: 'remote.issuePin' })).pin?.code;
    if (!listening || !pin) throw new Error('Genie does not listen for a phone');
    const main = join(root, 'phone.cjs'), log2 = openSync(join(OUT, 'phone.log'), 'a');
    writeFileSync(main, `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { new BrowserWindow({ width: 390, height: 844, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }).loadURL(process.env.PHONE_PAGE, { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' }); });`);
    phoneApp = spawn(require('electron'), [main, '--no-sandbox', `--remote-debugging-port=${PORT + 1}`, `--user-data-dir=${join(root, 'phone-data')}`], { env: { ...process.env, PHONE_PAGE: `${String(listening).replace(/^ws/, 'http').replace(/[/]genie$/, '/mobile')}#pin=${pin}` }, stdio: ['ignore', log2, log2], detached: true });
    const target = await until(60_000, async () => (await (await fetch(`http://127.0.0.1:${PORT + 1}/json/list`)).json()).find((t) => t.type === 'page' && t.url.includes('/mobile')));
    if (!target) throw new Error('the phone never opened its page');
    check('7a. the person lets the phone in', await until(30_000, () => ev(() => { const b = document.querySelector('[data-action="allow-pair"]'); if (!b || b.disabled) return false; b.click(); return true; })));
    phone = cdp = await Cdp.connect(target.webSocketDebuggerUrl);
    await cdp.send('Runtime.enable');
    const PHONE_CHAT = '[data-mobile-panel="chat"]', PHONE_BOX = '[data-mobile-composer]';
    const onPhone = (height = 844) => size(390, height, { deviceScaleFactor: 2, mobile: true });
    await onPhone();
    check('7b. the same twelve', await press(`[data-mobile-agent="${AGENTS.planner}"]`) && await until(20_000, () => ev(() => document.querySelectorAll('[data-helper]').length === 12)));
    for (const height of [844, 560]) {
        await onPhone(height);
        const m = await measures(PHONE_CHAT, PHONE_BOX);
        check(`7c. on a phone ${height} high the box is whole and some of the chat is there`, roomy(m, 80) && m.list.whole > m.list.shown, m);
        check(`7d. the last can be reached there (${height})`, await lastSeen());
        await both(`7-twelve_phone-390x${height}`);
    }
    await onPhone();
    await press('[data-action="back"]');
    check('7e. the other agent’s', await press(`[data-mobile-agent="${AGENTS.builder}"]`) && await says('[data-helpers-count]', '6 helpers'));
    check('7f. a finished one says the start of its report there, on one line, beside those at work', await says('[data-helper="h4"]', 'Finished · Eleven reports were copies', 5_000) && await ev(() => document.querySelectorAll('[data-helper-mark="works"]').length >= 2 && [...document.querySelectorAll('[data-helper="h4"] span[title]')].every((s) => s.scrollWidth > s.clientWidth && s.clientHeight <= 18)), await textOf('[data-chat-helpers]'));
    await both('2-one-finished-its-result-at-once_phone-390');

    say('8. ten quiet minutes');
    cdp = desk;
    await goTo(`genie://agent/${AGENTS.builder}?tab=stream`);
    await press('[data-action="fold-helpers"]');
    check('8a. not before', Date.now() - finishedAt < 590_000 && await ev(() => document.querySelector('[data-helper-end]') === null), { after: Math.round((Date.now() - finishedAt) / 1000) });
    check('8b. its result is in the chat once, and it has left the panel', await there('[data-helper-end="finished"]', 660_000) && await ev(() => document.querySelectorAll('[data-helper-end]').length === 1 && document.querySelector('[data-helper="h4"]') === null), await textOf('[data-helper-end]'));
    await chatShots('3-one-has-just-finished');
    check('8c. its report opens whole', await press('[data-action="open-helper-report"]') && await says('[data-helper-work="h4"]', 'The sound plays twice.'), (await textOf('[data-helper-work]'))?.slice(0, 200));
    await windowShots('9-its-report');
    cdp = phone;
    check('8d. on the phone too', await there('[data-helper-end="finished"]'));
    await both('3-one-has-just-finished_phone-390');
    check('8e. and opens there', await press('[data-action="open-helper-report"]') && await says('[data-mobile-panel="work"] [data-helper-work="h4"]', 'The sound plays twice.'));
    const m = await ev(() => ({ wide: document.documentElement.scrollWidth, window: innerWidth }));
    check('8f. nothing is wider than the phone', m.wide <= m.window, m);
    await both('9-its-report_phone-390');
    await finish(proof.checks.every((c) => c.ok) ? 0 : 1);
} catch (error) {
    check('the run went to its end', false, error instanceof Error ? error.stack ?? error.message : String(error));
    try { await shot('failed'); } catch { /* no window */ }
    await finish(1);
}
