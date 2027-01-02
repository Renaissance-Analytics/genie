// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hiddenTabs, stateWords, worstState } from '../src/core/hidden-tabs.js';
import { WorkspaceTabs } from '../src/renderer/components/WorkspaceTabs.js';

/**
 * TABS THAT DO NOT FIT ARE SAID, AND REACHED BY A CLICK (Tynn #1306), AND NONE IS CUT (Tynn #1664): a tab stands whole in the strip, or by
 * name in the list at its end. The drawn strip is measured in the real app (scripts/calm-bar-cdp.mjs).
 */
describe('which tabs are not drawn', () => {
    const tabs = (...widths: number[]) => widths.map((width, i) => ({ value: `t${i}`, width }));

    it('none while they fit, with nothing kept for a button that is not there', () => {
        expect(hiddenTabs(200, 40, tabs(100, 100), 't0')).toEqual([]);
        expect(hiddenTabs(200, 40, tabs(100.4, 100.4), 't0')).toEqual([]);
    });

    it('taken from the end, so the first keep their place, and room is kept for the button', () => {
        expect(hiddenTabs(300, 40, tabs(100, 100, 100, 100), 't0')).toEqual(['t2', 't3']);
    });

    it('never the one that is on screen: another one from the end goes for it', () => {
        expect(hiddenTabs(300, 40, tabs(100, 100, 100, 100), 't3')).toEqual(['t1', 't2']);
        // Wider than the strip, it is still the one that is drawn.
        expect(hiddenTabs(80, 40, tabs(100, 100), 't1')).toEqual(['t0']);
    });

    it('none after the first that has no room, though a smaller one would fit: their order holds', () => {
        expect(hiddenTabs(200, 40, tabs(50, 150, 30), 't0')).toEqual(['t1', 't2']);
    });

    it('a view that is no tab of the strip takes no room', () => {
        expect(hiddenTabs(200, 40, tabs(100, 100, 100), 'elsewhere')).toEqual(['t1', 't2']);
        expect(hiddenTabs(0, 40, [], null)).toEqual([]);
    });

    it('a state is said in words', () => {
        expect(['waiting', 'working', 'broken', 'idle', 'stopped'].map(stateWords)).toEqual(['waits for you', 'works', 'broken', 'idle', 'not running']);
    });

    it('what most needs the person among them: broken, then waiting, then working', () => {
        expect(worstState(['idle', 'working', 'waiting', 'broken'])).toBe('broken');
        expect(worstState(['working', undefined, 'waiting'])).toBe('waiting');
        expect(worstState(['idle', 'working'])).toBe('working');
        expect(worstState(['idle', undefined])).toBeNull();
    });
});

