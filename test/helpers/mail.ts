import { rmSync, type RmOptions } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { InboxMessage } from '../../src/main/inbox-store.js';
import { openMailDbs } from '../../src/main/mail-db.js';

/** The mail databases under `dir` that a test left open, closed: Windows removes no file that is open. */
export function closeMail(dir: string): void {
    for (const [file, db] of [...openMailDbs]) if (file.startsWith(resolve(dir) + sep)) db.close();
}

/** The messages as they are on disk now, read beside the store that has them open: a second store would take the mail over from it. */
export function savedMail(dir: string): InboxMessage[] {
    const db = new DatabaseSync(join(dir, 'runtime', 'inbox', 'mail.db'), { readOnly: true });
    try { return db.prepare('SELECT message FROM mail ORDER BY seq').all().map((row) => JSON.parse(String(row['message'])) as InboxMessage); } finally { db.close(); }
}

/** A test's home, removed with the mail in it. */
export async function rmHome(dir: string, options: RmOptions): Promise<void> {
    closeMail(dir);
    await rm(dir, options);
}
export function rmHomeSync(dir: string, options: RmOptions): void {
    closeMail(dir);
    rmSync(dir, options);
}
