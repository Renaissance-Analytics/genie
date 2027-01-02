#!/usr/bin/env node
/**
 * Tynn #1821: an agent's terminal that waits for the person stays on that agent's row and in the count until it is answered. Two real
 * Genies joined over the relay, on a TEST MACHINE only: the computer the agent works on, and the window of it on another computer.
 *   node scripts/terminal-waits-cdp.mjs <out>
 * The agent opens the terminals itself, over Genie's MCP with the key Genie gave it, and may do so without the person's yes (without that, each
 * create waits for it, which would itself count as what needs them); what runs in them is a small script that really asks.
 *   it asks -> row, count and card in both windows, once however often -> loaded again -> Do Not Disturb, loaded again during it, and off ->
 *   Linux: the app ended and started again, genie-host ended and started again -> Show terminal on the other computer, among others -> answered
 *   there -> gone in both -> one opened for the person: Done.
 * Pictures of both windows at 1440 and 480, light and dark. `### terminal-waits <check>=PASS|FAIL`, then `### terminal-waits=`.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { click, gone, has, text, uncover } from './cdp-hands.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { alive } from './crash-cdp-lib.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/terminal-waits'), WIN = process.platform === 'win32';
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (t) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${t}`);
const words = (s) => JSON.stringify(s);
const check = (ok, name, detail = '') => { console.log(`### terminal-waits ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).split('\n').join(' ').slice(0, 600)}`}`); if (!ok) failures.push(name); return ok; };

let live = null;
const over = async () => {
    const g = live; live = null;
    if (g) {
        if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const l of s.log().split('\n').slice(-30)) console.log(l.slice(0, 260)); }
        await g.end().then((ok) => check(ok, 'z-everything-started-is-ended'), (e) => check(false, 'z-the-end', e.message));
    }
    console.log(`### terminal-waits=${failures.length ? `FAIL  failed: ${failures.join(', ')}` : 'PASS'}`);
    process.exit(failures.length ? 1 : 0);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-15-min-cap'); void over(); }, 15 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

const ATLAS = `agent_${'a1b2c3d4'.repeat(4)}`, BIRCH = `agent_${'b1c2d3e4'.repeat(4)}`;
/** It asks, twice when it is told to, and goes on once a line is entered. */
const ASKS = `import { existsSync } from 'node:fs';
for (let n = 1; n <= 90; n += 1) console.log('packed file ' + n);
console.log('Publishing storefront 2.4.0');
process.stdout.write('Enter one-time password: ');
setInterval(() => { if (existsSync('again.txt') && !globalThis.twice) { globalThis.twice = true; process.stdout.write('\\nThat took too long.\\nEnter one-time password: '); } }, 300);
process.stdin.setEncoding('utf8');
process.stdin.once('data', () => { console.log('\\nThank you. storefront 2.4.0 is published.'); });
`;
/** Node's own prompt: it draws its line again whenever its terminal gets another size, and asks once more after an answer. */
const PROMPT = `import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const rl = createInterface({ input: process.stdin, output: process.stdout });
process.stdout.on('resize', () => appendFileSync('resized.txt', 'x'));
rl.on('close', () => process.exit(0));
const ask = () => rl.question('Enter one-time password: ', () => { console.log('That one is not right.'); ask(); });
ask();
`;
let record = null, space = null;

/** Genie's MCP server as one agent has it: with the key that agent was started with. */
function doorOf(name, server) {
    let session = null, calls = 0;
    const post = async (body) => {
        const r = await fetch(server.url, { signal: AbortSignal.timeout(60_000), method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...server.headers, Authorization: `Bearer ${server.bearer}`, ...(session ? { 'mcp-session-id': session } : {}) }, body: JSON.stringify(body) });
        const answer = await r.text(), line = answer.split('\n').find((l) => l.startsWith('data:'));
        session ??= r.headers.get('mcp-session-id');
        try { return JSON.parse(line ? line.slice(5) : answer); } catch { return null; }
    };
    return async (tool, args = {}) => {
        if (calls === 0) {
            await post({ jsonrpc: '2.0', id: ++calls, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name, version: '1' } } });
            await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
        }
        const said = (await post({ jsonrpc: '2.0', id: ++calls, method: 'tools/call', params: { name: tool, arguments: args } }))?.result?.content?.[0]?.text;
        if (typeof said !== 'string') throw new Error(`${name}: ${tool} gave no answer`);
        return JSON.parse(said);
    };
}

