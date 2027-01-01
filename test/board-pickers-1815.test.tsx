// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseBoard, parseDetail, type BoardActionInput, type BoardScope, type TynnBoardHost } from '../src/core/tynn-board.js';
import { parseHome, type TynnPageQuery } from '../src/core/tynn-pages.js';
import { runTynnBoardAction } from '../src/main/tynn-board-client.js';
import { TynnBoardTab } from '../src/renderer/components/TynnBoardPanel.js';
import { TynnHomePanel } from '../src/renderer/components/TynnHomePanel.js';
import { TynnHomeTab } from '../src/renderer/components/TynnTab.js';
import { boardJson, card, repoBoardJson, sliceJson } from './tynn-board-fixture.js';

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
    { id: 'older', number: '0.2.0', title: 'A page with the address', status: 'released', kind: 'roadmap' as const },
    { id: 'old', number: '0.3.0', title: 'The first shop', status: 'released', kind: 'roadmap' as const },
    { id: 'r1', number: '0.4.0', title: 'Returning customers', status: 'active', kind: 'roadmap' as const },
    { id: 'r2', number: '0.5.0', title: 'Order history on a phone', status: 'accepted', kind: 'roadmap' as const },
    { id: 'r9', number: '0.4.1', title: 'The wrong total', status: 'review', kind: 'hotfix' as const },
    { id: 'idea', number: '0.9.0', title: 'Somebody had an idea', status: 'draft', kind: 'roadmap' as const },
];
const LABEL = { older: 'v0.2.0 — A page with the address', old: 'v0.3.0 — The first shop', r1: 'v0.4.0 — Returning customers', r2: 'v0.5.0 — Order history on a phone', r9: 'Hotfix v0.4.1 — The wrong total' };
const CARDS = [card('a', 'ready'), card('b', 'running')];

