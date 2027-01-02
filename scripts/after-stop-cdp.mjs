#!/usr/bin/env node
/**
 * AN AGENT WHOSE TURN ITS PROVIDER STOPPED TAKES ITS NEXT MESSAGE AND GOES ON (Tynn #1804), in the real app with its real host, on a TEST
 * MACHINE, never a desktop. The provider is the stand-in Codex in its stop mode (stub-codex.mjs), which also writes down what it was given.
 *
 *   node scripts/after-stop-cdp.mjs [out-dir]
 *
 *   1. Three messages of another agent come while the turn runs that is stopped: one turn with all three, and why it was stopped.
 *   2. Stopped with nothing waiting: it says that the next message brings it on, and nothing goes by itself; also after a restart of Genie.
 *   3. Stopped twice in a row: it waits for the person, also after a restart; who writes to it is told.
 *   4. A fresh conversation takes over what it was doing, without what was stopped.
 *
 * Every word is made up. Pictures light and dark. `### after-stop <check>=PASS|FAIL`, then `### after-stop=`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { codex, inbox, record, startAgent } from './agent-doors.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/after-stop'), ATLAS = `agent_${'18040001'.repeat(4)}`, WREN = `agent_${'18040002'.repeat(4)}`;
const failures = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const check = (ok, name, detail = '') => { console.log(`### after-stop ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${JSON.stringify(detail).slice(0, 1200)}`}`); if (ok) return; failures.push(name); if (g) for (const line of g.host.log().split('\n').filter((l) => !/issuewatch|channel is down|Publisher|DIRECT/.test(l)).slice(-25)) console.log(`    host: ${line.slice(0, 240)}`); };
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
mkdirSync(OUT, { recursive: true });
let g = null, p = null, ending = false;
const over = async () => {
    if (ending) return;
    ending = true;
    if (g && failures.length > 0) { console.log('--- the host log'); for (const line of g.host.log().split('\n').slice(-40)) console.log(line.slice(0, 240)); }
    if (g) check(await g.end().catch(() => false), 'z-everything-started-is-ended');
    console.log(`### after-stop=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
    process.exit(failures.length === 0 ? 0 : 1);
};
setTimeout(() => { check(false, 'the-12-min-cap'); void over(); }, 12 * 60_000).unref();

const script = () => join(g.host.temp, 'genie-stub-codex-stop');
/** The next `stops` turns are stopped, each after `after` ms; the ones after them come through. */
const stops = (n, after = 1_500) => { writeFileSync(script(), JSON.stringify({ owner: process.pid, stops: n, after })); };
const given = () => { try { return readFileSync(`${script()}.given`, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
/** What came after `from`, without what Genie tells wren by itself. */
const since = (from) => given().slice(from).filter((t) => !t.text.includes('Automatic reply from Genie'));
const theme = (to) => p.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
const picture = async (name) => { for (const to of ['dark', 'light']) { await theme(to); await sleep(150); await p.shot(join(OUT, `${name}_${to}.png`)); } await theme('dark'); };
const go = (route) => p.evaluate((r) => { window.location.hash = r; return true; }, route);
const CHAT = `[data-chat="pinned"][data-chat-subject="${ATLAS}"]`, BOX = `${CHAT} [data-chat-composer] [data-react-fancy-prompt-input]`, FIELD = `${BOX} textarea, ${BOX} [contenteditable="true"]`;
const line = () => p.evaluate((c) => { const e = document.querySelector(`${c} [data-chat-stop]`); return e ? { next: e.dataset.chatStopNext ?? null, words: e.textContent, button: e.querySelector('[data-chat-stop-fresh]') !== null } : null; }, CHAT);
const lineSays = (next) => until(async () => { const l = await line(); return l?.next === next ? l : null; }, 20_000, 200);
async function write(text) {
    if (!(await until(() => p.evaluate((s) => { const f = document.querySelector(s); f?.focus(); return f !== null && document.activeElement === f; }, FIELD), 30_000))) throw new Error('no message box');
    await p.send('Input.insertText', { text });
    await sleep(200);
    if (!(await until(() => p.evaluate((s) => { const b = document.querySelector(s); if (!b || b.disabled) return false; b.click(); return true; }, `${BOX} [data-react-fancy-prompt-input-send]`), 10_000))) throw new Error(`not sent: ${text}`);
}
const toAtlas = async (text) => {
    // Its door is there once its provider has started, which takes longer on a busy machine.
    let r = null;
    await until(async () => { r = await inbox(WREN, { action: 'send', to: 'atlas', text }).catch((e) => ({ ok: false, error: String(e) })); return r?.ok === true; }, 30_000, 1_000);
    say(`wren to atlas, ${text.slice(0, 9)}: ${JSON.stringify(r)?.slice(0, 260)}`);
    if (r?.ok !== true) check(false, 'CONTROL-the-mail-was-sent', r);
    return r;
};
const chatOpen = async () => { await go(`#genie://agent/${ATLAS}?tab=stream`); await until(() => p.evaluate((s) => document.querySelector(s) !== null, FIELD), 30_000); };
/** The chat in a wide and a narrow window, and the Dashboard. */
async function pictures(name) {
    await picture(`${name}-chat-1440`);
    await p.size(480, 900); await sleep(900);
    await until(() => p.evaluate((s) => { const c = document.querySelector(s); if (c && ['docked', 'over'].includes(c.dataset.chatPlace)) return true; document.querySelector('[data-chat-strip]')?.click(); return false; }, CHAT), 10_000);
    await sleep(500);
    await picture(`${name}-chat-480`);
    const wide = await p.evaluate((c) => { const e = document.querySelector(`${c} [data-chat-stop]`), r = e?.getBoundingClientRect(); return r ? { left: r.left, right: r.right, room: window.innerWidth, over: e.scrollWidth - e.clientWidth } : null; }, CHAT);
    check(wide !== null && wide.left >= 0 && wide.right <= wide.room + 1 && wide.over <= 1, `${name}-the-line-fits-at-480`, wide);
    await p.size(1440, 900);
    await go('#genie://dashboard'); await sleep(1_500);
    const table = await p.evaluate(() => document.querySelector('[data-dashboard-table]')?.textContent ?? '');
    await picture(`${name}-dashboard-1440`);
    await p.size(1050, 800); await sleep(800);
    await picture(`${name}-dashboard-1050`);
    await p.size(1440, 900);
    return table;
}

const FIRST = 'Read the orbit report and list what is open.', SECOND = 'Compare the orbit report with the plan.', THIRD = 'Look at the orbit report once more.', NOTE = /^\[Genie\] Your previous turn was stopped by the provider \(cyberPolicy/;
try {
    const standIn = codex();
    g = await twoGenies({ out: OUT, say, host: { inspect: true, ...(standIn === undefined ? {} : { codex: standIn }), seed: (side) => { writeFileSync(record(side), ''); }, agents: [{ id: ATLAS, name: 'atlas', provider: 'codex', accessScope: 'self' }, { id: WREN, name: 'wren', provider: 'codex', accessScope: 'self' }] } });
    p = await g.host.start();
    await closeWhatsNew((e) => p.evaluate(e));
    stops(0);
    await startAgent(g.host, WREN);
    await startAgent(g.host, ATLAS);
    await chatOpen();
    await write('The plan has three parts; part one is done.');
    check(Boolean(await until(() => given().some((t) => t.text.includes('The plan has three parts')), 30_000, 200)), '0-CONTROL-a-turn-comes-through');
    await sleep(1_500);

    // 1. THREE MESSAGES WHILE THE TURN RUNS THAT IS STOPPED.
    let from = given().length;
    stops(1, 9_000);
    await write(FIRST);
    await until(() => since(from).length > 0, 20_000, 100);
    for (const text of ['Mail one: the tables are ready.', 'Mail two: the header is ready.', 'Mail three: the footer is ready.']) await toAtlas(text);
    await until(() => since(from).length > 1, 30_000, 100);
    const at = Date.now();
    await sleep(6_000);
    const one = since(from), stoppedAt = one[0]?.ended ?? null;
    check(one[0]?.text.includes(FIRST) && one[0].stopped === true, '1-CONTROL-the-turn-was-stopped', one.map((t) => t.stopped));
    check(one.length === 2 && ['Mail one', 'Mail two', 'Mail three'].every((m) => one[1].text.includes(m)), '1-three-messages-in-one-turn', one.map((t) => t.text.slice(0, 200)));
    check(NOTE.test(one[1]?.text ?? ''), '1-it-begins-with-why-it-was-stopped', one[1]?.text.slice(0, 300));
    check(!(one[1]?.text ?? FIRST).includes(FIRST), '1-the-stopped-request-is-not-repeated');
    const took = (one[1]?.at ?? at) - (one[0]?.at ?? 0) - 9_000;
    check(took < 5_000, '1-within-moments', { ms: took, stoppedAt });
    await picture('1-went-on-with-the-mail');

    // 2. STOPPED, AND NOTHING WAITS.
    from = given().length;
    stops(1);
    await write(SECOND);
    const first = await lineSays('goes-on');
    check(first !== null && first.words.includes('goes on with the next message') && !first.button, '2-the-chat-says-what-comes-next', first);
    await sleep(5_000);
    check(since(from).length === 1, '2-nothing-goes-by-itself', since(from).map((t) => t.text.slice(0, 120)));
    const board = await pictures('2-stopped-once');
    check(board.includes('goes on with the next message') && !board.includes('Start a fresh conversation'), '2-the-Dashboard-says-it-too', board.slice(0, 400));
    // Ended as a person ends it: one that is killed comes back in safe mode, where no mail starts an agent.
    await g.host.restart(undefined, { quit: true });
    p = g.host.page;
    await startAgent(g.host, WREN);
    await sleep(3_000);
    check(since(from).length === 1, '2-nothing-goes-by-itself-after-a-restart', since(from).map((t) => t.text.slice(0, 200)));
    await toAtlas('Mail four: after the restart.');
    await until(() => since(from).length > 1, 60_000, 200);
    await sleep(3_000);
    const two = since(from);
    check(two.length === 2 && two[1].text.includes('Mail four') && /stopped by the provider \(cyberPolicy/.test(two[1].text), '2-after-a-restart-the-next-message-brings-it-on-and-says-why', two.map((t) => t.text.slice(0, 400)));
    check(!(two[1]?.text ?? SECOND).includes(SECOND), '2-the-stopped-request-is-not-repeated');

    // 3. TWICE IN A ROW.
    await chatOpen();
    from = given().length;
    stops(2);
    await write(THIRD);
    await lineSays('goes-on');
    await toAtlas('Mail five: the words whose turn is stopped.');
    const second = await lineSays('waits');
    check(second !== null && second.words.includes('waits for you') && second.button, '3-it-waits-for-the-person-and-offers-one-way-on', second);
    const told = await toAtlas('Mail six: for the one that waits.'), here = async () => JSON.stringify(await inbox(WREN, { action: 'receive', cursor: 0 }));
    check(Boolean(await until(async () => (await here()).includes('stopped by its provider twice in a row'), 10_000, 500)), '3-who-writes-to-it-is-told', told);
    await sleep(4_000);
    check(since(from).length === 2, '3-nothing-goes-to-it', since(from).map((t) => t.text.slice(0, 120)));
    const waits = await pictures('3-waits');
    check(waits.includes('Waits for you') && await p.evaluate((id) => { const b = document.querySelector(`[data-fix-for="${id}"]`); return b?.textContent === 'Start fresh' && b.title === 'Start a fresh conversation' && b.getBoundingClientRect().height < 32; }, ATLAS), '3-the-Dashboard-has-the-button', waits.slice(0, 400));
    const counted = await p.evaluate(() => document.querySelector('[data-dashboard-filter="needsYou"]')?.getAttribute('aria-label') ?? null);
    check(counted === 'Needs you 1', '3-and-counts-it-under-Needs-you', counted);
    await g.host.restart(undefined, { quit: true });
    p = g.host.page;
    await startAgent(g.host, WREN);
    // Not started yet: who writes to it is told all the same, and it is counted.
    const replies = async () => (await here()).split('stopped by its provider twice in a row').length - 1, was = await replies();
    await toAtlas('Mail seven: after the second restart.');
    check(Boolean(await until(async () => await replies() > was, 10_000, 500)), '3-after-a-restart-who-writes-to-it-is-told-too', { was, now: await replies() });
    await p.evaluate(() => { window.location.hash = '#genie://dashboard'; return true; });
    const after = await until(() => p.evaluate(() => { const c = document.querySelector('[data-dashboard-filter="needsYou"]')?.getAttribute('aria-label') ?? null; return c === 'Needs you 1' ? c : null; }), 15_000, 500);
    check(after === 'Needs you 1' && await p.evaluate(() => document.body.innerText.includes('Waits for you')), '3-after-a-restart-it-is-counted-and-shown-before-it-is-started', after);
    await picture('3-waits-not-started');
    await sleep(5_000);
    check(since(from).length === 2, '3-it-still-waits-after-a-restart', since(from).map((t) => t.text.slice(0, 200)));
    await startAgent(g.host, ATLAS);
    await chatOpen();
    const still = await lineSays('waits');
    check(still !== null && still.button && since(from).length === 2, '3-started-by-the-person-it-says-so-and-waits', { still, turns: since(from).length });
    await picture('3-waits-after-a-restart');

    // 4. A FRESH CONVERSATION.
    stops(0);
    await p.evaluate((c) => { document.querySelector(`${c} [data-chat-stop-fresh]`)?.click(); return true; }, CHAT);
    await until(() => since(from).length > 2, 60_000, 200);
    await sleep(4_000);
    const four = since(from).slice(2);
    check(four.length === 1 && four[0].text.includes('Mail six') && four[0].text.includes('Mail seven'), '4-what-waited-goes-in-one-turn', four.map((t) => t.text.slice(0, 200)));
    check(four[0]?.text.includes('The person started this new chat') && four[0].text.includes('The plan has three parts'), '4-it-takes-over-what-it-was-doing', four[0]?.text.slice(0, 900));
    check(four[0] !== undefined && ![FIRST, SECOND, THIRD, 'the words whose turn is stopped'].some((s) => four[0].text.includes(s)), '4-without-what-was-stopped', four[0]?.text.slice(0, 1200));
    check(Boolean(await until(async () => (await line()) === null, 10_000)), '4-and-the-line-is-gone', await line());
    await picture('4-a-fresh-conversation');
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { await p?.shot(join(OUT, '99-at-the-failure.png')); } catch { /* gone */ }
}
await over();
