// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FormWords } from '../src/core/form-drafts.js';
import { serviceFormDefaults, type SiteFormDefaults } from '../src/core/forms.js';
import { AddProcessForm, AddServiceForm, AddSiteForm } from '../src/renderer/components/AddForms.js';
import { EMPTY_FEATURES, formStaysOpen, type FeatureData } from '../src/renderer/features.js';
import { formsOf, keepFormsWith } from '../src/renderer/kept-forms.js';

/**
 * WHAT IS TYPED ON THE HOSTING PAGE IS THERE AGAIN (Tynn #1360): the page is left for another one, or Genie closes, and the form
 * opens with it. It goes once the host took it, or with Cancel. A container's environment may hold a password, and is never kept.
 */
let host: HTMLDivElement, root: Root;
let disk: Record<string, Record<string, FormWords>>;
let ws = 0, W = '';
beforeEach(async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.append(host); root = createRoot(host);
    disk = {}; W = `hosting${ws += 1}`; formsOf('');
    await keepFormsWith({ load: async () => ({}), save: (h, k, words) => { if (words) (disk[h] ??= {})[k] = structuredClone(words); else delete disk[h]?.[k]; } });
});
afterEach(async () => { await act(async () => { root.unmount(); }); host.remove(); });

const defaults: SiteFormDefaults = { name: 'web.harbour', mode: 'proxy', devServer: null, hostPort: null, root: null, spa: false, hint: '' };
const draw = (what: ReactNode) => act(async () => { root.render(what); });
const field = (name: string) => host.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
const type = (name: string, text: string) => act(async () => {
    const at = field(name), of = at.tagName === 'SELECT' ? HTMLSelectElement : at.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement;
    Object.getOwnPropertyDescriptor(of.prototype, 'value')!.set!.call(at, text);
    at.dispatchEvent(new Event(at.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
});
const press = (words: string) => act(async () => { [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(words))!.click(); });
const send = () => act(async () => { host.querySelector('form')!.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true })); });
const onDisk = () => JSON.stringify(disk[''] ?? {});
const site = (onSubmit: () => unknown = () => ({ ok: true }), about = '/w/harbour') => <AddSiteForm defaults={defaults} existingHosts={[]} problems={[]} keptAs={{ workspaceId: W, record: about }} onSubmit={onSubmit} onCancel={() => {}} />;

describe('a site', () => {
    it('is there again, every field of it, when the page was left', async () => {
        await draw(site());
        await type('name', 'shop.harbour'); await type('command', 'npm run dev'); await type('mode', 'static');
        await act(async () => { field('spa').click(); });
        await draw(null); await draw(site());
        expect([field('name').value, field('command').value, field('mode').value, field('spa').checked, field('hostPort').value]).toEqual(['shop.harbour', 'npm run dev', 'static', true, '']);
        expect(onDisk()).toContain('shop.harbour');
    });
    it('is another form in another folder', async () => {
        await draw(site()); await type('name', 'shop.harbour');
        await draw(null); await draw(site(undefined, '/w/other'));
        expect(field('name').value).toBe('web.harbour');
    });
    it('typed back to how it began is nothing to keep', async () => {
        await draw(site()); await type('name', 'x');
        expect(onDisk()).not.toBe('{}');
        await type('name', 'web.harbour');
        expect(onDisk()).toBe('{}');
    });
    it('goes when the host took it, and with Cancel', async () => {
        for (const ends of [send, () => press('Cancel')]) {
            await draw(site()); await type('name', 'shop.harbour');
            expect(onDisk()).toContain('shop.harbour');
            await ends();
            expect(onDisk()).toBe('{}');
            await draw(null);
        }
    });
    it('stays when the host says no, or has something to say about a field', async () => {
        for (const answer of [{ ok: false, reason: 'The disk is full.' }, { ok: true, stays: true }]) {
            await draw(site(() => answer)); await type('name', 'shop.harbour'); await send();
            expect(onDisk()).toContain('shop.harbour');
            await press('Cancel'); await draw(null);
        }
    });
    it('what is typed while the host is asked was not in it, and stays', async () => {
        let answer = (): void => {};
        await draw(site(() => new Promise((done) => { answer = () => done({ ok: true }); })));
        await type('name', 'one'); await send(); await type('name', 'two'); await act(async () => { answer(); });
        expect(onDisk()).toContain('two');
    });
});

