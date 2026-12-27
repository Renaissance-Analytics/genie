/**
 * WHO MAY ONLY LOOK (Tynn #1265): a window onto another machine whose every change that machine refuses. It draws what it
 * reads, and no control that writes. Three ways to it: a link made read-only, the person at that machine set this one to
 * View (it goes and comes while connected), and a machine where changes are blocked, for the owner's own devices too (Tynn #1355): it refuses theirs as well.
 *
 * The other side of `hasFullControl` (full-control.ts), not its opposite: a link to one workspace with Control is neither.
 */
export type OnlyLook = 'link' | 'view' | 'locked';

export interface LookState {
    /** Absent = connected. `false`: nothing is known of what this window may do. */
    readonly connected?: boolean | undefined;
    readonly readonly?: boolean | undefined;
    readonly viewOnly?: boolean | undefined;
    readonly locked?: boolean | undefined;
}

/** `null` = it may act (or it is this machine's own window). The link first: that one stays whatever is chosen at the host. */
export function onlyLook(state: LookState | null | undefined): OnlyLook | null {
    if (!state || state.connected === false) return null;
    if (state.readonly === true) return 'link';
    if (state.viewOnly === true) return 'view';
    return state.locked === true ? 'locked' : null;
}

/** Why nothing here can be pressed, as the window says it. */
export function onlyLookWords(why: OnlyLook, host: string | null): string {
    const name = host ?? 'The other machine';
    if (why === 'link') return 'This link only reads: you can look, not change anything.';
    if (why === 'view') return `${name} set you to View: you can look, not change anything.`;
    return `Changes are blocked on ${name}: you can look, not change anything, until somebody there allows them again.`;
}
