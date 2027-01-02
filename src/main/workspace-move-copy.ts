import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir, readlink, rmdir, stat, symlink, unlink, utimes } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { rebasePath } from '../core/workspace-move.js';

/**
 * MOVE WORKSPACE, THE COPY (Tynn #1133): every file of a workspace into its new folder, untracked and ignored ones included
 * (.env, sandbox, node_modules, vendor, worktrees), then a verify of the new tree against what was copied.
 *
 * IT NEVER FOLLOWS A LINK. The walk reads entries with lstat semantics, and a symlink (how Node reports a Windows junction
 * too) is RECREATED, never entered: its target's files are neither copied nor read. The owner has lost node_modules to a
 * tool that followed a junction (`git worktree remove --force` deleted its target); a copy that followed one would copy a
 * whole outside folder in, and a rollback that followed one would delete it. Where it points:
 *  - into the workspace: into the NEW folder (a relative link stays relative where the OS allows it: the tree around it moved
 *    with it); on Windows a folder link is made as a junction, which needs no privilege and needs an absolute target;
 *  - out of the workspace: where it pointed, written absolute (a relative one would point somewhere else from the new folder).
 *
 * THE VERIFY, AND WHY IT HASHES WHAT IT HASHES. Every file is read once by the copy, which hashes the stream it writes
 * (SHA-256); the verify then re-reads the copy and compares: file count, every size, every digest, every link's target. That
 * is a whole second read of the new disk, which is the point: it proves what landed, not what was sent. The one exception is a
 * file over `sampleOver` (256 MiB by default — a database dump, a VM image, a model): it is copied whole but digested from its
 * size and three 1 MiB samples (start, middle, end), on both sides. Those few huge files are most of a big tree's bytes, so a
 * full re-read of them would double the move's time for little: a write that fails is caught by the stream's own error, a
 * truncation by the size, a misplaced or zeroed region by the samples. Every other file (in a code tree, nearly all of them)
 * gets the full comparison.
 *
 * MODES (Tynn #1143): every file keeps its mode, and on POSIX every folder too (a 0700 folder stays 0700, not the umask's
 * default). A folder's mode is set last, deepest first, once everything inside it is written, so a read-only folder never
 * stops its own copy; the rollback's removeTreeNoFollow opens such a folder before it empties it.
 */

export interface FileDigest { readonly size: number; readonly hash: string; readonly sampled: boolean }

export interface TreeManifest {
    readonly files: number;
    readonly dirs: number;
    readonly links: number;
    readonly bytes: number;
    /** Entries that are neither a file, a folder nor a link (a socket, a FIFO): not copied, named here. */
    readonly skipped: readonly string[];
    /** Where git keeps its pointers: every entry named `.git` (a repo's folder, a worktree's or a submodule's file), relative. */
    readonly gitMarkers: readonly string[];
    /** Each file by its relative path (forward slashes). */
    readonly entries: ReadonlyMap<string, FileDigest>;
    /** Each link by its relative path, and the target it was written with. */
    readonly linkTargets: ReadonlyMap<string, string>;
}

export interface CopyTreeOptions {
    /** Windows: paths compare without case. Defaults to the host's rule. */
    readonly caseInsensitive?: boolean;
    readonly onProgress?: (progress: { readonly files: number; readonly bytes: number }) => void;
    /** Called before each file is copied (a test makes the copy fail half way through here). */
    readonly beforeFile?: (rel: string) => void | Promise<void>;
    /** Files larger than this are digested by size and samples (see above). */
    readonly sampleOver?: number;
    /** Files copied at once. */
    readonly concurrency?: number;
    /** A Cancel (Tynn #1140): no new file is started, the files in flight are stopped, and the copy rejects (an AbortError). */
    readonly signal?: AbortSignal;
}

