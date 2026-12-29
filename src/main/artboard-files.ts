import { createHash } from 'node:crypto';
import { constants, type BigIntStats } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { BOARD_DIR, BOARD_INDEX, mimeFor, versionsOf, wantsVerdict, type BoardPost, type TrailEntry } from '../core/artboard.js';
import { BLOB_READ_BYTES, type BlobSource } from '../core/local-blobs.js';
import { boardPosts } from './artboard-index.js';
import { beginArtboardBuildTiming } from './artboard-build-timing.js';
import { LeftAlone, readPersonsFile } from './persons-file.js';

interface ArtifactHandle {
    stat(options: { bigint: true }): Promise<BigIntStats>;
    read(buffer: Buffer, offset: number, length: number, position: number): Promise<{ bytesRead: number }>;
    close(): Promise<void>;
}
interface ArtifactIo {
    readFile(path: string): Promise<string>;
    lstat(path: string, options: { bigint: true }): Promise<BigIntStats>;
    realpath(path: string): Promise<string>;
    open(path: string, flags: number): Promise<ArtifactHandle>;
}
export interface ArtboardArtifact {
    size: number | null; type: string; error?: string;
    open(options?: { signal?: AbortSignal }): Promise<BlobSource>;
}
/** One VERSION of an item (Tynn #739): the newest carries the verdict, pin and trail; `version`/`versionCount` only when there is more than one. */
export interface ArtboardFilePost extends Omit<BoardPost, 'file' | 'agentId' | 'askVerdict' | 'versions' | 'trail' | 'agentName'> { askVerdict: boolean; artifact: ArtboardArtifact; version?: number; versionCount?: number; poster?: string; trail?: TrailEntry[] }
export interface ArtboardFilesBoard { posts: ArtboardFilePost[]; error?: string }
const IO: ArtifactIo = { readFile: async path => (await readPersonsFile(path)).text ?? '', lstat: (path, options) => lstat(path, options), realpath, open };
/** This machine's clock, and a wait on it. */
interface ArtifactClock { now(): number; wait(ms: number): Promise<void> }
const CLOCK: ArtifactClock = { now: () => Date.now(), wait: ms => new Promise(done => { setTimeout(done, ms); }) };
const version = (stat: BigIntStats) => [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(':');
const changed = () => new Error('The ArtBoard artifact changed since the board was listed; refresh the board.');
const inspectionError = (error: unknown): string => {
    const code = (error as NodeJS.ErrnoException | null)?.code;
    return code === 'ENOENT' ? 'The artifact file is missing from the board.'
        : `The ArtBoard artifact could not be inspected${typeof code === 'string' && /^[A-Z0-9_]{1,40}$/.test(code) ? ` (${code})` : ''}.`;
};

/**
 * A FILE'S NUMBERS TELL ITS VERSIONS APART ONLY ONCE THE CLOCK HAS MOVED PAST ITS TIMES (Tynn #1487). Measured on Windows: two writes of
 * one size up to 6.7 ms apart left dev, ino, size and both times the same, for good, and while a file was written without pause its
 * time stood still for about 16 ms (67 ms at most, on a busy machine). So a file is taken to be settled when its newest time is SETTLED_MS old at the moment it is
 * looked at: several of those steps, since a machine with a slower one was not measured. Every later write then has another time.
 *
 * Not known from here: a file system that keeps coarser times. One whose newest time is a whole second is taken for such a one and
 * must be COARSE_MS old (FAT is documented with 2 s; not measured). The clock of a network drive that is behind this machine's is not
 * noticed. What is read from an open artifact does not rest on this: each piece is compared with what was hashed.
 */
const SETTLED_MS = 100, COARSE_MS = 2_100;
/** All the waiting for one file, however often it is written meanwhile. */
const WAIT_MS = 500;
const NS = 1_000_000n;
/** From when the clock is past the file's times. */
const settledFrom = (stat: BigIntStats): number => {
    const newest = stat.mtimeNs > stat.ctimeNs ? stat.mtimeNs : stat.ctimeNs;
    return Number(newest / NS) + 1 + (newest % (1_000n * NS) === 0n ? COARSE_MS : SETTLED_MS);
};
/**
 * The file as it is looked at AFTER the clock passed its times; what was seen before a wait is never given out. `sure: false` when that
 * does not come within WAIT_MS (a time in the future, or written again and again): the same numbers then say nothing.
 */
async function settled<T extends { stat?: BigIntStats | undefined }>(look: () => Promise<T>, clock: ArtifactClock): Promise<T & { sure: boolean }> {
    for (let left = WAIT_MS; ;) {
        const at = clock.now(), seen = await look();
        const wait = seen.stat ? settledFrom(seen.stat) - at : 0;
        if (wait <= 0) return { ...seen, sure: true };
        if (wait > left) return { ...seen, sure: false };
        left -= wait;
        await clock.wait(wait);
    }
}

/** Listing reads only the index and filesystem metadata. Artifact bytes and hashes wait for blob.open. */
export async function readArtboardFiles(root: string, io: ArtifactIo = IO, clock: ArtifactClock = CLOCK): Promise<ArtboardFilesBoard> {
    const finish = beginArtboardBuildTiming('metadata-build', 'async');
    try {
        const directory = join(root, BOARD_DIR);
        let canonical: string;
        try {
            const stat = await io.lstat(directory, { bigint: true });
            if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('not a regular board directory');
            canonical = await io.realpath(directory);
        } catch (error) { return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? { posts: [] } : { posts: [], error: 'The ArtBoard directory could not be inspected.' }; }
        let posts: BoardPost[];
        try {
            const index = join(directory, BOARD_INDEX), stat = await io.lstat(index, { bigint: true });
            if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('not a regular board index');
            posts = boardPosts(await io.readFile(index));
        } catch (error) {
            if ((error as NodeJS.ErrnoException | null)?.code === 'ENOENT') return { posts: [] };
            return { posts: [], error: error instanceof LeftAlone ? `The ArtBoard’s list .artboard/${error.message}` : 'The ArtBoard’s list could not be inspected.' };
        }
        interface Seen { stat?: BigIntStats | undefined; error?: string | undefined }
        const look = async (path: string): Promise<Seen> => {
            try {
                const stat = await io.lstat(path, { bigint: true });
                if (!stat.isFile() || stat.isSymbolicLink() || relative(path, await io.realpath(path)) !== '') return { error: 'The ArtBoard artifact must be a regular file confined to the board.' };
                if (stat.size < 0n || stat.size > BigInt(Number.MAX_SAFE_INTEGER)) return { error: 'The ArtBoard artifact size cannot be represented safely.' };
                return { stat };
            } catch (failure) { return { error: inspectionError(failure) }; }
        };
        const entries: Array<{ post: BoardPost; revision: ReturnType<typeof versionsOf>[number]; index: number; type: string | undefined; path: string; seen: Seen }> = [];
        const young = new Set<string>();
        for (const post of posts) for (const [index, revision] of versionsOf(post).entries()) {
            const type = mimeFor(revision.kind, revision.file) ?? undefined, path = join(canonical, revision.file), at = clock.now();
            const seen: Seen = type ? await look(path) : { error: 'The ArtBoard image type is not supported.' };
            entries.push({ post, revision, index, type, path, seen });
            if (seen.stat && settledFrom(seen.stat) > at) young.add(path);
        }
        // Written just now: each such file is waited for once, side by side with the others. An older one waits for nothing.
        const waited = new Map(await Promise.all([...young].map(async path => [path, await settled(() => look(path), clock)] as const)));
        const out: ArtboardFilePost[] = [];
        for (const { post, revision, index, type, path, seen } of entries) {
            const versions = versionsOf(post), latest = index === versions.length - 1;
            const { stat, error } = waited.get(path) ?? seen;
            const listed = stat;
            const artifact: ArtboardArtifact = {
                size: listed ? Number(listed.size) : null, type: type ?? 'application/octet-stream', ...(error ? { error } : {}),
                open: async (options = {}) => {
                    if (!listed || error) throw new Error(error ?? 'The ArtBoard artifact metadata is unavailable.');
                    return openArtifact(io, clock, canonical, revision.file, listed, options.signal);
                },
            };
            // One entry per version, the newest last; a one-version post is listed exactly as it always was.
            out.push({ id: post.id, title: revision.title, kind: revision.kind, createdAt: revision.createdAt, askVerdict: wantsVerdict(post), artifact,
                ...(revision.note ? { note: revision.note } : {}),
                ...(revision.agentName ? { poster: revision.agentName } : {}),
                ...(revision.width ? { width: revision.width } : {}), ...(revision.height ? { height: revision.height } : {}),
                ...(versions.length > 1 ? { version: revision.n, versionCount: versions.length } : {}),
                ...(latest && post.review ? { review: post.review } : {}),
                ...(latest && post.pinned ? { pinned: true as const } : {}),
                ...(latest && post.trail && post.trail.length > 0 ? { trail: post.trail } : {}) });
        }
        return { posts: out };
    } finally { finish(); }
}

async function openArtifact(io: ArtifactIo, clock: ArtifactClock, directory: string, name: string, listed: BigIntStats, signal?: AbortSignal): Promise<BlobSource> {
    const finish = beginArtboardBuildTiming('artifact-open', 'async');
    let file: ArtifactHandle | null = null;
    try {
        signal?.throwIfAborted();
        const path = join(directory, name), current = await io.lstat(path, { bigint: true });
        if (!current.isFile() || current.isSymbolicLink() || relative(path, await io.realpath(path)) !== '') throw new Error('The ArtBoard artifact is not confined to the board.');
        if (version(current) !== version(listed)) throw changed();
        file = await io.open(path, constants.O_RDONLY | (process.platform === 'win32' ? 0 : constants.O_NOFOLLOW));
        const held = file;
        const { stat, sure } = await settled(async () => ({ stat: await held.stat({ bigint: true }) }), clock);
        if (!stat.isFile() || version(stat) !== version(listed)) throw changed();
        const size = Number(stat.size);
        /** One piece of the file, whole. Pieces begin at a multiple of BLOB_READ_BYTES. */
        const piece = async (from: number, stop?: () => void): Promise<Buffer> => {
            const bytes = Buffer.alloc(Math.min(BLOB_READ_BYTES, size - from));
            for (let at = 0; at < bytes.length;) {
                stop?.();
                const { bytesRead } = await held.read(bytes, at, bytes.length - at, from + at);
                if (!bytesRead) throw changed(); at += bytesRead;
            }
            return bytes;
        };
        const mark = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
        const hash = createHash('sha256'), marks: string[] = [], stop = () => { signal?.throwIfAborted(); };
        for (let from = 0; from < size; from += BLOB_READ_BYTES) { const bytes = await piece(from, stop); hash.update(bytes); marks.push(mark(bytes)); }
        // Its numbers would not show a write in the middle of that: it is read again, and must be the same.
        if (!sure) for (let from = 0; from < size; from += BLOB_READ_BYTES) if (mark(await piece(from, stop)) !== marks[from / BLOB_READ_BYTES]) throw changed();
        signal?.throwIfAborted(); if (version(await held.stat({ bigint: true })) !== version(stat)) throw changed();
        file = null; let closed = false;
        return {
            size, sha256: hash.digest('hex'),
            read: async (offset, length) => {
                if (closed || signal?.aborted) throw new Error('The ArtBoard artifact source is closed.');
                if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || length > BLOB_READ_BYTES || offset > size || length > size - offset) throw new Error('The ArtBoard artifact range must be within its size and at most 524288 bytes.');
                if (version(await held.stat({ bigint: true })) !== version(stat)) throw changed();
                // What is given out is what was hashed, whatever the file's numbers say.
                const bytes = Buffer.alloc(length);
                for (let from = offset - offset % BLOB_READ_BYTES; from < offset + length; from += BLOB_READ_BYTES) {
                    const whole = await piece(from);
                    if (mark(whole) !== marks[from / BLOB_READ_BYTES]) throw changed();
                    whole.copy(bytes, Math.max(0, from - offset), Math.max(0, offset - from), Math.min(whole.length, offset + length - from));
                }
                if (closed || signal?.aborted) throw new Error('The ArtBoard artifact source closed during its read.');
                if (version(await held.stat({ bigint: true })) !== version(stat)) throw changed(); return bytes;
            },
            close: async () => { if (closed) return; closed = true; await held.close(); },
        };
    } catch (error) {
        if (error instanceof Error && (error.message.startsWith('The ArtBoard') || error.name === 'AbortError')) throw error;
        throw new Error(inspectionError(error));
    } finally { try { await file?.close(); } finally { finish(); } }
}
