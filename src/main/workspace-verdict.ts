import type { TrustApi } from './hosting-trust.js';

/**
 * A WORKSPACE'S VERDICT, AS WHAT WOULD ACT IN IT ASKS FOR IT, from what was read last (no file is read here).
 *
 * `untrusted` once a read says so (the person's Untrust, or what would run and was never trusted); `unread` before the first
 * read, unless the person's own yes stands; `trusted` otherwise. The two differ where Genie has nothing to go by: no hosting,
 * so no trust record, or a workspace the registry does not have.
 */
export type WorkspaceVerdict = 'trusted' | 'untrusted' | 'unread';
/** With what Genie has nothing to go by, each said for itself: waiting changes neither. */
export type UnarmedVerdict = WorkspaceVerdict | 'no hosting' | 'unknown';

export interface WorkspaceVerdictPorts {
    /** Null: this host has no hosting. */
    readonly trust: Pick<TrustApi, 'view' | 'durable'> | null;
    readonly known: (workspaceId: string) => boolean;
}

export interface WorkspaceVerdicts {
    /** For its kept processes and its flows (Tynn #364): a person armed each, so with nothing to go by none is held. */
    readonly armed: (workspaceId: string) => WorkspaceVerdict;
    /** For what Genie starts that no person armed (Tynn #513, #514): with nothing to go by, nothing starts. */
    readonly unarmed: (workspaceId: string) => UnarmedVerdict;
}

export function workspaceVerdicts({ trust, known }: WorkspaceVerdictPorts): WorkspaceVerdicts {
    const unarmed = (workspaceId: string): UnarmedVerdict => {
        if (!known(workspaceId)) return 'unknown';
        if (trust === null) return 'no hosting';
        const view = trust.view(workspaceId);
        if (view === null) return trust.durable(workspaceId) ? 'trusted' : 'unread';
        return view.trusted ? 'trusted' : 'untrusted';
    };
    const armed = (workspaceId: string): WorkspaceVerdict => {
        const verdict = unarmed(workspaceId);
        return verdict === 'unknown' || verdict === 'no hosting' ? 'trusted' : verdict;
    };
    return { armed, unarmed };
}
