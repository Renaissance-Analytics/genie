// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { diskDeckItem, FIRST_RULE, GB, KEPT_DISK_DECK_ID, type KeptPlan, type KeptView } from '../src/core/kept-files.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { KeptFilesPage } from '../src/renderer/components/KeptFilesPage.js';
import type { FeatureAction } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { OnlyLookProvider } from '../src/renderer/only-look.js';

/** SETTINGS, STORAGE (Tynn #1526): what is kept beside the agents' chats, and the limit. */
registerAppIcons();
const VIEW: KeptView = { at: 1, measuring: false, helpers: 11.8 * GB, results: 0.4 * GB, files: 3164, agents: [{ id: 'a1', name: 'atlas', workspace: 'Orbit', bytes: 6.5 * GB, files: 900, waits: 0, open: true }], rule: null, organisation: null, unsure: null, plan: null, removing: false, last: null, problem: null };
const PLAN: KeptPlan = { id: 'p1', rule: FIRST_RULE, now: { files: 214, bytes: 1.5 * GB, agents: 1, from: Date.parse('2026-10-03T12:00:00Z'), to: Date.parse('2026-12-21T12:00:00Z') }, later: { files: 9, bytes: 4 * GB, agents: ['atlas'] } };

let host: HTMLElement, root: Root, sent: FeatureAction[];
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.body.appendChild(document.createElement('div')); root = createRoot(host); sent = []; });
afterEach(() => { act(() => root.unmount()); document.body.innerHTML = ''; });
const show = (over: Partial<KeptView> | null = {}, looking: string | null = null) => act(async () => { root.render(<OnlyLookProvider reason={looking}><KeptFilesPage view={over === null ? null : { ...VIEW, ...over }} machine="Studio" onAction={async (a) => { sent.push(a); return { ok: true }; }} /></OnlyLookProvider>); });
const at = (sel: string) => document.querySelector<HTMLElement>(sel);
const press = (sel: string) => act(async () => { at(sel)!.click(); });

