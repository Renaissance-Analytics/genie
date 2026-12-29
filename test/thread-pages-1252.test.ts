import { mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { restartingWords } from '../src/core/account-move.js';
import { chatMessages, type ChatDetail } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentId } from '../src/core/identity.js';
import { memoryPair } from '../src/core/line-transport.js';
import { ledgerCut, OLDER_PAGE_BYTES } from '../src/core/older-chat.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { SessionDriverFactory } from '../src/core/session.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { readLedgerBefore, readMessagesBefore } from '../src/core/thread-pages.js';
import { openAgentThread, readWholeHistory, RUN_FIELD, threadLogFile, ThreadStore } from '../src/core/thread-store.js';
import { sessionsDir } from '../src/main/paths.js';
import { SessionEngineClient } from '../src/main/session-engine-client.js';
import { SessionEngineServer } from '../src/main/session-engine-server.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * THE MESSAGES BEFORE THE LEDGER (Tynn #1252). After a restart the chat was built from the newest 3,000 rows or 4 MB of the
 * log, and tool rows and debug notices filled them: one real log had 3 messages in its newest 3,000 rows. The rest was on
 * the disk, and nothing read it. Every log here is synthetic, in a folder of its own.
 */
let dir: string;
let hosts: SessionHost[] = [];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-pages-')); hosts = []; });
afterEach(async () => { vi.restoreAllMocks(); await Promise.all(hosts.map((h) => h.settled())); await rm(dir, { recursive: true, force: true }); });

type Row = Record<string, unknown>;
const turn = (n: number): Row => ({ kind: 'turn', n, by: 'you' });
const said = (speaker: 'you' | 'agent', text: string): Row => ({ kind: 'message', speaker, peerName: null, text });
const think = (text: string): Row => ({ kind: 'think', text });
const tool = (i: number, bytes = 60): Row => ({ kind: 'tool', toolCallId: `c${i}`, name: 'Bash', title: `step ${i}`, status: 'completed', toolKind: 'execute', rawInput: null, output: 'x'.repeat(bytes) });
const debug = (i: number): Row => ({ kind: 'notice', level: 'debug', message: `heartbeat ${i}` });
const tools = (n: number, bytes?: number): Row[] => Array.from({ length: n }, (_, i) => (i % 5 === 0 ? debug(i) : tool(i, bytes)));
/** `n` exchanges, numbered on from `from`. */
const talk = (from: number, n: number): Row[] => Array.from({ length: n }, (_, i) => [turn(from + i), said('you', `question ${from + i}`), said('agent', `answer ${from + i}`)]).flat();

/** A log as the store writes it, position by position. */
async function log(sessions: string, id: AgentId, rows: readonly Row[], run = 'run-old'): Promise<void> {
    const file = threadLogFile(sessions, id);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, rows.map((message, i) => `${JSON.stringify({ position: i + 1, message: { ...message, [RUN_FIELD]: message[RUN_FIELD] ?? run }, recorded_at: new Date(Date.UTC(2026, 10, 1) + i * 1000).toISOString() })}\n`).join(''));
}

async function linesParsed<T>(fn: () => Promise<T>): Promise<{ value: T; parsed: number }> {
    const real = JSON.parse;
    let parsed = 0;
    vi.spyOn(JSON, 'parse').mockImplementation(((text: string, reviver?: never) => {
        if (typeof text === 'string' && text.startsWith('{"position":')) parsed += 1;
        return real(text, reviver);
    }) as typeof JSON.parse);
    try { return { value: await fn(), parsed }; } finally { vi.mocked(JSON.parse).mockRestore(); }
}

const texts = (rows: readonly { event: TimedEvent['event'] }[]): string[] => rows.flatMap((r) => (r.event.kind === 'message' ? [r.event.text] : []));
const chatOf = (rows: readonly { event: TimedEvent['event']; at: number | null; position: number }[]) => chatMessages({
    agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared' }, session: null,
    rows: rows.map((r) => ({ id: `h${r.position}`, event: r.event, at: r.at })),
} as ChatDetail);

