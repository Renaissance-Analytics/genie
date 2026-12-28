#!/usr/bin/env node
/**
 * AN AGENT'S LONG CHAT ON ANOTHER MACHINE (Tynn #1260), in two real Genies over the relay, on a TEST MACHINE, never a desktop.
 *
 *   npm ci && node node_modules/electron/install.js && npm run build
 *   GENIE_TEST_MACHINE=1 node scripts/remote-long-chat-cdp.mjs <out-dir> [folder of a built older Genie, as the host]
 *
 * The viewer holds a share link to one workspace of the host. There: atlas, with a chat of several MB, and bolt, whose newest
 * message is larger than a frame of the relay. One picture a state:
 *   1 atlas: its newest messages in the chat, its work in the Agent view     2 a reply arriving there, as it is written
 *   3 bolt: with an older host, why it cannot be read, with Retry in both places; with one of this release, the message stays
 *     in its place and says it is too large to show                           4 (older host) bolt after Retry
 *   5 (older host) a list of agents too large for that host to send: the window says that Genie there needs the update
 *
 * Prints a PASS/FAIL line per check, then `### remote-long-chat=PASS|FAIL`; exits non-zero on FAIL.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { closeWhatsNew } from './cdp-whats-new.mjs';
import { twoGenies, until } from './two-genies-relay.mjs';

const OUT = resolve(process.argv[2] ?? 'ci-out/remote-long-chat');
const APP = process.argv[3] ? resolve(process.argv[3]) : undefined;
const OLD = APP !== undefined;
const ATLAS = `agent_${'12600001'.repeat(4)}`, BOLT = `agent_${'12600002'.repeat(4)}`;
const RELAY_FRAME_TEXT = 384 * 1024;
const failures = [];
const say = (text) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${text}`);
const check = (ok, name, detail = '') => { console.log(`### remote-long-chat ${name}=${ok ? 'PASS' : 'FAIL'}${detail === '' ? '' : `  ${String(detail).slice(0, 300)}`}`); if (!ok) failures.push(name); };

/** An agent's log as Genie keeps it: its exchanges, then what `last` adds. */
function ledger(runtime, agentId, exchanges, last = null) {
    let position = 0, text = '';
    const put = (message) => { position += 1; text += `${JSON.stringify({ position, message: { ...message, writtenByRun: 'run-before' }, recorded_at: new Date(Date.now() - 86_400_000 + position * 1000).toISOString() })}\n`; };
    for (let n = 1; n <= exchanges; n += 1) {
        put({ kind: 'turn', n, by: 'you' });
        put({ kind: 'message', speaker: 'you', peerName: null, text: `Question ${n}: what is left in the import job?` });
        put({ kind: 'tool', toolCallId: `c${n}`, name: 'Bash', title: `Read part ${n} of the import`, status: 'completed', toolKind: 'execute', rawInput: null, output: 'one line of the file\n'.repeat(20) });
        put({ kind: 'message', speaker: 'agent', peerName: null, text: `Answer ${n}. The import reads each file once.\n\n${`- step ${n}: a bad row is kept and reported\n`.repeat(50)}` });
    }
    if (last) put(last);
    const dir = join(runtime, 'sessions');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${createHash('sha256').update(`genie:agent:${agentId}:thread`).digest('hex').slice(0, 32)}.jsonl`), text);
    return Buffer.byteLength(text);
}

let live = null;
const finish = async () => {
    const g = live;
    live = null;
    if (!g) return;
    if (failures.length > 0) for (const s of [g.host, g.viewer]) { console.log(`--- ${s.name}'s host log`); for (const line of s.log().split('\n').slice(-40)) console.log(line.slice(0, 240)); }
    if (g.state.unknown.size > 0) console.log(`--- the stand-in Tynn answered 404 to: ${[...g.state.unknown].slice(0, 20).join(', ')}`);
    check(await g.end(), 'z-everything-started-is-ended');
};
const over = async () => { await finish().catch((error) => check(false, 'z-the-end', error.message)); console.log(`### remote-long-chat=${failures.length === 0 ? 'PASS' : `FAIL  failed: ${failures.join(', ')}`}`); process.exit(failures.length === 0 ? 0 : 1); };
setTimeout(() => { check(false, 'the-15-min-cap'); void over(); }, 15 * 60_000).unref();

