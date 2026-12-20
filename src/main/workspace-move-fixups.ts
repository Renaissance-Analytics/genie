import { lstat, mkdir, open, readdir, readFile, realpath, copyFile, rmdir, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { claudeProjectKey, isSameOrInside, rewriteGitConfigWorktree, rewriteGitPointer } from '../core/workspace-move.js';
import { removeTreeNoFollow } from './workspace-move-copy.js';

/**
 * MOVE WORKSPACE, THE PATH-BOUND STATE (Tynn #1133): what still names the old folder once every file is in the new one.
 *
 * GIT. A repo's worktrees and submodules are tied together by paths written into files:
 *  - a worktree's `.git` FILE (`gitdir: <repo>/.git/worktrees/<name>`), and the repo's back-pointer to it
 *    (`.git/worktrees/<name>/gitdir`, the worktree's `.git` path);
 *  - a submodule's `.git` file (`gitdir: ../../.git/modules/<name>`, usually relative, so it moved with the tree) and an old
 *    submodule's absolute `core.worktree`.
 * Each absolute one that points into the old folder is rewritten to the new; a worktree an agent made OUTSIDE the
 * workspace keeps its folder, and only its `.git` file is pointed at the moved repo (that one write outside the workspace is
 * recorded, and the undo puts it back). Then `git worktree repair` runs in each repo that has worktrees, for whatever else
 * git keeps (its own words go to the notes; a repair that fails does not fail the move: the files above are already right).
 *
 * CLAUDE CODE'S SESSIONS. `--resume <id>` reads only `<config>/projects/<key of the working directory>/`, so a conversation
 * started in the old folder resumes in the new one only once its folder is there under the new key. Each store (the shared
 * one, and an account's config folder, whose `projects` is usually a link to it — read once) gets a COPY of the workspace's
 * folder and of each worktree's under it (`<key>-wt-feat`); the originals stay until the move is proven, and the undo
 * removes only what was copied. A folder whose name merely starts with the key (a sibling `orbit-other`) is carried only
 * when its own sessions say they ran inside the workspace (their `cwd`).
 *
 * Codex keeps its sessions by id and date (`~/.codex/sessions/YYYY/MM/DD/`), not by folder, and resumes by id: nothing to carry.
 */

export interface Undo { readonly what: string; run(): Promise<void> }
export interface FixupResult { readonly changed: readonly string[]; readonly notes: readonly string[]; readonly undo: readonly Undo[] }

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const readText = async (path: string): Promise<string | null> => { try { return await readFile(path, 'utf8'); } catch { return null; } };
const isDir = async (path: string): Promise<boolean> => { try { const s = await lstat(path); return s.isDirectory() && !s.isSymbolicLink(); } catch { return false; } };
const isFile = async (path: string): Promise<boolean> => { try { return (await lstat(path)).isFile(); } catch { return false; } };

/**
 * Write `text` over a file IN PLACE (opened `r+`, then truncated), never recreated: Git for Windows marks a worktree's `.git`
 * file hidden, and Windows refuses to open a hidden file for CREATE_ALWAYS (what writeFile does) with EPERM (measured on the
 * Windows unit row, run 1220-144628-80a3a3). In place, it keeps its attributes too.
 */
async function writeInPlace(path: string, text: string): Promise<void> {
    const fh = await open(path, 'r+');
    try {
        await fh.truncate(0);
        await fh.write(text, 0, 'utf8');
    } finally {
        await fh.close();
    }
}

/** Rewrite one file if `change` returns new text; the undo writes the old text back. */
async function rewrite(path: string, change: (text: string) => string | null, undo: Undo[] | null, changed: string[]): Promise<void> {
    const text = await readText(path);
    if (text === null) return;
    const next = change(text);
    if (next === null || next === text) return;
    await writeInPlace(path, next);
    changed.push(path);
    if (undo) undo.push({ what: `put back ${path}`, run: async () => { await writeInPlace(path, text); } });
}

type GitFixInput = { target: string; from: string; to: string; gitMarkers: readonly string[]; caseInsensitive?: boolean; git?: (args: string[], cwd: string) => Promise<void> };

/** A failure part-way carries the undo of what was already changed outside the copy (`.undo`), as carryClaudeSessions' does. */
export async function fixGitPaths(input: GitFixInput): Promise<FixupResult> {
    const undo: Undo[] = [];
    try {
        return await fixGitPathsInto(input, undo);
    } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { undo });
    }
}