/** Every page, newest first, put together: oldest row first. Never without end. */
async function allPages(store: ThreadStore, id: AgentId, before: number | null, options: { run?: string; scanBytes?: number } = {}, lines = 40) {
    let rows: Awaited<ReturnType<typeof readMessagesBefore>>['rows'] = [];
    let calls = 0;
    for (let next = before, first = true; first || next !== null; first = false) {
        const page = await readMessagesBefore(store, id, { before: next, lines }, options);
        if (next !== null && page.before !== null) expect(page.before).toBeLessThan(next);
        rows = [...page.rows, ...rows];
        next = page.before;
        if ((calls += 1) > 500) throw new Error('the pages never ended');
    }
    return { rows, calls };
}

describe('a page of messages from before the ledger', { timeout: 60_000 }, () => {
    it('finds the messages behind thousands of tool rows and notices, and parses only the messages', async () => {
        const id = mintAgentId();
        await log(dir, id, [...talk(1, 50), ...tools(9000)]);
        const { value: page, parsed } = await linesParsed(() => readMessagesBefore(new ThreadStore(dir), id, { before: 6151 }));
        expect(texts(page.rows)).toEqual(Array.from({ length: 50 }, (_, i) => [`question ${i + 1}`, `answer ${i + 1}`]).flat());
        expect(page.before).toBeNull();
        expect(parsed).toBeLessThanOrEqual(150);
    });

    it('page after page to the first message, it is the chat the whole record gives', async () => {
        const id = mintAgentId();
        // Thoughts with a call between them, a compaction reported twice, a stop, a carried message, a queued one delivered later.
        const mixed = (n: number): Row[] => [
            turn(n), said('you', `ask ${n}`), think(`first ${n}`), think(`joined ${n}`), tool(n), think(`second ${n}`), debug(n), said('agent', `reply ${n}\nwith a line`),
            ...(n % 7 === 0 ? [{ kind: 'divider', variant: 'compaction', before: 9000, after: 1200 }, debug(n), { kind: 'divider', variant: 'compaction', before: 9000, after: 1200 }, tool(n), { kind: 'divider', variant: 'compaction', before: 9000, after: 1200 }] : []),
            ...(n % 5 === 0 ? [{ kind: 'stopped', n, by: 'you' }] : []),
            ...(n % 6 === 0 ? [{ kind: 'notice', level: 'info', message: 'Moved', carried: { text: `what was said ${n}` } }] : []),
            // A helper's end (Tynn #1426).
            ...(n % 7 === 0 ? [{ kind: 'notice', level: 'info', message: `Helper finished ${n}`, helper: { id: 'h1', call: null, on: 'x', outcome: 'finished', since: 1, at: 2, report: '' } }] : []),
            ...(n % 4 === 0 ? [{ ...said('you', `queued ${n}`), pending: { id: `q${n}`, content: [{ type: 'text', text: 'x' }] } }, tool(n), { kind: 'prompt_delivery', id: `q${n}`, status: 'sent' }] : []),
            ...tools(n % 11),
        ];
        await log(dir, id, Array.from({ length: 120 }, (_, i) => mixed(i + 1)).flat());
        const store = new ThreadStore(dir);
        const whole = chatOf((await readWholeHistory(store, id)).rows).map(({ who, text, delivered, at }) => ({ who, text, delivered, at }));
        const { rows, calls } = await allPages(store, id, null);
        expect(calls).toBeGreaterThan(5);
        expect(chatOf(rows).map(({ who, text, delivered, at }) => ({ who, text, delivered, at }))).toEqual(whole);
        // And the content kept for sending a draft again stays on the host.
        expect(JSON.stringify(rows)).not.toContain('"type":"text"');
    });

    it('the lines Genie wrote into the chat are there, from the log and from the ledger, and no other notice (Tynn #1427)', async () => {
        const id = mintAgentId();
        const notice = (message: string, more: Row = {}): Row => ({ kind: 'notice', level: 'info', message, ...more });
        const moved = restartingWords('the other account', false), off = 'Genie switched off an entry.';
        const written: Row[] = [
            turn(1), said('you', 'question'), notice(moved, { chat: true }), said('agent', 'answer'), notice(off, { chat: true, switchedOff: 'entry-1' }),
            debug(1), notice('only in the Agent view'), notice('It says "chat":true, and "chat" is only a word in it'), notice('nested', { headroom: { chat: true } }), said('you', 'last'),
        ];
        await log(dir, id, written);
        const store = new ThreadStore(dir);
        const { rows } = await allPages(store, id, null);
        const notices = (list: readonly { event: TimedEvent['event'] }[]) => list.flatMap((r) => (r.event.kind === 'notice' ? [r.event.message] : []));
        expect(notices(rows)).toEqual([moved, off]);
        expect(chatOf(rows).map((m) => m.text)).toEqual(['question', moved, 'answer', off, 'last']);
        expect(chatOf(rows).find((m) => m.text === off)).toMatchObject({ switchedOff: 'entry-1' });
        const ledger = written.map((event, i) => ({ id: `run:${i}`, event: event as unknown as TimedEvent['event'], at: i }));
        expect(notices(readLedgerBefore(ledger, { before: 'run:9' })!.rows)).toEqual([moved, off]);
    });

    it('one call reads a bounded piece of the log, and says where the next goes on', async () => {
        const id = mintAgentId();
        await log(dir, id, [...talk(1, 3), ...tools(4000, 500)]);
        const store = new ThreadStore(dir);
        const first = await readMessagesBefore(store, id, { before: null }, { scanBytes: 256 * 1024 });
        expect(texts(first.rows)).toEqual([]);
        expect(first.before).toBeGreaterThan(3000);
        const { rows, calls } = await allPages(store, id, null, { scanBytes: 256 * 1024 });
        expect(calls).toBeGreaterThan(5);
        expect(texts(rows)).toHaveLength(6);
    });

    it('starts where it is asked to: a page near the beginning of a long log does not read the end of it', async () => {
        const id = mintAgentId();
        await log(dir, id, [...talk(1, 10), ...tools(20_000, 500)]);
        const file = await open(threadLogFile(dir, id), 'r');
        const proto = Object.getPrototypeOf(file) as { read: (...args: unknown[]) => Promise<{ bytesRead: number }> };
        await file.close();
        const real = proto.read;
        let bytes = 0;
        vi.spyOn(proto, 'read').mockImplementation(async function (this: unknown, ...args: unknown[]) { const r = await real.apply(this, args); bytes += r.bytesRead; return r; });
        const page = await readMessagesBefore(new ThreadStore(dir), id, { before: 31 });
        expect(texts(page.rows)).toHaveLength(20);
        // The log is over 10 MB: a few small reads find the place.
        expect(bytes).toBeGreaterThan(0);
        expect(bytes).toBeLessThan(3 * 1024 * 1024);
    });

    it('a page is bounded in bytes, and one huge message is cut to fit', async () => {
        const id = mintAgentId();
        await log(dir, id, [turn(1), said('agent', 'h'.repeat(900 * 1024)), ...Array.from({ length: 40 }, (_, i) => said('agent', `${i} ${'y'.repeat(20 * 1024)}`))]);
        const store = new ThreadStore(dir);
        let next: number | null = null, pages = 0, seen = 0;
        do {
            const page = await readMessagesBefore(store, id, { before: next });
            expect(Buffer.byteLength(JSON.stringify(page.rows))).toBeLessThan(OLDER_PAGE_BYTES + 16 * 1024);
            seen += texts(page.rows).length;
            next = page.before;
            pages += 1;
        } while (next !== null && pages < 100);
        expect(seen).toBe(41);
        expect(pages).toBeGreaterThan(3);
    });

    it('reads on through the segments a rotated log leaves', async () => {
        const id = mintAgentId();
        const store = new ThreadStore(dir, { rotateBytes: 16 * 1024 });
        const thread = openAgentThread(store, id);
        for (let n = 1; n <= 60; n += 1) await thread.record([...talk(n, 1), ...tools(8, 200)] as never);
        expect((await store.segmentsNewestFirst('genie:agent:' + id + ':thread')).length).toBeGreaterThan(3);
        const { rows } = await allPages(store, id, null);
        expect(texts(rows)).toEqual(Array.from({ length: 60 }, (_, i) => [`question ${i + 1}`, `answer ${i + 1}`]).flat());
    });

    it('a gap: only the rows from `from` on; the rows of the run now going are left out; a broken line is passed over', async () => {
        const id = mintAgentId();
        const live = talk(31, 2).map((r) => ({ ...r, [RUN_FIELD]: 'run-now' }));
        await log(dir, id, [...talk(1, 30), ...live]);
        const store = new ThreadStore(dir);
        const gap = await readMessagesBefore(store, id, { before: 61, from: 31 });
        expect(texts(gap.rows)).toEqual(texts((await readWholeHistory(store, id)).rows.filter((r) => r.position >= 31 && r.position < 61)));
        expect(gap.before).toBe(31);
        expect(texts((await allPages(store, id, null, { run: 'run-now' })).rows)).toHaveLength(60);
        const file = threadLogFile(dir, id);
        await writeFile(file, `${JSON.stringify({ position: 1, message: said('you', 'the first') })}\n{"position":2,"message":{"kind":"message","sp\nnot a row\n${JSON.stringify({ position: 4, message: said('agent', 'the last') })}\n`);
        expect(texts((await allPages(store, id, 5)).rows)).toEqual(['the first', 'the last']);
    });
});

