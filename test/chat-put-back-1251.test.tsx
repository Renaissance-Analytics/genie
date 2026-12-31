// @vitest-environment happy-dom
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { switchNoteFor } from '../src/core/account-switch.js';
import { RESUME_AFTER_GENIE_RESTART, RESUME_AFTER_USER_RESTART } from '../src/core/agent-ops.js';
import { buildCarryOver } from '../src/core/carry-over.js';
import { chatMessages } from '../src/core/chat-view.js';
import { resumeAfterCliUpdate } from '../src/core/cli-update-drain.js';
import { cutWorkWords } from '../src/core/cut-work.js';
import { rateLimitWarning } from '../src/core/headroom.js';
import { agentRecord, mintAgentId, threadKeyFor, type AgentId } from '../src/core/identity.js';
import { reminderText } from '../src/core/inbox-reminders.js';
import { ledgerCut } from '../src/core/older-chat.js';
import { keepGoingPrompt } from '../src/core/plan-keepalive.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { readSaid, saidIn, SAID_ROWS } from '../src/core/provider-chat.js';
import { SIGNED_IN_AGAIN } from '../src/core/provider-login.js';
import { explainProviderStop, providerStopNote } from '../src/core/provider-stops.js';
import { missing, putBackMissed, SETTLE_MS } from '../src/core/put-back.js';
import { redockReorientation } from '../src/core/redock.js';
import { LIMIT_RESUME_PROMPT, OVERLOAD_RESUME_PROMPT, type DriverEvents } from '../src/core/session.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { readMessagesBefore } from '../src/core/thread-pages.js';
import { readHistory, readWholeHistory, RECOVERED_FIELD, ThreadStore } from '../src/core/thread-store.js';
import { recordLate, unsavedRowsOf } from '../src/core/unsaved-chat.js';
import { RESUME_AFTER_CALLED_OFF, RESUME_AFTER_RESTART, RESUME_AFTER_SUDDEN_END } from '../src/core/upgrade-drain.js';
import { resumeAfterMove } from '../src/core/workspace-move.js';
import { providerChatFile } from '../src/main/provider-chat-file.js';
import { classifyDataPath } from '../src/main/data-root.js';
import { chatHomesOf } from '../src/main/session-accounts.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';
import { OlderChat } from '../src/renderer/older-chat.js';

/**
 * WHAT A CHAT MISSED IS PUT BACK (Tynn #1251, part 2). Two chats were not saved for weeks while the provider kept its own file of the same
 * conversation. The messages of such a gap go back in their place, marked, and no row that is there is touched. Newer rows had been saved
 * after the gap by then, so "in its place" is in the middle of the file. Every file here is made up, in the two providers' own shapes.
 */
const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const THREAD = '0f8fad5b-d9cb-469f-a165-70867728950e';
const T = Date.now() - 20 * DAY;
const iso = (at: number) => new Date(at).toISOString();
const dirs: string[] = [];
let root: string, dir: string, id: AgentId, key: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'genie-1251-back-')); dirs.push(root); dir = join(root, 'sessions'); mkdirSync(dir); id = mintAgentId(); key = threadKeyFor(id); });
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

