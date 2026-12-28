// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { DECK_ITEM_GONE } from '../src/core/deck-answer-wire.js';
import { EMPTY_SNAPSHOT, type GenieSnapshot } from '../src/renderer/bridge.js';
import { ApprovalToastStack, useApprovalToasts } from '../src/renderer/components/ApprovalToasts.js';
import { useSentAnswers } from '../src/renderer/use-sent-answers.js';

/** AN APPROVAL IS GONE WHEN IT IS PRESSED (Tynn #1255): its card leaves on the press, and comes back only when the host refuses. */
const item = (id: string, over: Partial<DeckItem> = {}): DeckItem => ({
    id, source: 'agent-question', agentId: 'agent_atlas', agentName: 'atlas', workspaceId: null, title: `Asks ${id}`, blocking: true, priority: 'high', at: 1,
    answer: { kind: 'inline', options: [{ id: 'approve', label: 'Approve', tone: 'ok' }, { id: 'reject', label: 'Reject', tone: 'bad' }] }, forwardedFrom: null, ...over,
});
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
let went: { answer: (reason: string | null) => Promise<void>; note: string }[];
beforeEach(() => { vi.useFakeTimers(); g.IS_REACT_ACT_ENVIRONMENT = true; went = []; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });

function Window({ served }: { served: GenieSnapshot }) {
    const { snapshot, refused, send } = useSentAnswers(served);
    const { view, expand } = useApprovalToasts(snapshot.deckItems ?? [], false);
    return <ApprovalToastStack view={view} refusedAnswer={refused} onExpand={expand} onAnswer={(it, _option, note) => {
        let done: (reason: string | null) => void = () => undefined;
        send(it, note, new Promise((ok) => { done = ok; }));
        went.push({ note, answer: (reason) => act(async () => { done(reason); }) });
    }} />;
}
const show = (items: readonly DeckItem[]) => act(async () => { root.render(<Window served={{ ...EMPTY_SNAPSHOT, deckItems: [...items] } as GenieSnapshot} />); });
const cards = () => [...host.querySelectorAll('[data-approval-toast]')].map((c) => c.getAttribute('data-approval-toast'));
const press = (option = 'approve') => act(async () => { host.querySelector<HTMLElement>(`[data-approval-option="${option}"]`)!.click(); });
const wait = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const text = () => host.textContent ?? '';

describe('a pressed approval', () => {
    it('is gone at once, before the host has said anything, and stays gone when the host took it', async () => {
        await show([item('appr_1')]);
        expect(cards()).toEqual(['appr_1']); // CONTROL
        await press();
        expect(cards()).toEqual([]);
        await wait(30_000);
        expect(cards()).toEqual([]);
        await show([]);
        await went[0]!.answer(null);
        await wait(120_000);
        expect(cards()).toEqual([]);
    });

    it('an agent’s own request that was taken does not come back, however late the next picture is; the next request is drawn (Tynn #1332)', async () => {
        await show([item('approval:a1', { title: 'npm test', request: 'req_a' })]);
        await press();
        await went[0]!.answer(null);
        await wait(120_000);
        expect(cards()).toEqual([]);
        await show([item('approval:a1', { title: 'npm test', request: 'req_b' })]);
        expect(cards()).toEqual(['approval:a1']);
        expect(host.querySelector<HTMLButtonElement>('[data-approval-option="approve"]')!.disabled).toBe(false);
    });

    it('comes back when the host refuses, with the reason, the note that was written and buttons that work', async () => {
        await show([item('appr_1')]);
        const field = () => host.querySelector<HTMLInputElement>('input[data-approval-note], [data-approval-note] input');
        const open = host.querySelector<HTMLElement>('[data-approval-note-open]');
        if (open) await act(async () => { open.click(); });
        await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), 'after lunch'); field()!.dispatchEvent(new Event('input', { bubbles: true })); });
        await press('reject');
        expect(went[0]!.note).toBe('after lunch');
        await went[0]!.answer('The disk is full.');
        expect(cards()).toEqual(['appr_1']);
        expect(host.querySelector('[data-approval-refusal]')!.textContent).toContain('The disk is full.');
        expect(field()!.value).toBe('after lunch');
        await press();
        expect(cards()).toEqual([]);
        expect(went).toHaveLength(2);
    });

    it('a council item that came back under a new name is the same one, and says its reason once', async () => {
        await show([item('council_ui/1/start')]);
        await press();
        await show([item('council_ui/1/start~1', { why: 'birch is suspended.' })]);
        expect(cards()).toEqual([]);
        await went[0]!.answer('birch is suspended.');
        expect(cards()).toEqual(['council_ui/1/start~1']);
        expect(text().split('birch is suspended.')).toHaveLength(2);
    });

    it('answered by someone else meanwhile: it does not come back to be answered again', async () => {
        await show([item('appr_1')]);
        await press();
        await went[0]!.answer(DECK_ITEM_GONE);
        expect(cards()).toEqual([]);
    });

    it('NOTHING IS LOST: taken by the host but still there after a while, or a host that says nothing, and it is drawn again', async () => {
        await show([item('appr_1')]);
        await press();
        await went[0]!.answer(null);
        await wait(6_000);
        expect(cards()).toEqual(['appr_1']);
        await press();
        await wait(59_000);
        expect(cards()).toEqual([]);
        await wait(2_000);
        expect(cards()).toEqual(['appr_1']);
    });

    it('the same agent’s next request is not hidden by the answer to the last, though its id is the same', async () => {
        await show([item('approval:agent_atlas', { title: 'npm test', at: 1 })]);
        await press();
        await show([item('approval:agent_atlas', { title: 'npm publish', at: 2 })]);
        expect(text()).toContain('npm publish');
    });
});
