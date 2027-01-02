import { constants } from 'node:fs';
import { access, lstat, readFile, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, posix, resolve, sep } from 'node:path';
import { isLocalPathLike } from '../core/envelope-plan.js';
import { resolveProgram } from '../core/program-lookup.js';
import { CHECKS_UNREAD, checksAhead, checksWait, leftOutAfter, GIT_CONFIG_UNREAD, GIT_NEEDS_TRUST, gitConfigUnread, isChecksWait, isGitConfigUnread, FETCH_WAITS, PULL_WAITS, PUSH_WAITS, stageWaits, type Checked, type Follows, type Withheld } from '../core/withheld.js';
import { parseGitConfigList, unsafeGitKeys, type GitConfigEntry } from '../core/workspace-trust.js';
import { osTempFolder } from './paths.js';
import { execFileRunner } from './command-runner.js';

/**
 * WHETHER GIT MAY RUN IN A FOLDER. A folder's own git config can name programs that an ordinary `git status` or `git diff` runs, so in a folder the person has not trusted, Genie reads that config first, and runs no git there if it holds a key
 * that could run something. Reading it runs nothing (measured on Linux and Windows). `--includes` and `--worktree` are both needed: `--local` alone does not show what an included file or a worktree config says.
 *
 * Every git Genie starts in a folder gets its arguments from {@link gitArgs}. Where the person has not said yes, they keep git to the folder's own repository. Why, and what was measured: Tynn #1702.
 * Until a policy is set (a test, or before composition) git runs as it always did. Once the one that was set is closed, none runs: {@link closeGitReadPolicy}.
 */
/** `true`: trusted, git runs as git does. `false`: no git. `'apart'`: git runs with the arguments of {@link gitArgs}. `config`: the folder's own, where it was read just now. */
export type GitReadPolicy = (cwd: string, config?: readonly GitConfigEntry[]) => Promise<boolean | 'apart'>;

let policy: GitReadPolicy | null = null;

export function setGitReadPolicy(next: GitReadPolicy | null): void {
    policy = next;
}

const CLOSED: GitReadPolicy = async () => false;
/** Whoever could say which folder is trusted is gone, so no git starts in any of them. `mine`: only where it is still the one in force. */
export function closeGitReadPolicy(mine?: GitReadPolicy): void { if (mine === undefined || policy === mine) policy = CLOSED; }

export async function gitMayRun(cwd: string): Promise<boolean> {
    return policy === null || await policy(cwd) !== false;
}

/** The commands that take no option of their own here, in the forms Genie gives them (measured on Linux and Windows). */
const STAYS = new Set(['cat-file', 'check-ignore', 'check-ref-format', 'config', 'for-each-ref', 'log', 'ls-files', 'merge-base', 'notes', 'remote', 'reset', 'restore', 'rev-list', 'rev-parse', 'show', 'switch', 'tag', 'worktree', 'write-tree']);
/** These make a repository and read none that is there: a new workspace may lie in a repository of any kind. */
const MAKES = new Set(['clone', 'init']);
/** Those that take one. It stands on the command line, where no config takes it back. */
const DIFF = ['--ignore-submodules=dirty', '--submodule=short'];
const TOLD: Readonly<Record<string, readonly string[]>> = { status: ['--ignore-submodules=dirty'], diff: DIFF, fetch: ['--no-recurse-submodules'], pull: ['--no-recurse-submodules'] };
/** A remote that is a folder on this machine or network is not gone to: git starts another one there, with that folder's own settings. */
const NO_FOLDER = ['-c', 'protocol.file.allow=never'];
/** What every command gets in a workspace without the yes. The folder named here lies below a file, so there can be none. A git from before 2.38 does not know the last one, and goes on without it.
 * `core.fsmonitor`: the folder's settings were read a moment before, and one can have come since. Almost every command would start that one; empty is off in every git. */
const APART = (): string[] => ['--no-optional-locks', '-c', 'core.fsmonitor=', '-c', 'submodule.recurse=false', '-c', `core.hooksPath=${process.execPath.split(sep).join('/')}/none`, '-c', 'safe.bareRepository=explicit'];

