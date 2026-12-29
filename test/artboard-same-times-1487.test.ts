import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { BLOB_READ_BYTES } from '../src/core/local-blobs.js';
import { readArtboardFiles } from '../src/main/artboard-files.js';

/**
 * TWO WRITES THE FILE'S NUMBERS DO NOT TELL APART (Tynn #1487). On Windows two writes of one size a moment apart leave dev, ino, size
 * and both times the same, so the ArtBoard gave out an edited file as the one it had listed. Here the disk and the clock are given: a
 * file's time is the clock's, in steps of 16 ms, so every system shows it, each time.
 */
const ROOT = join('/', 'w'), BOARD = join(ROOT, '.artboard'), STEP = 16, NS = 1_000_000n, KB = 1024;
interface OnDisk { bytes: Buffer; time: bigint; ino: bigint }
let now: number, disk: Map<string, OnDisk>, waits: number[], waiting: number, most: number, onWait: (n: number) => void, onRead: (name: string, at: number) => void;
const stepped = () => BigInt(Math.floor(now / STEP) * STEP) * NS + 123n;
const write = (name: string, bytes: Buffer, time = stepped()) => { disk.set(name, { bytes, time, ino: disk.get(name)?.ino ?? BigInt(disk.size + 1) }); };
const fill = (n: number, size = 40) => Buffer.alloc(size, n);
const hash = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const stat = (kind: 'file' | 'dir', f: OnDisk) => ({ dev: 1n, ino: f.ino, size: BigInt(f.bytes.length), mtimeNs: f.time, ctimeNs: f.time, isFile: () => kind === 'file', isDirectory: () => kind === 'dir', isSymbolicLink: () => false }) as unknown as BigIntStats;
const at = (path: string): OnDisk => { const f = disk.get(path.slice(BOARD.length + 1)); if (!f) throw Object.assign(new Error('gone'), { code: 'ENOENT' }); return f; };
const io = {
    readFile: async (path: string) => at(path).bytes.toString('utf8'),
    lstat: async (path: string) => (path === BOARD ? stat('dir', { bytes: Buffer.alloc(0), time: 1n, ino: 999n }) : stat('file', at(path))),
    realpath: async (path: string) => path,
    open: async (path: string) => ({
        stat: async () => stat('file', at(path)),
        read: async (to: Buffer, offset: number, length: number, position: number) => { onRead(path.slice(BOARD.length + 1), position); return { bytesRead: at(path).bytes.copy(to, offset, position, position + length) }; },
        close: async () => {},
    }),
};
const clock = {
    now: () => now,
    wait: async (ms: number) => { const end = now + ms; waits.push(ms); waiting++; most = Math.max(most, waiting); await Promise.resolve(); waiting--; now = Math.max(now, end); onWait(waits.length); },
};
/** A board of these images, its own list written long ago. */
function board(names: string[]): void {
    write('index.json', Buffer.from(JSON.stringify({ posts: names.map((file, i) => ({ id: `p${i}`, title: `Post ${i}`, kind: 'image', file, createdAt: '2026-11-06T00:00:00Z', askVerdict: false })) })), 5n);
}
const list = () => readArtboardFiles(ROOT, io, clock);
const one = async () => (await list()).posts[0]!.artifact;
beforeEach(() => { now = 1_700_000_000_003; disk = new Map(); waits = []; waiting = 0; most = 0; onWait = () => {}; onRead = () => {}; board(['a.png']); });
const later = (ms: number) => { now += ms; };

