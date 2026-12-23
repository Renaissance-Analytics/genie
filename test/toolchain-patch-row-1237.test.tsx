// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AddSiteForm } from '../src/renderer/components/AddForms.js';
import { ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureAction } from '../src/renderer/features.js';

/** A new patch takes the older one's place (Tynn #1237): what the person sees and clicks. The replacing itself is in toolchain-patch-replaces-1237. */
describe('the row and the form', () => {
    let root: Root; let box: HTMLElement;
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
    afterEach(async () => { await act(async () => { root.unmount(); }); box.remove(); });

    it('the button says it updates, and sends the install of that patch', async () => {
        const sent: FeatureAction[] = [];
        const php = { managed: [{ version: '8.4.28', dir: '/t/8.4.28', usedBy: [] }], system: null, available: [{ version: '8.4.29', installed: false }] };
        await act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: Date.now(), php } }} onAction={(a) => { sent.push(a); }} onNavigate={() => {}} selected="php" />); });
        const button = box.querySelector<HTMLButtonElement>('[data-patch-update="php:8.4.28"]')!;
        expect(button.textContent).toBe('Update to 8.4.29');
        expect(button.title).toBe('PHP 8.4.29 takes the place of 8.4.28');
        await act(async () => { button.click(); });
        expect(sent).toEqual([{ kind: 'toolchain.installPhp', version: '8.4.29', consent: true, replaces: '8.4.28' }]);
    });

    it('an older patch that stays says why, on its own row only', async () => {
        const php = { managed: ['8.4.29', '8.4.28'].map((version) => ({ version, dir: `/t/${version}`, usedBy: [] })), system: null, available: [] };
        await act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: Date.now(), php, kept: { 'php:8.4.28': { why: 'shop.gen is set to exactly this version' } } } }} onAction={() => {}} onNavigate={() => {}} selected="php" />); });
        expect(box.querySelector('[data-patch-kept="php:8.4.28"]')!.textContent).toBe('Still here: shop.gen is set to exactly this version.');
        expect(box.querySelectorAll('[data-patch-kept]')).toHaveLength(1);
    });

    it('a retry after a refusal still replaces the version the update was clicked on; a plain install replaces none', async () => {
        const sent: FeatureAction[] = [];
        const php = { managed: [{ version: '8.4.28', dir: '/t/8.4.28', usedBy: [] }], system: null, available: [{ version: '8.4.29', installed: false }] };
        const refusal = { tool: 'php', version: '8.4.29', reason: "PHP 8.4.29 needs a newer Microsoft Visual C++ runtime (14.44 or newer; this machine has 14.29); nothing was installed" };
        const show = (replaces?: string) => act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: Date.now(), php, refusals: [{ ...refusal, ...(replaces ? { replaces } : {}) }] } }} onAction={(a) => { sent.push(a); }} onNavigate={() => {}} selected="php" />); });
        const press = (selector: string) => act(async () => { box.querySelector<HTMLButtonElement>(selector)!.click(); });
        await show('8.4.28'); await press('[data-refusal-vcruntime]');
        await show(); await press('[data-refusal-vcruntime]'); await press('[data-php-install="8.4.29"]');
        expect(sent).toEqual([
            { kind: 'toolchain.installVcRuntime', version: '8.4.29', replaces: '8.4.28' },
            { kind: 'toolchain.installVcRuntime', version: '8.4.29' },
            { kind: 'toolchain.installPhp', version: '8.4.29', consent: true },
        ]);
    });

    it('packages keep the older one the default: one button moves to the new patch, and is gone once it did', async () => {
        const sent: FeatureAction[] = [];
        const python = { managed: ['3.14.10', '3.14.9'].map((version) => ({ version, dir: `/t/${version}` })), system: null, available: [] };
        const kept = { 'python:3.14.9': { why: 'black is installed in it, and not in 3.14.10 beside it', use: '3.14.10' } };
        const show = (now: string) => act(async () => { root.render(<ToolchainSurface data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: Date.now(), python, kept, defaults: { node: null, go: null, php: null, python: now, dotnet: null, rust: null, ruby: null, java: null } } }} onAction={(a) => { sent.push(a); }} onNavigate={() => {}} selected="python" />); });
        await show('3.14.9');
        const button = box.querySelector<HTMLButtonElement>('[data-patch-use="python:3.14.10"]')!;
        expect(button.textContent).toBe('Use 3.14.10');
        await act(async () => { button.click(); });
        expect(sent).toEqual([{ kind: 'toolchain.setDefault', lang: 'python', version: '3.14.10' }]);
        await show('3.14.10');
        expect(box.querySelector('[data-patch-kept="python:3.14.9"]')).not.toBeNull();
        expect(box.querySelector('[data-patch-use]')).toBeNull();
    });

    it('the site form offers one patch for good, opens on it, and says what an older pin runs', async () => {
        const form = (phpVersion: string) => act(async () => { root.render(<AddSiteForm key={phpVersion} defaults={{ name: 'shop', mode: 'php', devServer: null, hostPort: null, root: 'public', spa: false, hint: '', phpVersion }} existingHosts={[]} problems={[]} phpVersions={['8.4.29', '8.4.28']} onSubmit={() => {}} onCancel={() => {}} />); });
        const chosen = () => { const s = box.querySelector<HTMLSelectElement>('[data-php-version-select]')!; return [s.value, s.selectedOptions[0]!.textContent]; };
        await form('=8.4.28');
        expect(chosen()).toEqual(['=8.4.28', 'PHP 8.4.28 — exactly this patch, never updated']);
        await form('8.4.26');
        expect(chosen()).toEqual(['8.4.26', 'PHP 8.4.26 — runs 8.4.29']);
        await form('=8.4.20');
        expect(chosen()).toEqual(['=8.4.20', 'PHP exactly 8.4.20 — not installed']);
        expect(box.querySelector('[data-php-version-help]')!.textContent).toBe('A version moves to the newer patches of its line when Genie updates it. “Exactly this patch” stays on that one, gets no security fixes, and Genie keeps it for this site.');
    });
});
