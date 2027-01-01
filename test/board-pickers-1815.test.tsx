// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseBoard, type BoardActionInput, type BoardScope, type TynnBoardHost } from '../src/core/tynn-board.js';
import { parseHome, type TynnPageQuery } from '../src/core/tynn-pages.js';
import { runTynnBoardAction } from '../src/main/tynn-board-client.js';
import { TynnBoardTab } from '../src/renderer/components/TynnBoardPanel.js';
import { TynnHomePanel } from '../src/renderer/components/TynnHomePanel.js';
import { boardJson, card, repoBoardJson } from './tynn-board-fixture.js';

/**
 * Tynn #1815: the board's bar in the Tynn tab offers the repository and the release it is about, as tynn.ai's does: the release
 * picker is searched by typing and leaves shipped releases out until "Include shipped" is on. What was chosen is kept.
 */
let host: HTMLDivElement, root: Root;
const fresh = () => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); };
const close = () => { act(() => root.unmount()); host.remove(); };
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); fresh(); });
afterEach(close);

const REPOS = [{ id: 'repo1', name: 'riverside/storefront' }, { id: 'repo2', name: 'riverside/price-import-for-every-supplier' }];
const RELEASES = [
    { id: 'old', number: '0.3.0', title: 'The first shop', status: 'released', kind: 'roadmap' as const },
    { id: 'r1', number: '0.4.0', title: 'Returning customers', status: 'active', kind: 'roadmap' as const },
    { id: 'r2', number: '0.5.0', title: 'Order history on a phone', status: 'accepted', kind: 'roadmap' as const },
    { id: 'r9', number: '0.4.1', title: 'The wrong total', status: 'review', kind: 'hotfix' as const },
    { id: 'idea', number: '0.9.0', title: 'Somebody had an idea', status: 'draft', kind: 'roadmap' as const },
];
const LABEL = { old: 'v0.3.0 — The first shop', r1: 'v0.4.0 — Returning customers', r2: 'v0.5.0 — Order history on a phone', r9: 'v0.4.1 — The wrong total' };
const CARDS = [card('a', 'ready'), card('b', 'running')];

interface World { refused?: string; scopes: BoardScope[]; asked: BoardActionInput[]; host: TynnBoardHost; releases: typeof RELEASES; hold: Array<() => void> | null; gone: string | null }
function world(over: { repositories?: unknown } = {}): World {
    const w: World = { scopes: [], asked: [], releases: RELEASES, hold: null, gone: null, host: undefined as never };
    w.host = {
        read: async (_ws, scope) => {
            w.scopes.push(scope);
            if (w.hold) await new Promise<void>((go) => w.hold!.push(go));
            if (scope.repo !== undefined && scope.repo === w.gone) return { ok: false, state: 'signed-out', reason: 'Tynn did not show this board.' };
            const repo = REPOS.find((r) => r.id === scope.repo);
            return { ok: true, view: parseBoard(repo ? repoBoardJson(CARDS, { repository_id: repo.id, repository: { ...repo, rules_url: null } }) : boardJson(CARDS), scope)! };
        },
        act: async (_ws, input) => {
            w.asked.push(input);
            if (input.action === 'releases.list') return w.refused ? { ok: false, state: 'error', reason: w.refused } : { ok: true, releases: w.releases };
            if (input.action === 'repositories.list') return 'repositories' in over ? over.repositories as never : { ok: true, repositories: REPOS };
            return { ok: true };
        },
    };
    return w;
}
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const open = async (w: World) => { act(() => root.render(<TynnBoardTab workspaceId="ws1" host={w.host} />)); await settle(); };
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const repos = () => [...document.querySelectorAll<HTMLElement>('[data-tynn-repo-pick]')];
const pickRepo = async (id: string) => { act(() => $(`[data-tynn-repo-pick="${id}"]`).click()); await settle(); };
const chosenRepo = () => repos().filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.getAttribute('data-tynn-repo-pick'));
const field = () => $<HTMLInputElement>('[data-release-picker] input');
const enter = async () => { act(() => field().focus()); await settle(); };
const offered = () => [...document.querySelectorAll('[role="listbox"] [role="option"]')].map((o) => o.textContent);
const type = (text: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(), text);
    field().dispatchEvent(new Event('input', { bubbles: true }));
});
const key = (name: string) => act(() => { field().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })); });
const pickRelease = async (label: string) => {
    await enter();
    const option = [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((o) => o.textContent === label)!;
    act(() => { option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); });
    act(() => option.click());
    await settle();
    act(() => field().blur());
};
const include = async () => { act(() => $('[data-include-shipped] input, [data-include-shipped] [role="checkbox"]').click()); await settle(); };
const last = (w: World) => w.scopes[w.scopes.length - 1];

