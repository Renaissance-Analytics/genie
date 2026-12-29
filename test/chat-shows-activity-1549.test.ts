import { describe, expect, it } from 'vitest';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { toStreamEvent, type StreamEvent } from '../src/core/stream-event.js';

/**
 * AFTER A MESSAGE THE CHAT ALWAYS SAYS WHAT THE AGENT IS DOING, UNTIL IT ANSWERS (Tynn #1549). A message to an idle agent moved it to another
 * account; its provider then compacted a long conversation for 69 s, and the whole time the chat ended with "Running on … now.".
 * The rows here are that agent's, in their order and at their distances (ms).
 */
type Session = NonNullable<AgentDetail['session']>;
type Row = AgentDetail['rows'][number];
const WRITTEN = 1_700_000_000_000;
const session = (over: Partial<Session>): Session => ({
    running: true, turnState: 'idle', startedAt: WRITTEN - 60_000, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null, ...over,
} as Session);
const rowsUpTo = (n: number): Row[] => {
    const say = (message: string): StreamEvent => ({ kind: 'notice', level: 'info', message, headroom: null, model: null, estimate: null, chat: true } as unknown as StreamEvent);
    const all: [number, StreamEvent | null][] = [
        [0, { kind: 'message', speaker: 'you', peerName: null, text: 'Is it done?' }],
        [200, say('Restarting on Work.')],
        [5_000, say('Running on Work now.')],
        [5_100, { kind: 'turn', turn: 9 } as unknown as StreamEvent],
        [5_400, toStreamEvent({ sessionUpdate: 'compaction_update', status: 'in_progress', trigger: 'auto' })],
        [74_000, toStreamEvent({ sessionUpdate: 'notice', notice: { level: 'info', message: 'Compacted' }, _meta: { 'particle.academy/compaction': { trigger: 'auto', preTokens: 366_000, postTokens: 18_000 } } })],
        [74_010, toStreamEvent({ sessionUpdate: 'compaction_update', status: 'completed', trigger: 'auto' })],
        [109_000, { kind: 'message', speaker: 'agent', peerName: null, text: 'Yes, it is done.' }],
    ];
    return all.slice(0, n).flatMap(([after, event], i) => (event === null ? [] : [{ id: `r${i}`, event, at: WRITTEN + after }]));
};
const thread = (rows: Row[], s: Session) => chatThreadFrom({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w/tynn' }, session: s, rows, turns: 9, cost: null, refusal: null } as AgentDetail, 'a1', [], () => 0);
const lines = (rows: Row[], s: Session) => thread(rows, s).messages.map((m) => m.text);
const moving = { label: 'Home', movesTo: { label: 'Work' }, restarting: true } as unknown as Session['account'];
const working = session({ turnState: 'working' });

describe('the end of the chat, from the message to the answer', () => {
    it.each<[string, number, Session, { words: string; since: number | null } | null]>([
        ['its restart on the other account', 2, session({ running: false, starting: true, account: moving }), { words: 'Switching to Work', since: WRITTEN + 200 }],
        ['it is up and has not begun', 3, session({ starting: true }), { words: 'Starting', since: WRITTEN + 5_000 }],
        ['its turn has begun and says nothing yet', 4, working, { words: 'Working', since: WRITTEN + 5_100 }],
        ['it compacts', 5, working, { words: 'Compacting the conversation', since: WRITTEN + 5_400 }],
        ['it has compacted and says nothing yet', 7, working, { words: 'Working', since: WRITTEN + 5_100 }],
        ['it answers', 8, working, { words: 'Working', since: WRITTEN + 5_100 }],
        ['its turn is over', 8, session({}), null],
    ])('%s', (_when, n, s, want) => {
        expect(thread(rowsUpTo(n), s).activity).toEqual(want);
    });
});

describe('a compaction is one line, there from its beginning', () => {
    it('says that it runs the moment it begins', () => {
        expect(lines(rowsUpTo(5), working).at(-1)).toBe('Compacting the conversation');
    });

    it('the same line says that it is done, with the sizes', () => {
        const began = thread(rowsUpTo(5), working).messages.at(-1)!, done = thread(rowsUpTo(7), working).messages.at(-1)!;
        expect(done).toMatchObject({ id: began.id, text: 'Compacted the context from 366,000 to 18,000 tokens' });
        expect(lines(rowsUpTo(8), working).filter((t) => /ompact/.test(t))).toHaveLength(1);
    });

    it('also when "completed" comes before the notice with the sizes', () => {
        const rows = rowsUpTo(7), swapped = [...rows.slice(0, 5), rows[6]!, rows[5]!];
        expect(lines(swapped, working).filter((t) => /ompact/.test(t))).toEqual(['Compacted the context from 366,000 to 18,000 tokens']);
    });

    it('Codex, which names no sizes: running while it runs, done when it is done', () => {
        const at = (status: string, id: string): Row => ({ id, event: toStreamEvent({ sessionUpdate: 'compaction_update', status })!, at: WRITTEN });
        expect(lines([at('in_progress', 'c1')], working)).toEqual(['Compacting the conversation']);
        expect(lines([at('in_progress', 'c1'), at('completed', 'c2')], working)).toEqual(['Compacted the context']);
    });

    it('one that fails says so, and one whose turn ended or whose agent stopped does not run on', () => {
        const failed: Row = { id: 'f', event: toStreamEvent({ sessionUpdate: 'compaction_update', status: 'failed' })!, at: WRITTEN + 9_000 };
        expect(lines([...rowsUpTo(5), failed], working).at(-1)).toBe('The conversation could not be compacted');
        for (const s of [session({}), session({ running: false, turnState: 'stopped' })]) {
            expect(lines(rowsUpTo(5), s).at(-1)).toBe('Compacting stopped before it was done');
            expect(thread(rowsUpTo(5), s).activity).toBeNull();
        }
    });

    it('CONTROL: a finished one of an earlier Genie reads as before', () => {
        expect(lines([{ id: 'd', event: { kind: 'divider', variant: 'compaction', before: 40_341, after: 3_942 }, at: WRITTEN }], working)).toEqual(['Compacted the context from 40,341 to 3,942 tokens']);
    });
});