const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const driverFor: DriverFor = () => (() => ({ start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } })) as unknown as SessionDriverFactory;

describe('the host after a restart', { timeout: 60_000 }, () => {
    it('the ledger holds no message, and the pages before it go back to the first, over the engine link too', async () => {
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'tynn', provider: 'codex', name: 'atlas' });
        await log(sessionsDir(dir), record.id, [...talk(1, 40), ...tools(3500)]);
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree });
        hosts.push(host);
        await vi.waitFor(() => expect(host.ledgerFor(record.id).length).toBeGreaterThan(1), { timeout: 20_000 });
        const ledger = host.ledgerFor(record.id);
        // CONTROL: this is the owner's log, no message in its newest rows.
        expect(texts(ledger)).toEqual([]);
        const cut = ledgerCut(ledger);
        expect(cut).toEqual({ before: 621 });
        const direct = await host.olderMessages(record.id, cut);
        expect(direct).toMatchObject({ ok: true, before: null });
        expect(texts((direct as { rows: readonly TimedEvent[] }).rows)).toHaveLength(80);
        // The ids are the ledger's own, so a row is the same row in both.
        expect((direct as { rows: readonly TimedEvent[] }).rows[0]!.id).toBe(`${record.id}:h1`);

        const server = new SessionEngineServer({ token: 'pages-token', build: 't' });
        server.attach(host);
        const [h, w] = memoryPair();
        server.accept(h);
        const client = new SessionEngineClient();
        expect(await client.connect(w, 'pages-token')).toMatchObject({ ok: true });
        expect(await client.olderMessages(record.id, cut)).toEqual(direct);
        expect(await client.olderMessages(record.id, { before: 'x' })).toMatchObject({ ok: false });
    });

    it('a ledger that cannot be read says so, rather than being an empty one: the chat then never shows mail alone', async () => {
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'tynn', provider: 'codex', name: 'atlas' });
        await log(sessionsDir(dir), record.id, [...talk(1, 4)]);
        // The newest line is not an entry: the ledger's own read refuses the log; a page passes over the line.
        const file = threadLogFile(sessionsDir(dir), record.id);
        await writeFile(file, `${JSON.stringify({ position: 1, message: said('you', 'still here') })}\n{"position":2,"mess\n`);
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree });
        hosts.push(host);
        host.ledgerFor(record.id);
        await vi.waitFor(() => expect(host.historyPending(record.id)).toBe(false), { timeout: 20_000 });
        const cut = ledgerCut(host.ledgerFor(record.id));
        expect(cut).toEqual({ before: null });
        const page = await host.olderMessages(record.id, cut);
        expect(texts((page as { rows: readonly TimedEvent[] }).rows)).toEqual(['still here']);
    });
});