describe('the strip', () => {
    const box = Element.prototype.getBoundingClientRect;
    let host: HTMLDivElement, root: Root, went: string[], room: number;
    const AGENTS = ['release-manager', 'docs-writer', 'api-reviewer', 'test-runner'].map((name, i) => ({ id: `a${i}`, name, state: i === 2 ? 'waiting' : 'idle' }));
    beforeEach(() => {
        went = []; room = 358;
        host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
        // Every tab is 100 px wide, and the button takes 58 of the strip.
        Element.prototype.getBoundingClientRect = function (this: Element) {
            const width = this.matches('[data-bar-tabs]') ? room : this.matches('[data-workspace-tab]') ? 100 : 0;
            return { left: 0, right: width, width, top: 0, bottom: 31, height: 31, x: 0, y: 0, toJSON: () => null } as DOMRect;
        };
    });
    afterEach(() => { act(() => root.unmount()); host.remove(); Element.prototype.getBoundingClientRect = box; });
    const draw = (on = 'a0') => act(() => root.render(<WorkspaceTabs designed={{ tabs: [] }} agents={AGENTS} current={{ kind: 'agent', id: on }} canDesign hasSettings onView={(v) => went.push(v)} onAdd={() => went.push('add')} onOpenAgent={(id) => went.push(`agent:${id}`)} />));
    const button = () => host.querySelector<HTMLButtonElement>('[data-action="more-tabs"]');
    const open = () => act(() => { button()!.click(); });
    const listed = () => [...document.querySelectorAll<HTMLElement>('[data-hidden-tab]')];
    const inTheStrip = () => [...host.querySelectorAll('[data-workspace-tab]:not([data-not-drawn])')].map((el) => el.getAttribute('data-workspace-tab'));

    it('another tab starts with its bar in view; a change that is none moves nothing', () => {
        const before = Element.prototype.scrollIntoView, shown: Element[] = [];
        Element.prototype.scrollIntoView = function (this: Element) { shown.push(this); };
        try {
            draw(); shown.length = 0;
            draw(); expect(shown, 'CONTROL').toHaveLength(0);
            draw('a1');
            expect(shown).toEqual([host.querySelector('[data-workspace-tabs]')]);
        } finally { Element.prototype.scrollIntoView = before; }
    });

    it('with room for all there is no button', () => {
        room = 2_000;
        draw();
        expect(inTheStrip()).toHaveLength(11);
        expect(button()).toBeNull();
    });

    it('draws the first tabs and the one on screen, and every other one is in the list', () => {
        draw();
        expect(inTheStrip()).toEqual(['home', 'files', 'agent:a0']);
        open();
        expect(listed().map((el) => el.getAttribute('data-hidden-tab'))).toEqual(['artboard', 'agent:a1', 'agent:a2', 'agent:a3', 'deployment', 'compliance', 'add', 'settings']);
    });

    it('one picked from the list takes its place in the strip', () => {
        draw(); draw('a3');
        expect(inTheStrip()).toEqual(['home', 'files', 'agent:a3']);
    });

    it('says how many there are, and what its dot means', () => {
        draw();
        expect(button()?.getAttribute('aria-label')).toBe('8 more tabs. The dot: one of them waits for you');
        expect(button()?.textContent).toBe('+8');
        expect(button()?.querySelector('[data-hidden-state="waiting"]')).not.toBeNull();
    });

    it('lists each by its name, an agent with what its dot means', () => {
        draw(); open();
        expect(listed().map((el) => el.textContent)).toEqual(['ArtBoard', 'docs-writeridle', 'api-reviewerwaits for you', 'test-runneridle', 'Deployment', 'Compliance', 'New tab', 'Settings']);
        expect(host.querySelector('[data-workspace-tab="agent:a2"]')!.getAttribute('title')).toBe('api-reviewer · waits for you');
    });

    it('a click opens it', () => {
        for (const value of ['settings', 'agent:a3', 'add']) {
            draw(); open();
            act(() => { listed().find((el) => el.getAttribute('data-hidden-tab') === value)!.click(); });
            expect(went.at(-1)).toBe(value);
        }
    });

    it('the arrow keys take the focus along to a tab that was not drawn', () => {
        draw();
        const from = host.querySelector<HTMLElement>('[data-workspace-tab="agent:a0"]')!;
        from.focus();
        act(() => { from.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); });
        expect(went).toEqual(['agent:a1']);
        host.querySelector<HTMLElement>('[data-workspace-tab="home"]')!.focus();
        draw('a1');
        expect(document.activeElement?.getAttribute('data-workspace-tab')).toBe('agent:a1');
    });

    it('and to a tab that is made anew with the page of its agent; a click before it takes no focus along', () => {
        const anew = (key: string, press: 'keydown' | 'pointerdown') => {
            draw();
            const from = host.querySelector<HTMLElement>('[data-workspace-tab="agent:a0"]')!;
            from.focus();
            act(() => { from.dispatchEvent(press === 'keydown' ? new KeyboardEvent(press, { key, bubbles: true }) : new Event(press, { bubbles: true })); });
            act(() => root.render(null));
            expect(document.activeElement).toBe(document.body);
            draw('a1');
            return document.activeElement?.getAttribute('data-workspace-tab') ?? null;
        };
        expect(anew('ArrowRight', 'keydown')).toBe('agent:a1');
        act(() => root.render(null));
        expect(anew('', 'pointerdown')).toBeNull();
    });
});
