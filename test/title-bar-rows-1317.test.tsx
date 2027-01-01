// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { accountsView } from '../src/core/accounts-view.js';
import { TITLE_BAR_HEIGHT } from '../src/core/window.js';
import { previewFullClass } from '../src/core/preview-full.js';
import { LESS } from '../src/renderer/components/title-less.js';
import { TitleBar, type TitleBarProps } from '../src/renderer/components/TitleBar.js';

/**
 * THE TITLE BAR ON ONE ROW OR TWO (Tynn #1317), drawn. Here every part says how wide it is; how it is drawn in a real window, and
 * that a window moves by both rows, is scripts/title-bar-cdp.mjs. How many rows is the window's width alone, and none ever breaks
 * (Tynn #1643). Names are fixtures.
 */
let host: HTMLDivElement; let root: Root; let window_: number; /** How wide the right end is with each of its steps. */ let ends: (tight: string) => number; let words: Record<string, number>;
const NO_DRAG = '[-webkit-app-region:no-drag]';
const widthOf = (el: Element): number => {
    if (el.hasAttribute('data-title-bar')) return window_;
    const mine = Object.entries(words).find(([name]) => el.hasAttribute(name));
    return mine ? mine[1] : 0;
};
const kept = { rect: HTMLElement.prototype.getBoundingClientRect, scroll: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth'), client: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth') };
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    window_ = 1440; ends = () => 180;
    words = { 'data-title-mark': 18, 'data-title-word': 37, 'data-running-version': 82, 'data-title-icons': 232, 'data-title-workspace': 80, 'data-flow-pills': 0, 'data-route': 200, 'data-title-spacer': 100, 'data-title-end': 180 };
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) { const width = widthOf(this); return { x: 0, y: 0, top: 0, left: 0, right: width, bottom: 36, width, height: this.hasAttribute('data-title-bar') ? (this.hasAttribute('data-title-second') ? 67 : 36) : 20, toJSON: () => ({}) } as DOMRect; };
    Object.defineProperty(Element.prototype, 'scrollWidth', { configurable: true, get(this: Element) { return this.hasAttribute('data-title-end') ? ends(this.getAttribute('data-tight') ?? '') : widthOf(this); } });
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get(this: HTMLElement) { return widthOf(this); } });
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => {
    act(() => root.unmount()); host.remove();
    HTMLElement.prototype.getBoundingClientRect = kept.rect;
    if (kept.scroll) Object.defineProperty(Element.prototype, 'scrollWidth', kept.scroll); else delete (Element.prototype as { scrollWidth?: number }).scrollWidth;
    if (kept.client) Object.defineProperty(HTMLElement.prototype, 'clientWidth', kept.client); else delete (HTMLElement.prototype as unknown as { clientWidth?: number }).clientWidth;
});
const draw = (over: Partial<TitleBarProps> = {}): void => act(() => root.render(
    <TitleBar route="genie://settings" version="2.0.0-beta.70" workstation={{ name: 'station', healthy: true }} workspace={{ name: 'shop.example', color: '#3b82f6' }} controlsInset={138} platform="generic"
        onNavigate={() => {}} onOpenPalette={() => {}} onOpenWhatsNew={() => {}} inbox={{ unread: 3, open: false, onToggle: () => {} }}
        {...over} />));
/** The same window, on another machine. */
const AWAY: Partial<TitleBarProps> = { remote: { host: 'studio', driver: null, driving: true, locked: false, onDisconnect: () => {} } };
const bar = () => host.querySelector<HTMLElement>('[data-title-bar]')!;
const q = (s: string) => host.querySelector<HTMLElement>(s)!;
/** Not drawn, not pressed and not read out, though still there to be measured. */
const away = (s: string): boolean => /\binvisible\b/.test(q(s).className) && /\babsolute\b/.test(q(s).className);
const height = () => document.documentElement.style.getPropertyValue('--title-bar-height');