const DASH = '#genie://dashboard', BADGE = '[data-waiting-badge="terminal"]', CARD = '[data-notice-toast^="terminal-asks:"]';
const go = (p, hash) => p.evaluate((h) => { window.location.hash = h; return true; }, hash);
/** What a window says of it: the words on the row, the count, and the cards. */
const look = (p) => p.evaluate((badge, card) => ({
    row: [...document.querySelectorAll(badge)].map((e) => e.innerText.trim()),
    count: document.querySelector('[data-dashboard-filter="needsYou"]')?.getAttribute('aria-label') ?? null,
    cards: [...document.querySelectorAll(card)].map((e) => e.getAttribute('data-notice-toast')),
}), BADGE, CARD);
const waits = (n, cards) => (s) => s && (n === 0 ? s.row.length === 0 : s.row.length === 1 && s.row[0].includes(`${n} terminal`)) && s.count === `Needs you ${n}` && s.cards.length === cards;
const settled = async (p, n, cards, ms = 20_000) => { const got = await until(async () => { const s = await look(p).catch(() => null); return waits(n, cards)(s) ? s : null; }, ms, 200); return { ok: Boolean(got), is: words(got ?? await look(p).catch(String)) }; };
/** The card's own button, marked so that it is pressed with the mouse like any other. */
async function pressInCard(p, label) {
    const marked = await until(() => p.evaluate((card, words) => {
        const b = [...(document.querySelector(card) ? document.querySelectorAll(`${card} button`) : [])].find((x) => x.innerText.trim() === words);
        if (!b) return false;
        b.setAttribute('data-row-press', '');
        return true;
    }, CARD, label), 15_000);
    return marked === true && await click(p, '[data-row-press]');
}
const settings = (p, key, value) => p.evaluate((k, v) => (window.genieTest ?? window.genie).features.act({ kind: 'settings.set', key: k, value: v }).then(() => true), key, value);
/** That terminal in front: no card of it, its line with Done, and nothing lies over the lower part, where its last line stands. */
const inFrontOf = (p, id) => p.evaluate((card, pane, item) => {
    const r = document.querySelector(pane)?.getBoundingClientRect(), line = document.querySelector(item);
    if (!r) return null;
    const over = [0.1, 0.3, 0.5, 0.8].flatMap((x) => [20, 60, 120].map((up) => document.elementFromPoint(r.left + r.width * x, r.bottom - up))).filter((e) => !e?.closest(pane));
    return { cards: document.querySelectorAll(card).length, line: line?.innerText ?? null, high: Math.round(r.height), over: over.length, by: over[0]?.outerHTML.slice(0, 160) ?? null };
}, CARD, `[data-pane-slot="${id}"]`, `[data-terminal-waits="terminal-asks:${id}"]`);
const clear = (s) => s && s.cards === 0 && s.over === 0 && s.high > 200 && /Done/.test(s.line ?? '');
const front = (p) => p.evaluate(() => document.querySelector('[data-terminal-tab][data-active="true"]')?.getAttribute('data-terminal-tab') ?? null);

