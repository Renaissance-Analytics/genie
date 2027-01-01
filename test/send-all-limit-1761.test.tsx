import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { chatContext, type ChatDetail } from '../src/core/chat-view.js';
import { limitWords } from '../src/core/limit-words.js';
import type { GateView } from '../src/core/rate-limit-gate.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';
import { markupText } from './helpers/markup-text.js';

/**
 * SEND ALL SAYS WHAT THE MESSAGES WAIT FOR (Tynn #1761): of an agent held by its provider's limit it said "waiting behind the
 * current turn", and no turn runs. It says the limit, and until when, in the words the agent's page has. With a turn that runs
 * it says what it said; when the hold ends, the messages are given and nothing is said to wait.
 */

const REPORT = { done: 2, of: 2, running: false, results: [{ id: 'm1', text: 'first kept', outcome: 'waiting' as const }, { id: 'm2', text: 'second kept', outcome: 'waiting' as const }] };
const hold = (state: GateView): ChatDetail => ({
    agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' }, rows: [],
    session: { running: true, turnState: 'idle', signedOut: false, pendingApproval: null, failure: null, limit: state },
} as unknown as ChatDetail);
/** The chat of the agent as it is now, with what Send all reported. */
const shown = (detail: ChatDetail, messages: { delivered: boolean; queued?: true }[]) => {
    const html = renderToStaticMarkup(<ChatFlyout onSend={() => {}} onClose={() => {}} sending={REPORT} thread={{
        agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: chatContext(detail),
        messages: messages.map((m, i) => ({ id: `m${i + 1}`, who: 'you' as const, from: 'you', text: i === 0 ? 'first kept' : 'second kept', promptId: `p${i + 1}`, at: i + 1, ...m })),
    }} />);
    const bar = html.slice(html.indexOf('data-send-all-progress'));
    return { page: html, bar: markupText(`<div ${bar.slice(0, bar.indexOf('</div>'))}</div>`, ' ').replace(/ +/g, ' ') };
};
const until = Date.now() + 3 * 3_600_000, WAIT = [{ delivered: false, queued: true as const }, { delivered: false, queued: true as const }];

describe('Send all, with an agent held by its limit', () => {
    it.each([
        ['until a known time', { state: 'paused', resumeAtMs: until }],
        ['until the next try', { state: 'retrying', nextTryAtMs: until }],
        ['until the person does something', { state: 'needs-person', message: 'Your plan has ended' }],
    ])('says that the messages wait for the limit, %s, in the words of the agent\'s page', (_, state) => {
        const limit = state as GateView, words = limitWords(limit)!, now = shown(hold(limit), WAIT);
        expect(words).toMatch(/^rate limit · /);
        expect(now.page).toContain(`Paused · ${words}`);
        expect(now.bar).toContain(`Sent 0 of 2 · 2 waiting (${words}).`);
        expect(now.bar.split(`Waiting: ${words}`)).toHaveLength(3);
        expect(now.bar).not.toContain('current turn');
    });

    it('CONTROL: with a turn that runs it says what it said', () => {
        const working = { ...hold({ state: 'open' } as unknown as GateView) };
        const now = shown({ ...working, session: { ...working.session!, turnState: 'working' } } as ChatDetail, WAIT);
        expect(now.bar).toContain('Sent 0 of 2 · 2 waiting behind the current turn.');
        expect(now.bar.split('Waiting behind the current turn')).toHaveLength(3);
        expect(now.bar).not.toContain('rate limit');
    });

    it('one given and one still waiting: only that one waits for the limit', () => {
        const limit: GateView = { state: 'paused', resumeAtMs: until } as GateView, now = shown(hold(limit), [{ delivered: true }, WAIT[1]!]);
        expect(now.bar).toContain(`Sent 1 of 2 · 1 waiting (${limitWords(limit)}).`);
        expect(now.bar.split('Waiting: ')).toHaveLength(2);
    });

    it('when the hold has ended the messages are given, and nothing is said to wait', () => {
        const now = shown(hold({ state: 'open' } as unknown as GateView), [{ delivered: true }, { delivered: true }]);
        expect(now.bar).toContain('Sent 2 of 2.');
        expect(now.bar).not.toMatch(/waiting|rate limit/i);
    });
});
