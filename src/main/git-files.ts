import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { resolveProgram } from '../core/program-lookup.js';
import { unsafeGitKeys, type GitConfigEntry } from '../core/workspace-trust.js';
import { osTempFolder } from './paths.js';
import { absent, foldersAbove, partsOf, realPlace, statOf, under, type Gone } from './real-place.js';
import { execFileRunner } from './command-runner.js';

/**
 * THE FILES GIT RUNS SOMETHING FROM (Tynn #1192). Claude Code starts git with a repository's own programs off. Genie does
 * not, in a workspace the person trusts: it reads each repository's state, and there git runs what the repository's
 * configuration and hooks say. So these are files that run something by themselves:
 *
 * - a repository's configuration and hooks, its worktrees' and submodules' too, and a `.git` file, which names the folder
 *   they are in;
 * - the person's own git configuration and the machine's, where the environment Genie starts git with says they are;
 * - a file a configuration includes, the folder its `core.hooksPath` names, and a script one of its programs is.
 */

const CONFIGS = ['config', 'config.worktree', 'commondir'];

/** Whether what is below a repository's git folder is one of them. */
const isBelow = (below: readonly string[]): boolean => CONFIGS.includes(below.at(-1) ?? '') || below.slice(0, -1).includes('hooks');

/** By its names alone: in a `.git`, wherever it is. */
const isNamed = (parts: readonly string[]): boolean => parts.some((p, i) => p === '.git' && (i === parts.length - 1 || isBelow(parts.slice(i + 1))));

/** A command line's words, without their quotes: `"$DIR"/a.sh` is one, and `--x=a.sh` is also `a.sh`. */
export const wordsOf = (line: string): string[] => [...line.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"';&|()<>])+/g)].map(([w]) => w.replace(/["']/g, '')).flatMap((w) => [w, w.slice(w.indexOf('=') + 1)]);

const ESCAPED: Readonly<Record<string, string>> = { t: '\t', b: '\b', n: '\n', '\\': '\\', '"': '"' };

/**
 * A git configuration's entries, as `section.sub.key`, read a character at a time as git's own reader does (config.c): what follows
 * an unquoted `#` or `;` is a remark, a key can be on its section's line, and a value can go on over a line's end. Where git
 * stops at a mistake, so does this. A key with no value has an empty one.
 */
export function gitConfigEntries(file: string): GitConfigEntry[] {
    const text = `${file.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')}\n`, entries: GitConfigEntry[] = [];
    const blank = (c: string | undefined): boolean => c === ' ' || c === '\t' || c === '\r';
    let i = 0, section = '';
    const head = (): string | null => {
        const [whole, name, sub] = /^([a-z\d.-]+)(?:[ \t\r]+"((?:[^"\\\n]|\\[^\n])*)")?\]/i.exec(text.slice(i)) ?? [];
        if (whole === undefined) return null;
        i += whole.length;
        return `${name!.toLowerCase()}${sub === undefined ? '' : `.${sub.replace(/\\(.)/g, '$1')}`}`;
    };
    const value = (): string | null => {
        let out = '', kept = 0, quoted = false, remark = false;
        for (; ; i++) {
            const c = text[i];
            if (c === undefined || c === '\n') return quoted ? null : out.slice(0, kept);
            if (remark) continue;
            if (!quoted && blank(c)) { if (out !== '') out += c; continue; }
            if (!quoted && (c === '#' || c === ';')) { remark = true; continue; }
            if (c === '"') { quoted = !quoted; kept = out.length; continue; }
            if (c !== '\\') out += c;
            else {
                i += 1;
                if (text[i] === '\n') { kept = out.length; continue; }
                const said = ESCAPED[text[i] ?? ''];
                if (said === undefined) return null;
                out += said;
            }
            kept = out.length;
        }
    };
    while (i < text.length) {
        const c = text[i]!;
        if (c === '\n' || blank(c)) { i += 1; continue; }
        if (c === '#' || c === ';') { while (text[i] !== '\n') i += 1; continue; }
        if (c === '[') {
            i += 1;
            const next = head();
            if (next === null) break;
            section = next;
            continue;
        }
        const key = /^[a-z][a-z\d-]*/i.exec(text.slice(i))?.[0];
        if (key === undefined) break;
        i += key.length;
        while (text[i] === ' ' || text[i] === '\t') i += 1;
        let said: string | null = '';
        if (text[i] === '=') { i += 1; said = value(); } else if (text[i] !== '\n') break;
        if (said === null) break;
        entries.push({ key: `${section}.${key.toLowerCase()}`, value: said });
    }
    return entries;
}