// --- what each provider writes ---
type Line = Record<string, unknown>;
const user = (at: number, text: string, over: Line = {}): Line => ({ parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, uuid: 'u', timestamp: iso(at), promptSource: 'sdk', sessionId: THREAD, ...over });
const answer = (at: number, text: string, over: Line = {}): Line => ({ parentUuid: 'u', isSidechain: false, message: { model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text }] }, type: 'assistant', uuid: 'a', timestamp: iso(at), sessionId: THREAD, ...over });
const step = (at: number): Line[] => [
    { type: 'assistant', isSidechain: false, message: { model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'ls' } }] }, timestamp: iso(at) },
    { type: 'user', isSidechain: false, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'x'.repeat(4000) }] }, timestamp: iso(at + 1000) },
    { type: 'queue-operation', operation: 'enqueue', timestamp: iso(at + 1000), sessionId: THREAD },
];
const codex = (at: number, role: string, text: string, kind?: string): Line => ({ timestamp: iso(at), type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'assistant' ? 'output_text' : 'input_text', text }], ...(kind ? { internal_chat_message_metadata_passthrough: { content_item_kinds: [kind] } } : {}) } });
const jsonl = (lines: readonly Line[]) => lines.map((l) => `${JSON.stringify(l)}\n`).join('');
function claudeChat(lines: readonly Line[], home = join(root, 'home')): string {
    const folder = join(home, 'projects', '-work-orbit');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${THREAD}.jsonl`), jsonl(lines));
    return join(folder, `${THREAD}.jsonl`);
}
const words = (line: Line, provider: 'claude' | 'codex' = 'claude') => {
    const said = saidIn(provider, Buffer.from(JSON.stringify(line)));
    return said === null ? null : said.event.kind === 'message' ? `${said.event.peerName ?? said.event.speaker}: ${said.event.text}` : said.event.kind;
};

// --- what Genie recorded ---
const event = (e: Partial<StreamEvent> & { kind: string }, at: number, run = 'run-1') => ({ message: { ...e, writtenByRun: run } as never, at: iso(at) });
/** One exchange as a run records it: its turn, the words, a step, the answer, its end. */
const exchange = (n: number, at: number, asked: string, answered: string) => [
    event({ kind: 'turn', n, by: 'you' }, at), event({ kind: 'message', speaker: 'you', peerName: null, text: asked }, at + 10),
    event({ kind: 'tool', toolCallId: `c${n}`, name: 'Bash', title: 'ls', status: 'completed' } as never, at + 2000),
    event({ kind: 'message', speaker: 'agent', peerName: null, text: answered }, at + 5000), event({ kind: 'finished', n }, at + 5100),
];
const said = (_n: number, at: number, asked: string, answered: string) => [user(at, asked), ...step(at + 2000), answer(at + 5000, answered)];
const log = (store = dir) => join(store, `${createHash('sha256').update(key).digest('hex').slice(0, 32)}.jsonl`);
const lines = (path = log()) => readFileSync(path, 'utf8').trimEnd().split('\n');
const chat = async (store: ThreadStore) => (await readWholeHistory(store, id)).rows.flatMap((r) => (r.event.kind === 'message' ? [`${r.event.recoveredFrom ? '+' : ''}${r.event.text}`] : []));
const look = (store: ThreadStore, file: string, provider: 'claude' | 'codex' = 'claude', now = Date.now()) => putBackMissed(store, id, { provider, threadId: THREAD, file }, now);

/** Saved, then nine days that were not, then saved again: as it was found. */
async function stopped(store = new ThreadStore(dir)) {
    await recordLate(store, key, exchange(1, T, 'first question', 'first answer'));
    await recordLate(store, key, exchange(2, T + 10 * DAY, 'after the gap', 'answer after the gap'));
    const file = claudeChat([
        ...said(1, T, 'first question', 'first answer'),
        ...said(2, T + DAY, 'missed one', 'missed answer one'),
        ...said(3, T + 5 * DAY, 'missed two', 'missed answer two'),
        ...said(4, T + 10 * DAY, 'after the gap', 'answer after the gap'),
    ]);
    return { store, file };
}

describe('a gap in the record', () => {
    it('gets what was said in it back, in its place, with its time and marked; every row that was there is as it was', async () => {
        const { store, file } = await stopped();
        const before = lines(), own = readFileSync(file), touched = statSync(file).mtimeMs;
        expect(await look(store, file)).toEqual({ rows: 4, cut: false });
        expect(await chat(store)).toEqual(['first question', 'first answer', '+missed one', '+missed answer one', '+missed two', '+missed answer two', 'after the gap', 'answer after the gap']);
        const after = lines(), rows = after.map((l) => JSON.parse(l) as { position: number; recorded_at: string; message: Record<string, unknown> });
        expect(after.filter((l) => before.includes(l))).toEqual(before);
        expect(after.length - before.length).toBe(6);
        const back = rows.filter((r) => r.message[RECOVERED_FIELD] !== undefined);
        expect(back.map((r) => [r.message['kind'], r.message['recoveredFrom'], r.recorded_at])).toEqual([
            ['turn', 'claude', iso(T + DAY)], ['message', 'claude', iso(T + DAY)], ['message', 'claude', iso(T + DAY + 5000)],
            ['turn', 'claude', iso(T + 5 * DAY)], ['message', 'claude', iso(T + 5 * DAY)], ['message', 'claude', iso(T + 5 * DAY + 5000)],
        ]);
        expect(rows.every((r, n) => n === 0 || r.position > rows[n - 1]!.position)).toBe(true);
        // The provider's file is only read.
        expect(readFileSync(file).equals(own) && statSync(file).mtimeMs === touched).toBe(true);
    });

    it('is looked at once: a second look, a host started again and a lost note of it add nothing', async () => {
        const { store, file } = await stopped();
        expect(await look(store, file)).toMatchObject({ rows: 4 });
        const after = lines();
        expect(await look(store, file)).toEqual({ rows: 0, cut: false });
        expect(await look(new ThreadStore(dir), file)).toEqual({ rows: 0, cut: false });
        for (const name of readdirSync(dir)) if (name.endsWith('.compared.json')) rmSync(join(dir, name));
        expect(await look(new ThreadStore(dir), file)).toEqual({ rows: 0, cut: false });
        expect(lines()).toEqual(after);
        expect(readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    });

    it('what is written next goes after everything, with a place of its own', async () => {
        const { store, file } = await stopped();
        expect(await look(store, file)).toMatchObject({ rows: 4 });
        await recordLate(store, key, exchange(3, Date.now(), 'the next one', 'the next answer'));
        const places = lines().map((l) => (JSON.parse(l) as { position: number }).position);
        expect(places.every((p, n) => n === 0 || p > places[n - 1]!)).toBe(true);
        expect((await chat(store)).slice(-3)).toEqual(['answer after the gap', 'the next one', 'the next answer']);
    });

    it('at the end of the record: what the killed Genie never wrote is added after the last row', async () => {
        const store = new ThreadStore(dir);
        await recordLate(store, key, exchange(1, T, 'first question', 'first answer'));
        const file = claudeChat([...said(1, T, 'first question', 'first answer'), ...said(2, T + DAY, 'missed one', 'missed answer one')]);
        expect(await look(store, file)).toEqual({ rows: 2, cut: false });
        expect(await chat(store)).toEqual(['first question', 'first answer', '+missed one', '+missed answer one']);
        expect(lines().map((l) => (JSON.parse(l) as { position: number }).position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    });

    it.each([3, 4])('in a part of the record that was put away, after exchange %i: in its place there, and every way of reading it agrees', async (last) => {
        const store = new ThreadStore(dir, { rotateBytes: 1500 });
        for (let n = 1; n <= last; n += 1) await recordLate(store, key, exchange(n, T + n * MINUTE, `question ${n}`, `answer ${n} ${'.'.repeat(300)}`));
        for (let n = last + 1; n <= 12; n += 1) await recordLate(store, key, exchange(n, T + 10 * DAY + n * MINUTE, `question ${n}`, `answer ${n} ${'.'.repeat(300)}`));
        expect((await store.segmentsNewestFirst(key)).length).toBeGreaterThan(3);
        const file = claudeChat(said(1, T + DAY, 'missed one', 'missed answer one'));
        expect(await look(store, file)).toEqual({ rows: 2, cut: false });
        const again = new ThreadStore(dir, { rotateBytes: 1500 });
        const all = await chat(again), at = all.indexOf('+missed one');
        expect([all[at - 2], all[at + 1], all[at + 2]]).toEqual([`question ${last}`, '+missed answer one', `question ${last + 1}`]);
        await again.indexing(key);
        await store.indexing(key);
        for (const s of [again, store, new ThreadStore(dir)]) for (const limit of [3, 20, 45, 500]) expect(await readHistory(s, id, { limit })).toEqual(await readWholeHistory(s, id, { limit }));
        // How many rows there are is kept too, also for a Genie that starts now.
        for (const s of [again, store, new ThreadStore(dir)]) expect(await s.logLength(key)).toBe((await s.readLog(key))!.length);
        await recordLate(again, key, exchange(13, Date.now(), 'the next one', 'the next answer'));
        const places = (await readWholeHistory(again, id)).rows.map((r) => r.position);
        expect(places.every((p, n) => n === 0 || p > places[n - 1]!)).toBe(true);
    });

    it('from Codex\'s file too, compactions among it', async () => {
        const store = new ThreadStore(dir);
        await recordLate(store, key, exchange(1, T, 'first question', 'first answer'));
        const folder = join(root, 'codex', 'sessions', '2026', '12', '01');
        mkdirSync(folder, { recursive: true });
        const file = join(folder, `rollout-2026-12-01T00-00-00-${THREAD}.jsonl`);
        writeFileSync(file, jsonl([
            codex(T, 'user', 'first question', 'user.text'), codex(T + 5000, 'assistant', 'first answer'),
            codex(T + DAY, 'user', '<environment_context>here</environment_context>', 'environments.environment_context'), codex(T + DAY, 'user', 'missed one', 'user.text'),
            { timestamp: iso(T + DAY + 1000), type: 'compacted', payload: { message: '' } }, codex(T + DAY + 5000, 'assistant', 'missed answer one'),
        ]));
        expect(await look(store, file, 'codex')).toEqual({ rows: 3, cut: false });
        const back = (await readWholeHistory(store, id)).rows.slice(-4).map((r) => r.event);
        expect(back).toMatchObject([{ kind: 'turn', by: 'you' }, { text: 'missed one', recoveredFrom: 'codex' }, { kind: 'divider', variant: 'compaction' }, { text: 'missed answer one', recoveredFrom: 'codex' }]);
    });
});

describe('while the chat goes on', () => {
    const places = (path = log()) => lines(path).map((l) => (JSON.parse(l) as { position: number }).position);
    const grows = (all: readonly number[]) => all.every((p, n) => n === 0 || p > all[n - 1]!);
    /** The store says each step by name; `at` runs right after one, with nothing done in between. */
    const stepping = (at: (step: string) => void, options: { rotateBytes?: number } = {}) => new ThreadStore(dir, { ...options, slowMs: 0, onSlow: (line) => { const step = /step=(put-in-\w+)/.exec(line)?.[1]; if (step !== undefined) at(step); } });

    it.each([['the file being written', undefined, ['put-in-copy', 'put-in-swap']], ['a part that was put away', 1500, ['put-in-copy', 'put-in-count', 'put-in-swap']]] as const)('a host killed after any step leaves a chat that reads whole and goes on, in %s', async (_where, rotateBytes, steps) => {
        const size = rotateBytes === undefined ? {} : { rotateBytes };
        const first = new ThreadStore(dir, size);
        for (let n = 1; n <= 8; n += 1) await recordLate(first, key, exchange(n, T + (n > 3 ? 10 * DAY : 0) + n * MINUTE, `question ${n}`, `answer ${n} ${'.'.repeat(300)}`));
        await first.indexing(key);
        const file = claudeChat(said(1, T + DAY, 'missed one', 'missed answer one'));
        const before = await chat(first), kills: Array<{ step: string; dir: string }> = [];
        expect(await look(stepping((step) => { const to = join(root, `killed-${step}`); cpSync(dir, to, { recursive: true }); kills.push({ step, dir: to }); }, size), file)).toEqual({ rows: 2, cut: false });
        expect(kills.map((k) => k.step)).toEqual(steps);
        for (const killed of kills) {
            // The lock is the killed host's: core/thread-lock-guard.ts has its own tests.
            for (const name of readdirSync(killed.dir)) if (name.endsWith('.lock')) rmSync(join(killed.dir, name), { recursive: true });
            const next = new ThreadStore(killed.dir, size), found = await chat(next);
            expect(found.filter((t) => !t.startsWith('+'))).toEqual(before);
            await recordLate(next, key, exchange(9, T + 10 * DAY + 9 * MINUTE, 'question 9', 'answer 9'));
            await look(next, file);
            const all = await readWholeHistory(next, id), whole = await chat(next), at = whole.indexOf('+missed one');
            expect(grows(all.rows.map((r) => r.position))).toBe(true);
            expect(whole.slice(at - 1, at + 3).map((t) => t.slice(0, 18))).toEqual(['answer 3 .........', '+missed one', '+missed answer one', 'question 4']);
            expect(whole.filter((t) => !t.startsWith('+'))).toEqual([...before, 'question 9', 'answer 9']);
            await next.indexing(key);
        }
    });

    it('what is written while the copy is made is in it: the chat is not kept waiting for the copy', async () => {
        const { file } = await stopped();
        const added = `${JSON.stringify({ position: 11, message: { kind: 'message', speaker: 'you', peerName: null, text: 'written meanwhile' }, run_id: null, recorded_at: iso(T + 11 * DAY) })}\n`;
        const locked: boolean[] = [];
        const store = stepping((step) => { if (step === 'put-in-copy') { locked.push(readdirSync(dir).some((n) => n.endsWith('.lock'))); appendFileSync(log(), added); } });
        expect(await look(store, file)).toEqual({ rows: 4, cut: false });
        expect(locked).toEqual([false]);
        expect((await chat(store)).slice(-3)).toEqual(['after the gap', 'answer after the gap', 'written meanwhile']);
        expect(grows(places())).toBe(true);
    });

    it('a chat cleared while the copy is made stays cleared', async () => {
        const { file } = await stopped();
        let copies = 0;
        const store = stepping((step) => { if (step === 'put-in-copy') { copies += 1; rmSync(log()); } });
        await look(store, file);
        expect([copies, existsSync(log())]).toEqual([1, false]);
        expect(readdirSync(dir).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    });

    it('the host goes on with its other work while thousands of messages are compared', async () => {
        const all = Array.from({ length: SAID_ROWS }, (_, n) => ({ at: T + n * 1000, prompt: false, event: { kind: 'message' as const, speaker: 'agent' as const, peerName: null, text: `n${n} ${'some words '.repeat(100)}` } }));
        let turns = 0, going = true;
        const count = () => { if (going) { turns += 1; setImmediate(count); } };
        setImmediate(count);
        const gaps = await missing(all, { gaps: [{ after: 1, from: T - DAY, to: T + 30 * DAY }], told: [] }, T + 30 * DAY);
        going = false;
        expect(gaps.map((g) => g.said.length)).toEqual([SAID_ROWS]);
        expect(turns).toBeGreaterThan(2);
    });
});

describe('a chat paged back past rows that were put back', () => {
    const row = (position: number, message: Record<string, unknown>) => `${JSON.stringify({ position, message: { ...message, writtenByRun: 'run-1' }, run_id: null, recorded_at: iso(T + position * 1000) })}\n`;
    const words = (text: string, back = false) => ({ kind: 'message', speaker: 'agent', peerName: null, text, ...(back ? { [RECOVERED_FIELD]: 'claude' } : {}) });
    const tool = (n: number) => ({ kind: 'tool', toolCallId: `c${n}`, name: 'Bash', title: 'ls', status: 'completed' });

    it('a ledger that begins with one: back to the beginning, every message once and in order', async () => {
        const store = new ThreadStore(dir), old = Array.from({ length: 40 }, (_, n) => row(n + 1, words(`m${n + 1}`)));
        const rows = [...old, row(40.25, words('back 1', true)), row(40.5, words('back 2', true)), row(40.75, words('back 3', true)), ...Array.from({ length: 2998 }, (_, n) => row(41 + n, n === 2997 ? words('the last') : tool(n)))];
        writeFileSync(log(), rows.join(''));
        const host = new SessionHost({ userData: root, driverFor: () => () => { throw new Error('nothing starts'); }, store: () => store, currentRecord: () => null, chatHomes: () => [] });
        await vi.waitFor(() => { expect(host.ledgerFor(id).length).toBeGreaterThan(2000); }, { timeout: 20_000 });
        const ledger = host.ledgerFor(id), textsOf = (all: readonly TimedEvent[]) => all.flatMap((r) => (r.event.kind === 'message' ? [r.event.text] : []));
        // CONTROL: the ledger was cut inside what was put back.
        expect(textsOf(ledger)).toEqual(['back 2', 'back 3', 'the last']);
        expect(ledgerCut(ledger)).toEqual({ before: 40.5 });
        const pages = new OlderChat((agentId, ask) => host.olderMessages(agentId as AgentId, { ...ask, lines: 25 }));
        pages.sync(id, ledger);
        for (let n = 0; n < 20 && pages.pages.more; n += 1) { pages.load(); await vi.waitFor(() => { expect(pages.pages.loading).toBe(false); }, { timeout: 10_000 }); }
        expect(pages.pages).toMatchObject({ more: false, problem: null });
        expect([...textsOf(pages.pages.rows), ...textsOf(ledger)]).toEqual([...old.map((_, n) => `m${n + 1}`), 'back 1', 'back 2', 'back 3', 'the last']);
        await host.settled();
    });

    it('the place to start is found among them too: what is after it is not read', async () => {
        writeFileSync(log(), [row(1, words('one')), row(2, words('two')), ...Array.from({ length: 999 }, (_, n) => row(2 + (n + 1) / 1000, words(`back ${n}`, true))), row(3, words('three'))].join(''));
        const real = JSON.parse;
        let parsed = 0;
        const spy = vi.spyOn(JSON, 'parse').mockImplementation(((text: string, reviver?: never) => { if (typeof text === 'string' && text.startsWith('{"position":')) parsed += 1; return real(text, reviver); }) as typeof JSON.parse);
        try {
            const page = await readMessagesBefore(new ThreadStore(dir), id, { before: 2.003 });
            expect(page.rows.map((r) => r.position)).toEqual([1, 2, 2.001, 2.002]);
        } finally { spy.mockRestore(); }
        expect(parsed).toBeLessThan(20);
    });

    it('pages already read are read again when something was put back in them', async () => {
        const ledger = (count: number) => [{ id: `${id}:earlier`, event: { kind: 'earlier', count, turns: 0 }, at: null }, { id: `${id}:h50`, event: words('newest'), at: null }] as unknown as TimedEvent[];
        let asked = 0;
        const pages = new OlderChat(async () => { asked += 1; return { ok: true, rows: [], before: null }; });
        const read = async (count: number) => { pages.sync(id, ledger(count)); pages.load(); await vi.waitFor(() => { expect(pages.pages.loading).toBe(false); }); };
        await read(49);
        await read(49);
        expect(asked).toBe(1);
        await read(53);
        expect(asked).toBe(2);
    });
});

describe('what is not put back', () => {
    it('anything from before the first row, or for a record with none: it was never there, or the person cleared it', async () => {
        const store = new ThreadStore(dir);
        const file = claudeChat([...said(1, T - 9 * DAY, 'long before', 'long before, answered'), ...said(2, T, 'first question', 'first answer'), ...said(3, T + DAY, 'missed one', 'missed answer one')]);
        expect(await look(store, file)).toEqual({ rows: 0, cut: false });
        expect(readdirSync(dir).filter((n) => n.endsWith('.jsonl'))).toEqual([]);
        // As if it had never been looked at: only what follows the first row comes back.
        for (const name of readdirSync(dir)) if (name.endsWith('.compared.json')) rmSync(join(dir, name));
        await recordLate(store, key, exchange(1, T, 'first question', 'first answer'));
        expect(await look(store, file)).toEqual({ rows: 2, cut: false });
        expect(await chat(store)).toEqual(['first question', 'first answer', '+missed one', '+missed answer one']);
    });

    it('what is recorded already, though the clocks differ a little or Genie\'s words were ahead of it; the same words said twice are two', async () => {
        const store = new ThreadStore(dir);
        await recordLate(store, key, exchange(1, T, 'go on', 'done'));
        await recordLate(store, key, exchange(2, T + 60 * MINUTE, 'go on', 'done'));
        const file = claudeChat([
            ...said(1, T + 1500, `${providerStopNote(explainProviderStop('cyberPolicy', { providerMessage: 'a\n\n---\n\nb' }), 1)}\n\n---\n\ngo on`, 'done'),
            ...said(2, T + 30 * MINUTE, 'go on', 'done'),
            ...said(3, T + 60 * MINUTE - 1500, 'go on', 'done'),
        ]);
        expect(await look(store, file)).toEqual({ rows: 2, cut: false });
        expect(await chat(store)).toEqual(['go on', 'done', '+go on', '+done', 'go on', 'done']);
    });

    it('a reply Genie recorded as one and the provider\'s file holds in parts: no part of it, beside a real gap', async () => {
        const store = new ThreadStore(dir), one = 'The header now wraps below 600 px.', two = 'The footer has its links first.';
        await recordLate(store, key, exchange(1, T, 'first question', `${one}\n\n${two}`));
        const file = claudeChat([user(T, 'first question'), answer(T + 6000, one), answer(T + 8000, two), ...said(2, T + DAY, 'missed one', 'missed answer one')]);
        expect(await look(store, file)).toEqual({ rows: 2, cut: false });
        expect(await chat(store)).toEqual(['first question', `${one}\n\n${two}`, '+missed one', '+missed answer one']);
    });

    it('a recorded message answers for one only: the same words said again minutes later, and missed, come back', async () => {
        const store = new ThreadStore(dir);
        await recordLate(store, key, exchange(1, T, 'go on', 'done'));
        const file = claudeChat([...said(1, T, 'go on', 'done'), ...said(2, T + 3 * MINUTE, 'go on', 'done')]);
        expect(await look(store, file)).toEqual({ rows: 2, cut: false });
        expect(await chat(store)).toEqual(['go on', 'done', '+go on', '+done']);
    });

    it('the last two minutes: their rows may still be on their way; the next look has them', async () => {
        const store = new ThreadStore(dir), now = Date.now();
        await recordLate(store, key, exchange(1, T, 'first question', 'first answer'));
        const file = claudeChat([...said(1, T, 'first question', 'first answer'), ...said(2, now - SETTLE_MS / 2, 'just now', 'just answered')]);
        expect(await look(store, file, 'claude', now)).toEqual({ rows: 0, cut: false });
        expect(await look(store, file, 'claude', now + 10 * MINUTE)).toEqual({ rows: 2, cut: false });
    });

    it('anything while rows still wait to be written: they go first', async () => {
        const { store, file } = await stopped();
        const held = unsavedRowsOf(store, id);
        held.bound({ againMs: 1_000_000 });
        await held.add([event({ kind: 'message', speaker: 'you', peerName: null, text: 'waits' }, Date.now())], new Error('held'));
        const before = lines();
        expect(await look(store, file)).toBeNull();
        expect(lines()).toEqual(before);
        expect(await held.flush()).toBe(true);
        expect(await look(store, file)).toEqual({ rows: 4, cut: false });
    });
});

describe('whose words a line of the provider\'s file is', () => {
    it('Claude Code\'s: the person\'s and the agent\'s, and nothing another program or Claude Code itself wrote there', () => {
        const at = T;
        expect(words(user(at, 'hello there'))).toBe('you: hello there');
        expect(words(user(at, 'x', { message: { role: 'user', content: 'said as one text' }, promptSource: undefined }))).toBe('you: said as one text');
        expect(words(answer(at, 'the reply'))).toBe('agent: the reply');
        expect(words({ type: 'attachment', isSidechain: false, attachment: { type: 'queued_command', commandMode: 'prompt', prompt: 'said meanwhile' }, timestamp: iso(at) })).toBe('you: said meanwhile');
        expect(words({ type: 'system', subtype: 'compact_boundary', isSidechain: false, compactMetadata: { preTokens: 9, postTokens: 3 }, timestamp: iso(at) })).toBe('divider');
        for (const nobody of [
            user(at, 'a subagent was told', { isSidechain: true }), user(at, 'a note', { isMeta: true }), user(at, 'a summary', { isCompactSummary: true }),
            user(at, '<task-notification>done</task-notification>', { promptSource: 'system', origin: { kind: 'task-notification' } }), user(at, 'from another program', { origin: { kind: 'peer' }, promptSource: undefined }),
            user(at, '<command-name>/compact</command-name>'), user(at, '[Request interrupted by user]'), user(at, '  '), step(at)[0]!, step(at)[1]!, step(at)[2]!,
            answer(at, 'API Error', { isApiErrorMessage: true }), answer(at, 'No response requested.', { message: { model: '<synthetic>', content: [{ type: 'text', text: 'No response requested.' }] } }),
            { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: 'x' }, timestamp: iso(at) }, { ...user(at, 'no time'), timestamp: undefined },
        ]) expect(words(nobody), JSON.stringify(nobody).slice(0, 200)).toBeNull();
        expect(saidIn('claude', Buffer.from('{"type":"user", torn'))).toBeNull();
        expect(saidIn('claude', Buffer.from(JSON.stringify(user(at, 'x', { message: { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', source: {} }] } }))))!.event).toMatchObject({ text: 'look', attachments: ['image'] });
    });

    it('Codex\'s: by the kind it names, and by how its own notes begin in files from before it did', () => {
        expect(words(codex(T, 'user', 'hello', 'user.text'), 'codex')).toBe('you: hello');
        expect(words(codex(T, 'user', 'hello'), 'codex')).toBe('you: hello');
        expect(words(codex(T, 'assistant', 'reply'), 'codex')).toBe('agent: reply');
        for (const nobody of [codex(T, 'user', 'rules', 'agents_md.instructions'), codex(T, 'user', '<environment_context>x'), codex(T, 'user', '# AGENTS.md instructions for x'), codex(T, 'developer', 'rules')]) expect(words(nobody, 'codex')).toBeNull();
    });

    /** What a Genie before beta.70 told its agents: chats of that time still hold it (Tynn #1381). */
    const OLDER_DESIGN_LOGIN = 'Claude Design login was run on this machine. Retry what needed it (the call that asked for /design-login). If it is refused again, say so: Genie will offer the login again.';
    it('what Genie said is Genie\'s, never the person\'s: every message it sends by itself, and all it puts above theirs', () => {
        const cut = cutWorkWords({ subagents: [], tasks: [], jobs: [] } as never, { from: 'A', to: 'B', turnCut: true })!;
        for (const own of [RESUME_AFTER_RESTART, RESUME_AFTER_SUDDEN_END, RESUME_AFTER_CALLED_OFF, RESUME_AFTER_USER_RESTART, ...Object.values(RESUME_AFTER_GENIE_RESTART), SIGNED_IN_AGAIN, OLDER_DESIGN_LOGIN, LIMIT_RESUME_PROMPT, OVERLOAD_RESUME_PROMPT, resumeAfterCliUpdate('Claude Code'), resumeAfterMove('/a', '/b'), cut, keepGoingPrompt({ step: 1, of: 3, doing: 'x' } as never)]) expect(words(user(T, own))).toBe(`genie: ${own}`);
        expect(words(user(T, reminderText(2)))).toBeNull();
        expect(words(user(T, 'AgentInbox delivery: 1 message\n[]'))).toBeNull();
        const carried = buildCarryOver({ from: 'codex', to: 'claude', agentName: 'atlas', since: null, plan: [], rows: [{ at: T, event: { kind: 'message', speaker: 'agent', peerName: null, text: 'above\n\n---\n\nbelow' } }] })!.text;
        const warning = rateLimitWarning({ windows: [{ window: '5h', leftPct: 4, resetsAtMs: T + DAY, over: false }] } as never, T)!;
        // And as it reads when no other account takes over (Tynn #1441).
        const alone = [null, T + DAY].map((firstResetAtMs) => rateLimitWarning({ windows: [{ window: '5h', leftPct: 4, resetsAtMs: T + DAY, over: false }] } as never, T, { nobody: true, firstResetAtMs })!);
        const above = [switchNoteFor({ to: 'B', from: 'A', movesLater: false, headroom: null, nowMs: T }), switchNoteFor({ to: 'B', from: 'A', movesLater: true, headroom: null, nowMs: T }), providerStopNote(explainProviderStop('cyberPolicy', { providerMessage: 'a\n\n---\n\nb' }), 2), warning, ...alone, redockReorientation(iso(T))];
        for (const note of [...above, carried]) expect(words(user(T, `${note}\n\n---\n\nmy own words`))).toBe('you: my own words');
        expect(words(user(T, `${above.join('\n\n---\n\n')}\n\n---\n\nmy own words`))).toBe('you: my own words');
        for (const theirs of ['one part\n\n---\n\nanother part', 'You have a point.\n\n---\n\nDo it.', 'Your plan has a hole.']) expect(words(user(T, theirs))).toBe(`you: ${theirs}`);
    });

    it('is read from the end, back to where the last look was, within a bound', async () => {
        const file = claudeChat(Array.from({ length: SAID_ROWS + 5 }, (_, n) => answer(T + n * 1000, `n${n}`)));
        const all = await readSaid('claude', file, null);
        expect([all.said.length, all.cut, (all.said[0]!.event as { text: string }).text, (all.said.at(-1)!.event as { text: string }).text]).toEqual([SAID_ROWS, true, 'n5', `n${SAID_ROWS + 4}`]);
        const newer = await readSaid('claude', file, T + (SAID_ROWS + 2) * 1000);
        expect(newer).toMatchObject({ cut: false, said: [{ event: { text: `n${SAID_ROWS + 3}` } }, { event: { text: `n${SAID_ROWS + 4}` } }] });
    });
});

describe('the file of a conversation', () => {
    it('is found by its id alone, the copy written last; nothing else is ever named', async () => {
        const [a, b] = [join(root, 'a'), join(root, 'b')];
        const old = claudeChat([user(T, 'x')], a), newest = claudeChat([user(T, 'x')], b);
        utimesSync(old, new Date(T), new Date(T));
        expect(await providerChatFile('claude', THREAD, [a, b, join(root, 'none')])).toBe(newest);
        expect(await providerChatFile('claude', '11111111-d9cb-469f-a165-70867728950e', [a, b])).toBeNull();
        writeFileSync(join(a, 'projects', 'x.jsonl'), '');
        expect(await providerChatFile('claude', '../x', [a, b])).toBeNull();
        const day = join(root, 'c', 'archived_sessions', '2026', '11', '02');
        mkdirSync(day, { recursive: true });
        writeFileSync(join(day, `rollout-x-${THREAD}.jsonl`), '');
        expect(await providerChatFile('codex', THREAD, [join(root, 'c')])).toBe(join(day, `rollout-x-${THREAD}.jsonl`));
    });

    it('a Codex chat is looked for first in the day its id was made, however many days came after', async () => {
        const made = new Date(2024, 1, 3, 12), stamp = made.getTime().toString(16).padStart(12, '0'), thread = `${stamp.slice(0, 8)}-${stamp.slice(8)}-7a6b-8c7d-12510000cccc`;
        const sessions = join(root, 'long', 'sessions'), day = (d: Date) => join(sessions, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'));
        for (let n = 0; n < 1000; n += 1) mkdirSync(day(new Date(2024, 1, 3 + n)), { recursive: true });
        const file = join(day(made), `rollout-x-${thread}.jsonl`);
        writeFileSync(file, '');
        expect(await providerChatFile('codex', thread, [join(root, 'long')])).toBe(file);
    });

    it('the note of how far it was compared is among the files Genie knows', () => {
        expect(classifyDataPath(`runtime/sessions/${'a'.repeat(32)}.compared.json`)).toEqual(classifyDataPath(`runtime/sessions/${'a'.repeat(32)}.segments.json`));
        // A write's own leftover, as every such file there: it names itself, and is this machine's.
        const [ours, known] = ['.jsonl.put-back.tmp', '.segments.json.tmp'].map((end) => classifyDataPath(`runtime/sessions/${'a'.repeat(32)}${end}`));
        expect(ours).toMatchObject({ kind: 'machine', holds: known!.holds });
    });
});

describe('where the provider\'s own file is looked for', () => {
    const main = { claude: '/home/x/.claude', codex: '/home/x/.codex' };

    it('in the provider\'s main folder, then in each of its accounts\' folders, and in no other provider\'s', () => {
        const accounts = [{ provider: 'claude' }, { provider: 'claude', configDir: '/g/claude/a' }, { provider: 'codex', configDir: '/g/codex/b' }] as const;
        expect(chatHomesOf('claude', accounts, main)).toEqual(['/home/x/.claude', '/g/claude/a']);
        expect(chatHomesOf('codex', accounts, main)).toEqual(['/home/x/.codex', '/g/codex/b']);
        expect(chatHomesOf('another', accounts, main)).toEqual([]);
    });

    it('the host gives its agents the folders of the accounts it knows', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/new SessionHost\(\{[\s\S]{0,2500}chatHomes: \(provider\) => chatHomesOf\(provider, accounts\.list\(\), legacyProviderHomes\(\)\),/);
    });
});

describe('in the host', () => {
    const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
    const hostOf = (store: ThreadStore, record: ReturnType<typeof agentRecord>) => {
        const runs: DriverEvents[] = [];
        const driverFor: DriverFor = () => (options) => { runs.push(options.events); return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return THREAD; } }; };
        const host = new SessionHost({ userData: root, driverFor, processTree: noTree, store: () => store, currentRecord: () => record, chatHomes: () => [join(root, 'home')], threadInAccount: () => 'present' });
        const shown = () => host.ledgerFor(id).flatMap((r) => (r.event.kind === 'message' ? [r.event.text] : []));
        return { host, runs, shown };
    };
    const WHOLE = ['first question', 'first answer', 'missed one', 'missed answer one', 'missed two', 'missed answer two', 'after the gap', 'answer after the gap'];
    const recordOf = () => ({ ...agentRecord({ id, workspaceId: 'orbit', provider: 'claude', name: 'atlas' }), threadId: THREAD });

    it('a chat that is looked at, or an agent that starts, gets it back by itself, and the start does not wait', async () => {
        const { store } = await stopped();
        const { host, shown } = hostOf(store, recordOf());
        shown();
        await vi.waitFor(() => { expect(shown()).toEqual(WHOLE); }, { timeout: 10_000 });
        const detail = { agent: { id, name: 'atlas', provider: 'claude', fidelity: 'attached' }, session: null, rows: host.ledgerFor(id) } as never;
        const messages = chatMessages(detail);
        expect(messages.map((m) => m.putBackFrom)).toEqual([undefined, undefined, 'Claude Code', 'Claude Code', 'Claude Code', 'Claude Code', undefined, undefined]);
        const html = renderToStaticMarkup(<ChatFlyout thread={{ agentId: id, name: 'atlas', fidelity: 'attached', unread: null, messages, context: null, loaded: true, earlier: false, arriving: null } as never} onSend={() => {}} onClose={() => {}} />);
        expect(html.match(/data-chat-put-back=""/g)).toHaveLength(4);
        expect(html).toContain('put back from Claude Code');
        expect(html).toContain('This chat was not being saved when this was said. Genie put it back from Claude Code’s own copy.');
    });

    it('never in the middle of a turn: the rows an open turn is read from stay where they are until it ends', async () => {
        const { store, file } = await stopped(), whole = readFileSync(file);
        rmSync(file);
        const { host, runs, shown } = hostOf(store, recordOf());
        expect(host.start(recordOf(), root)).toEqual({ ok: true });
        host.prompt(id, 'working on it', 'you');
        await vi.waitFor(() => { expect(shown()).toContain('first answer'); }, { timeout: 10_000 });
        await host.putBack(id);
        const during = shown();
        writeFileSync(file, whole);
        await host.putBack(id, true);
        expect(await chat(store)).toContain('+missed one');
        // Asked for longer than reading them again takes: the first answer after a change is the old rows either way.
        for (let n = 0; n < 20; n += 1) { expect(shown()).toEqual(during); await new Promise((r) => { setTimeout(r, 25); }); }
        runs[0]!.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null });
        await vi.waitFor(() => { expect(shown()).toEqual([...WHOLE, 'working on it']); }, { timeout: 10_000 });
        host.stop(id);
        await host.settled();
    });

    it('a switch to another provider carries it: a record that stopped is not taken for the recent chat', async () => {
        const store = new ThreadStore(dir);
        await recordLate(store, key, exchange(1, T, 'first question', 'first answer'));
        claudeChat([...said(1, T, 'first question', 'first answer'), ...said(2, T + 9 * DAY, 'the recent question', 'the recent answer')]);
        const { host } = hostOf(store, recordOf());
        const { rows } = await host.historyRows(id, { limit: 400, maxBytes: 128 * 1024 });
        const carried = buildCarryOver({ from: 'claude', to: 'codex', agentName: 'atlas', since: null, plan: [], rows })!;
        expect(carried).toMatchObject({ turns: 2, of: 2 });
        expect(carried.text).toContain('Person: the recent question\natlas: the recent answer');
    });

    it('a chat that is saved again is looked at again: what did not fit meanwhile comes back too', async () => {
        const store = new ThreadStore(dir), record = recordOf();
        await recordLate(store, key, exchange(1, T, 'first question', 'first answer'));
        claudeChat(said(1, T, 'first question', 'first answer'));
        const { host } = hostOf(store, record);
        host.start(record, root);
        await host.putBack(id);
        const held = unsavedRowsOf(store, id);
        held.bound({ againMs: 1_000_000 });
        await held.add([event({ kind: 'notice', level: 'info', message: 'waits' } as never, Date.now())], new Error('held'));
        // The look at the start noted a time after these: one that is not known is asked in full.
        for (const name of readdirSync(dir)) if (name.endsWith('.compared.json')) rmSync(join(dir, name));
        claudeChat([...said(1, T, 'first question', 'first answer'), ...said(2, T + DAY, 'did not fit', 'did not fit, answered')]);
        expect(await held.flush()).toBe(true);
        await vi.waitFor(async () => { expect(await chat(store)).toEqual(['first question', 'first answer', '+did not fit', '+did not fit, answered']); }, { timeout: 10_000 });
        host.stop(id);
        await host.settled();
    });
});