const REFS = 'reference-transaction';
/** What waits for the yes where one of these is there: each that can stop the command, or carries something of it (measured with git 2.34 and 2.56). Those that only come after something are not waited for: {@link AFTER}. */
const CHECKS: Readonly<Record<string, { readonly at: Checked; readonly names: readonly string[] }>> = {
    commit: { at: 'commit', names: ['pre-commit', 'prepare-commit-msg', 'commit-msg', 'post-commit', REFS] },
    push: { at: 'push', names: ['pre-push', REFS] },
    pull: { at: 'pull', names: [REFS] },
    switch: { at: 'branch', names: [REFS] },
    fetch: { at: 'fetch', names: [REFS] },
    tag: { at: 'tag', names: [REFS] },
    notes: { at: 'notes', names: [REFS] },
};
/** These run when it is done: they can stop nothing, so the command goes on without them, and that is said. */
const AFTER: readonly (readonly [string, Follows])[] = [['post-merge', 'pull'], ['post-checkout', 'branch'], ['post-index-change', 'stage']];
/** The commands that write something. */
const WRITES = new Set([...Object.keys(CHECKS), ...MAKES, 'add', 'reset', 'restore', 'rm', 'submodule', 'worktree']);

/** Thrown where a command waits for the yes because of the checks of the repository. */
export class ChecksWait extends Error {}

interface OwnCheck { readonly name: string; readonly events: readonly string[] }
/** Those that stand in the person's own settings, by name (git 2.54 and later). In a folder's own settings none is accepted, so whatever is listed here is the person's. `cwd` null: no folder is asked. */
async function fromSettings(cwd: string | null): Promise<OwnCheck[]> {
    const found = new Map<string, string[]>(), entries: string[] = [];
    for (const scope of cwd === null ? [['--system', '--includes'], ['--global', '--includes']] : [[]]) {
        const r = await answered(cwd ?? osTempFolder(), ['config', ...scope, '-z', '--get-regexp', '^hook[.].*[.](event|command)$'], LOOK_MS);
        // 1: there is none.
        if (cwd !== null && r.exitCode !== 0 && r.exitCode !== 1) throw new ChecksWait(CHECKS_UNREAD);
        if (r.exitCode === 0) entries.push(...r.streams.stdout.split('\0'));
    }
    for (const entry of entries) {
        const [, name, what, value] = /^hook[.]([^]*?)[.](event|command)(?:\n([^]*))?$/.exec(entry) ?? [];
        if (name === undefined) continue;
        found.set(name, [...(found.get(name) ?? []), ...(what === 'event' && value !== undefined ? [value.trim()] : [])]);
    }
    return [...found].map(([name, events]) => ({ name, events }));
}

/** Whether git would start this file; `null` where that cannot be seen. */
async function starts(file: string): Promise<boolean | null> {
    const windows = process.platform === 'win32';
    for (const at of windows ? [file, `${file}.exe`] : [file]) {
        try { await access(at, windows ? constants.F_OK : constants.X_OK); return true; } catch (error) {
            const { code } = error as NodeJS.ErrnoException;
            // There, and not to be started: git passes over it.
            if (code !== 'ENOENT' && code !== 'ENOTDIR' && !await stat(at).then(() => true, () => false)) return null;
        }
    }
    return false;
}

/** Where git said last that it takes the checks of a folder from: the person's own settings can name another place. */
const hookFolders = new Map<string, string>();
export const hookFolderOf = (cwd: string): string | undefined => hookFolders.get(resolve(cwd));

const ALL_CHECKS = [...new Set([...Object.values(CHECKS).flatMap(({ names }) => names), ...AFTER.map(([name]) => name)])];
/** Which of them are there, in the place git itself names: the repository's, the shared one of a worktree, or the person's own. The answer takes names, and is `null` where it is not known. */
async function checksAt(cwd: string, own: readonly OwnCheck[]): Promise<(names: readonly string[]) => boolean | null> {
    const there = new Map<string, boolean | null>(ALL_CHECKS.map((name) => [name, false]));
    if (await repositoryAt(cwd) !== null) {
        const r = await answered(cwd, ['--no-optional-locks', '-c', 'safe.bareRepository=explicit', 'rev-parse', '--git-path', 'hooks'], LOOK_MS);
        const said = r.streams.stdout.replace(/[\r\n]+$/, ''), dir = r.exitCode !== 0 || said === '' ? null : resolve(await realPlace(cwd) ?? cwd, said);
        if (dir !== null) hookFolders.set(resolve(cwd), dir);
        for (const name of ALL_CHECKS) there.set(name, dir === null ? null : await starts(join(dir, name)));
    }
    for (const { events } of own) for (const name of events) if (there.has(name)) there.set(name, true);
    return (names) => { const all = names.map((name) => there.get(name)); return all.includes(true) ? true : all.includes(null) ? null : false; };
}