/** Where the machine's own configuration is, as git says; asked once. A git too old to say has it in its usual place. */
let machine: Promise<string> | null = null;
function machineConfig(): Promise<string> {
    const git = resolveProgram('git'), usual = process.platform === 'win32' ? join(dirname(dirname(git)), 'etc', 'gitconfig') : '/etc/gitconfig';
    return machine ??= execFileRunner(git, ['var', 'GIT_CONFIG_SYSTEM'], { cwd: osTempFolder(), timeoutMs: 10_000 })
        .then((r) => (r.exitCode === 0 && r.stdout.trim() !== '' ? r.stdout.trim() : usual), () => usual);
}

type Env = Readonly<Record<string, string | undefined>>;
/** What the environment Genie starts git with says by itself (GIT_CONFIG_COUNT and its keys and values). */
const envEntries = (env: Env): GitConfigEntry[] => Array.from({ length: Math.min(Number(env['GIT_CONFIG_COUNT']) || 0, 1_000) }, (_, i) => ({ key: (env[`GIT_CONFIG_KEY_${i}`] ?? '').toLowerCase(), value: env[`GIT_CONFIG_VALUE_${i}`] ?? '' }));

interface Named { readonly files: readonly string[]; readonly folders: readonly string[] }
const NOTHING: Named = { files: [], folders: [] };
const joined = (all: readonly Named[]): Named => ({ files: all.flatMap((n) => n.files), folders: all.flatMap((n) => n.folders) });

export class GitFiles {
    readonly #cwd: string;
    readonly #home: string;
    readonly #cwds: readonly string[];
    readonly #gone: Gone;
    /** What each configuration says, read again only when it changed. */
    readonly #read = new Map<string, { readonly when: string; readonly entries: readonly GitConfigEntry[] }>();

    readonly #env: Env;

