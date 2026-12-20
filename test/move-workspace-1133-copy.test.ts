import { execFile } from 'node:child_process';
import { lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { claudeProjectKey } from '../src/core/workspace-move.js';
import { copyTree, removeTreeNoFollow, verifyTree, type TreeManifest } from '../src/main/workspace-move-copy.js';
import { carryClaudeSessions, fixGitPaths, undoAll } from '../src/main/workspace-move-fixups.js';

/**
 * MOVE WORKSPACE, THE COPY AND THE PATH-BOUND STATE, ON A REAL DISK WITH REAL GIT (Tynn #1133).
 *
 * The tree is what a workspace really holds: an envelope repo with a submodule, a worktree inside the workspace and one an
 * agent left OUTSIDE it, ignored files (.env, sandbox, node_modules), a junction (a directory symlink on Linux) pointing
 * inside the workspace and one pointing OUTSIDE it, at a folder with a file the move must never touch.
 *
 * - The copy takes EVERYTHING, untracked and ignored included, and says what it copied (files, bytes, a digest per file);
 *   the verify re-reads the new tree against it and names a file that differs.
 * - A link is RECREATED, never followed: one into the workspace points into the NEW folder, one outside keeps its target,
 *   and that target's files are not copied and not touched.
 * - git is fixed: the worktree inside and the one outside, and the submodule, all work at the new folder; the outside
 *   worktree's pointer is put back by the undo.
 * - Claude Code's per-path session folders are carried to the new path's name (the workspace's and its worktrees'), never a
 *   sibling's that only shares the prefix, and a store reached twice through a link is carried once. The undo removes what
 *   was carried, and the originals stay.
 * - Removing a tree never follows a link: the target outside survives.
 *
 * Fixtures name no person.
 */

const run = promisify(execFile);
const GIT_ENV = { ...process.env, GIT_AUTHOR_NAME: 'Genie Test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'Genie Test', GIT_COMMITTER_EMAIL: 'test@example.invalid', GIT_CONFIG_NOSYSTEM: '1' };
const git = async (cwd: string, ...args: string[]): Promise<string> =>
    (await run('git', ['-c', 'init.defaultBranch=main', '-c', 'protocol.file.allow=always', '-c', 'maintenance.auto=false', '-c', 'gc.auto=0', ...args], { cwd, env: GIT_ENV, timeout: 60_000, windowsHide: true })).stdout.trim();
const WIN = process.platform === 'win32';
/** A link's target as one absolute path: Windows' `\\?\` prefix and a trailing separator gone. */
const linkPath = async (p: string): Promise<string> => resolve(join(p, '..'), (await readlink(p)).replace(/^\\\\\?\\/, '')).replace(/[\\/]+$/, '');
const same = (a: string, b: string) => (WIN ? a.toLowerCase() === b.toLowerCase() : a === b);

/** Every regular file under `dir`, by relative path, read with lstat semantics (no link entered). */
async function listing(dir: string): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const walk = async (d: string) => {
        for (const e of await readdir(d, { withFileTypes: true })) {
            const full = join(d, e.name);
            if (e.isSymbolicLink()) { out.set(relative(dir, full).split('\\').join('/'), `link`); continue; }
            if (e.isDirectory()) { await walk(full); continue; }
            if (e.isFile()) out.set(relative(dir, full).split('\\').join('/'), (await readFile(full)).toString('base64'));
        }
    };
    await walk(dir);
    return out;
}

let root: string;
let source: string;
let target: string;
let outside: string;
let manifest: TreeManifest;
let outsideBefore: Map<string, string>;
let sourceBefore: Map<string, string>;

beforeAll(async () => {
    root = await realpath(await mkdtemp(join(tmpdir(), 'genie-move-1133-')));
    source = join(root, 'old', 'orbit');
    target = join(root, 'new', 'orbit');
    outside = join(root, 'outside');
    await mkdir(join(root, 'new'), { recursive: true });
    // Outside: a folder a link points at (the move must never touch it), and the submodule's source.
    await mkdir(join(outside, 'shared'), { recursive: true });
    await writeFile(join(outside, 'shared', 'keep.txt'), 'outside, never touched\n');
    const lib = join(outside, 'lib-src');
    await mkdir(lib, { recursive: true });
    await writeFile(join(lib, 'lib.txt'), 'lib\n');
    await git(lib, 'init', '--quiet');
    await git(lib, 'add', '.');
    await git(lib, 'commit', '--quiet', '-m', 'lib');
    // The envelope: tracked files, ignored ones, a submodule, a worktree inside and one outside.
    await mkdir(source, { recursive: true });
    await writeFile(join(source, 'project.json'), JSON.stringify({ name: 'orbit' }));
    await writeFile(join(source, '.gitignore'), '.env\nsandbox/\nnode_modules/\nwt/\nlink-in\n');
    await git(source, 'init', '--quiet');
    await git(source, 'add', '.');
    await git(source, 'commit', '--quiet', '-m', 'envelope');
    await git(source, 'submodule', 'add', '--quiet', lib, 'repos/lib');
    await git(source, 'commit', '--quiet', '-m', 'lib submodule');
    await git(source, 'worktree', 'add', '--quiet', '-b', 'feat', join(source, 'wt', 'feat'));
    await git(source, 'worktree', 'add', '--quiet', '-b', 'out', join(outside, 'wt-out'));
    await writeFile(join(source, '.env'), 'SECRET=not-in-git\n');
    await mkdir(join(source, 'sandbox'), { recursive: true });
    await writeFile(join(source, 'sandbox', 'scratch.txt'), 'scratch\n');
    await mkdir(join(source, 'node_modules', 'pkg'), { recursive: true });
    await writeFile(join(source, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;\n');
    await writeFile(join(source, 'node_modules', 'pkg', 'big.bin'), Buffer.alloc(3 * 1024 * 1024, 7));
    // Links: a junction (Windows lets anyone make one) into the workspace, and one OUT of it.
    await symlink(join(source, 'repos', 'lib'), join(source, 'link-in'), 'junction');
    await symlink(join(outside, 'shared'), join(source, 'node_modules', 'shared'), 'junction');
    if (!WIN) await symlink('repos', join(source, 'rel-in'));
    outsideBefore = await listing(join(outside, 'shared'));
    sourceBefore = await listing(source);
    manifest = await copyTree(source, target, { caseInsensitive: WIN, sampleOver: 1024 * 1024 });
}, 120_000);

afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
});

describe('the copy', () => {
    it('takes every file, untracked and ignored included, and counts them', async () => {
        const files = [...sourceBefore.entries()].filter(([, v]) => v !== 'link');
        expect(manifest.files).toBe(files.length);
        expect(manifest.bytes).toBeGreaterThan(3 * 1024 * 1024);
        const copied = await listing(target);
        for (const [rel, content] of files) expect(copied.get(rel), rel).toBe(content);
        for (const rel of ['.env', 'sandbox/scratch.txt', 'node_modules/pkg/index.js', 'repos/lib/lib.txt', 'wt/feat/project.json']) expect(copied.has(rel), rel).toBe(true);
    });

    it('records each file’s digest, and where git keeps its pointers', () => {
        expect(manifest.entries.get('.env')?.size).toBe('SECRET=not-in-git\n'.length);
        expect(manifest.entries.get('.env')?.hash).toMatch(/^[0-9a-f]{64}$/);
        // A file over the sample size is digested from its size and samples, and says so.
        expect(manifest.entries.get('node_modules/pkg/big.bin')?.sampled).toBe(true);
        expect([...manifest.gitMarkers].sort()).toEqual(['.git', 'repos/lib/.git', 'wt/feat/.git']);
    });

    it('recreates a link into the workspace pointing into the NEW folder', async () => {
        expect((await lstat(join(target, 'link-in'))).isSymbolicLink()).toBe(true);
        expect(same(await linkPath(join(target, 'link-in')), join(target, 'repos', 'lib'))).toBe(true);
        if (!WIN) expect(await readlink(join(target, 'rel-in'))).toBe('repos');
    });

    it('keeps a link out of the workspace pointing where it did, and never copies or touches what it points at', async () => {
        expect((await lstat(join(target, 'node_modules', 'shared'))).isSymbolicLink()).toBe(true);
        expect(same(await linkPath(join(target, 'node_modules', 'shared')), join(outside, 'shared'))).toBe(true);
        expect(manifest.entries.has('node_modules/shared/keep.txt')).toBe(false);
        expect(await listing(join(outside, 'shared'))).toEqual(outsideBefore);
    });

    it('leaves the original exactly as it was', async () => {
        expect(await listing(source)).toEqual(sourceBefore);
    });

    it('verifies the new tree against what it copied, and names a file that differs', async () => {
        expect(await verifyTree(manifest, target, { caseInsensitive: WIN })).toEqual({ ok: true });
        const file = join(target, 'sandbox', 'scratch.txt');
        await writeFile(file, 'scratcH\n');
        const bad = await verifyTree(manifest, target, { caseInsensitive: WIN });
        expect(bad.ok).toBe(false);
        expect(!bad.ok && bad.reason).toMatch(/sandbox\/scratch\.txt/);
        await writeFile(file, 'scratch\n');
        await rm(join(target, '.env'));
        const missing = await verifyTree(manifest, target, { caseInsensitive: WIN });
        expect(!missing.ok && missing.reason).toMatch(/\.env/);
        await writeFile(join(target, '.env'), 'SECRET=not-in-git\n');
        expect(await verifyTree(manifest, target, { caseInsensitive: WIN })).toEqual({ ok: true });
    });
});

describe('git at the new folder', () => {
    let undo: Awaited<ReturnType<typeof fixGitPaths>>['undo'];

    beforeAll(async () => {
        const fixed = await fixGitPaths({ target, from: source, to: target, gitMarkers: manifest.gitMarkers, caseInsensitive: WIN, git: async (args, cwd) => { await git(cwd, ...args); } });
        undo = fixed.undo;
    }, 60_000);

    it('the worktree inside the workspace works there, as itself', async () => {
        const top = await git(join(target, 'wt', 'feat'), 'rev-parse', '--show-toplevel');
        expect(same(resolve(top), join(target, 'wt', 'feat'))).toBe(true);
        expect(await git(join(target, 'wt', 'feat'), 'status', '--porcelain')).toBe('');
    });

    it('the repo lists its worktrees at their paths now, the outside one included', async () => {
        const list = (await git(target, 'worktree', 'list', '--porcelain')).split(/\r?\n/).filter((l) => l.startsWith('worktree ')).map((l) => resolve(l.slice('worktree '.length)));
        expect(list.some((p) => same(p, join(target, 'wt', 'feat')))).toBe(true);
        expect(list.some((p) => same(p, join(outside, 'wt-out')))).toBe(true);
        expect(list.some((p) => same(p, join(source, 'wt', 'feat')))).toBe(false);
    });

    it('the outside worktree now points at the new folder', async () => {
        const gitDir = resolve(join(outside, 'wt-out'), await git(join(outside, 'wt-out'), 'rev-parse', '--git-dir'));
        expect(same(gitDir.slice(0, target.length), target)).toBe(true);
    });

    it('the submodule works at the new folder', async () => {
        expect(await git(join(target, 'repos', 'lib'), 'status', '--porcelain')).toBe('');
        const top = await git(join(target, 'repos', 'lib'), 'rev-parse', '--show-toplevel');
        expect(same(resolve(top), join(target, 'repos', 'lib'))).toBe(true);
    });

    it('the undo puts the outside worktree’s pointer back at the old folder', async () => {
        expect(await undoAll(undo)).toEqual([]);
        const gitDir = resolve(join(outside, 'wt-out'), await git(join(outside, 'wt-out'), 'rev-parse', '--git-dir'));
        expect(same(gitDir.slice(0, source.length), source)).toBe(true);
    });
});

describe('Claude Code’s sessions follow the path', () => {
    it('the workspace’s and its worktrees’ folders are carried; a sibling sharing the prefix is not; a linked store once; undo removes only what was carried', async () => {
        const store = join(root, 'claude', 'projects');
        const own = join(store, claudeProjectKey(source));
        const wt = join(store, `${claudeProjectKey(source)}-wt-feat`);
        const sibling = join(store, `${claudeProjectKey(source)}-other`);
        await mkdir(own, { recursive: true });
        await mkdir(wt, { recursive: true });
        await mkdir(sibling, { recursive: true });
        await writeFile(join(own, 'sess-1.jsonl'), `${JSON.stringify({ type: 'user', cwd: source, sessionId: 'sess-1' })}\n`);
        await writeFile(join(wt, 'sess-2.jsonl'), `${JSON.stringify({ type: 'user', cwd: join(source, 'wt', 'feat'), sessionId: 'sess-2' })}\n`);
        await writeFile(join(sibling, 'sess-3.jsonl'), `${JSON.stringify({ type: 'user', cwd: `${source}-other`, sessionId: 'sess-3' })}\n`);
        // An account's config folder whose `projects` is a link to the shared store (claude-account-dirs.ts).
        const account = join(root, 'accounts', 'a1');
        await mkdir(account, { recursive: true });
        await symlink(store, join(account, 'projects'), 'junction');

        const carried = await carryClaudeSessions({ stores: [store, join(account, 'projects')], from: source, to: target, caseInsensitive: WIN });
        const after = await readdir(store);
        expect(after).toContain(claudeProjectKey(target));
        expect(after).toContain(`${claudeProjectKey(target)}-wt-feat`);
        expect(after.filter((n) => n.startsWith(claudeProjectKey(target)))).toHaveLength(2);
        expect(await readFile(join(store, claudeProjectKey(target), 'sess-1.jsonl'), 'utf8')).toContain('sess-1');
        // The originals stay (the old folder is kept until the move is proven).
        expect(await readdir(own)).toEqual(['sess-1.jsonl']);
        expect(carried.changed).toHaveLength(2);

        expect(await undoAll(carried.undo)).toEqual([]);
        expect((await readdir(store)).sort()).toEqual([claudeProjectKey(source), `${claudeProjectKey(source)}-other`, `${claudeProjectKey(source)}-wt-feat`].sort());
    });
});

describe('removing a tree never follows a link', () => {
    it('the link goes; what it pointed at, outside, stays', async () => {
        const scratch = join(root, 'scratch');
        await mkdir(join(scratch, 'deep'), { recursive: true });
        await writeFile(join(scratch, 'deep', 'a.txt'), 'a');
        await symlink(join(outside, 'shared'), join(scratch, 'deep', 'to-outside'), 'junction');
        await removeTreeNoFollow(scratch);
        await expect(lstat(scratch)).rejects.toThrow();
        expect(await readFile(join(outside, 'shared', 'keep.txt'), 'utf8')).toBe('outside, never touched\n');
        expect(await listing(join(outside, 'shared'))).toEqual(outsideBefore);
    });

    it('a read-only file (git keeps its objects so) is removed too', async () => {
        const scratch = join(root, 'scratch-ro');
        await mkdir(scratch, { recursive: true });
        const file = join(scratch, 'object');
        await writeFile(file, 'x');
        const { chmod } = await import('node:fs/promises');
        await chmod(file, 0o444);
        await removeTreeNoFollow(scratch);
        await expect(lstat(scratch)).rejects.toThrow();
    });
});
