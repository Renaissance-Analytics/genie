// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountView, ProviderAccountsView } from '../src/core/accounts-view.js';
import type { WindowReading } from '../src/core/headroom.js';
import { USAGE_FAILURE } from '../src/core/usage-failure.js';
import { RateLimitPills } from '../src/renderer/components/Dashboard.js';

/**
 * THE ACCOUNTS PANEL STANDS STILL WHILE IT READS (Tynn #1738). The usage of an account arrived in the open panel, and Switch went from under
 * the mouse. jsdom lays nothing out: a window is taken as 30 px high here, a line as 20. The real app is measured in scripts/panel-notices-cdp.mjs.
 */
const NOW = new Date(2026, 11, 31, 9, 30).getTime(), HOUR = 3_600_000;
const ACTIVE = `account_${'a'.repeat(32)}`, OTHER = `account_${'b'.repeat(32)}`;
const NAMES = ['5h', '7d', '7d opus', '7d sonnet'];
const windows = (n: number): WindowReading[] => NAMES.slice(0, n).map((window, i) => ({ refreshed: false, window, leftPct: 90 - 10 * i, over: false, resetsAtMs: NOW + (i + 3) * HOUR }));
const account = (id: string, n: number, over: Partial<AccountView> = {}): AccountView => ({
    id, provider: 'claude', label: 'Riverside Print Works, orders', email: `${id === ACTIVE ? 'day' : 'night'}@example.invalid`, plan: null, active: id === ACTIVE, windows: windows(n), read: n > 0, ...over,
} as AccountView);

