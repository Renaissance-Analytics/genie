import type { ReleaseKind } from '../core/release-kind.js';
import { bodyOf, refusal, thrownRefusal, type TynnBoardPorts, type TynnBoardRefusal } from './tynn-board-client.js';

/**
 * EVERY RELEASE OF A PROJECT (Tynn #1787), for everybody in Genie who needs Tynn's release list (GET /releases, `release.list`).
 * Tynn gives it in pages, oldest first: twenty rows when no limit is sent, and `paging.next` names the place of the next page. One
 * page alone lacks the newest releases, which are the ones in flight, so this reads to the end. A list that cannot be read to its
 * end is a refusal, never a shorter list.
 */

/** The most rows Tynn gives in one page. It only saves requests: with fewer in a page, the next page is asked for all the same. */
const PAGE = 100;
const NOT_A_LIST: TynnBoardRefusal = { ok: false, state: 'error', reason: 'Tynn answered with something that is not its release list.' };
const NO_END: TynnBoardRefusal = { ok: false, state: 'error', reason: 'Tynn did not give its list of releases to the end. Try again.' };

/** The rows as Tynn sent them, in its order. The caller has looked that Genie is signed in. */
export async function readReleaseRows(ports: TynnBoardPorts, projectId: string, kind: ReleaseKind | null = null): Promise<{ ok: true; rows: unknown[] } | TynnBoardRefusal> {
    const rows: unknown[] = [];
    const ids = new Set<string>(), asked = new Set<string>();
    for (let cursor: string | null = null; ;) {
        // The limit goes with every page: Tynn counts the place of a page by it.
        const query = new URLSearchParams({ ...(kind === null ? {} : { kind }), limit: String(PAGE), ...(cursor === null ? {} : { cursor }) });
        let res;
        try { res = await ports.request(`/api/v1/projects/${encodeURIComponent(projectId)}/releases?${query}`, { method: 'GET' }); }
        catch (error) { return thrownRefusal(error); }
        if (!res.ok) return refusal(res);
        const body = (await bodyOf(res)) as { data?: unknown; paging?: { next?: unknown } | null } | null;
        if (!Array.isArray(body?.data)) return NOT_A_LIST;
        let fresh = 0;
        for (const row of body.data as unknown[]) {
            const id = (row as { id?: unknown } | null)?.id;
            // A release that moved to the next page while Genie read is there once.
            if (typeof id === 'string') { if (ids.has(id)) continue; ids.add(id); }
            rows.push(row); fresh++;
        }
        const next = body.paging?.next;
        if (typeof next !== 'string' || next === '') return { ok: true, rows };
        // A place already read, or a page with nothing new that still names another: this would never end.
        if (asked.has(next) || fresh === 0) return NO_END;
        asked.add(next); cursor = next;
    }
}