try {
    const g = live = await twoGenies({
        out: OUT, say, grant: { cap: 'control', scope: ['host:all'] },
        host: {
            port: 9623, agents: [{ id: ATLAS, name: 'atlas', autoApprove: true }, { id: BIRCH, name: 'birch' }],
            seed: ({ temp, workspace }) => { record = join(temp, 'genie-stub-codex-record-servers'); space = workspace; writeFileSync(join(workspace, 'asks.mjs'), ASKS); writeFileSync(join(workspace, 'prompt.mjs'), PROMPT); writeFileSync(join(workspace, 'resized.txt'), ''); writeFileSync(join(workspace, 'quiet.mjs'), "console.log('12 files are built.'); setInterval(() => {}, 1000);\n"); },
        },
        viewer: { port: 9624 },
    });
    await g.host.start(); await g.viewer.start();
    const own = () => g.host.page, here = await g.connect();
    /** Both windows of that computer: its own, and the one on the other computer. */
    const windows = () => [['there', own(), g.host], ['here', here, g.viewer]];
    for (const [, p] of windows()) { await closeWhatsNew((e) => p.evaluate(e)); await go(p, DASH); }
    const ws = await own().evaluate((id) => (window.genieTest ?? window.genie).snapshot().then((s) => s.agents.find((a) => a.id === id)?.workspaceId ?? null), ATLAS);
    await own().evaluate((w, at) => window.genieTest.features.act({ kind: 'workspace.trust', workspaceId: w, workspacePath: at }).then(() => true), ws, space);
    /** Atlas runs, and this is Genie's server as it was given it: after a new genie-host, the new one's. */
    const runs = async () => {
        writeFileSync(record, '');
        await own().evaluate((id) => window.genieTest.agents.restart(id, 'graceful').then(() => true), ATLAS);
        const server = await until(() => readFileSync(record, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).servers?.genie).filter((s) => s?.enabled && s.bearer).at(-1) ?? null, 60_000, 200);
        if (!server) throw new Error('atlas was not given Genie’s MCP server');
        return doorOf('atlas', server);
    };
    let atlas = await runs();

    const both = async (name, n, cards, ms) => { for (const [where, p] of windows()) { const s = await settled(p, n, cards, ms); check(s.ok, `${name}-${where}`, s.is); } };
    await both('0-CONTROL-nothing-waits', 0, 0);
    const first = await atlas('manageTerminals', { action: 'create', command: 'node asks.mjs' });
    const quiet = await atlas('manageTerminals', { action: 'create', command: 'node quiet.mjs' });
    check(first.ok === true && quiet.ok === true, '0b-CONTROL-atlas-opened-two-terminals', words([first, quiet]));
    await both('1-it-asks-and-the-row-the-count-and-a-card-say-so', 1, 1, 40_000);
    writeFileSync(join(space, 'again.txt'), '');
    await sleep(3_000);
    await both('1b-it-asks-again-and-counts-once', 1, 1);

    // HOW IT LOOKS: both windows, wide and narrow, dark and light.
    for (const theme of ['dark', 'light']) {
        for (const [where, p, side] of windows()) {
            await settings(p, 'theme', theme).catch(() => {}); if (where === 'here') await settings(g.viewer.page, 'theme', theme);
            await uncover(side, p);
            for (const [w, h] of [[1440, 900], [480, 800]]) {
                await p.size(w, h); await sleep(900);
                await p.shot(join(OUT, `1-it-waits-${where}-${w}-${theme}.png`));
            }
            const narrow = await look(p);
            check(narrow.row.length === 1, `1c-on-the-row-at-480-${where}-${theme}`, words(narrow));
            await p.size(1440, 900);
        }
    }

    // LOADED AGAIN, and Do Not Disturb.
    const again = async (p) => { await p.send('Page.reload', {}); await sleep(1_500); await until(() => p.evaluate(() => document.querySelector('[data-dashboard-filter="needsYou"]') !== null).catch(() => false), 60_000); await closeWhatsNew((e) => p.evaluate(e)); };
    await again(own());
    { const s = await settled(own(), 1, 1, 30_000); check(s.ok, '2-after-the-page-is-loaded-again', s.is); }
    await settings(own(), 'do_not_disturb', true);
    // What stood before it went on stays (core/approval-toasts.ts, Tynn #1768); nothing new pops.
    await sleep(2_000);
    { const s = await settled(own(), 1, 1); check(s.ok, '3-do-not-disturb-takes-nothing-away-that-stood-there', s.is); }
    await again(own());
    { const s = await settled(own(), 1, 0, 30_000); check(s.ok, '3b-loaded-again-during-it', s.is); }
    await uncover(g.host); await own().shot(join(OUT, '3-do-not-disturb.png'));
    await settings(own(), 'do_not_disturb', false);
    { const s = await settled(own(), 1, 1); check(s.ok, '3c-the-card-is-back-when-it-ends', s.is); }

    if (WIN) say('the app and genie-host ended and started again: Linux only');
    else {
        check(await g.host.leave(), '4-CONTROL-the-app-ended-and-its-host-goes-on');
        await g.host.returns();
        await go(own(), DASH);
        { const s = await settled(own(), 1, 1, 60_000); check(s.ok, '4b-in-the-window-that-was-started-again', s.is); }
    }

    // SHOW TERMINAL, on the other computer: that one is in front, among two, and it waits on until it is answered.
    await uncover(g.viewer, here);
    check(await pressInCard(here, 'Show terminal'), '6-CONTROL-Show-terminal-was-pressed-on-the-other-computer');
    check(await until(async () => await front(here) === first.terminal.id, 30_000) === true, '6b-that-terminal-is-in-front-there', words([await front(here), first.terminal.id, await here.evaluate(() => window.location.hash)]));
    for (const [w, h] of [[1440, 900], [480, 800]]) {
        await here.size(w, h); await sleep(1_200);
        const free = await until(async () => { const s = await inFrontOf(here, first.terminal.id); return clear(s) ? s : null; }, 15_000, 300);
        check(Boolean(free), `6b-nothing-lies-over-it-at-${w}`, words(free ?? await inFrontOf(here, first.terminal.id)));
        await here.shot(join(OUT, `6-show-terminal-here-${w}.png`));
    }
    await here.size(1440, 900); await sleep(900);
    await go(here, DASH);
    { const s = await settled(here, 1, 1); check(s.ok, '6b-on-another-page-the-card-is-there-again', s.is); }
    await uncover(g.viewer, here);
    check(await pressInCard(here, 'Show terminal') && await until(async () => await front(here) === first.terminal.id, 30_000) === true, '6b-CONTROL-in-front-once-more');
    { const s = await settled(own(), 1, 1); check(s.ok, '6c-it-waits-on-until-it-is-answered', s.is); }
    await uncover(g.host);
    check(await pressInCard(own(), 'Show terminal') && await until(async () => await front(own()) === first.terminal.id, 30_000) === true, '6d-and-in-front-on-its-own-computer', words([await front(own()), first.terminal.id]));

    // ANSWERED in that terminal, by hand.
    await uncover(g.viewer, here);
    const PANE = `[data-pane-slot="${first.terminal.id}"]`;
    check(await click(here, PANE), '7-CONTROL-the-terminal-has-the-keyboard');
    await here.send('Input.insertText', { text: '123456' });
    await sleep(800);
    for (const type of ['keyDown', 'keyUp']) await here.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: String.fromCharCode(13) } : {}) });
    for (const [, p] of windows()) await go(p, DASH);
    await both('7b-answered-and-gone', 0, 0);
    await here.shot(join(OUT, '7-answered.png'));

    // OPENED FOR THE PERSON: until it ends, or they say that it is done.
    const login = await atlas('manageTerminals', { action: 'create', command: 'node quiet.mjs', forPerson: true });
    check(login.visibility === 'offered', '8-the-agent-is-told-that-it-is-offered', words(login));
    await both('8b-opened-for-the-person', 1, 1);
    await uncover(g.host);
    check(await pressInCard(own(), 'Done'), '8c-CONTROL-Done-was-pressed');
    await both('8d-put-away-in-both', 0, 0);
    const shown = await atlas('manageTerminals', { action: 'create', command: 'node quiet.mjs', forPerson: true });
    await both('8e-CONTROL-another', 1, 1);
    await uncover(g.host);
    check(await pressInCard(own(), 'Show terminal') && await until(async () => await front(own()) === shown.terminal.id, 30_000) === true, '8e-CONTROL-in-front');
    check(await click(own(), '[data-terminal-waits] [data-action="terminal-done"]'), '8e-Done-on-its-page');
    await go(own(), DASH);
    await both('8f-put-away-in-both-from-its-page', 0, 0);
    // DONE WHILE ITS PROMPT STILL STANDS: the line goes, the terminal gets higher, and Node draws the prompt again. That asks nothing new.
    const stands = await atlas('manageTerminals', { action: 'create', command: 'node prompt.mjs' });
    await both('8g-CONTROL-a-prompt-of-Node', 1, 1, 40_000);
    await uncover(g.host);
    check(await pressInCard(own(), 'Show terminal') && await until(async () => await front(own()) === stands.terminal.id, 30_000) === true, '8g-CONTROL-in-front');
    await sleep(1_500);
    const sizes = () => readFileSync(join(space, 'resized.txt'), 'utf8').length, drawn = sizes();
    check(await click(own(), '[data-terminal-waits] [data-action="terminal-done"]'), '8g-CONTROL-Done-on-its-page');
    check(await until(() => sizes() > drawn, 15_000, 200) === true, '8g-CONTROL-its-terminal-got-another-size', words([drawn, sizes()]));
    await sleep(2_500);
    await own().shot(join(OUT, '8-done-and-the-prompt-stands.png'));
    check(await own().evaluate(() => document.querySelector('[data-terminal-waits]') === null), '8h-the-line-stays-away');
    await go(own(), DASH);
    await both('8h-the-prompt-drawn-again-is-no-new-ask', 0, 0);
    await atlas('manageTerminals', { action: 'write', id: stands.terminal.id, text: '123456', enter: true });
    await both('8i-after-a-line-was-entered-it-asks-anew', 1, 1);
    await atlas('manageTerminals', { action: 'write', id: stands.terminal.id, text: String.fromCharCode(3), enter: false });
    await both('8j-CONTROL-it-has-ended', 0, 0);
    const last = await atlas('manageTerminals', { action: 'create', command: 'node quiet.mjs', forPerson: true });
    await both('9-CONTROL-another', 1, 1);
    // Ctrl+C: what runs in it ends, and the terminal with it.
    await atlas('manageTerminals', { action: 'write', id: last.terminal.id, text: String.fromCharCode(3), enter: false });
    await both('9b-it-has-ended-and-is-gone', 0, 0);

    // ENDED WITH ITS HOST: a terminal ends when genie-host does (main/pty-ledger.ts), and then nothing waits. The stop itself counts in its own window.
    if (!WIN) {
        const lost = await atlas('manageTerminals', { action: 'create', command: 'node quiet.mjs', forPerson: true });
        await both('10-CONTROL-one-waits-as-genie-host-is-killed', 1, 1);
        const pid = () => JSON.parse(readFileSync(join(g.host.runtime, 'host.json'), 'utf8')).pid, was = pid();
        process.kill(was, 'SIGKILL');
        check(await until(() => { try { return pid() !== was && alive(pid()); } catch { return false; } }, 90_000, 500) === true, '10-CONTROL-genie-host-is-a-new-one');
        // The other computer asks to be let in again, and the person at the host does that.
        await g.allow();
        // Another one then: it comes to both windows, so both hear the new host, and it is the only one there.
        atlas = await runs();
        const next = await atlas('manageTerminals', { action: 'create', command: 'node quiet.mjs', forPerson: true });
        check(next.ok === true && next.terminal.id !== lost.terminal.id, '10-CONTROL-another-after-it', words(next));
        for (const [where, p] of windows()) {
            const only = await until(async () => { const s = await look(p).catch(() => null); return s && s.row.join() === '1 terminal' && s.cards.join() === `terminal-asks:${next.terminal.id}` ? s : null; }, 90_000, 500);
            check(Boolean(only), `10b-the-one-that-ended-with-its-host-is-gone-${where}`, words(only ?? await look(p).catch(String)));
        }
    }
} catch (error) {
    check(false, 'the-row-ran-to-its-end', `${error.stack ?? error}`);
    if (live) for (const s of [live.host, live.viewer]) await s.page?.shot(join(OUT, `at-the-failure-${s.name}.png`)).catch(() => {});
}
await over();
