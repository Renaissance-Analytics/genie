import { rmSync, type RmOptions } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Worker } from 'node:worker_threads';
import { vi } from 'vitest';
import type { InboxMessage } from '../../src/main/inbox-store.js';
import { MAIL_COPY_BEGINS_MS } from '../../src/main/mail-copy.js';
import { openMailDbs } from '../../src/main/mail-db.js';

/**
 * THE WORKER THAT COPIES THE MAIL MAY BEGIN LATE (Tynn #1858): on a busy Windows one start in some hundreds takes many seconds, and Genie
 * waits for it as long as this says. A test that really starts it waits as long, and a little for the copy itself.
 */
export const COPY_WAIT_MS = MAIL_COPY_BEGINS_MS + 10_000;
/** For a file whose tests, or what closes up after them, start that worker: each may wait for as many of its starts as one test has. */
export function waitsForTheCopy(starts = 4): void { vi.setConfig({ testTimeout: starts * COPY_WAIT_MS, hookTimeout: starts * COPY_WAIT_MS }); }

let heard: number | null = null;
let turn = 0;
/** A worker of the copy, whose first word, or whose end, {@link tookSinceHeard} counts from: the end of one from before it does not count. */
export function heardOf(worker: Worker): Worker {
    const mine = turn;
    const now = (): void => { if (mine === turn) heard ??= Date.now(); };
    return worker.once('message', now).once('exit', now);
}
/** How long `what` took: `all` of it, and `since` the copy's worker was first heard of. With none heard of, both are all of it. */
export async function tookSinceHeard(what: () => Promise<unknown>): Promise<{ readonly all: number; readonly since: number }> {
    const from = Date.now();
    heard = null;
    turn += 1;
    await what();
    const end = Date.now();
    return { all: end - from, since: end - (heard ?? from) };
}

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
