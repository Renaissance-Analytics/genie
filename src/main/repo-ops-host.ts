import { CHANGE_TRIES, ChangedMeanwhile, leftAsItIs } from './persons-file.js';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { addRepo, listRepos, relocateRepo, removeRepo, type RepoEntry } from '../core/repo-registry.js';
import { branchFromHead, lockState, type LockState } from '../core/repo-status.js';
import type { RepoCommit } from '../core/commits.js';
import { folderNotFound } from '../core/dashboard-view.js';
import { GitDidNotAnswer, gitLogSince } from './git-ports.js';

/**
 * REPO OPERATIONS IN THE APP (§6.1) — the main-process half over the pure registry. Reads the envelope's
 * project.json through ports, applies the rule, writes the manifest back. A workspace without a manifest is
 * told to convert first; a folder that does not exist is refused before anything is written; the host repo
 * cannot be removed. Every refusal is a reason the surface shows.
 */

export interface RepoOpsPorts {
    readonly fs: {
        exists(path: string): Promise<boolean>;
        /** Whether the workspace's own folder is there; a look that fails says nothing about it. Absent = not asked. */
        folderThere?(path: string): Promise<boolean>;
        readJson(path: string): Promise<unknown>;
        writeJson(path: string, value: unknown, was?: object | null): Promise<void>;
        /** The repo chips (`core/repo-status.ts`) read `.git/HEAD` and stat `.git/index.lock`; absent = no status, never a guess. */
        readText?(path: string): Promise<string | null>;
        mtime?(path: string): Promise<number | null>;
        unlink?(path: string): Promise<void>;
    };
    readonly registry: { workspace(id: string): { id: string; path: string } | null };
    readonly now?: () => number;
    /** `git log --since` for a repo folder; injected by a test, the real git otherwise. */
    readonly gitLog?: (path: string, sinceMs: number) => Promise<{ sha: string; subject: string; author: string; at: number }[]>;
}

/**
 * The repo's git directory: `<repo>/.git`, or — a submodule's `.git` is a FILE reading `gitdir: ../.git/modules/x` —
 * the directory it points at. `null` when neither can be read.
 */
async function gitDirOf(ports: RepoOpsPorts, repoRoot: string): Promise<string | null> {
    const dotGit = join(repoRoot, '.git');
    if (await ports.fs.exists(dotGit)) return dotGit;
    const text = await ports.fs.readText?.(dotGit);
    const m = text ? /^gitdir:\s*(.+)$/m.exec(text) : null;
    if (!m?.[1]) return null;
    const target = m[1].trim();
    return isAbsolute(target) ? target : resolve(dirname(dotGit), target);
}

async function statusOf(ports: RepoOpsPorts, wsPath: string, repo: RepoEntry): Promise<{ branch?: string | null; lock?: LockState | null; missing?: boolean }> {
    const root = repo.path === '.' ? wsPath : join(wsPath, ...repo.path.split('/'));
    // A registered repo whose folder is not there is a WORKSPACE-LEVEL fault (the board's group-header row), reported
    // as a flag on the entry; the host repo (`.`) is the envelope itself and cannot be missing.
    const missing = repo.path !== '.' && !(await ports.fs.exists(root));
    const flag = missing ? { missing: true } : {};
    // Ports that cannot read `.git` add NOTHING else to the entry — absent, not null-as-a-claim — so a host without
    // them lists repos exactly as before.
    if (!ports.fs.readText || !ports.fs.mtime) return flag;
    if (missing) return { ...flag, branch: null, lock: null };
    const gitDir = await gitDirOf(ports, root);
    if (!gitDir) return { branch: null, lock: null };
    const [head, lockMtime] = await Promise.all([ports.fs.readText(join(gitDir, 'HEAD')), ports.fs.mtime(join(gitDir, 'index.lock'))]);
    return { branch: branchFromHead(head), lock: lockState(lockMtime, (ports.now ?? Date.now)()) };
}

/**
 * "Remove stale lock" (the board's fix on a red repo chip). Removes `index.lock` ONLY when it is stale — a fresh lock
 * is a git command in flight, and deleting it from under that command corrupts the index. Says why otherwise.
 */
export async function removeRepoLockOf(ports: RepoOpsPorts, workspaceId: string, slug: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    const m = await manifestOf(ports, workspaceId);
    if (!m.ok) return m;
    const repo = listRepos(m.manifest).find((r) => r.slug === slug);
    if (!repo) return { ok: false, reason: `no repo "${slug}" in this workspace` };
    if (!ports.fs.unlink || !ports.fs.mtime) return { ok: false, reason: 'this window cannot touch the repo' };
    const ws = ports.registry.workspace(workspaceId)!;
    const gitDir = await gitDirOf(ports, repo.path === '.' ? ws.path : join(ws.path, ...repo.path.split('/')));
    if (!gitDir) return { ok: false, reason: `${slug} has no readable .git` };
    const lock = lockState(await ports.fs.mtime(join(gitDir, 'index.lock')), (ports.now ?? Date.now)());
    if (!lock) return { ok: false, reason: `${slug} is not locked` };
    if (!lock.stale) return { ok: false, reason: `${slug}'s index.lock is fresh — a git command is still running; try again in a minute` };
    await ports.fs.unlink(join(gitDir, 'index.lock'));
    return { ok: true };
}

type Manifest = { ok: true; path: string; manifest: Record<string, unknown> } | { ok: false; reason: string };

