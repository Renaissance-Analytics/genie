import { closeSync, existsSync, fsyncSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { isKeptMail, type MailLost } from '../core/mail-lost.js';

/**
 * WHAT THE PERSON IS STILL TO BE TOLD OF A DAMAGED MAIL DATABASE (Tynn #1684), beside the mail. Written BEFORE the database is set aside:
 * a Genie that ends in between has it at its next start. It counts once the file it names is there.
 */
const fileOf = (dir: string): string => join(dir, 'mail-lost.json');

/**
 * With what is only for a try that was cut off: mail.json's mark as this one was written, and how many of `more` were in it then. That
 * mark still there says that mail.json was not written after it.
 */
export type MailLostNote = MailLost & { readonly mark?: string | null; readonly had?: number };

function read(dir: string): MailLostNote | null {
    try {
        const v = JSON.parse(readFileSync(fileOf(dir), 'utf8')) as Partial<MailLostNote> | null;
        if (typeof v?.at !== 'string' || Number.isNaN(Date.parse(v.at)) || typeof v.kept !== 'string' || !isKeptMail(v.kept)) return null;
        return { at: v.at, kept: v.kept, copyAt: typeof v.copyAt === 'string' && !Number.isNaN(Date.parse(v.copyAt)) ? v.copyAt : null, more: typeof v.more === 'number' ? v.more : 0, ...(typeof v.mark === 'string' || v.mark === null ? { mark: v.mark } : {}), ...(typeof v.had === 'number' ? { had: v.had } : {}) };
    } catch { return null; }
}

/** One whose file is not there: that database was not set aside yet. */
export function pendingMailLost(dir: string): MailLostNote | null {
    const lost = read(dir);
    return lost !== null && !existsSync(join(dir, lost.kept)) ? lost : null;
}

export function writeMailLost(dir: string, lost: MailLostNote): void {
    const file = fileOf(dir), temp = `${file}.${process.pid}.tmp`;
    const fd = openSync(temp, 'w');
    try { writeSync(fd, JSON.stringify(lost)); fsyncSync(fd); } finally { closeSync(fd); }
    renameOverSync(temp, file);
}

/** What is to be said now that the mail is open; one about a file that is not there is dropped. */
export function readMailLost(dir: string): MailLost | null {
    const lost = read(dir);
    if (lost !== null && existsSync(join(dir, lost.kept))) return { at: lost.at, kept: lost.kept, copyAt: lost.copyAt, more: lost.more };
    try { forgetMailLost(dir); } catch { /* looked at again at the next start */ }
    return null;
}

export function forgetMailLost(dir: string): void {
    rmSync(fileOf(dir), { force: true });
}
