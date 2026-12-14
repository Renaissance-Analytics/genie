import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseHome } from '../src/core/tynn-pages.js';
import { TynnHomePanel } from '../src/renderer/components/TynnHomePanel.js';

/**
 * Tynn story #848: the Home dashboard's release picker lists only the current roadmap (workspace-ux 0.15.0 names it
 * `availableReleases`, and the dashboard's chosen release `release`).
 *
 * tynn.ai's ProjectHome (app/Services/Workspace/ProjectHome.php, `availableReleases`) answers every `active`, `review`,
 * `accepted` and `released` release, newest roadmap slot first (`orderByDesc('order')`), each with its `status`. It has
 * no filter parameter, and the web dashboard wants the released ones, so Genie filters: the active release first, then
 * the one in review (still in flight), then the upcoming (`accepted`) ones in roadmap order (ascending `order`, which is
 * Tynn's order reversed). Released, done, archived and draft releases are never offered. Titles arrive HTML-escaped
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

const options = (html: string): Array<{ value: string; label: string; selected: boolean }> =>
    [...html.matchAll(/<option([^>]*)>([^<]*)<\/option>/g)].map((m) => ({
        value: /value="([^"]*)"/.exec(m[1]!)?.[1] ?? '',
        label: m[2]!,
        selected: /\sselected=""/.test(m[1]!),
    }));

describe('#848 the Home release picker lists the current roadmap only', () => {
    it('keeps the active release first, then the one in review, then upcoming releases in roadmap order; nothing released, done, archived or draft', () => {
        const d = parseHome(served(ACTIVE))!.dashboard!;
        expect(d.releases.map((v) => v.id)).toEqual(['now', 'rev', 'up-1', 'up-2']);
    });

    it('decodes HTML entities in release titles, once', () => {
        const d = parseHome(served(ACTIVE, [...SERVED, { id: 'up-3', number: '1.4.0', title: 'A &amp;amp; B', status: 'accepted' }]))!.dashboard!;
        // up-3 is served last (lowest `order`), so it is the first upcoming release.
        expect(d.releases.map((v) => v.title)).toEqual(["Now & here", 'In review', 'A &amp; B', "R&D 'next' <b>", 'Later']);
    });

    it('the picker offers those releases, labelled, with the active one selected by default', () => {
        const html = renderToStaticMarkup(<TynnHomePanel state={{ state: 'ready', view: parseHome(served(ACTIVE))! }} onQuery={noop} onSave={noop} />);
        const offered = options(html).filter((o) => o.value !== '');
        expect(offered.map((o) => o.value)).toEqual(['now', 'rev', 'up-1', 'up-2']);
        expect(offered.find((o) => o.selected)?.value).toBe('now');
        // React escapes the decoded "&" once; an undecoded title would show "&amp;amp;".
        expect(html).not.toContain('&amp;amp;');
        expect(html).not.toMatch(/Old beta|Hotfix|Gone|Platform|Shipped/);
    });

    it('a served release that is not on the roadmap (a released one asked for by id) selects nothing rather than mislabelling the dashboard', () => {
        const html = renderToStaticMarkup(<TynnHomePanel state={{ state: 'ready', view: parseHome(served(RELEASED))! }} onQuery={noop} onSave={noop} />);
        const offered = options(html).filter((o) => o.value !== '');
        expect(offered.map((o) => o.value)).toEqual(['now', 'rev', 'up-1', 'up-2']);
        expect(offered.some((o) => o.selected)).toBe(false);
        // What is selected is the placeholder, never the off-roadmap release (a picker given rel-hot selects nothing at
        // all). Control: the same render with the active release served selects it (the test above).
        expect(options(html).filter((o) => o.selected)).toEqual([{ value: '', label: 'Pick a release', selected: true }]);
    });
});
