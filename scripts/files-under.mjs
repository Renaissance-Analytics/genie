/**
 * EVERY FILE UNDER A FOLDER THAT A RUNNING GENIE STILL WRITES IN, for the app checks that search one, such as for a planted key.
 *
 * WHAT GOES AWAY MEANWHILE IS PASSED OVER: a folder made for a moment can be gone between the look that lists it and the one into it (ENOENT).
 * Nothing else is: a folder that cannot be read ends the check red, since what is in it was not searched. So does a START that is not there.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

/** What `read` gives; `null` when what it reads is gone. Any other error is thrown on. */
export function unlessGone(read) {
    try { return read(); } catch (error) { if (error?.code === 'ENOENT') return null; throw error; }
}

export function* filesUnder(start, { skip = () => false, depth = Infinity, list = (dir) => readdirSync(dir, { withFileTypes: true }) } = {}) {
    const walk = function* (entries, dir, under, level) {
        for (const entry of entries) {
            const path = join(dir, entry.name), name = `${under}${entry.name}`;
            if (skip(name)) continue;
            if (!entry.isDirectory()) yield { path, name, file: entry.isFile() };
            else if (level < depth) yield* walk(unlessGone(() => list(path)) ?? [], path, `${name}/`, level + 1);
        }
    };
    yield* walk(list(start), start, '', 0);
}
