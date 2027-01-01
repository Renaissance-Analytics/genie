/**
 * WHAT IS SAID OF A FILE GENIE DID NOT WRITE (Tynn #1779): why, in plain words, where it is, and what the person does about it. Whoever
 * throws it puts `help` on the error (main/persons-file.ts, main/agent-config-files.ts); here it becomes what a record carries.
 */
export interface FileHelp {
    /** What to look at: the file, or what stands in its way. Absent = its name says it. */
    readonly path?: string;
    /** What to do, as a sentence. */
    readonly todo: string;
}
/** Absent `todo` = nothing is known to do. */
export interface FileNotWritten { readonly error: string; readonly path?: string; readonly todo?: string }

export const TRY_AGAIN = 'Press Sync now to try again.';

/** An error of the system's that nobody put into words is not the person's to read: a plain sentence, and the log keeps it. */
export function fileNotWritten(what: string, error: unknown): FileNotWritten {
    if (typeof (error as { code?: unknown } | null)?.code === 'string') {
        console.error(`[agent-files] ${what}: ${(error as Error).message}`);
        return { error: 'Genie could not write it.', todo: TRY_AGAIN };
    }
    const help = (error as { help?: FileHelp }).help;
    return { error: (error as Error).message, ...(help?.path === undefined ? {} : { path: help.path }), ...(help ? { todo: help.todo } : {}) };
}