/** What a command gets before it in a workspace without the yes, or {@link ChecksWait}. `cwd` null: the command makes a repository, none is asked. */
async function setAside(cwd: string | null, command: string): Promise<string[]> {
    if (!WRITES.has(command)) return APART();
    const own = await fromSettings(cwd), check = CHECKS[command];
    if (cwd !== null && check) {
        const there = (await checksAt(cwd, own))(check.names);
        if (there !== false) throw new ChecksWait(there === null ? CHECKS_UNREAD : checksWait(check.at));
    }
    // Such a name cannot be given on the command line, so it cannot be set aside.
    if (own.some(({ name }) => name.includes('='))) throw new ChecksWait(CHECKS_UNREAD);
    return [...APART(), ...own.flatMap(({ name }) => ['-c', `hook.${name}.enabled=false`])];
}

/** Throws {@link ChecksWait} where one of `commands` would wait here, in words for `at`: asked before anything of it is begun. */
export async function checksFirst(cwd: string, commands: readonly string[], at: Checked): Promise<void> {
    if (policy === null || await policy(cwd) !== 'apart') return;
    const there = (await checksAt(cwd, await fromSettings(cwd)))(commands.flatMap((c) => CHECKS[c]?.names ?? []));
    if (there !== false) throw new ChecksWait(there === null ? CHECKS_UNREAD : checksWait(at));
}

/** What is not done here without the yes when the person commits, pushes, pulls or makes a branch, in words: `waits` for it, or is left out (`skips`). */
export async function checksHeldAt(cwd: string): Promise<{ readonly waits?: string; readonly skips?: string }> {
    if (policy === null || await policy(cwd) !== 'apart') return {};
    const { waits, skips } = await checksHere(cwd);
    return { ...(waits === undefined ? {} : { waits }), ...(skips === undefined ? {} : { skips }) };
}
/** `commit`: a commit is one of those that wait. `names`: those that are there. */
async function checksHere(cwd: string): Promise<{ readonly waits?: string; readonly skips?: string; readonly commit: boolean; readonly names: readonly string[] }> {
    const own = await fromSettings(cwd).catch((error: unknown) => { if (error instanceof ChecksWait) return null; throw error; });
    if (own === null) return { waits: CHECKS_UNREAD, commit: true, names: [] };
    const of = await checksAt(cwd, own), at: Checked[] = [], names = ALL_CHECKS.filter((name) => of([name]) === true);
    for (const command of ['commit', 'push', 'pull', 'switch']) {
        const there = of(CHECKS[command]!.names);
        if (there === null) return { waits: CHECKS_UNREAD, commit: true, names };
        if (there) at.push(CHECKS[command]!.at);
    }
    const after = AFTER.filter(([name]) => of([name]) !== false).map(([, what]) => what);
    return { ...(at.length > 0 ? { waits: checksAhead(at) } : {}), ...(after.length > 0 ? { skips: leftOutAfter(after) } : {}), commit: at.includes('commit'), names };
}

/** Whether there is no commit here yet, and the first one waits for the yes. Everything is staged then, and the person commits it. */
export async function firstCommitWaits(cwd: string): Promise<boolean> {
    return policy !== null && await policy(cwd) === 'apart' && (await checksHere(cwd)).commit && await hasNoCommit(cwd);
}
const hasNoCommit = async (cwd: string): Promise<boolean> => (await ask(cwd, ['rev-parse', '--quiet', '--verify', 'HEAD'])).exitCode === 1;

/** Thrown where repositories inside were named that stand at a new commit. `others`: what stages the rest of what was named; `null`: nothing is left. */
export class StageWaits extends Error {
    constructor(readonly names: readonly string[], readonly others: readonly string[] | null) { super(stageWaits(names, false)); }
}

/**
 * THE ARGUMENTS GIT IS STARTED WITH IN A FOLDER, one list for each command asked for; `null` where Genie does not run one of them. In a trusted workspace they are what was asked for.
 * Anywhere else a command that is in none of the lists above is refused, and one that meets a check of the repository waits ({@link ChecksWait}, thrown), as does one that would stage a repository inside ({@link StageWaits}). A commit goes through {@link gitCommitStaged}.
 */
export async function gitArgs<T extends readonly (readonly string[])[]>(cwd: string, ...commands: T): Promise<{ [K in keyof T]: string[] } | null> {
    // What makes a repository reads none that is there: one around it whose settings cannot be read does not stop it.
    const makes = commands.every((args) => MAKES.has(args[0] ?? ''));
    const may = policy === null || await policy(cwd).catch((error: unknown) => { if (makes) return false; throw error; });
    const out: string[][] = [];
    for (const args of commands) {
        const given = may === true ? [...args] : MAKES.has(args[0] ?? '') ? [...await setAside(null, args[0]!), ...args] : may === false ? null : await apart(cwd, args);
        if (given === null) return null;
        out.push(given);
    }
    return out as { [K in keyof T]: string[] };
}

