// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { releaseChoices, type PickableRelease } from '../src/core/release-picker.js';
import { parseBoard, type BoardActionInput, type BoardScope, type TynnBoardHost } from '../src/core/tynn-board.js';
import { parseHome, type TynnTabHost } from '../src/core/tynn-pages.js';
import { runTynnBoardAction } from '../src/main/tynn-board-client.js';
import { TynnBoardPanel, TynnBoardTab } from '../src/renderer/components/TynnBoardPanel.js';
import { TynnHomeTab } from '../src/renderer/components/TynnTab.js';
import { boardJson, card, repoBoardJson } from './tynn-board-fixture.js';

/**
 * Tynn #1815: the releases to choose from stand in one order on the board and on the Home. Tynn counts its own `order` in every
 * repository, and hotfixes apart, so the order of its list says nothing of time. And choosing a release moves no column.
 */
const SIGNS = '0123456789abcdefghjkmnpqrstvwxyz';
/** An id as Tynn gives it: the time it was made, then the rest. */
const made = (day: string, rest: string): string => {
    let ms = Date.parse(day), time = '';
    for (let i = 0; i < 10; i++) { time = SIGNS[ms % 32]! + time; ms = Math.floor(ms / 32); }
    return time + rest.padStart(16, '0');
};
type Row = PickableRelease & { readonly number: string; readonly kind: 'roadmap' | 'hotfix' };
const row = (number: string, status: string, day: string, kind: 'roadmap' | 'hotfix' = 'roadmap', releasedAt?: string | null): Row =>
    ({ id: made(day, number.replaceAll('.', '')), number, title: `Title ${number}`, status, kind, ...(releasedAt === undefined ? {} : { releasedAt }) });
const numbers = (list: readonly PickableRelease[], shipped = true) => releaseChoices(list, shipped).map((c) => /v([0-9.]+)/.exec(c.label)![1]);

describe('one order', () => {
    // As Tynn sends them: by a counter of their own in the shop's repository, in the printer's, and for the hotfixes.
    const shop = [row('1.0', 'released', '2026-03-01', 'roadmap', '2026-04-01T10:00:00Z'), row('1.1', 'released', '2026-04-02', 'roadmap', '2026-09-01T10:00:00Z'), row('1.2', 'active', '2026-09-02')];
    const printer = [row('7.0', 'released', '2026-02-01', 'roadmap', '2026-08-01T10:00:00Z'), row('7.1', 'accepted', '2026-10-01')];
    const hotfixes = [row('1.0.1', 'released', '2026-04-05', 'hotfix', '2026-04-06T10:00:00Z'), row('1.1.1', 'review', '2026-09-03', 'hotfix')];
    const all = [...hotfixes, ...shop, ...printer];

    it('not shipped: hotfixes first, then the one made last first; shipped after them, the one that went out last first', () => {
        expect(numbers(all)).toEqual(['1.1.1', '7.1', '1.2', '1.1', '7.0', '1.0.1', '1.0']);
        expect(numbers([...all].reverse())).toEqual(numbers(all));
        expect(numbers(all, false)).toEqual(['1.1.1', '7.1', '1.2']);
    });

    it('where Tynn does not say when one went out, the day it was made counts, which its id begins with', () => {
        const unsaid = all.map(({ releasedAt: _, ...rest }) => rest);
        expect(numbers(unsaid)).toEqual(['1.1.1', '7.1', '1.2', '1.0.1', '1.1', '1.0', '7.0']);
        // Only one lacks it: made in May, it stands between the one of August and the one of April.
        expect(numbers([...all, row('1.0.5', 'released', '2026-05-01', 'roadmap', null)])).toEqual(['1.1.1', '7.1', '1.2', '1.1', '7.0', '1.0.5', '1.0.1', '1.0']);
        expect(numbers([{ ...row('3.0', 'released', '2026-06-01'), id: made('2026-06-01', '3').toUpperCase() }, ...all])[5]).toBe('3.0');
    });

    it('the day it went out comes with Tynn\'s list, and a title is text as a person wrote it', async () => {
        const data = [{ id: 'a', number: '1.0', title: 'R&amp;D', status: 'released', release_kind: 'roadmap', released_at: '2026-04-01T10:00:00Z' }, { id: 'b', number: '1.1', title: 'B', status: 'active', release_kind: 'hotfix', released_at: null }, { id: 'c', number: '1.2', title: 'C', status: 'active' }];
        const r = await runTynnBoardAction({ signedIn: () => true, projectFor: () => 'p1', request: async () => ({ ok: true, status: 200, json: async () => ({ data, paging: null }) }) }, 'w', { action: 'releases.list', ids: {} });
        expect(r).toEqual({ ok: true, releases: [
            { id: 'a', number: '1.0', title: 'R&D', status: 'released', kind: 'roadmap', releasedAt: '2026-04-01T10:00:00Z' },
            { id: 'b', number: '1.1', title: 'B', status: 'active', kind: 'hotfix', releasedAt: null },
            { id: 'c', number: '1.2', title: 'C', status: 'active', kind: 'roadmap', releasedAt: null },
        ] });
    });
});

