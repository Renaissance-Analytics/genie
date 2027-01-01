import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { runTynnBoardAction, type TynnBoardPorts } from '../src/main/tynn-board-client.js';
import { tagVersions } from '../src/main/release-tag-gate.js';
import { readTynnReleases } from '../src/main/tynn-releases-client.js';

/**
 * EVERY RELEASE OF A PROJECT, NOT ONLY THE FIRST TWENTY (Tynn #1787). Tynn gives its release list in pages, oldest first: twenty
 * rows unless a limit is sent, never more than a hundred, and the place of the next page. Genie sent neither, so in a project with
 * many releases the newest, which are the ones in flight, were missing from the pickers, from Tag release and from the Releases page.
 */
const P = '/api/v1/projects/p1/releases';
type Release = { id: string; number: string; title: string; status: string; release_kind: string };
const many = (n: number, last: Partial<Release> = {}): Release[] => Array.from({ length: n }, (_, i) => ({ id: `r${i + 1}`, number: `0.${i + 1}.0`, title: `Release ${i + 1}`, status: 'released', release_kind: 'roadmap', ...(i === n - 1 ? last : {}) }));

/** Tynn's own paging: `limit` 20 when it is not sent and 100 at most, `cursor` the page. `atMost`: a Tynn that gives fewer. */
function tynn(all: readonly Release[], { atMost = 100, next }: { atMost?: number; /** Another answer for the next page's place. */ next?: (page: number) => string | null } = {}) {
    const calls: string[] = [], refuse = new Map<number, number>();
    const p: TynnBoardPorts = {
        signedIn: () => true, projectFor: () => 'p1',
        request: async (path) => {
            calls.push(path);
            const { pathname, searchParams: q } = new URL(path, 'https://tynn.test');
            const say = (body: unknown, status = 200) => ({ ok: status < 300, status, json: async () => body });
            if (pathname === `${P}/overview`) return say({ project_id: 'p1', releases: [] });
            if (pathname.endsWith('/decision')) return say({ message: 'No repository.' }, 422);
            const page = Number(q.get('cursor') ?? 1), size = Math.min(atMost, 100, Number(q.get('limit') ?? 20)), kind = q.get('kind');
            const status = refuse.get(page);
            if (status !== undefined) return say({ message: 'Tynn is busy.' }, status);
            const rows = all.filter((r) => kind === null || r.release_kind === kind), more = page * size < rows.length ? String(page + 1) : null, at = next ? next(page) : more;
            return say({ ok: true, type: 'release.list', version: '1.0', meta: { count: size }, data: rows.slice((page - 1) * size, page * size), ...(at === null ? {} : { paging: { next: at } }) });
        },
    };
    return { p, calls, refuse };
}
const picker = (p: TynnBoardPorts) => runTynnBoardAction(p, 'w', { action: 'releases.list', ids: {} });

describe('60 releases, the wanted one last', () => {
    const all = many(60, { status: 'active', title: 'In flight' });
    it('the pickers of the board have it', async () => {
        const said = await picker(tynn(all).p);
        expect(said).toMatchObject({ ok: true }); const { releases } = said as { releases: { id: string }[] };
        expect(releases).toHaveLength(60); expect(releases.at(-1)).toMatchObject({ id: 'r60', status: 'active' });
    });
    it('Tag release offers it', async () => { expect(await tagVersions(tynn(all).p, 'w', 'p1')).toEqual({ versions: [{ id: 'r60', number: '0.60.0', title: 'In flight', status: 'active' }], reason: null }); });
    it('the Releases page shows it when it waits for its go, narrowed to its kind or not', async () => {
        const waits = many(60, { status: 'review', release_kind: 'hotfix' });
        for (const query of [{}, { kind: 'hotfix' }]) expect(await readTynnReleases(tynn(waits).p, 'w', query)).toMatchObject({ ok: true, view: { waiting: [{ id: 'r60', kind: 'hotfix' }] } });
    });
});

describe('to the end of the list', () => {
    it('250 releases, or a Tynn that gives fewer at a time: page after page, each asked once and with the same narrowing', async () => {
        const big = tynn(many(250, { status: 'active' }));
        expect((await picker(big.p) as { releases: unknown[] }).releases).toHaveLength(250);
        expect(big.calls).toEqual([`${P}?limit=100`, `${P}?limit=100&cursor=2`, `${P}?limit=100&cursor=3`]);
        const small = tynn(many(60, { status: 'review' }), { atMost: 20 });
        expect(await readTynnReleases(small.p, 'w', { kind: 'roadmap' })).toMatchObject({ ok: true, view: { waiting: [{ id: 'r60' }] } });
        expect(small.calls.filter((c) => c.includes('limit='))).toEqual([`${P}?kind=roadmap&limit=100`, `${P}?kind=roadmap&limit=100&cursor=2`, `${P}?kind=roadmap&limit=100&cursor=3`]);
    });
    it('a release that moved to the next page meanwhile is there once', async () => {
        const all = many(40), t = tynn([...all.slice(0, 20), ...all.slice(19)], { atMost: 20 });
        const { releases } = await picker(t.p) as { releases: { id: string }[] };
        expect(releases.map((r) => r.id)).toEqual(all.map((r) => r.id));
    });
    it.each([['the same place again', () => '2'], ['two places in turn', (page: number) => (page === 2 ? '3' : '2')], ['always another place with nothing new there', (page: number) => String(page + 1)]])('%s: it ends, and says so rather than show a part as the whole', async (_name, next) => {
        const t = tynn(many(60), { atMost: 20, next });
        expect(await picker(t.p)).toMatchObject({ ok: false, state: 'error', reason: 'Tynn did not give its list of releases to the end. Try again.' });
        expect(t.calls.length).toBeLessThan(8);
        expect(await tagVersions(tynn(many(60, { status: 'active' }), { atMost: 20, next }).p, 'w', 'p1')).toEqual({ versions: [], reason: 'Tynn did not give its list of releases to the end. Try again.' });
    });
    it('a later page that Tynn refuses: its words, and no list that is short', async () => {
        const t = tynn(many(60), { atMost: 20 }); t.refuse.set(3, 500);
        expect(await picker(t.p)).toEqual({ ok: false, state: 'error', reason: 'Tynn is busy.' });
    });
    it('an answer that is no list is said as that', async () => {
        const p: TynnBoardPorts = { signedIn: () => true, projectFor: () => 'p1', request: async () => ({ ok: true, status: 200, json: async () => ({ message: 'hello' }) }) };
        expect(await picker(p)).toMatchObject({ ok: false, state: 'error', reason: 'Tynn answered with something that is not its release list.' });
    });
});

it('nobody asks for that list but the one reader', () => {
    const asks = readdirSync('src/main').filter((f) => f.endsWith('.ts')).filter((f) => new RegExp('/releases(`|\'|[?])').test(readFileSync(`src/main/${f}`, 'utf8').replace(/^\s*([*]|[/][/*]).*$/gm, '')));
    expect(asks.filter((f) => /tynn|tag-gate/.test(f))).toEqual(['tynn-release-list.ts']);
});
