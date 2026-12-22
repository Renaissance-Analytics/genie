// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, forwardRef, type ComponentType } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSendOutcome } from '../src/core/chat-send.js';
import type { AgentDetail } from '../src/renderer/bridge.js';

/**
 * A MESSAGE SENT TO A HELD AGENT WAS NOT SENT, AND SAYS SO (Tynn #1159, issue #846). Nothing sends it later: the draft stays in
 * the box. "Not sent yet", gone when the agent started, read as if it went by itself. So the line says it was not sent and must
 * be sent again, and once the agent runs it says that too, until the next send or until the draft is emptied. The phone emptied
 * its box on every send, refused or not: the words were lost. They stay until the host has taken them.
 */
const seen = vi.hoisted(() => [] as Array<Record<string, unknown>>);
vi.mock('@particle-academy/react-fancy', async (original) => ({
    ...(await original<typeof import('@particle-academy/react-fancy')>()),
    PromptInput: forwardRef((props: Record<string, unknown>, _ref) => { seen.push(props); return null; }),
}));
const { ChatFlyout: Flyout } = await import('../src/renderer/components/ChatFlyout.js');
const { MobileAgent: Mobile } = await import('../src/renderer/components/MobileShell.js');
const ChatFlyout = Flyout as unknown as ComponentType<Record<string, unknown>>;
const MobileAgent = Mobile as unknown as ComponentType<Record<string, unknown>>;

const HELD = 'Genie is updating Claude Code 2.1.300 → 2.1.354; this agent starts by itself when that is done.';
const WAITING = `Not sent. ${HELD} Send it again then.`;
const STARTED = 'atlas has started. Your message was not sent; send it now.';
const heldOutcome: ChatSendOutcome = { kind: 'failed', reason: HELD, held: true };
const draft = (text: string) => ({ v: 1, text, pills: [], attachments: [] });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let box: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; seen.length = 0; box = document.createElement('div'); document.body.appendChild(box); root = createRoot(box); });
afterEach(() => { act(() => root.unmount()); box.remove(); });
const q = <T extends Element = HTMLElement>(sel: string) => box.querySelector<T>(sel);
const line = () => q('[data-start-held]');

describe('the desktop composer', () => {
    const show = (over: Record<string, unknown> = {}) => act(() => root.render(<ChatFlyout thread={{ agentId: 'agent_a', name: 'atlas', fidelity: 'declared', unread: null, messages: [] }} onSend={async () => heldOutcome} onClose={() => {}} {...over} />));
    const props = () => seen.at(-1)! as { onSubmit: (t: string, f: unknown[]) => Promise<{ ok: boolean; error: string } | undefined>; onSubmitError: (e: unknown) => void; onDraftChange?: (d: unknown) => void };
    /** One send as react-fancy makes it: the answer awaited, its error handed back, the draft kept. */
    const send = () => act(async () => { const p = props(); const r = await p.onSubmit('hello', []); if (r?.ok === false) p.onSubmitError(r.error); });

    it('held: says it was not sent, why, and to send it again; as progress', async () => {
        show();
        await send();
        expect(line()?.textContent).toBe(WAITING);
        expect(line()?.querySelector('.animate-spin')).not.toBeNull();
        expect(q('[data-chat-send-error]')).toBeNull();
    });

    it('once the agent runs, says it was not sent and to send it now: neutral, no spinner; still so if it stops', async () => {
        show();
        await send();
        show({ agentRunning: true });
        expect(line()?.textContent).toBe(STARTED);
        expect(line()?.querySelector('.animate-spin')).toBeNull();
        expect(line()?.outerHTML).not.toMatch(/--danger|--warning|role="alert"/);
        show({ agentRunning: false });
        expect(line()?.textContent).toBe(STARTED);
    });

    it('goes when the draft is emptied, not while words are left in it', async () => {
        show();
        await send();
        show({ agentRunning: true });
        act(() => props().onDraftChange?.(draft('hello again')));
        expect(line()?.textContent).toBe(STARTED);
        act(() => props().onDraftChange?.(draft('')));
        expect(line()).toBeNull();
        expect(q('[data-chat-send-error]')).toBeNull();
    });

    it('goes with the next send', async () => {
        show();
        await send();
        show({ agentRunning: true, onSend: async () => ({ kind: 'sent' }) });
        await send();
        expect(line()).toBeNull();
        expect(q('[data-chat-send-error]')).toBeNull();
    });

    it('a hold that ends in a real refusal is said in red, with that reason', async () => {
        show();
        await send();
        show({ startRefusal: 'the folder is not there' });
        expect(line()).toBeNull();
        expect(q('[data-chat-send-error]')?.textContent).toContain('Not sent: the folder is not there');
    });

    it('the window hands the chat its agent’s real refusal, never a hold', () => {
        expect(readFileSync(join(__dirname, '../src/renderer/App.tsx'), 'utf8')).toMatch(/chatRefusal=\{chatDetail\?\.refusalHeld === true \? null : chatDetail\?\.refusal \?\? null\}/);
        expect(readFileSync(join(__dirname, '../src/renderer/Shell.tsx'), 'utf8')).toMatch(/startRefusal=\{chatRefusal\}/);
    });
});

