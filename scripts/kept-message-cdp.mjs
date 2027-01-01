#!/usr/bin/env node
/**
 * A MESSAGE THE AGENT HAD NOT READ WHEN ITS RUN ENDED REACHES THE NEXT ONE, ONCE (Tynn #1214), with the published Claude Code and a real
 * model. A Linux test machine only, one whose job asked for the Claude API (claude=1).
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/kept-message-cdp.mjs [out-dir]
 *
 *   1  a message is sent while the agent is in a long command. CONTROL: Claude Code's own file has it as waiting, not as read
 *   2  Restart: the new run answers it; it was read once, and stands in the chat once
 *   3  two it had read before the Restart are not sent again: the one the turn began with (a line of the person's in that file) and one
 *      read inside the running turn (a queued_command there)
 *   4  one that cannot be told is in the chat with those words; Send again sends it
 * Exit 0 all proven, 1 not, 2 not a machine for it.
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { callFunction } from './cdp-call.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { attach, check, cleanQuit, failures, gone, hostPid, killHard, launch, makeHome, readOr, sleep, step, until, whyOf } from './crash-cdp-lib.mjs';
import { TOKEN_FILE, installClaude, writeRealClaude } from './real-claude.mjs';

if (process.env.GENIE_TEST_MACHINE !== '1' || process.platform !== 'linux' || !existsSync(TOKEN_FILE)) {
    console.error('kept-message-cdp asks a real model through the real app: a Linux test machine whose job asked for the Claude API (claude=1)');
    process.exit(2);
}
const OUT = resolve(process.argv[2] ?? 'ci-out/kept-message-1214'), PORT = 9551, INSPECT = 9552;
mkdirSync(OUT, { recursive: true });

const h = makeHome('kept-message');
for (const name of Object.keys(h.env)) if (/^(ANTHROPIC|CLAUDE)_/i.test(name)) delete h.env[name];
writeFileSync(join(h.ws, 'hold.sh'), 'while [ ! -e "$1" ]; do sleep 1; done; echo "$1 is there. $(cat "$1")"\n');
const holds = (word) => readdirSync('/proc').filter((n) => /^[0-9]+$/.test(n)).some((pid) => { const a = readOr(`/proc/${pid}/cmdline`).split(String.fromCharCode(0)); return a[0] === 'bash' && a[1] === 'hold.sh' && a[2] === word; });
/** Ends that command; `says` is what it prints. */
const letGo = (word, says = '') => { writeFileSync(join(h.ws, `${word}.new`), says); renameSync(join(h.ws, `${word}.new`), join(h.ws, word)); };

