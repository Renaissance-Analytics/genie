import { gitExecFile, type ExecFileOptions, type GitChild } from './git-exec.js';
import { lstat, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { redactSecrets } from '../core/github.js';
import { commitIdentityConfig } from '../core/add-workspace.js';
import { isLocalPathLike } from '../core/envelope-plan.js';
import { systemProcessTree, type ProcessTree } from '../core/process-tree.js';
import { resolveProgram } from '../core/program-lookup.js';
import { GIT_NEEDS_TRUST, gitArgs, gitCommitStaged, GitDidNotAnswer, noAnswer, folderSaid, unlessSilent } from './git-read-policy.js';
import { winLauncherPath } from './win-launcher.js';
import { endChildTrees as endGitTrees } from './end-child-trees.js';

/**
 * HOW LONG A GIT READ MAY TAKE. Long enough that a slow real repository doesn't reach it: a status on a huge tree, with a scanner in the way, takes tens of seconds. A read past it is a failure the person sees, with a Retry, never an empty list that reads as "nothing changed".
 * A hook's child can hold git's output open after git is gone, so the wait itself ends at the limit, whatever the process does.
 */
export const GIT_READ_LIMIT = { ms: 120_000 };

export { GitDidNotAnswer };

/** A read inside the limit runs its git through this, so the limit knows what to end. */
export interface GitLimit {
    /** The child, for what writes to it; `null` when the limit has already passed and `callback` has been told. */
    git(args: readonly string[], options: ExecFileOptions, callback: (error: Error | null, stdout: string | Buffer, stderr: string | Buffer) => void): GitChild | null;
}

/** The read, or a {@link GitDidNotAnswer} at the limit, and then what it started is ended. One whose git gave no whole answer is one too, before it can take that for nothing there. */
export function withinGitLimit<T>(run: (limit: GitLimit) => Promise<T>, tree: ProcessTree = systemProcessTree): Promise<T> {
    const whole = (limit: GitLimit): Promise<T> => new Promise<T>((resolve, reject) => {
        run({ git: (args, options, callback) => limit.git(args, options, (error, stdout, stderr) => {
            const none = error instanceof GitDidNotAnswer ? null : noAnswer(error, Number(options.timeout ?? 0));
            if (none) reject(none); else callback(error, stdout, stderr);
        }) }).then(resolve, reject);
    });
    return endable(whole, (end) => {
        const timer = setTimeout(() => { end(new GitDidNotAnswer(GIT_READ_LIMIT.ms)); }, GIT_READ_LIMIT.ms);
        return () => clearTimeout(timer);
    }, tree, false);
}

/**
 * Run git so that it can be ended with all it started. `watch` is given what ends it, and answers what stops the watching.
 * `gone`: the caller hears of the end only when the processes are gone, for one that then removes what they wrote.
 */
function endable<T>(run: (limit: GitLimit) => Promise<T>, watch: (end: (why: Error) => void) => () => void, tree: ProcessTree, gone: boolean): Promise<T> {
    const children: GitChild[] = [];
    /** The children that are a launcher holding a job: ended first, before anything in their job (endGitTrees). */
    const jobs = new Set<GitChild>();
    let over: Error | null = null;
    const limit: GitLimit = {
        git: (args, options, callback) => {
            if (over) { callback(over, '', ''); return null; }
            // On Windows inside a kill-on-close job (genie-launch.exe, #1639): what git or a hook starts — MSYS background
            // children whose fork parent is gone included — is in the job, and ending the read ends the job.
            const launcher = winLauncherPath();
            // Created where git-exec.ts routes it: genie-host's spawn-host child (Tynn #532), or here.
            const child = launcher !== null
                ? gitExecFile(launcher, ['job', resolveProgram('git'), ...args], { windowsHide: true, ...options }, callback)
                : gitExecFile(resolveProgram('git'), [...args], { windowsHide: true, ...options }, callback);
            children.push(child);
            if (launcher !== null) jobs.add(child);
            return child;
        },
    };
    return new Promise<T>((resolve, reject) => {
        const unwatch = watch((why) => {
            if (over) return;
            over = why;
            if (!gone) reject(why);
            void endGitTrees(children, tree, process.platform, jobs)
                .catch((error: unknown) => console.error(`[git] what a read started could not be ended: ${error instanceof Error ? error.message : String(error)}`))
                .finally(() => { if (gone) reject(why); });
        });
        run(limit).then(
            (value) => { unwatch(); if (!over) resolve(value); },
            (error: unknown) => { unwatch(); if (!over) reject(error); },
        );
    });
}

/**
 * HOW LONG A CLONE MAY STAND STILL (Tynn #1569). A clone has no limit of its own: a large repository on a slow line takes hours.
 * One that has written nothing for `ms` is ended. Looked at every `everyMs`, in the folder it writes to, since git says
 * nothing of its progress to a program; and long enough for the time in which git only computes.
 */
export const GIT_STALL = { ms: 10 * 60_000, everyMs: 30_000 };

export class GitStoodStill extends Error {
    constructor(ms: number) { super(`nothing arrived for ${ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 1000)} s`}, so Genie ended it`); }
}

/** How much is under these folders: it changes with every file git writes. A file that goes away meanwhile is not counted. */
async function writtenIn(under: readonly string[]): Promise<string> {
    let files = 0, bytes = 0, newest = 0;
    const folders = [...under];
    for (let at = folders.pop(); at !== undefined; at = folders.pop()) {
        for (const entry of await readdir(at, { withFileTypes: true }).catch(() => [])) {
            const path = join(at, entry.name);
            if (entry.isDirectory()) { folders.push(path); continue; }
            const s = await lstat(path).catch(() => null);
            if (s) { files += 1; bytes += s.size; newest = Math.max(newest, s.mtimeMs); }
        }
    }
    return `${files} ${bytes} ${newest}`;
}

/** git for as long as something arrives in one of `folders`; ended, with all it started gone, when nothing has for {@link GIT_STALL}. */
function whileItArrives<T>(folders: readonly string[], run: (limit: GitLimit) => Promise<T>): Promise<T> {
    return endable(run, (end) => {
        let had = '', since = Date.now(), over = false;
        let timer: ReturnType<typeof setTimeout>;
        const look = async (): Promise<void> => {
            const has = await writtenIn(folders);
            if (over) return;
            if (has !== had) { had = has; since = Date.now(); }
            else if (Date.now() - since >= GIT_STALL.ms) { end(new GitStoodStill(GIT_STALL.ms)); return; }
            timer = setTimeout(() => { void look(); }, GIT_STALL.everyMs);
        };
        timer = setTimeout(() => { void look(); }, GIT_STALL.everyMs);
        return () => { over = true; clearTimeout(timer); };
    }, systemProcessTree, true);
}

/**
 * THE GIT PORTS (§6.1): what the workspace ops call for `git init` and `git clone`. One place, so the
 * real git is measured by one test rather than trusted through main.ts. A clone that fails rejects
 * with git's OWN stderr — the reason a person reads — never a bare exit code.
 */

export async function gitInit(path: string): Promise<void> {
    await gitRun(path, ['init']);
}

/** One git command in a folder, held to the same rule as every read; rejects with git's own words, or with why it did not run. */
export async function gitRun(cwd: string, args: readonly string[]): Promise<string> {
    const given = await gitArgs(cwd, args);
    if (!given) throw new Error(GIT_NEEDS_TRUST);
    return git(cwd, given[0]);
}

/** Git with the arguments git-read-policy gave. */
function git(cwd: string, args: readonly string[]): Promise<string> {
    return new Promise<string>((resolve, reject) => {
        gitExecFile(resolveProgram('git'), [...args], { cwd, windowsHide: true }, (error, stdout, stderr) => (error ? reject(noAnswer(error, 0) ?? new Error(String(stderr ?? error.message).trim() || error.message)) : resolve(String(stdout))));
    });
}

/** A config value as git resolves it in that folder (repository, global, system); `null` when it has none, and thrown where git does not say. */
function gitConfigValue(cwd: string, key: string): Promise<string | null> {
    return gitRun(cwd, ['config', '--get', key]).then((v) => v.trim(), unlessSilent(null));
}

/**
 * A NEW WORKSPACE'S FIRST COMMIT — the Add workspace card's promise, "Genie makes the folder and its first commit"
 * (Genie 1's createAgiEnvelope): `git init` on `main` whatever the machine's init.defaultBranch, everything in the folder
 * staged (it holds only what Genie just wrote, and its .gitignore keeps sandbox/ and .trash/ out), one commit. A machine
 * with no identity commits as Genie's bot (core/add-workspace.ts commitIdentityConfig) through `-c` for THIS command:
 * Genie 1 wrote the fallback into the repository's config, which then signed the person's own later commits as the bot.
 */
export async function gitFirstCommit(path: string, message: string): Promise<void> {
    await gitRun(path, ['init', '--quiet', '--initial-branch=main']);
    await gitCommit(path, message);
}

/**
 * Everything in the folder staged, one commit — with Genie's bot identity for THIS command only when the machine has
 * none, as the first commit does. For an envelope Genie is still making (the Tynn import's submodules).
 */
export async function gitCommit(path: string, message: string): Promise<void> {
    await gitRun(path, ['add', '--all', '--', '.']);
    await gitCommitAsStaged(path, message);
}

/** The same of what is staged already. */
export async function gitCommitAsStaged(path: string, message: string): Promise<void> {
    const identity = commitIdentityConfig({ name: await gitConfigValue(path, 'user.name'), email: await gitConfigValue(path, 'user.email') });
    await gitCommitStaged(path, ['--quiet', '-m', message], (args) => git(path, [...identity.flatMap(([k, v]) => ['-c', `${k}=${v}`]), ...args]));
}

/** A git command with per-command config in its environment (see gitClone); rejects with git's words, secrets scrubbed. In a folder, or `beside` the one that it makes. */
async function gitWithAuth(where: string | { readonly beside: string }, args: readonly string[], auth?: GitAuth, more?: Readonly<Record<string, string>>, limit?: GitLimit): Promise<string> {
    const cwd = typeof where === 'string' ? where : undefined;
    const given = await gitArgs(typeof where === 'string' ? where : dirname(where.beside), args);
    if (!given) throw new Error(GIT_NEEDS_TRUST);
    const env: NodeJS.ProcessEnv | undefined = more || (auth && auth.config.length > 0) ? { ...process.env, ...more, ...gitConfigEnv(auth?.config ?? []) } : undefined;
    const scrub = (text: string) => redactSecrets(text, auth?.secrets ?? []);
    return new Promise<string>((resolve, reject) => {
        const options: ExecFileOptions = { windowsHide: true, maxBuffer: 64 * 1024 * 1024, ...(cwd ? { cwd } : {}), ...(env ? { env } : {}) };
        const done = (error: Error | null, stdout: string | Buffer, stderr: string | Buffer): void =>
            (error ? reject(new Error(scrub(String(stderr ?? '').trim() || (typeof (error as { signal?: unknown }).signal === 'string' ? noAnswer(error, 0)?.message : undefined) || error.message))) : resolve(String(stdout)));
        if (limit) limit.git(given[0], options, done);
        else gitExecFile(resolveProgram('git'), given[0], options, done);
    });
}

/**
 * A REPOSITORY AS A SUBMODULE of an envelope Genie is making (Add workspace parity item 3; Genie 1's build, create-agi.ts):
 * `git submodule add [-b <branch>] -- <url> <at>`, with the clone credential as gitClone carries it. With a branch, git
 * records it in .gitmodules itself; without one, the branch the remote checked out is recorded — what Genie 1 did, minus
 * its guessed `main` for a detached HEAD (then nothing is recorded). Resolves to the branch tracked, or `null`.
 *
 * `local`: the source is a folder on disk (Open existing folder's "Local", Add workspace parity item 7), which git refuses
 * to clone a submodule from since 2.38 (CVE-2022-39253) without `protocol.file.allow=always` — Genie 1 set it through
 * GIT_CONFIG_* for that one command (create-agi.ts:1063-1070), and so does this, beside the credential, never in a config
 * file. A path-like URL gets it too, as Genie 1 sniffed it.
 */
export async function gitAddSubmodule(envelope: string, url: string, at: string, branch: string | null, auth?: GitAuth, local = false): Promise<string | null> {
    const fileAllowed: GitAuth | undefined = local || isLocalPathLike(url) ? { config: [...(auth?.config ?? []), ['protocol.file.allow', 'always']], secrets: auth?.secrets ?? [] } : auth;
    await gitWithAuth(envelope, ['submodule', 'add', '--quiet', ...(branch ? ['-b', branch] : []), '--', url, at], fileAllowed);
    if (branch) return branch;
    // The submodule's name is its path (git's default for `submodule add`). A clone writes down the branch it checked out, so that is read from here.
    const own = join((await gitRun(envelope, ['rev-parse', '--absolute-git-dir'])).trim(), 'modules', ...at.split('/'), 'config');
    const head = await gitRun(envelope, ['config', '-f', own, '--get-regexp', '^branch[.].*[.]merge$']).then((v) => / refs[/]heads[/](.+)/.exec(v)?.[1]?.trim() ?? null, unlessSilent(null));
    if (head) await gitRun(envelope, ['config', '-f', '.gitmodules', `submodule.${at}.branch`, head]);
    return head;
}

/**
 * A credential for one git command: config carried in git's environment and the secrets to scrub from its words. `url`,
 * when present, is what a CLONE fetches instead of the URL it was given — the HTTPS twin of a github.com SSH URL the
 * sign-in covers (core/github.ts cloneAuthFor; Add workspace parity item 8). A submodule add keeps its URL as given, so
 * `.gitmodules` records what the person chose.
 */
export interface GitAuth { url?: string; config: ReadonlyArray<readonly [string, string]>; secrets: readonly string[] }

/**
 * A NEW ENVELOPE'S REMOTE (Add workspace parity item 11): `git remote add origin <url>`. The URL comes after `--`, so a
 * pasted one can never be read as an option of git's. Rejects with git's own words.
 */
export async function gitSetOrigin(path: string, url: string): Promise<void> {
    await gitRun(path, ['remote', 'add', '--', 'origin', url]);
}

/**
 * `git push -u origin main` (Genie 1's pushEnvelopeToOrigin): `-u` so a later plain `git push` / `git pull` in the
 * workspace just works. `auth` is the GitHub sign-in's credential where the App may write there (core/github.ts
 * pushAuthFor), carried through git's environment for this one command as the clone's is; otherwise the person's own
 * credential helper or ssh agent answers. Rejects with git's words, every secret scrubbed.
 */
export async function gitPushMain(path: string, auth?: GitAuth): Promise<void> {
    await gitWithAuth(path, ['push', '--quiet', '-u', 'origin', 'main'], auth).catch(async (error: Error) => { throw new Error(await folderSaid(path, error.message)); });
}

/**
 * `git clone`, optionally with config for THIS command only — the GitHub sign-in's credential (core/github.ts
 * cloneAuthFor). The config rides git's GIT_CONFIG_COUNT/KEY_n/VALUE_n environment (git ≥ 2.31), not `-c` arguments:
 * a process's arguments are readable by every user on the machine, its environment only by the same user. Nothing is
 * written into the clone's .git/config. Every secret is scrubbed out of git's words before they go anywhere.
 *
 * `--recurse-submodules`, as Genie 1 cloned (clone.ts, create-agi.ts): an envelope's code lives in submodules under
 * repos/, and a clone without them is an envelope of empty folders. git keeps GIT_CONFIG_COUNT/KEY/VALUE in the
 * environment of the submodule clones it spawns, so the credential reaches a private envelope's private submodules too
 * (measured by test/git-ports.test.ts with real git).
 *
 * `branch`: the one to check out (Tynn's `default_branch` for the envelope it names); none = the remote's HEAD.
 */
export function gitClone(url: string, into: string, auth?: GitAuth, branch?: string | null): Promise<void> {
    return gitWithAuth({ beside: into }, ['clone', '--recurse-submodules', ...(branch ? ['--branch', branch] : []), '--', auth?.url ?? url, into], auth).then(() => {});
}

/**
 * A CLONE WITH NOBODY THERE (Tynn #1569; assigned-workspaces.ts): the repository, and then the ones in it, so that each can
 * be told apart. git asks no one for a password, and a connection that stops moving ends: over HTTPS in a minute with git's
 * own words, over any other when nothing has arrived for {@link GIT_STALL}.
 */
const UNATTENDED = { GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
const unattended = (auth: GitAuth): GitAuth => ({ ...auth, config: [...auth.config, ['http.lowSpeedLimit', '1'], ['http.lowSpeedTime', '60']] });

export async function gitCloneAlone(url: string, into: string, auth: GitAuth): Promise<void> {
    await whileItArrives([into], (limit) => gitWithAuth({ beside: into }, ['clone', '--quiet', '--', url, into], unattended(auth), UNATTENDED, limit));
}

/** The repositories directly in this one, and not the ones in them (assigned-workspaces.ts goes on level by level). */
export async function gitCheckoutSubmodules(path: string, auth: GitAuth): Promise<void> {
    // What arrives goes to where git keeps THIS repository: for one that is in another itself, in the outermost one's `.git`.
    const kept = await gitRun(path, ['rev-parse', '--absolute-git-dir']).then((dir) => dir.trim());
    await whileItArrives([path, kept], (limit) => gitWithAuth(path, ['submodule', '--quiet', 'update', '--init'], unattended(auth), UNATTENDED, limit));
}

/**
 * The repositories directly in this one that `.gitmodules` gives an address: by the folder the repository itself holds each
 * at, so a line of that file alone leads nowhere.
 */
export async function gitSubmodulesIn(path: string): Promise<Array<{ path: string; url: string }>> {
    const held = new Set((await gitRun(path, ['ls-files', '--stage', '-z'])).split('\0').filter((line) => line.startsWith('160000 ')).map((line) => line.slice(line.indexOf('\t') + 1)));
    if (held.size === 0) return [];
    const named = new Map<string, { path?: string; url?: string }>();
    for (const entry of (await gitRun(path, ['config', '-z', '-f', '.gitmodules', '--get-regexp', '^submodule[.].*[.](path|url)$']).catch(unlessSilent(''))).split('\0')) {
        const at = entry.indexOf('\n'), key = /^submodule[.]([^]*)[.](path|url)$/.exec(entry.slice(0, at));
        if (at > 0 && key) named.set(key[1]!, { ...named.get(key[1]!), [key[2] as 'path' | 'url']: entry.slice(at + 1) });
    }
    return [...named.values()].flatMap((s) => (s.path !== undefined && s.url !== undefined && held.has(s.path) ? [{ path: s.path, url: s.url }] : []));
}

/** Config entries as git's environment: GIT_CONFIG_COUNT and GIT_CONFIG_KEY_n / GIT_CONFIG_VALUE_n, appended after any already there. */
function gitConfigEnv(config: ReadonlyArray<readonly [string, string]>): Record<string, string> {
    const base = Number(process.env.GIT_CONFIG_COUNT ?? '0') || 0;
    const env: Record<string, string> = { GIT_CONFIG_COUNT: String(base + config.length) };
    config.forEach(([key, value], i) => {
        env[`GIT_CONFIG_KEY_${base + i}`] = key;
        env[`GIT_CONFIG_VALUE_${base + i}`] = value;
    });
    return env;
}

export interface GitCommit { sha: string; subject: string; author: string; at: number }

export type GitFileState = 'committed' | 'modified' | 'untracked';

/**
 * A file's text as of the last commit of its OWN repository (`git show HEAD:./<name>` in its folder), or `null` —
 * not committed, not a repository, no commits yet. The baseline git keeps for a change nobody reported.
 */
export function gitShowHead(root: string, rel: string): Promise<string | null> {
    const parts = rel.split('/');
    const name = parts.pop() ?? rel;
    const cwd = join(root, ...parts);
    return gitArgs(cwd, ['show', `HEAD:./${name}`]).then((given) => (!given ? null : withinGitLimit((limit) => new Promise<string | null>((resolve) => {
        limit.git(given[0], { cwd, maxBuffer: 32 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : String(stdout)));
    }))));
}

/**
 * One file's state in its OWN repository (git walks up from the file's folder, so a file inside a submodule answers
 * for the submodule): `committed` (tracked, unchanged), `modified` (tracked, uncommitted changes), `untracked`.
 * `null` when git says nothing — not a repository, or an ignored file. Never a guess.
 */
export function gitFileStatus(root: string, rel: string): Promise<GitFileState | null> {
    const parts = rel.split('/');
    const name = parts.pop() ?? rel;
    const cwd = join(root, ...parts);
    return gitArgs(cwd, ['status', '--porcelain=v1', '--', name], ['ls-files', '--error-unmatch', '--', name]).then((given) => (!given ? null : withinGitLimit((limit) => new Promise<GitFileState | null>((resolve) => {
        limit.git(given[0], { cwd }, (error, stdout) => {
            if (error) { resolve(null); return; }
            const line = String(stdout).split('\n').find((l) => l.length > 0);
            if (line !== undefined) { resolve(line.startsWith('??') ? 'untracked' : 'modified'); return; }
            limit.git(given[1], { cwd }, (e2) => resolve(e2 ? null : 'committed'));
        });
    }))));
}

/**
 * The commits since a moment, newest first — `git log` itself, never a guess: the short sha, the subject, the author
 * name, the committer time. A folder that is not a repository (or has no commits) is an empty list, not an error:
 * "nothing to show" is the honest answer there.
 */
export function gitLogSince(path: string, sinceMs: number): Promise<GitCommit[]> {
    return gitArgs(path, ['log', `--since=${new Date(sinceMs).toISOString()}`, '--format=%h%x00%s%x00%an%x00%ct%x00']).then((given) => (!given ? [] : withinGitLimit((limit) => new Promise<GitCommit[]>((resolve) => {
        limit.git(given[0], { cwd: path }, (error, stdout) => {
            if (error) { resolve([]); return; }
            // NUL between fields: a commit's text cannot hold one, so a subject cannot shift the fields after it.
            const fields = String(stdout).split('\0');
            const commits: GitCommit[] = [];
            for (let i = 0; i + 3 < fields.length; i += 4) commits.push({ sha: fields[i]!.trim(), subject: fields[i + 1]!, author: fields[i + 2]!, at: Number(fields[i + 3]!) * 1000 });
            resolve(commits);
        });
    }))));
}

/** A changed file's state, as the tree colours it (beta.33 item 15; Genie 1 FileTree's git colours). */
export type GitTreeState = 'modified' | 'added' | 'deleted' | 'untracked';

/**
 * Every changed file under a workspace, by its git state, in ONE `git status` (Genie 1's `files.gitStatus`). Paths are
 * relative to the WORKSPACE — which may sit inside a larger repository, so git's repo-relative paths are re-based on the
 * workspace's prefix and anything outside it is dropped. Not a repository: an empty map, "nothing to show".
 */
export function gitTreeStatus(root: string): Promise<Record<string, GitTreeState>> {
    return gitArgs(root, ['rev-parse', '--show-prefix'], ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--', '.']).then((given) => (!given ? {} : withinGitLimit((limit) => new Promise((resolve) => {
        limit.git(given[0], { cwd: root }, (error, prefixOut) => {
            if (error) { resolve({}); return; }
            const prefix = String(prefixOut).trim();
            limit.git(given[1], { cwd: root, maxBuffer: 32 * 1024 * 1024 }, (e2, stdout) => {
                if (e2) { resolve({}); return; }
                const out: Record<string, GitTreeState> = {};
                const fields = String(stdout).split('\0');
                for (let i = 0; i < fields.length; i++) {
                    const entry = fields[i]!;
                    if (entry.length < 4) continue;
                    const x = entry[0]!;
                    const y = entry[1]!;
                    const path = entry.slice(3);
                    // A rename or copy carries its ORIGINAL path in the next field; the entry's own path is the new one.
                    if (x === 'R' || x === 'C') i++;
                    if (!path.startsWith(prefix)) continue;
                    const rel = path.slice(prefix.length);
                    if (rel === '') continue;
                    out[rel] = x === '?' ? 'untracked' : x === 'D' || y === 'D' ? 'deleted' : x === 'A' ? 'added' : 'modified';
                }
                resolve(out);
            });
        });
    }))));
}
