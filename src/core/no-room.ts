/**
 * THE DISK DID NOT LET IT BE WRITTEN (Tynn #1852): `full`, or `read-only`; `null` for every other error. Found in the error itself, in
 * what it was caused by, and in the words Node and SQLite use for it where only those were passed on. A file Genie may not write
 * (EACCES, EPERM) is not the disk's doing, and neither is a disk that fails to read (EIO). SQLite says no more than "disk I/O error" for
 * some of its files on a full disk ({@link sqliteFailed}): then the disk itself is asked (src/main/disk-room.ts).
 */
export type NoRoom = 'full' | 'read-only';
const CODES: Readonly<Record<string, NoRoom>> = { ENOSPC: 'full', EDQUOT: 'full', EROFS: 'read-only' };
const SQLITE_FULL = 13, SQLITE_IOERR = 10;
const DEEPEST = 8;

export function noRoom(error: unknown, depth = 0): NoRoom | null {
    if (!(error instanceof Error) || depth > DEEPEST) return null;
    const { code, errcode } = error as { code?: unknown; errcode?: unknown };
    if (typeof code === 'string' && CODES[code]) return CODES[code];
    if (typeof errcode === 'number' && errcode % 256 === SQLITE_FULL) return 'full';
    const said = /\b(ENOSPC|EDQUOT|EROFS): /.exec(error.message)?.[1];
    if (said !== undefined) return CODES[said]!;
    if (error.message.includes('database or disk is full')) return 'full';
    for (const inner of [error.cause, ...(error instanceof AggregateError ? error.errors : [])]) {
        const found = noRoom(inner, depth + 1);
        if (found !== null) return found;
    }
    return null;
}

/** SQLite could not read or write one of its files, and does not say why. */
export function sqliteFailed(error: unknown, depth = 0): boolean {
    if (!(error instanceof Error) || depth > DEEPEST) return false;
    const { errcode } = error as { errcode?: unknown };
    if ((typeof errcode === 'number' && errcode % 256 === SQLITE_IOERR) || error.message.includes('disk I/O error')) return true;
    return [error.cause, ...(error instanceof AggregateError ? error.errors : [])].some((inner) => sqliteFailed(inner, depth + 1));
}

/** What genie-host ends with then, which the launcher reads (native/launcher/src/host.rs): the disk is too full for a word in a file. */
export const EXIT_NO_ROOM: Readonly<Record<NoRoom, number>> = { full: 28, 'read-only': 30 };
