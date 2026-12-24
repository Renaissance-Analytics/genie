// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { ContentRenderer } from '@particle-academy/react-fancy';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { resultCopyPayload } from '../src/core/chat-copy.js';

/**
 * TEXT GENIE DID NOT WRITE LEAVES NOTHING ACTIVE ON THE PAGE (react-fancy 6.33.2, Slice #1300). An agent's reply, a mail
 * and an issue all go through ContentRenderer, and a copied reply through renderMarkdown. Each piece below is looked for
 * in what is put on the page, and the ordinary words around it must still be there: an empty page would pass otherwise.
 */
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
const HOSTILE: Array<[string, string]> = [
    ['a noscript', '<noscript><p title="</noscript><img src=x onerror=alert(1)>"></noscript>'],
    ['an SVG animate that writes a link', '<svg><a><animate attributeName="href" values="javascript:alert(1)" /><text y="20">open</text></a></svg>'],
    ['an SVG set that writes a link', '<svg><a><set attributeName="href" to="javascript:alert(1)" /><text y="20">open</text></a></svg>'],
    ['an event handler', '<img src="x" onerror="alert(1)">'],
    ['a script', '<script>alert(1)</script>'],
    ['a javascript: link', '<a href="javascript:alert(1)">open</a>'],
];
const ACTIVE = /<(noscript|animate|set|script)\b|\son[a-z]+\s*=|javascript:/i;
const text = (hostile: string) => `**Before** the piece\n\n${hostile}\n\nAfter the piece`;
const clean = (html: string): void => {
    expect(html).toMatch(/<strong[^>]*>Before<\/strong>/);
    expect(html).toContain('After the piece');
    expect(html).not.toMatch(ACTIVE);
};

let host: HTMLElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

describe.each(HOSTILE)('%s', (_name, hostile) => {
    it('is gone from the page', () => {
        host = document.body.appendChild(document.createElement('div'));
        root = createRoot(host);
        act(() => root!.render(<ContentRenderer value={text(hostile)} format="markdown" />));
        clean(host.innerHTML);
    });

    it('is gone where there is no page to read it with', () => {
        clean(renderToStaticMarkup(<ContentRenderer value={text(hostile)} format="markdown" />));
    });

    it('is gone from what is copied', () => {
        clean(resultCopyPayload(text(hostile)).html);
    });
});

describe('the parts Genie runs', () => {
    const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')) as { packages: Record<string, { version?: string }> };
    const installed = (name: string) => (JSON.parse(readFileSync(`node_modules/@particle-academy/${name}/package.json`, 'utf8')) as { version: string }).version;
    it.each([['react-fancy', '6.33.2'], ['fancy-term', '0.9.0']])('%s is %s, once, in the lockfile and as installed', (name, version) => {
        expect(Object.entries(lock.packages).filter(([path]) => path.endsWith(`node_modules/@particle-academy/${name}`)).map(([, p]) => p.version)).toEqual([version]);
        expect(installed(name)).toBe(version);
    });
});
