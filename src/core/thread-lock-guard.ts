import { randomBytes } from 'node:crypto';
import { realpath as realpathOf } from 'node:fs';
import { lstat, readdir, readFile, readlink, realpath, rename, rmdir, statfs } from 'node:fs/promises';
import { uptime } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * A LOCK NOBODY HOLDS ANY MORE (Tynn #1251). prism-harness locks a chat's file with a folder, `<chat>.json.lock`, holding one file about
 * its owner. A Genie that is killed, or a computer that restarts, leaves it there. The harness takes one back only from a dead process
 * of exactly the same boot; one of an earlier boot stays held for ever, and nothing the chat says is saved again. On Windows two readings
 * of one boot's id also differ by seconds, so there even a dead process of this boot can stay an owner.
 *
 * This file clears such a lock, ONLY when its owner is provably gone, by moving the whole folder aside under another name. A live owner
 * may hold a lock for as long as it likes: how old a lock is, and its own `expires_at`, prove nothing and are never read.
 *
 * NO RACE. The owner's file is renamed first, inside the folder. Its name has the owner's own number in it, so the rename fails when the
 * lock has gone, or has become somebody else's, since it was looked at; and only one process can do it. From then on the folder is not
 * empty and names no owner: the harness neither takes nor removes it, and this process alone moves it aside. Where the harness takes a
 * lock back itself, one of the two is first and the other finds nothing to do.
 */
export type LockHeldWhy = 'alive' | 'shared' | 'unknown';
export type LockVerdict =
    | { readonly state: 'free' }
    /** `entry`: the file in it that is claimed first; `null` = the folder is empty. */
    | { readonly state: 'gone'; readonly entry: string | null; readonly why: string }
    | { readonly state: 'held'; readonly why: LockHeldWhy; readonly entry: string | null; readonly pid: number | null; readonly takenAt: number | null };

/** This computer, as a lock's owner is compared with it. */
export interface LockHere {
    readonly platform: NodeJS.Platform;
    /** Linux: this boot's own id. `null` elsewhere, or not read. */
    readonly boot: string | null;
    /** Windows: when this boot began, epoch ms. `null` elsewhere. */
    readonly bootedAt: number | null;
    /** Which processes this one can see, as the harness writes it. `null` = not known. */
    readonly processes: string | null;
    /** The folder is on a disk of this computer, and nothing known keeps it the same as a folder on another one. */
    readonly local: boolean;
    pidIsDead(pid: number): boolean;
}

/** Two readings of one Windows boot differ by seconds (about 10 were measured), and more when the clock is set right. */
export const BOOT_DRIFT_MS = 2 * 60_000;
/** .NET's ticks at 1970: Windows' boot id is a count of 100 ns since the year 1. */
const TICKS_AT_1970_MS = 62_135_596_800_000;
const OWNER = /^owner-([0-9a-f]{32})\.json$/;
/** An owner's file as {@link setLockAside} claims it: whose it was, then the process that moves it, and which processes that one sees. */
const CLAIM = /^gone-([0-9a-f]{32})-(\d{1,10})-(\d{1,20})\.json$/;
const OWNER_MAX_BYTES = 4096;
const LOCK_FOLDER = /^[0-9a-f]{32}\.json\.lock$/;

const code = (error: unknown): string | undefined => (error as NodeJS.ErrnoException | null)?.code;

function pidIsDead(pid: number): boolean {
    try { process.kill(pid, 0); return false; } catch (error) { return code(error) === 'ESRCH'; }
}

/**
 * Linux disks that only one computer has mounted at a time. A network, shared or virtual file system is not here, and neither is one
 * this list does not know: its lock then stays, and the chat says so.
 */
const LINUX_DISKS = new Set([0xef53, 0x9123683e, 0x58465342, 0xf2f52010, 0x2fc12fc1, 0xca451a4e, 0x01021994]);
/** Folders a sync program keeps the same on several computers, by their usual names and by what those programs leave in them. */
const SYNCED_NAME = /^(?:onedrive|dropbox|google ?drive|my drive|icloud ?drive|mobile documents|cloudstorage|nextcloud|owncloud|pcloud|megasync|syncthing)\b/i;
const SYNCED_MARKS = ['.stfolder', '.dropbox', '.dropbox.cache'];

/** Whether a folder is on this computer's own disk and in no synced folder. What cannot be told is `false`. */
export async function onOwnDisk(dir: string, platform: NodeJS.Platform = process.platform): Promise<boolean> {
    try {
        const real = await realpath(dir);
        const native = platform === 'win32' ? (await nativeRealpath(real)).replace(/^\\\\\?\\(?!UNC\\)/i, '') : real;
        // A drive letter that is a network share reads as the share (`\\server\share`) here.
        if (platform === 'win32' && !/^[a-z]:\\/i.test(native)) return false;
        if (platform === 'linux' && !LINUX_DISKS.has((await statfs(real)).type)) return false;
        if (platform !== 'win32' && platform !== 'linux') return false;
        for (let at = native; ; at = dirname(at)) {
            if (at.split(/[\\/]/).some((part) => SYNCED_NAME.test(part))) return false;
            for (const mark of SYNCED_MARKS) if (await lstat(join(at, mark)).then(() => true, () => false)) return false;
            if (dirname(at) === at) return true;
        }
    } catch { return false; }
}

function nativeRealpath(path: string): Promise<string> {
    return new Promise((resolve, reject) => { realpathOf.native(path, (error, found) => { if (error) reject(error); else resolve(found); }); });
}

/** This computer now, for a lock in `dir`. */
export async function lockHere(dir: string): Promise<LockHere> {
    const { platform } = process;
    let boot: string | null = null, processes: string | null = null;
    if (platform === 'linux') {
        boot = await readFile('/proc/sys/kernel/random/boot_id', 'utf8').then((id) => id.trim().toLowerCase(), () => null);
        processes = await readlink('/proc/self/ns/pid').catch(() => null);
    } else if (platform === 'win32') processes = 'win32:kernel';
    return { platform, boot, processes, bootedAt: platform === 'win32' ? Date.now() - uptime() * 1000 : null, local: await onOwnDisk(dir, platform), pidIsDead };
}

interface Owner { readonly pid: number; readonly platform: string; readonly boot: string; readonly processes: string | null; readonly released: boolean }

/** The owner's file, or `null` when it is not one this version of the harness writes. */
function ownerOf(raw: string, nonce: string): Owner | null {
    let value: Record<string, unknown>;
    try { value = JSON.parse(raw) as Record<string, unknown>; } catch { return null; }
    if (typeof value !== 'object' || value === null) return null;
    const id = value.identity as Record<string, unknown> | null | undefined;
    if (value.version !== 2 || value.nonce !== nonce || typeof value.released !== 'boolean') return null;
    if (typeof value.pid !== 'number' || !Number.isInteger(value.pid) || value.pid < 1) return null;
    if (typeof id !== 'object' || id === null || typeof id.platform !== 'string' || typeof id.boot_id !== 'string') return null;
    if (id.pid_namespace !== null && typeof id.pid_namespace !== 'string') return null;
    return { pid: value.pid, platform: id.platform, boot: id.boot_id, processes: id.pid_namespace, released: value.released };
}

/** When a Windows boot id says that boot began, epoch ms; `null` when it says nothing. */
export function windowsBootOf(id: string): number | null {
    const ticks = /^cim-utc-ticks:(\d{16,19})$/.exec(id);
    return ticks ? Number(BigInt(ticks[1]!) / 10_000n) - TICKS_AT_1970_MS : null;
}

/**
 * An owner on this Windows computer's own disk. The harness asks Windows for the boot with a PowerShell command. When that fails or takes
 * over 15 seconds (a computer busy starting up), it writes the boot `unknown` and no processes, for a minute at a time. Such an owner is
 * still a process of this computer: a dead number, or a lock written before this boot, proves it gone. A boot that IS named with no
 * processes is the harness in a Windows container: its number is not one seen from here, and only a restart of this computer ends it.
 */
function windowsOwnerIsGone(owner: Owner, here: LockHere, takenAt: number): { readonly gone: string } | { readonly held: LockHeldWhy } {
    const notTold = owner.boot === 'unknown' && owner.processes === null;
    const inContainer = !notTold && owner.processes === null;
    const began = windowsBootOf(owner.boot);
    if (here.bootedAt === null || (began === null && !notTold) || (owner.processes !== null && owner.processes !== here.processes)) return { held: 'unknown' };
    if (!inContainer && here.pidIsDead(owner.pid)) return { gone: 'its process is gone' };
    // Only the time it was written is left to go by, so it must be clearly before this boot.
    if (began === null) return takenAt < here.bootedAt - BOOT_DRIFT_MS ? { gone: 'the computer restarted' } : { held: 'alive' };
    if (Math.abs(began - here.bootedAt) <= BOOT_DRIFT_MS) return { held: inContainer ? 'unknown' : 'alive' };
    // Another process may have its number now: the lock is from before this boot by its boot id AND by when it was written.
    return began < here.bootedAt && takenAt < here.bootedAt ? { gone: 'the computer restarted' } : { held: 'unknown' };
}

/** Whether a lock's owner is provably gone: why, or why not. `takenAt`: when its file was written. */
export function ownerIsGone(owner: Owner, here: LockHere, takenAt: number): { readonly gone: string } | { readonly held: LockHeldWhy } {
    // It said so itself, wherever it runs: its work is done, only its clean-up is not.
    if (owner.released) return { gone: 'released' };
    // Another running computer may own it: nothing seen from here proves anything about its processes.
    if (!here.local) return { held: 'shared' };
    if (owner.platform !== here.platform || here.processes === null) return { held: 'unknown' };
    if (here.platform === 'win32') return windowsOwnerIsGone(owner, here, takenAt);
    if (owner.processes === null) return { held: 'unknown' };
    if (here.platform !== 'linux' || here.boot === null) return { held: 'unknown' };
    if (owner.boot.toLowerCase() !== here.boot) return { gone: 'the computer restarted' };
    if (owner.processes !== here.processes) return { held: 'unknown' };
    return here.pidIsDead(owner.pid) ? { gone: 'its process is gone' } : { held: 'alive' };
}

const processesNumber = (here: LockHere): string => /\d{1,20}/.exec(here.platform === 'linux' ? here.processes ?? '' : '')?.[0] ?? '0';

/** Look at one lock. Only reads. */
export async function judgeLock(path: string, here: LockHere): Promise<LockVerdict> {
    let names: string[];
    try {
        const info = await lstat(path);
        if (!info.isDirectory()) return { state: 'held', why: 'unknown', entry: null, pid: null, takenAt: null };
        names = await readdir(path);
    } catch (error) {
        if (code(error) === 'ENOENT') return { state: 'free' };
        throw error;
    }
    // What a clean-up cut short leaves, and the moment before a live owner's own ends: only an empty folder is ever removed.
    if (names.length === 0) return { state: 'gone', entry: null, why: 'empty' };
    const claim = names.map((name) => CLAIM.exec(name)).find((m) => m !== null);
    if (claim) {
        const pid = Number(claim[2]);
        const mine = claim[3] === processesNumber(here) && here.local;
        return mine && (pid === process.pid || here.pidIsDead(pid))
            ? { state: 'gone', entry: claim[0], why: 'half moved aside' }
            : { state: 'held', why: 'unknown', entry: claim[0], pid, takenAt: null };
    }
    const owners = names.filter((name) => OWNER.test(name));
    const entry = owners[0] ?? names[0]!;
    const unknown: LockVerdict = { state: 'held', why: 'unknown', entry, pid: null, takenAt: null };
    const nonce = OWNER.exec(entry)?.[1];
    if (owners.length !== 1 || nonce === undefined || names.some((name) => name !== entry && name !== `owner-${nonce}.release.tmp`)) return unknown;
    try {
        const file = await lstat(join(path, entry));
        if (!file.isFile() || file.size > OWNER_MAX_BYTES) return unknown;
        const owner = ownerOf(await readFile(join(path, entry), 'utf8'), nonce);
        if (owner === null) return unknown;
        const said = ownerIsGone(owner, here, file.mtimeMs);
        return 'gone' in said ? { state: 'gone', entry, why: said.gone } : { state: 'held', why: said.held, entry, pid: owner.pid, takenAt: file.mtimeMs };
    } catch (error) {
        // It went while it was looked at.
        if (code(error) === 'ENOENT') return { state: 'free' };
        throw error;
    }
}

/** One at a time for one lock in this process: a claim of this process's own is then always one that was cut short. */
const moving = new Map<string, Promise<boolean>>();

/** Take the lock at `path` out of the way, through the file `entry` in it. `false`: it had gone, or was somebody else's by then. */
export function setLockAside(path: string, entry: string | null, here: LockHere): Promise<boolean> {
    const before = moving.get(path);
    if (before) return before.then(() => false, () => false);
    const run = moveAside(path, entry, here).finally(() => { moving.delete(path); });
    moving.set(path, run);
    return run;
}

async function moveAside(path: string, entry: string | null, here: LockHere): Promise<boolean> {
    if (entry === null) {
        try { await rmdir(path); return true; } catch (error) {
            if (['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes(code(error) ?? '')) return false;
            throw error;
        }
    }
    const nonce = /[0-9a-f]{32}/.exec(entry)?.[0] ?? randomBytes(16).toString('hex');
    const claim = `gone-${nonce}-${process.pid}-${processesNumber(here)}.json`;
    if (entry !== claim) {
        try { await rename(join(path, entry), join(path, claim)); } catch (error) {
            if (code(error) === 'ENOENT') return false;
            throw error;
        }
    }
    for (let attempt = 0; ; attempt += 1) {
        try { await rename(path, `${path}.gone-${attempt === 0 ? nonce : randomBytes(16).toString('hex')}`); return true; } catch (error) {
            // Windows: something still has a file in it open. The claim stays, and the next look goes on from it.
            if (attempt >= 4 || !['EPERM', 'EACCES', 'EBUSY', 'EEXIST', 'ENOTEMPTY'].includes(code(error) ?? '')) throw error;
            await new Promise((resolve) => { setTimeout(resolve, 20); });
        }
    }
}

/** Every lock in the chats' folder, by name. */
export async function locksIn(dir: string): Promise<string[]> {
    try { return (await readdir(dir)).filter((name) => LOCK_FOLDER.test(name)); } catch { return []; }
}