/** Every line of every conversation file Claude Code wrote in this run's home. */
const files = (dir) => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).filter((f) => f.endsWith('.jsonl') && !f.includes('subagents')).map((f) => join(dir, f)) : []);
const written = () => [...new Set([h.env.HOME, h.root])].flatMap((d) => files(join(d, '.claude', 'projects'))).flatMap((f) => readOr(f).split('\n')).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
/** The two ways a message gets into that file: a line of the person's, and, read inside a running turn, a `queued_command`. */
const asLine = (word) => written().filter((l) => l.type === 'user' && !JSON.stringify(l.message ?? '').includes('tool_result') && JSON.stringify(l.message ?? '').includes(word)).length;
const inTurn = (word) => written().filter((l) => l.type === 'attachment' && l.attachment?.type === 'queued_command' && JSON.stringify(l.attachment).includes(word)).length;
const read = (word) => asLine(word) + inTurn(word);
/** What Claude Code notes of its own queue: one line when a message is put in it, one when it leaves. Such a line does not always say which message. */
const queue = () => written().filter((l) => l.type === 'queue-operation').map((l) => String(l.operation));
const putIn = () => queue().filter((o) => o === 'enqueue').length, left = () => queue().filter((o) => o !== 'enqueue').length;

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
    const CHAT = '[data-chat="pinned"]', BOX = `${CHAT} [data-chat-composer]`;
    const say = async (text) => { await press(`${BOX} textarea, ${BOX} [contenteditable="true"]`); await cdp.send('Input.insertText', { text }); await press(`${BOX} [data-react-fancy-prompt-input-send]`); };
    const messages = (who) => inPage((sel) => [...document.querySelectorAll(sel)].map((e) => e.innerText), `${CHAT} [data-chat-message][data-who="${who}"]`);
    const answered = (words, ms) => until(async () => ((await messages('agent')).some((t) => t.toLowerCase().includes(words)) ? true : null), ms);
    const idle = (id) => until(() => inPage((agent) => window.genieTest.agentDetail(agent).then((d) => (d?.session?.running === true && d.session.inTurn !== true && d.session.turnState === 'idle' ? true : null)), id), 180_000);

    step('1', 'a message while the agent is in a long command');
    await open('first');
    const workspace = (await cdp.evaluate('window.genieTest.snapshot()')).workspaces[0].id;
    const added = await inPage((ws) => window.genieTest.addAgent(ws, { name: 'atlas', purpose: 'Watches builds.', provider: 'claude' }), workspace);
    if (!check(added?.ok === true, '1a. an agent on Claude Code is added', added?.reason)) throw new Error('no agent');
    const go = () => inPage((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, added.id);
    await go();
    await say('Make one Bash call in the foreground with timeout 600000: bash hold.sh first-flag . When it has ended, reply FIRST DONE.');
    if (!check(await until(() => (holds('first-flag') ? true : null), 120_000) === true, '1b. the agent is in that command')) console.log(`  why: ${await whyOf(cdp, added.id)}`);
    const before = { putIn: putIn(), left: left() };
    await say('What is 17 times 23, and which bird is a bluebird, in two words? Begin your answer with the number.');
    await until(() => (putIn() > before.putIn ? true : null), 20_000);
    check(putIn() === before.putIn + 1 && left() === before.left && read('bluebird') === 0, '1c. CONTROL: Claude Code has it waiting, and has not read it', `its queue before ${JSON.stringify(before)}, now ${queue().join(' ')}, read ${read('bluebird')}`);
    await shot('01-sent-while-it-works');

    step('2', 'Restart');
    await restart();
    // The new run may begin that command again: it is not held up by it.
    await until(() => (holds('first-flag') ? null : true), 30_000, 100);
    letGo('first-flag');
    // Not by the number: "391." at the start of a line is a list's number to Markdown, and that is no text of the page.
    check(await answered('bluebird', 150_000) === true, '2a. the new run answers it', JSON.stringify(await messages('agent')).slice(-300));
    await idle(added.id);
    await sleep(2_000);
    check(read('bluebird') === 1, '2b. it was read once', `as a line ${asLine('bluebird')}, inside a turn ${inTurn('bluebird')}`);
    const mine = (await messages('you')).filter((t) => t.includes('bluebird'));
    check(mine.length === 1 && !/Not delivered|cannot tell/.test(mine[0]), '2c. and stands in the chat once, as sent', JSON.stringify(mine));
    await shot('02-answered-after-the-restart');

    step('3', 'two it had read');
    // The second command is known only from the first one's output: asked for both at once, the agent reads nothing between them.
    await say('Make one Bash call in the foreground with timeout 600000: bash hold.sh second-flag . Its output says which command to run next: run that one the same way. When both have ended, reply THIRD DONE. The garden tree is a hornbeam.');
    check(await until(() => (holds('second-flag') ? true : null), 120_000) === true, '3a. the agent is in the first of two commands');
    const queued = putIn();
    await say('For later: the garden bird is a greenfinch. Do not stop what you are doing for it.');
    check(await until(() => (putIn() > queued ? true : null), 20_000) === true, '3a. CONTROL: and Claude Code has the message waiting', queue().join(' '));
    letGo('second-flag', 'Next: bash hold.sh third-flag');
    check(await until(() => (read('greenfinch') === 1 && holds('third-flag') ? true : null), 120_000) === true, '3b. CONTROL: it has read the message, and is in the second', `read ${read('greenfinch')}, in the second ${holds('third-flag')}`);
    check(inTurn('greenfinch') === 1 && asLine('greenfinch') === 0, '3b. CONTROL: that one is in the file as read inside the turn', `as a line ${asLine('greenfinch')}, inside a turn ${inTurn('greenfinch')}`);
    check(asLine('hornbeam') === 1 && inTurn('hornbeam') === 0, "3b. CONTROL: the one the turn began with is there as the person's line", `as a line ${asLine('hornbeam')}, inside a turn ${inTurn('hornbeam')}`);
    await restart();
    await until(() => (holds('third-flag') ? null : true), 30_000, 100);
    letGo('third-flag');
    await until(() => (read('that turn was cut') + read('from where you left off') > 0 ? true : null), 120_000);
    await idle(added.id);
    await sleep(3_000);
    check(read('greenfinch') === 1, '3c. the one read inside the turn was not sent again', `as a line ${asLine('greenfinch')}, inside a turn ${inTurn('greenfinch')}`);
    check(read('hornbeam') === 1, '3c. the one the turn began with was not sent again', `as a line ${asLine('hornbeam')}, inside a turn ${inTurn('hornbeam')}`);
    const green = (await messages('you')).filter((t) => t.includes('greenfinch'));
    check(green.length === 1 && !/Not delivered|cannot tell/.test(green[0]), '3d. and stands in the chat once, as sent', JSON.stringify(green));
    const tree = (await messages('you')).filter((t) => t.includes('hornbeam'));
    check(tree.length === 1 && !/Not delivered|cannot tell/.test(tree[0]), '3d. so does the other', JSON.stringify(tree));

    step('4', 'one that cannot be told');
    const host = hostPid(h);
    await cleanQuit(inspector);
    await Promise.race([app.exit, sleep(60_000)]);
    if (host) await gone(host, 60_000);
    // As it stands in the saved chat when nothing said whether it was read.
    const name = `${createHash('sha256').update(`genie:agent:${added.id}:thread`).digest('hex').slice(0, 32)}.jsonl`;
    const chatFile = files(h.genie).find((f) => f.endsWith(name));
    const last = chatFile ? JSON.parse(readOr(chatFile).trimEnd().split('\n').at(-1)) : null;
    if (!check(last !== null, '4a. the saved chat is found', name)) throw new Error('no saved chat');
    const text = 'What is 19 times 21? Answer with the number only, and use no tools.', id = 'kept-one';
    const row = (n, message) => JSON.stringify({ position: last.position + n, message: { ...message, writtenByRun: last.message.writtenByRun }, recorded_at: new Date().toISOString() });
    appendFileSync(chatFile, `${row(1, { kind: 'message', speaker: 'you', peerName: null, text, promptId: id })}\n${row(2, { kind: 'prompt_delivery', id, status: 'unconfirmed', prompt: { by: 'you', text, content: null } })}\n`);
    await open('second');
    await go();
    const UNSURE = `${CHAT} [data-chat-unsure]`;
    const words = await until(() => inPage((sel) => document.querySelector(sel)?.innerText ?? null, UNSURE), 60_000);
    check(String(words).includes('Genie cannot tell whether atlas read this.') && String(words).includes('Send again'), '4b. the chat says so, with Send again', String(words));
    await idle(added.id);
    await sleep(3_000);
    check(read('19 times 21') === 0, '4c. CONTROL: it is not sent by itself');
    await inPage((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); return true; }, UNSURE);
    await sleep(500);
    await shot('03-cannot-be-told');
    await press(`${UNSURE} [data-action="send-again"]`);
    check(await answered('399', 150_000) === true, '4d. Send again sends it, and it is answered', JSON.stringify(await messages('agent')).slice(-300));
    await idle(added.id);
    check(read('19 times 21') === 1 && await inPage((sel) => document.querySelector(sel) === null, UNSURE), '4e. once, and the words are gone', `read ${read('19 times 21')}`);
    await shot('04-sent-again');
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
console.log(code === 0 ? 'kept-message OK' : `kept-message FAILED: ${failures.join('; ') || 'it ended early'}`);
process.exit(code);
