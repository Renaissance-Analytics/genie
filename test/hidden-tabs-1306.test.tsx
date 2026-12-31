// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hiddenTabs, worstState } from '../src/core/hidden-tabs.js';
import { WorkspaceTabs } from '../src/renderer/components/WorkspaceTabs.js';

/**
 * TABS THAT DO NOT FIT ARE SAID, AND REACHED BY A CLICK (Tynn #1306). The strip scrolls, and nothing showed that there is more: at
 * 1440 px a workspace's Settings was out of view, and with more agents several of them. The drawn strip is measured in the real
 * app (scripts/narrow-words-cdp.mjs tabs).
 */
describe('which tabs are out of view', () => {
    const tabs = (...widths: number[]) => { let at = 100; return widths.map((w, i) => ({ value: `t${i}`, left: at, right: (at += w) })); };

    it('none while they fit the strip’s place, with the button’s place counted in: it never hides a tab it is not needed for', () => {
        expect(hiddenTabs({ left: 100, right: 300 }, { left: 100, right: 300 }, tabs(100, 100))).toEqual([]);
        // The button is still drawn and takes 40 px of it: without it all fit, so it goes.
        expect(hiddenTabs({ left: 100, right: 300 }, { left: 100, right: 260 }, tabs(100, 100))).toEqual([]);
    });

    it('those cut at either end, also one of which only a part is seen', () => {
        expect(hiddenTabs({ left: 100, right: 300 }, { left: 100, right: 260 }, tabs(100, 100, 100))).toEqual(['t1', 't2']);
        const scrolled = tabs(100, 100, 100).map((t) => ({ ...t, left: t.left - 100, right: t.right - 100 }));
        expect(hiddenTabs({ left: 100, right: 300 }, { left: 100, right: 260 }, scrolled)).toEqual(['t0', 't2']);
    });

    it('a hair over the edge is in view', () => {
        expect(hiddenTabs({ left: 100, right: 300 }, { left: 100, right: 300.4 }, tabs(100.5, 100.5, 100))).toEqual(['t2']);
    });

    it('nothing measured hides nothing', () => {
        expect(hiddenTabs({ left: 0, right: 0 }, { left: 0, right: 0 }, [])).toEqual([]);
    });

    it('what most needs the person among them: broken, then waiting, then working', () => {
        expect(worstState(['idle', 'working', 'waiting', 'broken'])).toBe('broken');
        expect(worstState(['working', undefined, 'waiting'])).toBe('waiting');
        expect(worstState(['idle', 'working'])).toBe('working');
        expect(worstState(['idle', undefined])).toBeNull();
    });
});

describe('the strip', () => {
    const box = Element.prototype.getBoundingClientRect, scroll = Element.prototype.scrollIntoView;
    let host: HTMLDivElement, root: Root, went: string[], shown: Array<string | null>, room: number;
    const AGENTS = ['release-manager', 'docs-writer', 'api-reviewer', 'test-runner'].map((name, i) => ({ id: `a${i}`, name, state: i === 2 ? 'waiting' : 'idle' }));
    beforeEach(() => {
        went = []; shown = []; room = 300;
        host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
        // Every tab is 100 px wide; the strip has `room`, 40 of it the button's once it is drawn.
        Element.prototype.getBoundingClientRect = function (this: Element) {
            const at = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 31, height: 31, x: left, y: 0, toJSON: () => null }) as DOMRect;
            if (this.matches('[data-bar-tabs]')) return at(0, room);
            if (this.matches('[role="tablist"]')) return at(0, host.querySelector('[data-action="more-tabs"]') ? room - 40 : room);
            const i = [...host.querySelectorAll('[data-workspace-tab]')].indexOf(this);
            return i < 0 ? at(0, 0) : at(i * 100, 100);
        };
        Element.prototype.scrollIntoView = function (this: Element) { shown.push(this.getAttribute('data-workspace-tab')); };
    });
    afterEach(() => { act(() => root.unmount()); host.remove(); Element.prototype.getBoundingClientRect = box; Element.prototype.scrollIntoView = scroll; });
    const draw = () => act(() => root.render(<WorkspaceTabs designed={{ tabs: [] }} agents={AGENTS} current={{ kind: 'agent', id: 'a0' }} canDesign hasSettings onView={(v) => went.push(v)} onAdd={() => went.push('add')} onOpenAgent={(id) => went.push(`agent:${id}`)} />));
    const button = () => host.querySelector<HTMLButtonElement>('[data-action="more-tabs"]');
    const open = () => act(() => { button()!.click(); });
    const listed = () => [...document.querySelectorAll<HTMLElement>('[data-hidden-tab]')];

    it('with room for all there is no button', () => {
        room = 2_000;
        draw();
        expect(host.querySelectorAll('[data-workspace-tab]').length).toBe(11);
        expect(button()).toBeNull();
    });

    it('says how many there are, and that one of them waits', () => {
        draw();
        // home and files are in view; artboard, four agents, deployment, compliance, + and Settings are not.
        expect(button()?.getAttribute('aria-label')).toBe('9 more tabs, one is waiting');
        expect(button()?.textContent).toContain('9');
        expect(button()?.querySelector('[data-hidden-state="waiting"]')).not.toBeNull();
    });

    it('lists each by its name, an agent with its state, in the strip’s order', () => {
        draw(); open();
        expect(listed().map((el) => el.getAttribute('data-hidden-tab'))).toEqual(['artboard', 'agent:a0', 'agent:a1', 'agent:a2', 'agent:a3', 'deployment', 'compliance', 'add', 'settings']);
        expect(listed().map((el) => el.textContent)).toEqual(['ArtBoard', 'release-manageridle', 'docs-writeridle', 'api-reviewerwaiting', 'test-runneridle', 'Deployment', 'Compliance', 'New tab', 'Settings']);
    });

    it('a click opens it, and brings it into view', () => {
        for (const [value, to] of [['settings', 'settings'], ['agent:a3', 'agent:a3'], ['add', 'add']] as const) {
            draw(); open(); shown = [];
            act(() => { listed().find((el) => el.getAttribute('data-hidden-tab') === value)!.click(); });
            expect(went.at(-1)).toBe(to);
            expect(shown).toContain(value);
        }
    });

    it('the tab on screen is brought into view whole, not by its end', () => {
        draw();
        expect(shown).toEqual(['agent:a0']);
    });
});
