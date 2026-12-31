// @vitest-environment happy-dom
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { DeckRow } from '../src/renderer/components/DeckRow.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/** THE ONE PRESS FOR ALL THE AGENTS' KEYS (Tynn #1616), where the person makes it: the Dashboard's row, the notice's card and the phone. */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let place: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; place = document.createElement('div'); document.body.appendChild(place); root = createRoot(place); });
afterEach(() => { act(() => root.unmount()); place.remove(); });

let n = 0;
const item = (more: object = {}): DeckItem => ({
    id: `genie:attach:agent-keys-${n += 1}`, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: null, title: '3 agents need a new Tynn key', blocking: false, priority: 'normal', at: 1,
    answer: { kind: 'inline', options: [{ id: 'agent-keys', label: 'Make new keys', tone: 'ok' }] }, forwardedFrom: null, why: 'Their keys on this computer no longer work: atlas, birch, cedar.', press: { option: 'agent-keys' }, ...more,
} as DeckItem);
const button = () => place.querySelector<HTMLButtonElement>('[data-approval-option="agent-keys"]');
type OnAnswer = (item: DeckItem, optionId: string) => unknown;
const row = (it: DeckItem, onAnswer: OnAnswer, stacked = false) => <DeckRow item={it} stacked={stacked} answering={null} onAnswer={onAnswer as never} onOpenItem={() => {}} formRefusal={null} focusId={null} focusRef={createRef()} now={0} />;
const phone = (it: DeckItem, onAnswer: OnAnswer) => <MobileShell host="desk" locked={false} refusal={null} items={[it]} answering={null} onAnswer={onAnswer as never} onDisconnect={() => {}} />;
const draw = (what: React.ReactNode, look: string | null = null) => act(() => root.render(<OnlyLookProvider reason={look}>{what}</OnlyLookProvider>));
const press = async () => { await act(async () => { button()!.click(); await new Promise((r) => setTimeout(r, 0)); }); };

describe.each([
    ['the Dashboard’s row', (i: DeckItem, a: OnAnswer) => row(i, a)],
    ['the notice’s card', (i: DeckItem, a: OnAnswer) => row(i, a, true)],
    ['the phone', phone],
])('%s', (_where, view) => {
    it('one Fancy button; it works from the press until the host has answered', async () => {
        const asked: string[] = [];
        let done = (_: unknown) => {};
        const it = item();
        draw(view(it, (i, option) => { asked.push(`${i.id} ${option}`); return new Promise((r) => { done = r; }); }));
        expect(button()!.textContent).toBe('Make new keys');
        expect(button()!.hasAttribute('data-react-fancy-button')).toBe(true);
        await press(); await press();
        expect(asked).toEqual([`${it.id} agent-keys`]);
        expect(button()!.disabled).toBe(true);
        await act(async () => { done(undefined); await new Promise((r) => setTimeout(r, 0)); });
        expect(button()!.disabled).toBe(false);
    });

    it('how far the host is, also when somebody else pressed', () => {
        draw(view(item({ press: { option: 'agent-keys', words: 'Making new keys… 1 of 3' } }), () => {}));
        expect(button()!.textContent).toBe('Making new keys… 1 of 3');
        expect(button()!.disabled).toBe(true);
    });

    it('why it could not, at the button', async () => {
        draw(view(item(), () => Promise.reject(new Error('Sign in to Tynn first'))));
        await press();
        expect(document.body.querySelector('[data-action-refused]')?.textContent).toContain('Sign in to Tynn first');
    });

    it('names the agent it failed for, with the reason', () => {
        draw(view(item({ lines: [{ label: 'birch', text: 'Tynn did not accept the request for this agent’s key (422).' }] }), () => {}));
        expect(place.textContent).toMatch(/birch.*Tynn did not accept the request/s);
    });

    it('says whose keys, without anything opened first', () => {
        draw(view(item(), () => {}));
        expect(place.textContent).toContain('atlas, birch, cedar');
    });

    it('a window that may only look has the line and no button', () => {
        draw(view(item(), () => {}), 'You may only look.');
        expect(place.textContent).toContain('3 agents need a new Tynn key');
        expect(button()).toBeNull();
    });
});
