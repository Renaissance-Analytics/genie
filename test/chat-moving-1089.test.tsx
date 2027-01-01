import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';

/**
 * WAITING, AND WHY (Tynn #1089). A message sent to an agent held on a spent account that is about to move (or already moving)
 * waits, and the chat says so — its last line "Switching to <account>", and "Waiting" under the message (Tynn #1549) — never "Not delivered. Kept for
 * you to send again.". Without that line the message says it all: "Waiting · moving to <account>".
 */

const T0 = 1_795_800_000_000;
const detail = (session: Record<string, unknown>, delivery?: string): AgentDetail => ({
    agent: { id: 'a1', name: 'tynn', provider: 'claude', fidelity: 'declared', cwd: '/w' },
    session: { running: true, turnState: 'idle', inTurn: false, cancelTurn: true, pendingApproval: null, failure: null, ...session } as never,
    turns: 1, cost: null, refusal: null,
    rows: [
        { id: 'r1', event: { kind: 'message', speaker: 'agent', peerName: null, text: "You've hit your weekly limit" }, at: T0 },
        { id: 'r2', event: { kind: 'message', speaker: 'you', peerName: null, text: 'why do I keep getting this?', pending: { id: 'p1', content: null } }, at: T0 + 1 },
        ...(delivery ? [{ id: 'r3', event: { kind: 'prompt_delivery', id: 'p1', status: delivery }, at: T0 + 2 }] : []),
    ],
} as unknown as AgentDetail);
const held = { limit: { state: 'paused', window: '7d', resetsAtMs: T0 + 6 * 86_400_000, resumeAtMs: T0 + 6 * 86_400_000, message: null } };
const moving = { account: { id: 'acct_a', label: 'Account 1', movesTo: { id: 'acct_b', label: 'Account 2' } } };

describe('a message held for a move', () => {
    it('queued on the held run about to move: the last line names the switch, and the message says "Waiting"', () => {
        const thread = chatThreadFrom(detail({ ...held, ...moving }), 'a1', [], () => T0);
        const m = thread.messages.find((x) => x.promptId === 'p1');
        expect(m).toMatchObject({ queued: true, movingTo: 'Account 2' });
        const html = renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} onRestartAndSend={() => {}} />);
        expect(html).toContain('data-chat-activity="Switching to Account 2"');
        expect(html).toMatch(/data-chat-queued="r2"[^>]*><span>Waiting<[/]span>/);
        // Named once: by the last line. The bar above the chat keeps its own words of the agent's account.
        const bar = /<span data-chat-account=""[^>]*>[^<]*<[/]span>/;
        expect(html).toMatch(bar);
        const chat = html.replace(bar, '');
        expect(chat.split('Account 2')).toHaveLength(chat.split('Switching to Account 2').length);
        expect(html).not.toContain('Not delivered');
    });

    it('between the two runs too, and Withdraw and Edit stay', () => {
        const thread = chatThreadFrom(detail({ ...held, running: false, starting: true, account: { id: 'acct_b', label: 'Account 2', restarting: true } }, 'carried'), 'a1', [], () => T0);
        const html = renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} onRestartAndSend={() => {}} onResolveQueued={() => Promise.resolve({ ok: true })} />);
        expect(html).toContain('data-chat-activity="Switching to Account 2"');
        expect(html).toMatch(/data-chat-queued="r2"[^>]*><span>Waiting<[/]span>/);
        expect(html).toContain('data-action="withdraw-queued"');
        expect(html).toContain('data-action="edit-queued"');
    });

    it('with no such line (it asks the person something first) the message says what it waits for', () => {
        const thread = chatThreadFrom(detail({ ...moving, pendingApproval: { question: 'May I?', options: [] } }), 'a1', [], () => T0);
        const html = renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} onRestartAndSend={() => {}} />);
        expect(html).toContain('Waiting · moving to Account 2');
        expect(html).not.toContain('Switching to Account 2');
    });

    it('carried across the move into the new run: waiting, never "Not delivered"', () => {
        const thread = chatThreadFrom(detail({ turnState: 'working', inTurn: true }, 'carried'), 'a1', [], () => T0);
        const html = renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} onRestartAndSend={() => {}} />);
        expect(thread.messages.find((x) => x.promptId === 'p1')).toMatchObject({ queued: true });
        expect(html).not.toContain('Not delivered');
    });

    it('CONTROL: held with nowhere to move, it waits for the provider as before', () => {
        const thread = chatThreadFrom(detail(held), 'a1', [], () => T0);
        const m = thread.messages.find((x) => x.promptId === 'p1');
        expect(m).toMatchObject({ queued: true });
        expect(m?.movingTo).toBeUndefined();
    });
});

