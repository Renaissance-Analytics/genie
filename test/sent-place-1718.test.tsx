// @vitest-environment happy-dom
import { act, forwardRef, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSendOutcome } from '../src/core/chat-send.js';
import { chatThreadFrom } from '../src/core/chat-view.js';

/**
 * WHERE THE PERSON'S MESSAGE IS, WHEN IT IS NOT IN VIEW (Tynn #1718). A chat at its end follows what arrives, so a minute of the
 * agent's own work pushes the message just sent out of the top, before anybody has answered it. One line at the top then says so, and
 * brings it back in view; it lies over the thread, so nothing moves for it.
 */
vi.mock('@particle-academy/react-fancy', async (original) => ({
    ...(await original<typeof import('@particle-academy/react-fancy')>()),
    PromptInput: forwardRef((_props: Record<string, unknown>, _ref) => null),
}));
const { ChatFlyout: Flyout } = await import('../src/renderer/components/ChatFlyout.js');
const { MobileAgent: Mobile } = await import('../src/renderer/components/MobileShell.js');
const { SendGrace } = await import('../src/core/send-grace.js');
const ChatFlyout = Flyout as unknown as ComponentType<Record<string, unknown>>;
const MobileAgent = Mobile as unknown as ComponentType<Record<string, unknown>>;

type Row = Record<string, unknown> & { id: string };
const yours = (n: number, more: Record<string, unknown> = {}): Row => ({ id: `r${n}`, who: 'you', from: 'you', text: `my message ${n}`, delivered: true, at: 1_000 * n, ...more });
const agent = (n: number): Row => ({ id: `r${n}`, who: 'agent', from: 'atlas', text: `reply ${n}`, delivered: true, at: 1_000 * n });
const mail = (n: number): Row => ({ id: `m${n}`, who: 'mail', from: 'wren → atlas', text: `mail ${n}`, delivered: true, at: 1_000 * n, mailId: `m${n}` });

/** A step of the agent's: a row of its own each, and no answer. */
const step = (n: number): Row => ({ id: `s${n}`, who: 'thinking', from: 'atlas', text: `step ${n}`, delivered: true, at: 1_000 * n });

/** A window of 400 px; each message is 100 px high, in their order, and the scroller stands at its end unless a test moves it. */
const VIEW = 400, HIGH = 100;
let box: HTMLDivElement, root: Root, top: number | null, over: Record<string, unknown>;
const rowsOf = () => [...box.querySelectorAll('[data-chat-message]')];
const scrolledTo = () => top ?? Math.max(0, rowsOf().length * HIGH - VIEW);
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    top = null; over = {};
    box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const at = rowsOf().indexOf(this), y = at < 0 ? 0 : at * HIGH - scrolledTo(), h = at < 0 ? VIEW : HIGH;
        return { x: 0, y, top: y, bottom: y + h, left: 0, right: 300, width: 300, height: h, toJSON() {} } as DOMRect;
    });
});
afterEach(() => { act(() => root.unmount()); box.remove(); vi.restoreAllMocks(); });

const show = (messages: Row[]) => act(() => root.render(<ChatFlyout thread={{ agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages, loaded: true }} onSend={async (): Promise<ChatSendOutcome> => ({ kind: 'sent' })} onClose={() => {}} {...over} />));
const line = () => box.querySelector<HTMLElement>('[data-sent-place]');
/** The reader goes to the top of the thread. */
const up = () => {
    const el = box.querySelector('[data-chat-scroll]')!;
    Object.defineProperties(el, { scrollHeight: { configurable: true, value: rowsOf().length * HIGH }, clientHeight: { configurable: true, value: VIEW }, scrollTop: { configurable: true, writable: true, value: 1 } });
    top = 1;
    act(() => { el.dispatchEvent(new Event('scroll', { bubbles: true })); });
};
const many = (from: number, n: number) => Array.from({ length: n }, (_, i) => step(from + i));