describe('an engine and a process', () => {
    it('an engine is there again, without its environment, which is on no disk', async () => {
        const form = () => <AddServiceForm defaults={{ ...serviceFormDefaults({ workspaceId: W }), engine: 'custom' }} problems={[]} consent={null} onSubmit={() => ({ ok: true })} onCancel={() => {}} />;
        await draw(form());
        await type('image', 'registry.example/acme/echo:1'); await type('env', 'GREETING=hello');
        await draw(null); await draw(form());
        expect([field('image').value, field('env').value]).toEqual(['registry.example/acme/echo:1', '']);
        expect(onDisk()).not.toContain('hello');
    });
    it('the engine that was picked is the one it opens with', async () => {
        const form = () => <AddServiceForm defaults={serviceFormDefaults({ workspaceId: W })} problems={[]} consent={null} onSubmit={() => ({ ok: true })} onCancel={() => {}} />;
        await draw(form());
        expect(host.querySelector('[data-custom-fields]'), 'CONTROL').toBeNull();
        await type('engine', 'custom');
        await draw(null); await draw(form());
        expect(host.querySelector('[data-custom-fields]')).not.toBeNull();
    });
    it('a process is there again, and goes once it is kept', async () => {
        const form = (ok: boolean) => <AddProcessForm workspaces={[{ id: W, path: '/w/harbour' }]} onSubmit={async () => ({ ok, reason: '' })} onCancel={() => {}} />;
        await draw(form(false)); await type('name', 'queue'); await type('command', 'work'); await send();
        await draw(null); await draw(form(true));
        expect([field('name').value, field('command').value]).toEqual(['queue', 'work']);
        await send();
        expect(onDisk()).toBe('{}');
    });
});

describe('what the host answered', () => {
    const hosting = (over: Partial<NonNullable<FeatureData['hosting']>>): FeatureData => ({ ...EMPTY_FEATURES, hosting: { sites: [], processes: [], adding: null, frontDoor: { running: false, reason: 'off' }, ...over } });
    const problems = [{ field: 'name', message: 'taken' }];
    const adding = { workspaceId: 'w', repoPath: '/w', defaults, problems };
    const form = { name: '', mode: 'proxy', devServer: null, hostPort: null, root: null, spa: false, phpVersion: null } as const;
    it('says whether the form is still open', () => {
        expect(formStaysOpen({ kind: 'hosting.createSite', workspaceId: 'w', repoPath: '/w', form }, hosting({ adding }))).toBe(true);
        expect(formStaysOpen({ kind: 'hosting.createSite', workspaceId: 'w', repoPath: '/w', form }, hosting({ adding: null }))).toBe(false);
        expect(formStaysOpen({ kind: 'hosting.updateSite', siteId: 's', form }, hosting({ editing: { siteId: 's', host: 'h', defaults, problems } }))).toBe(true);
        expect(formStaysOpen({ kind: 'hosting.startSite', siteId: 's' }, hosting({ adding }))).toBe(false);
    });
    it('and the window passes it on; every site form says what it is kept as', () => {
        expect(readFileSync('src/renderer/App.tsx', 'utf8')).toContain('formStaysOpen(action, answer)');
        for (const file of ['FeatureSurfaces', 'WorkspaceRuntimeModal']) {
            const forms = readFileSync(`src/renderer/components/${file}.tsx`, 'utf8').split('<AddSiteForm').slice(1);
            expect(forms.length, file).toBeGreaterThan(0);
            expect(forms.filter((part) => !part.slice(0, 200).includes('keptAs={{ workspaceId')), file).toEqual([]);
        }
    });
});