describe('an edit that leaves size and times as they were', () => {
    it('right after the board was listed: the open is refused, it is not given out as the listed one', async () => {
        write('a.png', fill(37));
        const artifact = await one();
        write('a.png', fill(38));
        await expect(artifact.open()).rejects.toThrow(/changed since the board was listed/);
    });

    it('CONTROL: these two writes do leave the same numbers', () => {
        write('a.png', fill(37)); const first = disk.get('a.png')!.time;
        later(3); write('a.png', fill(38));
        expect(disk.get('a.png')!.time).toBe(first);
    });

    it('CONTROL: with no edit it opens, and gives every byte', async () => {
        const bytes = Buffer.from(Array.from({ length: BLOB_READ_BYTES + 700 }, (_, i) => i % 251));
        write('a.png', bytes);
        const source = await (await one()).open();
        expect(source).toMatchObject({ size: bytes.length, sha256: hash(bytes) });
        for (const [offset, length] of [[0, BLOB_READ_BYTES], [BLOB_READ_BYTES, 700], [BLOB_READ_BYTES - 5, 10], [3, 9], [bytes.length, 0], [700, BLOB_READ_BYTES]] as const)
            expect(Buffer.from(await source.read(offset, length)).equals(bytes.subarray(offset, offset + length)), `${offset}+${length}`).toBe(true);
    });

    it('after it was opened, with the very same numbers: nothing is given out under the old hash', async () => {
        write('a.png', fill(37, BLOB_READ_BYTES + 700));
        const source = await (await one()).open(), was = disk.get('a.png')!.time, bytes = fill(37, BLOB_READ_BYTES + 700);
        bytes[BLOB_READ_BYTES + 9] = 38;
        write('a.png', bytes, was);
        expect(Buffer.from(await source.read(0, 64)).equals(fill(37, 64))).toBe(true);
        await expect(source.read(BLOB_READ_BYTES, 64)).rejects.toThrow(/changed/);
    });

    it('while the list waits: what is listed is the file after it, and the wait begins again', async () => {
        write('a.png', fill(37));
        onWait = (n) => { if (n === 1) write('a.png', fill(38, 60)); };
        const artifact = await one();
        expect(artifact.size).toBe(60);
        expect(waits).toHaveLength(2);
        expect((await artifact.open()).sha256).toBe(hash(fill(38, 60)));
    });

    it('deleted while the list waits: it is listed as missing', async () => {
        write('a.png', fill(37));
        onWait = () => { disk.delete('a.png'); };
        expect(await one()).toMatchObject({ size: null, error: expect.stringContaining('missing') });
    });
});

describe('what is waited for', () => {
    it('nothing, for a board of a hundred older files', async () => {
        const names = Array.from({ length: 100 }, (_, i) => `f${i}.png`);
        for (const n of names) write(n, fill(1));
        board(names); later(200);
        expect((await list()).posts).toHaveLength(100);
        expect(waits).toEqual([]);
    });

    it('each file written just now once, all of them side by side', async () => {
        const names = Array.from({ length: 100 }, (_, i) => `f${i}.png`);
        for (const n of names) write(n, fill(1));
        later(200);
        for (const n of ['f3.png', 'f50.png', 'f99.png']) write(n, fill(2));
        board([...names, 'f3.png']);
        expect((await list()).posts).toHaveLength(101);
        expect(waits).toHaveLength(3);
        expect(most).toBe(3);
    });

    it('nothing more to open one that was listed so', async () => {
        write('a.png', fill(37));
        const artifact = await one(), before = waits.length;
        expect(before).toBe(1);
        await artifact.open();
        expect(waits).toHaveLength(before);
    });
});

describe('a file whose times never settle', () => {
    const FUTURE = () => BigInt(now + 3_600_000) * NS + 7n;
    it('dated an hour ahead: listed and opened without a wait, and read twice', async () => {
        write('a.png', fill(37), FUTURE());
        const reads: number[] = []; onRead = (_n, position) => { reads.push(position); };
        const source = await (await one()).open();
        expect(source.sha256).toBe(hash(fill(37)));
        expect(reads).toEqual([0, 0]);
        expect(waits).toEqual([]);
    });

    it('CONTROL: an ordinary one is read once', async () => {
        write('a.png', fill(37)); later(200);
        const reads: number[] = []; onRead = (_n, position) => { reads.push(position); };
        await (await one()).open();
        expect(reads).toEqual([0]);
    });

    it('dated ahead and written while it is opened: refused, not given out half old and half new', async () => {
        const size = 2 * BLOB_READ_BYTES, time = FUTURE();
        write('a.png', fill(37, size), time);
        const artifact = await one();
        let reads = 0; onRead = () => { if (++reads === 2) write('a.png', fill(38, size), time); };
        await expect(artifact.open()).rejects.toThrow(/changed/);
    });

    it('written again and again: the list waits half a second in all, no more', async () => {
        write('a.png', fill(37));
        onWait = (n) => { write('a.png', fill(n)); };
        expect((await one()).size).toBe(40);
        expect(waits.length).toBeGreaterThan(1);
        expect(waits.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(500);
    });

    it('the clock is set back an hour while the list waits: it ends', async () => {
        write('a.png', fill(37));
        onWait = (n) => { if (n === 1) now -= 3_600_000; };
        expect((await one()).size).toBe(40);
        expect(waits).toHaveLength(1);
    });

    it('a time in whole seconds may be one of a disk that keeps no finer: not trusted for two seconds, and not waited for', async () => {
        const second = BigInt(Math.floor(now / 1000)) * 1000n * NS;
        write('a.png', fill(37, 4 * KB), second); later(1_500);
        const reads: number[] = []; onRead = (_n, position) => { reads.push(position); };
        await (await one()).open();
        expect([reads.length, waits.length]).toEqual([2, 0]);
        later(2_000);
        await (await one()).open();
        expect([reads.length, waits.length]).toEqual([3, 0]);
    });
});