async function apart(cwd: string, asked: readonly string[]): Promise<string[] | null> {
    const literal = asked[0] === '--literal-pathspecs' ? ['--literal-pathspecs'] : [], [command = '', ...rest] = asked.slice(literal.length);
    if (!STAYS.has(command) && !Object.hasOwn(TOLD, command) && !['push', 'submodule', 'add', 'rm'].includes(command)) return null;
    const before = await setAside(cwd, command);
    if (STAYS.has(command)) return [...before, ...literal, command, ...rest];
    if (Object.hasOwn(TOLD, command)) return [...before, ...(command === 'fetch' || command === 'pull' ? NO_FOLDER : []), ...literal, command, ...TOLD[command]!, ...rest];
    // A push to a folder on this machine waits for the yes.
    if (command === 'push') return [...before, ...NO_FOLDER, command, '--no-recurse-submodules', ...rest];
    if (command === 'submodule') return await bringsNew(cwd, rest) ? [...before, command, ...rest] : null;
    // These take paths instead of an option.
    const at = rest.indexOf('--'), inner = await listed(cwd);
    if (at < 0 || inner === null || rest.includes('', at)) return null;
    const paths = rest.slice(at + 1).map((p) => posix.normalize(process.platform === 'win32' ? p.split(sep).join('/') : p).replace(/(?<=.)[/]+$/, ''));
    const same = (p: string) => p.toLowerCase(), within = (p: string, top: string) => top === '.' || same(p) === same(top) || same(p).startsWith(`${same(top)}/`);
    if (paths.some((p) => p === '..' || p.startsWith('../') || isAbsolute(p))) return null;
    const inside = inner.filter((i) => paths.some((p) => within(p, i)));
    if (command === 'rm') return inside.length > 0 || inner.some((i) => paths.some((p) => within(i, p))) ? null : [...before, ...literal, command, ...rest];
    const named = paths.filter((p) => !inner.some((i) => within(p, i))), under = inner.filter((i) => named.some((p) => within(i, p)));
    const waits = [...inside];
    // One that is at another commit than the one recorded would be left out without a word.
    if (under.length > 0) {
        const moved = await ask(cwd, ['diff', ...DIFF, '--name-only', '-z', '--', ...under.map((i) => `:(literal)${i}`)]);
        if (moved.exitCode !== 0) return null;
        waits.push(...moved.stdout.split(NUL).filter((name) => name !== ''));
    }
    const given = named.length === 0 ? null : [...before, command, ...rest.slice(0, at), '--', ...named.map((p) => `:(literal)${p}`), ...under.map((i) => `:(exclude,literal)${i}`)];
    if (waits.length > 0) throw new StageWaits(waits, given);
    return given;
}

const NUL = String.fromCharCode(0);
const isThere = (path: string): Promise<boolean> => lstat(path).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT' && error.code !== 'ENOTDIR');

/** Whether this `git submodule` only brings repositories that are not here yet. */
async function bringsNew(cwd: string, args: readonly string[]): Promise<boolean> {
    const own = await ask(cwd, ['rev-parse', '--absolute-git-dir']);
    if (own.exitCode !== 0) return false;
    const kept = join(own.stdout.trim(), 'modules');
    if (args[0] === 'add') {
        const at = args.at(-1) ?? '';
        if (args.at(-3) !== '--' || at === '' || isAbsolute(at) || posix.normalize(at) !== at || at.split('/').includes('..')) return false;
        return !await isThere(join(cwd, at)) && !await isThere(join(kept, at));
    }
    if (args.filter((a) => a !== '--quiet').join(' ') !== 'update --init' || await isThere(kept)) return false;
    const inner = await listed(cwd);
    return inner !== null && !(await Promise.all(inner.map((i) => isThere(join(cwd, i, '.git'))))).includes(true);
}

/** A git of this check's own. A list of all files is long in a large repository. */
const answered = (cwd: string, args: readonly string[], timeoutMs: number, maxBuffer?: number) => execFileRunner(resolveProgram('git'), args, { cwd, timeoutMs, ...(maxBuffer === undefined ? {} : { maxBuffer }) })
    .catch((error: NodeJS.ErrnoException) => { throw error.code === 'ETIMEDOUT' ? new GitDidNotAnswer(timeoutMs) : error; });