async function manifestOf(ports: RepoOpsPorts, workspaceId: string): Promise<Manifest> {
    const ws = ports.registry.workspace(workspaceId);
    if (!ws) return { ok: false, reason: `no workspace "${workspaceId}"` };
    const path = join(ws.path, 'project.json');
    let raw: unknown;
    try { raw = await ports.fs.readJson(path); } catch (error) { return leftAsItIs(error); }
    // A folder that is not there has no project.json either: nothing about converting is said of it (Tynn #1490).
    if (raw === null && (await ports.fs.folderThere?.(ws.path).catch(() => true)) === false) return { ok: false, reason: folderNotFound(ws.path) };
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, reason: 'this workspace has no project.json; convert it to an envelope first' };
    return { ok: true, path, manifest: raw as Record<string, unknown> };
}

/**
 * The manifest changed as `make` does it, or why it was left as it is. Somebody else wrote it meanwhile: `make` is asked again with what
 * it says then, so both changes stay (Tynn #1370).
 */
async function changed<R extends { ok: true; manifest: Record<string, unknown> }>(ports: RepoOpsPorts, workspaceId: string, make: (manifest: Record<string, unknown>) => Promise<R | Refused> | R | Refused): Promise<R | Refused> {
    for (let attempt = 1; ; attempt += 1) {
        const m = await manifestOf(ports, workspaceId);
        if (!m.ok) return m;
        const next = await make(m.manifest);
        if (!next.ok) return next;
        try { await ports.fs.writeJson(m.path, next.manifest, m.manifest); return next; } catch (error) {
            if (!(error instanceof ChangedMeanwhile) || attempt >= CHANGE_TRIES) return leftAsItIs(error);
        }
    }
}
type Refused = { ok: false; reason: string };

export async function listReposOf(ports: RepoOpsPorts, workspaceId: string): Promise<{ ok: true; repos: RepoEntry[] } | { ok: false; reason: string }> {
    const m = await manifestOf(ports, workspaceId);
    if (!m.ok) return m;
    const ws = ports.registry.workspace(workspaceId)!;
    // Each repo carries its branch and lock when the ports can read them (the header's chips); otherwise neither.
    const repos = await Promise.all(listRepos(m.manifest).map(async (r) => ({ ...r, ...(await statusOf(ports, ws.path, r)) })));
    return { ok: true, repos };
}

/**
 * "Locate repo": the folder the user picked (absolute, from the host's dialog) must be inside the envelope and exist;
 * the manifest's path for that repo moves to it. Nothing is written when any of that fails.
 */
export async function relocateRepoIn(ports: RepoOpsPorts, workspaceId: string, slug: string, picked: string): Promise<{ ok: true; path: string } | { ok: false; reason: string }> {
    const ws = ports.registry.workspace(workspaceId);
    if (!ws) return { ok: false, reason: `no workspace "${workspaceId}"` };
    const rel = relative(ws.path, picked).replace(/\\/g, '/');
    if (rel === '' || rel === '.' || rel.startsWith('..') || isAbsolute(rel)) return { ok: false, reason: `a repo must live inside the envelope; ${picked} is outside it` };
    if (!(await ports.fs.exists(picked))) return { ok: false, reason: `${picked} does not exist` };
    const saved = await changed(ports, workspaceId, (manifest) => relocateRepo(manifest, slug, rel));
    if (!saved.ok) return saved;
    return { ok: true, path: rel };
}

/**
 * The commits in every registered repo since a moment (the board's `Commits` in an observed agent's index), merged
 * newest first, each with its repo's slug — git's own account, so the author is the committer's name, not a guess.
 */
export async function commitsSinceIn(ports: RepoOpsPorts, workspaceId: string, sinceMs: number): Promise<{ ok: true; commits: RepoCommit[] } | { ok: false; reason: string; gitDidNotAnswer?: boolean }> {
    const m = await manifestOf(ports, workspaceId);
    if (!m.ok) return m;
    const ws = ports.registry.workspace(workspaceId)!;
    const log = ports.gitLog ?? gitLogSince;
    try {
        const lists = await Promise.all(listRepos(m.manifest).map(async (r) => {
            const root = r.path === '.' ? ws.path : join(ws.path, ...r.path.split('/'));
            return (await log(root, sinceMs)).map((c): RepoCommit => ({ repo: r.slug, ...c }));
        }));
        return { ok: true, commits: lists.flat().sort((a, b) => b.at - a.at) };
    } catch (error) {
        if (error instanceof GitDidNotAnswer) return { ok: false, reason: error.message, gitDidNotAnswer: true };
        throw error;
    }
}

export async function addRepoTo(ports: RepoOpsPorts, workspaceId: string, input: { name: string; path: string; url?: string }): Promise<{ ok: true; slug: string } | { ok: false; reason: string }> {
    const saved = await changed(ports, workspaceId, async (manifest) => {
        const result = addRepo(manifest, input);
        if (!result.ok) return result;
        const ws = ports.registry.workspace(workspaceId)!;
        const added = listRepos(result.manifest).find((r) => r.slug === result.slug)!;
        if (!(await ports.fs.exists(join(ws.path, ...added.path.split('/'))))) return { ok: false, reason: `${added.path} does not exist inside the envelope; clone or create it first` };
        return result;
    });
    if (!saved.ok) return saved;
    return { ok: true, slug: saved.slug };
}

export async function removeRepoFrom(ports: RepoOpsPorts, workspaceId: string, slug: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    const saved = await changed(ports, workspaceId, (manifest) => removeRepo(manifest, slug));
    if (!saved.ok) return saved;
    return { ok: true };
}
