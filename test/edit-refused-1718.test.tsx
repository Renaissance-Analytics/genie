// @vitest-environment happy-dom
import { act, forwardRef, useImperativeHandle, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSendOutcome } from '../src/core/chat-send.js';
import type { ChatDraft } from '../src/core/chat-drafts.js';

/**
 * A MESSAGE THAT WAS NOT SENT CAN BE CHANGED (Tynn #1718). It stays in the chat with the reason; Edit puts its words and its files back in
 * the message box, before anything typed there since, and only then does the row leave. One that may have arrived says so where Edit is.
 */
const composer = vi.hoisted(() => ({ props: null as Record<string, unknown> | null, draft: null as unknown, there: true }));
vi.mock('@particle-academy/react-fancy', async (original) => ({
    ...(await original<typeof import('@particle-academy/react-fancy')>()),
    PromptInput: forwardRef((props: Record<string, unknown>, ref) => {
        composer.props = props;
        useImperativeHandle(ref, () => (composer.there ? { getDraft: () => composer.draft, setDraft: (d: unknown) => { composer.draft = d; }, focus: () => {} } : null));
        return null;
    }),
}));
const { ChatFlyout: Flyout } = await import('../src/renderer/components/ChatFlyout.js');
const { MobileAgent: Mobile } = await import('../src/renderer/components/MobileShell.js');
const { SendGrace } = await import('../src/core/send-grace.js');
const ChatFlyout = Flyout as unknown as ComponentType<Record<string, unknown>>;
const MobileAgent = Mobile as unknown as ComponentType<Record<string, unknown>>;

const draft = (text: string, attachments: unknown[] = []): ChatDraft => ({ v: 1, text, pills: [], attachments }) as unknown as ChatDraft;
const PLAN = { id: 'a1', name: 'plan.txt', bytes: 4, type: 'text/plain' }, SEEN = { last: null, at: null, same: [] };
let box: HTMLDivElement, root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.assign(composer, { props: null, draft: draft(''), there: true });
    box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); });

/** The chat with one refused message in it, sent with a file. */
async function refused(outcome: ChatSendOutcome = { kind: 'failed', reason: 'the message is too long' }) {
    const sends = new SendGrace(() => {}), file = new File(['plan'], 'plan.txt', { type: 'text/plain' });
    act(() => root.render(<ChatFlyout thread={{ agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages: [], loaded: true }} sends={sends} onSend={async () => outcome} onClose={() => {}} />));
    await act(async () => {
        sends.send('agent_a', 'the words', { deliver: async () => outcome, seen: SEEN, draft: draft('the words', [PLAN]), attachments: [{ ...PLAN, file }] });
        await new Promise((r) => setTimeout(r, 5));
    });
    return { sends, file };
}
const row = () => box.querySelector<HTMLElement>('[data-chat-send-state="refused"]');
const edit = () => box.querySelector<HTMLButtonElement>('[data-action="edit-send"]')!;

describe('Edit, in the chat', () => {
    it('its words and its file are back in the box, before what was typed since, and the row is gone', async () => {
        const { sends, file } = await refused();
        composer.draft = draft('typed since');
        act(() => { edit().click(); });
        const now = composer.draft as ChatDraft;
        expect(now.text).toBe('the words\ntyped since');
        expect(now.attachments.map((a) => a.id)).toEqual(['a1']);
        expect((composer.props!['restoreAttachment'] as (a: unknown) => unknown)(PLAN), 'the file itself, not its name alone').toBe(file);
        expect(row()).toBeNull();
        expect(sends.held('agent_a')).toHaveLength(0);
    });
    it('no box to put it in: the message stays where it is', async () => {
        composer.there = false;
        const { sends } = await refused();
        act(() => { edit().click(); });
        expect(row()).not.toBeNull();
        expect(sends.held('agent_a')).toHaveLength(1);
    });
    it('one that may have arrived says so beside Edit, and on it', async () => {
        await refused({ kind: 'failed', reason: 'the connection closed', unknown: true });
        expect(row()!.textContent).toContain('Genie cannot tell whether it arrived');
        expect(edit().title).toContain('It may have arrived');
    });
    it('CONTROL: one that was refused does not say that', async () => {
        await refused();
        expect(row()!.textContent).toContain('Not sent: the message is too long');
        expect(edit().title).not.toContain('arrived');
    });
});

it('Edit, on the phone: the same, with what was typed since kept', async () => {
    const sends = new SendGrace(() => {}), up = { running: true, turnState: 'idle', pendingApproval: null, failure: null, plan: null, startedAt: null };
    act(() => root.render(<MobileAgent detail={{ agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: up, rows: [], turns: 0, cost: null, refusal: null }} sending={false} sends={sends} onBack={() => {}} onSend={() => {}} onStart={() => {}} />));
    await act(async () => {
        sends.send('agent_a', 'the words', { deliver: async () => ({ kind: 'failed', reason: 'the message is too long' }), seen: SEEN, attachments: [{ ...PLAN, file: new File(['plan'], 'plan.txt') }] });
        await new Promise((r) => setTimeout(r, 5));
    });
    const field = () => box.querySelector<HTMLTextAreaElement>('textarea[name="text"]')!;
    act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), 'typed since'); field().dispatchEvent(new Event('input', { bubbles: true })); });
    act(() => { edit().click(); });
    expect(field().value).toBe('the words\ntyped since');
    expect(box.querySelector('[aria-label="Remove plan.txt"]'), 'the file is back').not.toBeNull();
    expect(row()).toBeNull();
});
