import { describe, expect, it } from 'vitest';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { statePill } from '../src/core/agent-view.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { statusOf } from '../src/core/dashboard-view.js';
import { agentRowFor } from '../src/core/roster.js';
import { ledgerRow } from '../src/core/stream-view.js';
import { prepareStream, StreamPrep } from '../src/core/stream-prep.js';
import { toStreamEvent, type StreamEvent } from '../src/core/stream-event.js';

/**
 * AFTER A MESSAGE THE CHAT ALWAYS SAYS WHAT THE AGENT IS DOING, UNTIL IT ANSWERS (Tynn #1549). A message to an idle agent moved it to another
 * account; its provider then compacted a long conversation for 69 s, and the whole time the chat ended with "Running on … now.".
 * The rows here are that agent's, in their order and at their distances (ms).
 */
type Session = NonNullable<AgentDetail['session']>;
type Row = AgentDetail['rows'][number];
const WRITTEN = 1_700_000_000_000;
/** As prism-acp sends it for Claude and Codex: the same id from the start to the end. */
const update = (status: string, compactionId = 'c-1'): StreamEvent => toStreamEvent({ sessionUpdate: 'compaction_update', compactionId, status })!;
/** A failure with the short code of its reason, as Genie's own event: where prism-acp puts the code is read in one place (core/stream-event.ts). */
const failedFor = (reason: string, id = 'c-1'): StreamEvent => ({ kind: 'divider', variant: 'compaction', before: null, after: null, id, phase: 'failed', reason } as StreamEvent);
const session = (over: Partial<Session>): Session => ({
    running: true, turnState: 'idle', startedAt: WRITTEN - 60_000, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null, ...over,
} as Session);
const rowsUpTo = (n: number): Row[] => {
    const say = (message: string): StreamEvent => ({ kind: 'notice', level: 'info', message, headroom: null, model: null, estimate: null, chat: true } as unknown as StreamEvent);
    const all: [number, StreamEvent | null][] = [
        [0, { kind: 'message', speaker: 'you', peerName: null, text: 'Is it done?' }],
        [200, say('Restarting on Work.')],
        [5_000, say('Running on Work now.')],
        [5_100, { kind: 'turn', n: 9, by: 'you' }],
        [5_400, update('in_progress')],
        [74_000, toStreamEvent({ sessionUpdate: 'notice', notice: { level: 'info', message: 'Compacted' }, _meta: { 'particle.academy/compaction': { trigger: 'auto', preTokens: 366_000, postTokens: 18_000 } } })],
        [74_010, update('completed')],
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
        ['its restart on the other account', 2, session({ running: false, starting: true, account: moving }), { words: 'Switching to Work', since: WRITTEN }],
        ['it is up and has not begun', 3, session({ starting: true }), { words: 'Starting', since: WRITTEN + 5_000 }],
        ['its turn has begun and says nothing yet', 4, working, { words: 'Working', since: WRITTEN + 5_100 }],
        // Its own line says it, with the movement and the time: the same words never stand twice.
        ['it compacts', 5, working, null],
        ['it has compacted and says nothing yet', 7, working, { words: 'Working', since: WRITTEN + 5_100 }],
        ['it answers', 8, working, { words: 'Working', since: WRITTEN + 5_100 }],
        ['its turn is over', 8, session({}), null],
    ])('%s', (_when, n, s, want) => {
        expect(thread(rowsUpTo(n), s).activity).toEqual(want);
    });
});

// A message sent while its helpers hold the move goes to the process it is in (Tynn #1542): that is no switch, however long they work.
it('a message to an agent whose helpers hold its move is being sent, not waiting for the switch', () => {
    const held = { label: 'Home', movesTo: { label: 'Work', holds: { helpers: 2, commands: 0, until: null } } } as unknown as Session['account'];
    expect(thread(rowsUpTo(1), session({ account: held })).activity).toEqual({ words: 'Sending', since: WRITTEN });
    expect(thread(rowsUpTo(1), session({ account: { ...held!, restarting: true } as unknown as Session['account'] })).activity?.words).toBe('Switching to Work');
});

