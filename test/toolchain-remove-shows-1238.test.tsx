// @vitest-environment happy-dom
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nativeFeatureToolchain } from '../src/main/feature-native-toolchain.js';
import { ProviderHealthBook } from '../src/main/provider-health.js';
import { toolchainTrash } from '../src/main/tree-trash.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';
import { REMOVE_KIND } from '../src/renderer/toolchain-view.js';
import { LAYOUTS, putVersion } from './helpers/toolchain-layouts.js';

/**
 * REMOVE SHOWS THAT IT IS REMOVING (Tynn #1238; the owner, 2026-12-23: "I clicked remove but nothing happened visibly until it
 * was done. ALL ACTIONS NEED FEEDBACK."). The click itself draws "Removing…" with a spinner on its own row, before the host has
 * said a word, and the same row cannot send a second one; it ends in the row gone, or in why it stayed. The host says what it is
 * doing too, so another window of the same machine reads it. One rule for every language.
 */
type Tc = NonNullable<FeatureData['toolchain']>;
const viewWith = (versions: readonly string[]) => ({ managed: versions.map((version) => ({ version, dir: `/t/${version}` })), system: null, available: [] });
const scene = (lang: string, versions: readonly string[], more: Partial<Tc> = {}): Tc => ({ tools: [], checkedAt: Date.now(), [lang]: viewWith(versions), ...more });
function gate<T>() { let settle: (value: T) => void = () => {}; let fail: (e: Error) => void = () => {}; const answer = new Promise<T>((ok, no) => { settle = ok; fail = no; }); return { settle, fail, answer }; }

