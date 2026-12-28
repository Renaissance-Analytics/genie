import { existsSync, readdirSync, type Dirent } from 'node:fs';
import { join } from 'node:path';

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * THE MOST FOLDERS ONE LOOK FOR A CODEX CONVERSATION OPENS (Tynn #1244). Codex keeps one folder a day, and the look runs on the host's own
 * loop: past this many (over two years of days) it stops and says it did not finish.
 */
export const CODEX_LOOK_FOLDERS = 800;
export type ReadFolder = (dir: string) => Dirent[];
const readFolder: ReadFolder = (dir) => readdirSync(dir, { withFileTypes: true });

/** The day folders a conversation's id points at: Codex's ids begin with when they were made. The days beside it too, for the time zone. */
export function daysOf(id: string): string[] {
    if (id[14] !== '7') return [];
    const made = new Date(Number.parseInt(id.slice(0, 8) + id.slice(9, 13), 16));
    return [0, 1, -1].map((days) => {
        const day = new Date(made.getFullYear(), made.getMonth(), made.getDate() + days);
        return join(String(day.getFullYear()), String(day.getMonth() + 1).padStart(2, '0'), String(day.getDate()).padStart(2, '0'));
    });
}

/**
 * A CODEX CONVERSATION'S FILE below `root`, by its name alone, or `null`: first in the day its id was made, then day by day from the newest,
 * {@link CODEX_LOOK_FOLDERS} folders at the most. Throws when a folder cannot be read, and when it stopped before the end.
 */
export function codexFileIn(threadId: string, root: string, read: ReadFolder = readFolder): string | null {
    const wanted = threadId.toLowerCase();
    const named = (entry: Dirent): boolean => !entry.isDirectory() && entry.name.toLowerCase().includes(wanted);
    for (const day of daysOf(wanted)) {
        let found: Dirent | undefined;
        try { found = read(join(root, day)).find(named); } catch { /* no such day, or not to be read: the look below says */ }
        if (found !== undefined) return join(day, found.name);
    }
    let left = CODEX_LOOK_FOLDERS;
    const look = (below: string): string | null => {
        if (left === 0) throw new Error('too many folders to look through');
        left -= 1;
        for (const entry of read(join(root, below)).sort((a, b) => (a.name < b.name ? 1 : -1))) {
            if (named(entry)) return join(below, entry.name);
            if (!entry.isDirectory()) continue;
            const deeper = look(join(below, entry.name));
            if (deeper !== null) return deeper;
        }
        return null;
    };
    return look('');
}

/**
 * WHETHER A CODEX HOME CAN GO ON WITH A CONVERSATION (Tynn #1190), by the names of the files in its `sessions` (each ends with the
 * conversation's id); no file is opened. Asked before an agent is stopped to move there. One that is only archived is `absent`: measured
 * on Codex 0.180.0, an archived conversation is refused. An id of another form, or a folder that cannot be read or looked through to its end, is `indeterminate`.
 */
export function codexThreadIn(threadId: string, home: string): 'present' | 'absent' | 'indeterminate' {
    if (!THREAD_ID.test(threadId)) return 'indeterminate';
    const sessions = join(home, 'sessions');
    try { return existsSync(sessions) && codexFileIn(threadId, sessions) !== null ? 'present' : 'absent'; } catch { return 'indeterminate'; }
}
