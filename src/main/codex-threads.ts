import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const THREAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * WHETHER A CODEX HOME CAN GO ON WITH A CONVERSATION (Tynn #1190), by the names of the files in its `sessions` (each ends with the
 * conversation's id); no file is opened. Asked before an agent is stopped to move there. One that is only archived is `absent`: measured
 * on Codex 0.180.0, an archived conversation is refused. An id of another form, or a folder that cannot be read, is `indeterminate`.
 */
export function codexThreadIn(threadId: string, home: string): 'present' | 'absent' | 'indeterminate' {
    if (!THREAD_ID.test(threadId)) return 'indeterminate';
    const wanted = threadId.toLowerCase(), sessions = join(home, 'sessions');
    // Newest first: folders are named by date, and an agent's conversation is most often a recent one.
    const holds = (dir: string): boolean => readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? 1 : -1))
        .some((entry) => (entry.isDirectory() ? holds(join(dir, entry.name)) : entry.name.toLowerCase().includes(wanted)));
    try { return existsSync(sessions) && holds(sessions) ? 'present' : 'absent'; } catch { return 'indeterminate'; }
}