async function fixGitPathsInto(input: GitFixInput, undo: Undo[]): Promise<FixupResult> {
    const ci = input.caseInsensitive ?? process.platform === 'win32';
    const changed: string[] = [];
    const notes: string[] = [];
    const pointer = (text: string) => rewriteGitPointer(text, input.from, input.to, ci);
    const repos: string[] = [];
    // Inside the new tree: nothing to undo (a rollback removes the whole copy).
    for (const marker of input.gitMarkers) {
        const at = join(input.target, ...marker.split('/'));
        if (await isFile(at)) { await rewrite(at, pointer, null, changed); continue; }
        if (!(await isDir(at))) continue;
        repos.push(dirname(at));
        // The git folders under this one: the repo's own and each submodule's (`modules/**`).
        const gitDirs: string[] = [];
        const walk = async (dir: string, depth: number): Promise<void> => {
            gitDirs.push(dir);
            if (depth > 6 || !(await isDir(join(dir, 'modules')))) return;
            const stack = [join(dir, 'modules')];
            while (stack.length > 0) {
                const d = stack.pop()!;
                let list;
                try { list = await readdir(d, { withFileTypes: true }); } catch { continue; }
                // A git folder has a HEAD file; anything else under modules/ is a path segment of a submodule's name.
                if (list.some((e) => e.isFile() && e.name === 'HEAD')) { await walk(d, depth + 1); continue; }
                for (const e of list) if (e.isDirectory() && !e.isSymbolicLink()) stack.push(join(d, e.name));
            }
        };
        await walk(at, 0);
        for (const gitDir of gitDirs) {
            await rewrite(join(gitDir, 'config'), (t) => rewriteGitConfigWorktree(t, input.from, input.to, ci), null, changed);
            let worktrees: string[] = [];
            try { worktrees = (await readdir(join(gitDir, 'worktrees'), { withFileTypes: true })).filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name); } catch { /* none */ }
            for (const name of worktrees) {
                const back = join(gitDir, 'worktrees', name, 'gitdir');
                const text = await readText(back);
                if (text === null) continue;
                const rebased = pointer(text);
                if (rebased !== null) { await rewrite(back, () => rebased, null, changed); continue; }
                // A worktree OUTSIDE the workspace: its folder stays; its `.git` file is pointed at the moved repo.
                const outsideGit = text.trim();
                if (!isAbsolute(outsideGit) || isSameOrInside(outsideGit, input.from, ci)) continue;
                await rewrite(outsideGit, pointer, undo, changed);
            }
        }
    }
    if (input.git) {
        for (const repo of repos) {
            let any = false;
            try { any = (await readdir(join(repo, '.git', 'worktrees'))).length > 0; } catch { /* none */ }
            if (!any) continue;
            try { await input.git(['worktree', 'repair'], repo); } catch (error) { notes.push(`git worktree repair in ${repo} said: ${reasonOf(error).split(/\r?\n/)[0]}`); }
        }
    }
    return { changed, notes, undo };
}

/** The `cwd` a session folder's own sessions record (the first one found in the first lines of its .jsonl files); `null` when none says. */
async function sessionCwd(dir: string): Promise<string | null> {
    let names: string[];
    try { names = (await readdir(dir)).filter((n) => n.endsWith('.jsonl')).slice(0, 5); } catch { return null; }
    for (const name of names) {
        let fh;
        try {
            fh = await open(join(dir, name), 'r');
            const buffer = Buffer.alloc(64 * 1024);
            const { bytesRead } = await fh.read(buffer, 0, buffer.length, 0);
            for (const line of buffer.subarray(0, bytesRead).toString('utf8').split(/\r?\n/)) {
                try {
                    const row = JSON.parse(line) as { cwd?: unknown };
                    if (typeof row.cwd === 'string' && row.cwd.length > 0) return row.cwd;
                } catch { /* a partial last line */ }
            }
        } catch { /* unreadable */ } finally { await fh?.close(); }
    }
    return null;
}