// In an update nothing is sent and nothing moves (Tynn #1535): the message waits for Genie, not for the switch.
it('a message while Genie waits to update says that, also where the agent is to move to another account', () => {
    const moves = { label: 'Home', movesTo: { label: 'Work', withWork: true } } as unknown as Session['account'];
    expect(thread(rowsUpTo(1), session({ account: moves, waitsForUpdate: true })).activity?.words).toBe('Waiting until Genie is back');
    expect(thread(rowsUpTo(1), session({ account: moves })).activity?.words).toBe('Switching to Work');
});

/** What the chat's end or the line above it says for a message with no answer; `null` = nothing: the person sees an agent that does nothing. */
const says = (rows: Row[], s: Session | null): string | null => {
    const t = thread(rows, s as Session);
    return t.activity?.words ?? t.messages.find((m) => m.runsSince !== undefined)?.text ?? (t.context && ['warn', 'bad'].includes(t.context.tone) ? t.context.text : null);
};
const asked: StreamEvent = { kind: 'message', speaker: 'you', peerName: null, text: 'Is it done?' };
const waits = { ...asked, pending: { id: 'p1' } } as unknown as StreamEvent;
const delivery = (status: string): StreamEvent => ({ kind: 'prompt_delivery', id: 'p1', status } as unknown as StreamEvent);
const at = (...events: StreamEvent[]): Row[] => events.map((event, i) => ({ id: `m${i}`, event, at: WRITTEN + i * 100 }));
const before: StreamEvent[] = [{ kind: 'turn', n: 1, by: 'you' }, { kind: 'message', speaker: 'agent', peerName: null, text: 'An earlier answer.' }, { kind: 'finished', n: 1 }];
const OPEN: Record<string, Row[]> = {
    'handed over': at(...before, asked),
    'waiting its turn': at(...before, waits),
    'kept for the next run': at(...before, waits, delivery('carried')),
    'waited, then handed over': at(...before, waits, delivery('sent')),
    'its turn begun': at(...before, asked, { kind: 'turn', n: 2, by: 'you' }),
    'its turn begun, then moved to another run': at(...before, asked, { kind: 'turn', n: 2, by: 'you' }, { kind: 'run', resumed: true, quiet: true }),
};