const CHAT = () => { const all = [...document.querySelectorAll('[data-chat-message]')]; return { loaded: document.querySelector('[data-chat-loaded]')?.getAttribute('data-chat-loaded') === 'true', count: all.length, newest: all.at(-1)?.textContent ?? '', rows: document.querySelectorAll('[data-stream-row]').length, work: document.querySelector('main')?.textContent ?? '' }; };
const GO = (route) => { window.location.hash = route; return true; };
const READ = () => ({ page: document.querySelector('[data-surface="agent-reading"] [data-agent-read="problem"]')?.textContent ?? null, chat: document.querySelector('[data-chat-loaded] [data-agent-read="problem"]')?.textContent ?? null, retries: document.querySelectorAll('[data-action="agent-read-retry"]').length });

try {
    let bytes = 0;
    const g = live = await twoGenies({
        out: OUT, say,
        host: {
            app: APP, agents: [{ id: ATLAS, name: 'atlas' }, { id: BOLT, name: 'bolt' }],
            seed: ({ runtime, temp }) => {
                bytes = ledger(runtime, ATLAS, 1_100);
                ledger(runtime, BOLT, 5, { kind: 'message', speaker: 'agent', peerName: null, text: `The whole report. ${'All of it in one message. '.repeat(36_000)}` });
                // The stand-in provider writes a line four times a second while this row runs (scripts/stub-codex.mjs).
                writeFileSync(join(temp, 'genie-stub-codex-ticker'), String(process.pid));
            },
        },
    });
    await g.host.start();
    await g.viewer.start();
    say(`the host runs ${g.host.version}, the viewer ${g.viewer.version}`);
    check(!OLD || g.host.version !== g.viewer.version, '0a-CONTROL-the-host-is-the-older-release', g.host.version);
    check(bytes > 6 * RELAY_FRAME_TEXT, '0b-CONTROL-the-chat-is-many-frames-long', `${Math.round(bytes / 1024)} KB`);
    const remote = await g.connect();
    await closeWhatsNew((e) => remote.evaluate(e));
    const listed = await until(() => remote.evaluate(() => /atlas/.test(document.body.textContent) && /bolt/.test(document.body.textContent)), 60_000);
    check(listed === true, '1-the-host-lets-them-in-and-its-agents-show');

    // 1. THE CHAT AND THE WORK.
    await remote.evaluate(GO, `#genie://agent/${ATLAS}?tab=stream`);
    const chat = await until(async () => { const c = await remote.evaluate(CHAT); return c.loaded && c.count > 10 && c.newest.includes('Answer 1100') && c.rows > 0 ? c : null; }, 60_000) ?? await remote.evaluate(CHAT);
    check(chat.loaded && chat.newest.includes('Answer 1100'), '2a-the-newest-messages-show', `${chat.count} messages; newest: ${chat.newest.slice(0, 60)}`);
    check(chat.rows > 0, '2b-the-agent-view-shows-its-work', `${chat.rows} rows`);
    await remote.shot(join(OUT, '1-chat-and-work.png'));

    // 2. A REPLY AS IT IS WRITTEN.
    const sent = await g.host.page.evaluate((id) => (window.genieTest ?? window.genie).prompt(id, 'Go on with the import.').then((r) => JSON.stringify(r)), ATLAS);
    const tick = async () => { const all = [...(await remote.evaluate(CHAT)).newest.matchAll(/tick (\d+)/g)]; return Number(all.at(-1)?.[1] ?? 0); };
    const began = await until(async () => (await tick()) || null, 60_000) ?? 0;
    const grew = [];
    for (let i = 0; i < 4; i += 1) { await new Promise((r) => setTimeout(r, OLD ? 6_000 : 2_000)); grew.push(await tick()); }
    check(began > 0 && grew.every((n, i) => n > (i ? grew[i - 1] : began)), '3-a-reply-arrives-as-it-is-written', `sent ${sent}; ticks ${began}, ${grew.join(', ')}`);
    await remote.shot(join(OUT, '2-a-reply-arriving.png'));

    // 3. A MESSAGE LARGER THAN A FRAME.
    await remote.evaluate(GO, `#genie://agent/${BOLT}?tab=stream`);
    if (OLD) {
        const said = await until(async () => { const r = await remote.evaluate(READ); return r.page && r.chat ? r : null; }, 60_000) ?? await remote.evaluate(READ);
        check(said.page?.includes('Update Genie there') && said.chat?.includes('Update Genie there') && said.retries >= 2, '4a-why-it-cannot-be-read-with-retry-in-both-places', JSON.stringify(said));
        await remote.shot(join(OUT, '3-could-not-be-read.png'));
        await g.host.page.evaluate((id) => (window.genieTest ?? window.genie).prompt(id, 'Shorter, please.').then(() => true), BOLT);
        await new Promise((r) => setTimeout(r, 5_000));
        check(await remote.evaluate(() => { const b = document.querySelector('[data-chat-loaded] [data-action="agent-read-retry"]'); if (!b) return false; b.click(); return true; }), '4b-retry-is-pressed');
        const back = await until(async () => { const c = await remote.evaluate(CHAT); return c.loaded && /tick \d/.test(c.newest) ? c : null; }, 30_000);
        check(back !== null, '4c-it-is-read-when-it-can-be', back?.newest.slice(-60) ?? JSON.stringify(await remote.evaluate(READ)));
        const both = await until(async () => { const r = await remote.evaluate(READ); return r.page === null && r.chat === null && (await remote.evaluate(CHAT)).rows > 0 ? r : null; }, 30_000);
        check(both !== null, '4d-the-agent-view-is-read-with-it', JSON.stringify(both ?? await remote.evaluate(READ)));
        await remote.shot(join(OUT, '4-after-retry.png'));
    } else {
        const c = await until(async () => { const now = await remote.evaluate(CHAT); return now.loaded && now.newest.includes('too large to show here') ? now : null; }, 60_000);
        check(Boolean(c?.newest.includes('The whole report.')), '4-one-message-too-large-stays-and-says-so', c?.newest.slice(-160) ?? JSON.stringify(await remote.evaluate(CHAT)).slice(0, 200));
        check((await remote.evaluate(CHAT)).count >= 10, '4b-the-others-are-there-too');
        await remote.shot(join(OUT, '3-too-large-to-show.png'));
    }
    say(`the largest frame the relay carried: ${Math.round(g.relay.largest.bytes / 1024)} KB sealed`);
    await finish();

    // 5. THE LIST ITSELF TOO LARGE, on a host that cannot send it.
    if (OLD) {
        const many = live = await twoGenies({ out: OUT, say, host: { app: APP, agents: Array.from({ length: 1_500 }, (_, n) => ({ id: `agent_${String(n).padStart(32, '0')}`, name: `agent-${n}` })) } });
        await many.host.start();
        await many.viewer.start();
        const size = await many.host.page.evaluate('(window.genieTest ?? window.genie).snapshot().then((s) => JSON.stringify(s).length)');
        check(size > RELAY_FRAME_TEXT, '5a-CONTROL-the-list-is-larger-than-a-frame', `${Math.round(size / 1024)} KB`);
        const page = await many.connect();
        const words = await until(() => page.evaluate(() => document.querySelector('[data-surface="agents-unread"]')?.textContent ?? null), 60_000);
        check(Boolean(words?.includes('Update Genie there')), '5b-the-window-says-that-genie-there-needs-the-update', words ?? 'nothing was said');
        await page.shot(join(OUT, '5-list-too-large.png'));
    }
} catch (error) {
    check(false, 'the-row-threw', error?.stack ?? String(error));
}
await over();
