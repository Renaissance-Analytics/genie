import type { RemoteSection } from '../renderer/features.js';
import { TYNN_ROLE_RESTRICTED } from './tynn-role.js';

/**
 * WHETHER THIS MACHINE CAN BE REACHED FROM THE PERSON'S OTHER WORKSTATIONS (Tynn #1550), from what its host says of it.
 *
 * `offer`: remote access is off and the person never decided; `off`: they did. On, it is `reachable` only once the relay has
 * this machine, never because the switch says so. `none`: there is nothing to say. A restricted or a cloud machine is reached by
 * design, a locked one says so elsewhere, one whose person signed out of Tynn has no other workstations to be reached from, and what Tynn
 * has not answered yet is not guessed. `failed`: on, and not reachable, for whatever reason; `retries`: Genie goes on trying by itself;
 * `signIn`: the sign-in to Tynn ended without the person ending it, and only a new one helps.
 */
export type ReachHere =
    | { readonly kind: 'none' } | { readonly kind: 'offer' } | { readonly kind: 'off' } | { readonly kind: 'starting' } | { readonly kind: 'reachable' }
    | { readonly kind: 'failed'; readonly reason: string; readonly retries: boolean; readonly signIn?: true };

/** A link that was lost is mostly back in a moment: only after this long is the machine said to be not reachable. */
export const LOST_QUIET_MS = 10_000;

export function reachHere(remote: RemoteSection | null, asked: boolean, now: number = Date.now()): ReachHere {
    const tynn = remote?.tynnWorkstation;
    if (!remote || !tynn || tynn.role === TYNN_ROLE_RESTRICTED || remote.neverLocks || remote.alwaysOn || remote.machineLock) return { kind: 'none' };
    if (!tynn.registered) return remote.enabled && !tynn.signedOut ? { kind: 'failed', reason: tynn.reason, retries: !tynn.removed && !tynn.last, ...(tynn.signIn ? { signIn: true as const } : {}) } : { kind: 'none' };
    const relay = tynn.relay;
    // Said also while Tynn has not answered what this machine is: that may be the very reason.
    if (remote.enabled && relay?.state === 'unavailable') return { kind: 'failed', reason: relay.reason, retries: !relay.last };
    if (remote.enabled && relay?.state === 'reconnecting' && now - relay.since >= LOST_QUIET_MS) return { kind: 'failed', reason: relay.reason, retries: true };
    if (!tynn.role) return { kind: 'none' };
    if (!remote.enabled) return { kind: asked ? 'off' : 'offer' };
    return { kind: relay?.state === 'reachable' ? 'reachable' : 'starting' };
}
