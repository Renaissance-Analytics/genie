/**
 * A CLEAN STOP FINISHES THE COPY OF THE MAIL (Tynn #1577). It gave up after 3 s: on a slow disk the copy was not there, and mail that
 * only the copy could bring back was gone. It waits while the copy goes on, gives up on one that stands still, and has a longest time
 * in all, which the launcher's patience with a stopping Genie is above: an update that stops Genie never ends it in the middle.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mintAgentId } from '../src/core/identity.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { MAIL_COPY_AT_STOP_MS, MAIL_COPY_BEGINS_MS, MAIL_COPY_STANDS_MS, type MailCopyStop } from '../src/main/mail-copy.js';
import { heardOf, rmHome, tookSinceHeard, waitsForTheCopy } from './helpers/mail.js';

/** These tests start the worker that copies the mail. */
waitsForTheCopy();

let home: string; let said: string[];
const [a, b] = [mintAgentId(), mintAgentId()];
const at = (name: string): string => join(home, 'runtime', 'inbox', name);
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'mail-1577-')); said = []; });
afterEach(async () => { await rmHome(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

/** The product's own worker, on a disk that behaves as `disk` says. */
const open = (disk: string | ((nth: number) => string) = '', nth = 0): Promise<InboxStore> => InboxStore.open(home, () => '2026-12-26T12:00:00.000Z', () => null, { say: (l) => { said.push(l); }, copy: { quietMs: 3_600_000, longestMs: 3_600_000, startWorker: (source, workerData) => heardOf(new Worker(`${typeof disk === 'string' ? disk : disk(nth += 1)}\n${source}`, { eval: true, workerData: workerData as object })) } });
const WAIT = 'const wait0 = (ms) => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }; const fs0 = require("node:fs");';
/** To say that a file is kept takes this long. */
const slowToKeep = (ms: number): string => `${WAIT} const sync0 = fs0.fsyncSync; fs0.fsyncSync = (fd) => { wait0(${ms}); sync0(fd); };`;
/** Each piece that is written takes this long. */
const slowToWrite = (ms: number): string => `${WAIT} const write0 = fs0.writeSync; fs0.writeSync = (...of) => { wait0(${ms}); return write0(...of); };`;
/** Another program holds the file for this long. */
const heldFor = (ms: number): string => `${WAIT} const from0 = ${Date.now()}, rename0 = fs0.renameSync; fs0.renameSync = (...of) => { if (Date.now() < from0 + ${ms}) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); return rename0(...of); };`;
const send = (on: InboxStore, text: string) => on.send({ from: a as never, to: b as never, text });
const copied = (): string[] => (JSON.parse(readFileSync(at('mail.json'), 'utf8')) as { messages: Array<{ text: string }> }).messages.map((m) => m.text);

describe('a clean stop', () => {
    it('on a disk slower than 3 s: the copy is there, and mail comes back from it when the database is damaged', async () => {
        const store = await open(slowToKeep(3_500));
        await send(store, 'in the copy');
        await store.close();
        expect(existsSync(at('mail.json'))).toBe(true);
        const bytes = readFileSync(at('mail.db'));
        writeFileSync(at('mail.db'), Buffer.concat([Buffer.from('not a database at all'), bytes.subarray(21)]));
        const back = await open();
        expect(back.all().map((m) => m.text)).toEqual(['in the copy']);
        await back.close();
    });

    it('waits for longer than it would for one that stands still, while the copy goes on', async () => {
        const store = await open(slowToWrite(400));
        for (let i = 0; i < 6; i += 1) await send(store, `${i} `.padEnd(1_100_000, 'x'));
        expect((await tookSinceHeard(() => store.close(20_000, 1_500))).since).toBeGreaterThan(1_500);
        expect(copied()).toHaveLength(6);
        expect(said.join()).not.toContain('not ready');
    });

    it('gives up on one that stands still, says so, and leaves the copy before as it was', async () => {
        const first = await open(); await send(first, 'before'); await first.close();
        const store = await open(slowToKeep(20_000)); await send(store, 'after');
        expect((await tookSinceHeard(() => store.close(20_000, 500))).since).toBeLessThan(5_000);
        expect(copied()).toEqual(['before']);
        expect(said.join()).toContain('stood still for 500 ms');
        expect(said.join()).not.toContain('another program');
    });

    it('has a longest time in all, also for one that goes on', async () => {
        const store = await open(slowToWrite(300));
        for (let i = 0; i < 12; i += 1) await send(store, `${i} `.padEnd(1_100_000, 'x'));
        expect((await tookSinceHeard(() => store.close(1_500, 1_000))).since).toBeLessThan(3_000);
        expect(existsSync(at('mail.json'))).toBe(false);
        expect(said.join()).toContain('not ready within 1500 ms');
    });

    it('another program holds the file for longer than one try: it is tried again', async () => {
        const store = await open(heldFor(4_000)); await send(store, 'in the copy');
        await store.close();
        expect(copied()).toEqual(['in the copy']);
    });

    it('it is held all the time: tried for the longest time in all, and the log says that it was held, once', async () => {
        const store = await open(heldFor(3_600_000)); await send(store, 'in the copy');
        const { since } = await tookSinceHeard(() => store.close(5_000, 1_000));
        expect(since).toBeGreaterThan(4_500);
        expect(since).toBeLessThan(8_000);
        expect(existsSync(at('mail.json'))).toBe(false);
        const refused = said.filter((l) => l.includes('EPERM'));
        expect(refused, 'once, not at each try').toHaveLength(1);
        expect(refused[0]).toContain('another program held the file');
        expect(said.join()).not.toMatch(/not ready|stood still/);
    });

    it('it is held, and the next try has not begun when the longest time is over: that is the end all the same', async () => {
        const store = await open((nth) => (nth === 1 ? heldFor(3_600_000) : `${WAIT} wait0(20_000);`)); await send(store, 'in the copy');
        const { since } = await tookSinceHeard(() => store.close(4_000, 1_000));
        expect(since).toBeGreaterThan(3_500);
        expect(since).toBeLessThan(7_000);
        expect(said.join()).toContain('another program held the file');
    });

    it('one that begins late and then stands still is given up as soon as any other', async () => {
        const store = await open(`${WAIT} wait0(2_000); ${slowToKeep(20_000).slice(WAIT.length)}`); await send(store, 'in the copy');
        const { all, since } = await tookSinceHeard(() => store.close(20_000, 1_000));
        expect(all).toBeGreaterThan(2_500);
        // The 2 s before it began are not in it.
        expect(since).toBeLessThan(5_000);
        expect(said.join()).toContain('stood still for 1000 ms');
    });

    it('a stop the system asks for has the longest time from the stop, not from when the copy began', async () => {
        const slow = `${WAIT} wait0(2_500); ${slowToWrite(300).slice(WAIT.length)}`, stop = async (waits: MailCopyStop): Promise<number> => {
            const store = await open(slow);
            for (let i = 0; i < 30; i += 1) await send(store, `${i} `.padEnd(1_100_000, 'x'));
            said = [];
            const { all } = await tookSinceHeard(() => store.close(4_000, 3_000, waits));
            expect(said.join()).toContain('not ready within 4000 ms');
            return all;
        };
        expect(await stop({ fromTheStop: true })).toBeLessThan(5_500);
        expect(await stop({}), 'CONTROL: any other stop').toBeGreaterThan(6_000);
    });

    it('CONTROL: a failure that waiting does not mend is not tried again', async () => {
        const store = await open('const fs0 = require("node:fs"); fs0.fsyncSync = () => { throw Object.assign(new Error("ENOSPC: no space left on device, fsync"), { code: "ENOSPC" }); };');
        await send(store, 'in the copy');
        expect((await tookSinceHeard(() => store.close(20_000, 5_000))).since).toBeLessThan(2_500);
        expect(said.filter((l) => l.includes('ENOSPC'))).toHaveLength(1);
    });
});

describe('an update stops Genie', () => {
    const source = (...path: string[]): string => readFileSync(join(__dirname, '..', ...path), 'utf8');
    it('the longest the copy may take is well below what the launcher gives a step that does not move', () => {
        const stall = Number(/DEFAULT: StopBounds = StopBounds [{] stall: Duration::from_secs[(]([0-9]+)[)]/.exec(source('native', 'launcher', 'src', 'host.rs'))?.[1]) * 1_000;
        expect(stall).toBeGreaterThan(0);
        expect(MAIL_COPY_STANDS_MS).toBeLessThan(MAIL_COPY_AT_STOP_MS);
        expect(MAIL_COPY_AT_STOP_MS + 10_000).toBeLessThanOrEqual(stall);
    });
    it('with everything else a stop waits for at the longest, the host is gone within what an update gives it', () => {
        const gone = Number(/HOST_GONE: Duration = Duration::from_secs[(]([0-9]+)[)]/.exec(source('native', 'launcher', 'src', 'host.rs'))?.[1]) * 1_000;
        const host = source('src', 'main', 'genie-host.ts'), of = (name: string): number => Number(new RegExp(`const ${name} = ([0-9_]+);`).exec(host)?.[1]?.replaceAll('_', ''));
        // The agents and the readings of accounts side by side, then a tool being replaced (30 s, in the shutdown itself), this copy, and the saves.
        const longest = of('QUIT_READING_MS') + 30_000 + MAIL_COPY_BEGINS_MS + MAIL_COPY_AT_STOP_MS + of('SAVES_ON_STOP_MS');
        expect(longest).toBeGreaterThan(MAIL_COPY_AT_STOP_MS);
        expect(longest).toBeLessThan(gone);
    });
    it('it is a step of its own, so that time is counted from where it begins', () => {
        const host = source('src', 'main', 'genie-host.ts'), close = host.indexOf('await own.inbox.close(');
        expect(close).toBeGreaterThan(0);
        expect([...host.slice(0, close).matchAll(/stopping[.]step[(]'([a-z ]+)'/g)].at(-1)![1]).toBe('mail');
    });
});
