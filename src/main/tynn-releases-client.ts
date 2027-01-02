import { RELEASE_KINDS, type ReleaseKind } from '../core/release-kind.js';
import { parsePublishedEarlier, parseReleaseDecision, parseReleaseList, parseReleases, PUBLISHED_PATH, RELEASE_WAITING_STATUS, tynnPagePath, type ReleasesView, type WaitingRelease } from '../core/tynn-pages.js';
import { bodyOf, NOT_LINKED, refusal, SIGNED_OUT, thrownRefusal, type TynnBoardPorts, type TynnBoardRefusal } from './tynn-board-client.js';
import { readReleaseRows } from './tynn-release-list.js';

/**
 * THE TYNN TAB'S RELEASES, AROUND THE RELEASE DECISION (PM GC-3, Tynn #936; workspace-ux 0.15.0 surface `releases`).
 * Read at the contract's doors only, on the WORKSPACE's project through the person's pairing:
 *   1. GET /releases/overview: the released releases, newest first (the cards);
 *   2. GET /releases (?kind=roadmap|hotfix when the page is narrowed), to its end: each release's kind and status. The overview names
 *      no kind, so this labels the cards, narrows them, and finds the releases waiting for their go (status `review`);
 *   3. GET /releases/{id}/decision for each waiting release: its decision, or Tynn's reason on that card alone;
 *   4. GET /releases/published (Tynn #1819): what GitHub published that is still unfinished. Whatever else a Tynn answers there, the page is as without it.
 */
export async function readTynnReleases(
    ports: TynnBoardPorts,
    workspaceId: string,
    query: unknown,
): Promise<({ ok: true; page: 'releases'; view: ReleasesView }) | TynnBoardRefusal> {
    const projectId = ports.projectFor(workspaceId);
    if (projectId === null) return NOT_LINKED;
    if (!ports.signedIn()) return SIGNED_OUT;
    const base = `/api/v1/projects/${encodeURIComponent(projectId)}`;
    const strings: Record<string, string> = {};
    if (typeof query === 'object' && query !== null && !Array.isArray(query)) {
        for (const [k, v] of Object.entries(query)) if (typeof v === 'string') strings[k] = v;
    }
    const kind: ReleaseKind | null = RELEASE_KINDS.find((k) => k === strings.kind) ?? null;
    const at = async (path: string) => {
        try { return { res: await ports.request(path, { method: 'GET' }) }; }
        catch (error) { return { thrown: thrownRefusal(error) }; }
    };
    const get = (path: string) => at(`${base}${path}`);

    // The overview with the contract's own query (product) only, as before GC-3.
    const overview = await at(tynnPagePath(projectId, 'releases', strings));
    if ('thrown' in overview) return overview.thrown;
    if (!overview.res.ok) return refusal(overview.res);
    const parsed = parseReleases(await bodyOf(overview.res));
    if (parsed === null) return { ok: false, state: 'error', reason: 'Tynn answered with something that is not its Releases page.' };

    const published = get(PUBLISHED_PATH).then(async (r) => ('res' in r && r.res.ok ? parsePublishedEarlier(await bodyOf(r.res)) : null)).catch(() => null);
    const listed = await readReleaseRows(ports, projectId, kind);
    if (!listed.ok) return listed;
    const list = parseReleaseList({ data: listed.rows }) ?? [];

    const kindOf = new Map(list.map((r) => [r.id, r.kind]));
    const releases = parsed.releases
        .map((r) => ({ ...r, kind: kindOf.get(r.id) ?? r.kind }))
        .filter((r) => kind === null || r.kind === kind);
    const waiting: WaitingRelease[] = [];
    for (const r of list.filter((x) => x.status === RELEASE_WAITING_STATUS && (kind === null || x.kind === kind))) {
        const asked = await get(`/releases/${encodeURIComponent(r.id)}/decision`);
        let decision = null;
        let decisionRefused: string | null = null;
        if ('thrown' in asked) decisionRefused = asked.thrown.reason;
        else if (!asked.res.ok) decisionRefused = (await refusal(asked.res)).reason;
        else {
            decision = parseReleaseDecision(await bodyOf(asked.res));
            if (decision === null) decisionRefused = 'Tynn answered with something that is not a release decision.';
        }
        waiting.push({ id: r.id, number: r.number, title: r.title, kind: r.kind, decision, decisionRefused });
    }
    return { ok: true, page: 'releases', view: { releases, totalSlices: releases.reduce((n, r) => n + r.sliceCount, 0), kind, waiting, published: await published } };
}
