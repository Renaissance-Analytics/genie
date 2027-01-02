#!/usr/bin/env node
/**
 * AN AGENT'S BACKGROUND WORK COMES BACK AFTER A RESTART (Tynn #1119), with the published Claude Code and a real model. A Linux test
 * machine only, one whose job asked for the Claude API (claude=1).
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/bring-back-cdp.mjs [out-dir]
 *
 *   1  CONTROL: a helper with a wait of its own, a wait of the agent and two scheduled jobs (one of them for once) run: seen as processes
 *   2  Restart is pressed and a message typed at once: it waits, with the reason, and the waits are dead
 *   3  the helper, its wait and the agent's wait run again, asked for once, the chat has the one line, and only then the message is answered
 *   4  the scheduled jobs are there once each, and Genie asked for none of them
 *   5  Genie is quit whole and started again: the same comes back, with nobody typing anything
 *   6  a message sent while the agent answers Genie: it stands in the chat as the person's, says what it waits for, and is answered after it
 * Exit 0 all proven, 1 not, 2 not a machine for it.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, check, cleanQuit, failures, gone, hostPid, killHard, launch, makeHome, readOr, sleep, step, until, whyOf } from './crash-cdp-lib.mjs';
import { TOKEN_FILE, installClaude, writeRealClaude } from './real-claude.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' || process.platform !== 'linux' || !existsSync(TOKEN_FILE)) {
    console.error('bring-back-cdp asks a real model through the real app: a Linux test machine whose job asked for the Claude API (claude=1)');
    process.exit(2);
}
const OUT = resolve(process.argv[2] ?? 'ci-out/bring-back-1119'), PORT = 9541, INSPECT = 9542;
mkdirSync(OUT, { recursive: true });
const LINE = /Started again after the restart|Nothing that ran in the background/;

const h = makeHome('bring-back');
for (const name of Object.keys(h.env)) if (/^(ANTHROPIC|CLAUDE)_/i.test(name)) delete h.env[name];
// Each waits for a file that never comes; the name on its command line says whose it is.
writeFileSync(join(h.ws, 'wait-for.sh'), 'while [ ! -e "$1" ]; do sleep 1; done\n');
writeFileSync(join(h.ws, 'steps.sh'), 'for n in $(seq 1 600); do echo "$n" >> "$1"; sleep 1; done\n');
/** The pids of the shells that run `script` with `word`. The model writes either with its folder before it at times. */
const waits = (script, word) => readdirSync('/proc').filter((n) => /^[0-9]+$/.test(n)).filter((pid) => {
    const args = readOr(`/proc/${pid}/cmdline`).split(String.fromCharCode(0));
    return args[0] === 'bash' && [script, word].every((w, i) => args[i + 1] === w || args[i + 1]?.endsWith(`/${w}`));
}).map(Number);
/** The processes of the Claude Code this run installed. */
const claudes = () => readdirSync('/proc').filter((n) => /^[0-9]+$/.test(n)).filter((pid) => readOr(`/proc/${pid}/cmdline`).split(String.fromCharCode(0)).some((a) => a.startsWith(join(h.root, 'cli')))).map(Number);
const signal = (pids, name) => { for (const pid of pids) try { process.kill(pid, name); } catch { /* it ended */ } };
const MAIN = 'flag-of-the-agent', HELPER = 'flag-of-the-helper';

