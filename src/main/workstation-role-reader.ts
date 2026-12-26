import { parseMeRole, type TynnRole } from '../core/tynn-role.js';

type TynnRequest = (path: string, init: { method: 'GET' | 'POST'; body?: unknown }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/**
 * What Tynn says this pairing is (genie#1278 W5): `GET /api/v1/workstations/me`, and nothing else. Any failure — a
 * refusal, an error, no network — is no answer, which a signed-in Genie treats as restricted (core/tynn-role.ts).
 */
export async function readWorkstationRole(request: TynnRequest): Promise<TynnRole | null> {
    return (await readWorkstationRoleOutcome(request)).role;
}

/** The same read, with what happened in words for the log (beta.61.1): Tynn's role, no answer, or failed and why. */
export async function readWorkstationRoleOutcome(request: TynnRequest): Promise<{ role: TynnRole | null; words: string; /** Tynn's word that this is a cloud machine, or that it is not (Tynn #1323); absent = it did not say. */ cloud?: boolean; unbound?: boolean; removed?: { workstationId: string | null } }> {
    try {
        const res = await request('/api/v1/workstations/me', { method: 'GET' });
        if (!res.ok) return { role: null, words: `no answer (HTTP ${res.status})` };
        const body = (await res.json().catch(() => null)) as { role?: unknown; removed?: unknown; workstation?: { id?: unknown; is_local?: unknown } | null } | null;
        const role = parseMeRole(body), id = body?.workstation?.id;
        const local = body?.workstation?.is_local, cloud = typeof local === 'boolean' ? { cloud: !local } : {};
        // This sign-in's own machine was taken off Tynn (Tynn #1321).
        const removed = body?.removed === true ? { removed: { workstationId: typeof id === 'string' ? id : null } } : {};
        if (role) return { role, words: `${role}${body?.removed === true ? ', and removed' : ''}`, ...cloud, ...removed };
        // Tynn's own null: this sign-in is not bound to a workstation (WorkstationController::self). Not "no answer".
        if (body !== null && typeof body === 'object' && 'role' in body && body.role === null) return { role: null, words: 'null (this sign-in is not bound to a workstation)', unbound: true, ...cloud, ...removed };
        return { role: null, words: `no answer (HTTP ${res.status}, no role in it)`, ...cloud, ...removed };
    } catch (error) {
        return { role: null, words: `failed: ${error instanceof Error ? error.message : String(error)}` };
    }
}