/** Genie's own questions. */
const ask = (cwd: string, args: readonly string[]) => answered(cwd, [...APART(), ...args], 30_000, 256 * 1024 * 1024);

/** The repositories git has in its list here, by their paths, whatever .gitmodules says. `null`: not known. */
async function listed(cwd: string): Promise<string[] | null> {
    const r = await ask(cwd, ['ls-files', '--stage', '-z']);
    return r.exitCode === 0 ? r.stdout.split('\0').flatMap((line) => /^160000 [^\t]*\t([^]+)$/.exec(line)?.[1] ?? []) : null;
}

/** Whether something here is not looked at: a repository with others inside, in a workspace that is not trusted. What git says of it is then not all there is to say; nor is it where git does not answer. */
export async function leavesOut(cwd: string): Promise<boolean> {
    try {
        if (policy === null || await policy(cwd) !== 'apart') return false;
        return (await listed(cwd))?.length !== 0;
    } catch { return true; }
}

/** A remote git reaches as a folder: a path, one on the network too, or a name with no host before it. */
const isFolder = (url: string): boolean => isLocalPathLike(url) || !/^[^/]*:/.test(url);

/** What waits in a folder for the yes, what git would run there with it, and the repositories in its list. */
export interface HeldAt { readonly what: readonly Withheld[]; readonly hooks: readonly string[]; readonly settings: readonly GitConfigEntry[]; readonly inside: readonly string[] }
const NOT_HELD: HeldAt = { what: [], hooks: [], settings: [], inside: [] };

/** One look at a folder, which asks git each thing once. Genie pushes to `origin` and pulls from it, so that is the remote that counts, with its push address where it has one. */
export async function heldAt(cwd: string): Promise<HeldAt> {
    if (policy === null) return NOT_HELD;
    const config = await folderGitConfig(cwd), may = await policy(cwd, config);
    if (may === true) return NOT_HELD;
    const settings: GitConfigEntry[] = [];
    // Where git keeps the files of a repository inside another one, its own line there leads back to it, and starts nothing.
    for (const entry of unsafeGitKeys(config)) if (!(entry.key === 'core.worktree' && await leadsHere(cwd, entry.value) !== null)) settings.push(entry);
    // No git there at all: its hooks are where they always are.
    if (may === false) {
        const at = await repositoryAt(cwd), there = at === null ? [] : await Promise.all(ALL_CHECKS.map(async (name) => (await starts(join(at.common, 'hooks', name)) === false ? [] : [name])));
        return { ...NOT_HELD, hooks: there.flat(), settings };
    }
    const of = (key: string) => config.filter((e) => e.key === key).map((e) => e.value.trim());
    const to = [...of('remote.origin.pushurl'), ...of('remote.origin.url')];
    const inside = await listed(cwd).catch(() => null), checks = await checksHere(cwd), held = checks.waits !== undefined || checks.skips !== undefined;
    return {
        what: [...(inside?.length !== 0 ? ['inside' as const] : []), ...(to.some(isFolder) ? ['push' as const] : []), ...(held ? ['checks' as const] : []), ...(checks.commit && await hasNoCommit(cwd) ? ['first-commit' as const] : [])],
        hooks: checks.names, settings, inside: inside ?? [],
    };
}
/** What waits here for the person's yes. */
export const withheld = async (cwd: string): Promise<readonly Withheld[]> => (await heldAt(cwd)).what;

let pushHeld: () => void = () => {};
/** Something else began to wait, or is done. */
export function heldMoved(): void { pushHeld(); }
/** Told when a push was held back or something else began to wait, so that the window says it without waiting for the next look. */
export function onPushHeld(listener: (() => void) | null): void { pushHeld = listener ?? (() => {}); }

/** Why a push, a pull or a fetch did not go: git's own words, unless Genie held it back. */
export async function folderSaid(cwd: string, said: string, waits: typeof PUSH_WAITS | typeof PULL_WAITS | typeof FETCH_WAITS = PUSH_WAITS): Promise<string> {
    if (!/\bfile\b/.test(said) || !(await withheld(cwd).catch((): Withheld[] => [])).includes('push')) return said;
    heldMoved();
    return waits;
}

const notes = new Set<string>();
/** Whether the notes of finished work wait to be pushed from this folder. */
export function notesWaitAt(cwd: string): boolean { return notes.has(resolve(cwd)); }
export function setNotesWait(cwd: string, wait: boolean): void {
    if (wait === notesWaitAt(cwd)) return;
    if (wait) notes.add(resolve(cwd)); else notes.delete(resolve(cwd));
    heldMoved();
}

