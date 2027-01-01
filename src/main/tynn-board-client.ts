import { tynnApiRefusal, TynnVersionMismatch, type TynnMismatchKind } from '../core/tynn-api-version.js';
import {
    assignBody,
    BOARD_LENSES,
    boardActionRequest,
    boardChangesPath,
    boardDetailRequest,
    boardQueryPath,
    parseBoard,
    parseBoardChanges,
    parseClaimants,
    parseDetail,
    parseRepositoryOptions,
    proposeShape,
    verbBody,
    writeShape,
    type BoardChanges,
    type BoardDetail,
    type BoardIds,
    type BoardLens,
    type BoardMethod,
    type BoardScope,
    type BoardView,
    type Claimant,
    type ReleaseOption,
    type RepositoryOption,
    type SliceRefusalDetail,
} from '../core/tynn-board.js';
import type { ReleaseKind } from '../core/release-kind.js';
import { tynnPagePath } from '../core/tynn-pages.js';

/**
 * THE TYNN TAB TALKS TO TYNN AS AN APP (genie#1295; the owner, 2026-10-27: "the mcp is for agents, the api is for apps").
 *
 * Every call goes through the person's PAIRING (TynnAccount.request: Bearer `gpk_`, `/api/v1/*` only, Tynn's 404-means-
 * not-authorized handling) — never an agent's MCP key. The project is the WORKSPACE's, read from its project.json on this
 * side (`projectFor`): the tab has no project picker, and a window cannot name some other project.
 *
 * Tynn answers every refusal with a 404 (no `genie:board` scope on an older pairing, no access to the project, a role
 * that may not write); an illegal step is a 422 that says why in Tynn's words: `errors.status` for a workflow step,
 * `errors.claim` for a claim the project's rules refuse, `errors.assignee` for a claimant not on the project.
 */
export interface TynnBoardPorts {
    signedIn(): boolean;
    projectFor(workspaceId: string): string | null;
    request(path: string, init: { method: BoardMethod; body?: unknown }): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;
}

export type TynnBoardRefusal =
    | ({ ok: false; state: 'not-linked' | 'signed-out' | 'transition-refused' | 'error'; reason: string } & SliceRefusalDetail)
    /** This Genie and this Tynn do not match (PM GC-1): who must update, and why. The Tynn tab draws it as a notice. */
    | { ok: false; state: 'mismatch'; kind: TynnMismatchKind; reason: string };

/** A failed call as a refusal: the account's typed mismatch is its own state; anything else is an error in its words. */
export function thrownRefusal(error: unknown): TynnBoardRefusal {
    if (error instanceof TynnVersionMismatch) return { ok: false, state: 'mismatch', kind: error.kind, reason: error.message };
    return { ok: false, state: 'error', reason: error instanceof Error ? error.message : String(error) };
}

export const NOT_LINKED: TynnBoardRefusal = { ok: false, state: 'not-linked', reason: 'This workspace has no Tynn project.' };
export const SIGNED_OUT: TynnBoardRefusal = { ok: false, state: 'signed-out', reason: 'Genie is not signed in to Tynn. Settings → Accounts → Tynn.' };
const REFUSED: TynnBoardRefusal = {
    ok: false,
    state: 'signed-out',
    reason: 'Tynn did not show this board to this Genie. Sign in to Tynn again (Settings → Accounts → Tynn) so the pairing includes the board.',
};

export async function bodyOf(res: { json(): Promise<unknown> }): Promise<unknown> {
    try { return await res.json(); } catch { return null; }
}

/**
 * Tynn's own words for a refusal: the dated API's refusals (426 update Genie, 400 a date this Tynn does not serve, 410 a
 * removed call and what replaced it; PM GC-1), else the first `errors.status` message, else `message`, else the status.
 */
export async function refusal(res: { status: number; json(): Promise<unknown> }): Promise<TynnBoardRefusal> {
    if (res.status === 404 || res.status === 401 || res.status === 403) return REFUSED;
    const raw = await bodyOf(res);
    const contract = tynnApiRefusal(res.status, raw);
    if (contract) return contract.kind === 'removed' ? { ok: false, state: 'error', reason: contract.reason } : { ok: false, state: 'mismatch', kind: contract.kind, reason: contract.reason };
    const body = raw as { message?: unknown; errors?: Record<string, unknown> } | null;
    const firstError = body?.errors ? Object.values(body.errors).flat().find((m): m is string => typeof m === 'string') : undefined;
    const reason = firstError ?? (typeof body?.message === 'string' && body.message !== '' ? body.message : `Tynn answered ${res.status}`);
    return { ok: false, state: res.status === 422 ? 'transition-refused' : 'error', reason, ...sliceRefusalOf(raw) };
}

