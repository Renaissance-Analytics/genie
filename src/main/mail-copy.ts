import type { Worker } from 'node:worker_threads';
import type { MailDb } from './mail-db.js';

/**
 * THE COPY OF THE MAIL AN OLDER GENIE READS (Tynn #1257). The mail is in a database an older version does not know; it reads
 * mail.json. A person goes back to an older version mostly after something went wrong, so a copy made only at a clean stop would
 * be missing exactly then. It is made when the mail changed and has been quiet for some minutes, at the latest after a quarter of
 * an hour of changes, and once at a clean stop. After a crash an older version lacks at most that quarter of an hour, and this
 * version still has it.
 *
 * ON A WORKER, never on genie-host's loop: written out whole it is the very write the database took away. The worker opens the
 * database to read, writes beside mail.json and renames over it, so there is a whole file at every moment.
 *
 * NEVER OVER ANOTHER'S WORK. If mail.json is not the file this version last saw there, an older Genie wrote it. The worker leaves it
 * and says so, and it is taken over first.
 */

/** The worker's own source, as text, run with `eval`: a literal, never a function's `toString()` (files-watch-worker.ts says why). */
export const MAIL_COPY_SOURCE = '';

export const MAIL_COPY_QUIET_MS = 3 * 60_000;
export const MAIL_COPY_LONGEST_MS = 15 * 60_000;
/** After a deletion. */
export const MAIL_COPY_SOON_MS = 1_000;
/** A clean stop waits this long for its copy and no longer. */
export const MAIL_COPY_AT_STOP_MS = 3_000;

type CopyWorker = Pick<Worker, 'on' | 'terminate' | 'unref'>;
export type Said = { readonly foreign: true } | { readonly failed: string } | { readonly rev: number; readonly seen: string | null };

export interface MailCopyPorts {
    readonly db: Pick<MailDb, 'file' | 'rev' | 'seen' | 'copied' | 'sawCopy'>;
    readonly dir: string;
    /** mail.json is an older Genie's: taken over before anything is written there. */
    readonly foreign: () => Promise<void>;
    readonly say: (line: string) => void;
    readonly quietMs?: number;
    readonly longestMs?: number;
    readonly startWorker?: (source: string, workerData: unknown) => CopyWorker;
}

export class MailCopier {
    constructor(_ports: MailCopyPorts) { /* not yet */ }
    changed(_soon = false): void { /* not yet */ }
    async copy(): Promise<void> { /* not yet */ }
    async stop(_limitMs: number = MAIL_COPY_AT_STOP_MS): Promise<void> { /* not yet */ }
}
