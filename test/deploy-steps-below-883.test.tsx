// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { stepCosts, type StepPrice } from '../src/core/deploy-estimate.js';
import { deployPlanView, type DeployPlanRead } from '../src/core/deploy-view.js';
import { DeployPlanCardView } from '../src/renderer/components/DeployPlanCard.js';

/**
 * A PLAN OF MANY STEPS IN A NOTICE (Tynn #883): the column it stands in scrolls (Tynn #1744), and nobody is made to go through all of it. What always stays says how many
 * steps there are and how many more stand below, and names each that destroys or costs, wherever it is in the list.
 */
const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
const NOW = Date.UTC(2026, 11, 30);
const costs = (monthly: string | null, over: Partial<Extract<StepPrice, { known: true }>> = {}): StepPrice => ({ known: true, monthly: monthly === null ? null : { amount: monthly, currency: 'USD' }, once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'The price list', asOf: '2026-12-29', ...over });
const open: StepPrice = { known: false, why: 'x', pricesUrl: 'https://cloud.example/prices' };
type Step = DeployPlanRead['steps'][number];
const step = (kind: Step['kind'], name: string, price: StepPrice): Step => ({ kind, resource: { kind: 'service', name }, price });
/** Seven, and the one that destroys is the last. */
const SEVEN = [step('create', 'web', costs('7')), step('set-env', 'MODE', costs('0')), step('set-env', 'REGION', costs('0')), step('create', 'queue', open), step('deploy', 'worker', costs('0')), step('create', 'mail', costs(null, { usage: true })), step('destroy', 'orders-old', costs('-10'))];
const planOf = (steps: readonly Step[]) => deployPlanView({ target: { provider: 'render', account: 'Main team', service: 'web', environment: null, repo: null, deployedBefore: true }, steps, first: [], trial: null, why: 'The rules here ask.', type: [] }, NOW);
const ITEM = { id: 'deploy_i-1', title: 'atlas wants to change web' } as unknown as DeckItem;

/** Each step is 40 high, and two of them fit over what always stays. */
const STEP = 40, ROOM = 90;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const at = (top: number, height: number) => ({ x: 0, y: top, left: 0, right: 300, width: 300, top, bottom: top + height, height, toJSON: () => null }) as DOMRect;
        const column = this.closest<HTMLElement>('[data-toast-column]');
        if (this.hasAttribute('data-card-foot')) return at(ROOM, 60);
        if (!column || !this.hasAttribute('data-deploy-step')) return at(0, 0);
        return at([...column.querySelectorAll('[data-deploy-step]')].indexOf(this) * STEP - column.scrollTop, STEP);
    });
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const show = (steps: readonly Step[], bounded = true) => act(() => root.render(<div data-toast-column=""><DeployPlanCardView item={ITEM} plan={planOf(steps)} onAnswer={() => {}} typed={{}} onType={() => {}} manage onManage={() => {}} off={false} looking={false} bounded={bounded} /></div>));
const stays = () => host.querySelector('[data-deploy-answer]')!;
const count = () => stays().querySelector('[data-deploy-count]')?.textContent ?? null;
const scrollTo = (to: number) => act(() => { const part = host.querySelector('[data-toast-column]')!; part.scrollTop = to; part.dispatchEvent(new Event('scroll')); });

describe('what always stays in a notice', () => {
    it('says how many steps there are and how many more stand below, as the list is scrolled', () => {
        show(SEVEN);
        expect(count()).toBe('7 steps, 5 more below');
        scrollTo(80); expect(count()).toBe('7 steps, 3 more below');
        scrollTo(190); expect(count()).toBe('7 steps');
        scrollTo(0); expect(count()).toBe('7 steps, 5 more below');
    });
    it('names the one that destroys though it is the last of many, and each that costs or whose price nobody knows', () => {
        show(SEVEN);
        const words = stays().textContent!;
        for (const said of ['Destroys “orders-old”', 'Costs: “web”, “mail”', 'Price not known: “queue”']) expect(words).toContain(said);
        for (const none of ['MODE', 'REGION', 'worker']) expect(words).not.toContain(none);
    });
    it('keeps its lines while the list is scrolled, so no answer moves', () => {
        show(SEVEN);
        const lines = () => stays().querySelectorAll('p, span, button').length, was = lines();
        scrollTo(190);
        expect(lines()).toBe(was);
    });
    it('CONTROL: one step has no count, for it is in view; and where nothing scrolls all of them are', () => {
        show(SEVEN.slice(0, 1)); expect([count(), stays().textContent!.includes('Costs:')]).toEqual([null, false]);
        show(SEVEN, false); expect([count(), stays().textContent!.includes('Costs:')]).toEqual([null, false]);
    });
});

it('a step costs when it may add to the bill; what nobody knows is not free', () => {
    expect([costs('7'), costs('0'), costs('-10'), costs('0', { how: 'rounded' }), costs(null, { usage: true }), costs('-3', { usage: true }), costs(null, { once: { amount: '5', currency: 'EUR' } }), open, costs('not a number')].map(stepCosts))
        .toEqual(['yes', null, null, 'yes', 'yes', 'yes', 'yes', 'not-known', 'not-known']);
});