/** What a commit says when there is nothing to put into it. */
export const NOTHING_STAGED = 'Nothing is staged, so there is nothing to commit.';

/**
 * A COMMIT OF WHAT IS STAGED. `run` starts git with the arguments it is given and rejects when git fails.
 * Without the yes, what is staged is asked first, and the commit is made without another look. Between the two the staging can change: an empty commit that came of that is taken back, only while it is still the last one.
 */
export async function gitCommitStaged(cwd: string, args: readonly string[], run: (args: readonly string[]) => Promise<unknown>): Promise<void> {
    const may = policy === null || await policy(cwd);
    if (may === false) throw new Error(GIT_NEEDS_TRUST);
    if (may === true) { await run(['commit', ...args]); return; }
    const aside = await setAside(cwd, 'commit');
    const said = async (...a: string[]): Promise<string | null> => { const r = await ask(cwd, a); return r.exitCode === 0 ? r.stdout.trim() : null; };
    const before = await said('rev-parse', '--quiet', '--verify', 'HEAD');
    // A merge that is being finished is a commit to make also when it changes nothing.
    if (await said('diff', '--cached', '--quiet', ...DIFF) !== null && await said('rev-parse', '--quiet', '--verify', 'MERGE_HEAD') === null) throw new Error(NOTHING_STAGED);
    await run([...aside, 'commit', '--allow-empty', ...args]);
    const [made = '', tree = '', ...parents] = (await said('log', '-1', '--format=%H %T %P') ?? '').split(' ');
    if (made === '' || parents.length > 1 || (parents[0] ?? null) !== before) return;
    const empty = before === null ? await said('ls-tree', made) === '' : await said('rev-parse', `${before}^{tree}`) === tree;
    if (!empty) return;
    await said('update-ref', ...(before === null ? ['-d', 'HEAD', made] : ['HEAD', before, made]));
    throw new Error(NOTHING_STAGED);
}

/** Git was asked and gave no whole answer: in time, or at all. It is not a no, and not that there is nothing. */
export class GitDidNotAnswer extends Error {
    constructor(ms: number, said = `git did not answer within ${Math.round(ms / 1000)} s`) { super(said); }
}

const NOT_STARTED = 'git could not be started';
/** Why a git that failed gave no answer, or `null` where its failing is one: git ended by itself, or it is not there. One that could not be started keeps the system's own word for it. */
export function noAnswer(error: Error | null, ms: number): GitDidNotAnswer | null {
    const { code, killed, signal } = (error ?? {}) as { code?: unknown; killed?: unknown; signal?: unknown };
    if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return new GitDidNotAnswer(ms, 'git said more than Genie reads at once');
    if (killed === true && ms > 0) return new GitDidNotAnswer(ms);
    if (killed === true || typeof signal === 'string') return new GitDidNotAnswer(ms, 'git was ended before it answered');
    return typeof code === 'string' && code !== 'ENOENT' ? new GitDidNotAnswer(ms, `${NOT_STARTED}: ${code === 'ENAMETOOLONG' || code === 'E2BIG' ? `too many files at once (${code})` : error?.message ?? code}`) : null;
}

/** For a question whose failing is an answer (no such line, no such file): `answer`, unless git gave none at all. */
export const unlessSilent = <T>(answer: T) => (error: unknown): T => { if (error instanceof GitDidNotAnswer) throw error; return answer; };

export { FETCH_WAITS, GIT_NEEDS_TRUST, PULL_WAITS };

/** Whether these words are why git was not asked or gave no answer, and not what git said to the question. */
export const notAsked = (said: string): boolean => said === GIT_NEEDS_TRUST || isGitConfigUnread(said) || isChecksWait(said) || said.startsWith(NOT_STARTED) || /^git (?:did not answer within \d+ s|said more than Genie reads at once|was ended before it answered)$/.test(said);

const LOOK_MS = 10_000;

/** One list, `null` where git did not give it whole. Where the folder or git itself is not there, there is no config, and whatever is started there next says so in its own words. */
const listing = (cwd: string, scope: '--local' | '--worktree'): Promise<GitConfigEntry[] | null> => answered(cwd, ['config', scope, '--includes', '--list', '-z'], LOOK_MS)
    // Each line ends with a NUL, the last one too: a list without it was cut off.
    .then(({ exitCode, streams: { stdout } }) => (exitCode === 0 && (stdout === '' || stdout.endsWith(String.fromCharCode(0))) ? parseGitConfigList(stdout) : null), (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return []; throw error; });

