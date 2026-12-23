import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { unsafeGitKeys, type GitConfigEntry } from '../core/workspace-trust.js';
import { foldersAbove, partsOf, realPlace, statOf, under } from './real-place.js';

/**
 * THE FILES GIT RUNS SOMETHING FROM (Tynn #1192). Claude Code starts git with a repository's own programs off. Genie does
 * not, in a workspace the person trusts: it reads each repository's state, and there git runs what the repository's
 * configuration and hooks say. So these are files that run something by themselves:
 *
 * - a repository's configuration and hooks, its worktrees' and submodules' too, and a `.git` file, which names the folder
 *   they are in;
 * - the person's own git configuration;
 * - a file a configuration includes, the folder its `core.hooksPath` names, and a script one of its programs is.
 */

const CONFIGS = ['config', 'config.worktree', 'commondir'];

/** Whether what is below a repository's git folder is one of them. */
const isBelow = (below: readonly string[]): boolean => CONFIGS.includes(below.at(-1) ?? '') || below.slice(0, -1).includes('hooks');

/** By its names alone: in a `.git`, wherever it is. */
const isNamed = (parts: readonly string[]): boolean => parts.some((p, i) => p === '.git' && (i === parts.length - 1 || isBelow(parts.slice(i + 1))));

/** A git configuration's entries, as `section.sub.key`; enough of its form to see what it names. */
export function gitConfigEntries(text: string): GitConfigEntry[] {
    const entries: GitConfigEntry[] = [];
    let section = '';
    for (const line of text.replace(/\\\r?\n/g, '').split(/\r?\n/)) {
        const head = /^\s*\[\s*([\w.-]+)\s*(?:"((?:[^"\\]|\\.)*)")?\s*\]/.exec(line);
        if (head) section = head[2] === undefined ? head[1]! : `${head[1]}.${head[2]}`;
        const pair = /^\s*([a-z][\w-]*)\s*=\s*(.*?)\s*$/i.exec(head ? line.slice(head[0].length) : line);
        if (pair) entries.push({ key: `${section}.${pair[1]}`.toLowerCase(), value: pair[2]!.replace(/\\(["\\])|"/g, (_, kept: string | undefined) => kept ?? '') });
    }
    return entries;
}

interface Named { readonly files: readonly string[]; readonly folders: readonly string[] }
const NOTHING: Named = { files: [], folders: [] };
const joined = (all: readonly Named[]): Named => ({ files: all.flatMap((n) => n.files), folders: all.flatMap((n) => n.folders) });

export class GitFiles {
    readonly #cwd: string;
    readonly #home: string;
    /** What each configuration says, read again only when it changed. */
    readonly #read = new Map<string, { readonly when: string; readonly entries: readonly GitConfigEntry[] }>();

    constructor(cwd: string, home: string) { this.#cwd = cwd; this.#home = home; }

    async has(written: string, real: string): Promise<boolean> {
        const seen = [written, real].map((p) => partsOf(p));
        if (seen.some(isNamed)) return true;
        const own = [join(this.#home, '.gitconfig'), join(this.#home, '.config', 'git', 'config')];
        const tops = [...new Set([written, real, join(this.#cwd, 'x')].flatMap((p) => foldersAbove(dirname(p))))];
        const repositories = (await Promise.all(tops.map(async (top) => ({ top, git: await this.#gitFolder(join(top, '.git')) })))).filter((r): r is { top: string; git: string } => r.git !== null);
        const named = joined(await Promise.all([
            ...repositories.flatMap(({ top, git }) => [this.#names(join(git, 'config'), top), this.#names(join(git, 'config.worktree'), top)]),
            ...repositories.flatMap(({ top }) => own.map((file) => this.#names(file, top))),
            ...own.map((file) => this.#names(file, this.#cwd)),
        ]));
        const files = [...own, ...named.files], folders = [...new Set(named.folders)];
        const places = async (paths: readonly string[]): Promise<string[][]> => [...paths, ...await Promise.all(paths.map((p) => realPlace(p).catch(() => p)))].map((p) => partsOf(p));
        const [wholeFiles, wholeFolders, gits] = await Promise.all([places(files), places(folders), places(repositories.map((r) => r.git))]);
        return seen.some((p) => wholeFiles.some((f) => under(p, f)?.length === 0) || wholeFolders.some((f) => under(p, f) !== null)
            || gits.some((g) => { const below = under(p, g); return below !== null && isBelow(below); }));
    }

    /** The folder a `.git` is, or names; for a worktree the repository's own, where its configuration and hooks are. */
    async #gitFolder(path: string): Promise<string | null> {
        const found = await statOf(path);
        if (found === null) return null;
        let folder = path;
        if (found.isFile()) {
            const to = /^gitdir:\s*(.+?)\s*$/m.exec(await readFile(path, 'utf8'))?.[1];
            if (to === undefined) return null;
            folder = resolve(dirname(path), to);
        }
        const common = join(folder, 'commondir');
        return (await statOf(common))?.isFile() ? resolve(folder, (await readFile(common, 'utf8')).trim()) : folder;
    }

    async #names(file: string, top: string, depth = 0): Promise<Named> {
        const found = depth > 5 ? null : await statOf(file);
        if (!found?.isFile()) return NOTHING;
        const when = `${found.mtimeMs}|${found.size}`;
        const known = this.#read.get(file), read = known !== undefined && known.when === when ? known : { when, entries: gitConfigEntries(await readFile(file, 'utf8')) };
        this.#read.set(file, read);
        const at = (from: string, path: string): string => resolve(from, path.replace(/^~(?=[\\/])/, () => this.#home));
        const included = read.entries.filter(({ key }) => /^include(?:if\..+)?\.path$/.test(key)).map(({ value }) => at(dirname(file), value));
        const programs = unsafeGitKeys(read.entries).filter(({ key }) => !/^include|^core\.hookspath$|(?:file|template|signingkey)$/.test(key));
        return joined([
            {
                files: [...included, ...programs.flatMap(({ value }) => value.split(/[\s;&|()<>'"]+/)).filter((word) => /[\\/.]/.test(word)).map((word) => at(top, word.replace(/^!/, '')))],
                folders: read.entries.filter(({ key, value }) => key === 'core.hookspath' && value !== '').map(({ value }) => at(top, value)),
            },
            ...await Promise.all(included.map((path) => this.#names(path, top, depth + 1))),
        ]);
    }
}