describe('carried while no run is up (the moment of a move, or a restart starting)', () => {
    it('waits, "sent when tynn is back" — never "Not delivered"', () => {
        const d = { ...detail({}, 'carried'), session: null } as unknown as AgentDetail;
        const thread = chatThreadFrom(d, 'a1', [], () => T0);
        expect(thread.messages.find((x) => x.promptId === 'p1')).toMatchObject({ queued: true, delivered: false });
        const html = renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} onRestartAndSend={() => {}} />);
        expect(html).toContain('Waiting · sent when tynn is back');
        expect(html).not.toContain('Not delivered');
    });

    it('CONTROL: undelivered with no run up is still "Not delivered", with Send all now', () => {
        const d = { ...detail({}, 'undelivered'), session: null } as unknown as AgentDetail;
        const html = renderToStaticMarkup(<ChatFlyout thread={chatThreadFrom(d, 'a1', [], () => T0)} onSend={() => {}} onClose={() => {}} onRestartAndSend={() => {}} />);
        expect(html).toContain('Not delivered');
    });
});

describe('kept because Claude Code did not start, or was ended over a plugin (Tynn #1541)', () => {
    const over = { running: false, turnState: 'failed', failure: { reason: 'r', fixes: ['Restart'], start: { cause: 'unknown', words: 'w', said: [], ended: null, without: 'plugin' } } };
    const html = (session: Record<string, unknown> | null) => renderToStaticMarkup(<ChatFlyout thread={chatThreadFrom({ ...detail(session ?? {}, 'carried'), ...(session === null ? { session: null } : {}) } as unknown as AgentDetail, 'a1', [], () => T0)} onSend={() => {}} onClose={() => {}} onRestartAndSend={() => {}} onSendAllKept={() => {}} onDiscardDraft={() => {}} onResolveQueued={() => Promise.resolve({ ok: true })} />);
    it('the chat says that the start gives it to the agent, with one button to take it out; nothing to send, and nothing in red', () => {
        const chat = html(over);
        expect(chat).toContain('Kept. tynn gets it when you start it.');
        expect(chat).toMatch(/data-action="remove-draft"[^>]*data-draft="r2"/);
        for (const not of ['Not delivered', 'not delivered', 'Send all now', 'for you to send', 'data-chat-undelivered', 'withdraw-queued']) expect(chat).not.toContain(not);
    });
    it('after Genie itself was started anew it still waits, in the words of every such message', () => {
        expect(html(null)).toContain('Waiting · sent when tynn is back');
    });
});

describe('queued with no run up, its delivery row not here yet (the window in the moment of a move)', () => {
    it('waits — the next start delivers it — never "Not delivered"', () => {
        const d = { ...detail({}), session: null } as unknown as AgentDetail;
        const thread = chatThreadFrom(d, 'a1', [], () => T0);
        expect(thread.messages.find((x) => x.promptId === 'p1')).toMatchObject({ queued: true, delivered: false, queuedForReturn: true });
        const html = renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} onRestartAndSend={() => {}} />);
        expect(html).toContain('Waiting · sent when tynn is back');
        expect(html).not.toContain('Not delivered');
    });
});