let app = null, cdp = null, inspector = null, code = 1;
try {
    step('0', 'the published Claude Code, installed for this run only');
    const program = installClaude(join(h.root, 'cli'));
    console.log(`  ${spawnSync(program, ['--version'], { env: h.env, encoding: 'utf8', timeout: 60_000 }).stdout.trim()}`);
    h.env.GENIE2_CLAUDE_BINARY = writeRealClaude({ file: join(h.root, 'claude'), program });

    const inPage = async (fn, ...args) => {
        const f = await callFunction((method, params) => cdp.send(method, params), fn, args);
        if (f.error || f.result.exceptionDetails) throw new Error(`the page: ${JSON.stringify(f.error ?? f.result.exceptionDetails).slice(0, 400)}`);
        return f.result.result.value;
    };
    const open = async (label) => {
        app = launch(h, { port: PORT, inspect: INSPECT, label });
        ({ cdp, inspector } = await attach({ port: PORT, inspect: INSPECT, label }));
        await closeWhatsNew((expression) => cdp.evaluate(expression));
        await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    };
    const shot = async (name) => { const s = await cdp.send('Page.captureScreenshot', { format: 'png' }); writeFileSync(join(OUT, `${name}.png`), Buffer.from(s.result.data, 'base64')); console.log(`  picture ${name}.png`); };
    const press = async (selector) => {
        const at = await until(() => inPage((sel) => {
            const el = document.querySelector(sel);
            if (!el || el.disabled) return null;
            const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);
            return hit && (hit === el || el.contains(hit)) ? { x, y } : null;
        }, selector), 30_000, 100);
        if (!at) throw new Error(`${selector} could not be pressed`);
        for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, ...at, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
    };
    /** Restart stands in the agent's menu while it runs (Tynn #1664). */
    const restart = async () => { await press('[data-surface="agent"] [data-action="agent-more"]'); await sleep(300); await press('[role="menuitem"]:has([data-menu-item="restart"])'); };
    const BOX = '[data-chat="pinned"] [data-chat-composer]';
    const say = async (text) => { await press(`${BOX} textarea, ${BOX} [contenteditable="true"]`); await cdp.send('Input.insertText', { text }); await press(`${BOX} [data-react-fancy-prompt-input-send]`); };
    const said = () => inPage(() => [...document.querySelectorAll('[data-chat="pinned"] [data-chat-message][data-who="agent"]')].map((e) => e.innerText));
    const chat = () => inPage(() => document.querySelector('[data-chat="pinned"]')?.innerText ?? '');
    const lines = async () => (await chat()).split('\n').filter((l) => LINE.test(l));

    /** The list above the message box, and what the chat says has ended: a helper that runs again is in the first, once, and not in the second. */
    const helpers = () => inPage(() => ({ list: [...document.querySelectorAll('[data-chat-helpers] [data-helper-mark]')].map((e) => e.dataset.helperMark), ended: document.querySelectorAll('[data-chat="pinned"] [data-helper-end]').length }));
    const oneAtWork = async () => { const h = await until(async () => { const now = await helpers(); return now.list.length === 1 && ['works', 'waits'].includes(now.list[0]) ? now : null; }, 30_000) ?? await helpers(); return [h.list.length === 1 && ['works', 'waits'].includes(h.list[0]) && h.ended === 0, JSON.stringify(h)]; };

    /** Whether the line says what the machine shows. The helper itself decides whether its own command is still needed. The line waits a
     * minute for that and no longer: then it says "not yet", and the helper must really start it after. One that had reported
     * before the restart (`reported`: Genie's request says so) was no longer at work: the line counts its command, not the helper. */
    const says = async (line, word, reported = false) => {
        if (typeof line !== 'string' || line.includes('1 helper') === reported) return false;
        const one = reported ? '' : '1 helper, ', part = line.includes(`${one}1 of 2 background commands`);
        if (line.includes('(its helper has not started it yet)')) return part && Boolean(await until(() => waits('wait-for.sh', word)[0], 120_000));
        return waits('wait-for.sh', word).length > 0 ? line.includes(`${one}2 background commands`) : part && /Not started again: .+ [(].+[)][.]/.test(line);
    };

    step('1', 'an agent with work in the background');
    await open('first');
    const workspace = (await cdp.evaluate('window.genieTest.snapshot()')).workspaces[0].id;
    const added = await inPage((ws) => window.genieTest.addAgent(ws, { name: 'atlas', purpose: 'Watches builds.', provider: 'claude' }), workspace);
    if (!check(added?.ok === true, '1a. an agent on Claude Code is added', added?.reason)) throw new Error('no agent');
    await inPage((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, added.id);
    const soon = new Date(Date.now() + 90 * 60_000);
    await say([
        'Do exactly these steps, each with the tool it names, and then stop. This is a test of background work.',
        `1. Bash with run_in_background true: bash wait-for.sh ${MAIN}`,
        `2. Agent with run_in_background true, description "helper of the build", prompt: "First one Bash call with run_in_background true: bash wait-for.sh ${HELPER} . Then one Bash call in the foreground with timeout 600000: bash steps.sh helper.steps . Then reply DONE."`,
        '3. CronCreate, recurring true, cron "7 3 * * *", prompt "say nothing one".',
        `4. CronCreate, recurring false, cron "${soon.getMinutes()} ${soon.getHours()} ${soon.getDate()} ${soon.getMonth() + 1} *", prompt "say nothing two".`,
        'Then reply with the word READY.',
    ].join('\n'));
    const [mainFirst, helperFirst] = [await until(() => waits('wait-for.sh', MAIN)[0], 120_000), await until(() => waits('wait-for.sh', HELPER)[0], 120_000)];
    if (!check(Boolean(mainFirst && helperFirst), '1b. CONTROL: the agent’s wait and the helper’s own wait are processes of this machine', `${mainFirst} ${helperFirst}`)) console.log(`  why: ${await whyOf(cdp, added.id)}`);
    check(await until(async () => ((await said()).some((t) => t.includes('READY')) ? true : null), 120_000) === true, '1c. and its turn is over');
    await sleep(3_000);
    check((await oneAtWork())[0], '1d. CONTROL: the helper is in the list above the message box', JSON.stringify(await helpers()));
    await shot('01-work-in-the-background');

    step('2', 'Restart, and a message at once');
    await restart();
    await say('What is 17 times 23? Answer with the number only, and use no tools.');
    // While its old process ends the message is refused and stays in the box, as at any Restart: pressed again until it is taken.
    const sentAt = Date.now(), inBox = () => inPage((sel) => { const b = document.querySelector(sel); return b?.value ?? b?.innerText ?? ''; }, `${BOX} textarea, ${BOX} [contenteditable="true"]`);
    let refused = 0, firstSaid = null;
    const waiting = await until(async () => {
        const now = await chat();
        if (now.includes('its background work is started again first')) return true;
        if (now.includes('is still stopping') && (await inBox()).includes('17 times 23')) { firstSaid ??= Date.now() - sentAt; refused += 1; await press(`${BOX} [data-react-fancy-prompt-input-send]`); await sleep(400); }
        return null;
    }, 60_000, 100);
    console.log(`  refused while the old process ended: ${refused} times${firstSaid === null ? '' : `, first said ${firstSaid} ms after Send`}`);
    await shot('02-the-message-waits');
    check(waiting === true, '2a. the message waits, and says for what', waiting ? '' : (await chat()).slice(-400));
    check(await gone(mainFirst, 5_000) !== false && !waits('wait-for.sh', MAIN).includes(mainFirst) && !waits('wait-for.sh', HELPER).includes(helperFirst), '2b. both waits ended with the old process');

    step('3', 'it comes back');
    const again = [await until(() => waits('wait-for.sh', MAIN)[0], 150_000), await until(() => waits('wait-for.sh', HELPER)[0], 150_000)];
    check(again.every(Boolean), '3a. both waits run again', again.join(' '));
    const line = await until(async () => (await lines())[0] ?? null, 150_000);
    /** Genie's requests: each one line, closed, with its whole text in it. */
    const requests = () => inPage(() => [...document.querySelectorAll('[data-chat="pinned"] [data-chat-carried]')].map((e) => ({ line: e.querySelector('summary').innerText.trim(), open: e.open, whole: e.querySelector('pre').textContent })));
    const hadReported = async () => (await requests()).at(-1)?.whole.includes('(it had finished, but its command below had not)') === true;
    check(await says(line, HELPER, await hadReported()), '3b. the chat says so in one line', String(line));
    check(await until(async () => ((await said()).some((t) => /(^|[^0-9])391([^0-9]|$)/.test(t)) ? true : null), 120_000) === true, '3c. then the message is answered', JSON.stringify(await said()).slice(-400));
    check(waits('wait-for.sh', MAIN).length === 1 && waits('wait-for.sh', HELPER).length === 1, '3d. each once');
    const doubted = async () => (await requests()).filter((r) => r.whole.includes('Genie sees no sign')).length;
    check(await doubted() === 0, '3e. and it was asked once');
    const [asked] = await requests();
    check(asked?.line === 'Genie asked atlas to start its background work again' && asked.open === false && asked.whole.includes('Resume each one now') && !(await chat()).includes('Resume each one now'), '3f. the request is one closed line in the chat, with its whole text inside', JSON.stringify(asked ?? null).slice(0, 300));
    const [listed, how] = await oneAtWork();
    check(listed, '3h. the helper is in the list once, at work, and the chat says of none that it ended', how);
    await sleep(1_000);
    await shot('03-it-came-back');
    await press('[data-chat="pinned"] [data-chat-carried] summary');
    check(await until(async () => ((await chat()).includes('Resume each one now') ? true : null), 5_000) === true, '3g. a click opens it');
    await shot('03b-the-request-opened');
    await press('[data-chat="pinned"] [data-chat-carried] summary');

    // How the new process began, for the time Genie leaves it: each row of its first turn, from its start on.
    const began = await inPage((id) => window.genieTest.agentDetail(id).then((d) => {
        const rows = d?.rows ?? [], at = rows.findLastIndex((r) => r.event.kind === 'run');
        return at < 0 ? [] : rows.slice(at, at + 25).map((r) => `${r.at - rows[at].at} ms ${r.event.kind} ${String(r.event.message ?? r.event.by ?? '').slice(0, 60)} ${r.event.task ? `${r.event.task.event} ${r.event.task.status ?? ''}` : ''}`);
    }), added.id);
    for (const l of began) console.log(`  began: ${l}`);

    step('4', 'the scheduled jobs');
    await say('Call CronList now. Then reply with one line for each job it lists: the word JOB, then its cron expression.');
    // Whole only once it has stopped growing.
    let before = '', since = Date.now();
    const jobs = await until(async () => { const all = (await said()).at(-1) ?? ''; if (all !== before) { before = all; since = Date.now(); } return /JOB/.test(all) && Date.now() - since > 5_000 ? all : null; }, 180_000) ?? '';
    const count = (cron) => jobs.split('\n').filter((l) => l.includes('JOB') && l.includes(cron)).length;
    check(count('7 3 * * *') === 1, '4a. the recurring one is there once', JSON.stringify(jobs).slice(0, 300));
    check(count(`${soon.getMinutes()} ${soon.getHours()} ${soon.getDate()}`) === 1, '4b. so is the one that fires once', JSON.stringify(jobs).slice(0, 300));

    step('5', 'Genie quit whole, and started again');
    const [mainSecond, helperSecond] = [waits('wait-for.sh', MAIN)[0], waits('wait-for.sh', HELPER)[0]], host = hostPid(h), saidBefore = (await lines()).length;
    await cleanQuit(inspector);
    await Promise.race([app.exit, sleep(60_000)]);
    if (host) await gone(host, 60_000);
    check(waits('wait-for.sh', MAIN).length === 0 && waits('wait-for.sh', HELPER).length === 0, '5a. CONTROL: nothing of it runs while Genie is not there', `${mainSecond} ${helperSecond}`);
    await open('second');
    await inPage((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, added.id);
    /** The helper this run started, as Claude Code itself reports it: it may look, find nothing left to do and be over before its processes are looked for. */
    const helperBegan = () => inPage((id) => window.genieTest.agentDetail(id).then((d) => {
        const rows = d?.rows ?? [], at = rows.findLastIndex((r) => r.event.kind === 'run');
        return at < 0 ? [] : rows.slice(at).flatMap((r) => (r.event.task?.event === 'started' && r.event.task.taskType === 'local_agent' ? [r.event.task.taskId] : []));
    }), added.id);
    const third = [await until(() => waits('wait-for.sh', MAIN)[0], 180_000), await until(() => waits('wait-for.sh', HELPER)[0], 90_000)];
    check(Boolean(third[0]) && (Boolean(third[1]) || (await helperBegan()).length === 1), '5b. the wait and the helper run again, with nobody typing anything', `${third.join(' ')}, helpers Claude Code began ${await helperBegan()}`);
    const second = await until(async () => { const all = await lines(); return all.length > saidBefore ? all.at(-1) : null; }, 150_000);
    const reported = await hadReported();
    check(await says(second, HELPER, reported), '5c. and the chat says so', `${reported ? 'the helper had reported before: ' : ''}${second}`);
    check(await doubted() === 0, '5d. and it was asked once');
    const [stillListed, stillHow] = await oneAtWork();
    check(stillListed, '5e. the helper is in the list once, at work, and the chat says of none that it ended', stillHow);
    await sleep(500);
    await shot('04-after-genie-was-started-again');

    step('6', 'a message sent while the agent answers Genie');
    // Only its requests: an older "Started again" line can become one that opens while the old process still ends.
    const asks = async () => (await requests()).filter((r) => r.line.startsWith('Genie asked')).length;
    const askedBefore = await asks(), old = claudes(), linesBefore = (await lines()).length;
    await restart();
    check(await until(async () => (await asks() > askedBefore ? true : null), 60_000, 50) === true, '6a. Genie has asked it again');
    // Its answer takes a few seconds: Claude Code is halted meanwhile, so the message is sent while it is still at it, on every machine.
    const halted = claudes();
    signal(halted, 'SIGSTOP');
    check(halted.length > 0 && !halted.some((pid) => old.includes(pid)), '6a. CONTROL: the Claude Code the Restart started is halted at it', `${halted.join(' ')}, before it ${old.join(' ')}`);
    await say('What is 19 times 21? Answer with the number only, and use no tools.');
    const yours = () => inPage(() => [...document.querySelectorAll('[data-chat="pinned"] [data-chat-message][data-who="you"]')].some((e) => e.innerText.includes('19 times 21')));
    const stands = await until(async () => ((await yours()) ? true : null), 10_000, 50);
    const midway = await chat(), over = (await lines()).length > linesBefore;
    await shot('05-sent-while-it-answers-genie');
    signal(halted, 'SIGCONT');
    check(stands === true && !(await requests()).some((r) => r.whole.includes('19 times 21')), '6b. it stands in the chat as the person’s, and not in the closed line', midway.slice(-300));
    check(!over && midway.includes('its background work is started again first'), '6c. CONTROL: the agent was still at what Genie asked, and the message says what it waits for', midway.slice(-300));
    check(await until(async () => ((await said()).some((t) => /(^|[^0-9])399([^0-9]|$)/.test(t)) ? true : null), 120_000) === true, '6d. then it is answered', JSON.stringify(await said()).slice(-300));
    await sleep(500);
    await shot('06-and-answered');
    code = failures.length ? 1 : 0;
} catch (error) {
    console.log(`  FAIL  the run ended early — ${error instanceof Error ? error.message : String(error)}`);
    try { const s = await cdp?.send('Page.captureScreenshot', { format: 'png' }); if (s) writeFileSync(join(OUT, '99-where-it-ended.png'), Buffer.from(s.result.data, 'base64')); } catch { /* no page */ }
    for (const file of [h.hostLog, h.lifecycle]) console.log(`  ${file}\n${readOr(file).split('\n').slice(-30).map((l) => `    ${l.slice(0, 240)}`).join('\n')}`);
} finally {
    const host = hostPid(h);
    if (app?.child?.pid) killHard(app.child.pid);
    if (host) killHard(host);
}
console.log(code === 0 ? 'bring-back OK' : `bring-back FAILED: ${failures.join('; ') || 'it ended early'}`);
process.exit(code);
