import type { RemoteSection } from '../renderer/features.js';
import { TYNN_ROLE_RESTRICTED } from './tynn-role.js';

/**
 * WHETHER THIS MACHINE CAN BE REACHED FROM THE PERSON'S OTHER WORKSTATIONS (Tynn #1550), from what its host says of it.
 *
 * `offer`: remote access is off and the person never decided; `off`: they did. On, it is `reachable` only once the relay has
 * this machine, never because the switch says so. `none`: there is nothing to say. A restricted or a cloud machine is reached by
 * design, a locked one says so elsewhere, and what Tynn has not answered yet is not guessed.
 */
export type ReachHere =
    | { readonly kind: 'none' } | { readonly kind: 'offer' } | { readonly kind: 'off' } | { readonly kind: 'starting' } | { readonly kind: 'reachable' }
    | { readonly kind: 'failed'; readonly reason: string };

export function reachHere(remote: RemoteSection | null, asked: boolean): ReachHere {
    const tynn = remote?.tynnWorkstation;
    if (!remote || tynn?.registered !== true || !tynn.role || tynn.role === TYNN_ROLE_RESTRICTED || remote.neverLocks || remote.alwaysOn || remote.machineLock) return { kind: 'none' };
    if (!remote.enabled) return { kind: asked ? 'off' : 'offer' };
    if (tynn.relay?.state === 'reachable') return { kind: 'reachable' };
    return tynn.relay?.state === 'unavailable' ? { kind: 'failed', reason: tynn.relay.reason } : { kind: 'starting' };
}
