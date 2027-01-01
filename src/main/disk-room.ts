import { closeSync, fsyncSync, openSync, rmSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { noRoom, sqliteFailed, type NoRoom } from '../core/no-room.js';

/** More than SQLite asks for at once to open a database. */
const ROOM = 1 << 20;

/** Whether a file of 1 MB still goes into that folder: `null` when it does, or when something else is in the way. */
export function diskRoom(folder: string): NoRoom | null {
    const file = join(folder, `.room-${process.pid}`);
    let open: number | undefined, found: NoRoom | null = null;
    try {
        open = openSync(file, 'w', 0o600);
        const bytes = Buffer.alloc(ROOM);
        for (let at = 0; at < ROOM;) at += writeSync(open, bytes, at);
        fsyncSync(open);
    } catch (error) { found = noRoom(error); }
    if (open !== undefined) try { closeSync(open); } catch { /* what was found stands */ }
    try { rmSync(file, { force: true }); } catch { /* nothing was made there */ }
    return found;
}

/** Why a start ended, when its disk is the cause (Tynn #1852): by what the error says, or by the disk itself where SQLite does not say it. */
export const noRoomFor = (error: unknown, folder: string): NoRoom | null => noRoom(error) ?? (sqliteFailed(error) ? diskRoom(folder) : null);
