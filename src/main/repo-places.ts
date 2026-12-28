import { readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, relative } from 'node:path';
import { withoutComments } from '../core/comments-in.js';
import type { LookUp } from '../core/compliance/review-steps.js';
import { resolveProgram } from '../core/program-lookup.js';
import { gitIgnoredOver } from './dotenv-sync.js';
import { onlyGenies, withGeniesMarked, withoutGenies } from './genie-files.js';
import { execFileRunner } from './toolchain-runner.js';
import { confinePathSync } from './workspace-confine.js';

const gitIgnored = gitIgnoredOver((program, args, options) => execFileRunner(resolveProgram(program), args, options));

/**
 * WHETHER A PLACE A REVIEW NAMES IS REALLY THERE (Tynn #516): the file is in the workspace, and the line has the words the review
 * copied from it. A session miscounts lines now and then, so words that stand on one other line only are found there. What
 * comes back is the place as it is, never as it was named.
 *
 * A review is of the person's repo (Tynn #1432): a file that git ignores is no place in it, and nor is what Genie writes there and
 * keeps (genie-files.ts). A file git tracks counts, whatever it is called. Where git cannot say, only Genie's own is left out. A line
 * of Genie's in the person's own project.json or .gitignore is there, and it is told whose it is.
 */
const MAX_BYTES = 2_000_000;
/** Shorter ones ("});") stand anywhere: they count only as the whole line, and if there is a word in them. */
const LEAST = 6;

/** Whether a word of these stands outside a comment on that line, once at least. */
function doesSomething(code: string, line: string, words: string): boolean {
    for (let at = line.indexOf(words); at >= 0; at = line.indexOf(words, at + 1)) if (/[\p{L}\p{N}]/u.test(code.slice(at, at + words.length))) return true;
    return false;
}

const squeeze = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** `folder` null: the workspace is not there, and nor is any place in it. */
export function repoPlaces(folder: string | null): LookUp {
    const linesOf = async (path: string, root: string): Promise<{ readonly lines: readonly string[]; readonly marked: readonly string[] } | null> => {
        const found = await stat(path);
        if (!found.isFile() || found.size > MAX_BYTES) return null;
        // By where it really is: another name can lead to it.
        const name = relative(await realpath(root), await realpath(path)).replace(/[\x5c]/g, '/'), text = withoutGenies(name, await readFile(path, 'utf8'));
        const inLines = (whole: string) => whole.split(/\r?\n/).map(squeeze);
        return text === null ? null : { lines: inLines(text), marked: inLines(withGeniesMarked(name, text)) };
    };
    /** Asked of git once for each file: a look is for one review. */
    const ignored = new Map<string, Promise<boolean>>();
    const isIgnored = async (path: string): Promise<boolean> => {
        const real = await realpath(path);
        const asked = ignored.get(real) ?? gitIgnored(dirname(real), basename(real)).then((said) => said === 'ignored');
        ignored.set(real, asked);
        return asked;
    };
    return async (where, words) => {
        const named = /^(.+?):(\d{1,7})(?:[-:]\d+)*$/.exec(where.replace(/[\x5c]/g, '/')), want = squeeze(words);
        if (folder === null || named === null || (want.length < LEAST && !/[\p{L}\p{N}]/u.test(want))) return null;
        let path: string;
        try { path = confinePathSync(folder, named[1]!, 'it was not looked at'); } catch { return null; }
        const name = relative(folder, path).replace(/[\x5c]/g, '/');
        // Git's own files are none of the repo's.
        if (/(?:^|\/)\.git\//i.test(name)) return null;
        const read = await linesOf(path, folder).catch(() => null);
        if (read === null) return null;
        const { lines, marked } = read;
        const having = lines.flatMap((line, i) => ((want.length < LEAST ? line === want : line.includes(want)) ? [i + 1] : [])), asNamed = Number(named[2]);
        const n = having.includes(asNamed) ? asNamed : having.length === 1 ? having[0]! : null;
        if (n === null || await isIgnored(path)) return null;
        return { where: `${name}:${n}`, comment: !doesSomething(withoutComments(name, lines)[n - 1]!, lines[n - 1]!, want), ...(onlyGenies(lines[n - 1]!, marked[n - 1]!, want) ? { genies: true } : {}) };
    };
}