describe('from a message until its answer no state of an agent is without words', () => {
    const flags = <K extends string>(...keys: K[]): Partial<Record<K, true>>[] => Array.from({ length: 2 ** keys.length }, (_, n) => Object.fromEntries(keys.flatMap((k, i) => ((n >> i) & 1 ? [[k, true]] : []))) as Partial<Record<K, true>>);
    const accounts = [
        undefined, { label: 'Home' }, { label: 'Home', movesTo: { label: 'Work' } }, { label: 'Home', movesTo: { label: 'Work', withWork: true } }, { label: 'Home', movesTo: { label: 'Work', whenQuiet: true } },
        ...['answer', 'message', 'account'].map((after) => ({ label: 'Home', movesTo: { label: 'Work', after } })), { label: 'Home', stays: { id: 'w', label: 'Work', why: 'It cannot.' } }, { label: 'Work', restarting: true },
    ];
    const held: Partial<Session>[] = [
        {}, { failure: { reason: 'It broke.', fixes: [] } }, { signedOut: true }, { limit: { state: 'needs-person', message: null } as unknown as Session['limit'] }, { keyRefused: { id: 'a', label: 'Home' } },
        { overloadRetry: { at: WRITTEN, attempt: 1, of: 3, reason: 'overloaded' } as unknown as Session['overloadRetry'] }, { pendingApproval: { question: 'May I?', options: [] } as unknown as Session['pendingApproval'] },
        { accountPaused: { words: 'Paused' } as unknown as Session['accountPaused'] },
    ];
    const states: Session[] = held.flatMap((h) => accounts.flatMap((account) => (['idle', 'working', 'failed', 'stopped', 'unknown'] as const).flatMap((turnState) =>
        flags('running', 'starting', 'inTurn', 'cooling', 'waitsForReading', 'bringsBack', 'stoppedByYou').map((f) => session({ running: false, turnState, ...(account ? { account: account as unknown as Session['account'] } : {}), ...f, ...h })))));

    /** Between turns: the turn that its message began is over, whatever became of it. */
    const between = (s: Session): boolean => s.running && s.turnState !== 'working' && s.inTurn !== true && s.starting !== true && s.account?.restarting !== true;

    it.each(Object.entries(OPEN))('a message %s: every state says something', (how, rows) => {
        const wordless = states.filter((s) => how !== 'its turn begun' || !between(s)).filter((s) => says(rows, s) === null);
        expect(wordless.slice(0, 5)).toEqual([]);
        expect(says(rows, null)).not.toBeNull();
    });

    it('an agent that does not run says whether the message is kept for it or was cut off', () => {
        const off = session({ running: false, turnState: 'stopped' });
        expect(thread(OPEN['kept for the next run']!, off).activity).toEqual({ words: 'Waiting until it runs again', since: null, still: true });
        expect(thread(OPEN['its turn begun']!, off).activity).toEqual({ words: 'Stopped before it answered', since: null, still: true });
    });

    it('while Genie waits to update: the message is kept until Genie is back; an agent that still works says that it works (Tynn #1535)', () => {
        const wait = (over: Partial<Session>): Session => session({ waitsForUpdate: true, ...over });
        for (const over of [{ running: false, turnState: 'stopped' }, { running: true, turnState: 'idle' }] as const) {
            expect(thread(OPEN['kept for the next run']!, wait(over)).activity).toEqual({ words: 'Waiting until Genie is back', since: null, still: true });
        }
        expect(thread(OPEN['waiting its turn']!, wait({ turnState: 'working' })).activity?.words).toBe('Working');
        // CONTROL: no message waits, so nothing does.
        expect(thread(at(...before), wait({ running: false, turnState: 'stopped' })).activity).toBeNull();
    });

    it('CONTROL: with the answer there and nothing going on, nothing is said', () => {
        expect(says(at(...before), session({}))).toBeNull();
        expect(says(at(...before, asked, { kind: 'turn', n: 2, by: 'you' }, ...before.slice(1)), session({}))).toBeNull();
        expect(says(at(...before, asked, { kind: 'turn', n: 2, by: 'you' }, { kind: 'stopped', n: 2, by: 'you' }), session({}))).toBeNull();
    });

    it('a message sent in the seconds after an answer waits for the switch, and the chat says so (the 11 seconds without words)', () => {
        const s = session({ cooling: true, account: { label: 'Home', movesTo: { label: 'Work' } } as unknown as Session['account'] });
        expect(thread(OPEN['waiting its turn']!, s).activity).toEqual({ words: 'Switching to Work', since: WRITTEN + 300 });
        expect(thread(at(...before), s).activity).toBeNull();
    });
});

describe('a switch is one line while it goes on', () => {
    const between = session({ running: false, starting: true, account: { label: 'Work', restarting: true } as unknown as Session['account'] });
    it('"Restarting on …" is not drawn above "Switching to …", and is the record once that is gone', () => {
        expect(thread(rowsUpTo(2), between).activity?.words).toBe('Switching to Work');
        expect(lines(rowsUpTo(2), between)).toEqual(['Is it done?']);
        expect(lines(rowsUpTo(3), session({}))).toEqual(['Is it done?', 'Restarting on Work.', 'Running on Work now.']);
    });

    it('a restart from an earlier switch stays where it is', () => {
        const earlier = [...rowsUpTo(8), { id: 'n1', event: asked, at: WRITTEN + 200_000 }];
        expect(lines(earlier, between)).toContain('Restarting on Work.');
    });
});