/** What a slice.refusal adds beyond its message; nothing for any other answer (a release's or a task's errors.status). */
export function sliceRefusalOf(raw: unknown): SliceRefusalDetail {
    const b = raw as { refused?: unknown; code?: unknown; rule?: { scope?: unknown; key?: unknown }; missing?: unknown; fix?: { who?: unknown }; revision?: unknown } | null;
    if (b === null || typeof b !== 'object' || b.refused !== true) return {};
    return {
        ...(typeof b.code === 'string' ? { code: b.code } : {}),
        ...(b.rule && typeof b.rule.scope === 'string' && typeof b.rule.key === 'string' ? { rule: { scope: b.rule.scope, key: b.rule.key } } : {}),
        ...(Array.isArray(b.missing) ? { missing: b.missing.filter((m): m is string => typeof m === 'string') } : {}),
        ...(b.fix && typeof b.fix.who === 'string' ? { fix: { who: b.fix.who } } : {}),
        ...(typeof b.revision === 'number' && Number.isInteger(b.revision) ? { revision: b.revision } : {}),
    };
}

/** The scope as this side takes it: a repository (or `all`), a release, a lens Tynn knows, and a Slice to open. */
function scopeOf(raw: unknown): BoardScope {
    const s = (raw ?? {}) as { repo?: unknown; release?: unknown; lens?: unknown; focus?: unknown };
    const lens = (BOARD_LENSES as readonly unknown[]).includes(s.lens) ? (s.lens as BoardLens) : undefined;
    return {
        ...(typeof s.repo === 'string' && s.repo !== '' ? { repo: s.repo } : {}),
        ...(typeof s.release === 'string' && s.release !== '' ? { release: s.release } : {}),
        ...(lens !== undefined ? { lens } : {}),
        ...(typeof s.focus === 'string' && /^slice:./.test(s.focus) ? { focus: s.focus } : {}),
    };
}

type BoardRead = { ok: true; view: BoardView; detail?: BoardDetail | null; detailRefused?: string | null };

/**
 * The workspace's board (GET /board?repo=all, or /repos/{id}/board for one repository; narrowed by a release and a lens)
 * and, when the scope names a focus (`slice:<id>`), that card's Slice (GET /slices/{id}). A Slice Tynn will not show is
 * said beside the board; it never takes the board away.
 */
export async function readTynnBoard(ports: TynnBoardPorts, workspaceId: string, scope: BoardScope): Promise<BoardRead | TynnBoardRefusal> {
    const projectId = ports.projectFor(workspaceId);
    if (projectId === null) return NOT_LINKED;
    if (!ports.signedIn()) return SIGNED_OUT;
    const at = scopeOf(scope);
    let res;
    try { res = await ports.request(boardQueryPath(projectId, at), { method: 'GET' }); }
    catch (error) { return thrownRefusal(error); }
    if (!res.ok) return refusal(res);
    const view = parseBoard(await bodyOf(res), at);
    if (!view) return { ok: false, state: 'error', reason: 'Tynn answered with something that is not a board.' };

    const detailCall = boardDetailRequest(projectId, at.focus);
    if (detailCall === null) return { ok: true, view };
    let dres;
    try { dres = await ports.request(detailCall.path, { method: 'GET' }); }
    catch (error) { return { ok: true, view, detail: null, detailRefused: error instanceof Error ? error.message : String(error) }; }
    if (!dres.ok) {
        const why = dres.status === 404 ? 'Tynn did not show this Slice. It may have been deleted, or it is not in this project.' : (await refusal(dres)).reason;
        return { ok: true, view, detail: null, detailRefused: why };
    }
    const detail = parseDetail(await bodyOf(dres));
    return detail ? { ok: true, view, detail } : { ok: true, view, detail: null, detailRefused: 'Tynn answered with something that is not a Slice.' };
}