let host: HTMLDivElement, root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const field = () => $<HTMLInputElement>('[data-release-picker] input')!;
const enter = async () => { act(() => field().focus()); await settle(); };
const leave = async () => { act(() => field().blur()); await settle(); };
const offered = () => [...document.querySelectorAll('[role="listbox"] [role="option"]')].map((o) => o.textContent);

describe('the Home offers what the board offers', () => {
    const NOW = row('2.0', 'active', '2026-09-01'), LATER = row('2.1', 'accepted', '2026-10-01'), HOT = row('1.9.1', 'review', '2026-08-01', 'hotfix');
    const FIRST = row('1.8', 'released', '2026-02-01', 'roadmap', '2026-09-20T00:00:00Z'), SECOND = row('1.9', 'released', '2026-03-01', 'roadmap', '2026-05-01T00:00:00Z');
    const LIST = [FIRST, SECOND, HOT, NOW, LATER];
    const world = (about: Row = NOW) => {
        const asked: BoardActionInput[] = [], w = { refused: null as string | null, hold: null as null | Array<() => void>, asked, host: undefined as unknown as TynnTabHost };
        const view = parseHome({ project_id: 'p1', section: 'dashboard', details: null, dashboard: {
            range: 30, metrics: {}, taskBreakdown: {}, sliceStates: {}, sparkline: [], charts: {}, releaseComparison: [], attention: [], recentActivity: [],
            availableReleases: [LATER, NOW, HOT, SECOND, FIRST].map(({ id, number, title, status }) => ({ id, number, title, status })),
            release: { id: about.id, number: about.number, title: about.title, status: about.status, completed_tasks: 1, total_tasks: 2, completed_slices: 0, total_slices: 1, burndown: {}, window: {}, forecast: { tone: 'on_track', label: 'On track', remaining_tasks: 1 } },
        } })!;
        w.host = {
            read: async () => ({ ok: false, state: 'error', reason: 'not asked for' }),
            page: async () => ({ ok: true, page: 'home', view }),
            act: async (_ws: string, input: BoardActionInput) => {
                asked.push(input);
                if (w.hold) await new Promise<void>((go) => w.hold!.push(go));
                return w.refused === null ? { ok: true, releases: LIST } : { ok: false, state: 'error', reason: w.refused };
            },
        } as unknown as TynnTabHost;
        return w;
    };
    const open = async (w: ReturnType<typeof world>) => { act(() => root.render(<TynnHomeTab workspaceId="ws1" host={w.host} />)); await settle(); };
    const include = async () => { act(() => $('[data-include-shipped] input, [data-include-shipped] [role="checkbox"]')!.click()); await settle(); };
    const said = () => $('[data-releases-unread]')?.textContent ?? null;

    it('from the same list: a hotfix is named as one, and the shipped ones stand by the day they went out', async () => {
        const w = world(); await open(w); await include(); await enter();
        expect(offered()).toEqual(['Hotfix v1.9.1 — Title 1.9.1', 'v2.1 — Title 2.1', 'v2.0 — Title 2.0', 'v1.8 — Title 1.8', 'v1.9 — Title 1.9']);
        expect(w.asked.every((a) => a.action === 'releases.list')).toBe(true);
    });

    it('a hotfix the page is about is called one in the field', async () => {
        await open(world(HOT));
        expect(field().value).toBe('Hotfix v1.9.1 — Title 1.9.1');
    });

    it('until that list is there, and when it cannot be read, the page\'s own releases are offered in the same order, and the reason is said', async () => {
        const w = world(); w.hold = []; w.refused = 'Tynn did not answer.';
        await open(w); await include(); await enter();
        const own = ['v2.1 — Title 2.1', 'v2.0 — Title 2.0', 'v1.9.1 — Title 1.9.1', 'v1.9 — Title 1.9', 'v1.8 — Title 1.8'];
        expect([offered(), said()]).toEqual([own, null]);
        const held = w.hold; w.hold = null; held.forEach((go) => go()); await settle();
        expect([offered(), said()]).toEqual([own, 'The list of releases could not be read: Tynn did not answer.']);
        w.refused = null;
        await leave(); await enter();
        expect([offered()[0], said()]).toEqual(['Hotfix v1.9.1 — Title 1.9.1', null]);
    });
});