describe('one row or two', () => {
    it('one in a wide window: the room for the window’s own buttons is kept at its end', () => {
        draw();
        expect(bar().hasAttribute('data-title-second')).toBe(false);
        expect(bar().style.paddingRight).toBe('calc(138px + 10px)');
        expect(host.querySelector('[data-title-break]')).toBeNull();
        expect([away('[data-running-version]'), away('[data-route]'), away('[data-title-word]')]).toEqual([false, false, false]);
    });

    it('two in a narrow one: the right end begins the second row, which has the whole width', () => {
        window_ = 700; draw();
        expect(bar().getAttribute('data-title-second')).toBe('end');
        expect(bar().style.paddingRight).toBe('10px');
        expect(q('[data-title-break]').nextElementSibling).toBe(q('[data-title-end]'));
        // The first row still leaves the window's own buttons free.
        expect(q('[data-title-place]').style.marginRight).toBe('138px');
    });

    it('in a window on another machine the second row is the right end’s alone, from a wider window on, and a flow takes nothing from it (Tynn #1737)', () => {
        for (const width of [1160, 1024, 480]) {
            window_ = width; draw(AWAY);
            expect(bar().getAttribute('data-title-second'), `${width}`).toBe('end');
            expect(q('[data-title-break]').nextElementSibling).toBe(q('[data-title-end]'));
            expect(q('[data-title-end]').querySelector('[data-remote-badge]')).not.toBeNull();
        }
        window_ = 1280; draw(AWAY);
        expect(bar().hasAttribute('data-title-second')).toBe(false);
        window_ = 1440; draw(AWAY);
        expect(bar().hasAttribute('data-title-second')).toBe(false);
        const place = q('[data-title-place]').style.minWidth;
        words['data-flow-pills'] = 130; draw({ ...AWAY, route: 'genie://settings/2' });
        expect(q('[data-title-place]').style.minWidth).toBe(place);
    });

    it('in the smallest window the names go down as well, and every icon stays with its mark', () => {
        window_ = 480; draw();
        expect(bar().getAttribute('data-title-second')).toBe('place');
        expect(q('[data-title-break]').nextElementSibling).toBe(q('[data-title-place]'));
        expect(host.querySelectorAll('[data-title-icons] [data-feature]')).toHaveLength(4);
        expect(q('[data-inbox-badge]').textContent).toBe('3');
        expect(q('[data-title-workspace]').textContent).toBe('shop.example');
        expect(q('[data-workstation-health]').textContent).toBe('station');
    });

    it('the room inside the mark’s own button counts too: where the names do not fit beside the icons by those pixels, they go down', () => {
        const css = document.head.appendChild(document.createElement('style'));
        css.textContent = '[data-nav="genie://dashboard"] { padding-left: 8px; padding-right: 8px }';
        try {
            // As drawn in a real window: 10 + (8 + 18 + 8) + 12 + 51 + 232 + 12 + 130 + 10, and one for the rounding.
            words['data-title-word'] = 36;
            window_ = 492; draw({ controlsInset: 0 });
            expect(bar().getAttribute('data-title-second')).toBe('end');
            window_ = 480; draw({ controlsInset: 0, route: 'genie://settings/2' });
            expect(bar().getAttribute('data-title-second')).toBe('place');
        } finally { css.remove(); }
    });

    it('nothing that comes, goes or grows in it makes another row, and none of its rows breaks', () => {
        for (const width of [1440, 1100, 700, 480]) {
            window_ = width; words['data-title-end'] = 180; draw();
            const second = bar().getAttribute('data-title-second');
            for (const [end, workspace] of [[180, 900], [900, 80], [1_400, 900]] as const) {
                Object.assign(words, { 'data-title-end': end, 'data-title-workspace': workspace }); draw({ route: `genie://settings/${width}/${end}/${workspace}` });
                expect([bar().getAttribute('data-title-second'), away('[data-title-word]')], `${width}: ${end}, ${workspace}`).toEqual([second, false]);
            }
            for (const at of ['[data-title-place]', '[data-title-end]', '[data-remote-badge]', '[data-title-account-pills]', '[data-rate-limits]', '[data-accounts-chip-wrap]']) expect(host.querySelector(at)?.className.split(' ') ?? [], at).not.toContain('flex-wrap');
            expect(bar().className.split(' ').includes('flex-wrap'), 'only to begin its second row').toBe(second !== null);
        }
    });

    it('the right end has fewer words only while it has no room for all, one step after the other', () => {
        const tight = () => q('[data-title-end]').getAttribute('data-tight');
        draw(); expect(tight()).toBe('');
        ends = (t) => (t.includes('words') ? 180 : 400); draw({ route: 'genie://settings/2' });
        expect(tight()).toBe('names words');
        ends = () => 400; draw({ route: 'genie://settings/3' });
        expect(tight()).toBe('names words small figures');
        ends = () => 180; draw({ route: 'genie://settings/4' });
        expect(tight()).toBe('');
    });

    it('what would spill out at the left counts as no room too: the row is counted from its right end (Tynn #1737)', () => {
        const flat = HTMLElement.prototype.getBoundingClientRect;
        HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) { const r = flat.call(this); return this.parentElement?.hasAttribute('data-title-end') && !q('[data-title-end]').getAttribute('data-tight')!.includes('words') ? { ...r, left: -20, width: drawn } as DOMRect : r; };
        let drawn = 0;
        draw({ remote: { host: 'studio', driver: 'desk', driving: false, locked: false, onDisconnect: () => {} } });
        // Not drawn: it takes no room, wherever it is said to be.
        expect(q('[data-title-end]').getAttribute('data-tight')).toBe('');
        drawn = 40; draw({ route: 'genie://settings/5', remote: { host: 'studio', driver: 'desk', driving: false, locked: false, onDisconnect: () => {} } });
        expect(q('[data-title-end]').getAttribute('data-tight')).toBe('names words');
        for (const at of ['[data-title-end]', '[data-remote-badge]']) expect(q(at).className.split(' ')).toContain('justify-end');
    });

    it('what is left of the offer is its button, which does not shrink: the account’s name beside it is cut, not taken away', () => {
        expect(readFileSync('src/renderer/components/AccountsChip.tsx', 'utf8')).toMatch(/data-accounts-active-out=""[^>]*[$][{]LESS[.]kept[}]/);
        expect(LESS.kept).toBe('[[data-tight~=words]_&]:shrink-0');
    });

    it.each([[700, 'end'], [480, 'place']])('at %i the second row begins under the window’s own buttons: the first is as tall as they are', (width, second) => {
        window_ = width; draw();
        expect(bar().getAttribute('data-title-second')).toBe(second);
        // The icons never leave the first row, so what they are tall, the row is at least.
        expect(q('[data-title-icons]').style.minHeight).toBe(`${TITLE_BAR_HEIGHT}px`);
    });

    it('what gives way is out of sight and out of the way: the version, the address, the word', () => {
        window_ = 1100; words['data-route'] = 500; draw();
        expect([away('[data-running-version]'), away('[data-route]')]).toEqual([true, false]);
        window_ = 480; Object.assign(words, { 'data-route': 30, 'data-title-spacer': 0 }); draw({ route: 'genie://settings/2' });
        expect([away('[data-running-version]'), away('[data-route]'), away('[data-title-word]')]).toEqual([true, true, false]);
        window_ = 440; draw({ route: 'genie://settings/3' });
        expect(away('[data-title-word]')).toBe(true);
    });

    it('the same parts stay mounted when the rows change: an open menu is not closed by a resize', () => {
        draw(AWAY); const before = [q('[data-title-end]'), q('[data-remote-badge]'), q('[data-title-icons]')];
        window_ = 480; draw({ ...AWAY, route: 'genie://settings/2' });
        expect([q('[data-title-end]'), q('[data-remote-badge]'), q('[data-title-icons]')]).toEqual(before);
        expect(before.every((el) => host.contains(el))).toBe(true);
    });
});

