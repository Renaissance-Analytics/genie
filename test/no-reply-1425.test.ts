import { describe, expect, it } from 'vitest';
import { activityFeed } from '../src/core/activity-feed.js';
import { DeliveryTracker, deliveryFrom } from '../src/core/delivery.js';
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
const think = (text: string): StreamEvent => ({ kind: 'think', text, tokens: null });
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

describe('its thoughts', () => {
    it('go with the answer, and only those of that turn', () => {
        expect(says(rows(turn('you'), you, think('About you.'), agent('Hi.'), finished, turn(null), think('Nothing to add.'), agent(NO_REPLY), think('Done.'), finished))).toEqual(['Hello', 'About you.', 'Hi.']);
    });

    it('CONTROL: stay with an answer that is shown, and in a turn with no answer', () => {
        expect(says(rows(turn(null), think('Red.'), agent('The tests are red.'), finished))).toEqual(['Red.', 'The tests are red.']);
        expect(says(rows(turn('you'), you, think('Hm.'), agent(NO_REPLY), finished))).toEqual(['Hello', 'Hm.', NO_REPLY]);
        expect(says(rows(turn(null), think('Red.'), finished))).toEqual(['Red.']);
    });
});

describe('the Dashboard', () => {
    const feed = (ledger: TimedEvent[], working = false) => activityFeed({ agentId: 'a1', rows: ledger, session: { running: true, turnState: working ? 'working' : 'idle', startedAt: 0, pendingApproval: null, failure: null } as never, now: 1000 }).items.filter((i) => i.kind === 'reply').map((i) => i.text);
    const tool = (toolCallId: string, more: object = {}): StreamEvent => ({ kind: 'tool', toolCallId, name: 'Read', title: null, status: 'completed', toolKind: 'read', rawInput: { file_path: 'a' }, ...more });
    const asked = [turn('you'), you, agent('It is done.'), finished];
    const nobody = [turn(null), agent(NO_REPLY), finished];
    /** The kept reading after every row, against the one read from all of them. */
    const kept = (ledger: TimedEvent[]): (string | null)[] => {
        const tracker = new DeliveryTracker();
        const seen: TimedEvent[] = [];
        return ledger.map((r) => {
            seen.push(r);
            tracker.add(seen, seen.length - 1);
            const now = tracker.current(seen, 1000);
            expect(now, r.id).toEqual(deliveryFrom(seen, 1000));
            return now?.main ?? null;
        });
    };

    it('the activity feed leaves it out, and keeps an answer to the person', () => {
        expect(feed(rows(...asked, ...nobody))).toEqual(['It is done.']);
        expect(feed(rows(turn('you'), you, agent(NO_REPLY), finished))).toEqual([NO_REPLY]);
        expect(feed(rows(turn(null), agent('No resp')), true)).toEqual([]);
    });

    it('also when the turn began before the rows the feed reads, and however many there are', () => {
        const long = rows(...asked, turn(null), ...Array.from({ length: 80 }, (_, i) => tool('t' + String(i))), agent(NO_REPLY), finished);
        expect(feed(long)).toEqual([]);
        const many = rows(...asked, ...Array.from({ length: 60 }, () => [turn(null), agent(NO_REPLY)]).flat());
        expect(feed(many)).toEqual(['It is done.']);
    });

    it('the latest delivery is the one before it', () => {
        expect(kept(rows(...asked, ...nobody, ...nobody)).at(-1)).toBe('It is done.');
        expect(kept(rows(...nobody))).toEqual([null, null, null]);
        const mail = tool('m1', { name: 'mcp__genie__agentinbox', toolKind: null, rawInput: { action: 'send', to: 'wren', text: 'x' } });
        expect(kept(rows(...asked, turn(null), mail, agent(NO_REPLY), finished)).at(-1)).toBe('→ wren');
    });

    it('it stands once the turn says more, or the person writes in it', () => {
        expect(kept(rows(...asked, turn(null), agent(NO_REPLY), agent('One more thing.'), finished)).at(-1)).toBe('One more thing.');
        expect(kept(rows(...asked, turn(null), agent(NO_REPLY), you, finished)).at(-1)).toBe(NO_REPLY);
    });

    it('while it grows it is not shown and taken away again', () => {
        const ledger = rows(...asked, turn(null), agent('No'));
        const tracker = new DeliveryTracker();
        ledger.forEach((_, i) => { tracker.add(ledger, i); });
        const said = ['No resp', NO_REPLY, NO_REPLY + ' But look at this.'].map((text) => {
            ledger[ledger.length - 1] = { ...ledger.at(-1)!, event: agent(text) };
            tracker.grew(ledger, ledger.length - 1);
            expect(tracker.current(ledger, 1000)).toEqual(deliveryFrom(ledger, 1000));
            return tracker.current(ledger, 1000)!.main;
        });
        expect(said).toEqual(['It is done.', 'It is done.', NO_REPLY + ' But look at this.']);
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
