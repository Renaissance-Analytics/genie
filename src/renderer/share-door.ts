import { hasFullControl, type ControlHolder } from '../core/full-control.js';

/**
 * WHICH SHARE LINKS A WINDOW OFFERS (Tynn #587). This machine's own while nothing is connected; the host's while its owner
 * drives it, because the host being shared makes the link. A guest is offered none, and never this machine's instead.
 */
export function shareDoor<S>(input: { connected: boolean; isOwner: boolean; own: S | undefined; remote: S | undefined }): S | undefined {
    if (!input.connected) return input.own;
    return input.isOwner ? input.remote : undefined;
}

/**
 * "Make a new key" for an agent (Tynn #1289), made with that machine's own pairing: for whoever has full control of it. Who may
 * only look, or was given one workspace, reads the line and has no button. `state`: the machine this window drives; none = this one.
 */
export function renewKeyDoor<R>(state: (ControlHolder & { readonly connected: boolean }) | null | undefined, renew: ((agentId: string, revokeUnused: boolean) => Promise<R>) | undefined, agentId: string): ((revokeUnused: boolean) => Promise<R>) | undefined {
    if (!renew || (state?.connected === true && !hasFullControl(state))) return undefined;
    return (revokeUnused) => renew(agentId, revokeUnused);
}