describe('the names and the badge', () => {
    it('a name longer than its room is cut with all of it on hover, the visited machine’s as well; no button of the badge is', () => {
        window_ = 480; draw(AWAY);
        // So narrow a window has no room for the workspace's name beside the flows: it is not drawn rather than cut to nothing (Tynn #1737).
        expect(q('[data-title-workspace]')).toBeNull();
        for (const b of q('[data-remote-badge]').querySelectorAll('button')) expect(b.className.split(' '), b.outerHTML.slice(0, 90)).toContain('shrink-0');
        window_ = 720; draw(AWAY);
        for (const [at, name] of [['[data-title-workspace]', 'shop.example'], ['[data-workstation-health]', 'station']] as const) {
            expect(q(at).getAttribute('title')).toBe(name);
            expect(q(at).className.split(' ')).toContain('min-w-0');
            expect(q(at).className.split(' ')).not.toContain('shrink-0');
            expect(q(at).querySelector('.truncate')?.textContent).toBe(name);
        }
        const name = q('[data-remote-badge] .truncate');
        expect([name.textContent, name.title]).toEqual(['● REMOTE — studio', '● REMOTE — studio']);
        for (const b of q('[data-remote-badge]').querySelectorAll('button')) expect(b.className.split(' '), b.outerHTML.slice(0, 90)).toContain('shrink-0');
    });
});