/** The project's eligible claimants (GET /claimants), for the Assign picker. */
async function readClaimants(ports: TynnBoardPorts, path: string): Promise<{ ok: true; claimants: Claimant[] } | TynnBoardRefusal> {
    if (!ports.signedIn()) return SIGNED_OUT;
    let res;
    try { res = await ports.request(path, { method: 'GET' }); }
    catch (error) { return thrownRefusal(error); }
    return res.ok ? { ok: true, claimants: parseClaimants(await bodyOf(res)) } : refusal(res);
}

/**
 * The body an action sends, or why it is refused here before anything is sent: a propose's title, description and release
 * (and a Spike's group), a write's fields as Tynn's rules take them, a step's reason and what it records, an assign's
 * claimant. Everything else sends no body.
 */
function bodyFor(action: string, raw: unknown): { body: unknown } | { refused: string } {
    const [kind, verb = ''] = action.split('.') as [string, string | undefined];
    if (action === 'slice.propose') return proposeShape(raw, {});
    // A DELETE carries nothing: whatever the caller passed (a reason, a revision) is not Tynn's to read.
    if (action === 'slice.delete') return { body: null };
    const write = writeShape(action, raw);
    if (write !== null) return write;
    if (verb === 'assign') {
        const body = assignBody(raw);
        return body === null ? { refused: 'Pick a person or an agent to assign.' } : { body };
    }
    if (kind === 'slice') {
        const body = verbBody(verb, raw);
        return body === null ? { refused: `Tynn needs a reason to ${verb} a Slice.` } : { body: Object.keys(body).length > 0 ? body : null };
    }
    // A release's or a task's verb: a reason when one is given (Tynn's refusal says when one is needed), else nothing.
    const reason = typeof raw === 'object' && raw !== null && typeof (raw as { reason?: unknown }).reason === 'string' ? (raw as { reason: string }).reason.trim() : '';
    return { body: reason === '' ? null : { reason } };
}

/**
 * Every row of GET /releases, of one kind or of all. Tynn answers a page at a time and names the next one. A page that
 * cannot be read refuses the whole list: what is there is never shown as all there is.
 */
export async function readReleaseRows(ports: TynnBoardPorts, projectId: string, kind: ReleaseKind | null = null): Promise<{ ok: true; rows: unknown[] } | TynnBoardRefusal> {
    const rows: unknown[] = [], asked = new Set<string>();
    for (let next: string | null = ''; next !== null;) {
        if (asked.has(next)) return { ok: false, state: 'error', reason: 'Tynn gave the same page of its release list twice.' };
        asked.add(next);
        let res;
        try { res = await ports.request(`/api/v1/projects/${encodeURIComponent(projectId)}/releases?limit=100${kind === null ? '' : `&kind=${kind}`}${next === '' ? '' : `&cursor=${encodeURIComponent(next)}`}`, { method: 'GET' }); }
        catch (error) { return thrownRefusal(error); }
        if (!res.ok) return refusal(res);
        const body = (await bodyOf(res)) as { data?: unknown; paging?: { next?: unknown } } | null;
        if (!Array.isArray(body?.data)) return { ok: false, state: 'error', reason: 'Tynn answered with something that is not its release list.' };
        rows.push(...body.data);
        next = typeof body.paging?.next === 'string' && body.paging.next !== '' ? body.paging.next : null;
    }
    return { ok: true, rows };
}

/**
 * The project's releases (GET /releases, the contract's `releases.list`), for the propose form's and the move's release
 * picker. Read through the board's own door, as the Assign picker's claimants are: no call of its own across the split.
 */
async function readReleases(ports: TynnBoardPorts, projectId: string): Promise<{ ok: true; releases: ReleaseOption[] } | TynnBoardRefusal> {
    if (!ports.signedIn()) return SIGNED_OUT;
    const all = await readReleaseRows(ports, projectId);
    if (!all.ok) return all;
    const releases = all.rows.flatMap((r): ReleaseOption[] => {
        const row = r as Record<string, unknown>;
        const id = typeof row.id === 'string' ? row.id : null;
        if (id === null) return [];
        const s = (v: unknown) => (typeof v === 'string' ? v : '');
        return [{ id, number: s(row.number), title: s(row.title), status: s(row.status), kind: row.release_kind === 'hotfix' ? 'hotfix' : 'roadmap' }];
    });
    return { ok: true, releases };
}

