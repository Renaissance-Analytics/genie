import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { releaseChoices } from '../src/core/release-picker.js';
import { parseHome } from '../src/core/tynn-pages.js';
import { TynnHomePanel } from '../src/renderer/components/TynnHomePanel.js';

/**
 * Tynn story #848: the Home dashboard's release picker lists only the current roadmap (workspace-ux 0.15.0 names it
 * `availableReleases`, and the dashboard's chosen release `release`).
 *
 * tynn.ai's ProjectHome (app/Services/Workspace/ProjectHome.php, `availableReleases`) answers every `active`, `review`,
 * `accepted` and `released` release, each with its `status`. It has no filter parameter, and the web dashboard wants the
 * released ones, so Genie filters: done, archived and draft releases are never offered, released ones only with "Include
 * shipped". The order is the picker's own, the board's too (Tynn #1815, test/release-order-1815). Titles arrive HTML-escaped
 * ("R&amp;D") and are decoded.
 */
const noop = (): void => undefined;

/** In Tynn's order: `order` descending. */
const SERVED = [
    { id: 'rel-new', number: '0.9.0-beta.3', title: 'Old beta', status: 'released' },
    { id: 'up-2', number: '1.3.0', title: 'Later', status: 'accepted' },
    { id: 'rev', number: '1.1.1', title: 'In review', status: 'review' },
    { id: 'up-1', number: '1.2.0', title: 'R&amp;D &#39;next&#39; &lt;b&gt;', status: 'accepted' },
    { id: 'now', number: '1.1.0', title: 'Now &amp; here', status: 'active' },
    { id: 'rel-hot', number: '1.0.1', title: 'Hotfix', status: 'released' },
    { id: 'gone', number: '0.1.0', title: 'Gone', status: 'archived' },
    { id: 'idea', number: 'IYZ-284', title: 'Platform', status: 'draft' },
    { id: 'shipped', number: '0.2.0', title: 'Shipped', status: 'done' },
];
const ACTIVE = SERVED.find((v) => v.id === 'now')!;
const RELEASED = SERVED.find((v) => v.id === 'rel-hot')!;

const served = (release: { id: string; number: string; title: string; status: string } | null, availableReleases: unknown[] = SERVED) => ({
    project_id: 'p1', section: 'dashboard', details: null,
    dashboard: {
        range: 30, metrics: {}, taskBreakdown: {}, sliceStates: {}, sparkline: [], charts: {},
        availableReleases,
        release: release === null ? null : { ...release, completed_tasks: 1, total_tasks: 2, completed_slices: 0, total_slices: 1, burndown: {}, window: {}, forecast: { tone: 'on_track', label: 'On track', remaining_tasks: 1 } },
        releaseComparison: [], attention: [], recentActivity: [],
    },
});

/** What the picker's field says while nobody is in it: the release the page is about. */
const named = (html: string): string | null => {
    const field = [...html.matchAll(/<input[^>]*>/g)].map((m) => m[0]).find((tag) => tag.includes('role="combobox"'));
    return field === undefined ? null : /value="([^"]*)"/.exec(field)?.[1] ?? null;
};

/** What the picker offers of it. */
const offered = (json: unknown, shipped: boolean) => releaseChoices(parseHome(json)!.dashboard!.releases, shipped).map((choice) => choice.value);

describe('#848 the Home release picker lists the current roadmap only', () => {
    it('offers what is in flight or comes next; nothing released, done, archived or draft', () => {
        expect(offered(served(ACTIVE), false)).toEqual(['up-2', 'up-1', 'rev', 'now']);
    });

    it('decodes HTML entities in release titles, once', () => {
        const d = parseHome(served(ACTIVE, [...SERVED, { id: 'up-3', number: '1.4.0', title: 'A &amp;amp; B', status: 'accepted' }]))!.dashboard!;
        expect(d.releases.filter((v) => v.id.startsWith('up-')).map((v) => v.title)).toEqual(['Later', "R&D 'next' <b>", 'A &amp; B']);
    });

    it('the picker offers those releases, labelled, and names the active one the page is about', () => {
        const view = parseHome(served(ACTIVE))!;
        expect(releaseChoices(view.dashboard!.releases, false)).toEqual([{ value: 'up-2', label: 'v1.3.0 — Later' }, { value: 'up-1', label: "v1.2.0 — R&D 'next' <b>" }, { value: 'rev', label: 'v1.1.1 — In review' }, { value: 'now', label: 'v1.1.0 — Now & here' }]);
        const html = renderToStaticMarkup(<TynnHomePanel state={{ state: 'ready', view }} onQuery={noop} onSave={noop} />);
        // React escapes the decoded "&" once; an undecoded title would show "&amp;amp;".
        expect(named(html)).toBe('v1.1.0 — Now &amp; here');
        expect(html).not.toMatch(/Old beta|Hotfix|Gone|Platform/);
    });

    it('the shipped ones come after them, for "Include shipped"; one the page is about is named though the list leaves it out (Tynn #1815)', () => {
        const view = parseHome(served(RELEASED))!;
        expect(offered(served(RELEASED), true)).toEqual(['up-2', 'up-1', 'rev', 'now', 'rel-new', 'rel-hot']);
        expect(named(renderToStaticMarkup(<TynnHomePanel state={{ state: 'ready', view }} onQuery={noop} onSave={noop} />))).toBe('v1.0.1 — Hotfix');
    });
});
