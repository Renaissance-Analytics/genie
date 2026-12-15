// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DisplayPost } from '../src/core/artboard.js';
import { QuestionVisuals } from '../src/renderer/components/QuestionVisuals.js';

/**
 * PREVIOUS / NEXT IN A QUESTION VISUAL'S FULL SCREEN (Tynn #1102; the owner: "add prev/next buttons to the expanded image
 * previews in FTQ so I don't have to close and open one just to go to the next"). Full screen steps through the gallery in
 * its order — by the header's buttons or Left/Right — and stops at the ends. One visual has nothing to step to, so no
 * controls. Esc still restores.
 */
const img = (id: string, title: string): DisplayPost => ({ id, title, kind: 'image', createdAt: 'x', askVerdict: false, src: 'data:image/png;base64,iVBORw0KGgo=' });
const POSTS = [img('a', 'Mock A'), img('b', 'Mock B'), img('c', 'Mock C')];

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); document.body.innerHTML = ''; });

function open(posts: readonly DisplayPost[], initialFull: string) {
    act(() => root.render(<QuestionVisuals posts={posts} initialFull={initialFull} />));
}
const full = () => host.querySelector('[data-question-visual-full]');
const shownId = () => full()?.getAttribute('data-question-visual-full') ?? null;
const prev = () => host.querySelector<HTMLButtonElement>('[data-action="question-visual-prev"]');
const next = () => host.querySelector<HTMLButtonElement>('[data-action="question-visual-next"]');
const position = () => host.querySelector('[data-question-visual-position]')?.textContent?.trim() ?? null;
const click = (el: Element | null) => act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
function key(k: string, opts: KeyboardEventInit = {}, target: EventTarget = document.body) {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...opts });
    act(() => { target.dispatchEvent(e); });
    return e;
}

describe('full screen steps through the gallery', () => {
    it('Next and Previous step in gallery order, with the position "n of N"', () => {
        open(POSTS, 'a');
        expect(shownId()).toBe('a');
        expect(position()).toBe('1 of 3');
        expect(next()?.getAttribute('aria-label')).toBe('Next visual');
        expect(prev()?.getAttribute('aria-label')).toBe('Previous visual');
        click(next());
        expect(shownId()).toBe('b');
        expect(position()).toBe('2 of 3');
        click(next());
        expect(shownId()).toBe('c');
        click(prev());
        expect(shownId()).toBe('b');
        expect(position()).toBe('2 of 3');
    });

    it('stops at the ends: Previous is disabled on the first, Next on the last', () => {
        open(POSTS, 'a');
        expect(prev()?.disabled).toBe(true);
        expect(next()?.disabled).toBe(false);
        click(prev());
        expect(shownId()).toBe('a');
        // A fresh mount on the last (initialFull is only the first state).
        act(() => root.unmount());
        root = createRoot(host);
        open(POSTS, 'c');
        click(next());
        expect(shownId()).toBe('c');
        expect(next()?.disabled).toBe(true);
        expect(prev()?.disabled).toBe(false);
        expect(position()).toBe('3 of 3');
    });

    it('Right and Left arrows step too, stop at the ends, and are taken ahead of the window', () => {
        open(POSTS, 'b');
        const e = key('ArrowRight');
        expect(shownId()).toBe('c');
        expect(e.defaultPrevented).toBe(true);
        key('ArrowRight');
        expect(shownId()).toBe('c');
        key('ArrowLeft');
        key('ArrowLeft');
        expect(shownId()).toBe('a');
        key('ArrowLeft');
        expect(shownId()).toBe('a');
    });

    it('CONTROL: an arrow with a modifier, or typed in a text field, does not step', () => {
        open(POSTS, 'b');
        key('ArrowRight', { shiftKey: true });
        key('ArrowRight', { altKey: true });
        key('ArrowRight', { ctrlKey: true });
        expect(shownId()).toBe('b');
        for (const make of [() => document.createElement('input'), () => document.createElement('textarea'), () => { const d = document.createElement('div'); d.setAttribute('contenteditable', 'true'); return d; }]) {
            const field = make();
            document.body.appendChild(field);
            const e = key('ArrowLeft', {}, field);
            expect(e.defaultPrevented).toBe(false);
            expect(shownId()).toBe('b');
            field.remove();
        }
    });

    it('one visual: no Previous, no Next, no position', () => {
        open([img('only', 'Only one')], 'only');
        expect(shownId()).toBe('only');
        expect(prev()).toBeNull();
        expect(next()).toBeNull();
        expect(host.querySelector('[data-question-visual-position]')).toBeNull();
        key('ArrowRight');
        expect(shownId()).toBe('only');
    });

    it('Esc still restores, after stepping, and the Restore button too', () => {
        open(POSTS, 'a');
        click(next());
        const e = key('Escape');
        expect(e.defaultPrevented).toBe(true);
        expect(full()).toBeNull();
        // A fresh mount opens it again (initialFull is only the first state).
        act(() => root.unmount());
        root = createRoot(host);
        open(POSTS, 'b');
        click(host.querySelector('[data-action="question-visual-restore"]'));
        expect(full()).toBeNull();
    });
});
