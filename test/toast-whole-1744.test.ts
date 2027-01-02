// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { missing, wholePixels } from '../src/renderer/toast-whole.js';

/**
 * At its end an open card stands where it stood at its start, to the pixel (Tynn #1744). The browser scrolls by whole pixels and counts as it
 * is written here (`furthest`); measured in the real app: 831.5 px of a card and two lines in a column of 332 px could be scrolled one
 * pixel past its end. The row notices-narrow measures it there, in windows of five heights.
 */
const furthest = (content: number, room: number): number => Math.round(content) - Math.round(room) - Math.floor(content - room);

const high = new Map<Element, number>();
let sizes: () => void = () => {}, stop: () => void = () => {}, column: HTMLElement;
const fold = (kind: 'card' | 'line', height: number): HTMLElement => { const el = document.createElement('div'); el.dataset['toastFold'] = kind; el.appendChild(document.createElement('div')); high.set(el, height); return el; };
const pad = (el: HTMLElement): number => Number.parseFloat(el.style.paddingTop) || 0;
beforeEach(() => {
    vi.stubGlobal('ResizeObserver', class { constructor(look: () => void) { sizes = look; } observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) { return { height: (high.get(this) ?? 0) + (high.has(this) ? pad(this) : 0) } as DOMRect; });
    column = document.createElement('div'); column.style.rowGap = '8px'; high.set(column, 332); document.body.appendChild(column);
});
afterEach(() => { stop(); column.remove(); high.clear(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('what is missing to a whole pixel', () => {
    it('CONTROL: without it there is one pixel more to scroll than there is', () => { expect([furthest(903.5, 332), furthest(903, 332)]).toEqual([1, 0]); });
    it.each([1, 1.25, 1.5, 2])('at %s screen pixels to one of the page: nothing is left to scroll past the end, whatever the height', (ratio) => {
        for (let part = 0; part < 64; part++) {
            const total = (903 + part / 64) / ratio, whole = (total + missing(total, ratio)) * ratio;
            expect(furthest(whole, 332), `${part}/64`).toBe(0);
            expect(whole - total * ratio).toBeLessThan(1.05);
        }
    });
    it('a whole one gets nothing', () => { expect([missing(904, 1), missing(904, 1.25), missing(904.8, 1.25)]).toEqual([0, 0, 0]); });
});

describe('in the column', () => {
    it('it stands over the open card, and goes with it; the lines are as they were', async () => {
        const group = document.createElement('div'), card = fold('card', 831.5), line = fold('line', 28), other = fold('line', 28);
        group.style.display = 'contents'; group.append(line, card, other); column.appendChild(group);
        stop = wholePixels(column);
        expect([pad(card) + 831.5, pad(line), pad(other)]).toEqual([832 + 2 / 64, 0, 0]);
        // Looked at again, it is not added to itself.
        sizes(); expect(pad(card)).toBe(0.5 + 2 / 64);
        high.set(card, 830); sizes(); expect(pad(card)).toBe(0);
        high.set(card, 900.25); sizes(); expect(pad(card)).toBeCloseTo(0.75 + 2 / 64, 5);
        // Another one is opened.
        card.dataset['toastFold'] = 'line'; high.set(card, 28); other.dataset['toastFold'] = 'card'; high.set(other, 500.5);
        await vi.waitFor(() => expect([pad(card), pad(other)]).toEqual([0, 0.5 + 2 / 64]));
    });
    it('nothing is added while all of it is in view', () => {
        const card = fold('card', 200.5); column.appendChild(card); high.set(column, 200.5);
        stop = wholePixels(column);
        expect(pad(card)).toBe(0);
    });
    it('while no card stands nothing is measured; the first one gives the column its height, and it is', () => {
        const asked = vi.mocked(Element.prototype.getBoundingClientRect);
        stop = wholePixels(column);
        expect(asked).not.toHaveBeenCalled();
        const card = fold('card', 831.5); column.appendChild(card); sizes();
        expect(pad(card)).toBe(0.5 + 2 / 64);
    });
    it('the column is told how high a pixel of the screen is', () => {
        vi.stubGlobal('devicePixelRatio', 1.25); column.appendChild(fold('card', 100));
        stop = wholePixels(column);
        expect(column.style.getPropertyValue('--toast-px')).toBe('0.8px');
    });
});
