import { statSync } from 'node:fs';
import type { MailState, TakenOver } from '../core/mail-take-over.js';
import type { InboxMessage } from './inbox-store.js';

/**
 * THE MAIL, ONE ROW A MESSAGE (Tynn #1257). It was one file, mail.json, written whole for every send and every read mark: at
 * 23 MB each of them held genie-host's loop, and with it every agent and every window. Here a change writes what changed, in one
 * transaction that is on disk when it returns (WAL, synchronous FULL).
 *
 * MOVED ONCE from mail.json, in one transaction, and compared before it counts. mail.json is only read for it. A move that
 * fails leaves nothing behind and the mail where it was: `open` answers `null` and the store goes on with the file, as before.
 *
 * AN OLDER GENIE knows only mail.json, so a copy of the mail is kept there (mail-copy.ts). `seen` is that file as this database
 * knows it. When it is another one, an older Genie has written it: what it did is taken over (core/mail-take-over.ts).
 *
 * ONE WRITER. Whoever opens the mail takes it: a mark in the database, asked for in every write. A genie-host that is not quite
 * gone when the next one opens can therefore write nothing the next one does not know of; its write is refused, and said.
 */

export interface MailChange {
    readonly put: readonly InboxMessage[];
    readonly removed: readonly string[];
}

/** mail.json's size and time, or `null` when it is not there. */
export function fileMark(file: string): string | null {
    try {
        const s = statSync(file);
        return `${s.size}:${s.mtimeMs}`;
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
    }
}

export const TAKEN = 'another Genie has opened the mail since; nothing was written';

/** The databases open in this process, by file: opening one again ends the one before. */
export const openMailDbs = new Map<string, MailDb>();

export interface MailDbPorts {
    readonly dir: string;
    readJson(): Promise<MailState>;
    readonly now: () => string;
    readonly say: (line: string) => void;
}

/** Not there yet: the mail stays in mail.json. */
export class MailDb {
    readonly file = ''; readonly rev = 0; readonly seen: string | null = null; readonly copied = 0;
    static async open(_ports: MailDbPorts): Promise<{ db: MailDb; mail: MailState } | null> { return null; }
    async follow(_ports: Pick<MailDbPorts, 'dir' | 'readJson' | 'now' | 'say'>, _mail: MailState | (() => MailState)): Promise<TakenOver | null> { return null; }
    write(_mail: MailState, _change: MailChange, _seen?: string | null): void { /* not yet */ }
    sawCopy(_mark: string | null, _rev?: number): void { /* not yet */ }
    close(): void { /* not yet */ }
}
