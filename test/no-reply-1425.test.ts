import { describe, expect, it } from 'vitest';
import { arrivingMessageId, chatMessages, chatThreadFrom } from '../src/core/chat-view.js';
import { NO_REPLY } from '../src/core/no-reply.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';

/**
 * "No response requested." (Tynn #1425): what Claude Code answers a turn a helper's report started when there is nothing to
 * say. It answers nobody, so the chat leaves it out. Everything else is shown, and an answer to the person always is.
 */
let n = 0;
const rows = (...events: StreamEvent[]): TimedEvent[] => events.map((event) => ({ id: `r${++n}`, event, at: n }));
const detail = (ledger: TimedEvent[], working = false) => ({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' }, session: { running: true, turnState: working ? 'working' : 'idle' }, rows: ledger }) as never;
const says = (ledger: TimedEvent[], working = false) => chatMessages(detail(ledger, working)).map((m) => m.text);
const turn = (by: string | null): StreamEvent => ({ kind: 'turn', n: 1, by });
const agent = (text: string, more: { continues?: true } = {}): StreamEvent => ({ kind: 'message', speaker: 'agent', peerName: null, text, ...more });
const you: StreamEvent = { kind: 'message', speaker: 'you', peerName: null, text: 'Hello' };
const finished: StreamEvent = { kind: 'finished', n: 1 };

describe('a turn nobody asked for whose whole answer is these words', () => {
    it('adds no message, live and read back after a restart', () => {
        const ledger = rows(turn('you'), you, agent('Hi.'), finished, turn(null), agent(NO_REPLY), finished);
        expect(says(ledger)).toEqual(['Hello', 'Hi.']);
        expect(says([...ledger, ...rows({ kind: 'run', resumed: true })])).toEqual(['Hello', 'Hi.']);
    });

    it('its beginning is not shown while it arrives, and nothing is said to be arriving', () => {
        const ledger = rows(turn(null), agent('No resp'));
        expect(says(ledger, true)).toEqual([]);
        expect(arrivingMessageId(detail(ledger, true), [])).toBeNull();
        expect(says(rows(turn(null), agent('No resp')))).toEqual(['No resp']);
        expect(says(rows(turn(null), agent('No response from the server')), true)).toEqual(['No response from the server']);
    });

    it('also when a line of Genie’s arrived in the middle of it', () => {
        expect(says(rows(turn(null), agent('No resp'), { kind: 'notice', level: 'info', message: 'x' }, agent(NO_REPLY, { continues: true }), finished))).toEqual([]);
    });

    it('also when the chat reads only the end of the ledger', () => {
        const ledger = rows(turn('you'), you, ...Array.from({ length: 60 }, () => agent('Line.')), finished, turn(null), agent(NO_REPLY), finished);
        expect(chatThreadFrom(detail(ledger), 'a1', [], () => 0, 5).messages.map((m) => m.text)).not.toContain(NO_REPLY);
    });
});

describe('CONTROL: shown', () => {
    it('to the person, to a peer, and when the person wrote during the turn', () => {
        expect(says(rows(turn('you'), you, agent(NO_REPLY), finished))).toContain(NO_REPLY);
        expect(says(rows(turn(null), you, agent(NO_REPLY), finished))).toContain(NO_REPLY);
        expect(says(rows(turn('wren'), agent(NO_REPLY), finished))).toContain(NO_REPLY);
        expect(says(rows(turn(null), { kind: 'prompt_delivery', id: 'p', status: 'sent' }, agent(NO_REPLY), finished))).toContain(NO_REPLY);
    });

    it('when nothing says whose turn it was', () => {
        expect(says(rows(agent(NO_REPLY)))).toEqual([NO_REPLY]);
    });

    it('with other words, or beside another reply of the same turn', () => {
        const more = `${NO_REPLY} But the tests are red.`;
        expect(says(rows(turn(null), agent(more), finished))).toEqual([more]);
        expect(says(rows(turn(null), agent(NO_REPLY), agent('One more thing.'), finished))).toEqual([NO_REPLY, 'One more thing.']);
    });
});