/** Whether git could take a folder for a repository's own: it has a HEAD, and any of the rest. One without a HEAD git passes over too. */
async function isGitFolder(at: string): Promise<boolean> {
    const [head, objects, refs, named] = await Promise.all(['HEAD', 'objects', 'refs', 'commondir'].map((name) => isThere(join(at, name))));
    return head === true && (named === true || objects === true || refs === true);
}

/** What a small file of git's own says, which only names another folder. One that cannot be read names none, and what it stands in is there all the same. */
const lineIn = (path: string): Promise<string> => readFile(path, 'utf8').catch(() => '');

/** The folder that holds the config: another one for a worktree. */
const commonOf = async (own: string): Promise<string> => { const named = (await lineIn(join(own, 'commondir'))).trim(); return named === '' ? own : resolve(own, named); };

/** The repository a folder is in, by what is on disk: its own git folder, and the one that holds the config (another one for a worktree). `null`: none, here or in any folder above. Git is not asked, as its no also means one it cannot read. */
export async function repositoryAt(cwd: string): Promise<{ readonly own: string; readonly common: string } | null> {
    // Git goes up from where the folder really is, not along the links that lead to it.
    for (let at = await realPlace(cwd) ?? resolve(cwd); ; at = dirname(at)) {
        const dot = join(at, '.git'), kind = await stat(dot).catch((error: NodeJS.ErrnoException) => (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? null : 'held' as const));
        if (kind === 'held' || kind?.isFile()) {
            const named = /^gitdir: (.+)$/m.exec(await lineIn(dot))?.[1]?.trim(), own = named === undefined ? dot : resolve(at, named);
            return { own, common: await commonOf(own) };
        }
        if (kind?.isDirectory() && await isThere(join(dot, 'HEAD'))) return { own: dot, common: await commonOf(dot) };
        if (await isGitFolder(at)) return { own: at, common: await commonOf(at) };
        if (dirname(at) === at) return null;
    }
}

/** A worktree has a config of its own only where the repository says so; without it git refuses that list in one of several worktrees, and reads none. */
const worktreesHaveTheirOwn = (local: readonly GitConfigEntry[]): boolean => local.some((e) => e.key === 'extensions.worktreeconfig' && !/^(?:false|no|off|0+)$/i.test(e.value.trim()));

/** Why that list was not given, or `null` where the file git would read is not there: git fails at the list then too, and works in such a repository as with an empty one. */
async function unreadAt(cwd: string, name: 'config' | 'config.worktree'): Promise<GitDidNotAnswer | null> {
    const { exitCode, streams: { stdout, stderr } } = await answered(cwd, ['rev-parse', '--git-path', name], LOOK_MS);
    if (exitCode !== 0) return new GitDidNotAnswer(0, gitConfigUnread(stderr));
    // Git names it from where the folder really is, whatever link leads there.
    const there = await stat(resolve(await realPlace(cwd) ?? cwd, stdout.replace(/\r?\n$/, ''))).then(() => true, (error: NodeJS.ErrnoException) => error.code !== 'ENOENT');
    return there ? new GitDidNotAnswer(0, GIT_CONFIG_UNREAD) : null;
}

/** A folder's own git config, as git itself resolves it: includes, the worktree's, a `.git` file's target, and a parent repository's when the folder is inside one. */
export async function folderGitConfig(cwd: string): Promise<GitConfigEntry[]> {
    const at = await repositoryAt(cwd);
    if (at === null) return readConfig(cwd, false);
    const seen = String(await Promise.all([join(at.common, 'config'), join(at.own, 'config.worktree')].map((file) => stat(file).then((s) => `${s.mtimeMs}:${s.size}`, () => 'none'))));
    const rests = resting.get(at.own);
    if (rests !== undefined && Date.now() < rests.until && rests.seen === seen) throw rests.why;
    resting.delete(at.own);
    const began = Date.now();
    try { return await readConfig(cwd, true); } catch (error) {
        if (error instanceof GitDidNotAnswer && Date.now() - began >= LOOK_MS * 0.9) resting.set(at.own, { until: Date.now() + REST_MS, seen, why: error });
        throw error;
    }
}

/** Repositories whose config took all the time there is. Every page would wait that out again: for a minute, or until the file itself changes, the answer is the one it had. It is never a yes. */
const resting = new Map<string, { readonly until: number; readonly seen: string; readonly why: GitDidNotAnswer }>();
const REST_MS = 60_000;

