// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { SignalState } from '../src/core/deck.js';
import { Dashboard, type DashboardWaiting } from '../src/renderer/components/Dashboard.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { pressOn } from './helpers/typing.js';

/*
 * NOTHING ON THE DASHBOARD MOVES THE ROWS UNDER THE POINTER (Tynn #1266, left over from #1250): "1 message between agents, not
 * read yet" was a bar of its own over the table. It came and went by itself, and every row went 43 px down and up with it, so
 * a press could land on something else. It stands in the tabs' row now, which is there anyway and has one height.
 *
 * happy-dom lays nothing out: here is what the page is MADE of. The positions themselves are measured in the real app, by the
 * `dashboard-table` row (scripts/dashboard-table-cdp.mjs, its .10 checks).
 */
registerAppIcons();
const QUIET: SignalState = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false };
const ROWS = [{ id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'orbitapi', fidelity: 'declared', state: 'waiting', duration: '1m', ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: 0, commsAgeSeconds: null, contextUsed: null, contextSize: null } as unknown as AgentRow];
const waiting = (signals: Partial<SignalState>): DashboardWaiting => ({ items: [], signals: { ...QUIET, ...signals }, answering: null, onAnswer: () => {}, onOpenItem: () => {} });

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
let went: string[];
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; went = []; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const draw = (signals: Partial<SignalState>): void => act(() => root.render(<Dashboard rows={ROWS} workspaces={[{ id: 'orbitapi', path: '/w/orbit-api', name: 'orbit-api' }]} onOpenAgent={() => {}} onAddAgent={() => {}} onNavigate={(r) => went.push(r)} waiting={waiting(signals)} />));
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
/** What the page is stacked from, top to bottom: each block with the classes that size it. */
const blocks = () => [...$('[data-surface="dashboard"]')!.children].map((el) => el.className);
const mail = () => $('[data-signal="mail"]');

describe('choosing a tab moves none of them (Tynn #1555)', () => {
    it('each name keeps the room of its heavier letters, chosen or not', () => {
        draw({});
        const names = [...document.querySelectorAll<HTMLElement>('[data-dashboard-tab] [data-tab-name]')];
        expect(names.map((e) => e.dataset.tabName)).toEqual(names.map((e) => e.textContent));
        expect(names.map((e) => e.textContent)).toEqual(expect.arrayContaining(['Agents', 'Activity']));
        for (const e of names) expect(e.className.split(' ')).toEqual(expect.arrayContaining(['inline-grid', 'after:font-medium', 'after:invisible', 'after:content-[attr(data-tab-name)]']));
    });
});

describe('the chosen tab is whole in view where the tabs are wider than their bar (Tynn #1555)', () => {
    /** The bar shows 100 px; `at` is where the chosen tab starts and ends in it before any scroll. */
    const laidOut = (at: readonly [number, number]) => {
        const bar = $('[data-dashboard-tabs]')!, box = (left: number, right: number) => ({ left, right }) as DOMRect;
        bar.getBoundingClientRect = () => box(0, 100);
        $('[data-dashboard-tab="activity"]')!.getBoundingClientRect = () => box(at[0] - bar.scrollLeft, at[1] - bar.scrollLeft);
        return bar;
    };
    it('a bar that scrolls shows no scroll bar: one would come under the tabs and lift them (the page gives every box a thin one)', () => {
        draw({ uncollectedMail: 1 });
        for (const box of [$('[data-dashboard-tabs]')!, $('[data-signal-strip]')!]) expect(box.className.split(' ')).toContain('[scrollbar-width:none]!');
    });
    it('when it is chosen, after a press elsewhere, and after a jump; a press in the bar leaves the bar to the person', () => {
        draw({ uncollectedMail: 1 });
        const bar = laidOut([80, 160]);
        pressOn($('[data-dashboard-tab="activity"]'));
        expect($('[data-dashboard-tab="activity"]')!.dataset.selected).toBe('true');
        expect(bar.scrollLeft).toBe(60);
        const away = () => { bar.scrollLeft = 0; };
        const press = (el: Element) => el.dispatchEvent(new Event('pointerdown', { bubbles: true }));
        away(); press($('[data-dashboard-tab="agents"]')!);
        expect(bar.scrollLeft).toBe(0);
        press($('[data-dashboard-table]') ?? document.body);
        expect(bar.scrollLeft).toBe(60);
        away(); window.dispatchEvent(new Event('hashchange'));
        expect(bar.scrollLeft).toBe(60);
        // Past it on the other side: back to its beginning.
        bar.scrollLeft = 120; press(document.body);
        expect(bar.scrollLeft).toBe(80);
    });
});

describe('the "not read yet" line keeps its room', () => {
    it('coming and going, it puts no block over the table and takes none away', () => {
        draw({});
        const before = blocks();
        expect(before.length).toBeGreaterThan(2);
        draw({ uncollectedMail: 1 });
        expect(mail()).not.toBeNull();
        expect(blocks()).toEqual(before);
        draw({ uncollectedMail: 3, flowsRunning: 2, githubBlocked: true, osAgentWorking: true });
        expect(document.querySelectorAll('[data-signal]')).toHaveLength(4);
        expect(blocks()).toEqual(before);
        draw({});
        expect(mail()).toBeNull();
        expect(blocks()).toEqual(before);
    });

    it('it is in the tabs’ row, which has one height, and is not one of the tabs', () => {
        draw({ uncollectedMail: 1 });
        const row = mail()!.closest('[data-dashboard-top]')!;
        expect(row).not.toBeNull();
        expect(row.querySelector('[data-dashboard-tab="agents"]')).not.toBeNull();
        expect(row.className.split(' ')).toEqual(expect.arrayContaining(['h-[38px]', 'shrink-0']));
        expect(row.className).not.toContain('flex-wrap');
        expect($('[data-signal-strip]')!.className).not.toContain('flex-wrap');
        expect(mail()!.closest('[role="tablist"]')).toBeNull();
    });

    it('it says the whole line, also where a narrow Dashboard shows only its count, and still opens the messages', () => {
        draw({ uncollectedMail: 3 });
        const words = '3 messages between agents, not read yet';
        expect([mail()!.title, mail()!.getAttribute('aria-label')]).toEqual([words, words]);
        expect(mail()!.querySelector('[data-signal-words]')?.textContent).toBe(words);
        expect(mail()!.querySelector('[data-signal-count]')?.textContent).toBe('3');
        pressOn(mail());
        expect(went).toEqual(['genie://dashboard?inbox=']);
    });

    it('CONTROL: with nothing true there is no strip at all', () => {
        draw({});
        expect($('[data-signal-strip]')).toBeNull();
    });
});