/** Copy `from` into `to` (absent or not), never replacing a file that is there, never following a link; the paths it made. */
async function copyMissing(from: string, to: string, made: string[]): Promise<void> {
    if (!(await isDir(to))) { await mkdir(to, { recursive: true }); made.push(to); }
    for (const e of await readdir(from, { withFileTypes: true })) {
        if (e.isSymbolicLink()) continue;
        const a = join(from, e.name);
        const b = join(to, e.name);
        if (e.isDirectory()) { await copyMissing(a, b, made); continue; }
        if (!e.isFile()) continue;
        try { await lstat(b); continue; } catch { /* not there: copy */ }
        await copyFile(a, b);
        made.push(b);
    }
}

export async function carryClaudeSessions(input: { stores: readonly string[]; from: string; to: string; caseInsensitive?: boolean }): Promise<FixupResult> {
    const ci = input.caseInsensitive ?? process.platform === 'win32';
    const changed: string[] = [];
    const undo: Undo[] = [];
    const notes: string[] = [];
    const fromKey = claudeProjectKey(input.from);
    const toKey = claudeProjectKey(input.to);
    if (fromKey === toKey) return { changed, notes, undo };
    const seen = new Set<string>();
    for (const store of input.stores) {
        let real: string;
        try { real = await realpath(store); } catch { continue; }
        const id = ci ? real.toLowerCase() : real;
        if (seen.has(id)) continue;
        seen.add(id);
        let names: string[];
        try { names = (await readdir(real, { withFileTypes: true })).filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name); } catch { continue; }
        for (const name of names) {
            const exact = name === fromKey;
            if (!exact && !name.startsWith(`${fromKey}-`)) continue;
            if (!exact) {
                const cwd = await sessionCwd(join(real, name));
                if (cwd === null || !isSameOrInside(cwd, input.from, ci)) continue;
            }
            const dest = join(real, `${toKey}${name.slice(fromKey.length)}`);
            const made: string[] = [];
            try {
                await copyMissing(join(real, name), dest, made);
            } catch (error) {
                // What was made is removed again by the undo below; the move fails on this.
                undo.push({ what: `remove what was copied to ${dest}`, run: () => removeMade(made) });
                throw Object.assign(new Error(`Claude Code's sessions in ${join(real, name)} could not be carried (${reasonOf(error)})`), { undo });
            }
            if (made.length === 0) continue;
            changed.push(dest);
            undo.push({ what: `remove what was copied to ${dest}`, run: () => removeMade(made) });
        }
    }
    if (changed.length > 0) notes.push(`Carried ${changed.length} Claude Code conversation folder${changed.length === 1 ? '' : 's'} to the new folder’s name.`);
    return { changed, notes, undo };
}

/** Remove the files and folders a copy made, newest first (a folder only once it is empty). */
async function removeMade(made: readonly string[]): Promise<void> {
    for (const path of [...made].reverse()) {
        try {
            const s = await lstat(path);
            if (s.isDirectory() && !s.isSymbolicLink()) await rmdir(path).catch(() => removeTreeNoFollow(path));
            else await unlink(path);
        } catch { /* already gone */ }
    }
}

/** Run every undo, newest first; the ones that failed, in words (empty = all done). */
export async function undoAll(undo: readonly Undo[]): Promise<string[]> {
    const failed: string[] = [];
    for (const u of [...undo].reverse()) {
        try { await u.run(); } catch (error) { failed.push(`${u.what}: ${reasonOf(error)}`); }
    }
    return failed;
}

/** Where Claude Code keeps its per-path session folders for this person: the shared store and each account's config folder. */
export function claudeStores(input: { legacyHome: string; accountDirs: readonly string[] }): string[] {
    return [join(input.legacyHome, 'projects'), ...input.accountDirs.map((d) => join(resolve(d), 'projects'))];
}