    /** `cwds`: further folders git is started in. `gone`: which errors mean that a file says nothing. */
    constructor(cwd: string, home: string, env: Env = process.env, { cwds = [], gone = absent }: { cwds?: readonly string[]; gone?: Gone } = {}) { this.#cwd = cwd; this.#home = home; this.#env = env; this.#cwds = [...new Set([cwd, ...cwds])]; this.#gone = gone; }

    /** The person's configuration, where it usually is and where the environment puts it, and the machine's. */
    async #own(): Promise<string[]> {
        const { HOME, XDG_CONFIG_HOME, GIT_CONFIG_GLOBAL, GIT_CONFIG_SYSTEM } = this.#env;
        const homes = [this.#home, ...(HOME ? [HOME] : [])], system = GIT_CONFIG_SYSTEM || await machineConfig();
        const files = [...homes.flatMap((h) => [join(h, '.gitconfig'), join(h, '.config', 'git', 'config')]), ...(XDG_CONFIG_HOME ? [join(XDG_CONFIG_HOME, 'git', 'config')] : []), ...(GIT_CONFIG_GLOBAL ? [GIT_CONFIG_GLOBAL] : []), system];
        return [...new Set(files.map((f) => resolve(this.#cwd, f)))];
    }

    async has(written: string, real: string): Promise<boolean> {
        const seen = [written, real].map((p) => partsOf(p));
        if (seen.some(isNamed)) return true;
        const own = await this.#own(), said = envEntries(this.#env);
        const tops = [...new Set([written, real, ...this.#cwds.map((c) => join(c, 'x'))].flatMap((p) => foldersAbove(dirname(p))))];
        const repositories = (await Promise.all(tops.map(async (top) => ({ top, gits: await this.#gitFolders(join(top, '.git')) })))).filter(({ gits }) => gits.length > 0);
        const named = joined(await Promise.all([
            ...repositories.flatMap(({ top, gits }) => gits.flatMap((git) => ['config', 'config.worktree'].map((file) => this.#names(join(git, file), top)))),
            ...[...repositories.map(({ top }) => top), ...this.#cwds].flatMap((top) => [...own.map((file) => this.#names(file, top)), this.#said(said, this.#cwd, top)]),
        ]));
        const files = [...own, ...named.files], folders = [...new Set(named.folders)];
        const places = async (paths: readonly string[]): Promise<string[][]> => [...paths, ...await Promise.all(paths.map((p) => realPlace(p).catch(() => p)))].map((p) => partsOf(p));
        const [wholeFiles, wholeFolders, gits] = await Promise.all([places(files), places(folders), places(repositories.flatMap((r) => r.gits))]);
        return seen.some((p) => wholeFiles.some((f) => under(p, f)?.length === 0) || wholeFolders.some((f) => under(p, f) !== null)
            || gits.some((g) => { const below = under(p, g); return below !== null && isBelow(below); }));
    }

    /** The folder a `.git` is, or names; for a worktree also the repository's own, where the configuration and hooks they share are. */
    async #gitFolders(path: string): Promise<string[]> {
        const found = await statOf(path, this.#gone);
        if (found === null) return [];
        let folder = path;
        if (found.isFile()) {
            const to = /^gitdir:\s*(.+?)\s*$/m.exec(await this.#text(path))?.[1];
            if (to === undefined) return [];
            folder = resolve(dirname(path), to);
        }
        const common = join(folder, 'commondir');
        return (await statOf(common, this.#gone))?.isFile() ? [folder, resolve(folder, (await this.#text(common)).trim())] : [folder];
    }

    async #text(path: string): Promise<string> { return readFile(path, 'utf8').catch((e: unknown) => { if (this.#gone(e)) return ''; throw e; }); }

    async #names(file: string, top: string, depth = 0): Promise<Named> {
        const found = depth > 5 ? null : await statOf(file, this.#gone);
        if (!found?.isFile()) return NOTHING;
        const when = `${found.mtimeMs}|${found.size}`;
        const known = this.#read.get(file), read = known !== undefined && known.when === when ? known : { when, entries: gitConfigEntries(await this.#text(file)) };
        this.#read.set(file, read);
        return this.#said(read.entries, dirname(file), top, depth);
    }

    /** What those entries name: an included file from the folder theirs is in, all else from the repository's. */
    async #said(entries: readonly GitConfigEntry[], from: string, top: string, depth = 0): Promise<Named> {
        const at = (folder: string, path: string): string => resolve(folder, path.replace(/^~(?=[\\/])/, () => this.#home));
        const included = entries.filter(({ key, value }) => /^include(?:if\..+)?\.path$/s.test(key) && value !== '').map(({ value }) => at(from, value));
        const programs = unsafeGitKeys(entries).filter(({ key }) => !/^include|^core\.hookspath$|(?:file|template|signingkey)$/.test(key));
        return joined([
            {
                files: [...included, ...programs.flatMap(({ value }) => [value, ...wordsOf(value)]).filter((word) => /[\\/.]/.test(word)).map((word) => at(top, word.replace(/^!/, '')))],
                folders: entries.filter(({ key, value }) => key === 'core.hookspath' && value !== '').map(({ value }) => at(top, value)),
            },
            ...await Promise.all(included.map((path) => this.#names(path, top, depth + 1))),
        ]);
    }
}
