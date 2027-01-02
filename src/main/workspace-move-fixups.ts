import { randomBytes } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, readlink, realpath, copyFile, rename, rmdir, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { carryClaudeProjects, claudeProjectKey, isSameOrInside, rebasePath, rewriteGitConfigWorktree, rewriteGitPointer } from '../core/workspace-move.js';
import { removeTreeNoFollow } from './workspace-move-copy.js';
import { renameOver } from '../core/atomic-rename.js';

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

type GitFixInput = {
    target: string; from: string; to: string; gitMarkers: readonly string[]; caseInsensitive?: boolean; git?: (args: string[], cwd: string) => Promise<void>;
    /**
     * Record an undo for the writes INSIDE the new tree too (Tynn #1140): after a same-disk rename the tree is renamed back,
     * not removed, so its pointers must be put back first. A copy's are not recorded: its rollback removes the copy.
     */
    undoInside?: boolean;
};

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
    // Inside the new tree: nothing to undo when a rollback removes the whole copy; after a rename it is renamed back.
    const inside = input.undoInside ? undo : null;
    for (const marker of input.gitMarkers) {
        const at = join(input.target, ...marker.split('/'));
        if (await isFile(at)) { await rewrite(at, pointer, inside, changed); continue; }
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
            await rewrite(join(gitDir, 'config'), (t) => rewriteGitConfigWorktree(t, input.from, input.to, ci), inside, changed);
            let worktrees: string[] = [];
            try { worktrees = (await readdir(join(gitDir, 'worktrees'), { withFileTypes: true })).filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name); } catch { /* none */ }
            for (const name of worktrees) {
                const back = join(gitDir, 'worktrees', name, 'gitdir');
                const text = await readText(back);
                if (text === null) continue;
                const rebased = pointer(text);
                if (rebased !== null) { await rewrite(back, () => rebased, inside, changed); continue; }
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

// ------------------------------------------------------------------------------------------------ links, after a rename

const cleanTarget = (raw: string): string => raw.replace(/^\\\\\?\\/, '');
const errCode = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? '';

/** Take a link away, never what it names (a Windows junction is a folder to `unlink`). */
async function unlinkLink(path: string): Promise<void> {
    try { await unlink(path); } catch (error) { if (errCode(error) !== 'EPERM' && errCode(error) !== 'EISDIR') throw error; await rmdir(path); }
}

/**
 * Replace the link at `path` with one to `target` (a junction for a Windows folder, as the copy makes them). The new one is
 * made BESIDE it and then takes its place, so a refusal at any step leaves the old one standing (Tynn #1778).
 */
async function relink(path: string, target: string): Promise<void> {
    let kind: 'dir' | 'file' | 'missing' = 'missing';
    try { kind = (await stat(target)).isDirectory() ? 'dir' : 'file'; } catch { /* a dangling link stays dangling */ }
    const beside = `${path}.genie-${randomBytes(4).toString('hex')}`;
    const successor = `${beside}-new`;
    const old = `${beside}-old`;
    if (process.platform === 'win32') await symlink(target, successor, kind === 'file' ? 'file' : 'junction');
    else await symlink(target, successor);
    try {
        try {
            await rename(successor, path);
        } catch (error) {
            // Windows puts nothing in the place of a junction: the old one steps aside, and back again if the new one may not have it.
            if (!['EPERM', 'EACCES', 'EEXIST', 'EISDIR', 'ENOTEMPTY'].includes(errCode(error))) throw error;
            await rename(path, old);
            try { await rename(successor, path); } catch (again) { await rename(old, path); throw again; }
            await unlinkLink(old);
        }
    } catch (error) {
        await unlinkLink(successor).catch(() => undefined);
        throw error;
    }
}

/**
 * THE LINKS A RENAME LEAVES WRONG (Tynn #1140). A rename moves every link with the tree, unchanged, so:
 *  - a link that names a place INSIDE the old folder by its absolute path (every Windows junction is absolute) would point
 *    at a folder that no longer exists: it is re-pointed into the new one;
 *  - a RELATIVE link that reached OUTSIDE the workspace would, from the new folder, reach somewhere else: it is written as
 *    the absolute path it reached (the copy writes such a link the same way);
 *  - a relative link inside the workspace, and an absolute one outside it, are right already.
 * Never followed: each entry is read with lstat semantics, and a link is replaced, not entered. The undo writes each back.
 */
export async function relinkInside(input: { target: string; from: string; to: string; caseInsensitive?: boolean }): Promise<FixupResult> {
    const ci = input.caseInsensitive ?? process.platform === 'win32';
    const changed: string[] = [];
    const undo: Undo[] = [];
    const stack = [input.target];
    try {
        while (stack.length > 0) {
            const dir = stack.pop()!;
            let list;
            try { list = await readdir(dir, { withFileTypes: true }); } catch { continue; }
            for (const e of list) {
                const at = join(dir, e.name);
                if (e.isDirectory() && !e.isSymbolicLink()) { stack.push(at); continue; }
                if (!e.isSymbolicLink()) continue;
                const raw = await readlink(at);
                const clean = cleanTarget(raw);
                let next: string | null = null;
                if (isAbsolute(clean)) {
                    next = rebasePath(clean, input.from, input.to, ci);
                } else {
                    // Where it reached from where it WAS.
                    const wasAt = rebasePath(at, input.to, input.from, ci) ?? at;
                    const reached = resolve(dirname(wasAt), clean);
                    if (!isSameOrInside(reached, input.from, ci)) next = reached;
                }
                if (next === null || next === clean) continue;
                await relink(at, next);
                changed.push(at);
                undo.push({ what: `point ${at} back at ${clean}`, run: () => relink(at, clean) });
            }
        }
    } catch (error) {
        throw Object.assign(error instanceof Error ? error : new Error(String(error)), { undo });
    }
    return { changed, notes: [], undo };
}

// ------------------------------------------------------------------------------------------------ Claude Code's folder trust

/**
 * Claude Code's global config files for this person: `~/.claude.json` for the default config folder (`~/.claude`), and
 * `<dir>/.claude.json` for a config folder named by CLAUDE_CONFIG_DIR (an account's own). Each once.
 */
export function claudeConfigFiles(input: { home: string; legacyHome: string; accountDirs: readonly string[] }): string[] {
    const ci = process.platform === 'win32';
    const id = (p: string) => (ci ? resolve(p).toLowerCase() : resolve(p));
    const defaultDir = id(join(input.home, '.claude'));
    const out: string[] = [];
    const seen = new Set<string>();
    for (const dir of [input.legacyHome, ...input.accountDirs]) {
        const file = id(dir) === defaultDir ? join(input.home, '.claude.json') : join(dir, '.claude.json');
        if (seen.has(id(file))) continue;
        seen.add(id(file));
        out.push(file);
    }
    return out;
}

type JsonObject = Record<string, unknown>;
const isObject = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * CHANGE ONE KEY OF A JSON FILE OTHERS WRITE TOO. `change` gets the parsed file and answers the new one, or `null` for no
 * change. The file is re-read right before the write and the change made again on what is there, written to a temp file
 * beside it (the original's permissions) and renamed over it; a file that changed between that read and the rename is read
 * again (a few times), so a write by a running Claude elsewhere is never lost. A link is followed to the file it names, and
 * that file is replaced, never the link. `false` = nothing written (not there, or nothing to change); throws in words when the
 * file is not JSON.
 */
async function updateJsonFile(file: string, change: (json: JsonObject) => JsonObject | null, beforeWrite?: (file: string) => Promise<void>): Promise<boolean> {
    let real: string;
    try { real = await realpath(file); } catch (error) { if (errCode(error) === 'ENOENT') return false; throw error; }
    for (let attempt = 0; attempt < 6; attempt += 1) {
        const text = await readFile(real, 'utf8');
        let json: unknown;
        try { json = JSON.parse(text); } catch { throw new Error(`${file} is not JSON Genie can read, so it was left as it was`); }
        if (!isObject(json)) throw new Error(`${file} is not a JSON object, so it was left as it was`);
        const next = change(json);
        if (next === null) return false;
        const mode = (await stat(real)).mode & 0o777;
        const temp = `${real}.genie-move-${randomBytes(4).toString('hex')}.tmp`;
        await writeFile(temp, `${JSON.stringify(next, null, 2)}${text.endsWith('\n') ? '\n' : ''}`, { encoding: 'utf8', mode, flag: 'wx' });
        try {
            await beforeWrite?.(file);
            // Read again just before the rename: someone else wrote it since, so start over on what they wrote.
            if ((await readFile(real, 'utf8')) !== text) { await unlink(temp).catch(() => {}); continue; }
            // The shared last step of every atomic write: a bounded retry while Windows reports a brief lock (Tynn #580).
            await renameOver(temp, real);
            return true;
        } catch (error) {
            await unlink(temp).catch(() => {});
            throw error;
        }
    }
    throw new Error(`${file} kept changing while Genie tried to write it`);
}

/**
 * CARRY CLAUDE CODE'S FOLDER TRUST (Tynn #1140, issue #827). Claude Code keeps what a person accepted for a folder — its
 * trust question, allowed tools, MCP choices — in `projects[<folder>]` of its global config; a moved workspace's folder has
 * none, so Claude would ask its trust question again. Claude Code has no command that writes a project's entry, so Genie
 * copies the workspace's entries (core carryClaudeProjects) to the new path itself, ONE KEY AT A TIME and nothing else:
 * only while no Claude process of the workspace runs (`idle`: the move drained them), atomically (updateJsonFile), never
 * replacing an entry already there. Credentials in the file are never read for anything; every other key is written back as
 * it was read. The old entries stay (the old folder goes to the trash, and a rollback needs them). The undo removes only the
 * keys added, from whatever the file holds then.
 */
export async function carryClaudeTrust(input: { files: readonly string[]; from: string; to: string; caseInsensitive?: boolean; idle: () => boolean; beforeWrite?: (file: string) => Promise<void> }): Promise<FixupResult> {
    const ci = input.caseInsensitive ?? process.platform === 'win32';
    const changed: string[] = [];
    const notes: string[] = [];
    const undo: Undo[] = [];
    if (!input.idle()) {
        notes.push('Claude Code’s folder trust was not carried: an agent of this workspace is running. Claude may ask its trust question once in the new folder.');
        return { changed, notes, undo };
    }
    for (const file of input.files) {
        let added: string[] = [];
        try {
            const wrote = await updateJsonFile(file, (json) => {
                const projects = json['projects'];
                if (!isObject(projects)) return null;
                const carry = carryClaudeProjects(projects, input.from, input.to, ci);
                added = carry.map((c) => c.key);
                if (carry.length === 0) return null;
                const next: JsonObject = { ...projects };
                for (const c of carry) next[c.key] = projects[c.from];
                return { ...json, projects: next };
            }, input.beforeWrite);
            if (!wrote) continue;
        } catch (error) {
            notes.push(`Claude Code’s folder trust was not carried in ${file}: ${reasonOf(error)}.`);
            continue;
        }
        changed.push(file);
        const keys = [...added];
        undo.push({
            what: `remove the folder trust Genie carried in ${file}`,
            run: async () => {
                await updateJsonFile(file, (json) => {
                    const projects = json['projects'];
                    if (!isObject(projects) || !keys.some((k) => k in projects)) return null;
                    const next: JsonObject = { ...projects };
                    for (const k of keys) delete next[k];
                    return { ...json, projects: next };
                });
            },
        });
    }
    if (changed.length > 0) notes.push('Carried Claude Code’s folder trust for this workspace to the new folder.');
    return { changed, notes, undo };
}
