// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';

/** THE LICENCE AND THE NOTICES, OPENED FROM GENIE (Tynn #1202): Settings, General, last on the page. */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const file = (path: string) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');

let at: HTMLDivElement;
let root: Root;
beforeEach(() => { at = document.createElement('div'); document.body.append(at); root = createRoot(at); });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; vi.unstubAllGlobals(); });
const show = (section: 'general' | 'appearance') => act(() => root.render(<SettingsSurface data={EMPTY_FEATURES} onAction={vi.fn()} onNavigate={vi.fn()} section={section} />));
const click = (selector: string) => {
    const el = document.querySelector<HTMLElement>(selector);
    expect(el, selector).not.toBeNull();
    act(() => el!.click());
};
const shown = () => document.querySelector('[data-licence-text]')?.textContent?.replaceAll('\r\n', '\n') ?? null;

describe('Settings, General: the licence and the notices', () => {
    it('Licence opens the whole LICENSE, and Close puts it away', () => {
        show('general');
        expect(shown()).toBeNull();
        click('[data-action="show-licence"]');
        expect(shown()).toBe(file('LICENSE'));
        click('[data-action="licence-close"]');
        expect(shown()).toBeNull();
    });

    it('Notices opens the whole NOTICE', () => {
        show('general');
        click('[data-action="show-notices"]');
        expect(shown()).toBe(file('NOTICE'));
    });

    it('Third-party notices opens the list this build was made with', async () => {
        const asked: string[] = [];
        vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => { asked.push(`${url} ${init?.cache}`); return new Response(JSON.stringify({ text: 'Third-party notices of this build' })); });
        show('general');
        click('[data-action="show-third-party"]');
        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        expect(shown()).toBe('Third-party notices of this build');
        // Never the copy a browser kept of another build's.
        expect(asked).toEqual(['./assets/third-party-notices.json reload']);
    });

    it('a list that cannot be read says so, and Close still works', async () => {
        vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
        show('general');
        click('[data-action="show-third-party"]');
        await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
        expect(shown()).toBe('The list could not be opened.');
        click('[data-action="licence-close"]');
        expect(shown()).toBeNull();
    });

    it('the row is on General alone', () => {
        show('appearance');
        expect(document.querySelector('[data-licence-row]')).toBeNull();
        show('general');
        expect(document.querySelectorAll('[data-licence-row]')).toHaveLength(1);
    });
});
