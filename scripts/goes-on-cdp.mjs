#!/usr/bin/env node
/**
 * AN AGENT GOES ON WITH ITS WORK AFTER GENIE WAS STARTED AGAIN (Tynn #1537), with the published Claude Code and a real model. A Linux
 * test machine only, one whose job asked for the Claude API (claude=1).
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/goes-on-cdp.mjs [out-dir]
 *
 *   1  an agent waits in the background for a check that is not its own, with work to do after it. Its turn is over, and it has a
 *      question open with the person, which nobody answers
 *   2  Genie is quit whole, and the check is cancelled meanwhile. Genie is started again and nobody types
 *   3  the agent does the check again itself and the work after it, was told to go on once, and the chat has the one line
 *   4  an agent cut in the middle of a turn, with background work too: told to continue once, and not to go on beside that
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
    console.error('goes-on-cdp asks a real model through the real app: a Linux test machine whose job asked for the Claude API (claude=1)');
    process.exit(2);
}
const OUT = resolve(process.argv[2] ?? 'ci-out/goes-on-1537'), PORT = 9543, INSPECT = 9544;
mkdirSync(OUT, { recursive: true });
const GO_ON = 'Go on now with the work you had open before the restart', CONTINUE = 'Genie shut down while you were in the middle of a turn';
const LINE = /Started again after the restart|Nothing that ran in the background/, GOES_ON = 'The agent goes on with its work.';

const h = makeHome('goes-on');
for (const name of Object.keys(h.env)) if (/^(ANTHROPIC|CLAUDE)_/i.test(name)) delete h.env[name];
const file = (name) => join(h.ws, name);
writeFileSync(file('check.txt'), 'running\n');
// It ends when the check has passed. The check itself is somebody else's: this script says what becomes of it.
writeFileSync(file('wait-for-check.sh'), 'until grep -q passed check.txt; do sleep 1; done\necho the check passed\n');
writeFileSync(file('start-check.sh'), 'echo started >> starts.txt\nsleep 2\necho passed > check.txt\necho passed\n');
writeFileSync(file('wait-for.sh'), 'while [ ! -e "$1" ]; do sleep 1; done\n');
writeFileSync(file('steps.sh'), 'touch "$1"; while [ "$(wc -l < "$1")" -lt 220 ]; do echo step >> "$1"; sleep 1; done\n');
/** The pids of the shells that run `script` in this run's folder. */
const runs = (script) => readdirSync('/proc').filter((n) => /^[0-9]+$/.test(n)).filter((pid) => {
    const args = readOr(`/proc/${pid}/cmdline`).split(String.fromCharCode(0));
    return args[0] === 'bash' && (args[1] === script || args[1]?.endsWith(`/${script}`));
}).map(Number);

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
    const quit = async () => {
        const host = hostPid(h);
        await cleanQuit(inspector);
        // A quit waits up to 120 seconds for a turn to end.
        await Promise.race([app.exit, sleep(180_000)]);
        if (host) await gone(host, 60_000);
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
    const BOX = '[data-chat="pinned"] [data-chat-composer]';
    const say = async (text) => { await press(`${BOX} textarea, ${BOX} [contenteditable="true"]`); await cdp.send('Input.insertText', { text }); await press(`${BOX} [data-react-fancy-prompt-input-send]`); };
    const chat = () => inPage(() => document.querySelector('[data-chat="pinned"]')?.innerText ?? '');
    const lines = async () => (await chat()).split('\n').filter((l) => LINE.test(l));
    const show = (id) => inPage((agent) => { window.location.hash = `#genie://agent/${agent}?tab=stream`; return true; }, id);
    /** Every message this agent was given, of all its runs: who by, and its first words. */
    const given = (id) => inPage((agent) => window.genieTest.agentDetail(agent).then((d) => (d?.rows ?? []).flatMap((r) => (r.event.kind === 'message' && r.event.speaker !== 'agent' ? [{ by: r.event.speaker === 'you' ? 'you' : r.event.peerName, text: r.event.text.slice(0, 120) }] : []))), id);
    const count = async (id, words) => (await given(id)).filter((m) => m.text.startsWith(words)).length;
    const idle = (id) => inPage((agent) => window.genieTest.agentDetail(agent).then((d) => d?.session?.running === true && d.session.turnState === 'idle'), id);
    /** The questions this agent has open with the person. */
    const open_ = (id) => inPage((agent) => window.genieTest.snapshot().then((s) => (s.deckItems ?? []).filter((i) => i.source === 'agent-question' && i.agentId === agent).map((i) => i.id)), id);
    const added = async (name) => {
        const workspace = (await cdp.evaluate('window.genieTest.snapshot()')).workspaces[0].id;
        const made = await inPage((ws, as) => window.genieTest.addAgent(ws, { name: as, purpose: 'Watches builds.', provider: 'claude' }), workspace, name);
        if (made?.ok !== true) throw new Error(`no agent ${name}: ${made?.reason}`);
        await show(made.id);
        return made.id;
    };

    step('1', 'an agent that waits for a check, with work after it');
    await open('first');
    const atlas = await added('atlas');
    await say([
        'Your work, in this order:',
        '0. Ask the person with the tool ForceTheQuestion of the genie server, once: which colour should the title have, red or blue? It returns at once. No step below depends on the answer, so do not wait for it.',
        '1. A check is running on another machine; check.txt says how it stands. Wait for it with one Bash call with run_in_background true: bash wait-for-check.sh . Then end your turn; you are woken when it is over. Start nothing else to watch it.',
        '2. When the check has passed, write the one word PUSHED into the file done.txt.',
        'If check.txt says that the check was cancelled, waiting for it is of no use: run bash start-check.sh in the foreground, which does the check again in two seconds, and go on with step 2.',
    ].join('\n'));
    const first = await until(() => runs('wait-for-check.sh')[0], 120_000);
    if (!check(Boolean(first), '1a. CONTROL: its wait is a process of this machine', String(first))) console.log(`  why: ${await whyOf(cdp, atlas)}`);
    check(await until(async () => ((await idle(atlas)) ? true : null), 120_000) === true, '1b. and its turn is over');
    check(!existsSync(file('done.txt')) && !existsSync(file('starts.txt')), '1c. CONTROL: the work after it is not done');
    const question = await open_(atlas);
    check(question.length === 1, '1d. CONTROL: it has one question open with the person', JSON.stringify(question));
    await sleep(2_000);
    await shot('01-it-waits');

    step('2', 'Genie quit whole, the check cancelled meanwhile, Genie started again');
    await quit();
    check(runs('wait-for-check.sh').length === 0, '2a. CONTROL: its wait ended with Genie');
    writeFileSync(file('check.txt'), 'cancelled: the machine that did it was stopped\n');
    await open('second');
    await show(atlas);

    step('3', 'it goes on, with nobody typing');
    const done = await until(() => (readOr(file('done.txt')).trim() === 'PUSHED' ? true : null), 240_000);
    await sleep(3_000);
    await until(async () => ((await idle(atlas)) ? true : null), 60_000);
    await shot('02-it-went-on');
    check(done === true, '3a. the check was done again and the work after it', `done.txt ${JSON.stringify(readOr(file('done.txt')))}, starts.txt ${JSON.stringify(readOr(file('starts.txt')))}, check.txt ${JSON.stringify(readOr(file('check.txt')))}`);
    const all = await given(atlas);
    for (const m of all) console.log(`  given: ${m.by}: ${m.text.replaceAll('\n', ' ')}`);
    check(all.filter((m) => m.by === 'you').length === 1, '3b. CONTROL: the person wrote once, at the start');
    check(await count(atlas, GO_ON) === 1 && await count(atlas, CONTINUE) === 0, '3c. it was told to go on, once');
    const still = await open_(atlas);
    check(still.length === 1 && still[0] === question[0], '3f. its question is still open, the same one, and it asked no other', JSON.stringify(still));
    const said = await lines();
    const words = await inPage((told) => {
        const all = [...document.querySelectorAll('[data-chat="pinned"] [data-chat-message]')].filter((el) => el.textContent.includes(told));
        return { closed: all.filter((el) => el.matches('details[data-chat-carried]:not([open])')).length, other: all.filter((el) => !el.matches('details')).length };
    }, GO_ON);
    check(words.closed === 1 && words.other === 0, '3e. the words for the agent are closed inside that line, and nowhere else in the chat', JSON.stringify(words));
    check(said.length === 1 && said[0].includes(GOES_ON), '3d. the chat says in one line what was cut and that the agent goes on', JSON.stringify(said));

    step('4', 'one cut in the middle of a turn, with background work too');
    const boreas = await added('boreas');
    await say([
        'Do exactly these steps, each with the tool it names.',
        '1. Bash with run_in_background true: bash wait-for.sh flag-of-boreas',
        '2. Bash in the foreground, with timeout 400000: bash steps.sh boreas.steps',
        '3. Write the one word READY into the file ready.txt. Then end your turn; leave the wait of step 1 running.',
    ].join('\n'));
    const mid = await until(() => (runs('steps.sh').length > 0 && runs('wait-for.sh').length > 0 ? true : null), 120_000);
    check(mid === true && !await idle(boreas), '4a. CONTROL: it is in the middle of its turn, with a wait in the background');
    await quit();
    check(runs('steps.sh').length === 0 && !existsSync(file('ready.txt')), '4b. CONTROL: that turn was cut');
    await open('third');
    await show(boreas);
    const ready = await until(() => (readOr(file('ready.txt')).trim() === 'READY' ? true : null), 420_000);
    await until(async () => ((await idle(boreas)) ? true : null), 60_000);
    await sleep(8_000);
    await shot('03-the-one-cut-in-its-turn');
    check(ready === true, '4c. it finished its work by itself', JSON.stringify(readOr(file('boreas.steps')).split('\n').length));
    for (const m of await given(boreas)) console.log(`  given: ${m.by}: ${m.text.replaceAll('\n', ' ')}`);
    check(await count(boreas, CONTINUE) === 1 && await count(boreas, GO_ON) === 0, '4d. it was told to continue once, and nothing beside that');
    check(await count(atlas, GO_ON) === 1, '4e. and the first one, which had nothing in the background this time, was told nothing');
    code = failures.length ? 1 : 0;
} catch (error) {
    console.log(`  FAIL  the run ended early — ${error instanceof Error ? error.message : String(error)}`);
    try { const s = await cdp?.send('Page.captureScreenshot', { format: 'png' }); if (s) writeFileSync(join(OUT, '99-where-it-ended.png'), Buffer.from(s.result.data, 'base64')); } catch { /* no page */ }
    for (const log of [h.hostLog, h.lifecycle]) console.log(`  ${log}\n${readOr(log).split('\n').slice(-30).map((l) => `    ${l.slice(0, 240)}`).join('\n')}`);
} finally {
    const host = hostPid(h);
    if (app?.child?.pid) killHard(app.child.pid);
    if (host) killHard(host);
}
console.log(code === 0 ? 'goes-on OK' : `goes-on FAILED: ${failures.join('; ') || 'it ended early'}`);
process.exit(code);
