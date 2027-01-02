// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TynnBoardPorts } from '../src/main/tynn-board-client.js';
import { runTynnPageAction } from '../src/main/tynn-page-client.js';
import { readTynnReleases } from '../src/main/tynn-releases-client.js';
import { parsePublishedEarlier, parsePublishedMarked, type PublishedEarlierView, type ReleasesView, type TynnPageActionInput } from '../src/core/tynn-pages.js';
import { momentDay } from '../src/renderer/day.js';
import { TynnReleasesPanel } from '../src/renderer/components/TynnReleasesPanel.js';
import { TynnReleasesTab } from '../src/renderer/components/TynnTab.js';

/**
 * RELEASES GITHUB PUBLISHED THAT TYNN STILL SHOWS IN FLIGHT (Tynn #1819, and #1839's two fields), as tynn.ai's Releases page
 * shows them: named above the releases, marked by one press that sends exactly the ones shown. A Tynn without the door, or
 * with another answer there, leaves the page as it was.
 */
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
const $ = (sel: string) => host.querySelector(sel);
const text = (sel: string) => $(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const settle = async () => { for (let i = 0; i < 8; i++) await act(async () => { await Promise.resolve(); }); };

const P = '/api/v1/projects/p1';
const row = (n: number, more: Record<string, unknown> = {}) => ({ id: `v${n}`, number: `1.${n}.0`, at: `2026-12-0${n}T10:00:00Z`, url: `https://github.com/acme/app/releases/tag/v1.${n}.0`, numbered_at: null, number_before: null, title: `Release ${n}`, gone: false, ...more });
const answer = (releases: unknown[], more: Record<string, unknown> = {}) => ({ schema: 'release.published_earlier.v1', can_mark: true, at_once: 25, releases, ...more });
const seen = (releases: unknown[], more: Record<string, unknown> = {}) => parsePublishedEarlier(answer(releases, more))!;

type Call = { path: string; method: string; body?: unknown };
function ports(published: { status: number; body: unknown } | Error, marked: { status: number; body: unknown } = { status: 200, body: {} }) {
    const calls: Call[] = [];
    const p: TynnBoardPorts = {
        signedIn: () => true,
        projectFor: (ws) => (ws === 'ws1' ? 'p1' : null),
        request: async (path, init) => {
            calls.push({ path, method: init.method, ...('body' in init && init.body !== undefined ? { body: init.body } : {}) });
            const a = path === `${P}/releases/published` ? (init.method === 'POST' ? marked : published)
                : path === `${P}/releases/overview` ? { status: 200, body: { project_id: 'p1', releases: [] } }
                    : path.startsWith(`${P}/releases?`) ? { status: 200, body: { data: [], meta: { count: 0 } } } : { status: 404, body: {} };
            if (a instanceof Error) throw a;
            return { ok: a.status < 300, status: a.status, json: async () => a.body };
        },
    };
    return { p, calls };
}

describe('the host reads what GitHub has published', () => {
    it('beside the overview, whatever kind the page is narrowed to', async () => {
        const { p, calls } = ports({ status: 200, body: answer([row(1), row(2, { numbered_at: '2026-12-09T08:00:00Z', number_before: '1.9.0' })]) });
        const r = await readTynnReleases(p, 'ws1', { kind: 'hotfix' });
        expect(calls.filter((c) => c.path.endsWith('/published'))).toEqual([{ path: `${P}/releases/published`, method: 'GET' }]);
        expect(r.ok && r.view.published).toEqual({
            canMark: true, atOnce: 25, releases: [
                { id: 'v1', number: '1.1.0', at: '2026-12-01T10:00:00Z', url: 'https://github.com/acme/app/releases/tag/v1.1.0', numberedAt: null, numberBefore: null, title: 'Release 1', gone: false },
                { id: 'v2', number: '1.2.0', at: '2026-12-02T10:00:00Z', url: 'https://github.com/acme/app/releases/tag/v1.2.0', numberedAt: '2026-12-09T08:00:00Z', numberBefore: '1.9.0', title: 'Release 2', gone: false },
            ],
        });
    });

    it.each([
        ['a Tynn without the door', { status: 404, body: { message: 'Not Found' } }],
        ['another answer', { status: 200, body: { releases: [row(1)] } }],
        ['a Tynn that fails there', { status: 500, body: {} }],
        ['a call that never arrives', new Error('offline')],
    ])('%s: the page is as today', async (_, published) => {
        const r = await readTynnReleases(ports(published).p, 'ws1', {});
        expect(r.ok).toBe(true);
        expect(r.ok && r.view.published).toBeNull();
    });

    it('a Tynn that does not know when a number was given yet says nothing of it; an address that is not https is no link', () => {
        const { numbered_at: _a, number_before: _b, ...older } = row(1, { url: 'javascript:alert(1)' });
        expect(seen([older]).releases[0]).toMatchObject({ numberedAt: null, numberBefore: null, url: null });
    });

    it('a row that could not be sent back exactly is not shown', () => {
        expect(seen([row(1, { at: null }), row(2, { number: null }), row(3)]).releases.map((r) => r.id)).toEqual(['v3']);
    });

    it('an answer of another kind is not taken for this one', () => {
        expect(parsePublishedEarlier(answer([row(1)]))).not.toBeNull();
        expect(parsePublishedEarlier(answer([row(1)], { schema: 'release.published_marked.v1' }))).toBeNull();
    });
});

describe('the host marks them', () => {
    const named = [{ id: 'v1', number: '1.1.0', at: '2026-12-01T10:00:00Z', numbered_at: null }];
    const input = (body: unknown): TynnPageActionInput => ({ action: 'releases.mark_published', body });

    it('sends exactly what it was given, and answers what Tynn did', async () => {
        const { p, calls } = ports({ status: 404, body: {} }, { status: 200, body: { schema: 'release.published_marked.v1', marked: [{ id: 'v1', number: '1.1.0' }], not_marked: ['Release 1.2.0 was not marked: look again.'], left: 3 } });
        expect(await runTynnPageAction(p, 'ws1', input({ releases: named }))).toEqual({ ok: true, page: null, marked: { marked: ['1.1.0'], notMarked: ['Release 1.2.0 was not marked: look again.'], left: 3 } });
        expect(calls).toEqual([{ path: `${P}/releases/published`, method: 'POST', body: { releases: named } }]);
    });

    it.each([[{}], [{ releases: [] }], [{ releases: [{ id: 'v1' }] }], [{ releases: [{ id: 'v1', number: '1', at: 5 }] }]])('asks nothing of Tynn with %j', async (body) => {
        const { p, calls } = ports({ status: 404, body: {} });
        expect((await runTynnPageAction(p, 'ws1', input(body))).ok).toBe(false);
        expect(calls).toEqual([]);
    });

    it('a refusal comes in Tynn\'s words; an answer that is not one is no success', async () => {
        const no = await runTynnPageAction(ports({ status: 404, body: {} }, { status: 422, body: { refused: true, code: 'state', message: 'Only a person marks it.' } }).p, 'ws1', input({ releases: named }));
        expect(no).toMatchObject({ ok: false, reason: 'Only a person marks it.' });
        const odd = await runTynnPageAction(ports({ status: 404, body: {} }, { status: 200, body: { done: true } }).p, 'ws1', input({ releases: named }));
        expect(odd).toMatchObject({ ok: false, reason: expect.stringContaining('did not say what it marked') });
        expect(parsePublishedMarked({ schema: 'release.published_marked.v1', marked: 'x' })).toBeNull();
    });
});

const view = (published: PublishedEarlierView | null | undefined): ReleasesView => ({ releases: [], totalSlices: 0, kind: null, waiting: [], ...(published === undefined ? {} : { published }) });
const draw = (published: PublishedEarlierView | null | undefined) => { const press = vi.fn(); act(() => root.render(<TynnReleasesPanel state={{ state: 'ready', view: view(published) }} onMarkPublished={press} />)); return press; };
const card = () => text('[data-published-earlier]');
const button = () => $('[data-mark-published]') as HTMLButtonElement | null;

describe('the card, in tynn.ai\'s words', () => {
    it('one release', () => {
        draw(seen([row(1)]));
        expect(text('[data-published-earlier] h2')).toBe('This release is already published on GitHub');
        expect(text('[data-published-earlier] header p')).toBe('Here it is still unfinished. GitHub has already published it, so this cannot be undone. Work that is open in it stays open.');
        expect(button()?.textContent).toBe('Mark as released');
        expect(text('[data-earlier="v1"]')).toContain(`Published ${momentDay('2026-12-01T10:00:00Z', { year: true })}`);
        expect($('[data-earlier="v1"] a')?.getAttribute('href')).toBe('https://github.com/acme/app/releases/tag/v1.1.0');
    });

    it('several: all of them', () => {
        draw(seen([row(1), row(2), row(3)]));
        expect(text('[data-published-earlier] h2')).toBe('These 3 releases are already published on GitHub');
        expect(text('[data-published-earlier] header p')).toBe('Here they are still unfinished. GitHub has already published them, so this marks all of them and cannot be undone. Work that is open in them stays open.');
        expect(button()?.textContent).toBe('Mark all 3 as released');
    });

    it('more than one press takes', () => {
        draw(seen([row(1), row(2), row(3)], { at_once: 2 }));
        expect(button()?.textContent).toBe('Mark the first 2 as released');
        expect(card()).toContain('so this cannot be undone. It marks 2 at a time.');
    });

    it('one whose tag is gone is named and never sent', () => {
        const press = draw(seen([row(1), row(2), row(3, { gone: true })]));
        expect(button()?.textContent).toBe('Mark 2 as released');
        expect(text('[data-earlier="v3"] [data-tag-gone]')).toBe('Its tag is not on GitHub any more, so it cannot be marked from there. It can be released here once its work is finished.');
        act(() => button()!.click());
        expect(press.mock.calls[0]![0].map((r: { id: string }) => r.id)).toEqual(['v1', 'v2']);
        draw(seen([row(3, { gone: true })]));
        expect(button()).toBeNull();
        expect(card()).not.toContain('undone');
    });

    it('a number given after the publication says so, with the day and what it was', () => {
        const day = momentDay('2026-12-09T08:00:00Z', { year: true });
        draw(seen([row(1, { numbered_at: '2026-12-09T08:00:00Z', number_before: '1.9.0' }), row(2, { numbered_at: '2026-12-09T08:00:00Z' }), row(3)]));
        expect(text('[data-earlier="v1"] [data-numbered-later]')).toBe(`Its number was changed here from 1.9.0 on ${day}, after it was published. Check that it is the same release.`);
        expect(text('[data-earlier="v2"] [data-numbered-later]')).toBe(`It got its number here on ${day}, after it was published. Check that it is the same release.`);
        expect($('[data-earlier="v3"] [data-numbered-later]')).toBeNull();
    });

    it('somebody who may not mark them sees them, with nothing to press and nothing about pressing', () => {
        draw(seen([row(1), row(2)], { can_mark: false }));
        expect(text('[data-published-earlier] header p')).toBe('Here they are still unfinished. Work that is open in them stays open.');
        expect(button()).toBeNull();
        expect($('[data-earlier="v2"]')).not.toBeNull();
    });

    it.each([[null], [undefined], [seen([])]])('nothing to name: no card (%#)', (published) => {
        draw(published);
        expect($('[data-published-earlier]')).toBeNull();
        expect($('[data-releases-state="empty"]')).not.toBeNull();
    });
});

describe('the press', () => {
    const two = seen([row(1), row(2, { numbered_at: '2026-12-09T08:00:00Z' })]);
    async function open(after: PublishedEarlierView, pageAct: (input: TynnPageActionInput) => Promise<unknown>) {
        let pressed = false;
        const reads: number[] = [];
        const tab = {
            page: async () => { reads.push(1); return { ok: true, page: 'releases', view: view(pressed ? after : two) }; },
            pageAct: vi.fn(async (_: string, input: TynnPageActionInput) => { pressed = true; return pageAct(input); }),
        };
        act(() => root.render(<TynnReleasesTab workspaceId="ws1" host={tab as never} />));
        await settle();
        return { tab, reads };
    }

    it('sends the ones shown, cannot be pressed twice, and they leave without a reload', async () => {
        let done: (v: unknown) => void = () => {};
        const { tab, reads } = await open(seen([]), () => new Promise((r) => { done = r; }));
        act(() => button()!.click());
        expect(button()!.disabled).toBe(true);
        act(() => button()!.click());
        expect(tab.pageAct.mock.calls).toEqual([['ws1', { action: 'releases.mark_published', body: { releases: [
            { id: 'v1', number: '1.1.0', at: '2026-12-01T10:00:00Z', numbered_at: null },
            { id: 'v2', number: '1.2.0', at: '2026-12-02T10:00:00Z', numbered_at: '2026-12-09T08:00:00Z' },
        ] } }]]);
        done({ ok: true, page: null, marked: { marked: ['1.1.0', '1.2.0'], notMarked: [], left: 0 } });
        await settle();
        expect(reads.length).toBe(2);
        expect($('[data-published-earlier]')).toBeNull();
        expect(text('[data-published-said]')).toBe('Marked as released: 1.1.0, 1.2.0.');
        expect($('[data-published-said]')?.getAttribute('role')).toBe('status');
    });

    it('says what was not marked and why, and how many are left', async () => {
        await open(seen([row(2)]), async () => ({ ok: true, page: null, marked: { marked: ['1.1.0'], notMarked: ['Release 1.2.0 was not marked: look again.'], left: 4 } }));
        act(() => button()!.click());
        await settle();
        expect(text('[data-published-said]')).toBe('Marked as released: 1.1.0. Press again for the 4 that are left.');
        expect(text('[data-published-refused]')).toBe('Release 1.2.0 was not marked: look again.');
        expect(button()?.disabled).toBe(false);
    });

    it.each([
        ['a refusal', async () => ({ ok: false, state: 'error', reason: 'Only a person marks it.' }), 'Only a person marks it.'],
        ['a computer that does not answer', async () => { throw new Error('closed'); }, 'No answer came.'],
    ])('%s is said, the page is read again and can be pressed again', async (_, act1, words) => {
        const { reads } = await open(two, act1);
        act(() => button()!.click());
        await settle();
        expect(text('[data-published-refused]')).toContain(words);
        expect(reads.length).toBe(2);
        expect(button()?.disabled).toBe(false);
    });
});
