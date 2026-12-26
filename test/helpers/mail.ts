import { rmSync, type RmOptions } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { openMailDbs } from '../../src/main/mail-db.js';

/** The mail databases under `dir` that a test left open, closed: Windows removes no file that is open. */
export function closeMail(dir: string): void {
    for (const [file, db] of [...openMailDbs]) if (file.startsWith(resolve(dir) + sep)) db.close();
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
