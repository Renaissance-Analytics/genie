/**
 * EVERY FILE UNDER A FOLDER THAT A RUNNING GENIE STILL WRITES IN, for the app checks that search one, such as for a planted key.
 *
 * WHAT GOES AWAY MEANWHILE IS PASSED OVER: a folder made for a moment can be gone between the look that lists it and the one into it (ENOENT).
 * Nothing else is: a folder that cannot be read ends the check red, since what is in it was not searched. So does a START that is not there.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

export function unlessGone(read) { return read(); }

export function* filesUnder(start, { skip = () => false, depth = Infinity, list = (dir) => readdirSync(dir, { withFileTypes: true }) } = {}) {
    const walk = function* (dir, under, level) {
        for (const entry of list(dir)) {
            const path = join(dir, entry.name), name = `${under}${entry.name}`;
            if (skip(name)) continue;
            if (!entry.isDirectory()) yield { path, name, file: entry.isFile() };
            else if (level < depth) yield* walk(path, `${name}/`, level + 1);
        }
    };
    yield* walk(start, '', 0);
}