describe('Proposed stays as the person had it', () => {
    const FLOW = [card('p', 'proposed'), card('a', 'ready')], ONLY = [card('q', 'proposed')];
    const OLD = row('1.0', 'released', '2026-02-01'), NOW = row('2.0', 'active', '2026-09-01');
    const scopes: BoardScope[] = [];
    /** All repositories and repo1 have work in the flow, repo2 has none; nothing of the old release is on any board. */
    const shop: TynnBoardHost = {
        read: async (_ws, scope) => {
            scopes.push(scope);
            const cards = scope.release === OLD.id || scope.lens === 'mine' ? [] : scope.repo === 'repo2' ? ONLY : FLOW;
            const repository = scope.repo === undefined ? null : { id: scope.repo, name: `shop/${scope.repo}`, rules_url: null };
            return { ok: true, view: parseBoard(repository ? repoBoardJson(cards, { repository_id: repository.id, repository }) : boardJson(cards), scope)! };
        },
        act: async (_ws, input) => (input.action === 'repositories.list' ? { ok: true, repositories: [{ id: 'repo1', name: 'shop/one' }, { id: 'repo2', name: 'shop/two' }] } : { ok: true, releases: [OLD, NOW] }),
    };
    const columns = () => [...document.querySelectorAll('[data-tynn-lanes] > [data-tynn-column]')].map((c) => c.getAttribute('data-tynn-column'));
    const isOpen = () => columns().includes('proposed');
    const press = async (sel: string) => { act(() => $(sel)!.click()); await settle(); };
    const start = async (kept: object = {}) => { window.localStorage.setItem('genie.tynn.board:ws1', JSON.stringify({ shipped: true, ...kept })); act(() => root.render(<TynnBoardTab workspaceId="ws1" host={shop} />)); await settle(); };
    const pick = async (words: string) => {
        await enter();
        const option = [...document.querySelectorAll<HTMLElement>('[role="listbox"] [role="option"]')].find((o) => o.textContent === words)!;
        act(() => option.click()); await settle(); await leave();
    };

    it('an old release that leaves the board empty opens nothing, and no column moves; a lens with no Slices neither', async () => {
        await start();
        const before = columns();
        expect(isOpen()).toBe(false);
        await pick('v1.0 — Title 1.0');
        expect([scopes.at(-1)?.release, document.querySelectorAll('[data-tynn-card]').length]).toEqual([OLD.id, 0]);
        expect(columns()).toEqual(before);
        await pick('All releases');
        await press('[data-tynn-lens="mine"]');
        expect(columns()).toEqual(before);
    });

    it('opened by the person it stays open with every release and lens, and closed it stays closed', async () => {
        await start();
        await press('[data-tynn-proposed-toggle]');
        await pick('v2.0 — Title 2.0'); expect(isOpen()).toBe(true);
        await press('[data-tynn-lens="mine"]'); expect(isOpen()).toBe(true);
        await press('[data-tynn-proposed-toggle]');
        await pick('All releases'); expect(isOpen()).toBe(false);
    });

    it('each repository has its own: one with nothing but proposed Slices opens it by itself, and is found again as it was left', async () => {
        await start();
        await press('[data-tynn-repo-pick="repo2"]'); expect(isOpen()).toBe(true);
        await press('[data-tynn-proposed-toggle]'); expect(isOpen()).toBe(false);
        await press('[data-tynn-repo-pick="repo1"]'); await press('[data-tynn-proposed-toggle]'); expect(isOpen()).toBe(true);
        await press('[data-tynn-repo-pick="repo2"]'); expect(isOpen()).toBe(false);
        await press('[data-tynn-repo-pick="repo1"]'); expect(isOpen()).toBe(true);
    });

    it('a board that is first seen with an old release chosen is not taken for one with nothing in its flow', async () => {
        await start({ release: OLD.id });
        expect([scopes.at(-1)?.release, document.querySelectorAll('[data-tynn-card]').length, isOpen()]).toEqual([OLD.id, 0, false]);
        await pick('All releases'); expect(isOpen()).toBe(false);
    });

    it('a board that cannot be read for once does not undo it', () => {
        const view = parseBoard(boardJson(FLOW))!, draw = (state: Parameters<typeof TynnBoardPanel>[0]['state']) => act(() => root.render(<TynnBoardPanel state={state} onScope={() => undefined} onAction={() => undefined} />));
        draw({ state: 'ready', view });
        act(() => $('[data-tynn-proposed-toggle]')!.click());
        draw({ state: 'error', reason: 'Tynn did not answer.' });
        draw({ state: 'ready', view });
        expect(isOpen()).toBe(true);
    });
});

describe('an empty Accepted column says what was looked at', () => {
    const words = (scope: BoardScope) => { act(() => root.render(<TynnBoardPanel state={{ state: 'ready', view: parseBoard(boardJson([]))! }} scope={scope} onScope={() => undefined} onAction={() => undefined} />)); return $('[data-tynn-empty="accepted"]')!.textContent; };
    it('of everything, of one release, or of a lens, which no accepted Slice is in', () => {
        expect(words({})).toBe('No Slice was accepted in the last 14 days');
        expect(words({ release: 'r1' })).toBe('No Slice of this release was accepted in the last 14 days');
        expect(words({ lens: 'mine', release: 'r1' })).toBe('Nobody holds an accepted Slice');
        expect(words({ lens: 'attention' })).toBe('An accepted Slice needs no attention');
        expect(words({ lens: 'blocked' })).toBe('An accepted Slice is not blocked');
        expect($('[data-tynn-empty="ready"]')!.textContent).toBe('No Slices');
    });
});
