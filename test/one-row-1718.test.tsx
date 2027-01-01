// @vitest-environment happy-dom
import { act, forwardRef, useImperativeHandle, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSendOutcome } from '../src/core/chat-send.js';

/**
 * A MESSAGE THE PERSON SENT STAYS IN THE CHAT (Tynn #1718; the owner: "why does my msg keep disappearing for a minute when agents are
 * communicating via the AgentInbox?"). The window drew it until the host's bare answer; the host's own row came with the next picture of
 * the agent, which busy mail held up. Between the two it was nowhere. To an idle agent it was in no chat at all until that picture. Now it
 * is one row from the press on: this window's copy, until the host's row with the same id is there and takes its place.
 */
const seen = vi.hoisted(() => [] as Array<Record<string, unknown>>);
/** The message box, for the tests in which something goes back into it. */
const hands = vi.hoisted(() => ({ box: null as null | { getDraft: () => unknown; setDraft: (d: unknown) => void; focus: () => void } }));
vi.mock('@particle-academy/react-fancy', async (original) => ({
    ...(await original<typeof import('@particle-academy/react-fancy')>()),
    PromptInput: forwardRef((props: Record<string, unknown>, ref) => { seen.push(props); useImperativeHandle(ref, () => hands.box); return null; }),
}));
const { ChatFlyout: Flyout } = await import('../src/renderer/components/ChatFlyout.js');
const { MobileAgent: Mobile } = await import('../src/renderer/components/MobileShell.js');
const { SendGrace, UNDO_SEND_MS } = await import('../src/core/send-grace.js');
const ChatFlyout = Flyout as unknown as ComponentType<Record<string, unknown>>;
const MobileAgent = Mobile as unknown as ComponentType<Record<string, unknown>>;

type Row = Record<string, unknown> & { id: string; text: string };
type Outcome = ChatSendOutcome;
const TEXT = 'please look at the header';
const agentRow = (n: number): Row => ({ id: `r${n}`, who: 'agent', from: 'atlas', text: `reply ${n}`, delivered: true, at: 1_000 * n });
const mailRow = (n: number): Row => ({ id: `mail-${n}`, who: 'mail', from: 'wren → atlas', text: `mail ${n}`, delivered: true, at: 1_000 * n, mailId: `mail-${n}` });
/** The host's own row of what was sent. An older host writes no `sendId`. */
const hostRow = (n: number, sendId?: string, text = TEXT): Row => ({ id: `r${n}`, who: 'you', from: 'you', text, delivered: true, at: 1_000 * n, ...(sendId === undefined ? {} : { sendId }) });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let box: HTMLDivElement, root: Root, messages: Row[], sent: unknown[][], answer: (o: Outcome) => void, over: Record<string, unknown>;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true; seen.length = 0; hands.box = null; sent = []; over = {}; messages = [agentRow(1), agentRow(2)];
    box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box);
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.useRealTimers(); });

const onSend = (...args: unknown[]): Promise<Outcome> => { sent.push(args); return new Promise((resolve) => { answer = resolve; }); };
const desktop = {
    show: () => act(() => root.render(<ChatFlyout thread={{ agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages, loaded: true }} onSend={onSend} onClose={() => {}} {...over} />)),
    /** One send as react-fancy makes it. What the composer hears back empties it, or keeps the draft. */
    press: async (text = TEXT) => { let told: unknown = 'waits'; await act(async () => { void Promise.resolve((seen.at(-1)!['onSubmit'] as (t: string, f: unknown[]) => unknown)(text, [])).then((r) => { told = r; }); await new Promise((r) => setTimeout(r, 5)); }); return told; },
    id: () => sent.at(-1)![3] as string,
};
const tell = (o: Outcome) => act(async () => { answer(o); await new Promise((r) => setTimeout(r, 5)); });
const mine = (text = TEXT) => [...box.querySelectorAll<HTMLElement>('[data-who="you"]')].filter((el) => el.querySelector('[data-chat-user-text]')?.textContent === text);
const order = () => [...box.querySelectorAll<HTMLElement>('[data-chat-log] > [data-who], [data-chat-log] > [data-chat-message]')].map((el) => el.textContent ?? '');
const click = (action: string) => act(async () => { box.querySelector<HTMLElement>(`[data-action="${action}"]`)!.click(); await new Promise((r) => setTimeout(r, 5)); });

