// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import type { DeployPlanView } from '../src/core/deploy-view.js';
import { DeployPlanCard } from '../src/renderer/components/DeployPlanCard.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/*
 * WHERE TO TYPE (Tynn #874). In a notice the names to type stand at the end of what scrolls: Approve was grey, and nothing led to the field. What
 * says so beside Approve is a button that goes to the first name that is still to be typed.
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const step = (name: string) => ({ icon: 'trash-2', does: 'Destroy database', name, detail: null, price: 'No cost', short: 'No cost', destroys: true, also: [] });
const plan = { provider: 'digitalocean', account: 'Main team', service: 'web', environment: null, steps: [step('orders-old'), step('sessions-old')], price: 'Nothing more a month', sources: [], pricesUrls: [], first: [], trial: null, why: 'The rules here.', keys: null, manage: null, type: ['orders-old', 'sessions-old'] } as unknown as DeployPlanView;
const item = { id: 'deploy_i-1', source: 'agent-question', title: 'atlas wants to change web', answer: { kind: 'inline', options: [] }, deploy: plan } as unknown as DeckItem;

let host: HTMLDivElement, root: Root, brought: string[];
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    brought = [];
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) { brought.push(this.querySelector('[data-deploy-type]')?.getAttribute('data-deploy-type') ?? '?'); });
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });

const go = () => host.querySelector<HTMLButtonElement>('button[data-action="type-first"]');
const at = () => document.activeElement?.getAttribute('data-deploy-type') ?? null;
const press = () => act(async () => { go()!.click(); });
const type = (name: string, text: string) => act(async () => {
    const el = host.querySelector<HTMLInputElement>(`[data-deploy-type="${name}"]`)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
});
const draw = (over: { bounded?: boolean; touch?: boolean } = {}, looking: string | null = null) => act(async () => { root.render(<OnlyLookProvider reason={looking}><DeployPlanCard item={item} plan={plan} onAnswer={() => {}} {...over} /></OnlyLookProvider>); });

describe.each([['in a notice', { bounded: true }], ['on its row', {}], ['on a phone', { touch: true }]] as const)('%s', (_where, over) => {
    it('one press goes to the first name that is still to be typed, or was typed wrong', async () => {
        await draw(over);
        expect(go()!.textContent).toContain('Type what is lost first');
        await press();
        expect([at(), brought]).toEqual(['orders-old', ['orders-old']]);
        await type('orders-old', 'orders-old'); await press();
        expect([at(), brought.at(-1)]).toEqual(['sessions-old', 'sessions-old']);
        await type('sessions-old', 'sessions-old'); await type('orders-old', 'orders'); await press();
        expect(at()).toBe('orders-old');
    });

    it('is gone once every name is typed, and for who may only look', async () => {
        await draw(over);
        await type('orders-old', 'orders-old'); await type('sessions-old', 'sessions-old');
        expect([go(), host.querySelector<HTMLButtonElement>('[data-approval-option="approve"]') !== null]).toEqual([null, true]);
        await draw(over, 'This window only looks.');
        expect(go()).toBeNull();
    });
});