describe('the repository', () => {
    it('with more than one, all of them and each by its name are offered; one press chooses, one press undoes it', async () => {
        const w = world(); await open(w);
        expect(repos().map((b) => [b.textContent, b.title])).toEqual([['All', 'All repositories'], ['storefront', 'riverside/storefront'], ['price-import-for-every-supplier', 'riverside/price-import-for-every-supplier']]);
        expect(chosenRepo()).toEqual(['all']);
        await pickRepo('repo2');
        expect(last(w)).toEqual({ repo: 'repo2' });
        expect(chosenRepo()).toEqual(['repo2']);
        await pickRepo('all');
        expect(last(w)).toEqual({});
        expect(chosenRepo()).toEqual(['all']);
    });

    it('with one, or where Tynn does not tell them, nothing is offered and the board is there', async () => {
        for (const repositories of [{ ok: true, repositories: REPOS.slice(0, 1) }, { ok: false, state: 'signed-out', reason: 'no' }]) {
            const w = world({ repositories }); await open(w);
            expect(repos()).toEqual([]);
            expect($('[data-tynn-repo="all"]').textContent).toBe('All repositories');
            expect($('[data-tynn-card="a"]')).not.toBeNull();
            close(); fresh();
        }
    });
});

describe('the release', () => {
    it('all of them first, hotfixes before the roadmap, no shipped one and no draft; the field says all while none is chosen', async () => {
        await open(world());
        expect(field().value).toBe('All releases');
        await enter();
        expect(offered()).toEqual(['All releases', LABEL.r9, LABEL.r1, LABEL.r2]);
    });

    it('a list that cannot be read is said beside the picker, with the reason; the next time it is opened it is read again', async () => {
        const w = world(); w.refused = 'Tynn did not answer.'; await open(w);
        expect($('[data-releases-unread]').textContent).toBe('The list of releases could not be read: Tynn did not answer.');
        expect($('[data-tynn-card="a"]')).not.toBeNull();
        delete w.refused;
        await enter();
        expect($('[data-releases-unread]')).toBeNull();
        expect(offered()).toEqual(['All releases', LABEL.r9, LABEL.r1, LABEL.r2]);
    });

    it('"Include shipped" adds the shipped ones at once', async () => {
        await open(world()); await include(); await enter();
        expect(offered()).toEqual(['All releases', LABEL.r9, LABEL.r1, LABEL.r2, LABEL.old]);
    });

    it('typing part of a number or of a title narrows the list, and a search with no hit says so', async () => {
        await open(world()); await enter();
        type('phone'); expect(offered()).toEqual([LABEL.r2]);
        type('0.4'); expect(offered()).toEqual([LABEL.r9, LABEL.r1]);
        type('first shop'); expect(offered()).toEqual([]);
        expect($('[role="listbox"]').textContent).toBe('No release matches.');
    });

    it('a press chooses it: the board is read for it, the field names it, and one press shows every release again', async () => {
        const w = world(); await open(w);
        await pickRelease(LABEL.r2);
        expect(last(w)).toEqual({ release: 'r2' });
        expect(field().value).toBe(LABEL.r2);
        act(() => $('[data-tynn-release-clear]').click()); await settle();
        expect(last(w)).toEqual({});
        expect(field().value).toBe('All releases');
        await pickRelease(LABEL.r2); await pickRelease('All releases');
        expect(last(w)).toEqual({});
    });

    it('the keyboard alone searches, chooses and closes', async () => {
        const w = world(); await open(w); await enter();
        type('returning'); key('ArrowDown'); key('Enter'); await settle();
        expect(last(w)).toEqual({ release: 'r1' });
        expect(document.querySelector('[role="listbox"]')).toBeNull();
    });

    it('leaving the field without choosing keeps the chosen one and its name', async () => {
        const w = world(); await open(w); await pickRelease(LABEL.r1);
        const read = w.scopes.length;
        await enter(); type('zzz'); act(() => field().blur()); await settle();
        expect(field().value).toBe(LABEL.r1);
        expect(w.scopes.length).toBe(read);
    });

    it('chosen and then shipped, it stays chosen and named, though the list leaves it out', async () => {
        const w = world(); await open(w); await pickRelease(LABEL.r1);
        w.releases = RELEASES.map((r) => (r.id === 'r1' ? { ...r, status: 'released' } : r));
        await enter();
        expect(offered()).toEqual(['All releases', LABEL.r9, LABEL.r2]);
        act(() => field().blur()); await settle();
        expect(field().value).toBe(LABEL.r1);
        expect(last(w)).toEqual({ release: 'r1' });
    });
});

