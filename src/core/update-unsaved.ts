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

export function readInstallAsk(raw: unknown): InstallAsk {
    const { canAsk, anyway } = (typeof raw === 'object' && raw !== null ? raw : {}) as { canAsk?: unknown; anyway?: unknown };
    return { ...(canAsk === true ? { canAsk } : {}), ...(anyway === true ? { anyway } : {}) };
}
/** The files an answer names as not saved, or 0 where the update was not held back. */
export function unsavedOf(answer: unknown): number {
    const { unsaved } = (typeof answer === 'object' && answer !== null ? answer : {}) as { unsaved?: unknown };
    return typeof unsaved === 'number' && unsaved > 0 ? unsaved : 0;
}
export const unsavedThereWords = (files: number): string => `${files} ${files === 1 ? 'file on that computer has' : 'files on that computer have'} edits that are not saved.`;
