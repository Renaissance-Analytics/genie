// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CouncilAnswer } from '../src/core/council-page.js';
import type { DeckItem, RequestWeight } from '../src/core/deck.js';
import { ApprovalCard } from '../src/renderer/components/ApprovalCard.js';
import { ApprovalToastStack } from '../src/renderer/components/ApprovalToasts.js';
import { WeighContext, type Weigh } from '../src/renderer/request-weights.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/** THE VOTE WEIGHTS ON THE CARD, TYPED AND APPROVED (Tynn #1288): what is on screen is what Approve sends. */
const WHO = ['atlas', 'birch', 'cedar', 'delta', 'elm', 'fir', 'gum'];
const weights = (n: number, over: Record<string, number> = {}): RequestWeight[] => WHO.slice(0, n).map((name) => ({ id: `agent_${name}`, name, workspace: 'ui', weight: over[name] ?? 1, asked: 1 }));
const item = (of: readonly RequestWeight[] | undefined, digest = 'one'): DeckItem => ({
    id: `council_ask:r1:${digest}`, source: 'agent-question', agentId: 'agent_atlas', agentName: 'atlas', workspaceId: null, title: 'atlas asks for a new council', blocking: true, priority: 'high', at: 1, forwardedFrom: null,
    lines: [{ label: 'Project', text: 'ui' }, { label: 'Its members', text: 'atlas (ui, vote weight 1)', weights: true }], ...(of ? { weights: of } : {}),
    answer: { kind: 'inline', options: [{ id: 'approve', label: 'Approve', tone: 'ok' }, { id: 'decline', label: 'Don’t create', tone: 'bad' }] },
});

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { vi.useFakeTimers(); g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const all = <T extends Element>(selector: string): T[] => [...host.querySelectorAll<T>(selector)];
const box = (name: string): HTMLInputElement => { const el = host.querySelector<HTMLInputElement>(`[data-request-weight="agent_${name}"] input`); if (!el) throw new Error(`no field for ${name}: ${host.textContent}`); return el; };
const row = (name: string): string => host.querySelector(`[data-request-weight="agent_${name}"]`)!.textContent!;
const approve = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('[data-approval-option="approve"]')!;
const type = (name: string, text: string) => act(async () => {
    const el = box(name);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
});
const later = (ms = 1_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const card = (i: DeckItem) => <ApprovalCard compact approval={{ question: i.title, options: i.answer.kind === 'inline' ? i.answer.options : [], why: null }} lines={i.lines} weights={i.weights && { item: i.id, members: i.weights }} answering={null} onAnswer={() => {}} />;
const within = (weigh: Weigh | null, node: ReactNode) => <WeighContext.Provider value={weigh}>{node}</WeighContext.Provider>;
const yes = (): Weigh & ReturnType<typeof vi.fn> => vi.fn(async (): Promise<CouncilAnswer> => ({ ok: true })) as never;

describe('the fields', () => {
    it('EACH MEMBER HAS ONE, labelled, also when it is 1; and the members are not said a second time', async () => {
        await draw(within(yes(), card(item(weights(3, { birch: 4 })))));
        expect(all<HTMLInputElement>('[data-request-weight] input').map((i) => [i.getAttribute('aria-label'), i.value])).toEqual([['Vote weight of atlas', '1'], ['Vote weight of birch', '4'], ['Vote weight of cedar', '1']]);
        expect(host.textContent).toContain('Vote weight');
        expect(row('birch')).toContain('asked for 1');
        expect(row('atlas')).not.toContain('asked for');
        expect(host.textContent).not.toContain('Its members:');
        expect(approve().disabled).toBe(false);
    });

    it('CONTROL: from a Genie that sends none, the line says it as before', async () => {
        await draw(within(yes(), card(item(undefined))));
        expect(all('[data-request-weight]')).toEqual([]);
        expect(host.textContent).toContain('Its members: atlas');
    });

    it('one that may only look reads the numbers and has no field', async () => {
        await draw(<OnlyLookProvider reason="Somebody else is at it">{within(yes(), card(item(weights(2, { birch: 4 }))))}</OnlyLookProvider>);
        expect(all('[data-request-weight] input')).toEqual([]);
        expect(row('birch')).toContain('4');
    });

    it('MORE THAN FIVE: how many are not shown is said, and Approve waits until they were', async () => {
        await draw(within(yes(), card(item(weights(7)))));
        expect(all('[data-request-weight]')).toHaveLength(5);
        expect(host.querySelector('[data-approval-unseen]')!.textContent).toBe('2 vote weights are not shown yet');
        expect(approve().disabled).toBe(true);
        await act(async () => { host.querySelector<HTMLButtonElement>('[data-approval-show-all]')!.click(); });
        expect(all('[data-request-weight]')).toHaveLength(7);
        expect(approve().disabled).toBe(false);
    });
});

describe('WHAT HOLDS APPROVE UP, OR WAS REFUSED, IS NOT FOLDED AWAY', () => {
    const fold = () => act(async () => { host.querySelector<HTMLButtonElement>('[data-approval-show-all]')!.click(); });
    const names = () => all('[data-request-weight]').map((r) => r.getAttribute('data-request-weight')!.slice('agent_'.length));
    const FIRST = WHO.slice(0, 5);

    it('a wrong number stays, with why; the others are folded, and only they are counted', async () => {
        await draw(within(yes(), card(item(weights(7)))));
        await fold();
        await type('gum', '1.5');
        await fold();
        expect(names()).toEqual([...FIRST, 'gum']);
        expect(row('gum')).toContain('A whole number from 0');
        expect(approve().disabled).toBe(true);
        expect(host.textContent).toContain('1 vote weight is not shown');
        // Mended there, it is not taken away under the fingers.
        await type('gum', '1');
        expect(names()).toEqual([...FIRST, 'gum']);
        expect(approve().disabled).toBe(false);
    });

    it('one on its way stays, and when it is saved', async () => {
        const weigh = yes();
        await draw(within(weigh, card(item(weights(7)))));
        await fold();
        await type('fir', '3');
        await fold();
        expect(names()).toEqual([...FIRST, 'fir']);
        await later();
        expect(row('fir')).toContain('Saving');
        await draw(within(weigh, card(item(weights(7, { fir: 3 }), 'two'))));
        expect(row('fir')).toContain('Saved');
    });

    it('a refused one stays, with why', async () => {
        await draw(within(async () => ({ ok: false, reason: 'It is 7 now.' }), card(item(weights(7)))));
        await fold();
        await type('gum', '3');
        await later();
        await fold();
        expect(names()).toEqual([...FIRST, 'gum']);
        expect(row('gum')).toContain('Not saved: It is 7 now.');
    });
});

describe('another number', () => {
    it('GOES TO GENIE BY ITSELF, AND APPROVE WAITS until the card says it', async () => {
        const weigh = yes();
        await draw(within(weigh, card(item(weights(3)))));
        await type('birch', '4');
        expect(approve().disabled).toBe(true);
        expect(host.querySelector<HTMLButtonElement>('[data-approval-option="decline"]')!.disabled).toBe(false);
        // The next key a moment later: only the whole number is sent.
        await later(300);
        await type('birch', '42');
        await later();
        expect(weigh.mock.calls).toEqual([['council_ask:r1:one', 'agent_birch', 1, 42]]);
        // Taken, and the card with it is not here yet.
        expect(approve().disabled).toBe(true);
        expect(row('birch')).toContain('Saving');
        await draw(within(weigh, card(item(weights(3, { birch: 42 }), 'two'))));
        expect(approve().disabled).toBe(false);
        expect(box('birch').value).toBe('42');
        expect(row('birch')).toContain('Saved');
        await later(5_000);
        expect(weigh).toHaveBeenCalledTimes(1);
    });

    it('at once when the field is left', async () => {
        const weigh = yes();
        await draw(within(weigh, card(item(weights(2)))));
        await type('birch', '3');
        await act(async () => { box('birch').dispatchEvent(new FocusEvent('focusout', { bubbles: true })); });
        expect(weigh).toHaveBeenCalledTimes(1);
        await later();
        expect(weigh).toHaveBeenCalledTimes(1);
    });

    it.each([['nothing'], ['1.5'], ['-1'], ['1000001']])('%s is no vote weight: said there, not sent, and nothing can be approved', async (text) => {
        const weigh = yes();
        await draw(within(weigh, card(item(weights(2)))));
        await type('birch', text === 'nothing' ? '' : text);
        await later();
        expect(weigh).not.toHaveBeenCalled();
        expect(row('birch')).toContain('A whole number from 0');
        expect(approve().disabled).toBe(true);
        await type('birch', '1');
        expect(approve().disabled).toBe(false);
    });

    it('REFUSED: why, on its row, with the number there is; and it can be approved again', async () => {
        const weigh = vi.fn(async (): Promise<CouncilAnswer> => ({ ok: false, reason: 'It is 7 now.' }));
        await draw(within(weigh, card(item(weights(2)))));
        await type('birch', '3');
        await later();
        expect(row('birch')).toContain('Not saved: It is 7 now.');
        expect(box('birch').value).toBe('1');
        expect(approve().disabled).toBe(false);
    });

    it('a host that cannot be reached is a refusal too', async () => {
        await draw(within(async () => { throw new Error('The connection was lost'); }, card(item(weights(2)))));
        await type('birch', '3');
        await later();
        expect(row('birch')).toContain('Not saved: The connection was lost');
    });

    it('changed in another window while it waits: that number is shown, and nothing is stuck', async () => {
        const weigh = yes();
        await draw(within(weigh, card(item(weights(2)))));
        await type('birch', '3');
        await later();
        await draw(within(weigh, card(item(weights(2, { birch: 3 }), 'two'))));
        await draw(within(weigh, card(item(weights(2), 'one'))));
        expect(box('birch').value).toBe('1');
        expect(approve().disabled).toBe(false);
    });
});

it('THE NOTICE STAYS THE SAME ONE when the card says something else: what is typed in is not taken away', async () => {
    const stack = (i: DeckItem) => within(yes(), <ApprovalToastStack view={{ shown: [i], ids: [i.id], more: 0, total: 1, expanded: false }} onAnswer={() => {}} onExpand={() => {}} workspaces={null} agents={[]} />);
    await draw(stack(item(weights(2))));
    const before = box('birch');
    await draw(stack(item(weights(2, { atlas: 5 }), 'two')));
    expect(box('birch')).toBe(before);
    expect(box('atlas').value).toBe('5');
});
