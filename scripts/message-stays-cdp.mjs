#!/usr/bin/env node
/**
 * A MESSAGE THE PERSON SENT STAYS IN THE CHAT WHILE AGENTS WRITE TO EACH OTHER (Tynn #1718), in the real app: two Genies and the relay
 * between them, and a phone on Linux, on a TEST MACHINE, never a desktop.
 *
 *   node scripts/message-stays-cdp.mjs [out-dir]
 *
 * atlas has fifty mails of 3 KB and a long chat, and wren sends it another one every second and a half for as long as this runs, through the AgentInbox as an agent does. Each page looks at
 * every frame it draws, from before the press on: is the message there, once, and can it be seen, or does a line say where it is? Sent to atlas at work, to bolt at rest,
 * for more than a minute of one turn, with the chat beside an agent, over the page in a narrow window and beside the Dashboard; with the reader further up; with an agent that asks,
 * where the line that says where the message is may cover nothing, at 1440 and at 480; with every window off the screen; with the page loaded again
 * in the middle, in the seconds it can be taken back, after a refusal, before the answer from another computer and on a phone; from another computer, with the link lost before the answer and with no link at all; from a phone.
 *
 * One picture of each state, light and dark. `### message-stays <check>=PASS|FAIL`, then `### message-stays=`.
 */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { codex, inbox, record, startAgent } from './agent-doors.mjs';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { Page, twoGenies, until } from './two-genies-relay.mjs';
import { inFront, windowsAway } from './windows-away.mjs';

const WIN = process.platform === 'win32', OUT = resolve(process.argv[2] ?? 'ci-out/message-stays'), PHONE_PORT = 9596;
const ATLAS = `agent_${'17180001'.repeat(4)}`, BOLT = `agent_${'17180002'.repeat(4)}`, WREN = `agent_${'17180003'.repeat(4)}`, ROOK = `agent_${'17180004'.repeat(4)}`;
const failures = [], require = createRequire(import.meta.url), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const check = (ok, name, detail = '') => { console.log(`### message-stays ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${JSON.stringify(detail).slice(0, 900)}`}`); if (!ok) failures.push(name); };
let g = null, p = null, remote = null, phone = null, phoneApp = null, mail = null, ending = false;
const over = async () => {
    if (ending) return;
    ending = true;
    clearInterval(mail);
    phone?.close(); remote?.close();
    if (phoneApp?.pid) { try { process.kill(-phoneApp.pid, 'SIGKILL'); } catch { /* gone */ } }
    if (g && failures.length > 0) { console.log('--- the host log'); for (const line of g.host.log().split('\n').slice(-40)) console.log(line.slice(0, 240)); }
    if (g) check(await g.end().catch(() => false), 'z-everything-started-is-ended');
    console.log(`### message-stays=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`);
    process.exit(failures.length === 0 ? 0 : 1);
};
if (process.env.CI !== 'true' && process.env.GENIE_TEST_MACHINE !== '1') { console.error('refused: this runs only on CI or a test machine'); process.exit(2); }
setTimeout(() => { check(false, 'the-15-min-cap'); void over(); }, 15 * 60_000).unref();
mkdirSync(OUT, { recursive: true });

