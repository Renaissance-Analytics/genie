import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { hostDirectory } from '../src/core/host-directory.js';
import { EXIT_NO_ROOM, noRoom } from '../src/core/no-room.js';
import { noRoomFor } from '../src/main/disk-room.js';
import { CLEAN_EXIT_FILE, SAFE_MODE_FILE } from '../src/core/safe-mode.js';
import { SafeMode } from '../src/main/safe-mode-host.js';

/*
 * A START THE DISK DID NOT LET THROUGH IS NO CRASH (Tynn #1852). genie-host keeps the clean end of the host before it until it serves;
 * one that ended before that took it along, so after a full disk the next start was in safe mode and nothing came back by itself.
 * Such a start now leaves everything as it found it: the next one decides as if it had not been.
 */
const disk = vi.hoisted(() => ({ full: false, code: 'ENOSPC', held: (_from: string, _to: string): boolean => false }));
vi.mock('node:fs', async (original) => {
    const real = await original<typeof import('node:fs')>();
    return { ...real,
        renameSync: (...args: Parameters<typeof real.renameSync>) => { if (disk.held(String(args[0]), String(args[1]))) throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' }); real.renameSync(...args); },
        writeFileSync: (...args: Parameters<typeof real.writeFileSync>) => { if (disk.full) throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' }); real.writeFileSync(...args); },
        writeSync: ((...args: Parameters<typeof real.writeSync>) => { if (disk.full) throw Object.assign(new Error(disk.code), { code: disk.code }); return real.writeSync(...args); }) as typeof real.writeSync };
});
const dirs: string[] = [];
afterEach(() => { disk.full = false; disk.held = () => false; disk.code = 'ENOSPC'; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const T0 = Date.UTC(2027, 0, 1, 9, 0, 0);
const BUILD = '2027.1.1-1', BEFORE = '2026.12.31-1';
const boot = (dir: string, at: number, pid: number, more: { build?: string; unattended?: boolean } = {}) => SafeMode.open(dir, { now: () => at, pid, untilServed: more.build ?? BUILD, ...(more.unattended ? { unattended: true } : {}) });
const fresh = (): string => { const dir = mkdtempSync(join(tmpdir(), 'full-disk-')); dirs.push(dir); return dir; };
const text = (dir: string, name: string): string | null => { try { return readFileSync(join(dir, name), 'utf8'); } catch { return null; } };
/** A host that served and had two agents; `clean`: it was stopped, else it was killed. */
function ran(clean: boolean, unattended = false): string {
    const dir = fresh(), host = boot(dir, T0, 1, { unattended });
    host.served();
    host.beat(['a', 'b'], ['a']);
    if (clean) host.writeCleanExit('a window asked');
    return dir;
}
/** One start that ended because nothing could be written. */
const noRoomAt = (dir: string, at: number, pid: number, more: { unattended?: boolean } = {}) => { const host = boot(dir, at, pid, more); host.neverBegan(); host.endedBeforeServing(); return host; };

describe('once there is room, the next start is an ordinary one', () => {
    it.each([1, 3])('after a clean end and %i starts that found no room', (times) => {
        const dir = ran(true);
        for (let n = 0; n < times; n += 1) noRoomAt(dir, T0 + 60_000 * (n + 1), 2 + n);
        expect(boot(dir, T0 + 600_000, 9).view()).toMatchObject({ active: false, crashLoop: false });
    });
    it('the files are as that start found them, and nothing of its own is left', () => {
        const dir = ran(true), was = [text(dir, CLEAN_EXIT_FILE), text(dir, SAFE_MODE_FILE)], names = readdirSync(dir).sort();
        noRoomAt(dir, T0 + 60_000, 2);
        expect([text(dir, CLEAN_EXIT_FILE), text(dir, SAFE_MODE_FILE)]).toEqual(was);
        expect(readdirSync(dir).sort()).toEqual(names);
    });
    it('the very first start of Genie on a full disk, too', () => {
        const dir = fresh();
        noRoomAt(dir, T0, 1);
        expect(boot(dir, T0 + 60_000, 2).active()).toBe(false);
    });
    it('where the disk was so full that the start could not even sign the clean end', () => {
        const dir = ran(true), was = text(dir, CLEAN_EXIT_FILE);
        disk.full = true;
        noRoomAt(dir, T0 + 60_000, 2);
        disk.full = false;
        expect(text(dir, CLEAN_EXIT_FILE)).toBe(was);
        expect(boot(dir, T0 + 120_000, 3).active()).toBe(false);
    });
    it('a cloud workstation behaves the same: the agents that ran are still named, and no end is counted', () => {
        const dir = ran(false, true);
        for (let n = 0; n < 3; n += 1) noRoomAt(dir, T0 + 60_000 * (n + 1), 2 + n, { unattended: true });
        const next = boot(dir, T0 + 600_000, 9, { unattended: true });
        expect(next.view().active).toBe(false);
        expect(next.comingBack()).toEqual({ running: ['a', 'b'], midTurn: ['a'] });
    });
});

describe('what was there is never lost because the new one could not take its place', () => {
    const newOne = (name: string) => (from: string, to: string) => from.endsWith('.tmp') && to.endsWith(name);
    it('the record of crashes: it is there again, and two more crashes are still a loop', () => {
        const dir = ran(true);
        boot(dir, T0 + 60_000, 2).served();
        const was = text(dir, SAFE_MODE_FILE);
        expect(was).not.toBeNull();
        disk.held = newOne(SAFE_MODE_FILE);
        const host = boot(dir, T0 + 90_000, 3);
        expect(text(dir, SAFE_MODE_FILE)).toBe(was);
        host.served();
        expect(text(dir, SAFE_MODE_FILE)).toBe(was);
        expect(readdirSync(dir).filter((n) => /[.](before|tmp)$/.test(n))).toEqual([]);
        disk.held = () => false;
        expect(boot(dir, T0 + 120_000, 4).active()).toBe(true);
    });
    it('the clean end: a start that then finds no room still leaves it for the next', () => {
        const dir = ran(true), was = text(dir, CLEAN_EXIT_FILE);
        disk.held = newOne(CLEAN_EXIT_FILE);
        const host = boot(dir, T0 + 60_000, 2);
        expect(text(dir, CLEAN_EXIT_FILE)).toBe(was);
        host.neverBegan(); host.endedBeforeServing();
        disk.held = () => false;
        expect(boot(dir, T0 + 120_000, 3).active()).toBe(false);
    });
    it('one that cannot even be put aside stays in its place', () => {
        const dir = ran(true), was = text(dir, SAFE_MODE_FILE);
        disk.held = (from, to) => from.endsWith(SAFE_MODE_FILE) || to.endsWith(SAFE_MODE_FILE);
        boot(dir, T0 + 60_000, 2).served();
        expect(text(dir, SAFE_MODE_FILE)).toBe(was);
    });
});

describe('a crash is still a crash', () => {
    it('Genie was killed, then the disk was full: safe mode, for that one crash and no loop', () => {
        const dir = ran(false);
        noRoomAt(dir, T0 + 60_000, 2);
        noRoomAt(dir, T0 + 90_000, 3);
        expect(boot(dir, T0 + 120_000, 4).view()).toMatchObject({ active: true, crashLoop: false, agents: ['a', 'b'] });
    });
    it('one that ended for another reason before it served: safe mode', () => {
        const dir = ran(true);
        boot(dir, T0 + 60_000, 2).endedBeforeServing();
        expect(boot(dir, T0 + 120_000, 3).active()).toBe(true);
    });
    it('a start without room between two crashes within ten minutes: the loop is still seen', () => {
        const dir = ran(true);
        boot(dir, T0 + 60_000, 2).endedBeforeServing();
        noRoomAt(dir, T0 + 90_000, 3);
        boot(dir, T0 + 120_000, 4).endedBeforeServing();
        expect(boot(dir, T0 + 180_000, 5).view()).toMatchObject({ active: true, crashLoop: true });
    });
    it('once it serves there is nothing to go back to: what ends it then is a crash, and nothing is kept beside', () => {
        const dir = ran(true), host = boot(dir, T0 + 60_000, 2);
        host.served();
        host.neverBegan();
        expect(readdirSync(dir).filter((n) => n.includes('.before'))).toEqual([]);
        expect(existsSync(join(dir, CLEAN_EXIT_FILE))).toBe(false);
        expect(boot(dir, T0 + 120_000, 3).active()).toBe(true);
    });
    it('killed while it started: what it had put aside is never taken for its own by the next', () => {
        const dir = ran(true);
        boot(dir, T0 + 60_000, 2);
        const next = boot(dir, T0 + 120_000, 3);
        expect(next.active()).toBe(true);
        next.neverBegan();
        // As `next` found it: a start of this build that was killed.
        expect(boot(dir, T0 + 180_000, 4).active()).toBe(true);
    });
    it('killed while it started, and then no room: the build before it still finds its own clean end', () => {
        const dir = ran(true);
        boot(dir, T0 + 60_000, 2);
        noRoomAt(dir, T0 + 90_000, 3);
        expect(boot(dir, T0 + 120_000, 4, { build: BEFORE }).active()).toBe(false);
    });
    it('another build, started after one that found no room, reads the clean end as it always did', () => {
        const dir = ran(true);
        noRoomAt(dir, T0 + 60_000, 2);
        expect(boot(dir, T0 + 120_000, 3, { build: BEFORE }).active()).toBe(false);
    });
});

describe('what says that there is no room', () => {
    const coded = (code: string, message = 'write') => Object.assign(new Error(message), { code });
    it.each([
        [coded('ENOSPC'), 'full'], [coded('EDQUOT'), 'full'], [coded('EROFS'), 'read-only'],
        [Object.assign(new Error('database or disk is full'), { code: 'ERR_SQLITE_ERROR', errcode: 13 }), 'full'],
        [new Error('the roster could not be saved', { cause: coded('ENOSPC') }), 'full'],
        [new AggregateError([new Error('x'), coded('ENOSPC')], 'two failed'), 'full'],
        [new Error('the token could not be saved: ENOSPC: no space left on device, write'), 'full'],
    ])('%s', (error, kind) => { expect(noRoom(error)).toBe(kind); });
    it.each([[new TypeError('x is not a function')], [coded('EACCES')], [coded('EPERM')], [coded('EIO')], [new Error('ENOSPCE')], ['ENOSPC'], [null], [undefined]])('not %s', (error) => { expect(noRoom(error)).toBeNull(); });
    // Windows: SQLite's shared file cannot grow on a full disk, and it says this.
    const sqlite = Object.assign(new Error('disk I/O error'), { code: 'ERR_SQLITE_ERROR', errcode: 4874 });
    it('where SQLite says no more than that it could not write, the disk itself is asked', () => {
        const dir = fresh();
        expect(noRoom(sqlite)).toBeNull();
        expect(noRoomFor(sqlite, dir)).toBeNull();
        disk.full = true;
        expect(noRoomFor(sqlite, dir)).toBe('full');
        expect(noRoomFor(new Error('the knowledge could not be opened', { cause: new Error('disk I/O error') }), dir)).toBe('full');
        // Any other end of a start is a crash, on a full disk too; and so is a disk that fails.
        expect(noRoomFor(new TypeError('x is not a function'), dir)).toBeNull();
        disk.code = 'EIO';
        expect(noRoomFor(sqlite, dir)).toBeNull();
        expect(readdirSync(dir)).toEqual([]);
    });
    it('an error that is its own cause ends', () => { const e = new Error('round') as Error & { cause?: unknown }; e.cause = e; expect(noRoom(e)).toBeNull(); });
});

describe('genie-host', () => {
    const host = readFileSync(resolve('src/main/genie-host.ts'), 'utf8');
    it('serves only once its record is on the disk: until then a full disk is no crash', () => {
        const record = host.indexOf('await writeTextPrivate(recordFile, JSON.stringify(record));');
        expect(record).toBeGreaterThan(0);
        expect(host.indexOf('safeMode.served();')).toBeGreaterThan(record);
        expect(host.split('safeMode.served();')).toHaveLength(2);
    });
    it('the launcher knows its exit codes', () => {
        const rust = readFileSync(resolve('native/launcher/src/host.rs'), 'utf8');
        expect(rust).toContain(`const EXIT_DISK_FULL: i32 = ${EXIT_NO_ROOM.full};`);
        expect(rust).toContain(`const EXIT_DISK_READ_ONLY: i32 = ${EXIT_NO_ROOM['read-only']};`);
    });
});

describe('the hosts window', () => {
    const row = (reason: string, launcher = true) => hostDirectory({ profile: 'both', local: { kind: 'failed', reason }, paired: [], launcher }).hosts[0]!;
    const FULL = 'The disk D: is full, so Genie could not start. Make some room on it, then start Genie again.';
    it('says in the row which disk is full, and offers Start again, as that is what helps', () => {
        expect(row(FULL)).toMatchObject({ state: 'failed', dot: 'red', detail: 'The disk D: is full.', action: { kind: 'start', label: 'Start' } });
        expect(row(FULL.replace('is full', 'cannot be written')).detail).toBe('The disk D: cannot be written.');
    });
    it('with no launcher to start it, the log as before; and another failure is as it was', () => {
        expect(row(FULL, false).action).toMatchObject({ kind: 'open-log' });
        expect(row('The new host exited before it answered.')).toMatchObject({ detail: 'The new host exited before it answered.', action: { kind: 'open-log' } });
    });
});
