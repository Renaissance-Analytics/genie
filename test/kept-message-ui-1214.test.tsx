// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SendAllState } from '../src/core/send-all.js';
import { ChatFlyout, type ChatThread, type ChatThreadMessage } from '../src/renderer/components/ChatFlyout.js';
import { control } from './helpers/control-markup.js';

/**
 * A MESSAGE NOBODY CAN SAY WAS READ (Tynn #1214): it is in the chat with those words, and only the person sends it again, by its own
 * button. "Send all now" and a Restart pass over it: it may be in the conversation already.
 */
const unsure: ChatThreadMessage = { id: 'm1', who: 'you', from: 'you', text: 'use the blue one', delivered: false, unsure: true, promptId: 'p1', resend: 'send', at: 1_700_000_000_000 };
const kept: ChatThreadMessage = { id: 'm2', who: 'you', from: 'you', text: 'and the red one', delivered: false, promptId: 'p2', resend: 'send', at: 1_700_000_000_001 };
const thread = (...messages: ChatThreadMessage[]): ChatThread => ({ agentId: 'a1', name: 'lark', fidelity: 'declared', unread: null, context: { text: 'Idle', tone: 'muted' }, messages });
const page = (t: ChatThread, over: Partial<Parameters<typeof ChatFlyout>[0]> = {}) => <ChatFlyout thread={t} onSend={() => {}} onClose={() => {}} onRestartAndSend={() => {}} onSendAllKept={() => {}} onDiscardDraft={() => {}} {...over} />;

describe('on screen', () => {
    it('says that it cannot be told, with Send again and the way to remove it; never "Not delivered"', () => {
        const html = renderToStaticMarkup(page(thread(unsure)));
        expect(html).toContain('data-chat-unsure="m1"');
        expect(html).toContain('Genie cannot tell whether lark read this.');
        expect(html).not.toContain('Not delivered');
        expect(control(html, 'data-action="send-again"')).toMatchObject({ tag: 'button', fancy: true, text: 'Send again' });
        expect(control(html, 'data-action="remove-draft"')).not.toBeNull();
        expect(html).not.toContain('data-action="send-all"');
    });

    it('CONTROL: one that was not delivered has Send all now, and no such words', () => {
        const html = renderToStaticMarkup(page(thread(kept)));
        expect(html).toContain('Not delivered');
        expect(html).not.toContain('data-chat-unsure');
        expect(control(html, 'data-action="send-all"')).not.toBeNull();
    });

    it('a refused Send again says why, beside it', () => {
        expect(renderToStaticMarkup(page(thread({ ...unsure, draftProblem: 'The previous run is still stopping.' })))).toMatch(/data-chat-unsure="m1".*role="alert"[^>]*>The previous run is still stopping\./s);
    });
});

describe('pressed', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLElement, root: Root;
    beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });
    const press = (attr: string) => act(async () => { const el = host.querySelector<HTMLElement>(attr); if (!el) throw new Error(`no ${attr}`); el.click(); });
    const running: SendAllState = { done: 0, of: 1, running: true, results: [] };

    it('Send again sends that one alone, and shows on that button that it works', async () => {
        const onSendAllKept = vi.fn();
        const other: ChatThreadMessage = { ...unsure, id: 'm3', promptId: 'p3', text: 'and this' };
        act(() => root.render(page(thread(unsure, other), { onSendAllKept })));
        await press('[data-action="send-again"][data-message="m1"]');
        expect(onSendAllKept.mock.calls).toEqual([[[{ id: 'm1', text: 'use the blue one' }]]]);
        act(() => root.render(page(thread(unsure, other), { onSendAllKept, sending: running })));
        const button = (id: string) => host.querySelector<HTMLButtonElement>(`[data-action="send-again"][data-message="${id}"]`)!;
        expect(button('m1').disabled && button('m3').disabled).toBe(true);
        expect(button('m1').innerHTML).not.toBe(button('m3').innerHTML);
    });

    it('Send all now sends the other one, not this', async () => {
        const onSendAllKept = vi.fn();
        act(() => root.render(page(thread(unsure, kept), { onSendAllKept })));
        await press('[data-action="send-all"]');
        expect(onSendAllKept.mock.calls).toEqual([[[{ id: 'm2', text: 'and the red one' }]]]);
    });
});