describe('a compaction is one line, there from its beginning', () => {
    it('says that it runs the moment it begins, and since when', () => {
        expect(thread(rowsUpTo(5), working).messages.at(-1)).toMatchObject({ who: 'system', text: 'Compacting the conversation', runsSince: WRITTEN + 5_400 });
        expect(thread(rowsUpTo(7), working).messages.at(-1)).not.toHaveProperty('runsSince');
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
        const at = (status: string, id: string): Row => ({ id, event: update(status), at: WRITTEN });
        expect(lines([at('in_progress', 'c1')], working)).toEqual(['Compacting the conversation']);
        expect(lines([at('in_progress', 'c1'), at('completed', 'c2')], working)).toEqual(['Compacted the context']);
    });

    it.each([
        ['failed', 'The conversation could not be compacted'],
        ['cancelled', 'Compacting was stopped'],
        ['a word of a later version', 'Compacting ended'],
    ])('%s: the same line says so, and does not run on', (status, words) => {
        const ended = thread([...rowsUpTo(5), { id: 'f', event: update(status), at: WRITTEN + 9_000 }], working);
        expect(ended.messages.at(-1)).toMatchObject({ id: 'r4', text: words });
        expect(ended.messages.at(-1)).not.toHaveProperty('runsSince');
        expect(ended.activity).toEqual({ words: 'Working', since: WRITTEN + 5_100 });
    });

    // Measured on Claude Code 2.1.358: in the middle of a turn it tried, gave up after 4 ms for want of anything to leave out, and did it at the next step.
    it('there was nothing to compact yet: the line goes without a trace, and Working is there again', () => {
        const tried = [...rowsUpTo(5), { id: 'f', event: failedFor('too_few_groups'), at: WRITTEN + 5_404 }];
        const after = thread(tried, working);
        expect(after.messages.map((m) => m.text)).toEqual(lines(rowsUpTo(4), working));
        expect(after.activity).toEqual({ words: 'Working', since: WRITTEN + 5_100 });
        const next = [...tried, { id: 'g', event: update('in_progress', 'c-2'), at: WRITTEN + 6_000 }];
        expect(thread(next, working).messages.at(-1)).toMatchObject({ id: 'g', text: 'Compacting the conversation', runsSince: WRITTEN + 6_000 });
    });

    it('any other code, or none, is a failure', () => {
        for (const event of [failedFor('a_code_of_a_later_version'), update('failed')]) {
            expect(lines([...rowsUpTo(5), { id: 'f', event, at: WRITTEN + 9_000 }], working).at(-1)).toBe('The conversation could not be compacted');
        }
    });

    it('a /compact that failed is said once: by the answer of the provider, or by the line when there is none', () => {
        const asked: Row[] = [{ id: 'q', event: { kind: 'message', speaker: 'you', peerName: null, text: '/compact' }, at: WRITTEN }, { id: 'c', event: update('in_progress'), at: WRITTEN + 10 }, { id: 'f', event: update('failed'), at: WRITTEN + 6_000 }];
        const answer: Row = { id: 'm', event: { kind: 'message', speaker: 'agent', peerName: null, text: 'Error during compaction' }, at: WRITTEN + 6_005 };
        expect(lines(asked, session({}))).toEqual(['/compact', 'The conversation could not be compacted']);
        expect(lines([...asked, answer], session({}))).toEqual(['/compact', 'Error during compaction']);
        // CONTROL: one that began by itself is not explained by the answer that follows it.
        expect(lines([...rowsUpTo(5), { id: 'f', event: update('failed'), at: WRITTEN + 9_000 }, answer], working)).toContain('The conversation could not be compacted');
    });

    describe('a /compact the person stopped', () => {
        const row = (id: string, event: StreamEvent, after: number): Row => ({ id, event, at: WRITTEN + after });
        const says = (id: string, text: string, after: number): Row => row(id, { kind: 'message', speaker: 'agent', peerName: null, text }, after);
        const you = (id: string, text: string, after: number): Row => row(id, { kind: 'message', speaker: 'you', peerName: null, text }, after);
        const turn = (id: string, n: number, after: number): Row => row(id, { kind: 'turn', n, by: 'you' }, after);
        const stopped = [you('q', '/compact', 0), turn('t', 3, 5), row('c', update('in_progress'), 10), row('x', update('cancelled'), 4_000)];

        it('is said once, by the line: what the provider answers in that same turn is left out, whatever its words are', () => {
            for (const words of ['API Error: Request was aborted.', 'Anything else']) expect(lines([...stopped, says('m', words, 4_005)], session({}))).toEqual(['/compact', 'Compacting was stopped']);
        });

        it('an answer in the next turn is shown, the same words included', () => {
            const next = [...stopped, says('m', 'API Error: Request was aborted.', 4_005), you('q2', 'And now?', 9_000), turn('t2', 4, 9_005), says('m2', 'API Error: Request was aborted.', 9_500)];
            expect(lines(next, working)).toEqual(['/compact', 'Compacting was stopped', 'And now?', 'API Error: Request was aborted.']);
        });

        it('stopped while it compacted by itself: nothing is left out', () => {
            const auto = [...rowsUpTo(5), row('x', update('cancelled'), 9_000), says('m', 'I stopped.', 9_005)];
            expect(lines(auto, session({})).slice(-2)).toEqual(['Compacting was stopped', 'I stopped.']);
        });

        // As Genie records one it hands to Claude or Codex: no message of the person, a row that says it was run, after its turn.
        const ran = [turn('t', 3, 0), row('q', { kind: 'notice', level: 'info', message: 'Ran /compact', ran: 'compact' }, 5), row('c', update('in_progress'), 10), row('x', update('cancelled'), 4_000)];
        it('the same for one Genie handed over as the provider’s own command', () => {
            expect(lines([...ran, says('m', 'API Error: Request was aborted.', 4_005)], session({}))).toEqual(['Compacting was stopped']);
            const next = [...ran, says('m', 'Aborted.', 4_005), turn('t2', 4, 9_005), row('c2', update('in_progress', 'c-2'), 9_100), row('x2', update('cancelled', 'c-2'), 9_200), says('m2', 'Aborted.', 9_500)];
            expect(lines(next, working)).toEqual(['Compacting was stopped', 'Compacting was stopped', 'Aborted.']);
        });

        it('one that did nothing asks nothing of the turn after it', () => {
            const rows = [...ran.slice(0, 2), turn('t2', 4, 9_005), row('c2', update('in_progress', 'c-2'), 9_100), row('x2', update('cancelled', 'c-2'), 9_200), says('m2', 'I stopped.', 9_500)];
            expect(lines(rows, working)).toEqual(['Compacting was stopped', 'I stopped.']);
            // The person's own message, and a turn that ended with nothing in it.
            const empty = [you('q', '/compact', 0), turn('t', 3, 5), row('f', { kind: 'finished', n: 3 }, 20), ...rows.slice(2)];
            expect(lines(empty, working)).toEqual(['/compact', 'Compacting was stopped', 'I stopped.']);
        });

        it('one that waited behind a turn is asked when it is handed over: a compaction of the turn before is not it', () => {
            const queued = row('q', { kind: 'message', speaker: 'you', peerName: null, text: '/compact', pending: { id: 'p1', content: null } } as StreamEvent, 5);
            const before = [turn('t', 3, 0), queued, row('c', update('in_progress'), 10), row('x', update('cancelled'), 20), says('m', 'I stopped.', 30)];
            expect(lines(before, working)).toContain('I stopped.');
            const sent = [...before, row('d', { kind: 'prompt_delivery', id: 'p1', status: 'sent' }, 40), turn('t2', 4, 41), row('c2', update('in_progress', 'c-2'), 50), row('x2', update('cancelled', 'c-2'), 60), says('m2', 'Aborted.', 61)];
            expect(lines(sent, session({}))).not.toContain('Aborted.');
        });

        it('one that was finished keeps the answer', () => {
            const done = [...stopped.slice(0, 3), row('x', update('completed'), 4_000), says('m', 'Compacted', 4_005)];
            expect(lines(done, session({}))).toEqual(['/compact', 'Compacted the context', 'Compacted']);
        });
    });

    it('said again while it runs, it is one line with its first time', () => {
        const again = (id: string, after: number): Row => ({ id, event: update('in_progress'), at: WRITTEN + after });
        const rows = [...rowsUpTo(5), again('a1', 35_400), again('a2', 65_400)];
        expect(thread(rows, working).messages.filter((m) => /ompact/.test(m.text))).toMatchObject([{ id: 'r4', runsSince: WRITTEN + 5_400 }]);
        expect(lines([...rows, ...rowsUpTo(7).slice(5)], working).filter((t) => /ompact/.test(t))).toEqual(['Compacted the context from 366,000 to 18,000 tokens']);
    });

    it('two compactions in one turn are two lines, each with its own end', () => {
        const at = (id: string, event: StreamEvent): Row => ({ id, event, at: WRITTEN });
        const rows = [at('a', update('in_progress', 'c-1')), at('b', update('cancelled', 'c-1')), at('c', update('in_progress', 'c-2')), at('d', update('completed', 'c-2'))];
        expect(lines(rows, working)).toEqual(['Compacting was stopped', 'Compacted the context']);
    });

    it('one whose turn ended or whose agent stopped without a word of it does not run on', () => {
        const over = session({}), off = session({ running: false, turnState: 'stopped' });
        for (const s of [over, off]) expect(lines(rowsUpTo(5), s).at(-1)).toBe('Compacting stopped before it was done');
        expect(thread(rowsUpTo(5), over).activity).toBeNull();
        expect(thread(rowsUpTo(5), off).activity).toEqual({ words: 'Stopped before it answered', since: null, still: true });
    });

    it('CONTROL: a finished one of an earlier Genie reads as before', () => {
        expect(lines([{ id: 'd', event: { kind: 'divider', variant: 'compaction', before: 40_341, after: 3_942 }, at: WRITTEN }], working)).toEqual(['Compacted the context from 40,341 to 3,942 tokens']);
    });
});