const SAMPLE_OVER = 256 * 1024 * 1024;
const SAMPLE = 1024 * 1024;
const WIN = process.platform === 'win32';
const toRel = (p: string): string => p.split(sep).join('/');
const code = (error: unknown): string => (error as NodeJS.ErrnoException | null)?.code ?? '';
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** A link's target as written, without Windows' `\\?\` prefix. */
const cleanTarget = (raw: string): string => raw.replace(/^\\\\\?\\/, '');

/** Size and three samples: start, middle, end. */
async function sampledDigest(path: string, size: number): Promise<string> {
    const hash = createHash('sha256');
    hash.update(`size:${size};`);
    const fh = await open(path, 'r');
    try {
        for (const at of [0, Math.max(0, Math.floor(size / 2) - SAMPLE / 2), Math.max(0, size - SAMPLE)]) {
            const buffer = Buffer.alloc(Math.min(SAMPLE, size));
            const { bytesRead } = await fh.read(buffer, 0, buffer.length, at);
            hash.update(buffer.subarray(0, bytesRead));
        }
    } finally {
        await fh.close();
    }
    return hash.digest('hex');
}

async function fullDigest(path: string): Promise<string> {
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
    return hash.digest('hex');
}

/** Run `jobs` with at most `limit` at once; the first failure stops new ones, waits for those in flight, then rejects. */
export async function pool<T>(items: readonly T[], limit: number, job: (item: T) => Promise<void>): Promise<void> {
    let next = 0;
    let failure: unknown = null;
    const worker = async (): Promise<void> => {
        while (failure === null && next < items.length) {
            const item = items[next++]!;
            try { await job(item); } catch (error) { if (failure === null) failure = error ?? new Error('a copy failed'); }
        }
    };
    await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
    if (failure !== null) throw failure;
}

const aborted = (): Error => Object.assign(new Error('The move was cancelled'), { name: 'AbortError' });

/** Copy `source` (a folder) into `target` (absent, or an empty folder); see the file's comment. Rejects on the first failure. */
export async function copyTree(source: string, target: string, options: CopyTreeOptions = {}): Promise<TreeManifest> {
    const signal = options.signal;
    const check = (): void => { if (signal?.aborted) throw aborted(); };
    check();
    const ci = options.caseInsensitive ?? WIN;
    const sampleOver = options.sampleOver ?? SAMPLE_OVER;
    const top = await lstat(source);
    if (top.isSymbolicLink() || !top.isDirectory()) throw new Error(`${source} is not a folder`);
    await mkdir(target, { recursive: true });
    /** Each folder made, and the mode it had: set once the copy is done (POSIX; Windows has no folder modes to keep). */
    const dirModes: { to: string; mode: number }[] = WIN ? [] : [{ to: target, mode: top.mode & 0o7777 }];

    const entries = new Map<string, FileDigest>();
    const linkTargets = new Map<string, string>();
    const gitMarkers: string[] = [];
    const skipped: string[] = [];
    const files: { rel: string; from: string; to: string; size: number; mode: number; atime: Date; mtime: Date }[] = [];
    let dirs = 0;

    // The walk: folders made and links recreated as found; files listed, then copied below.
    const queue: string[] = [''];
    while (queue.length > 0) {
        const relDir = queue.shift()!;
        check();
        const fromDir = relDir === '' ? source : join(source, relDir);
        const toDir = relDir === '' ? target : join(target, relDir);
        for (const e of await readdir(fromDir, { withFileTypes: true })) {
            const rel = relDir === '' ? e.name : join(relDir, e.name);
            const relSlash = toRel(rel);
            const from = join(fromDir, e.name);
            const to = join(toDir, e.name);
            if (e.name === '.git') gitMarkers.push(relSlash);
            if (e.isSymbolicLink()) {
                linkTargets.set(relSlash, await recreateLink(from, to, source, target, ci));
                continue;
            }
            if (e.isDirectory()) {
                await mkdir(to);
                if (!WIN) dirModes.push({ to, mode: (await lstat(from)).mode & 0o7777 });
                dirs += 1;
                queue.push(rel);
                continue;
            }
            if (e.isFile()) {
                const s = await lstat(from);
                files.push({ rel: relSlash, from, to, size: s.size, mode: s.mode, atime: s.atime, mtime: s.mtime });
                continue;
            }
            skipped.push(relSlash);
        }
    }

    let copiedFiles = 0;
    let copiedBytes = 0;
    await pool(files, options.concurrency ?? 8, async (f) => {
        check();
        await options.beforeFile?.(f.rel);
        check();
        const hash = createHash('sha256');
        let written = 0;
        const tap = new Transform({ transform(chunk: Buffer, _enc, done) { hash.update(chunk); written += chunk.length; done(null, chunk); } });
        try {
            const read = createReadStream(f.from);
            const write = createWriteStream(f.to, { flags: 'wx', mode: 0o600 });
            if (signal) await pipeline(read, tap, write, { signal });
            else await pipeline(read, tap, write);
        } catch (error) {
            if (signal?.aborted) throw aborted();
            throw error;
        }
        const digest = f.size > sampleOver ? await sampledDigest(f.from, written) : hash.digest('hex');
        try { await utimes(f.to, f.atime, f.mtime); } catch { /* times are a courtesy */ }
        await chmod(f.to, f.mode & 0o7777);
        entries.set(f.rel, { size: written, hash: digest, sampled: f.size > sampleOver });
        copiedFiles += 1;
        copiedBytes += written;
        options.onProgress?.({ files: copiedFiles, bytes: copiedBytes });
    });

    // Breadth-first order, reversed: every folder's mode is set after the folders inside it.
    for (const d of dirModes.reverse()) { check(); await chmod(d.to, d.mode); }

    return { files: files.length, dirs, links: linkTargets.size, bytes: copiedBytes, skipped, gitMarkers, entries, linkTargets };
}

/**
 * WHAT A RENAMED TREE HOLDS (Tynn #1140): the same manifest a copy makes, read in place after a same-disk rename — its files,
 * folders, links and git markers — WITHOUT reading any file's content (nothing was copied, so there is nothing to compare),
 * and never following a link. The fixes read its git markers.
 */
export async function scanTree(root: string): Promise<TreeManifest> {
    const linkTargets = new Map<string, string>();
    const gitMarkers: string[] = [];
    const skipped: string[] = [];
    let files = 0;
    let dirs = 0;
    let bytes = 0;
    const queue: string[] = [''];
    while (queue.length > 0) {
        const relDir = queue.shift()!;
        for (const e of await readdir(relDir === '' ? root : join(root, relDir), { withFileTypes: true })) {
            const rel = relDir === '' ? e.name : join(relDir, e.name);
            const relSlash = toRel(rel);
            if (e.name === '.git') gitMarkers.push(relSlash);
            if (e.isSymbolicLink()) { linkTargets.set(relSlash, cleanTarget(await readlink(join(root, rel)))); continue; }
            if (e.isDirectory()) { dirs += 1; queue.push(rel); continue; }
            if (e.isFile()) { files += 1; bytes += (await lstat(join(root, rel))).size; continue; }
            skipped.push(relSlash);
        }
    }
    return { files, dirs, links: linkTargets.size, bytes, skipped, gitMarkers, entries: new Map(), linkTargets };
}

/** What the link at `from` is written with in the copy: the file's comment says where it points. */
async function linkFor(from: string, source: string, target: string, ci: boolean): Promise<string> {
    const clean = cleanTarget(await readlink(from));
    const absolute = isAbsolute(clean) ? clean : resolve(dirname(from), clean);
    const rebased = rebasePath(absolute, source, target, ci);
    return rebased !== null ? (!isAbsolute(clean) && !WIN ? clean : rebased) : absolute;
}

const sameLink = (a: string, b: string, ci: boolean): boolean => {
    const [x, y] = [a, b].map((p) => cleanTarget(p).replace(/[\\/]+$/, '')) as [string, string];
    return ci ? x.toLowerCase() === y.toLowerCase() : x === y;
};
/** Whether the link at `to` is the one the copy makes of the one at `from`. */
export const linkInCopy = async (from: string, to: string, source: string, target: string, ci: boolean): Promise<boolean> => sameLink(await readlink(to), await linkFor(from, source, target, ci), ci);

/** Recreate the link at `from` as `to`; resolves to the target it was written with. */
async function recreateLink(from: string, to: string, source: string, target: string, ci: boolean): Promise<string> {
    const written = await linkFor(from, source, target, ci);
    // What the link points at decides how Windows makes it (stat reads the target's kind; nothing under it is entered).
    let kind: 'dir' | 'file' | 'missing' = 'missing';
    try { kind = (await stat(from)).isDirectory() ? 'dir' : 'file'; } catch { /* a dangling link stays dangling */ }
    try {
        if (WIN) await symlink(written, to, kind === 'file' ? 'file' : 'junction');
        else await symlink(written, to);
    } catch (error) {
        throw new Error(`the link ${to} could not be made (${reasonOf(error)})`);
    }
    return written;
}

/** The new tree against the manifest: counts, sizes, digests, link targets. The first difference is named. */
export async function verifyTree(manifest: TreeManifest, target: string, options: Pick<CopyTreeOptions, 'caseInsensitive' | 'concurrency'> = {}): Promise<{ ok: true } | { ok: false; reason: string }> {
    // What is there now, read the same way the copy read the original.
    const seenFiles = new Set<string>();
    const seenLinks = new Map<string, string>();
    const queue: string[] = [''];
    while (queue.length > 0) {
        const relDir = queue.shift()!;
        const dir = relDir === '' ? target : join(target, relDir);
        let list;
        try { list = await readdir(dir, { withFileTypes: true }); } catch (error) { return { ok: false, reason: `the copy's folder ${toRel(relDir) || '.'} could not be read (${reasonOf(error)})` }; }
        for (const e of list) {
            const rel = relDir === '' ? e.name : join(relDir, e.name);
            if (e.isSymbolicLink()) { seenLinks.set(toRel(rel), cleanTarget(await readlink(join(dir, e.name)))); continue; }
            if (e.isDirectory()) { queue.push(rel); continue; }
            if (e.isFile()) seenFiles.add(toRel(rel));
        }
    }
    for (const rel of manifest.entries.keys()) if (!seenFiles.has(rel)) return { ok: false, reason: `"${rel}" is missing from the copy` };
    for (const rel of seenFiles) if (!manifest.entries.has(rel)) return { ok: false, reason: `"${rel}" is in the copy but was not copied` };
    for (const [rel, written] of manifest.linkTargets) {
        const now = seenLinks.get(rel);
        if (now === undefined) return { ok: false, reason: `the link "${rel}" is missing from the copy` };
        if (!sameLink(now, written, options.caseInsensitive ?? WIN)) return { ok: false, reason: `the link "${rel}" points at ${now}, not ${written}` };
    }
    if (seenFiles.size !== manifest.files) return { ok: false, reason: `the copy has ${seenFiles.size} files; ${manifest.files} were copied` };

    let problem: string | null = null;
    await pool([...manifest.entries], options.concurrency ?? 8, async ([rel, want]) => {
        if (problem !== null) return;
        const file = join(target, ...rel.split('/'));
        const s = await lstat(file);
        if (s.size !== want.size) { problem = `"${rel}" differs from the original (its size is ${s.size}, not ${want.size})`; return; }
        const got = want.sampled ? await sampledDigest(file, s.size) : await fullDigest(file);
        if (got !== want.hash) problem = `"${rel}" differs from the original (its content does not match)`;
    }).catch((error: unknown) => { problem ??= `the copy could not be read back (${reasonOf(error)})`; });
    return problem === null ? { ok: true } : { ok: false, reason: problem };
}