/** The project's repositories for the board's picker (Tynn #1815), from the Home's Details: the one door that names them all. */
async function readRepositories(ports: TynnBoardPorts, projectId: string): Promise<{ ok: true; repositories: RepositoryOption[] } | TynnBoardRefusal> {
    if (!ports.signedIn()) return SIGNED_OUT;
    let res;
    try { res = await ports.request(tynnPagePath(projectId, 'home', { section: 'details' }), { method: 'GET' }); }
    catch (error) { return thrownRefusal(error); }
    if (!res.ok) return refusal(res);
    const repositories = parseRepositoryOptions(await bodyOf(res));
    return repositories === null ? { ok: false, state: 'error', reason: 'Tynn answered with something that is not its Home.' } : { ok: true, repositories };
}

/** One action on the board, by the contract's id (`slice.run`, `release.review`, `task.done`…). */
export async function runTynnBoardAction(ports: TynnBoardPorts, workspaceId: string, input: { action: string; ids: BoardIds; body?: unknown }): Promise<{ ok: true; claimants?: Claimant[]; releases?: ReleaseOption[]; repositories?: RepositoryOption[] } | TynnBoardRefusal> {
    const projectId = ports.projectFor(workspaceId);
    if (projectId === null) return NOT_LINKED;
    if (input.action === 'releases.list') return readReleases(ports, projectId);
    if (input.action === 'repositories.list') return readRepositories(ports, projectId);
    const request = boardActionRequest(projectId, input.action, input.ids ?? {});
    if (request === null) return { ok: false, state: 'error', reason: `The Tynn tab does not offer ${input.action}.` };
    if (input.action === 'board.claimants') return readClaimants(ports, request.path);
    if (request.method === 'GET') return { ok: false, state: 'error', reason: `${input.action} is read with the board (its focus), not run.` };
    const shaped = request.method === 'DELETE' ? { body: null } : bodyFor(input.action, input.body);
    if ('refused' in shaped) return { ok: false, state: 'error', reason: shaped.refused };
    if (!ports.signedIn()) return SIGNED_OUT;
    let res;
    try { res = await ports.request(request.path, { method: request.method, ...(shaped.body ? { body: shaped.body } : {}) }); }
    catch (error) { return thrownRefusal(error); }
    return res.ok ? { ok: true } : refusal(res);
}

/**
 * What changed on the workspace's board since a cursor (GET /board/changes, board_changes.v1), and — when the open card
 * (the scope's focus) is among the cards that changed — its Slice again, so a change made elsewhere shows in the detail
 * too. Never the whole board. (`ids` the rings named are not sent: Tynn answers every card on the board.)
 */
export async function readTynnBoardChanges(
    ports: TynnBoardPorts,
    workspaceId: string,
    scope: BoardScope,
    cursor: string,
    _ids: readonly string[],
): Promise<{ ok: true; changes: BoardChanges; detail?: BoardDetail | null } | TynnBoardRefusal> {
    const projectId = ports.projectFor(workspaceId);
    if (projectId === null) return NOT_LINKED;
    if (!ports.signedIn()) return SIGNED_OUT;
    if (typeof cursor !== 'string' || cursor === '') return { ok: false, state: 'error', reason: 'No cursor to catch up from.' };
    const at = scopeOf(scope);
    let res;
    try { res = await ports.request(boardChangesPath(projectId, at, cursor), { method: 'GET' }); }
    catch (error) { return thrownRefusal(error); }
    if (!res.ok) return refusal(res);
    const changes = parseBoardChanges(await bodyOf(res));
    if (!changes) return { ok: false, state: 'error', reason: 'Tynn answered with something that is not a list of changes.' };

    const focusId = at.focus?.split(':')[1];
    if (focusId === undefined || !changes.cards.some((c) => c.id === focusId)) return { ok: true, changes };
    const detailCall = boardDetailRequest(projectId, at.focus);
    if (detailCall === null) return { ok: true, changes };
    try {
        const dres = await ports.request(detailCall.path, { method: 'GET' });
        const detail = dres.ok ? parseDetail(await bodyOf(dres)) : null;
        return detail ? { ok: true, changes, detail } : { ok: true, changes };
    } catch {
        return { ok: true, changes };
    }
}
