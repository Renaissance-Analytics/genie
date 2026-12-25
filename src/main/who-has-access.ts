import type { WhoHasAccessApi } from '../core/who-has-access.js';
import type { CallContext } from '../core/remote-protocol.js';

type Response = { readonly ok: boolean; readonly status: number; json(): Promise<unknown> };
type Request = (path: string, init: { method: 'GET' | 'POST' | 'DELETE'; body?: unknown }) => Promise<Response>;

export interface WhoHasAccessPorts {
    /** Settles once this host knows its account, or that it cannot open it: before that it is not known to be signed out. */
    readonly ready: () => Promise<unknown>;
    /** This host's Tynn account; `null` = none. */
    readonly account: () => { readonly host: () => string; readonly signedIn: () => boolean; readonly tooOld: () => string | null; readonly request: Request } | null;
    readonly workstation: () => { readonly registered: true; readonly workstationId: string } | { readonly registered: false; readonly reason: string } | null;
    /** Register this machine now, when it is not yet; settles once that was tried. */
    readonly register: () => Promise<void>;
    /** Every connection's right is asked again now, so whoever lost theirs is dropped at once. */
    readonly endSessions: () => Promise<void>;
    readonly log?: (line: string) => void;
}

export const SIGNED_OUT = '';
export const GONE = '';
// This Genie asks Tynn nothing of it yet.
export function whoHasAccess(_ports: WhoHasAccessPorts): WhoHasAccessApi {
    const no = async () => ({ ok: false as const, reason: '' });
    return { read: async () => ({ state: 'signed-out' }), newLink: no, endLink: no, takeAway: no };
}
export function accessOwnAnswers(_port: () => WhoHasAccessApi | null): Record<string, (args: unknown[], context?: CallContext) => Promise<unknown>> {
    return Object.fromEntries(['access.read', 'access.newLink', 'access.endLink', 'access.takeAway'].map((m) => [m, async () => null]));
}