describe('the chat: one row from the press to the end', () => {
    it('to an idle agent: there from the press, past the bare answer and past mail, until the host’s row takes its place', async () => {
        desktop.show();
        expect(await desktop.press(), 'the composer is empty at once: the message is in one place').toBeUndefined();
        expect(mine(), 'as soon as it was pressed').toHaveLength(1);
        const element = mine()[0];
        await tell({ kind: 'sent' });
        expect(mine(), 'after the answer, before the picture').toHaveLength(1);
        messages = [...messages, mailRow(3), mailRow(4)];
        desktop.show();
        expect(mine(), 'a picture from before the host wrote it').toHaveLength(1);
        messages = [...messages, hostRow(5, desktop.id())];
        desktop.show();
        expect(mine(), 'once, never twice').toHaveLength(1);
        expect(mine()[0], 'the same row on the screen, not a new one').toBe(element);
        expect(mine()[0]!.dataset['chatMessage']).toBe('r5');
        expect(box.querySelector('[data-chat-held]')).toBeNull();
        expect(sent).toHaveLength(1);
    });
    it('to a busy agent: the same, from the seconds it can be taken back on', async () => {
        over = { busy: true };
        desktop.show();
        await desktop.press();
        expect(sent).toHaveLength(0);
        expect(mine()).toHaveLength(1);
        await click('send-now');
        await tell({ kind: 'sent' });
        messages = [...messages, mailRow(3)];
        desktop.show();
        expect(mine()).toHaveLength(1);
        messages = [...messages, hostRow(4, desktop.id())];
        desktop.show();
        expect(mine()).toHaveLength(1);
        expect(box.querySelector('[data-chat-held]')).toBeNull();
    });
    it('the picture may come before the answer: one row then too, and the answer brings none back', async () => {
        desktop.show();
        await desktop.press();
        messages = [...messages, hostRow(3, desktop.id())];
        desktop.show();
        expect(mine()).toHaveLength(1);
        await tell({ kind: 'sent' });
        expect(mine()).toHaveLength(1);
        expect(box.querySelector('[data-chat-held]')).toBeNull();
    });
    it('two with the same words are two, each its own row, in the order sent', async () => {
        desktop.show();
        await desktop.press(); const first = desktop.id(); await tell({ kind: 'sent' });
        await desktop.press(); const second = desktop.id(); await tell({ kind: 'sent' });
        expect(second).not.toBe(first);
        expect(mine()).toHaveLength(2);
        messages = [...messages, hostRow(3, first)];
        desktop.show();
        expect(mine().map((el) => el.dataset['chatMessage'])).toEqual(['r3', second]);
        messages = [...messages, hostRow(4, second)];
        desktop.show();
        expect(mine().map((el) => el.dataset['chatMessage'])).toEqual(['r3', 'r4']);
    });
    it('the chat is closed and opened again, or drawn in another place: what was sent is still in it', async () => {
        over = { sends: new SendGrace(() => {}) };
        desktop.show();
        await desktop.press();
        await tell({ kind: 'sent' });
        act(() => root.render(<p>another page</p>));
        desktop.show();
        expect(mine()).toHaveLength(1);
        messages = [...messages, hostRow(3, desktop.id())];
        desktop.show();
        expect(mine()).toHaveLength(1);
        expect((over['sends'] as InstanceType<typeof SendGrace>).held('agent_a')).toEqual([]);
    });
    it('what is sent says which machine its agent is on, so that it goes to no other', async () => {
        over = { sends: new SendGrace(() => {}, { machine: 'relay:atlas' }) };
        desktop.show();
        await desktop.press();
        expect(sent[0]![4]).toBe('relay:atlas');
    });
    it('a command makes no message in the chat: its row goes when the host says it ran', async () => {
        desktop.show();
        await desktop.press('/compact');
        await tell({ kind: 'sent' });
        expect(mine('/compact')).toHaveLength(1);
        act(() => root.render(<ChatFlyout thread={{ agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages, loaded: true, taken: [desktop.id()] }} onSend={onSend} />));
        expect(mine('/compact')).toHaveLength(0);
    });
});