describe('what the active account says beside its pill', () => {
    const A = `account_${'a'.repeat(32)}`, B = `account_${'b'.repeat(32)}`;
    const known = [A, B].map((id, i) => ({ id, provider: 'claude', label: `Account ${i + 1}`, identity: { email: null, plan: null }, configDir: `/g/${i}`, method: 'subscription' as const }));
    const words = 'Account 1 is out until Dec 3, 7:00 AM · Account 2 has room.';
    const accountPills: TitleBarProps['accountPills'] = {
        limits: {}, now: Date.parse('2026-12-02T09:00:00Z'), onAccountsAct: async () => ({ ok: true }),
        accounts: { providers: [{ ...accountsView(known, [], { claude: A }, {})[0]!, activeOut: { words, switchTo: { id: B, label: 'Account 2' } } }], offers: [] },
    };

    it('its sentence gives way and its button never does: the pill is no wider than the window', () => {
        window_ = 480; draw({ accountPills });
        expect(q('[data-accounts-active-out]').textContent).toContain(words);
        for (const at of ['[data-title-account-pills]', '[data-rate-limits]', '[data-accounts-chip-wrap]']) {
            expect(q(at).className.split(' '), at).toContain('min-w-0');
            expect(q(at).className.split(' '), at).not.toContain('shrink-0');
        }
        const sentence = q('[data-accounts-active-out] > .truncate');
        expect([sentence.textContent, sentence.getAttribute('title')]).toEqual([words, words]);
        let el: HTMLElement = q('[data-accounts-active-out] [data-action="switch-account"]');
        while (el.parentElement !== q('[data-accounts-active-out]')) el = el.parentElement!;
        expect(el.className.split(' ')).toContain('shrink-0');
    });
});

describe('both rows move the window', () => {
    it('the bar is the drag area, no row of it opts out, and each button does', () => {
        window_ = 480; draw();
        expect(bar().className).toContain('[-webkit-app-region:drag]');
        for (const at of ['[data-title-place]', '[data-title-end]', '[data-title-break]', '[data-title-icons]']) expect(q(at).className, at).not.toContain('app-region');
        for (const b of bar().querySelectorAll('button')) {
            let el: Element | null = b; while (el && el !== bar() && !el.className.toString().includes(NO_DRAG)) el = el.parentElement;
            expect(el, b.outerHTML.slice(0, 120)).not.toBe(bar());
        }
        draw(AWAY);
        expect(q('[data-remote-badge]').className).not.toContain('app-region');
    });
});

describe('what fills the window begins under the bar, however tall it is', () => {
    it('the bar says how tall it is, and a full preview begins there', () => {
        draw(); expect(height()).toBe('36px');
        window_ = 480; draw({ route: 'genie://settings/2' });
        expect(height()).toBe('67px');
        expect(previewFullClass('main').split(' ')).toContain('top-[var(--title-bar-height,2.25rem)]');
        act(() => root.render(null));
        expect(height()).toBe('');
    });
});
