#!/usr/bin/env node
/**
 * AGENTS' MAIL IS ONE THIN LINE IN THE CHAT (Tynn #1772), in the real app over one busy conversation: messages, thinking, and thirty mails
 * among them, one that could not be delivered, two of a council's and the person's own answer to a question.
 *
 *   1. Each stretch of mail is one line of one row at 1440, 1050 and 480; the person's answer stands in their words; no JSON anywhere.
 *   2. One that could not be delivered is seen without opening the line.
 *   4. In the list the person whose agent wrote can be read, also with long names, and the workspace gives way first; both ends whole for
 *      the pointer and the keyboard (Tynn #1802).
 *   3. A press opens the list and moves nothing above it; by the keyboard too. An entry opens its message in the AgentInbox.
 *
 *   node scripts/chat-mail-cdp.mjs [out-dir]        CHAT_MAIL_PICTURES=1: the pictures alone, of any version of the chat
 *
 * Pictures light and dark. `### chat-mail <check>=PASS|FAIL`, then `### chat-mail=`.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const PORT = Number(process.env.CHAT_MAIL_CDP_PORT ?? 9617), WIN = process.platform === 'win32', BEGAN = Date.now(), ONLY_PICTURES = process.env.CHAT_MAIL_PICTURES === '1';
const OUT = resolve(process.argv[2] ?? 'ci-out/chat-mail');
const failures = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const check = (ok, name, detail = '') => { console.log(`### chat-mail ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${JSON.stringify(detail).slice(0, 900)}`}`); if (!ok) failures.push(name); };
mkdirSync(OUT, { recursive: true });

const root = mkdtempSync(join(tmpdir(), 'chat-mail-')), workspace = join(root, 'orbit-api'), genie = join(root, '.genie'), log = join(OUT, 'electron.log');
for (const dir of [workspace, join(root, 'AppData', 'Roaming'), join(root, 'AppData', 'Local')]) mkdirSync(dir, { recursive: true });
const env = {
    ...process.env, HOME: root, USERPROFILE: root, APPDATA: join(root, 'AppData', 'Roaming'), LOCALAPPDATA: join(root, 'AppData', 'Local'), GENIE_HOME: genie,
    XDG_CONFIG_HOME: join(root, '.config'), XDG_DATA_HOME: join(root, '.local', 'share'), GENIE_PAGE_PROBE: '1',
};
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete env[name];
execFileSync(process.execPath, [resolve('scripts/smoke-seed.mjs')], { cwd: workspace, env, stdio: 'pipe', windowsHide: true });
seedWhatsNewSeen(genie);
const runtime = join(genie, 'runtime'), agents = JSON.parse(readFileSync(join(runtime, 'agents.json'), 'utf8')), ATLAS = agents.find((a) => a.name === 'atlas').id, WREN = agents.find((a) => a.name === 'wren').id;

// ONE BUSY MORNING. Every word is made up.
const now = Date.now(), min = 60_000, start = now - 70 * min, iso = (ms) => new Date(ms).toISOString();
const rows = [], put = (at, message) => rows.push(JSON.stringify({ position: rows.length + 1, message: { ...message, writtenByRun: 'run-before' }, run_id: null, recorded_at: iso(at) }));
const said = (at, speaker, text) => put(at, { kind: 'message', speaker, peerName: null, text });
const messages = [], NOTES = ['The accounts migration is through on the copy; two rows had no owner and are listed in the notes.', 'Can you hold the cache change until the suite has run once more?', 'Suite is green on both systems: 4,212 tests, nothing skipped.', 'I take the retry in the queue worker. You keep the schema.', 'The search index is rebuilt; the first page answers in 40 ms.'];
const mail = (at, over = {}) => { const n = messages.length; messages.push({ seq: n + 1, id: `msg_${String(n).padStart(32, '0')}`, from: n % 2 ? ATLAS : WREN, to: n % 2 ? WREN : ATLAS, text: NOTES[n % NOTES.length], attachments: [], sentAt: iso(at), readAt: iso(at + 1_000), ...over }); return messages.at(-1).id; };
const council = (at, subject, body) => mail(at, { from: 'app:genie:councils', to: ATLAS, text: JSON.stringify({ council: { id: 'council_kit', name: 'Kit' }, you_are: 'required', ref: 'orbit-api-0047', project: 'orbit-api', ...body }, null, 2), app: { source: { kind: 'genie', id: 'councils', name: 'Councils', workspaceId: 'tynn' }, label: 'Councils', subject, level: 'info' } });
for (let n = 0; n < 6; n += 1) {
    const at = start + n * 4 * min;
    put(at, { kind: 'turn', n: n + 1, by: 'you' });
    said(at, 'you', `Step ${n + 1}: go on with the accounts and tell me what is left.`);
    said(at + 2 * min, 'agent', `Step ${n + 1} is done. The owners are filled in and the old column is gone. What is left is the report page, which still reads the old name.`);
}
const busy = start + 26 * min;
put(busy, { kind: 'turn', n: 7, by: 'you' });
said(busy, 'you', 'Move the billing page to the new accounts table and ask wren to look at the queue.');
for (let i = 0; i < 5; i += 1) mail(busy + min + i * 25_000);
council(busy + 3.5 * min, 'Your vote is needed on orbit-api-0047', { event: 'round_opened', tier: 'required' });
said(busy + 5 * min, 'agent', 'The billing page reads the new table. I asked wren about the queue and go on with the tests meanwhile.');
// Three of another person's agents, one with names as long as they come, and what was answered to it.
const PERSON = 'Alexandra Montgomery', AWAY = 'peer:ws_visiting:release-coordinator@customer-portal-rewrite', NEAR = 'peer:ws_visiting:helper@sample-project', at2 = { station: 'ws_visiting', stationName: PERSON };
const AWAY_ONES = [];
for (let i = 0; i < 12; i += 1) {
    const over = i === 4 ? { from: NEAR, to: ATLAS, origin: { ...at2, id: 'their_1' } } : i === 5 ? { from: AWAY, to: ATLAS, origin: { ...at2, id: 'their_2' } } : i === 6 ? { from: ATLAS, to: AWAY, outbound: { ...at2, state: 'delivered', attempts: 1, deliveredAt: iso(busy + 10 * min) } } : null;
    const id = mail(busy + 6 * min + i * 30_000, over ?? {});
    if (over) AWAY_ONES.push(id);
}
const ANSWER = mail(busy + 13 * min, { from: 'human', to: ATLAS, text: 'Answer to your question q_90ef0195-4818-43f9-9273-3442f387948c:\n- **Old column** — Drop the old column now, or keep it for one release?\n  → Keep it for one release\n  Note: the report page of the finance team still reads it' });
mail(busy + 14 * min);
council(busy + 15 * min, 'A vote on orbit-api-0047: 2 of 3', { event: 'vote_recorded' });
const LOST = mail(busy + 16 * min, { from: ATLAS, to: WREN, readAt: null, deliveryRefusal: { attempts: 5, reason: 'wren is paused: its account is at its limit until 14:00.', at: iso(busy + 17 * min) } });
said(busy + 18 * min, 'agent', 'I keep the old column for one release and note it in the plan. Two things are left:\n\n1. the report page\n2. the retry in the queue, which wren has');
for (let i = 0; i < 8; i += 1) mail(busy + 19 * min + i * 40_000);
mkdirSync(join(runtime, 'sessions'), { recursive: true });
writeFileSync(join(runtime, 'sessions', `${createHash('sha256').update(`genie:agent:${ATLAS}:thread`).digest('hex').slice(0, 32)}.jsonl`), `${rows.join('\n')}\n`);
mkdirSync(join(runtime, 'inbox'), { recursive: true });
const N = messages.length;
writeFileSync(join(runtime, 'inbox', 'mail.json'), JSON.stringify({ messages, cursors: { human: N, [ATLAS]: N, [WREN]: N - 9 }, lastSeq: N, v1Import: { at: iso(now - 864e5), sawV1: false, imported: 0, kept: 0, notes: [] } }));

const out = openSync(log, 'a'), args = ['.', `--remote-debugging-port=${PORT}`, ...(WIN ? [] : ['--no-sandbox'])];
if (!WIN && ['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '')) args.push(`--ozone-platform=${process.env.XDG_SESSION_TYPE}`);
const app = spawn(createRequire(import.meta.url)('electron'), args, { env, stdio: ['ignore', out, out], detached: !WIN });
const hostPid = () => { try { return JSON.parse(readFileSync(join(runtime, 'host.json'), 'utf8')).pid ?? null; } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function stop() {
    const host = hostPid();
    if (WIN) return (await endOwnRun({ app, hostPid: host, since: BEGAN })).ok;
    for (const signal of ['SIGTERM', 'SIGKILL']) {
        try { process.kill(-app.pid, signal); } catch { /* gone */ }
        if (host !== null && alive(host)) { try { process.kill(host, signal); } catch { /* gone */ } }
        await sleep(3_000);
    }
    return host === null || !alive(host);
}
let p = null;
const theme = (to) => p.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
const picture = async (name) => { for (const to of ['dark', 'light']) { await theme(to); await sleep(200); await p.shot(join(OUT, `${name}_${to}.png`)); } };
const CHAT = `[data-chat="pinned"][data-chat-subject="${ATLAS}"]`;
/** What the chat draws, row by row. */
const drawn = () => p.evaluate((chat) => {
    const s = document.querySelector(`${chat} [data-chat-scroll]`), box = s.getBoundingClientRect();
    return {
        words: s.textContent, sideways: s.scrollWidth - s.clientWidth,
        rows: [...s.querySelectorAll('[data-chat-message]')].map((m) => { const r = m.getBoundingClientRect(); return { id: m.dataset.chatMessage, who: m.dataset.who, mails: Number(m.dataset.mailLine ?? 0), high: Math.round(r.height), top: Math.round(r.top - box.top), says: m.textContent.slice(0, 90), lost: m.querySelector('[data-mail-lost]')?.textContent ?? null }; }),
    };
}, CHAT);
const at = (sel) => p.evaluate((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r ? { x: r.left + Math.min(60, r.width / 2), y: r.top + r.height / 2 } : null; }, sel);
const click = async (sel) => { const spot = await at(sel); if (!spot) throw new Error(`nothing to press: ${sel}`); for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await p.send('Input.dispatchMouseEvent', { type, ...spot, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: 1 }); };
const key = async (name, code, text) => { await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: code, ...(text ? { text } : {}) }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code: name === ' ' ? 'Space' : name, windowsVirtualKeyCode: code }); };
const list = () => p.evaluate((chat) => document.querySelectorAll(`${chat} [data-mail-entry]`).length, CHAT);