describe('one that waits behind an earlier one with a file', () => {
    const file = () => ({ id: 'f1', name: 'header.png', type: 'image/png', size: 3, file: new File([Uint8Array.from([1, 2, 3])], 'header.png', { type: 'image/png' }) });
    const submit = (text: string, files: unknown[]) => act(async () => { void (seen.at(-1)!['onSubmit'] as (t: string, f: unknown[]) => unknown)(text, files); await new Promise((r) => setTimeout(r, 5)); });
    const says = (text: string) => mine(text)[0]?.querySelector('[data-chat-send-state]');
    it('says so, with nothing counted down and nothing to press but Undo, and goes when the earlier one has its answer', async () => {
        desktop.show();
        await submit('with a picture', [file()]);
        await submit('and this about it', []);
        expect(sent.map((c) => c[0]), 'CONTROL: only the first has gone').toEqual(['with a picture']);
        expect(says('and this about it')?.getAttribute('data-chat-send-state')).toBe('behind');
        expect(says('and this about it')?.textContent).toBe('Goes after the one before itUndo');
        expect([...says('and this about it')!.querySelectorAll('[data-action]')].map((b) => b.getAttribute('data-action'))).toEqual(['undo-send']);
        await tell({ kind: 'sent' });
        expect(sent.map((c) => c[0])).toEqual(['with a picture', 'and this about it']);
        expect(says('and this about it')?.getAttribute('data-chat-send-state')).toBe('sending');
    });
    it('Undo takes it back into the box before it went: it is never sent', async () => {
        let draft: unknown = { v: 1, text: '', pills: [], attachments: [] };
        hands.box = { getDraft: () => draft, setDraft: (d) => { draft = d; }, focus: () => {} };
        desktop.show();
        await submit('with a picture', [file()]);
        // As the box does: it has what is typed while it sends it, and is empty after.
        draft = { v: 1, text: 'and this about it', pills: [], attachments: [] };
        await submit('and this about it', []);
        draft = { v: 1, text: '', pills: [], attachments: [] };
        await click('undo-send');
        expect(mine('and this about it')).toHaveLength(0);
        expect(JSON.stringify(draft)).toContain('and this about it');
        await tell({ kind: 'sent' });
        expect(sent.map((c) => c[0])).toEqual(['with a picture']);
    });
});

describe('the list begins after the message', () => {
    it('an agent starts, and only the first rows of its new run are there: the message stays, before them, until its own row comes', async () => {
        desktop.show();
        await desktop.press();
        await tell({ kind: 'sent' });
        messages = [agentRow(5)]; over = { thread: { agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages, loaded: true, earlier: true } };
        desktop.show();
        expect(mine(), 'never off the screen').toHaveLength(1);
        expect(order().findIndex((t) => t.includes(TEXT))).toBeLessThan(order().findIndex((t) => t.includes('reply 5')));
        messages = [agentRow(1), agentRow(2), hostRow(4, desktop.id()), agentRow(5)]; over = {};
        desktop.show();
        expect(mine()).toHaveLength(1);
        expect(mine()[0]!.hasAttribute('data-chat-held'), 'the host’s own row').toBe(false);
    });
    it('fifty messages later its row is further back than the chat reads: the copy goes, and says nothing of it any more', async () => {
        desktop.show();
        await desktop.press();
        await tell({ kind: 'sent' });
        messages = Array.from({ length: 50 }, (_, i) => agentRow(5 + i));
        desktop.show();
        expect(mine()).toHaveLength(0);
    });
    it('sent where its chat was not on the screen: it is at the end of a long chat too, not gone', async () => {
        const sends = new SendGrace(() => {});
        messages = Array.from({ length: 60 }, (_, i) => agentRow(5 + i));
        over = { sends, thread: { agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages, loaded: true, earlier: true } };
        await act(async () => { sends.send('agent_a', TEXT, { deliver: async () => ({ kind: 'sent' }) }); await new Promise((r) => setTimeout(r, 5)); });
        desktop.show();
        await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
        // Only now does the window know what the chat showed: the next picture of the agent is the one that dropped it.
        messages = [...messages, mailRow(70)]; over = { sends, thread: { ...(over['thread'] as object), messages } };
        desktop.show();
        await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
        expect(mine()).toHaveLength(1);
        expect(order().at(-1)).toContain(TEXT);
    });
    it('a chat that was empty before it: the same', async () => {
        messages = [];
        desktop.show();
        await desktop.press();
        await tell({ kind: 'sent' });
        messages = [agentRow(5)]; over = { thread: { agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages, loaded: true, earlier: true } };
        desktop.show();
        expect(mine()).toHaveLength(1);
    });
});