describe('while it compacts, the other places say so too', () => {
    const now = WRITTEN + 5_400 + 69_000;
    const compacting = session({ turnState: 'working', startedAt: WRITTEN + 5_100, compactingSince: WRITTEN + 5_400 } as Partial<Session>);
    const record = { id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'tynn' } as unknown as Parameters<typeof agentRowFor>[0];
    const row = (s: Session) => statusOf(agentRowFor(record, s, () => now));

    it('the Dashboard and the agent’s row: the words, and how long the compaction has taken', () => {
        expect(row(compacting)).toEqual({ word: 'Compacting', detail: '1m', tone: 'ok', title: 'Compacting the conversation' });
        expect(row(session({ turnState: 'working', startedAt: WRITTEN })).word).toBe('Working');
    });

    it('it stays among the working ones, and a question to the person comes first', () => {
        expect(agentRowFor(record, compacting, () => now).state).toBe('working');
        expect(row({ ...compacting, pendingApproval: { id: 'p', question: 'May I?', options: [] } as never }).word).toBe('Waiting on you');
    });

    it('the agent’s page says it; the line above its chat keeps Working, for the chat’s own line says it', () => {
        expect(statePill(compacting, () => now, { turns: 9 })).toEqual({ word: 'Turn 9 · compacting the conversation', elapsed: '1:09', tone: 'ok' });
        expect(thread(rowsUpTo(5), compacting).context).toMatchObject({ text: 'Working', tone: 'ok' });
        expect(statePill(working, () => now, { turns: 9 }).word).toBe('Turn 9 · running');
    });
});