describe('both', () => {
    it('work together and with a lens, and stay when a Slice is opened and closed', async () => {
        const w = world(); await open(w);
        await pickRepo('repo1'); await pickRelease(LABEL.r1);
        act(() => $('[data-tynn-lens="mine"]').click()); await settle();
        expect(last(w)).toEqual({ repo: 'repo1', release: 'r1', lens: 'mine' });
        act(() => $('[data-tynn-open="a"]').click()); await settle();
        expect(last(w)).toEqual({ repo: 'repo1', release: 'r1', lens: 'mine', focus: 'slice:a' });
        expect([chosenRepo(), field().value]).toEqual([['repo1'], LABEL.r1]);
    });

    it('are there again when the board is opened the next time, for this workspace only', async () => {
        const w = world(); await open(w);
        await pickRepo('repo1'); await pickRelease(LABEL.r1); await include();
        close(); fresh();
        const again = world(); await open(again);
        expect(again.scopes[0]).toEqual({ repo: 'repo1', release: 'r1' });
        expect([chosenRepo(), field().value]).toEqual([['repo1'], LABEL.r1]);
        await enter(); expect(offered()).toContain(LABEL.old);
        act(() => root.render(<TynnBoardTab key="other" workspaceId="ws2" host={again.host} />)); await settle();
        expect(last(again)).toEqual({});
    });

    it('a kept repository or release that is gone from the project gives way to all of them', async () => {
        await open(world()); await pickRepo('repo2'); await pickRelease(LABEL.r2);
        close(); fresh();
        const w = world(); w.gone = 'repo2'; w.releases = RELEASES.filter((r) => r.id !== 'r2');
        await open(w);
        expect(last(w)).toEqual({});
        expect([chosenRepo(), field().value]).toEqual([['all'], 'All releases']);
        expect($('[data-tynn-card="a"]')).not.toBeNull();
    });

    it('the board on screen stands back while another is read, and one that comes late is not drawn over it', async () => {
        const w = world(); await open(w);
        const busy = () => $('[data-tynn-lanes]').parentElement!.getAttribute('aria-busy');
        expect(busy()).toBe('false');
        w.hold = [];
        act(() => $('[data-tynn-repo-pick="repo1"]').click()); await settle();
        act(() => $('[data-tynn-repo-pick="repo2"]').click()); await settle();
        expect([chosenRepo(), busy()]).toEqual([['repo2'], 'true']);
        const [first, second] = w.hold; w.hold = null;
        second!(); await settle();
        expect([$('[data-tynn-repo-pick="repo2"]').getAttribute('aria-pressed'), busy()]).toEqual(['true', 'false']);
        first!(); await settle();
        expect([chosenRepo(), busy()]).toEqual([['repo2'], 'false']);
    });
});