let root: Root; let box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });
const draw = (tc: Tc, lang: string, onAction: (a: FeatureAction) => unknown) => act(async () => {
    root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: tc }} onAction={(a) => onAction(a) as void} onNavigate={() => {}} selected={lang} />);
});
const remove = (version: string) => [...box.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remov"]')].find((b) => b.getAttribute('aria-label')?.endsWith(` ${version}`)) ?? null;

describe('the row, from the click to its end', () => {
    it.each(LAYOUTS)('$name: "Removing…" with a spinner at the click, one action only, then the row is gone', async ({ lang, version }) => {
        const sent: FeatureAction[] = []; const g = gate<{ ok: true }>();
        const on = (a: FeatureAction) => { sent.push(a); return g.answer; };
        await draw(scene(lang, [version, '9.9.9']), lang, on);
        const button = remove(version)!;
        expect(button.textContent).toBe('Remove');
        // Two clicks before React has drawn anything: one removal.
        await act(async () => { button.click(); button.click(); });
        expect(sent).toEqual([{ kind: REMOVE_KIND[lang], version }]);
        // Drawn by the click alone: nothing has come back from the host.
        expect(remove(version)!.textContent).toBe('Removing…');
        expect(remove(version)!.querySelector('.animate-spin')).not.toBeNull();
        expect(remove(version)!.disabled).toBe(true);
        expect(remove(version)!.getAttribute('aria-busy')).toBe('true');
        // Its own row, not the one beside it.
        expect(remove('9.9.9')!.textContent).toBe('Remove');
        await act(async () => { remove(version)!.click(); });
        expect(sent).toHaveLength(1);
        await draw(scene(lang, ['9.9.9']), lang, on);
        await act(async () => { g.settle({ ok: true }); });
        expect(remove(version)).toBeNull();
        expect(box.textContent).not.toContain('Removing');
    });

    it('a snapshot that comes while it runs does not end it', async () => {
        const g = gate<{ ok: true }>();
        await draw(scene('php', ['8.4.27']), 'php', () => g.answer);
        await act(async () => { remove('8.4.27')!.click(); });
        await draw(scene('php', ['8.4.27'], { busy: 'Removing PHP 8.4.27' }), 'php', () => g.answer);
        await draw(scene('php', ['8.4.27']), 'php', () => g.answer);
        expect(remove('8.4.27')!.textContent).toBe('Removing…');
        await act(async () => { g.settle({ ok: true }); });
        expect(remove('8.4.27')!.textContent).toBe('Remove');
    });

    it('it stayed: the host\'s reason is on the page and Remove can be pressed again', async () => {
        const g = gate<{ ok: true }>();
        await draw(scene('php', ['8.4.27']), 'php', () => g.answer);
        await act(async () => { remove('8.4.27')!.click(); });
        await draw(scene('php', ['8.4.27'], { refusals: [{ tool: 'php', version: '8.4.27', reason: 'PHP 8.4.27 could not be removed: something still uses its files' }] }), 'php', () => g.answer);
        await act(async () => { g.settle({ ok: true }); });
        expect(box.querySelector('[data-php-refusal="8.4.27"]')?.textContent).toContain('something still uses its files');
        expect(remove('8.4.27')!.disabled).toBe(false);
    });

    it.each([['an answer that says no', { ok: false as const, reason: 'the connection to this machine was lost' }], ['a call that failed', new Error('the connection to this machine was lost')]])('%s: it says why that version stayed', async (_what, end) => {
        const g = gate<{ ok: false; reason: string }>();
        await draw(scene('go', ['1.27.3']), 'go', () => g.answer);
        await act(async () => { remove('1.27.3')!.click(); });
        await act(async () => { if (end instanceof Error) g.fail(end); else g.settle(end); });
        // Over the page, so no row below is pushed down (Tynn #1285).
        expect(box.querySelector('[data-version-refusals] [data-remove-failed="1.27.3"]')?.textContent).toContain('the connection to this machine was lost');
        expect(remove('1.27.3')!.disabled).toBe(false);
    });
});

/** A grey Remove says why on the page (the owner: every action gives feedback), not only when the mouse rests on it. */
describe('a version that cannot be removed says why, where its button is', () => {
    const NO_DEFAULTS = { node: null, go: null, php: null, python: null, dotnet: null, rust: null, ruby: null, java: null };
    const why = (lang: string, version: string) => box.querySelector(`[data-${lang}-version="${version}"] [data-remove-held]`)?.textContent ?? null;
    it.each(LAYOUTS)('$name: the default says to choose another first, and the version beside it says nothing', async ({ lang, version }) => {
        await draw(scene(lang, [version, '9.9.9'], { defaults: { ...NO_DEFAULTS, [lang]: version } }), lang, () => {});
        expect(remove(version)!.disabled).toBe(true);
        expect(why(lang, version)).toBe('Default: choose another first');
        // The one beside it can be removed, so there is nothing to say.
        expect(remove('9.9.9')!.disabled).toBe(false);
        expect(why(lang, '9.9.9')).toBeNull();
    });

    it.each([{ usedBy: ['shop.gen'], who: 'Used by shop.gen', todo: 'Move it to another version first' }, { usedBy: ['shop.gen', 'blog.gen'], who: 'Used by 2 sites', todo: 'Move them to another version first' }])('$who: that and what to do are both on the row', async ({ usedBy, who, todo }) => {
        await draw({ tools: [], checkedAt: Date.now(), php: { managed: [{ version: '8.4.27', dir: '/t/8.4.27', usedBy }, { version: '8.5.12', dir: '/t/8.5.12', usedBy: [] }], system: null, available: [] } }, 'php', () => {});
        expect(remove('8.4.27')!.disabled).toBe(true);
        expect(box.querySelector('[data-php-version="8.4.27"] [data-used-by]')?.textContent).toBe(who);
        expect(why('php', '8.4.27')).toBe(todo);
    });
});

describe('the host says it too', () => {
    let home: string;
    beforeEach(() => { home = mkdtempSync(join(tmpdir(), 'genie-1238-')); });
    afterEach(async () => { await toolchainTrash.idle(); rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
    it.each(LAYOUTS)('$name: the busy line names what is being removed', async (layout) => {
        const dir = join(home, 'genie2-toolchain');
        putVersion(layout, dir);
        const said: Array<string | null> = [];
        const tc = nativeFeatureToolchain({ home, providerHealth: new ProviderHealthBook(async () => { throw new Error('nothing is probed here'); }), busy: (step) => { said.push(step); }, activity: async () => ({ sessions: [], processes: [], engines: [] }), download: async () => { throw new Error('nothing is fetched here'); } });
        const outcome = layout.lang === 'php' ? await tc.php!.remove(layout.version, []) : await tc[layout.lang]!.remove(layout.version);
        expect(outcome).toEqual({ kind: 'removed', version: layout.version });
        expect(said[0]).toBe(`Removing ${layout.name} ${layout.version}`);
    });
});