describe('refused', () => {
    it('refused: it stays with the reason, and is sent again with the same words and the same id', async () => {
        desktop.show();
        await desktop.press();
        await tell({ kind: 'failed', reason: 'atlas cannot take this now' });
        expect(mine()).toHaveLength(1);
        expect(mine()[0]!.textContent).toContain('Not sent: atlas cannot take this now');
        await click('send-again');
        expect(sent).toHaveLength(2);
        expect([sent[1]![0], sent[1]![3]]).toEqual([TEXT, sent[0]![3]]);
        expect(mine()[0]!.textContent).not.toContain('Not sent');
        await tell({ kind: 'sent' });
        messages = [...messages, hostRow(3, desktop.id())];
        desktop.show();
        expect(mine()).toHaveLength(1);
    });
    it('refused: what comes after it is under it, and it can be taken out', async () => {
        desktop.show();
        await desktop.press();
        await tell({ kind: 'failed', reason: 'no' });
        messages = [...messages, mailRow(3)];
        desktop.show();
        const rows = order(), at = rows.findIndex((t) => t.includes(TEXT));
        expect(at).toBeGreaterThan(rows.findIndex((t) => t.includes('reply 2')));
        expect(at).toBeLessThan(rows.findIndex((t) => t.includes('mail 3')));
        await click('remove-send');
        expect(mine()).toHaveLength(0);
    });
    it('the answer was lost with the connection, and the host has it all the same: its row is the one', async () => {
        desktop.show();
        await desktop.press();
        await tell({ kind: 'failed', reason: 'the connection closed' });
        messages = [...messages, hostRow(3, desktop.id())];
        desktop.show();
        expect(mine()).toHaveLength(1);
        expect(mine()[0]!.textContent).not.toContain('Not sent');
    });
    it('the host wrote a prompt again under the same id: both rows are drawn, each with a key of its own, and the first stays the element it was', async () => {
        const said = vi.spyOn(console, 'error').mockImplementation(() => {});
        desktop.show();
        await desktop.press();
        await tell({ kind: 'sent' });
        messages = [...messages, hostRow(3, desktop.id())];
        desktop.show();
        const element = mine()[0];
        messages = [...messages, agentRow(4), hostRow(5, desktop.id())];
        desktop.show();
        messages = [...messages, agentRow(6)];
        desktop.show();
        expect(mine().map((el) => el.dataset['chatMessage'])).toEqual(['r3', 'r5']);
        expect(mine()[0]).toBe(element);
        expect(said.mock.calls.filter((c) => String(c[0]).includes('same key'))).toEqual([]);
        said.mockRestore();
    });
});

describe('a host from before this, whose row has no id', () => {
    it('the copy stays until a row with the same words comes that was not there before: once, then and after', async () => {
        messages = [hostRow(1), agentRow(2)];
        desktop.show();
        expect(mine()).toHaveLength(1);
        await desktop.press();
        await tell({ kind: 'sent' });
        expect(mine(), 'the older one is not it').toHaveLength(2);
        messages = [...messages, mailRow(3)];
        desktop.show();
        expect(mine()).toHaveLength(2);
        messages = [...messages, hostRow(4)];
        desktop.show();
        expect(mine().map((el) => el.dataset['chatMessage'])).toEqual(['r1', 'r4']);
        messages = [...messages, agentRow(5)];
        desktop.show();
        expect(mine()).toHaveLength(2);
        expect(box.querySelector('[data-chat-held]')).toBeNull();
    });
    it('an older message with these words that is read back later is not it either', async () => {
        messages = [agentRow(5), agentRow(6)];
        desktop.show();
        await desktop.press();
        await tell({ kind: 'sent' });
        messages = [hostRow(1), ...messages];
        desktop.show();
        expect(mine()).toHaveLength(2);
        messages = [...messages, hostRow(7)];
        desktop.show();
        expect(mine().map((el) => el.dataset['chatMessage'])).toEqual(['r1', 'r7']);
    });
});

