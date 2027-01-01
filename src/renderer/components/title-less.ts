/** What of the title bar's right end goes at which step where it has no room (core/title-fit.ts `TIGHTER`; TitleBar.tsx sets the step). */
export const LESS = {
    names: '[[data-tight~=names]_&]:hidden',
    words: '[[data-tight~=words]_&]:hidden',
    small: '[[data-tight~=small]_&]:hidden',
    /** What is used of an account, last of all: its logo stays, and the button's name says it. */
    figures: '[[data-tight~=figures]_&]:hidden',
    /** Without its words only a button is left of it, which cannot be cut: the names beside it are, before they go. */
    kept: '[[data-tight~=words]_&]:shrink-0',
} as const;