describe('the line that says where it is', () => {
    it('mail alone never pushes it out: however much came is one line (Tynn #1772)', () => {
        show([agent(1), yours(2), ...Array.from({ length: 30 }, (_, i) => mail(3 + i))]);
        expect(rowsOf()).toHaveLength(3);
        expect(line()).toBeNull();
    });
    it('is there once what the agent did has pushed the message out of the top, and names it', () => {
        show([agent(1), yours(2)]);
        expect(line(), 'in view: nothing to say').toBeNull();
        show([agent(1), yours(2), ...many(3, 3)]);
        expect(line(), 'still in view').toBeNull();
        show([agent(1), yours(2), ...many(3, 6)]);
        expect(line()?.dataset['sentPlace']).toBe('above');
        expect(line()!.textContent).toContain('my message 2');
    });
    it('one press brings the message in view', async () => {
        show([agent(1), yours(2), ...many(3, 6)]);
        const into = vi.fn(function (this: Element) { return this; });
        (box.querySelector('[data-chat-message="r2"]') as HTMLElement & { scrollIntoView: unknown }).scrollIntoView = into;
        await act(async () => { line()!.click(); });
        expect(into).toHaveBeenCalledTimes(1);
    });
    it('is about the newest of the person’s', () => {
        show([yours(1), yours(2), ...many(3, 6)]);
        expect(line()!.textContent).toContain('my message 2');
    });
    it('is gone once the agent has answered: it wrote after it, and is at rest', () => {
        show([yours(2), ...many(3, 6), agent(9)]);
        expect(line()).toBeNull();
    });
    it('stays while the agent is at work: what it writes between its steps is no answer yet', () => {
        over = { busy: true };
        show([yours(2), ...many(3, 6), agent(9)]);
        expect(line()?.textContent).toContain('my message 2');
    });
    it('stays gone once it was answered, also while the agent is at work again: mail starts one turn after the other', () => {
        over = { busy: true, thread: { agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages: [yours(2), ...many(3, 6), agent(9)], loaded: true, answered: 'r2' } };
        show([]);
        expect(line()).toBeNull();
    });
    it('a sliver of the message left at the edge is out of view; two lines of it are in view, and nothing is said beside them', () => {
        show([agent(1), yours(2), ...many(3, 6)]);
        top = 190;
        show([agent(1), yours(2), ...many(3, 6)]);
        expect(line()?.dataset['sentPlace'], '10 of its 100 px are left').toBe('above');
        top = 160;
        act(() => { box.querySelector('[data-chat-scroll]')!.dispatchEvent(new Event('scroll', { bubbles: true })); });
        expect(line(), '40 px are left').toBeNull();
    });
    it('one at a time: a newer message than the one refused is the one it is about', async () => {
        const sends = new SendGrace(() => {});
        over = { sends, busy: true };
        sends.send('agent_a', 'the one refused', { deliver: async () => ({ kind: 'failed', reason: 'no' }), seen: { last: null, at: null, same: [] } });
        await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
        show([yours(2), ...many(3, 6)]);
        expect(box.querySelectorAll('[data-sent-place]')).toHaveLength(1);
        expect(line()!.textContent).toContain('my message 2');
        expect(line()!.textContent).not.toContain('the one refused');
    });
    it('one that was not sent is said until something is done about it, whatever came after it', async () => {
        const sends = new SendGrace(() => {});
        over = { sends };
        sends.send('agent_a', 'the one refused', { deliver: async () => ({ kind: 'failed', reason: 'no' }), seen: { last: null, at: null, same: [] } });
        await act(async () => { await new Promise((r) => setTimeout(r, 5)); });
        show([...many(3, 6), agent(9)]);
        expect(line()!.textContent).toContain('Not sent');
        expect(line()!.textContent).toContain('the one refused');
        act(() => { sends.undo(sends.held('agent_a')[0]!.id); });
        expect(line()).toBeNull();
    });
    it('further up in the chat, with the message below: the way down names it', () => {
        show([...many(1, 9), yours(20)]);
        up();
        expect(line()).toBeNull();
        expect(box.querySelector('[data-chat-jump]')?.textContent).toContain('Your message is below');
    });
    it('CONTROL: further up with nothing of theirs below: the way down is as it was', () => {
        show(many(1, 9));
        up();
        expect(box.querySelector('[data-chat-jump]')?.textContent).toBe('Jump to latest');
    });
});

