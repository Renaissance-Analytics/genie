import { randomBytes } from 'node:crypto';
import { lstatSync, mkdirSync, renameSync } from 'node:fs';
import { lstat, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { RENAME_RETRY_DELAYS_MS } from '../core/atomic-rename.js';
import { PHP_VERSION } from '../core/php-versions.js';
import { removeTreeNoFollow } from './workspace-move-copy.js';

/**
 * PHP'S OWN CACHE FILES HAVE A LIMIT (Tynn #1245). On Windows a site's php-cgi keeps every script it compiled as a file
 * (core/php-versions.ts `phpIniContents`: that is what lets it start there). PHP never deletes one whose script is gone,
 * and a `php` started with its own `opcache.cache_id` writes a whole second copy. Read on 2026-12-23, six days after PHP
 * 8.4.29 was installed: 128,630 files, 3.6 GB; two in three for a script that no longer existed, a third in 29 such copies.
 *
 * PHP has no setting for it, so Genie looks a while after its host starts and then every hour. A cache over the limit is
 * RENAMED ASIDE and an empty folder takes its place in the same step. From then on no PHP can reach the old files, and
 * Windows refuses the rename while a PHP has one of them open: then nothing goes, and the next look tries again. A running
 * PHP compiles what it does not find, as for a new script. The old files are deleted afterwards, one at a time.
 *
 * Between two looks a cache can pass the limit by what an hour writes. Nothing outside Genie's cache folders is touched: a
 * folder that is a link is left alone, and a link inside one is never entered.
 */
export const PHP_CACHE_LIMITS = { bytes: 1024 ** 3, entries: 60_000 } as const;

const FIRST_LOOK_MS = 90_000;
const LOOK_EVERY_MS = 60 * 60_000;
const ASIDE = /^[.]removing-[0-9a-f]{8}$/;
const HELD = new Set(['EPERM', 'EACCES', 'EBUSY']);
const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException | null)?.code ?? '');
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** A folder's name in the cache folder: a whole version, `8.4.29`. A line (`8.4`) or anything else is no cache of Genie's. */
const isVersion = (name: string): boolean => PHP_VERSION.test(name) && name.split('.').length === 3;

export interface PhpCachePorts {
    /** Genie's toolchain folder: `php-cache/<version>`, `php-opcache` (an unpinned site's, hosting-inputs.ts) and `php-versions/<version>/opcache` are in it. */
    readonly toolchainDir: string;
    /** The PHP versions Genie has now. */
    readonly versions: () => readonly string[];
    /** Before anything is looked at: every ini names the cache's own place. */
    readonly prepare?: () => void;
    readonly log?: (line: string) => void;
    readonly limits?: { readonly bytes: number; readonly entries: number };
    readonly rename?: (from: string, to: string) => void;
    readonly mkdir?: (path: string) => void;
    /** Deletes a folder that was set aside: genie-host's one line for such folders (main/tree-trash.ts). Absent = here. */
    readonly remove?: (path: string) => Promise<void>;
    readonly sleep?: (ms: number) => Promise<void>;
}

/** A folder that is one, not a link to one. */
function realFolder(path: string): boolean {
    try { return lstatSync(path).isDirectory(); } catch { return false; }
}

export class PhpCacheKeeper {
    readonly #ports: PhpCachePorts;
    readonly #root: string;
    readonly #limits: { readonly bytes: number; readonly entries: number };
    #looking: Promise<void> | null = null;
    #tail: Promise<void> = Promise.resolve();
    readonly #going = new Set<string>();

    constructor(ports: PhpCachePorts) {
        this.#ports = ports;
        this.#root = join(ports.toolchainDir, 'php-cache');
        this.#limits = ports.limits ?? PHP_CACHE_LIMITS;
    }

    /** One look at every cache. Never rejects; settles before the files taken away are deleted ({@link idle}). */
    pass(): Promise<void> {
        this.#looking ??= this.#pass().catch((error: unknown) => { this.#say(`not looked at: ${reasonOf(error)}`); }).finally(() => { this.#looking = null; });
        return this.#looking;
    }