describe('the page', () => {
    it('as delivered: the sizes, the largest agents, and Keep everything', async () => {
        await show();
        expect(at('[data-kept-total]')?.textContent).toBe('12.2 GB');
        expect(at('[data-kept-agent="a1"]')?.textContent).toBe('atlas Orbit6.5 GB');
        expect([at('[data-kept-choice="everything"] input'), at('[data-kept-choice="limit"] input')].map((i) => (i as HTMLInputElement).checked)).toEqual([true, false]);
        expect(document.querySelectorAll('select, [role="combobox"]').length).toBe(0);
        expect(sent).toEqual([]);
    });
    it('measures once when it opens and was not measured, and one that may only look asks for nothing', async () => {
        await show({ at: null, helpers: 0, results: 0, files: 0, agents: [] }, 'You may only look');
        expect(sent).toEqual([]);
        await show({ at: null, helpers: 0, results: 0, files: 0, agents: [] });
        await show({ at: null, helpers: 0, results: 0, files: 0, agents: [] });
        expect(sent).toEqual([{ kind: 'kept.measure' }]);
    });
    it('A LIMIT IS A QUESTION FIRST: it counts, says what goes now and later, and the button removes that count', async () => {
        await show();
        await press('[data-kept-choice="limit"] input');
        expect(sent).toEqual([{ kind: 'kept.plan', rule: FIRST_RULE }]);
        expect((at('[data-action="kept-set"]') as HTMLButtonElement).disabled).toBe(true);
        await show({ plan: PLAN });
        expect(at('[data-kept-now]')?.textContent).toBe('214 files, 1.5 GB, of 1 agent');
        expect(at('[data-kept-later]')?.textContent).toBe('4.0 GB of atlas, when it next stops');
        expect(at('[data-kept-question]')?.textContent).toContain('This cannot be undone.');
        expect(at('[data-action="kept-set"]')?.textContent).toBe('Set the limit and remove 1.5 GB');
        await press('[data-action="kept-set"]');
        expect(sent.at(-1)).toEqual({ kind: 'kept.confirm', planId: 'p1' });
    });
    it('put away, nothing is set; a question that another window asked is not opened here', async () => {
        await show({ plan: PLAN });
        expect(at('[data-kept-question]')).toBeNull();
        await press('[data-kept-choice="limit"] input');
        await press('[data-action="kept-cancel"]');
        expect(sent.map((a) => a.kind)).toEqual(['kept.plan', 'kept.forget']);
        expect(at('[data-kept-question]')).toBeNull();
    });
    it('with a limit: its two values can be chosen from, what went last, and what is kept because an agent is open', async () => {
        await show({ rule: FIRST_RULE, last: { at: Date.now(), files: 214, bytes: 1.5 * GB, agents: 1 }, agents: [{ ...VIEW.agents[0]!, waits: 4.1 * GB }] });
        const fields = at('[data-kept-choice="limit"]')!;
        expect(fields.textContent).toMatch(/2 GB[\s\S]*7 days/);
        expect(at('[data-kept-last]')?.textContent).toMatch(/^Last removed today at .*214 files, 1\.5 GB, of 1 agent\.$/);
        expect(at('[data-kept-waits]')?.textContent).toContain('4.1 GB is still kept because 1 agent is open');
        await press('[data-kept-choice="everything"] input');
        expect(sent).toEqual([{ kind: 'kept.everything' }]);
        // Until the host shows it, the press is said to be under way, and the dot stands where it held.
        expect([at('[data-kept-choice="everything"] [data-choice-saving]') !== null, (at('[data-kept-choice="limit"] input') as HTMLInputElement).checked]).toEqual([true, true]);
        await show({ rule: null });
        expect([at('[data-choice-saving]'), (at('[data-kept-choice="everything"] input') as HTMLInputElement).checked]).toEqual([null, true]);
    });
    it.each([['says', 'Your organisation says how long chats are kept'], ['unread', 'that Genie cannot read']] as const)('where an organisation decides (%s) nothing can be chosen, and which one holds is still to be seen', async (organisation, words) => {
        await show({ organisation });
        expect(at('[data-kept-organisation]')?.textContent).toContain(words);
        const inputs = [...document.querySelectorAll<HTMLInputElement>('[data-kept-choice] input')];
        expect(inputs.map((i) => [i.disabled, i.checked])).toEqual([[true, true], [true, false]]);
    });
    it('while it cannot be told which chats are open: one line says why, no limit can be set, and one that is set can be ended', async () => {
        await show({ unsure: { why: 'version' }, rule: FIRST_RULE });
        expect(at('[data-kept-unsure="version"]')?.textContent).toBe('Genie removes nothing now, because it could not read which version of Claude Code this computer has.');
        expect([...document.querySelectorAll<HTMLInputElement>('[data-kept-choice] input')].map((i) => [i.disabled, i.checked])).toEqual([[false, false], [true, true]]);
        // The page that opens asks again, once.
        expect(sent).toEqual([{ kind: 'kept.measure' }]);
        await show({ unsure: null });
        expect(at('[data-kept-unsure]')).toBeNull();
    });
    it('counted, and it cannot be told: the question closes and the page says why', async () => {
        await show();
        await press('[data-kept-choice="limit"] input');
        expect(at('[data-kept-question]')).not.toBeNull();
        await show({ unsure: { why: 'chats' } });
        expect([at('[data-kept-question]') === null, at('[data-kept-unsure="chats"]') !== null]).toEqual([true, true]);
    });
});

describe('the notice of a nearly full disk', () => {
    it('opens the page or is put away, and either answer is one it knows', () => {
        const item = diskDeckItem({ free: 4.8 * GB, kept: 12.2 * GB, machine: 'Studio', at: 1 });
        expect([item.id, item.title, item.why]).toEqual([KEPT_DISK_DECK_ID, 'The disk of Studio is nearly full', '4.8 GB is free. Your agents\' helpers and long results take 12.2 GB.']);
        for (const option of ['open-storage', 'later']) expect(resolveDeckAnswer(item, option)).toEqual({ kind: 'defer-disk-notice' });
    });
});