describe('whether it was answered: the turn in which the agent wrote after it is over', () => {
    const at = (n: number, event: Record<string, unknown>) => ({ id: `r${n}`, at: 1_000 * n, event });
    const said = (n: number, speaker: string, text: string, more: Record<string, unknown> = {}) => at(n, { kind: 'message', speaker, peerName: null, text, ...more });
    const working = { running: true, turnState: 'working', pendingApproval: null, failure: null, plan: null, startedAt: null };
    const answered = (rows: unknown[]) => chatThreadFrom({ agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: working, rows, turns: 0, cost: null, refusal: null } as never, 'agent_a', [], () => 0).answered;
    const start = [at(1, { kind: 'turn', n: 1, by: 'you' }), said(2, 'agent', 'a step'), said(3, 'you', 'my message')];
    it('not while that turn goes on, whatever it writes between its steps', () => {
        expect(answered(start)).toBeUndefined();
        expect(answered([...start, said(4, 'agent', 'another step')])).toBeUndefined();
    });
    it('yes once it is over, and in every turn after it', () => {
        const over = [...start, said(4, 'agent', 'the answer'), at(5, { kind: 'finished', n: 1 })];
        expect(answered(over)).toBe('r3');
        expect(answered([...over, at(6, { kind: 'turn', n: 2, by: 'genie' }), said(7, 'agent', 'about a mail')])).toBe('r3');
    });
    it('not by the end of a turn about mail that was still going when it was sent: it starts a turn of its own, and that one answers it', () => {
        const before = [at(1, { kind: 'turn', n: 1, by: 'genie' }), said(2, 'you', 'my message'), said(3, 'agent', 'about the mail'), at(4, { kind: 'finished', n: 1 }), at(5, { kind: 'turn', n: 2, by: 'you' }), said(6, 'agent', 'a step')];
        expect(answered(before)).toBeUndefined();
        expect(answered([...before, at(7, { kind: 'finished', n: 2 })])).toBe('r2');
    });
    it('not by a turn that ended with no word after it', () => {
        expect(answered([...start, at(4, { kind: 'finished', n: 1 }), at(5, { kind: 'turn', n: 2, by: 'you' })])).toBeUndefined();
    });
    it('one that waited for the next turn is not answered by the turn before it', () => {
        const queued = [...start.slice(0, 2), said(3, 'you', 'my message', { pending: { id: 'p1', content: null } }), said(5, 'agent', 'a step'), at(6, { kind: 'finished', n: 1 }), at(7, { kind: 'turn', n: 2, by: 'you' }), at(8, { kind: 'prompt_delivery', id: 'p1', status: 'sent' })];
        expect(answered(queued)).toBeUndefined();
        expect(answered([...queued, said(9, 'agent', 'the answer'), at(10, { kind: 'finished', n: 2 })])).toBe('r3');
    });
});

it('the phone says it too', () => {
    const up = { running: true, turnState: 'working', pendingApproval: null, failure: null, plan: null, startedAt: null };
    const steps = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, at: 5_000 + i, event: { kind: 'notice', level: 'info', message: `step ${i}`, chat: true } }));
    const rows = [{ id: 'r2', at: 2_000, event: { kind: 'message', speaker: 'you', peerName: null, text: 'my message 2' } }, ...steps];
    act(() => root.render(<MobileAgent detail={{ agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: up, rows, comms: [], turns: 0, cost: null, refusal: null }} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} />));
    expect(rowsOf().length, 'CONTROL: the steps are drawn').toBeGreaterThan(5);
    expect(line()?.textContent).toContain('my message 2');
});
