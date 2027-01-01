type TynnRequest = (path: string, init: { method: 'GET' | 'POST'; body?: unknown }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** What Tynn said about the workstation of this sign-in (`GET /api/v1/workstations/me`). */
export interface OwnWorkstation {
    /** Tynn answered about it; `false` = no answer, and nothing is known from it. */
    readonly answered: boolean;
    /** What happened, in words for the log (beta.61.1). */
    readonly words: string;
    /** Tynn answered, and this sign-in is not bound to a workstation. */
    readonly unbound?: true;
    /** Tynn's word that this is a cloud machine, or that it is not (Tynn #1323); absent = it did not say. */
    readonly cloud?: boolean;
    /** This sign-in's own machine was taken off Tynn (Tynn #1321); its id when it names one. */
    readonly removed?: { readonly workstationId: string | null };
}

export async function readOwnWorkstation(request: TynnRequest): Promise<OwnWorkstation> {
    try {
        const res = await request('/api/v1/workstations/me', { method: 'GET' });
        if (!res.ok) return { answered: false, words: `no answer (HTTP ${res.status})` };
        const body = (await res.json().catch(() => null)) as { removed?: unknown; workstation?: { id?: unknown; is_local?: unknown } | null } | null;
        const own = body !== null && typeof body === 'object' ? body.workstation : undefined;
        if (own === null) return { answered: true, words: 'this sign-in is not bound to a workstation', unbound: true };
        if (typeof own !== 'object' || typeof own.id !== 'string') return { answered: false, words: `no answer (HTTP ${res.status}, no workstation in it)` };
        const removed = body!.removed === true;
        return { answered: true, words: removed ? 'removed' : 'this workstation', ...(typeof own.is_local === 'boolean' ? { cloud: !own.is_local } : {}), ...(removed ? { removed: { workstationId: own.id } } : {}) };
    } catch (error) {
        return { answered: false, words: `failed: ${error instanceof Error ? error.message : String(error)}` };
    }
}