    /** That PHP version is gone, so nothing runs it: its cache goes with it. One that is held goes at the next look. */
    drop(version: string): void {
        const cache = join(this.#root, version);
        if (!isVersion(version) || !realFolder(this.#root) || !realFolder(cache)) return;
        try { this.#aside(cache, false); } catch (error) { this.#say(`the files of PHP ${version} are not deleted yet (${reasonOf(error)})`); }
    }

    /** Settles once everything taken away so far has been deleted, or has been said not to be. */
    idle(): Promise<void> { return this.#tail; }

    async #pass(): Promise<void> {
        try { this.#ports.prepare?.(); } catch (error) { this.#say(`an ini could not be written: ${reasonOf(error)}`); }
        this.#mkdir(this.#root);
        if (!realFolder(this.#root)) { this.#say(`${this.#root} is a link, so Genie clears nothing`); return; }
        for (const entry of await readdir(this.#root, { withFileTypes: true })) {
            if (!entry.isDirectory()) continue;
            if (ASIDE.test(entry.name)) this.#later(join(this.#root, entry.name));
            else if (!this.#ports.versions().includes(entry.name)) this.drop(entry.name);
        }
        for (const version of this.#ports.versions()) {
            // Where the cache was before: all of it goes, once. The empty folder stays: a Genie from before (an update taken
            // back) writes an ini that names it.
            const old = join(this.#ports.toolchainDir, 'php-versions', version, 'opcache');
            if (realFolder(old) && (await readdir(old)).length > 0) await this.#empty(old, `the old cache of PHP ${version}`, 'it has a place of its own now');
            await this.#limit(join(this.#root, version), `the cache of PHP ${version}`);
        }
        await this.#limit(join(this.#ports.toolchainDir, 'php-opcache'), 'the cache of the PHP unpinned sites run');
    }

    async #limit(cache: string, name: string): Promise<void> {
        if (realFolder(cache) && await this.#over(cache)) await this.#empty(cache, name, `it was over ${Math.round(this.#limits.bytes / 1024 ** 2)} MB or ${this.#limits.entries} files and folders`);
    }

    /** Whether a cache is over its limit: one folder or file at a time, and no further than the limit. */
    async #over(cache: string): Promise<boolean> {
        let bytes = 0;
        let entries = 0;
        const folders = [cache];
        for (let folder = folders.pop(); folder !== undefined; folder = folders.pop()) {
            const inside = await readdir(folder, { withFileTypes: true }).catch(() => []);
            for (const entry of inside) {
                const path = join(folder, entry.name);
                entries += 1;
                if (entry.isDirectory()) folders.push(path);
                else if (entry.isFile()) bytes += (await lstat(path).catch(() => null))?.size ?? 0;
                if (entries > this.#limits.entries || bytes > this.#limits.bytes) return true;
            }
        }
        return false;
    }

    /** A running PHP may use this one: its folder is there again at once, and while one of its files is open nothing goes. */
    async #empty(cache: string, name: string, why: string): Promise<void> {
        const sleep = this.#ports.sleep ?? ((ms: number) => new Promise<void>((done) => { setTimeout(done, ms).unref(); }));
        for (let attempt = 0; ; attempt += 1) {
            try {
                this.#aside(cache, true);
                this.#say(`${name} was cleared: ${why}`);
                return;
            } catch (error) {
                const wait = RENAME_RETRY_DELAYS_MS[attempt];
                if (!HELD.has(codeOf(error)) || wait === undefined) { this.#say(`${name} was not cleared (${reasonOf(error)}); Genie tries again in an hour`); return; }
                await sleep(wait);
            }
        }
    }

    /** Out of its place in one step, whatever is in it. Throws with every file where it was. */
    #aside(cache: string, again: boolean): void {
        const rename = this.#ports.rename ?? renameSync;
        const aside = join(this.#root, `.removing-${randomBytes(4).toString('hex')}`);
        rename(cache, aside);
        if (again) {
            try { this.#mkdir(cache); } catch (error) { rename(aside, cache); throw error; }
        }
        this.#later(aside);
    }

    /** Its files, in the background: one folder after the other, one file at a time. */
    #later(aside: string): void {
        if (this.#going.has(aside)) return;
        this.#going.add(aside);
        this.#tail = this.#tail.then(async () => {
            try { await (this.#ports.remove ?? ((path) => removeTreeNoFollow(path, 1)))(aside); } catch (error) {
                this.#say(`old files are not deleted yet (${reasonOf(error)}); Genie tries again in an hour`);
            } finally { this.#going.delete(aside); }
        });
    }

    #mkdir(path: string): void { (this.#ports.mkdir ?? ((p) => { mkdirSync(p, { recursive: true }); }))(path); }

    #say(line: string): void { this.#ports.log?.(`php cache: ${line}`); }
}

/** When the host looks: once its sites are up, then every hour. The timers keep no process alive. */
export function keepPhpCache(keeper: Pick<PhpCacheKeeper, 'pass'>, timers: { after(ms: number, run: () => void): void; every(ms: number, run: () => void): void } = {
    after: (ms, run) => { setTimeout(run, ms).unref(); },
    every: (ms, run) => { setInterval(run, ms).unref(); },
}): void {
    timers.after(FIRST_LOOK_MS, () => { void keeper.pass(); });
    timers.every(LOOK_EVERY_MS, () => { void keeper.pass(); });
}
