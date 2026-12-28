/**
 * WHO HAS FULL CONTROL OF A HOST (the owner, 2026-12-23): connected to a workstation with Control = full control of it.
 * That is the host's own owner, or somebody holding a grant of the WHOLE workstation. Never on a read-only link, and never
 * while the person at the host has them on View: that comes first, for the owner's own devices too. One rule, asked by the host at every door and by a window deciding what to offer.
 *
 * It says what somebody may DO, never who they are: a guest with full control is still a guest in the activity log, and
 * agent mail between workstations is taken only from the host's owner. Two things it does not give: the share links of the
 * host and its lock (the owner's: a locked host stops everybody else), and letting a device in or choosing who may only watch (that machine's own screen's).
 */
export interface ControlHolder {
    readonly isOwner: boolean;
    /** The one workspace this link shares; `null` = the whole workstation. */
    readonly workspaceId: string | null;
    readonly readonly?: boolean | undefined;
    /** The person at the host has set them to watch only (Tynn #732). */
    readonly viewOnly?: boolean | undefined;
}

export function hasFullControl(who: ControlHolder): boolean {
    if (who.readonly === true || who.viewOnly === true) return false;
    return who.isOwner || who.workspaceId === null;
}

/** Refused for lack of full control, in words a person reads: never a method's name. */
export const needsFullControl = (host: string): string => `Only the owner of ${host}, or someone with full control of the whole workstation, can do that`;

/** Refused because it is the host owner's alone. */
export const ownersAlone = (host: string): string => `Only the owner of ${host} can do that`;