const own = mkdtempSync(join(tmpdir(), 'message-stays-')), stub = join(own, 'claude.mjs'), bin = join(own, 'bin');
copyFileSync(resolve('scripts/esc-unsend-stub-claude.mjs'), stub); chmodSync(stub, 0o755);
const turns = () => { try { return readFileSync(join(own, 'esc-unsend-turns.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const received = () => { try { return readFileSync(join(own, 'esc-unsend-received.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
if (!WIN) {
    mkdirSync(bin);
    writeFileSync(join(bin, 'tailscale'), `#!/bin/sh
[ "$1" = status ] && echo '{"BackendState":"Running","Self":{"TailscaleIPs":["127.0.0.1"]},"CurrentTailnet":{"MagicDNSEnabled":false}}' && exit 0
exit 1
`);
    chmodSync(join(bin, 'tailscale'), 0o755);
    process.env.PATH = `${bin}:${process.env.PATH}`;
}
process.env.GENIE2_CLAUDE_BINARY = stub;
// Its look for updates at the start is not what this is about: a message is refused until it is over.
process.env.GENIE_TEST_STARTUP_LIMIT_MS = '4000';
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CONFIG_DIR', 'CLAUDE_CODE_OAUTH_TOKEN']) delete process.env[name];

/** Made-up words, so many characters of them. */
const SAID = 'The suite is read against the plan before the next step; each failure gets its own note. ', words = (n) => SAID.repeat(Math.ceil(n / SAID.length)).slice(0, n);
function seed(side) {
    const { runtime } = side;
    writeFileSync(record(side), '');
    const iso = (ms) => new Date(ms).toISOString(), now = Date.now(), N = 50;
    mkdirSync(join(runtime, 'inbox'), { recursive: true });
    const messages = Array.from({ length: N }, (_, i) => ({ seq: i + 1, id: `msg_${String(i).padStart(32, '0')}`, from: i % 2 ? ATLAS : WREN, to: i % 2 ? WREN : ATLAS, text: words(3_000), attachments: [], sentAt: iso(now - (N - i) * 60_000), readAt: iso(now - (N - i) * 60_000) }));
    writeFileSync(join(runtime, 'inbox', 'mail.json'), JSON.stringify({ messages, cursors: { human: N, [ATLAS]: N, [BOLT]: N, [WREN]: N, [ROOK]: N }, lastSeq: N, v1Import: { at: iso(now - 864e5), sawV1: false, imported: 0, kept: 0, notes: [] } }));
    mkdirSync(join(runtime, 'sessions'), { recursive: true });
    for (const [id, rounds] of [[ATLAS, 300], [BOLT, 12], [ROOK, 12]]) {
        const lines = [], put = (message) => lines.push(JSON.stringify({ position: lines.length + 1, message: { ...message, writtenByRun: 'run-before' }, run_id: null, recorded_at: iso(now - 7_200_000 + lines.length * 1_000) }));
        for (let n = 1; n <= rounds; n += 1) {
            put({ kind: 'turn', n, by: 'you' });
            put({ kind: 'message', speaker: 'you', peerName: null, text: `Question ${n}: what is left of part ${n}?` });
            put({ kind: 'tool', toolCallId: `t${n}`, name: null, title: 'npm test', status: 'completed', toolKind: 'execute', rawInput: { command: 'npm test' }, output: words(700) });
            put({ kind: 'message', speaker: 'agent', peerName: null, text: `Answer ${n}. ${words(500)}` });
        }
        writeFileSync(join(runtime, 'sessions', `${createHash('sha256').update(`genie:agent:${id}:thread`).digest('hex').slice(0, 32)}.jsonl`), `${lines.join('\n')}\n`);
    }
}

const theme = (page, to) => page.evaluate((t) => { document.documentElement.classList.toggle('dark', t === 'dark'); document.documentElement.setAttribute('data-theme', t); return true; }, to);
const picture = async (name, page = p) => { for (const to of ['dark', 'light']) { await theme(page, to); await page.shot(join(OUT, `${name}_${to}.png`)); } await theme(page, 'dark'); };
const go = (page, route) => page.evaluate((r) => { window.location.hash = r; return true; }, route);
const onDesktop = (id) => { const chat = `[data-chat="pinned"][data-chat-subject="${id}"]`, box = `${chat} [data-chat-composer] [data-react-fancy-prompt-input]`; return { chat, field: `${box} textarea, ${box} [contenteditable="true"]`, send: `${box} [data-react-fancy-prompt-input-send]`, scroll: `${chat} [data-chat-scroll]` }; };
const ON_PHONE = { chat: '[data-mobile-panel="chat"]', field: '[data-mobile-composer] textarea', send: '[data-mobile-composer] [data-action="send-prompt"]', scroll: '[data-mobile-panel="chat"]' };

/**
 * Looks at every frame this page draws, for the message with these words: what there is of it, from when on. Read right AFTER the frame is drawn
 * (a message posted in it is the next thing the page does). Before, it was read as the frame began: where the window had become lower, or a
 * card had come under the chat, that is the chat before the page answered it, which happens later in the same frame and is never on the
 * screen. It counted as out of view for one frame, and on a slow machine one frame is longer than the 250 ms allowed.
 */
function look(mark, at) {
    window.__stays?.stop();
    const from = performance.now(), log = [];
    let on = true;
    const after = new MessageChannel();
    after.port1.onmessage = () => {
        if (!on) return;
        const chat = document.querySelector(at.chat), box = document.querySelector(at.field), view = document.querySelector(at.scroll)?.getBoundingClientRect();
        const its = [...(chat?.querySelectorAll('[data-chat-message][data-who="you"]') ?? [])].filter((m) => m.querySelector('[data-chat-user-text]')?.textContent.includes(mark));
        const r = its[0]?.getBoundingClientRect(), least = Math.min(24, (r?.height ?? 0) / 2), seen = Boolean(r && view && r.height > 0 && r.bottom >= view.top + least && r.top <= Math.min(view.bottom, window.innerHeight) - least);
        const line = chat?.parentElement?.querySelector('[data-sent-place]'), named = Boolean(line?.textContent.includes(mark.slice(0, 20)) || document.querySelector('[data-chat-jump]')?.textContent.includes('Your message is below'));
        const state = !chat ? 'no chat' : [(box?.value ?? box?.textContent ?? '').includes(mark) ? 'box' : '', its.length > 0 ? `${its.length}${seen ? (named ? ' seen, and said again' : ' seen') : named ? ' named' : ' off'}${its[0].hasAttribute('data-chat-held') ? ` ${its[0].querySelector('[data-chat-send-state]')?.dataset.chatSendState ?? 'copy'}` : ' row'}` : ''].filter(Boolean).join('+') || 'NOWHERE';
        // Out of view and not named: with it, where everything was, for whoever reads why.
        const where = () => { const el = document.querySelector(at.scroll), rows = [...(chat?.querySelectorAll('[data-chat-message]') ?? [])]; return { row: r ? [Math.round(r.top), Math.round(r.height)] : null, view: view ? [Math.round(view.top), Math.round(view.height)] : null, scroll: el ? [Math.round(el.scrollTop), el.scrollHeight, el.clientHeight] : null, rows: rows.length, after: rows.slice(rows.indexOf(its[0]) + 1).map((m) => `${m.dataset.who} ${Math.round(m.getBoundingClientRect().height)}`).slice(0, 8), busy: chat?.dataset.chatBusy ?? null, jump: document.querySelector('[data-chat-jump]') !== null }; };
        if (log.at(-1)?.[1] !== state) log.push([Math.round(performance.now() - from), state, ...(/ off|NOWHERE/.test(state) ? [where()] : [])]);
        requestAnimationFrame(frame);
    };
    const frame = () => { after.port2.postMessage(0); };
    requestAnimationFrame(frame);
    window.__stays = { log, t0: Date.now(), stop: () => { on = false; } };
    return true;
}
const logOf = (page) => page.evaluate(() => window.__stays.log);
const last = async (page) => (await logOf(page)).at(-1)?.[1] ?? '';
/** Types it and presses Send, as a person does; watched from before the press. */
async function send(page, mark, at) {
    if (!(await until(() => page.evaluate((s) => { const f = document.querySelector(s); f?.focus(); return f !== null && document.activeElement === f; }, at.field), 30_000))) throw new Error(`no message box for ${mark}`);
    await page.send('Input.insertText', { text: mark });
    await page.evaluate(look, mark, at);
    await sleep(200);
    if (!(await until(() => page.evaluate((s) => { const b = document.querySelector(s); if (!b || b.disabled) return false; b.click(); return true; }, at.send), 10_000))) throw new Error(`not sent: ${mark}`);
}
/** A small picture into the box, as a person picks one. */
const attach = (page, at) => page.evaluate((field, png) => {
    const input = document.querySelector(field)?.closest('[data-react-fancy-prompt-input]')?.querySelector('input[type="file"]');
    if (!input) return false;
    const dt = new DataTransfer(); dt.items.add(new File([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], 'header.png', { type: 'image/png' }));
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
}, at.field, 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
/** What the chat and its box have of these words now, once the page is there. */
const standing = (page, mark, at) => page.evaluate((words, where) => {
    const box = document.querySelector(where.field), its = [...document.querySelectorAll(`${where.chat} [data-chat-message][data-who="you"]`)].filter((m) => m.querySelector('[data-chat-user-text]')?.textContent.includes(words));
    return box === null ? null : { rows: its.length, state: its[0]?.querySelector('[data-chat-send-state]')?.dataset.chatSendState ?? (its[0]?.hasAttribute('data-chat-held') ? 'copy' : its.length > 0 ? 'row' : 'none'), says: its[0]?.querySelector('[data-chat-send-error]')?.textContent ?? null, box: (box.value ?? box.textContent ?? '').includes(words) };
}, mark, at).catch(() => null);
/** The page is loaded again, with nothing said to it first, and its chat is there. `at.route`: where its page opens anew on another one (another computer's window). */
async function reload(page, at, meanwhile = () => {}) {
    await page.evaluate(() => { window.__before = true; setTimeout(() => window.location.reload(), 0); return true; });
    await sleep(500);
    meanwhile();
    return Boolean(await until(() => page.evaluate((a) => {
        if (window.__before === true) return false;
        // As a person goes back to it, once a chat is there to go from.
        if (a.route && document.querySelector(a.field) === null && document.querySelector('[data-chat]') !== null) window.location.hash = a.route;
        return document.querySelector(a.field) !== null && document.querySelectorAll(`${a.chat} [data-chat-message]`).length > 2;
    }, at).catch(() => false), 120_000, 500));
}
/** A refused one is taken back into the box, and the page is loaded again before it is sent: it stands in the chat again, as it was. */
async function editAndReload(page, name, mark, at, meanwhile) {
    await press(page, at, 'edit-send', mark);
    const edited = await until(async () => { const now = await standing(page, mark, at); return now?.rows === 0 && now.box ? now : null; }, 20_000, 200);
    check(Boolean(edited), `${name}-CONTROL-edit-puts-it-in-the-box`, edited ?? await standing(page, mark, at));
    check(await reload(page, at, meanwhile), `${name}-CONTROL-the-page-is-there-after-edit`);
    const back = await until(async () => { const now = await standing(page, mark, at); return now?.rows === 1 ? now : null; }, 20_000, 200);
    check(back?.state === 'refused' && !back.box, `${name}-loaded-again-while-it-was-edited-it-stands-there`, back ?? await standing(page, mark, at));
}
/** The button under the message with these words: another one may stand there unsent too. */
const press = (page, at, action, mark) => page.evaluate((s, a, words) => { const b = [...document.querySelectorAll(`${s} [data-chat-message][data-who="you"]`)].find((m) => m.querySelector('[data-chat-user-text]')?.textContent.includes(words))?.querySelector(`[data-action="${a}"]`); if (!b || b.disabled) return false; b.click(); return true; }, at.chat, action, mark);
const reached = (mark) => received().filter((r) => r.text.includes(mark)).length;
/** From the press on: there in every frame, once, and at the end the host's own row. */
async function judge(page, name, mark, { watch = 8_000, ms = 60_000, off = false, reached: arrives = true } = {}) {
    const row = Boolean(await until(async () => / row$/.test(await last(page)), ms, 100));
    await sleep(watch);
    const log = await logOf(page), there = log.slice(Math.max(0, log.findIndex(([, s]) => /\d (seen|off|named)/.test(s)))), states = there.map(([, s]) => s);
    check(row, `${name}-the-hosts-own-row-comes`, log);
    check(!log.some(([, s]) => s.includes('NOWHERE')), `${name}-never-off-the-screen`, log);
    check(!states.some((s) => /(^|\+)([2-9]|\d\d)/.test(s)), `${name}-never-twice`, states);
    if (!off) check(states[0]?.includes('seen') && states.find((s) => / row$/.test(s))?.includes('seen'), `${name}-in-view-from-the-press-to-the-row`, states);
    // Out of view and not said where it is, for longer than a person would see. Once the turn that read it is over it is answered, and nothing is said of it.
    const t0 = await page.evaluate(() => window.__stays.t0), read = received().find((r) => r.text.includes(mark))?.at ?? Infinity, answered = (turns().find((t) => t.at > read && (t.stays || !mark.includes('start a long turn')))?.at ?? Infinity) - t0;
    const lost = there.filter(([at, s], i) => at < answered && s.includes(' off') && (there[i + 1]?.[0] ?? at + 1_000) - at > 250);
    check(lost.length === 0, `${name}-in-view-or-said-where-it-is`, lost);
    const beside = there.filter(([at, s], i) => s.includes('said again') && (there[i + 1]?.[0] ?? at + 1_000) - at > 250);
    check(beside.length === 0, `${name}-no-line-beside-the-message-itself`, beside);
    if (arrives) check(reached(mark) === 1, `${name}-CONTROL-it-reached-the-agent-once`, received().filter((r) => r.text.includes(mark)).map((r) => r.at - t0));
    return log;
}

try {
    const standIn = codex();
    g = await twoGenies({ out: OUT, say, host: { ...(standIn === undefined ? {} : { codex: standIn }), seed, agents: [{ id: ATLAS, name: 'atlas', provider: 'claude', accessScope: 'self' }, { id: BOLT, name: 'bolt', provider: 'claude' }, { id: WREN, name: 'wren', provider: 'codex', accessScope: 'self' }, { id: ROOK, name: 'rook', provider: 'codex', accessScope: 'self' }] } });
    p = await g.host.start();
    await closeWhatsNew((e) => p.evaluate(e));
    await g.viewer.start();
    remote = await g.connect();
    await closeWhatsNew((e) => remote.evaluate(e));
    const act = (action) => p.evaluate((a) => window.genieTest.features.act(a).then((d) => d.remote), action);
    const url = WIN ? null : await until(() => p.evaluate(() => window.genieTest.features.snapshot().then((d) => d.remote?.url ?? null)), 30_000), pin = url ? (await act({ kind: 'remote.issuePin' })).pin?.code : null;
    if (url && pin) {
        const main = join(own, 'phone.cjs'), log = openSync(join(OUT, 'phone.log'), 'a');
        writeFileSync(main, `const { app, BrowserWindow } = require('electron'); app.whenReady().then(() => { new BrowserWindow({ width: 390, height: 844, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } }).loadURL(process.env.PHONE_PAGE, { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' }); });`);
        phoneApp = spawn(require('electron'), [main, '--no-sandbox', ...(['wayland', 'x11'].includes(process.env.XDG_SESSION_TYPE ?? '') ? [`--ozone-platform=${process.env.XDG_SESSION_TYPE}`] : []), `--remote-debugging-port=${PHONE_PORT}`, `--user-data-dir=${join(own, 'phone-data')}`], { env: { ...process.env, PHONE_PAGE: `${String(url).replace(/^ws/, 'http').replace(/[/]genie$/, '/mobile')}#pin=${pin}` }, stdio: ['ignore', log, log], detached: true });
        const page = await until(async () => (await (await fetch(`http://127.0.0.1:${PHONE_PORT}/json/list`)).json()).find((t) => t.type === 'page' && t.url.includes('/mobile')), 60_000);
        if (page && await g.allow()) {
            phone = await Page.connect(page.webSocketDebuggerUrl);
            await phone.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
            check(Boolean(await until(() => phone.evaluate((s) => { const b = document.querySelector(s); if (!b) return false; b.click(); return true; }, `[data-mobile-agent="${BOLT}"]`), 30_000)), '0-CONTROL-the-phone-is-in');
        }
    }
    if (!WIN) check(phone !== null, '0-CONTROL-a-phone');

    // Mail from wren, through the door it was given: made up, 3 KB.
    await startAgent(g.host, WREN);
    const taken = [];
    let posted = 0, mailTo = 'atlas', under = false;
    const began = Date.now();
    // One at a time: a busy machine sends fewer, never a heap of them at once.
    mail = setInterval(() => { if (under) return; under = true; posted += 1; inbox(WREN, { action: 'send', to: mailTo, text: words(3_000) }).then((r) => taken.push(r.ok === false ? `refused: ${r.error ?? r.reason}` : 'sent'), (e) => taken.push(`failed: ${e.message}`)).finally(() => { under = false; }); }, 1_500);
    check(Boolean(await until(() => taken.includes('sent'), 20_000, 200)), '0-CONTROL-the-mail-arrives', taken);

    // What each frame shows is looked at, so there must be frames.
    // A machine still busy with the start draws few: it is measured again. One that stays so says nothing about a message, and nothing is judged on it.
    let frames = 0;
    for (let i = 0; i < 12 && frames < 10; i += 1) { if (i > 0) await sleep(5_000); frames = await inFront(g.host.port, p, say); }
    check(frames >= 10, '0-CONTROL-the-window-draws', { frames });
    if (frames < 10) throw new Error(`not measured: this machine draws ${frames} pictures in a second`);

    // 1. TO AN AGENT AT WORK, the chat beside its page.
    const atlas = onDesktop(ATLAS), bolt = onDesktop(BOLT);
    await go(p, `#genie://agent/${ATLAS}?tab=stream`);
    await send(p, 'Please start a long turn on part one.', atlas);
    await until(async () => { if ((await last(p)).includes('refused')) await p.evaluate(() => { document.querySelector('[data-action="send-again"]')?.click(); return true; }); return p.evaluate((s) => document.querySelector(s)?.dataset.chatBusy === 'true', atlas.chat); }, 90_000, 1_000);
    await judge(p, '1-the-first', 'Please start a long turn on part one.', { watch: 2_000 });
    const held = 'Look at the header too, please.';
    await send(p, held, atlas);
    check(Boolean(await until(async () => (await last(p)).includes('held'), 3_000, 100)), '1-to-one-at-work-it-can-be-taken-back');
    await picture('1-at-work-can-be-taken-back');
    // For more than a minute, in one turn of the agent, while the mail goes on. In a window as low as a laptop's the agent's own steps push it out.
    await p.size(1440, 720);
    const minute = await judge(p, '1-to-one-at-work', held, { watch: 65_000 });
    check(minute.some(([, s]) => s.includes('named')) && (await last(p)).includes('named'), '1-CONTROL-the-agents-steps-had-pushed-it-out-of-view', await last(p));
    check(await p.evaluate((s) => document.querySelector(s)?.dataset.chatBusy === 'true', atlas.chat), '1-CONTROL-the-agent-is-in-the-same-turn');
    await picture('1-at-work-after-a-minute-of-mail');
    await p.evaluate(() => { document.querySelector('[data-sent-place]')?.click(); return true; });
    check(Boolean(await until(async () => (await last(p)).includes('seen'), 5_000, 100)), '1-one-press-brings-it-in-view');
    await picture('1-brought-in-view');
    await p.evaluate(() => { document.querySelector('[data-chat-jump]')?.click(); return true; }); await sleep(800);
    // THE OWNER'S CASE TO ITS END: the mail goes on, the agent writes its steps after the message, and the line stays until its turn is over.
    await p.evaluate((mark, at) => {
        const w = window.__line = { log: [], on: true };
        const frame = () => {
            if (!w.on) return;
            const chat = document.querySelector(at.chat), rows = [...(chat?.querySelectorAll('[data-chat-message]') ?? [])], its = rows.findLastIndex((m) => m.dataset.who === 'you' && m.textContent.includes(mark));
            const state = `${chat?.querySelector('[data-sent-place]')?.textContent.includes(mark.slice(0, 20)) ? 'line' : 'no line'}, ${its >= 0 && rows.slice(its + 1).some((m) => m.dataset.who === 'agent') ? 'written after' : 'nothing after'}`;
            if (w.log.at(-1)?.[1] !== state) w.log.push([Date.now(), state]);
            requestAnimationFrame(frame);
        };
        requestAnimationFrame(frame);
        return true;
    }, held, atlas);
    check(Boolean(await until(() => p.evaluate(() => window.__line.log.at(-1)?.[1] === 'line, written after'), 15_000, 200)), '1-the-line-is-there-though-the-agent-wrote-after-it', await p.evaluate(() => window.__line.log));
    await picture('1-the-agent-wrote-after-it');
    const sentBefore = taken.length, ended = await until(() => turns().find((t) => t.stays) ?? null, 160_000, 500);
    await sleep(12_000);
    const line = await p.evaluate(() => { window.__line.on = false; return window.__line.log; }), gone = line.find(([, s], i) => i > 0 && s.startsWith('no line') && line[i - 1][1] === 'line, written after');
    check(Boolean(ended) && taken.length > sentBefore, '1-CONTROL-the-turn-ended-and-the-mail-went-on', { ended, mails: taken.length - sentBefore });
    check(Boolean(ended) && gone !== undefined && gone[0] >= ended.at - 250 && gone[0] <= ended.at + 5_000, '1-the-line-goes-when-the-agent-has-answered-and-is-at-rest', { ended: ended?.at, line });
    check(Boolean(gone) && !line.some(([at, s]) => at > gone[0] && s.startsWith('line')), '1-and-stays-away-in-the-turns-that-mail-starts', line);
    await picture('1-answered');
    await p.size(1440, 900); await sleep(800);

    // 2. THE READER FURTHER UP: nothing moves under the eyes, also when one of their own is sent.
    const place = () => p.evaluate((s) => { const box = document.querySelector(s), all = [...box.querySelectorAll('[data-chat-message]')], top = box.getBoundingClientRect().top, m = all.find((x) => x.getBoundingClientRect().top >= top); return m ? { id: m.dataset.chatMessage, y: Math.round(m.getBoundingClientRect().top - top) } : null; }, atlas.scroll);
    await p.evaluate((s) => { const box = document.querySelector(s); box.scrollTop = Math.max(0, box.scrollHeight - box.clientHeight - 2_500); return true; }, atlas.scroll);
    await sleep(1_500);
    const was = await place(), up = 'One more thing while I read further up.';
    await send(p, up, atlas);
    await judge(p, '2-further-up', up, { off: true });
    const now = await place();
    check(was !== null && now?.id === was.id && Math.abs(now.y - was.y) <= 1, '2-nothing-moved-for-the-reader', { was, now });
    await picture('2-further-up');
    // Up from the end, again and again, while the mail comes: each time they stay where they went.
    const undone = [];
    for (let i = 0; i < 40; i += 1) {
        await p.evaluate(() => { document.querySelector('[data-chat-jump]')?.click(); return true; }); await sleep(150);
        const went = await p.evaluate((s) => { const box = document.querySelector(s); box.scrollTop = box.scrollHeight - box.clientHeight - 2_500; return Math.round(box.scrollTop); }, atlas.scroll);
        await sleep(250);
        const left = await p.evaluate((s) => { const box = document.querySelector(s); return Math.round(box.scrollHeight - box.clientHeight - box.scrollTop); }, atlas.scroll);
        if (left < 2_000) undone.push({ i, went, left });
    }
    check(undone.length === 0, '2-who-scrolls-up-is-never-taken-back-to-the-end', undone);
    await p.evaluate(() => { document.querySelector('[data-chat-jump]')?.click(); return true; }); await sleep(800);
    check(await p.evaluate((s, mark) => [...document.querySelectorAll(`${s} [data-chat-user-text]`)].some((m) => m.textContent.includes(mark)), atlas.chat, up), '2-it-is-in-the-chat-further-down');

    // 3. TO ONE AT REST: beside its page, beside the Dashboard, and over the page of a narrow window.
    await go(p, `#genie://agent/${BOLT}?tab=stream`);
    await send(p, 'What is left of the import?', bolt);
    await judge(p, '3-to-one-at-rest', 'What is left of the import?');
    await picture('3-at-rest');
    await go(p, '#genie://dashboard'); await sleep(1_000);
    await send(p, 'And the export, from the Dashboard?', bolt);
    await judge(p, '3-beside-the-dashboard', 'And the export, from the Dashboard?');
    await picture('3-beside-the-dashboard');
    await go(p, `#genie://agent/${BOLT}?tab=stream`);
    await p.size(700, 900); await sleep(800);
    check(Boolean(await until(() => p.evaluate((s) => { const c = document.querySelector(s); if (c && ['docked', 'over'].includes(c.dataset.chatPlace)) return true; document.querySelector('[data-chat-strip]')?.click(); return false; }, bolt.chat), 15_000)), '3-CONTROL-the-chat-is-open-in-a-narrow-window');
    await send(p, 'The same in a narrow window.', bolt);
    await judge(p, '3-in-a-narrow-window', 'The same in a narrow window.');
    await picture('3-narrow');
    await p.size(1440, 900); await sleep(800);

    // THE LINE COVERS NOTHING THAT IS ASKED OR SAID ELSEWHERE, AND MOVES NOTHING: rook has asked, its mail goes on, two notices stand.
    const rook = onDesktop(ROOK), asked = 'Bring the tables up to date, please.';
    await go(p, `#genie://agent/${ROOK}?tab=stream`);
    // The next turn of a stand-in Codex asks for this command (stub-codex.mjs, command mode): rook's, for nobody else gets any.
    writeFileSync(join(g.host.temp, 'genie-stub-codex-command'), JSON.stringify({ owner: process.pid, command: 'npm run tables', says: true }));
    mailTo = 'rook';
    await send(p, asked, rook);
    const alone = await judge(p, '3-to-one-that-asks', asked, { watch: 25_000, reached: false });
    // Mail alone, and nothing of the agent's: one line however many came (Tynn #1772), so the message stays where it was read.
    check((await last(p)).includes('seen') && !alone.some(([, s]) => s.includes('named') || s.includes(' off')), '3-mail-alone-leaves-it-in-view', alone);
    check(Boolean(await until(() => p.evaluate((s) => document.querySelector(`${s} [data-chat-approval]`) !== null && document.querySelector('[data-approval-option]') !== null, rook.chat), 30_000)), '3-CONTROL-the-agent-asks');
    // It writes on while its card waits: that is what puts the message out of view here.
    writeFileSync(join(g.host.temp, 'genie-stub-codex-command-says'), JSON.stringify({ text: words(4_000) }));
    check(Boolean(await until(async () => (await last(p)).includes('named'), 20_000, 200)), '3-CONTROL-what-the-agent-wrote-put-it-out-of-view', await last(p));
    mailTo = 'atlas';
    for (const [name, width] of [['1440', 1440], ['480', 480]]) {
        await p.size(width, 900); await sleep(1_000);
        check(Boolean(await until(() => p.evaluate((s) => { const c = document.querySelector(s); if (c && ['docked', 'over'].includes(c.dataset.chatPlace)) return true; document.querySelector('[data-chat-strip]')?.click(); return false; }, rook.chat), 15_000)), `3-${name}-CONTROL-the-chat-is-open`);
        await p.evaluate(() => { for (const detail of ['the first notice', 'the second notice']) window.genieAlertProbe({ kind: 'finished', workspace: 'sample', agent: 'planner', agentId: null, detail }); return true; });
        await until(async () => (await last(p)).includes('named'), 10_000, 200);
        await sleep(1_000);
        const found = await p.evaluate((at) => {
            const chat = document.querySelector(at.chat), line = chat.querySelector('[data-sent-place]'), layer = chat.querySelector('[data-sent-place-layer]');
            const box = (e) => { const r = e.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }; };
            const meets = (a, b) => a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b;
            const drawn = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
            const others = { parked: [...chat.querySelectorAll('[data-chat-context]')], card: [...chat.querySelectorAll('[data-chat-approval]'), ...document.querySelectorAll('[data-approval-option]')], composer: [...chat.querySelectorAll('[data-chat-composer]')], notices: [...document.querySelectorAll('[data-toast-column] [data-toast-fold], [data-toast-column] [data-alert-toast]')] };
            if (!line) return { line: null };
            const its = box(line), places = Object.fromEntries(Object.entries(others).map(([k, all]) => [k, all.filter(drawn).map(box)]));
            const still = () => JSON.stringify([...chat.querySelectorAll('[data-chat-message], [data-chat-context], [data-chat-approval], [data-chat-composer]')].map(box));
            const withIt = still(); layer.style.display = 'none'; const without = still(); layer.style.display = '';
            return { line: its, thread: box(document.querySelector(at.scroll)), lines: chat.querySelectorAll('[data-sent-place]').length, places, covered: Object.entries(places).filter(([, all]) => all.some((o) => meets(its, o))).map(([k]) => k), still: withIt === without };
        }, rook);
        const l = found.line, t = found.thread;
        check(l !== null && found.lines === 1, `3-${name}-one-line-is-there`, await last(p));
        check(l !== null && ['parked', 'card', 'composer', 'notices'].every((k) => found.places[k].length > (k === 'card' ? 1 : 0)), `3-${name}-CONTROL-everything-it-could-cover-is-drawn`, found);
        check(l !== null && l.x >= t.x && l.r <= t.r && l.y >= t.y && l.b <= t.b, `3-${name}-the-line-lies-inside-the-thread`, found);
        check(l !== null && found.covered.length === 0, `3-${name}-the-line-covers-neither-the-state-nor-the-card-nor-the-box-nor-a-notice`, found);
        check(found.still === true, `3-${name}-nothing-moves-for-the-line`);
        await picture(`3-the-line-at-${name}`);
    }
    // Answered: the card goes.
    await p.evaluate((s) => { document.querySelector(`${s} [data-chat-approval] [data-approval-option]`)?.click(); return true; }, rook.chat);
    check(Boolean(await until(() => p.evaluate((s) => { const c = document.querySelector(s); return c.querySelector('[data-chat-approval]') === null; }, rook.chat), 60_000, 500)), '3-CONTROL-it-was-answered');
    // REFUSED, at 480: the reason and all its buttons are there; Edit puts it back in the box, before what was typed since, and the row leaves.
    const refused = '/nosuch please, on the second page', since = 'typed since';
    await send(p, refused, rook);
    check(Boolean(await until(async () => (await last(p)).includes('refused'), 20_000, 200)), '3-refused-it-stays-in-the-chat', await logOf(p));
    await sleep(500);
    const buttons = await p.evaluate((at) => {
        const row = document.querySelector(`${at.chat} [data-chat-send-state="refused"]`), view = document.querySelector(at.scroll).getBoundingClientRect();
        return { words: row?.innerText ?? null, all: ['send-again', 'edit-send', 'remove-send'].map((a) => { const b = row?.querySelector(`[data-action="${a}"]`), r = b?.getBoundingClientRect(); if (!r) return [a, 'not there']; const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return [a, r.width > 0 && r.left >= view.left && r.right <= view.right && r.top >= view.top && r.bottom <= view.bottom && b.contains(hit) ? 'can be pressed' : `covered or cut: ${JSON.stringify(r)}`]; }) };
    }, rook);
    check(buttons.all.every(([, s]) => s === 'can be pressed') && (buttons.words ?? '').includes('was not sent'), '3-refused-at-480-the-reason-and-every-button', buttons);
    await picture('3-refused-at-480');
    await p.evaluate((s) => { document.querySelector(s)?.focus(); return true; }, rook.field);
    await p.send('Input.insertText', { text: since });
    await p.evaluate((s) => { document.querySelector(`${s} [data-action="edit-send"]`)?.click(); return true; }, rook.chat);
    const back = await until(() => p.evaluate((at, a, b) => { const f = document.querySelector(at.field), text = f?.value ?? f?.textContent ?? ''; return text.includes(a) && text.includes(b) && !document.querySelector(`${at.chat} [data-chat-send-state="refused"]`) ? text : null; }, rook, refused, since), 5_000, 100);
    check(Boolean(back), '3-refused-edit-puts-it-in-the-box-and-keeps-what-was-typed', back);
    await picture('3-refused-edited');
    await p.evaluate((s) => { document.querySelector(s)?.focus(); document.execCommand('selectAll'); document.execCommand('delete'); return true; }, rook.field);
    await p.size(1440, 900); await sleep(800);
    await go(p, `#genie://agent/${BOLT}?tab=stream`); await sleep(800);

    // 4. EVERY WINDOW OFF THE SCREEN right after the press, and back.
    const away = 'Sent, and the window put away.';
    await send(p, away, bolt);
    check(await windowsAway(true, [p], say), '4-CONTROL-the-windows-are-away');
    await sleep(8_000);
    check(await windowsAway(false, [p], say), '4-CONTROL-the-windows-are-back');
    await inFront(g.host.port, p, say);
    await judge(p, '4-after-the-window-was-away', away);
    await picture('4-after-the-window-was-away');

    // THE PAGE LOADED AGAIN IN THE MIDDLE: what was typed stands in its chat with what is known of it, never back in the box, never sent twice.
    const long = 'Please start a long turn once more.', early = 'Pressed, and the page went at once.', no = '/nosuch please, and the page went';
    await go(p, `#genie://agent/${ATLAS}?tab=stream`); await sleep(800);
    await send(p, long, atlas);
    check(Boolean(await until(() => p.evaluate((s) => document.querySelector(s)?.dataset.chatBusy === 'true', atlas.chat), 60_000, 200)), '4-CONTROL-the-agent-is-at-work-again');
    // Mail may have it at work already, and then this one can be taken back too: the next is for an agent that has this one. Nor does it begin at once: a
    // turn that mail started ends first, and between the two the agent is at rest and has a message at once. At work for 1.5 s without a break: the long one.
    let begun = null;
    check(Boolean(await until(async () => { const busy = await p.evaluate((s) => document.querySelector(s)?.dataset.chatBusy === 'true', atlas.chat); begun = reached(long) === 1 && busy ? begun ?? Date.now() : null; return begun !== null && Date.now() - begun > 1_500; }, 60_000, 50)), '4-CONTROL-the-agent-has-the-long-turn');
    await send(p, early, atlas);
    // The press is drawn with the next frame: read at once, the words still stood in the box alone.
    check(Boolean(await until(async () => (await last(p)).includes('held'), 2_000, 50)), '4-CONTROL-it-could-still-be-taken-back', await last(p));
    check(await reload(p, atlas), '4-CONTROL-the-page-is-there-again');
    await sleep(7_000);
    const stood = await standing(p, early, atlas);
    check(stood?.rows === 1 && stood.state === 'refused' && (stood.says ?? '').startsWith('Not sent') && !stood.box, '4-loaded-again-before-it-went-it-stands-there-and-says-so', stood);
    check(reached(early) === 0, '4-and-was-not-sent-by-itself');
    await picture('4-loaded-again-before-it-went');
    await p.evaluate(look, early, atlas);
    check(await press(p, atlas, 'send-again', early), '4-CONTROL-send-again-is-pressed');
    check(Boolean(await until(async () => / row$/.test(await last(p)) && reached(early) === 1, 30_000, 200)), '4-sent-again-it-arrives-once', { log: await logOf(p), times: reached(early) });
    // Refused by rook: its provider takes no command it did not offer.
    await go(p, `#genie://agent/${ROOK}?tab=stream`); await sleep(800);
    await send(p, no, rook);
    check(Boolean(await until(async () => (await last(p)).includes('refused'), 20_000, 200)), '4-CONTROL-refused', await logOf(p));
    check(await reload(p, rook), '4-CONTROL-the-page-is-there-once-more');
    const kept = await until(async () => { const now = await standing(p, no, rook); return now?.rows === 1 ? now : null; }, 20_000, 200);
    check(kept?.state === 'refused' && (kept.says ?? '').includes('was not sent') && !kept.box, '4-loaded-again-a-refused-one-stands-there-with-its-reason', kept);
    await picture('4-loaded-again-after-a-refusal');
    await press(p, rook, 'remove-send', no);
    check(await reload(p, rook) && (await sleep(2_000), (await standing(p, no, rook))?.rows === 0), '4-removed-it-does-not-come-back', await standing(p, no, rook));
    await inFront(g.host.port, p, say);

    // 5. FROM ANOTHER COMPUTER: as it is; the link lost before the answer; and no link at all.
    const theirs = await inFront(g.viewer.port, remote, say);
    check(theirs >= 10, '5-CONTROL-the-window-of-the-other-computer-draws', { frames: theirs });
    await go(remote, `#genie://agent/${BOLT}?tab=stream`);
    if (!(await until(async () => (await remote.evaluate((s) => document.querySelectorAll(s).length, `${bolt.chat} [data-chat-message]`)) > 5, 60_000))) throw new Error('the other computer does not show the chat');
    await send(remote, 'Asked from another computer.', bolt);
    await judge(remote, '5-another-computer', 'Asked from another computer.');
    await picture('5-another-computer', remote);
    g.relay.hold('answers');
    const lost = 'The link goes before the answer.';
    await send(remote, lost, bolt);
    await until(() => received().some((r) => r.text.includes(lost)), 20_000);
    await picture('5-before-the-answer', remote);
    g.relay.drop();
    // It asks to be let in again, and the person at the host does that.
    check(await g.allow(), '5-CONTROL-let-in-again');
    await judge(remote, '5-the-link-lost-before-the-answer', lost, { ms: 90_000, off: true });
    await picture('5-the-link-is-back', remote);
    g.relay.away();
    await sleep(1_000);
    const none = 'Written with no link.';
    await send(remote, none, bolt).then(async () => {
        check(Boolean(await until(async () => (await last(remote)).includes('refused'), 60_000)), '5-no-link-it-stays-with-the-reason', await logOf(remote));
        await picture('5-no-link', remote);
        g.relay.back();
        await g.allow();
        await until(() => remote.evaluate((s) => { const b = document.querySelector(`${s} [data-action="send-again"]`); if (!b || b.disabled) return false; b.click(); return true; }, bolt.chat), 60_000, 2_000);
        for (let i = 0; i < 20 && (await last(remote)).includes('refused'); i += 1) { await sleep(3_000); if ((await last(remote)).includes('refused')) await remote.evaluate((s) => { document.querySelector(`${s} [data-action="send-again"]`)?.click(); return true; }, bolt.chat); }
        await judge(remote, '5-sent-again-when-the-link-is-back', none, { off: true });
        await picture('5-sent-again', remote);
    }, async (error) => {
        // The window may say that the other computer is not reached, and offer no box meanwhile: then nothing can be lost there.
        say(`no message can be written with no link: ${error.message}`); await picture('5-no-link', remote); g.relay.back();
        check(await g.allow() && Boolean(await until(() => remote.evaluate((s) => document.querySelector(s) !== null, bolt.chat), 60_000)), '5-the-chat-is-back-with-the-link');
        await picture('5-the-chat-is-back', remote);
    });

    // AND LOADED AGAIN THERE, gone and not answered: the host's row is the one, and the agent has it once.
    const mid = 'The page goes before the answer.';
    await inFront(g.viewer.port, remote, say);
    g.relay.hold('answers');
    await send(remote, mid, bolt);
    check(Boolean(await until(() => reached(mid) === 1, 20_000, 200)), '5-CONTROL-the-host-had-it-and-its-answer-did-not-come', await last(remote));
    // Its link went with the page: what waited for it goes nowhere, and the new page's is carried.
    const again5 = await reload(remote, { ...bolt, route: `#genie://agent/${BOLT}?tab=stream` }, () => { g.relay.release(); void g.allow().catch(() => false); });
    check(again5, '5-CONTROL-the-page-is-there-again');
    const settled = await until(async () => { const now = await standing(remote, mid, bolt); return now?.rows === 1 && now.state === 'row' ? now : null; }, 60_000, 200);
    check(Boolean(settled) && !settled.box, '5-loaded-again-before-the-answer-the-hosts-row-is-the-one', settled ?? await standing(remote, mid, bolt));
    await sleep(3_000);
    check(reached(mid) === 1, '5-and-the-agent-has-it-once', reached(mid));
    await picture('5-loaded-again-before-the-answer', remote);

    // ONE BEHIND AN EARLIER ONE WITH A FILE, whose answer is not there yet: it says so, and both arrive in the order they were pressed in.
    const ahead = 'The header as it is now.', behind = 'Is that the right blue?';
    g.relay.hold('answers');
    check(await attach(remote, bolt), '5-CONTROL-a-picture-is-attached');
    await sleep(1_000);
    await send(remote, ahead, bolt);
    await send(remote, behind, bolt);
    const waits = await until(async () => { const now = await standing(remote, behind, bolt); return now?.state === 'behind' ? now : null; }, 10_000, 100);
    check(waits?.rows === 1 && !waits.box, '5-behind-an-earlier-one-it-says-so', waits ?? await standing(remote, behind, bolt));
    await picture('5-goes-after-the-one-before-it', remote);
    check(reached(behind) === 0, '5-and-has-not-gone-before-it');
    g.relay.release();
    check(Boolean(await until(() => reached(ahead) === 1 && reached(behind) === 1, 60_000, 200)), '5-both-arrive-once', [reached(ahead), reached(behind)]);
    const order = received().map((r) => r.text);
    check(order.findIndex((t) => t.includes(ahead)) < order.findLastIndex((t) => t.includes(behind)), '5-in-the-order-they-were-pressed-in');
    check(Boolean(await until(async () => (await standing(remote, behind, bolt))?.state === 'row', 30_000, 200)), '5-and-the-hosts-row-takes-its-place', await standing(remote, behind, bolt));

    // GONE, THE LINE CUT, AND THE PAGE LOADED AGAIN: the host never had it, and the window cannot tell. It says that, and sends nothing by itself.
    const untold = 'Nobody can say whether this arrived.';
    g.relay.hold('both');
    await send(remote, untold, bolt);
    check(Boolean(await until(async () => (await standing(remote, untold, bolt))?.state === 'sending', 10_000, 50)), '5-CONTROL-it-is-on-its-way', await standing(remote, untold, bolt));
    g.relay.drop();
    check(await reload(remote, { ...bolt, route: `#genie://agent/${BOLT}?tab=stream` }, () => { void g.allow().catch(() => false); }), '5-CONTROL-the-page-is-there-after-the-cut');
    const unsure = await until(async () => { const now = await standing(remote, untold, bolt); return now?.rows === 1 ? now : null; }, 20_000, 200);
    check(unsure?.state === 'refused' && (unsure.says ?? '').startsWith('Genie cannot tell whether it arrived') && !unsure.box, '5-loaded-again-it-says-that-it-cannot-tell', unsure ?? await standing(remote, untold, bolt));
    await sleep(3_000);
    check(reached(untold) === 0, '5-and-sends-nothing-by-itself');
    await picture('5-loaded-again-and-cannot-tell', remote);
    await press(remote, bolt, 'remove-send', untold);
    const edited = '/nosuch from another computer';
    await go(remote, `#genie://agent/${ROOK}?tab=stream`); await sleep(1_500);
    await send(remote, edited, rook);
    check(Boolean(await until(async () => (await last(remote)).includes('refused'), 20_000, 200)), '5-CONTROL-refused', await logOf(remote));
    await editAndReload(remote, '5', edited, { ...rook, route: `#genie://agent/${ROOK}?tab=stream` }, () => { void g.allow().catch(() => false); });
    await picture('5-loaded-again-while-edited', remote);

    // 6. A PHONE.
    if (phone) {
        // It comes in while the other computer is driving (Tynn #1728).
        const phoneIn = async () => Boolean(await until(() => phone.evaluate((s, chat) => { if (document.querySelector(chat)) return true; document.querySelector(s)?.click(); return false; }, `[data-mobile-agent="${BOLT}"]`, ON_PHONE.field).catch(() => false), 60_000, 1_000));
        await phone.evaluate(() => { setTimeout(() => window.location.reload(), 50); return true; });
        await sleep(2_000);
        check(await phoneIn(), '6-CONTROL-the-phone-is-in-again');
        await sleep(1_500);
        // One is refused while the other one drives: in plain words, with the one button that takes control and sends it.
        const refusedFor = async (page, mark, at, name, may = true) => {
            await send(page, mark, at);
            const now = await until(async () => { const s = await standing(page, mark, at); return s?.state === 'refused' ? s : null; }, 20_000, 200);
            const all = await page.evaluate(() => ({ baton: /baton/i.test(document.body.innerText), buttons: [...document.querySelectorAll('[data-action="take-control"], [data-action="send-again"]')].filter((b) => /take control/i.test(b.textContent)).length }));
            check(now?.rows === 1 && !all.baton && all.buttons > 0, `${name}-is-said-in-plain-words-with-its-button`, { now, ...all });
            await picture(name, page);
            if (page === phone) {
                // The message is on its agent's page only: what is refused is said on another agent's page too, with the button.
                const wide = async (w) => { await phone.send('Emulation.setDeviceMetricsOverride', { width: w, height: 844, deviceScaleFactor: 2, mobile: true }); await sleep(800); };
                const to = async (id) => { await phone.evaluate(() => { document.querySelector('[data-action="back"]')?.click(); return true; }); return Boolean(await until(() => phone.evaluate((s) => { const b = document.querySelector(s); if (!b) return false; b.click(); return true; }, `[data-mobile-agent="${id}"]`), 30_000, 500)); };
                await wide(480); await picture(`${name}-480`, phone);
                check(await to(ROOK), `${name}-CONTROL-another-agents-page`);
                const bar = await until(() => phone.evaluate((chat) => {
                    const b = document.querySelector('[data-remote-refusal]'), t = b?.querySelector('[data-action="take-control"]'), r = t?.getBoundingClientRect();
                    return document.querySelector(chat) && r ? { says: b.innerText, high: Math.round(r.height), inside: r.left >= 0 && r.right <= innerWidth, cut: b.scrollWidth > b.clientWidth + 1 } : null;
                }, ON_PHONE.field), 15_000, 200);
                check(Boolean(bar) && /is driving/.test(bar.says) && bar.high >= 44 && bar.inside && !bar.cut, `${name}-is-said-on-another-agents-page`, bar);
                await picture(`${name}-another-agent-480`, phone);
                await wide(390); await picture(`${name}-another-agent`, phone);
                check(await to(BOLT) && Boolean(await until(async () => (await standing(phone, mark, at))?.state === 'refused', 20_000, 200)), `${name}-CONTROL-back-at-the-message`);
                await sleep(1_000);
            }
            await press(page, at, 'send-again', mark);
            if (may) { check(Boolean(await until(() => reached(mark) === 1, 20_000, 200)), `${name}-one-press-takes-control-and-sends-it`, await standing(page, mark, at)); return; }
            // Who drives has full control and this one has not: it cannot be taken, and that is said in place of a button that does nothing.
            const told = await until(async () => { const s = await standing(page, mark, at); return (s?.says ?? '').includes('only someone with full control') ? s : null; }, 20_000, 200);
            const left = await page.evaluate((s) => ({ button: document.querySelector(s)?.textContent ?? null, bar: document.querySelector('[data-remote-refusal]')?.textContent ?? null, dead: document.querySelector('[data-remote-refusal] [data-action="take-control"]') !== null }), `${at.chat} [data-action="send-again"]`);
            check(told?.rows === 1 && left.button === 'Send again' && !left.dead && reached(mark) === 0, `${name}-it-cannot-be-taken-and-it-says-why`, { told, ...left });
            await picture(`${name}-and-it-cannot-be-taken`, page);
            // The phone leaves: Send again is all it takes, and the other computer drives from then on.
            const phoneAt = await phone.evaluate(() => window.location.href);
            await phone.send('Page.navigate', { url: 'about:blank' });
            await sleep(2_000);
            await press(page, at, 'send-again', mark);
            check(Boolean(await until(() => reached(mark) === 1, 20_000, 200)), `${name}-the-phone-leaves-and-send-again-sends-it`, await standing(page, mark, at));
            // By its first page, as a person opens it: Back from the agent leads there, and not to the empty page it left for.
            await phone.send('Page.navigate', { url: phoneAt.split('#')[0] });
            await sleep(2_000);
            check(await phoneIn(), `${name}-CONTROL-the-phone-is-back`);
            await sleep(1_500);
            check(!(await page.evaluate(() => document.querySelector('[data-action="take-control"]') !== null)), `${name}-CONTROL-the-other-computer-drives`);
        };
        await refusedFor(phone, 'Asked while the other computer drives.', ON_PHONE, '6-another-one-drives');
        await inFront(g.viewer.port, remote, say);
        // It was last at the agent that refuses slash commands.
        await remote.evaluate((id) => { window.location.hash = `#genie://agent/${id}?tab=stream`; return true; }, BOLT);
        check(Boolean(await until(() => remote.evaluate((q) => document.querySelector(q) !== null, bolt.chat), 30_000, 200)), '6-CONTROL-the-other-computer-is-at-the-same-agent');
        await refusedFor(remote, 'Asked while the phone drives.', bolt, '6-the-phone-drives', false);
        // The link of the one that drives is lost: what is written on the phone goes, with no step and no reload.
        g.relay.away();
        await sleep(2_000);
        await send(phone, 'Asked after its link was lost.', ON_PHONE);
        await judge(phone, '6-the-drivers-link-was-lost', 'Asked after its link was lost.');
        check(reached('Asked after its link was lost.') === 1, '6-and-the-agent-has-that-once', reached('Asked after its link was lost.'));
        g.relay.back();
        check(await g.allow(), '6-CONTROL-the-other-computer-is-let-in-again');
        await until(() => remote.evaluate((s) => document.querySelector(s) !== null, bolt.chat), 60_000);
        await sleep(2_000);
        await refusedFor(remote, 'It drives once more.', bolt, '6-it-drives-once-more', false);
        // And it leaves.
        await remote.evaluate(() => { setTimeout(() => window.close(), 50); return true; });
        await sleep(2_000);
        await send(phone, 'Asked from the phone.', ON_PHONE);
        await judge(phone, '6-phone', 'Asked from the phone.');
        await picture('6-phone', phone);
        const again = await phone.evaluate((s) => document.querySelector(s)?.value ?? null, ON_PHONE.field);
        check(again === '', '6-the-phones-box-is-empty', again);
        // AN AGENT'S MAIL CAN BE READ THERE (Tynn #1772): the phone has no AgentInbox, so an entry of the list opens in place.
        await phone.evaluate(() => { document.querySelector('[data-action="back"]')?.click(); return true; });
        check(Boolean(await until(() => phone.evaluate((s, chat) => { if (document.querySelector(`${chat} [data-mail-line]`)) return true; document.querySelector(s)?.click(); return false; }, `[data-mobile-agent="${ATLAS}"]`, ON_PHONE.chat), 60_000, 1_000)), '6-CONTROL-the-agent-with-mail');
        await phone.evaluate((chat) => { [...document.querySelectorAll(`${chat} [data-action="mail-line"]`)].at(-1)?.click(); return true; }, ON_PHONE.chat); await sleep(400);
        await picture('6-mail-list', phone);
        await phone.evaluate((chat) => { document.querySelector(`${chat} [data-mail-entry] [data-action="mail-entry"]`)?.click(); return true; }, ON_PHONE.chat); await sleep(600);
        const read = await phone.evaluate((chat) => { const w = document.querySelector(`${chat} [data-mail-whole-words]`), list = w?.closest('[data-mail-list]'), all = document.querySelector(chat); return w ? { letters: w.textContent.length, cut: w.scrollHeight > w.clientHeight + 1, inList: list.scrollHeight > list.clientHeight + 1, sideways: all.scrollWidth - all.clientWidth } : null; }, ON_PHONE.chat);
        check(read?.letters === 3_000 && !read.cut && !read.inList && read.sideways <= 0, '6-an-agents-mail-is-read-whole-on-the-phone', read);
        await phone.evaluate((chat) => { document.querySelector(`${chat} [data-mail-whole]`)?.closest('[data-mail-entry]').scrollIntoView({ block: 'start' }); return true; }, ON_PHONE.chat); await sleep(300);
        await picture('6-mail-read', phone);
        const refusedThere = '/nosuch from the phone';
        await phone.evaluate(() => { document.querySelector('[data-action="back"]')?.click(); return true; });
        check(Boolean(await until(() => phone.evaluate((s) => { const b = document.querySelector(s); if (!b) return false; b.click(); return true; }, `[data-mobile-agent="${ROOK}"]`), 30_000, 500)), '6-CONTROL-the-agent-that-refuses-it');
        await sleep(1_500);
        await send(phone, refusedThere, ON_PHONE);
        check(Boolean(await until(async () => (await last(phone)).includes('refused'), 20_000, 200)), '6-CONTROL-refused', await logOf(phone));
        check(await reload(phone, ON_PHONE), '6-CONTROL-the-page-is-there-again');
        const there = await until(async () => { const now = await standing(phone, refusedThere, ON_PHONE); return now?.rows === 1 ? now : null; }, 20_000, 200);
        check(there?.state === 'refused' && !there.box, '6-loaded-again-a-refused-one-stands-there', there);
        await picture('6-loaded-again', phone);
        await editAndReload(phone, '6', refusedThere, ON_PHONE);
        await picture('6-loaded-again-while-edited', phone);
    }

    // 7. TO AN AGENT WHOSE RUN ENDED BY ITSELF: kept in its chat as not delivered, with its button, and still there when the page is loaded again.
    clearInterval(mail);
    // Both stand-ins for Codex go, as a program that crashes does. On a test machine nothing else has their names.
    const killed = WIN ? spawnSync('taskkill', ['/F', '/T', '/IM', 'codex.exe'], { encoding: 'utf8' }) : spawnSync('pkill', ['-KILL', '-f', 'stub-codex'], { encoding: 'utf8' });
    say(`the stand-ins were ended: ${killed.status}`);
    await inFront(g.host.port, p, say);
    await go(p, `#genie://agent/${ROOK}?tab=stream`); await sleep(3_000);
    const kept7 = 'Written while nobody was there.';
    await send(p, kept7, rook);
    const undelivered = (page) => page.evaluate((s, words) => { const m = [...document.querySelectorAll(`${s} [data-chat-message][data-who="you"]`)].filter((x) => x.textContent.includes(words)); return { rows: m.length, says: m[0]?.textContent ?? null, held: m[0]?.hasAttribute('data-chat-held') ?? null, buttons: [...(m[0]?.querySelectorAll('button') ?? [])].map((b) => b.dataset.action ?? b.textContent) }; }, rook.chat, kept7).catch(() => null);
    await sleep(3_000);
    const before7 = await undelivered(p);
    check(before7?.rows === 1 && before7.held === false && before7.buttons.length > 0, '7-CONTROL-kept-as-not-delivered-with-its-button', before7);
    check(await reload(p, rook), '7-CONTROL-the-page-is-there-again');
    const after7 = await until(async () => { const now = await undelivered(p); return now?.rows === 1 ? now : null; }, 20_000, 200);
    check(after7?.says === before7?.says && after7?.buttons.join() === before7?.buttons.join(), '7-loaded-again-it-is-kept-as-it-was', after7);
    await picture('7-kept-and-loaded-again');

    check(Date.now() - began > 60_000 && taken.filter((s) => s === 'sent').length >= 40, '7-CONTROL-more-than-a-minute-of-mail-arrived', { seconds: Math.round((Date.now() - began) / 1000), posted, answers: Object.fromEntries([...new Set(taken)].map((s) => [s, taken.filter((x) => x === s).length])) });
} catch (error) {
    check(false, 'the-run-finished', error instanceof Error ? error.stack : String(error));
    for (const [n, page] of [['window', p], ['remote', remote], ['phone', phone]]) { try { await page?.shot(join(OUT, `99-${n}-at-the-failure.png`)); } catch { /* gone */ } }
}
await over();