/** Unlink one file; a read-only one (git keeps its objects so) is made writable first. */
async function unlinkFile(path: string): Promise<void> {
    try {
        await unlink(path);
    } catch (error) {
        if (code(error) === 'ENOENT') return;
        if (code(error) !== 'EPERM' && code(error) !== 'EACCES') throw error;
        await chmod(path, 0o666);
        await unlink(path);
    }
}

/** Remove a link itself, never what it points at: unlink, or rmdir for a Windows folder link that refuses unlink. */
async function unlinkLink(path: string): Promise<void> {
    try {
        await unlink(path);
    } catch (error) {
        if (code(error) === 'ENOENT') return;
        if (code(error) !== 'EPERM' && code(error) !== 'EISDIR') throw error;
        await rmdir(path);
    }
}

/**
 * REMOVE A TREE WITHOUT EVER FOLLOWING A LINK (Tynn #1133): what a rollback removes a partial copy with. Each entry is read
 * with lstat; a link is unlinked (the link, not its target) and never descended into; a folder is emptied and removed; a
 * file is unlinked. Nothing outside `path` can be reached. A path that is not there is already removed.
 * `atOnce`: how many entries of one folder go together; 1 is one operation at a time (Tynn #1240: a delete in the background).
 */
export async function removeTreeNoFollow(path: string, atOnce = 16): Promise<void> {
    if (!(atOnce >= 1)) throw new Error('a tree is removed at least one entry at a time');
    let s;
    try { s = await lstat(path); } catch (error) { if (code(error) === 'ENOENT') return; throw error; }
    if (s.isSymbolicLink()) { await unlinkLink(path); return; }
    if (!s.isDirectory()) { await unlinkFile(path); return; }
    // A folder its owner cannot read, enter or write (a copied 0500 folder, Tynn #1143) is opened first, or nothing in it could go.
    if (!WIN && (s.mode & 0o700) !== 0o700) await chmod(path, (s.mode & 0o7777) | 0o700).catch(() => {});
    const names = await readdir(path);
    for (let i = 0; i < names.length; i += atOnce) await Promise.all(names.slice(i, i + atOnce).map((name) => removeTreeNoFollow(join(path, name), atOnce)));
    try {
        await rmdir(path);
    } catch (error) {
        if (code(error) === 'ENOENT') return;
        if (code(error) !== 'EPERM' && code(error) !== 'EACCES') throw error;
        await chmod(path, 0o777);
        await rmdir(path);
    }
}
