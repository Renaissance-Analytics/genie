import { hasFullControl, type ControlHolder } from '../core/full-control.js';
import { tynnUse } from '../core/owners-tynn.js';

type There = (ControlHolder & { readonly connected: boolean }) | null | undefined;
/** This computer's own window, or one that may change what the other computer has in Tynn (core/owners-tynn.ts). */
const mayChangeTynn = (state: There): boolean => state?.connected !== true || tynnUse(state) === 'act';

/** Somebody the other computer is shared with, who may not use its Tynn: told that it is the owner's. Its owner who only looks is told that instead (only-look.tsx). */
export const ownersOnlyThere = (state: There): boolean => state?.connected === true && tynnUse(state) === 'none';

/**
 * WHICH SHARE LINKS A WINDOW OFFERS (Tynn #587). This machine's own while nothing is connected; the host's while its owner
 * drives it, because the host being shared makes the link. A guest is offered none, and never this machine's instead.
 */
export function shareDoor<S>(input: { connected: boolean; isOwner: boolean; own: S | undefined; remote: S | undefined }): S | undefined {
    if (!input.connected) return input.own;
    return input.isOwner ? input.remote : undefined;
}

/** Whose value of a shared agent's setting it is, that machine's or Tynn's (Tynn #1005): for its owner, as with its key (Tynn #1832). */
export function settleSyncDoor<A extends unknown[], R>(state: There, settle: ((agentId: string, ...a: A) => Promise<R>) | undefined, agentId: string): ((...a: A) => Promise<R>) | undefined {
    if (!settle || !mayChangeTynn(state)) return undefined;
    return (...a) => settle(agentId, ...a);
}

/** Yes or no to what somebody let a shared agent do elsewhere (Tynn #1277): about that machine alone, so for whoever has full control of it. */
export function decideSyncDoor<A extends unknown[], R>(state: There, settle: ((agentId: string, ...a: A) => Promise<R>) | undefined, agentId: string): ((...a: A) => Promise<R>) | undefined {
    if (!settle || (state?.connected === true && !hasFullControl(state))) return undefined;
    return (...a) => settle(agentId, ...a);
}

/**
 * "Make a new key" for an agent (Tynn #1289), made with that machine's own pairing, in its owner's name: for its owner (Tynn #1832).
 * Anybody else reads the line and has no button. `state`: the machine this window drives; none = this one.
 */
export function renewKeyDoor<R>(state: There, renew: ((agentId: string, revokeUnused: boolean) => Promise<R>) | undefined, agentId: string): ((revokeUnused: boolean) => Promise<R>) | undefined {
    if (!renew || !mayChangeTynn(state)) return undefined;
    return (revokeUnused) => renew(agentId, revokeUnused);
}