interface World { refused?: string; scopes: BoardScope[]; asked: BoardActionInput[]; host: TynnBoardHost; releases: typeof RELEASES; hold: Array<() => void> | null; gone: string | null; broken: string | null }
function world(over: { repositories?: unknown } = {}): World {
    const w: World = { scopes: [], asked: [], releases: RELEASES, hold: null, gone: null, broken: null, host: undefined as never };
    w.host = {
        read: async (_ws, scope) => {
            w.scopes.push(scope);
            if (w.hold) await new Promise<void>((go) => w.hold!.push(go));
            if (w.broken !== null) return { ok: false, state: 'error', reason: w.broken };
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
const openBoard = open;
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
    // A field keeps the focus when something was chosen in it: pressed again, it has to offer the others, not only what it names.
    it.each([['pressed', () => act(() => field().click())], ['opened with the arrow key', () => key('ArrowDown')]])('right after a choice, with the focus still in it, the field %s offers the whole list', async (_how, again) => {
        const w = world(); await open(w); await enter();
        act(() => [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((o) => o.textContent === LABEL.r2)!.click());
        await settle();
        expect(offered()).toEqual([]);
        const asked = w.asked.filter((a) => a.action === 'releases.list').length;
        again(); await settle();
        expect(offered()).toEqual(['All releases', LABEL.r9, LABEL.r1, LABEL.r2]);
        expect(document.activeElement).toBe(field());
        expect(w.asked.filter((a) => a.action === 'releases.list')).toHaveLength(asked + 1);
    });

    it('closed with Escape, the field that is pressed offers the whole list again; a press while it is open changes nothing', async () => {
        await open(world()); await enter();
        type('phone');
        act(() => field().click());
        expect([field().value, offered()]).toEqual(['phone', [LABEL.r2]]);
        key('Escape'); await settle();
        expect(offered()).toEqual([]);
        act(() => field().click()); await settle();
        expect(offered()).toEqual(['All releases', LABEL.r9, LABEL.r1, LABEL.r2]);
    });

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

    it('"Include shipped" adds the shipped ones at once, the newest first', async () => {
        await open(world()); await include(); await enter();
        expect(offered()).toEqual(['All releases', LABEL.r9, LABEL.r1, LABEL.r2, LABEL.old, LABEL.older]);
    });

    it('typing part of a number or of a title narrows the list, and a search with no hit says so', async () => {
        await open(world()); await enter();
        type('phone'); expect(offered()).toEqual([LABEL.r2]);
        type('0.4'); expect(offered()).toEqual([LABEL.r9, LABEL.r1]);
        type('first shop'); expect(offered()).toEqual([]);
        expect($('[role="listbox"]').textContent).toBe('No release matches.');
    });

    it('a press chooses it: the board is read for it, the field names it, and "All releases" undoes it', async () => {
        const w = world(); await open(w);
        await pickRelease(LABEL.r2);
        expect(last(w)).toEqual({ release: 'r2' });
        expect(field().value).toBe(LABEL.r2);
        await pickRelease('All releases');
        expect(last(w)).toEqual({});
        expect(field().value).toBe('All releases');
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

describe('what is removed, or cannot be read, while the board is open', () => {
    const said = () => $('[data-tynn-gone]')?.textContent ?? null;
    const again = async () => { act(() => $('[data-tynn-board-again]').click()); await settle(); };
    const keptNow = () => JSON.parse(window.localStorage.getItem('genie.tynn.board:ws1')!) as unknown;

    it('a failed read keeps the pickers, says why, forgets nothing and can be tried again', async () => {
        const w = world(); await open(w); await pickRepo('repo2'); await pickRelease(LABEL.r1);
        w.broken = 'Tynn did not answer.';
        act(() => $('[data-tynn-refresh]').click()); await settle();
        expect($('[data-tynn-board-state="error"]').textContent).toBe('Tynn did not answer.');
        expect([chosenRepo(), field().value]).toEqual([['repo2'], LABEL.r1]);
        w.broken = null;
        await again();
        expect(last(w)).toEqual({ repo: 'repo2', release: 'r1' });
        expect([$('[data-tynn-card="a"]') !== null, chosenRepo(), keptNow()]).toEqual([true, ['repo2'], { repo: 'repo2', release: 'r1', shipped: false }]);
    });

    it('one failed read right at the opening does not erase the kept repository either', async () => {
        await open(world()); await pickRepo('repo2'); close(); fresh();
        const w = world(), read = w.host.read; let first = true;
        w.host = { ...w.host, read: async (ws, scope) => { if (first) { first = false; w.scopes.push(scope); return { ok: false, state: 'error', reason: 'Tynn did not answer.' }; } return read(ws, scope); } };
        await open(w);
        expect([chosenRepo(), keptNow()]).toEqual([['repo2'], { repo: 'repo2', shipped: false }]);
    });

    it('a repository that is gone gives way to all of them, and that is said until another board is chosen', async () => {
        const w = world(); await open(w); await pickRepo('repo2');
        w.gone = 'repo2';
        act(() => $('[data-tynn-refresh]').click()); await settle();
        expect([last(w), chosenRepo(), $('[data-tynn-card="a"]') !== null]).toEqual([{}, ['all'], true]);
        expect(said()).toBe('That repository is no longer in this project. The board shows all repositories.');
        await pickRepo('repo1');
        expect(said()).toBeNull();
    });

    it('a release that is gone gives way to all of them, and that is said', async () => {
        const w = world(); await open(w); await pickRelease(LABEL.r2);
        w.releases = RELEASES.filter((r) => r.id !== 'r2');
        act(() => $('[data-tynn-refresh]').click()); await settle();
        expect([last(w), field().value]).toEqual([{}, 'All releases']);
        expect(said()).toBe('That release is no longer in this project. The board shows all releases.');
    });

    it('a board error with no repository chosen can be tried again too', async () => {
        const w = world(); w.broken = 'Tynn did not answer.'; await open(w);
        expect(chosenRepo()).toEqual(['all']);
        w.broken = null; await again();
        expect($('[data-tynn-card="a"]')).not.toBeNull();
    });
});

describe('the bar stands still', () => {
    it('"All" is pressed at once, before Tynn has answered', async () => {
        const w = world(); await open(w); await pickRepo('repo1');
        w.hold = [];
        act(() => $('[data-tynn-repo-pick="all"]').click());
        expect(chosenRepo()).toEqual(['all']);
        const held = w.hold; w.hold = null; held.forEach((go) => go()); await settle();
    });

    it('choosing a release puts nothing into the bar: Edit is there before, and can be pressed once there is one to edit', async () => {
        await open(world());
        const controls = () => [...document.querySelectorAll('[data-tynn-bar] button, [data-tynn-bar] input')].map((el) => [...el.attributes].map((a) => a.name).filter((n) => n.startsWith('data-tynn')).join() || el.tagName);
        const before = controls(), edit = () => $<HTMLButtonElement>('[data-tynn-release-edit]');
        expect(edit().disabled).toBe(true);
        await pickRelease(LABEL.r1);
        expect(controls()).toEqual(before);
        expect(edit().disabled).toBe(false);
    });
});

describe('the focus and an opened Slice', () => {
    const withDetail = (w: World) => { const read = w.host.read; w.host = { ...w.host, read: async (ws, scope) => { const r = await read(ws, scope); return r.ok && scope.focus ? { ...r, detail: parseDetail(sliceJson('a')) } : r; } }; return w; };
    const opens = () => $<HTMLButtonElement>('[data-tynn-open="a"]');
    it('goes back to its card when it is closed', async () => {
        await open(withDetail(world()));
        act(() => { opens().focus(); opens().click(); }); await settle();
        const close = $<HTMLButtonElement>('[data-tynn-detail-close]');
        act(() => { close.focus(); close.click(); }); await settle();
        expect($('[data-tynn-detail]')).toBeNull();
        expect(document.activeElement).toBe(opens());
    });
    it('goes into it where it covers the board, and stays where the person is beside it', async () => {
        await open(withDetail(world()));
        act(() => { opens().focus(); opens().click(); }); await settle();
        expect(document.activeElement).toBe(opens());
        act(() => $('[data-tynn-detail-close]').click()); await settle();
        $('[data-tynn-board="pull"]').style.visibility = 'hidden';
        act(() => { opens().focus(); opens().click(); }); await settle();
        expect(document.activeElement).toBe($('[data-tynn-detail]'));
    });
});

describe('where the lists come from', () => {
    const ports = (answers: Record<string, unknown>, calls: string[]) => ({
        signedIn: () => true, projectFor: () => 'p1',
        request: async (path: string) => { calls.push(path); const body = answers[path]; return { ok: body !== undefined, status: body === undefined ? 404 : 200, json: async () => body }; },
    });
    it('the repositories from the Home\'s Details, named as the board names them', async () => {
        const repositories = [{ id: 'a', url: 'https://github.com/riverside/storefront.git' }, { id: 'b', url: 'git@git.example.test:riverside/prices' }, { id: 'c', url: '' }, { url: 'https://github.com/x/y' }];
        const r = await runTynnBoardAction(ports({ '/api/v1/projects/p1/home?section=details': { project_id: 'p1', section: 'details', details: { repositories } } }, []), 'w', { action: 'repositories.list', ids: {} });
        expect(r).toEqual({ ok: true, repositories: [{ id: 'a', name: 'riverside/storefront' }, { id: 'b', name: 'riverside/prices' }, { id: 'c', name: 'c' }] });
    });
});

describe('the Home has the same picker', () => {
    // Tynn does not say on its Home which release is a hotfix.
    const HOME_R9 = 'v0.4.1 — The wrong total';
    const home = (release: string) => parseHome({ project_id: 'p1', section: 'dashboard', details: null, dashboard: {
        range: 30, metrics: {}, taskBreakdown: {}, sliceStates: {}, sparkline: [], charts: {}, releaseComparison: [], attention: [], recentActivity: [],
        availableReleases: [...RELEASES].reverse(),
        release: { ...RELEASES.find((r) => r.id === release)!, completed_tasks: 1, total_tasks: 2, completed_slices: 0, total_slices: 1, burndown: {}, window: {}, forecast: { tone: 'on_track', label: 'On track', remaining_tasks: 1 } },
    } })!;
    it('searched, without shipped ones until asked, and choosing one asks for it; "All releases" is not offered there', async () => {
        const asked: TynnPageQuery[] = [];
        const open = async () => { act(() => root.render(<TynnHomeTab workspaceId="ws1" host={{ ...world().host, page: async (_ws, _page, q) => { asked.push(q as TynnPageQuery); return { ok: true, page: 'home', view: home('r1') }; } }} />)); await settle(); };
        await open();
        expect(field().value).toBe(LABEL.r1);
        await enter(); expect(offered()).toEqual([LABEL.r1, HOME_R9, LABEL.r2]);
        act(() => field().blur());
        await include(); await pickRelease(LABEL.old);
        expect(asked.at(-1)).toEqual({ section: 'dashboard', range: '30', release: 'old' });
        // Kept with the board's: it is the same wish.
        close(); fresh(); await open(); await enter();
        expect(offered().slice(-2)).toEqual([LABEL.old, LABEL.older]);
        act(() => field().blur());
        close(); fresh(); await openBoard(world()); await enter();
        expect(offered()).toContain(LABEL.old);
    });
    it('names a shipped release the page is about', () => {
        act(() => root.render(<TynnHomePanel state={{ state: 'ready', view: home('old') }} onQuery={() => undefined} onSave={() => undefined} />));
        expect(field().value).toBe(LABEL.old);
    });
});
