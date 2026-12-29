import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { besideTheDisk, disk, READ_LIMIT_MS, readLimitInRealTime, slowDisk } from './helpers/disk-and-clock.js';

/** What the tests with a faked clock and a real disk wait with (Tynn #1480). */
const step = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); await new Promise((r) => { setImmediate(r); }); };

describe('a faked clock beside a real disk', { timeout: 60_000 }, () => {
    afterEach(() => { vi.useRealTimers(); });

    it('a wait that begins after the clock went its 20 s ahead still ends', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let looks = 0, over = false;
        await besideTheDisk(step, () => { if ((looks += 1) === 420) setTimeout(() => { over = true; }, 1_000); return over; }, 40_000);
        expect(over).toBe(true);
    });

    it('what never comes is waited for no longer than it says', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const began = Date.now();
        await besideTheDisk(step, () => false, 300);
        expect(Date.now() - began).toBeGreaterThanOrEqual(300);
    });

    it('a computer that stands still in the middle of a wait does not use it up', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        let looks = 0;
        const stands = (ms: number) => { for (const end = performance.now() + ms; performance.now() < end;); };
        await besideTheDisk(step, () => { if ((looks += 1) === 5) stands(900); return looks > 12; }, 600);
        expect(looks).toBe(13);
    });

    it('the limit of a read does not go with the clock, every other wait does', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        const fired: string[] = [];
        const stop = readLimitInRealTime(READ_LIMIT_MS, () => { fired.push('read'); });
        readLimitInRealTime(60_000, () => { fired.push('other'); });
        await step(120_000);
        stop();
        expect(fired).toEqual(['other']);
    });

    it('a slow disk is slow for whoever asks, and as before after it', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-slow-disk-')), file = join(dir, 'a.txt');
        const slow = slowDisk(40);
        try {
            const began = performance.now();
            await writeFile(file, 'kept');
            expect(await readFile(file, 'utf8')).toBe('kept');
            expect([slow.calls(), performance.now() - began >= 70]).toEqual([2, true]);
        } finally { slow.end(); }
        await readFile(file, 'utf8');
        expect(slow.calls()).toBe(2);
        await disk();
        await rm(dir, { recursive: true, force: true });
    });
});