try {
    const target = await until(async () => mainWindow(await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()), 120_000, 500);
    if (!target) throw new Error('the window never appeared on its debugger port');
    p = await Page.connect(target.webSocketDebuggerUrl);
    await waitForPageProbe(p);
    await p.size(1440, 900);
    await closeWhatsNew((e) => p.evaluate(e));
    await p.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; }, ATLAS);
    if (!(await until(() => p.evaluate((sel) => document.querySelector(sel)?.textContent.includes('the retry in the queue, which wren has') === true, CHAT), 60_000))) throw new Error('the conversation is not drawn');
    for (const [width, height] of [[1440, 900], [1050, 800], [480, 900]]) {
        await p.size(width, height);
        await sleep(1_500);
        if (!(await p.evaluate((sel) => (document.querySelector(sel)?.getBoundingClientRect().width ?? 0) > 0, CHAT))) await p.evaluate((id) => { window.location.hash = `#genie://dashboard?group=workspace&chat=${id}`; }, ATLAS);
        await until(() => p.evaluate((sel) => (document.querySelector(sel)?.getBoundingClientRect().width ?? 0) > 0, CHAT), 10_000);
        // In a narrow window the chat is folded to its strip, still drawn and out of sight: it is opened as the person opens it.
        const there = await until(() => p.evaluate((sel) => { const c = document.querySelector(sel); if (c && ['docked', 'over'].includes(c.dataset.chatPlace)) return c.dataset.chatPlace; document.querySelector('[data-chat-strip]')?.click(); return null; }, CHAT), 15_000);
        check(Boolean(there), `1-${width}-CONTROL-the-chat-is-open`, there);
        await sleep(500);
        await picture(`1-conversation-${width}`);
        if (ONLY_PICTURES) continue;
        const seen = await drawn(), lines = seen.rows.filter((r) => r.mails > 0), last = lines.at(-1);
        check(lines.map((l) => l.mails).join() === '6,12,3,8', `1-${width}-each-stretch-is-one-line`, seen.rows.map((r) => [r.who, r.mails, r.says]));
        check(lines.every((l) => l.high > 0 && l.high <= 24), `1-${width}-of-one-rows-height`, lines.map((l) => l.high));
        check(seen.rows.some((r) => r.id === ANSWER && r.says.includes('Old column: Keep it for one release')), `1-${width}-the-persons-answer-in-their-words`, seen.rows.find((r) => r.id === ANSWER));
        check(!/[{}]|"event"/.test(seen.words) && seen.sideways <= 0, `1-${width}-no-JSON-and-no-scrolling-sideways`, { sideways: seen.sideways });
        check(lines[2]?.lost === '1 not delivered' && lines.filter((l) => l.lost !== null).length === 1, `2-${width}-what-was-not-delivered-is-seen`, lines.map((l) => l.lost));
        const counts = await p.evaluate((chat) => [...document.querySelectorAll(`${chat} [data-mail-count]`)].map((c) => [c.textContent, c.getBoundingClientRect().right <= c.parentElement.getBoundingClientRect().right + 1 && c.scrollWidth <= c.clientWidth + 1]), CHAT);
        check(counts.length === 4 && counts.every(([, whole]) => whole), `1-${width}-how-many-is-never-cut-short`, counts);
        // The third line: the one with the council's vote and what was not delivered.
        const LINE = `${CHAT} [data-chat-message="${lines[2]?.id}"]`;
        await p.evaluate((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); }, LINE);
        await sleep(400);
        const before = await drawn();
        await click(`${LINE} [data-action="mail-line"]`);
        await sleep(400);
        const open = await drawn(), above = (all) => all.rows.slice(0, all.rows.findIndex((r) => r.id === lines[2]?.id) + 1).map((r) => r.top);
        check((await list()) === 3 && above(open).every((top, i) => Math.abs(top - above(before)[i]) <= 1), `3-${width}-a-press-opens-the-list-and-moves-nothing-above-it`, { list: await list(), before: above(before).slice(-3), now: above(open).slice(-3) });
        check(open.words.includes('A vote on orbit-api-0047: 2 of 3') && open.words.includes('wren is paused') && !/[{}]|"event"/.test(open.words) && open.sideways <= 0, `3-${width}-the-list-says-what-and-why-not`, { sideways: open.sideways });
        await picture(`3-list-${width}`);
        await p.evaluate((sel) => { document.querySelector(sel)?.focus(); }, `${LINE} [data-action="mail-line"]`);
        await key('Enter', 13, '\r');
        await sleep(300);
        const shut = await list();
        await key(' ', 32, ' ');
        await sleep(300);
        check(shut === 0 && (await list()) === 3, `3-${width}-Enter-closes-it-and-Space-opens-it`, { shut, again: await list() });
        await click(`${LINE} [data-action="mail-line"]`);
        // 4. The stretch with another person's agents.
        const THEIRS = `${CHAT} [data-chat-message="${lines[1]?.id}"]`;
        await p.evaluate((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'start' }); }, THEIRS);
        await click(`${THEIRS} [data-action="mail-line"]`);
        await sleep(400);
        const ends = await p.evaluate((ids) => ids.map((id) => {
            const entry = document.querySelector(`[data-mail-entry="${id}"]`), part = (n) => entry?.querySelector(`[data-mail-${n}]`), row = entry?.getBoundingClientRect();
            const whole = (e) => { const range = document.createRange(); range.selectNodeContents(e); return range.getBoundingClientRect().width <= e.getBoundingClientRect().width + 0.1; };
            const of = (n) => { const e = part(n); if (!e) return null; const r = e.getBoundingClientRect(); return { says: e.textContent, whole: whole(e), wide: Math.round(r.width), inside: r.left >= row.left && r.right <= row.right }; };
            return { agent: of('agent'), workspace: of('workspace'), person: of('person'), words: Math.round(part('preview')?.getBoundingClientRect().width ?? 0) };
        }), AWAY_ONES);
        check(ends.length === 3 && ends.every((e) => e.person?.says === `@${PERSON}` && e.person.whole && e.person.inside), `4-${width}-the-person-can-be-read`, ends);
        check(ends.every((e) => e.agent?.whole || (e.workspace?.wide ?? 99) <= 16), `4-${width}-the-workspace-gives-way-first`, ends);
        check(ends.every((e) => e.words >= 60), `4-${width}-and-the-words-still-have-room`, ends.map((e) => e.words));
        if (width === 480) check(ends.some((e) => e.workspace?.whole === false), '4-480-CONTROL-there-is-too-little-room-for-all', ends);
        await picture(`4-whose-agent-${width}`);
        // By the keyboard, then by the pointer.
        const LONG = `[data-open-mail="${AWAY_ONES[1]}"]`, WHOLE = `release-coordinator@customer-portal-rewrite@${PERSON} → atlas`;
        const tip = () => p.evaluate(() => { const t = document.querySelector('[role="tooltip"]'), r = t?.getBoundingClientRect(); return t ? { says: t.textContent, inside: r.left >= 0 && r.right <= window.innerWidth && r.top >= 0 && r.bottom <= window.innerHeight } : null; });
        const told = (t) => t !== null && t.says.includes(WHOLE) && t.inside;
        await p.evaluate((sel) => { document.querySelector(sel)?.focus(); }, LONG);
        await sleep(600);
        const byKey = await tip();
        await picture(`4-who-wrote-whole-${width}`);
        await p.evaluate(() => { document.activeElement?.blur(); });
        await sleep(200);
        const none = await tip(), spot = await at(LONG);
        if (spot) await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...spot, button: 'none' });
        await sleep(600);
        const byPointer = await tip();
        check(told(byKey) && none === null && told(byPointer), `4-${width}-both-ends-whole-by-the-keyboard-and-by-the-pointer`, { byKey, none, byPointer });
        await p.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, button: 'none' });
        await click(`${THEIRS} [data-action="mail-line"]`);
        check(last !== undefined, `1-${width}-CONTROL-the-newest-stretch-is-there`);
    }
    if (!ONLY_PICTURES) {
        await p.size(1440, 900);
        await sleep(800);
        const third = (await drawn()).rows.filter((r) => r.mails > 0)[2], LINE = `${CHAT} [data-chat-message="${third.id}"]`;
        await p.evaluate((sel) => { document.querySelector(sel)?.scrollIntoView({ block: 'center' }); }, LINE);
        await click(`${LINE} [data-action="mail-line"]`);
        await sleep(300);
        await click(`${LINE} [data-open-mail="${LOST}"]`);
        const route = await until(() => p.evaluate((id) => (decodeURIComponent(window.location.hash).includes(id) ? window.location.hash : null), LOST), 10_000);
        check(Boolean(route), '3-an-entry-opens-its-message-in-the-AgentInbox', route ?? (await p.evaluate(() => window.location.hash)));
        await sleep(800);
        await picture('4-opened-in-the-inbox');
    }
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    try { await p?.shot(join(OUT, '99-at-the-failure.png')); } catch { /* gone */ }
} finally {
    p?.close();
    check(await stop(), 'z-everything-started-is-ended');
    if (failures.length > 0) console.log(readFileSync(log, 'utf8').slice(-3000));
    try { rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch { /* the runner cleans up */ }
}
console.log(`### chat-mail=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
process.exit(failures.length === 0 ? 0 : 1);
