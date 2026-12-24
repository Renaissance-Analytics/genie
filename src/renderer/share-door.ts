/**
 * WHICH SHARE LINKS A WINDOW OFFERS (Tynn #587). This machine's own while nothing is connected; the host's while its owner
 * drives it, because the host being shared makes the link. A guest is offered none, and never this machine's instead.
 */
export function shareDoor<S>(input: { connected: boolean; isOwner: boolean; own: S | undefined; remote: S | undefined }): S | undefined {
    if (!input.connected) return input.own;
    return input.isOwner ? input.remote : undefined;
}

/**
 * "Make a new key" for an agent (Tynn #1289): the key is made in the name of the person that machine is signed in as, so a guest of
 * it has no button. `state`: the machine this window drives; none = this one.
 */
export function renewKeyDoor<R>(state: { readonly connected?: boolean; readonly isOwner?: boolean } | null | undefined, renew: ((agentId: string) => Promise<R>) | undefined, agentId: string): (() => Promise<R>) | undefined {
    return renew ? shareDoor({ connected: state?.connected === true, isOwner: state?.isOwner === true, own: () => renew(agentId), remote: () => renew(agentId) }) : undefined;
}
