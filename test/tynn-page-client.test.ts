import { describe, expect, it } from 'vitest';
import { readTynnPage } from '../src/main/tynn-page-client.js';
import type { TynnBoardPorts } from '../src/main/tynn-board-client.js';

/**
 * THE TYNN TAB'S OTHER PAGES TALK TO TYNN AS AN APP, like the board (genie#1295): through the person's pairing, on the
 * workspace's own project (looked up on this side), and every refusal Tynn makes is its 404 — which the tab reads as
 * "sign in to Tynn again", never as an empty page.
 */
type Call = { path: string; method: string };
type Answer = { status: number; body: unknown };
/** One answer for every path, unless `paths` names an exact path's own answer. */
function ports(answer: Answer, opts: { signedIn?: boolean; project?: string | null; paths?: Record<string, Answer> } = {}) {
    const calls: Call[] = [];
    const p: TynnBoardPorts = {
        signedIn: () => opts.signedIn ?? true,
        projectFor: () => (opts.project === undefined ? 'p1' : opts.project),
        request: async (path, init) => {
            calls.push({ path, method: init.method });
            const a = opts.paths?.[path] ?? answer;
            return { ok: a.status >= 200 && a.status < 300, status: a.status, json: async () => a.body };
        },
    };
    return { p, calls };
}
/** Tynn's Releases overview (workspace-ux 0.15.0, GET /releases/overview). */
const RELEASES = {
    project_id: 'p1',
    releases: [{ id: 'r1', number: '2.0.0', title: 'Cutover', description: null, why: null, released_at: '2026-12-01T10:00:00Z', pr_id: '531', repository_id: 'repo1', slice_count: 2, slices_accepted_count: 2, top_slices: [{ id: 's1', slice_number: 1099, title: 'Dated API', state: 'accepted' }] }],
};

describe('reading a page of the tab', () => {
    it('reads Releases for the workspace\'s own project, at the overview with the product asked for, then the release list (PM GC-3)', async () => {
        const LIST = { ok: true, type: 'release.list', version: 1, meta: { count: 1 }, data: [{ id: 'r1', number: '2.0.0', title: 'Cutover', status: 'released', release_kind: 'roadmap', updated_at: '2026-12-01T10:00:00Z' }] };
        const { p, calls } = ports({ status: 404, body: {} }, { paths: { '/api/v1/projects/p1/releases/overview?product=prod1': { status: 200, body: RELEASES }, '/api/v1/projects/p1/releases?limit=100': { status: 200, body: LIST } } });
        const r = await readTynnPage(p, 'w1', 'releases', { product: 'prod1' });
        expect(r).toMatchObject({ ok: true, page: 'releases', view: { totalSlices: 2, kind: null, waiting: [], releases: [{ id: 'r1', kind: 'roadmap', sliceCount: 2, slicesAccepted: 2, top: [{ number: '#1099', state: 'accepted' }] }] } });
        expect(calls).toEqual([
            { path: '/api/v1/projects/p1/releases/overview?product=prod1', method: 'GET' },
            { path: '/api/v1/projects/p1/releases/published', method: 'GET' },
            { path: '/api/v1/projects/p1/releases?limit=100', method: 'GET' },
        ]);
    });

    it('says why there is nothing — not linked, not signed in — and asks Tynn nothing', async () => {
        const unlinked = ports({ status: 200, body: RELEASES }, { project: null });
        expect(await readTynnPage(unlinked.p, 'w1', 'releases', {})).toMatchObject({ ok: false, state: 'not-linked' });
        const out = ports({ status: 200, body: RELEASES }, { signedIn: false });
        expect(await readTynnPage(out.p, 'w1', 'releases', {})).toMatchObject({ ok: false, state: 'signed-out' });
        expect([...unlinked.calls, ...out.calls]).toEqual([]);
    });

    it('reads Tynn\'s 404 as "sign in again" (an older pairing, or no access), and a page that is not one as an error', async () => {
        expect(await readTynnPage(ports({ status: 404, body: {} }).p, 'w1', 'releases', {})).toMatchObject({ ok: false, state: 'signed-out' });
        expect(await readTynnPage(ports({ status: 500, body: { message: 'Boom' } }).p, 'w1', 'releases', {})).toMatchObject({ ok: false, state: 'error', reason: 'Boom' });
        expect(await readTynnPage(ports({ status: 200, body: { level: 'versions' } }).p, 'w1', 'releases', {})).toMatchObject({ ok: false, state: 'error' });
    });

    it('a removed call (410) says what replaced it, in Tynn\'s words', async () => {
        const r = await readTynnPage(ports({ status: 410, body: { refused: true, code: 'removed', message: 'This call was removed.', use: { method: 'GET', path: '/api/v1/projects/p1/releases/overview' }, guide: 'x' } }).p, 'w1', 'releases', {});
        expect(r).toMatchObject({ ok: false, state: 'error' });
        expect((r as { reason: string }).reason).toMatch(/GET \/api\/v1\/projects\/p1\/releases\/overview/);
    });

    it('refuses a page the tab does not have, without asking Tynn: WIP and VIP are gone (workspace-ux 0.15.0)', async () => {
        const { p, calls } = ports({ status: 200, body: RELEASES });
        for (const gone of ['manage', 'wip', 'vip']) expect(await readTynnPage(p, 'w1', gone as never, {})).toMatchObject({ ok: false, state: 'error' });
        expect(calls).toEqual([]);
    });
});