describe('the phone composer', () => {
    const up = { running: true, turnState: 'idle', pendingApproval: null, failure: null, plan: null, startedAt: null };
    const detail = (over: Record<string, unknown>) => ({ agent: { id: 'agent_a', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: up, rows: [], turns: 0, cost: null, refusal: null, ...over }) as unknown as AgentDetail;
    const heldDetail = detail({ session: null, refusal: HELD, refusalHeld: true });
    const noop = () => {};
    const show = (over: Record<string, unknown> = {}) => act(() => root.render(<MobileAgent detail={detail({})} sending={false} onBack={noop} onSend={async () => heldOutcome} onStart={noop} onResumeLimit={noop} {...over} />));
    const words = () => q<HTMLTextAreaElement>('textarea[name="text"]');
    const type = (text: string) => act(() => {
        const el = words()!;
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(el, text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = () => act(async () => { q('[data-mobile-composer]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await Promise.resolve(); });
    const sendLine = () => q('[data-mobile-composer] [data-start-held]');

    it('held: the words stay in the box, on screen, with the same line; Start is still offered', async () => {
        show();
        type('hello');
        await send();
        show({ detail: heldDetail });
        expect(words()?.value).toBe('hello');
        expect(sendLine()?.textContent).toBe(WAITING);
        expect(q('[data-action="start-agent"]')).not.toBeNull();
    });

    it('once it runs: the words are still there, and the line says to send them now; gone when the box is emptied', async () => {
        show();
        type('hello');
        await send();
        show({ detail: heldDetail });
        show();
        expect(words()?.value).toBe('hello');
        expect(sendLine()?.textContent).toBe(STARTED);
        type('');
        expect(sendLine()).toBeNull();
        expect(words()).not.toBeNull();
    });

    it('any other refusal keeps the words too; a send that went empties the box', async () => {
        show({ onSend: async () => ({ kind: 'failed', reason: 'no' }) });
        type('hello');
        await send();
        expect(words()?.value).toBe('hello');
        expect(sendLine()).toBeNull();
        show({ onSend: async () => ({ kind: 'sent' }) });
        await send();
        expect(words()?.value).toBe('');
    });

    it('a photo of a refused message is kept with it', async () => {
        show();
        const input = q<HTMLInputElement>('input[data-attach="camera"]')!;
        act(() => { Object.defineProperty(input, 'files', { value: [new File(['x'], 'shot.jpg', { type: 'image/jpeg' })], configurable: true }); input.dispatchEvent(new Event('change', { bubbles: true })); });
        await send();
        expect(q('[data-pending-attachment="shot.jpg"]')).not.toBeNull();
    });

    it('CONTROL: an agent not running, with nothing unsent, offers Start and no box', () => {
        show({ detail: heldDetail });
        expect(words()).toBeNull();
        expect(q('[data-action="start-agent"]')).not.toBeNull();
    });
});