describe('the Stream', () => {
    const drawn = (rows: Row[]) => prepareStream(rows).rows.map((r) => ledgerRow(r)).filter((r) => r.kind === 'compacted').map((r) => [r.id, r.main]);
    it('has it from its beginning, and the same row says that it is done', () => {
        expect(drawn(rowsUpTo(5))).toEqual([['r4', 'compacting the context']]);
        expect(drawn(rowsUpTo(7))).toEqual([['r4', 'context compacted · 366k → 18k']]);
    });

    it.each([['failed', 'the context could not be compacted'], ['cancelled', 'compacting was stopped']])('%s: the same row says so', (status, words) => {
        expect(drawn([...rowsUpTo(5), { id: 'f', event: update(status), at: WRITTEN + 9_000 }])).toEqual([['r4', words]]);
    });

    it('nothing to compact yet leaves no row', () => {
        expect(drawn([...rowsUpTo(5), { id: 'f', event: failedFor('too_few_groups'), at: WRITTEN + 5_404 }])).toEqual([]);
    });

    it('row by row as they come, it reads the same as all at once', () => {
        const prep = new StreamPrep(); let last = prep.update(rowsUpTo(1));
        for (let n = 2; n <= 8; n += 1) { last = prep.update(rowsUpTo(8).slice(0, n)); expect(last.rows).toEqual(prepareStream(rowsUpTo(8).slice(0, n)).rows); }
        expect(last.rows.filter((r) => r.event.kind === 'divider')).toHaveLength(1);
    });
});
