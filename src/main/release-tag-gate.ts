import { judgeReleaseDecision, releaseDecisionPath, type ReleaseGate, type TagOptions, type TagVersion } from '../core/release-tag.js';
import { bodyOf, refusal, SIGNED_OUT, thrownRefusal, type TynnBoardPorts } from './tynn-board-client.js';

/**
 * PM G-4 (Tynn #937): WHAT THE TAG STEP ASKS TYNN, for a workspace linked to it. Through the person's pairing (the same
 * ports as the Tynn tab), on the project the workspace's project.json names — the caller reads that link, so a workspace
 * cannot be "unlinked" by an account that is merely signed out. Every way of not getting a decision is a refusal: no
 * account, signed out, Tynn refusing, Tynn unreachable. Linked work FAILS CLOSED; only an unlinked workspace has no gate.
 */

const NO_ACCOUNT = 'Genie has no Tynn account to ask for the release decision. Sign in to Tynn (Settings → Accounts → Tynn), then tag again.';
const HIDDEN = 'Tynn did not show this version\'s release decision to this Genie: the version may not be in this project, or the pairing does not include the board. Sign in to Tynn again (Settings → Accounts → Tynn), then tag again.';

export async function releaseDecisionGate(ports: TynnBoardPorts | null, projectId: string, versionId: string, commit: string): Promise<ReleaseGate> {
    if (!ports) return { ok: false, reason: NO_ACCOUNT };
    if (!ports.signedIn()) return { ok: false, reason: SIGNED_OUT.reason };
    let res;
    try { res = await ports.request(releaseDecisionPath(projectId, versionId, commit), { method: 'GET' }); }
    catch (error) { return { ok: false, reason: `Genie could not ask Tynn for the release decision: ${error instanceof Error ? error.message : String(error)}` }; }
    if (!res.ok) return { ok: false, reason: res.status === 404 || res.status === 401 || res.status === 403 ? HIDDEN : (await refusal(res)).reason };
    return judgeReleaseDecision(await bodyOf(res), { versionId, commit });
}

/** The versions a tag can release: those still to be released, the one in flight first (Tynn's order within a state). */
const OFFERED = ['active', 'review', 'accepted', 'draft'] as const;

/** Tynn's release list (REST 2026-12-01 `release.list`): `{data: [{id, number, title, status, release_kind, …}]}`. */
export function releaseListPath(projectId: string): string {
    return `/api/v1/projects/${encodeURIComponent(projectId)}/releases`;
}

/**
 * The Tag release form's Tynn half: the project's releases still to release, or why there are none to offer. Read from
 * Tynn's release list (PM GC-1): the 0.15.0 board is Slices only and carries no release cards.
 */
export async function tagVersions(ports: TynnBoardPorts | null, _workspaceId: string, projectId: string): Promise<Pick<TagOptions, 'versions' | 'reason'>> {
    if (!ports) return { versions: [], reason: NO_ACCOUNT };
    if (!ports.signedIn()) return { versions: [], reason: SIGNED_OUT.reason };
    let res;
    try { res = await ports.request(releaseListPath(projectId), { method: 'GET' }); }
    catch (error) { return { versions: [], reason: thrownRefusal(error).reason }; }
    if (!res.ok) return { versions: [], reason: (await refusal(res)).reason };
    const body = await bodyOf(res);
    const rows = body !== null && typeof body === 'object' && Array.isArray((body as { data?: unknown }).data) ? (body as { data: unknown[] }).data : [];
    const releases = rows.flatMap((r): TagVersion[] => {
        if (r === null || typeof r !== 'object') return [];
        const row = r as Record<string, unknown>;
        if (typeof row.id !== 'string' || typeof row.status !== 'string') return [];
        return [{ id: row.id, number: typeof row.number === 'string' ? row.number : null, title: typeof row.title === 'string' ? row.title : '', status: row.status }];
    });
    const versions: TagVersion[] = [];
    for (const state of OFFERED) for (const r of releases) if (r.status === state) versions.push(r);
    return { versions, reason: versions.length === 0 ? 'Tynn has no release still to release in this project.' : null };
}
