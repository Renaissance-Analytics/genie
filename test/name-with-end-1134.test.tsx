import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { NameWithEnd } from '../src/renderer/components/NameWithEnd.js';
import { markupRoot } from './helpers/markup-text.js';

/** A long name is cut in the middle, so two that begin alike are told apart (Tynn #1134). */
const LONG = ['storefront-release-captain', 'storefront-release-checker'] as const;

describe('a name that is too long for its room', () => {
    const root = (name: string) => markupRoot(renderToStaticMarkup(<NameWithEnd name={name} />));
    it('is cut in the middle: its end stays, and only what is before it gives way', () => {
        const parts = LONG.map((n) => { const r = root(n); return [r.querySelector('[data-name-start]')!, r.querySelector('[data-name-end]')!] as const; });
        expect(parts.map(([start, end]) => [start.textContent, end.textContent])).toEqual([['storefront-release', '-captain'], ['storefront-release', '-checker']]);
        for (const [start, end] of parts) { expect(start.className).toContain('truncate'); expect(end.className).toContain('shrink-0'); }
    });
    it('is read out and copied whole, once, and its tooltip is the whole name', () => {
        const r = root(LONG[0]);
        expect([...r.querySelectorAll('[aria-hidden="true"]')].map((e) => e.textContent).join('')).toBe(LONG[0]);
        expect(r.querySelector('.sr-only')?.textContent).toBe(LONG[0]);
        expect(r.querySelector(`[title="${LONG[0]}"]`)).not.toBeNull();
    });
    it('CONTROL: a short one is one piece', () => {
        const r = root('atlas');
        expect([r.querySelector('[data-name-end]'), r.querySelector('.sr-only'), r.textContent]).toEqual([null, null, 'atlas']);
    });
});