describe('where the lists come from', () => {
    const ports = (answers: Record<string, unknown>, calls: string[]) => ({
        signedIn: () => true, projectFor: () => 'p1',
        request: async (path: string) => { calls.push(path); const body = answers[path]; return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body }; },
    });
    const row = (n: number) => ({ id: `r${n}`, number: `0.${n}.0`, title: `Release ${n}`, status: 'accepted', release_kind: 'roadmap' });
    it('every release, also when Tynn answers them a page at a time', async () => {
        const calls: string[] = [], at = '/api/v1/projects/p1/releases?limit=100';
        const r = await runTynnBoardAction(ports({ [at]: { data: [row(1), row(2)], paging: { next: 'c=2' } }, [`${at}&cursor=c%3D2`]: { data: [row(3)] } }, calls), 'w', { action: 'releases.list', ids: {} });
        expect(r.ok && r.releases?.map((x) => x.id)).toEqual(['r1', 'r2', 'r3']);
        expect(calls).toHaveLength(2);
    });
    it('a list that cannot be read to its end is said, never shown as the whole', async () => {
        const at = '/api/v1/projects/p1/releases?limit=100', list = { data: [row(1)], paging: { next: 'c=2' } };
        for (const second of [undefined, { hello: 'there' }, { data: [row(2)], paging: { next: 'c=2' } }]) {
            const r = await runTynnBoardAction(ports({ [at]: list, [`${at}&cursor=c%3D2`]: second }, []), 'w', { action: 'releases.list', ids: {} });
            expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/[a-z]/) });
        }
    });
    it('the repositories from the Home\'s Details, named as the board names them', async () => {
        const repositories = [{ id: 'a', url: 'https://github.com/riverside/storefront.git' }, { id: 'b', url: 'git@git.example.test:riverside/prices' }, { id: 'c', url: '' }, { url: 'https://github.com/x/y' }];
        const r = await runTynnBoardAction(ports({ '/api/v1/projects/p1/home?section=details': { project_id: 'p1', section: 'details', details: { repositories } } }, []), 'w', { action: 'repositories.list', ids: {} });
        expect(r).toEqual({ ok: true, repositories: [{ id: 'a', name: 'riverside/storefront' }, { id: 'b', name: 'riverside/prices' }, { id: 'c', name: 'c' }] });
    });
});

describe('the Home has the same picker', () => {
    const home = (release: string) => parseHome({ project_id: 'p1', section: 'dashboard', details: null, dashboard: {
        range: 30, metrics: {}, taskBreakdown: {}, sliceStates: {}, sparkline: [], charts: {}, releaseComparison: [], attention: [], recentActivity: [],
        availableReleases: [RELEASES[2], RELEASES[1], RELEASES[0]],
        release: { ...RELEASES.find((r) => r.id === release)!, completed_tasks: 1, total_tasks: 2, completed_slices: 0, total_slices: 1, burndown: {}, window: {}, forecast: { tone: 'on_track', label: 'On track', remaining_tasks: 1 } },
    } })!;
    it('searched, without shipped ones until asked, and choosing one asks for it; "All releases" is not offered there', async () => {
        const asked: TynnPageQuery[] = [];
        act(() => root.render(<TynnHomePanel state={{ state: 'ready', view: home('r1') }} onQuery={(q) => asked.push(q)} onSave={() => undefined} />));
        expect(field().value).toBe(LABEL.r1);
        await enter(); expect(offered()).toEqual([LABEL.r1, LABEL.r2]);
        act(() => field().blur());
        await include(); await pickRelease(LABEL.old);
        expect(asked).toEqual([{ section: 'dashboard', range: '30', release: 'old' }]);
    });
    it('names a shipped release the page is about', () => {
        act(() => root.render(<TynnHomePanel state={{ state: 'ready', view: home('old') }} onQuery={() => undefined} onSave={() => undefined} />));
        expect(field().value).toBe(LABEL.old);
    });
});