describe('the phone page', () => {
    const up = { running: true, turnState: 'idle', pendingApproval: null, failure: null, plan: null, startedAt: null };
    type Said = { id: string; at: number; event: Record<string, unknown> };
    let rows: Said[];
    const said = (n: number, text: string, more: Record<string, unknown> = {}): Said => ({ id: `r${n}`, at: 1_000 * n, event: { kind: 'message', speaker: 'agent', peerName: null, text, ...more } });
    const show = (more: Record<string, unknown> = {}) => act(() => root.render(<MobileAgent {...more} detail={{ agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: up, rows, turns: 0, cost: null, refusal: null }} sending={false} onBack={() => {}} onSend={onSend} onStart={() => {}} onResumeLimit={() => {}} {...over} />));
    const press = async () => {
        act(() => { const el = box.querySelector<HTMLTextAreaElement>('textarea[name="text"]')!; Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, TEXT); el.dispatchEvent(new Event('input', { bubbles: true })); });
        await act(async () => { box.querySelector('[data-mobile-composer]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((r) => setTimeout(r, 5)); });
    };
    it('one row from the press on, in an empty chat too, and the box is empty at once', async () => {
        rows = [];
        show();
        await press();
        expect(mine()).toHaveLength(1);
        expect(box.querySelector<HTMLTextAreaElement>('textarea[name="text"]')!.value).toBe('');
        await tell({ kind: 'sent' });
        rows = [said(1, 'something else')];
        show();
        expect(mine()).toHaveLength(1);
        rows = [...rows, said(2, TEXT, { speaker: 'you', sendId: sent[0]![2] })];
        show();
        expect(mine().map((el) => el.dataset['chatMessage'])).toEqual(['r2']);
    });
    it('Edit: on this phone until the edited one is sent or the box is emptied; the page closed before that, it stands in the chat again', async () => {
        const done: string[] = [], sends = new SendGrace(() => {}, { keep: { saved: () => {}, keptBack: () => {}, gone: (id: string) => { done.push(id); } } });
        const field = () => box.querySelector<HTMLTextAreaElement>('textarea[name="text"]')!;
        const type = (text: string) => act(() => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text); field().dispatchEvent(new Event('input', { bubbles: true })); });
        const refuseAndEdit = async () => { await press(); await tell({ kind: 'failed', reason: 'no room there' }); await click('edit-send'); };
        rows = [said(1, 'hello')];
        show({ sends });
        await refuseAndEdit();
        expect(field().value).toBe(TEXT);
        expect([mine(), done]).toEqual([[], []]);
        act(() => root.render(null));
        show({ sends });
        expect(mine()[0]!.textContent).toContain('Not sent: no room there');
        await click('edit-send');
        type('');
        expect([sends.chats(), done]).toEqual([[], [expect.any(String)]]);
        await refuseAndEdit();
        act(() => { box.querySelector('[data-mobile-composer]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
        expect(sends.held()).toHaveLength(1);
        expect(done).toHaveLength(2);
    });
    it('refused: it stays with the reason, to be sent again', async () => {
        rows = [said(1, 'hello')];
        show();
        await press();
        await tell({ kind: 'failed', reason: 'no room there' });
        expect(mine()[0]!.textContent).toContain('Not sent: no room there');
        await click('send-again');
        expect(sent.map((a) => a[0])).toEqual([TEXT, TEXT]);
    });
});

it('CONTROL: the seconds in which a message can be taken back are as before', () => { expect(UNDO_SEND_MS).toBe(5_000); });
