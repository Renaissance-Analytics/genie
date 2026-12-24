import { readFile, stat } from 'node:fs/promises';
import { relative } from 'node:path';
import { withoutComments } from '../core/comments-in.js';
import type { LookUp } from '../core/compliance/review-steps.js';
import { confinePathSync } from './workspace-confine.js';

/**
 * WHETHER A PLACE A REVIEW NAMES IS REALLY THERE (Tynn #516): the file is in the workspace, and the line has the words the review
 * copied from it. A session miscounts lines now and then, so words that stand on one other line only are found there. What
 * comes back is the place as it is, never as it was named.
 */
const MAX_BYTES = 2_000_000;
/** Shorter ones ("});") stand anywhere. */
const LEAST = 6;

/** Whether a word of these stands outside a comment on that line, once at least. */
function doesSomething(code: string, line: string, words: string): boolean {
    for (let at = line.indexOf(words); at >= 0; at = line.indexOf(words, at + 1)) if (/[\p{L}\p{N}]/u.test(code.slice(at, at + words.length))) return true;
    return false;
}

const squeeze = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** `folder` null: the workspace is not there, and nor is any place in it. */
export function repoPlaces(folder: string | null): LookUp {
    const linesOf = async (path: string): Promise<readonly string[] | null> => {
        const found = await stat(path);
        return found.isFile() && found.size <= MAX_BYTES ? (await readFile(path, 'utf8')).split(/\r?\n/).map(squeeze) : null;
    };
    return async (where, words) => {
        const named = /^(.+?):(\d{1,7})(?:[-:]\d+)*$/.exec(where.replace(/[\x5c]/g, '/')), want = squeeze(words);
        if (folder === null || named === null || want.length < LEAST) return null;
        let path: string;
        try { path = confinePathSync(folder, named[1]!, 'it was not looked at'); } catch { return null; }
        const name = relative(folder, path).replace(/[\x5c]/g, '/');
        // Git's own files are none of the repo's.
        if (/(?:^|\/)\.git\//i.test(name)) return null;
        const lines = await linesOf(path).catch(() => null);
        if (lines === null) return null;
        const having = lines.flatMap((line, i) => (line.includes(want) ? [i + 1] : [])), asNamed = Number(named[2]);
        const n = having.includes(asNamed) ? asNamed : having.length === 1 ? having[0]! : null;
        return n === null ? null : { where: `${name}:${n}`, comment: !doesSomething(withoutComments(name, lines)[n - 1]!, lines[n - 1]!, want) };
    };
}