describe('the accounts panel while usage is read', () => {
    const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
    let host: HTMLDivElement, root: Root, mouse = false, key: string | null = null;
    beforeEach(() => {
        g.IS_REACT_ACT_ENVIRONMENT = true; mouse = true; key = null;
        // jsdom knows no mouse, and no difference between a focus by the mouse and one by the keyboard.
        const matches = Element.prototype.matches, find = Element.prototype.querySelector;
        vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, s: string) { return s === ':hover' ? mouse : matches.call(this, s); });
        vi.spyOn(Element.prototype, 'querySelector').mockImplementation(function (this: Element, s: string) { return s.endsWith(':focus-visible') ? (key === null ? null : find.call(this, key)) : find.call(this, s); });
        vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) { return Math.max(20, 30 * this.querySelectorAll('[data-account-window]').length); });
        host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
    });
    afterEach(() => { act(() => root.unmount()); vi.restoreAllMocks(); document.body.innerHTML = ''; });
    const draw = (...accounts: AccountView[]) => act(() => root.render(<RateLimitPills limits={{}} accounts={{ providers: [{ provider: 'claude', accounts } as unknown as ProviderAccountsView], offers: [] }} now={NOW} />));
    const open = () => act(() => { host.querySelector('[data-account-chip="claude"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
    const panel = () => document.querySelector('[data-account-popover="claude"]') as HTMLElement;
    const card = (id: string) => panel().querySelector(`[data-account="${id}"]`) as HTMLElement;
    const figures = (id: string) => {
        const box = card(id).querySelector('[data-held-still]') as HTMLElement;
        return { high: box.style.height, line: box.querySelector('[data-held-line]')?.textContent ?? null, seen: !box.firstElementChild!.classList.contains('invisible') };
    };

    for (const id of [ACTIVE, OTHER]) for (const was of [0, 1, 2, 3, 4]) for (const n of [0, 1, 2, 3, 4]) {
        it(`${id === ACTIVE ? 'the signed-in account' : 'another account'}: ${was} windows when it is opened, then ${n}`, () => {
            const high = (count: number) => Math.max(20, 30 * count);
            draw(account(ACTIVE, was), account(OTHER, was)); open();
            const before = figures(id);
            expect(before).toEqual({ high: `${high(was)}px`, line: null, seen: true });
            draw(account(ACTIVE, n), account(OTHER, n));
            const taller = high(n) > high(was);
            expect(figures(id)).toEqual({ high: before.high, seen: !taller, line: taller ? NAMES.slice(0, n).map((w, i) => `${w} ${10 + 10 * i}% used`).reverse().join(' · ') : null });
            // The mouse leaves the panel: all of it stands.
            mouse = false; act(() => { panel().dispatchEvent(new Event('pointerleave')); });
            expect(figures(id)).toEqual({ high: `${high(n)}px`, line: null, seen: true });
        });
    }

    it('the one line says the tightest window first, so a limit that is used up is never what is cut off; one without a figure comes last', () => {
        const said = [
            { unknown: true, window: '5h' }, { refreshed: false, window: '7d', leftPct: 90, over: false, resetsAtMs: NOW + 3 * HOUR }, { refreshed: true, window: '7d opus' },
            { refreshed: false, window: '7d sonnet', leftPct: 0, over: false, out: true, resetsAtMs: NOW + 4 * HOUR },
        ] as unknown as AccountView['windows'];
        draw(account(ACTIVE, 1), account(OTHER, 1)); open(); draw(account(ACTIVE, 4, { windows: said }), account(OTHER, 4, { windows: said }));
        for (const id of [ACTIVE, OTHER]) expect(figures(id).line).toBe('7d sonnet out · 7d 10% used · 5h unknown · 7d opus refreshed');
    });

    it('with the mouse elsewhere, and the keyboard too, the bars come at once', () => {
        mouse = false; draw(account(ACTIVE, 0), account(OTHER, 0)); open();
        for (const n of [1, 2, 3, 4]) {
            draw(account(ACTIVE, n), account(OTHER, n));
            for (const id of [ACTIVE, OTHER]) expect(figures(id)).toEqual({ high: `${30 * n}px`, line: null, seen: true });
        }
    });

    it('with the keyboard on Switch the button stays, and the bars come once the keyboard goes on; no mouse is needed', () => {
        mouse = false; draw(account(ACTIVE, 0), account(OTHER, 0)); open();
        key = `[data-account="${OTHER}"] [data-action="account-switch"]`;
        const button = panel().querySelector(key) as HTMLElement;
        act(() => { button.focus(); }); draw(account(ACTIVE, 4), account(OTHER, 4));
        for (const id of [ACTIVE, OTHER]) expect(figures(id)).toMatchObject({ high: '20px', seen: false });
        expect(document.activeElement).toBe(button);
        act(() => { button.blur(); });
        for (const id of [ACTIVE, OTHER]) expect(figures(id)).toEqual({ high: '120px', line: null, seen: true });
    });

    it('the mouse in the panel holds it, whatever the keyboard does', () => {
        draw(account(ACTIVE, 0), account(OTHER, 0)); open(); draw(account(ACTIVE, 4), account(OTHER, 4));
        act(() => { (card(OTHER).querySelector('[data-action="account-switch"]') as HTMLElement).focus(); });
        expect(figures(OTHER)).toMatchObject({ high: '20px', seen: false });
    });

    it('what has no place there gives the list no scroll bar: it is cut off', () => {
        draw(account(ACTIVE, 0), account(OTHER, 0)); open(); draw(account(ACTIVE, 4), account(OTHER, 4));
        for (const id of [ACTIVE, OTHER]) expect(card(id).querySelector('[data-held-still]')!.classList.contains('overflow-clip')).toBe(true);
    });

    it('a scroll bar that makes the card narrower is no news: what was held stays held', () => {
        let wide = 200;
        vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => wide);
        draw(account(ACTIVE, 0), account(OTHER, 0)); open(); draw(account(ACTIVE, 3), account(OTHER, 3));
        wide = 185; draw(account(ACTIVE, 4), account(OTHER, 4));
        for (const id of [ACTIVE, OTHER]) expect(figures(id)).toMatchObject({ high: '20px', seen: false });
    });

    it('in a window of another size everything is measured again', () => {
        draw(account(ACTIVE, 0), account(OTHER, 0)); open(); draw(account(ACTIVE, 3), account(OTHER, 3));
        expect(figures(OTHER).seen).toBe(false);
        act(() => { window.dispatchEvent(new Event('resize')); });
        expect(figures(OTHER)).toEqual({ high: '90px', line: null, seen: true });
    });

    it('two accounts with alike names are told apart by their address', () => {
        draw(account(ACTIVE, 1), account(OTHER, 1)); open();
        const address = card(OTHER).querySelector('[data-account-email]')!;
        expect([address.textContent, address.getAttribute('title')]).toEqual(['night@example.invalid', 'night@example.invalid']);
    });

    it('that its sign-in is on another account now is said once, on the line that says why', () => {
        const live = { signedIn: false, elsewhere: true, check: { state: 'signedOut', differences: [] } } as unknown as AccountView['live'];
        const failed = { state: 'failed', code: USAGE_FAILURE.homeOtherAccount, reason: 'another account' } as AccountView['usage'];
        const summary = () => [...card(OTHER).querySelectorAll('summary, [data-account-live]')].map((e) => e.textContent).filter((t) => t!.includes('On another account'));
        draw(account(ACTIVE, 1), account(OTHER, 1, { live, usage: failed } as Partial<AccountView>)); open();
        expect(summary()).toEqual(['On another accountWhy']);
        draw(account(ACTIVE, 1), account(OTHER, 1, { live } as Partial<AccountView>));
        expect(summary()).toEqual(['On another account now']);
    });
});