async function readConfig(cwd: string, repository: boolean): Promise<GitConfigEntry[]> {
    // None on disk, and none that git finds in another way: both, or it is not known. Asked first: a folder in no repository costs one git, and no verdict there waits for more.
    if (!repository && await answered(cwd, ['rev-parse', '--git-dir'], LOOK_MS).then((r) => r.exitCode !== 0, (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return true; throw error; })) return [];
    const [listed, own] = await Promise.all([listing(cwd, '--local'), listing(cwd, '--worktree')]);
    const why = listed === null ? await unreadAt(cwd, 'config') : null;
    if (why !== null) throw why;
    const local = listed ?? [], worktree = own ?? [];
    const whyOwn = own === null && worktreesHaveTheirOwn(local) ? await unreadAt(cwd, 'config.worktree') : null;
    if (whyOwn !== null) throw whyOwn;
    const seen = new Set<string>();
    return [...local, ...worktree].filter((entry) => {
        const id = `${entry.key}\n${entry.value}`;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
    });
}

/** Whether git tracks this file. `git ls-files` reads the index and runs nothing it is configured with; where git may not run at all, this can't say, and throws. */
export async function fileIsTracked(root: string, relativePath: string): Promise<boolean> {
    const given = await gitArgs(root, ['ls-files', '--error-unmatch', '--', relativePath]);
    if (!given) throw new Error('git may not run here');
    const r = await execFileRunner(resolveProgram('git'), given[0], { cwd: root, timeoutMs: 10_000 });
    if (r.exitCode === 0) return true;
    if (r.exitCode === 1 || r.exitCode === 128) return false;
    throw new Error(`git ls-files answered ${r.exitCode}`);
}

const cloning = new Set<{ readonly folder: string }>();
/** Runs what brings a workspace into `folder`, Genie's own waiting place, level by level. What {@link gitPutItThere} accepts there ends with this, however it ends, and is written down nowhere. */
export async function whileItIsCloned<T>(folder: string, run: () => Promise<T>): Promise<T> {
    const one = { folder };
    cloning.add(one);
    try { return await run(); } finally { cloning.delete(one); }
}

const realPlace = (path: string): Promise<string | null> => realpath(path).then((at) => at, () => null);

/** Where the files of a repository are kept whose `.git` is a file, if `core.worktree` there leads back to this very folder. */
async function leadsHere(cwd: string, value: string): Promise<{ readonly at: string; readonly kept: string } | null> {
    const named = /^gitdir: (.+)$/m.exec(await lineIn(join(cwd, '.git')))?.[1]?.trim();
    const at = await realPlace(cwd), kept = named === undefined ? null : await realPlace(resolve(cwd, named));
    return at === null || kept === null || await realPlace(resolve(kept, value)) !== at ? null : { at, kept };
}

/**
 * In a repository inside another one git writes down where its files are. That line is git's own, and changes nothing, only in a workspace being cloned now, for a repository that this very clone keeps its files of, and where it leads to the folder
 * that repository lies in: the real places, whatever links are on the way.
 */
async function gitPutItThere(cwd: string, { key, value }: GitConfigEntry): Promise<boolean> {
    if (key !== 'core.worktree' || cloning.size === 0) return false;
    const there = await leadsHere(cwd, value);
    if (there === null) return false;
    const { at, kept } = there;
    for (const { folder } of cloning) {
        const whole = await realPlace(folder);
        if (whole !== null && at.startsWith(whole + sep) && kept.startsWith(join(whole, '.git', 'modules') + sep)) return true;
    }
    return false;
}

/** The first setting because of which git may not run here, by its name; `null` where it may (Tynn #1686). */
export async function unknownGitSetting(cwd: string): Promise<string | null> {
    if (await gitMayRun(cwd)) return null;
    const key = unsafeGitKeys(await folderGitConfig(cwd))[0]?.key;
    if (key === undefined) return null;
    // Between its first and its last word some name an address, which can hold a password.
    const first = key.slice(0, key.indexOf('.')), last = key.slice(key.lastIndexOf('.') + 1);
    const name = /[@:]/.test(key) ? `${first}.….${last}` : key;
    return name.length > 80 ? `${name.slice(0, 79)}…` : name;
}

/** Git runs as git does in a trusted workspace. In any other folder it runs with the arguments of {@link gitArgs}, and only where the folder's git config was read and holds no key that waits for the yes. */
export function trustAwarePolicy(isTrusted: (cwd: string) => boolean): GitReadPolicy {
    return async (cwd, config) => {
        if (isTrusted(cwd)) return true;
        for (const entry of unsafeGitKeys(config ?? await folderGitConfig(cwd))) if (!await gitPutItThere(cwd, entry)) return false;
        return 'apart';
    };
}
