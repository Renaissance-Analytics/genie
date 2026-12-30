/**
 * AN UPDATE ASKED FOR FROM ANOTHER WINDOW OR A PHONE (Tynn #1360), while a window on that computer has edits that are only in memory: it
 * does not start until the person who pressed it says so. They are told how many files, never which: the window that has them may
 * be somebody else's.
 */
export interface InstallAsk {
    /** This client asks the person itself. One that does not say so is an earlier Genie, and is refused in words. */
    readonly canAsk?: true;
    /** The person has said so. */
    readonly anyway?: true;
}
export interface InstallHeld { readonly unsaved: number }

export function readInstallAsk(_raw: unknown): InstallAsk { return {}; }
/** The files an answer names as not saved, or 0 where the update was not held back. */
export function unsavedOf(_answer: unknown): number { return 0; }
export function unsavedThereWords(_files: number): string { return ''; }
