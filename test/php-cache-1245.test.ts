import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { phpCacheDir, phpIniContents } from '../src/core/php-versions.js';
import { PHP_CACHE_LIMITS, PhpCacheKeeper, keepPhpCache, type PhpCachePorts } from '../src/main/php-cache.js';
import { refreshAllManagedInis, refreshManagedIni, removePhpVersion, type PhpVersionsFs } from '../src/main/php-versions.js';
import { TreeTrash } from '../src/main/tree-trash.js';

/**
 * PHP'S OWN CACHE FILES DO NOT GROW WITHOUT LIMIT (Tynn #1245). PHP writes one file for every script it runs and never
 * deletes one whose script is gone; a `php` given its own `opcache.cache_id` writes a whole second copy. Where it was read
 * (2026-12-23) one PHP version held 128,630 files (3.6 GB) after six days, two in three for scripts that no longer existed.
 */

const V = '8.4.29';
let base: string;
let toolchain: string;
beforeEach(() => { base = mkdtempSync(join(tmpdir(), 'php-cache-1245-')); toolchain = join(base, 'genie2-toolchain'); mkdirSync(toolchain); });
afterEach(() => { rmSync(base, { recursive: true, force: true }); });

/** What PHP does: a folder per system and user, the script's own path below it, one `.bin` a script. */
function phpWrites(cache: string, scripts: number, from = 0, size = 10): void {
    for (let i = from; i < from + scripts; i += 1) {
        const at = join(cache, 'a'.repeat(32), 'b'.repeat(32), 'C', 'shop', `d${i % 7}`);
        mkdirSync(at, { recursive: true });
        writeFileSync(join(at, `s${i}.php.bin`), Buffer.alloc(size));
    }
}
function filesIn(dir: string): number {
    if (!existsSync(dir)) return 0;
    return readdirSync(dir, { withFileTypes: true }).reduce((n, e) => n + (e.isDirectory() ? filesIn(join(dir, e.name)) : 1), 0);
}
const cacheOf = (version = V): string => join(toolchain, 'php-cache', version);
const versionDir = (version = V): string => join(toolchain, 'php-versions', version);
const aside = (): string[] => (existsSync(join(toolchain, 'php-cache')) ? readdirSync(join(toolchain, 'php-cache')).filter((n) => n.startsWith('.removing-')) : []);

function keeper(over: Partial<PhpCachePorts> = {}) {
    const said: string[] = [];
    const k = new PhpCacheKeeper({ toolchainDir: toolchain, versions: () => [V], limits: { bytes: 1_000_000, entries: 60 }, log: (l) => { said.push(l); }, sleep: async () => {}, ...over });
    return { k, said };
}

describe('where the cache is', () => {
    const ini = phpIniContents('C:\\genie\\toolchain\\php-versions\\8.4.29');

    it('has a place of its own, outside the folder of the PHP version', () => {
        expect(phpCacheDir('C:\\genie\\toolchain\\php-versions\\8.4.29')).toBe('C:\\genie\\toolchain\\php-cache\\8.4.29');
        expect(ini).toContain('opcache.file_cache="C:\\genie\\toolchain\\php-cache\\8.4.29"');
        expect(ini).not.toContain('php-versions\\8.4.29\\opcache');
    });

    it('a PHP on Linux keeps no such files, as before', () => {
        expect(phpIniContents('/g/php-versions/8.4.29', 'linux')).not.toContain('file_cache');
    });

    /** Which of the two came first: PHP does not start with a cache folder that is not there. */
    function order() {
        const did: string[] = [];
        const fs: PhpVersionsFs = {
            exists: (p) => p.endsWith('php-cgi.exe'), list: () => [V], readText: () => 'an older ini',
            mkdirp: (d) => { did.push(`made ${d}`); }, writeText: (p) => { did.push(`wrote ${p}`); },
            writeBytes: () => {}, rename: () => {}, removeTree: () => {},
        };
        return { did, fs };
    }

    it('is there before an ini names it: when a site starts, and for every version when Genie starts', () => {
        const root = 'C:\\genie\\toolchain\\php-versions';
        for (const start of [(fs: PhpVersionsFs) => { refreshManagedIni(V, { platform: 'win32', root, fs }); }, (fs: PhpVersionsFs) => { refreshAllManagedInis({ platform: 'win32', root, fs }); }]) {
            const { did, fs } = order();
            start(fs);
            expect(did).toHaveLength(2);
            expect(did[0]).toMatch(/^made .*php-cache\\8\.4\.29$/);
            expect(did[1]).toMatch(/^wrote .*php\.ini$/);
        }
    });

    it('on Linux no folder is made', () => {
        const { did, fs } = order();
        refreshAllManagedInis({ platform: 'linux', root: '/g/php-versions', fs: { ...fs, exists: (p) => p.endsWith('php-cgi') } });
        expect(did.filter((d) => d.startsWith('made'))).toEqual([]);
        expect(did).toHaveLength(1);
    });
});

describe('the limit', () => {
    it('is 1 GB, or 60,000 files and folders, for each PHP version', () => {
        expect(PHP_CACHE_LIMITS).toEqual({ bytes: 1024 ** 3, entries: 60_000 });
    });

    it('a cache under it is left alone', async () => {
        phpWrites(cacheOf(), 20);
        const { k, said } = keeper();
        await k.pass(); await k.idle();
        expect(filesIn(cacheOf())).toBe(20);
        expect(said).toEqual([]);
    });

    it('a cache with too many files is emptied, its folder stays, and Genie says so', async () => {
        phpWrites(cacheOf(), 80);
        const { k, said } = keeper();
        await k.pass(); await k.idle();
        expect(existsSync(cacheOf())).toBe(true);
        expect(readdirSync(cacheOf())).toEqual([]);
        expect(aside()).toEqual([]);
        expect(said).toHaveLength(1);
        expect(said[0]).toContain(V);
    });

    it('so is one with few files that are too large', async () => {
        phpWrites(cacheOf(), 5, 0, 300_000);
        const { k } = keeper();
        await k.pass(); await k.idle();
        expect(readdirSync(cacheOf())).toEqual([]);
    });

    it('folders count too: PHP leaves them when it deletes a file', async () => {
        for (let i = 0; i < 80; i += 1) mkdirSync(join(cacheOf(), 'a'.repeat(32), `d${i}`), { recursive: true });
        const { k } = keeper();
        await k.pass(); await k.idle();
        expect(readdirSync(cacheOf())).toEqual([]);
    });

    it('the cache of the PHP that unpinned sites run has the same limit', async () => {
        const old = join(toolchain, 'php-opcache');
        phpWrites(old, 80);
        const { k } = keeper();
        await k.pass(); await k.idle();
        expect(existsSync(old)).toBe(true);
        expect(readdirSync(old)).toEqual([]);
    });

    it('after thirty restarts with new scripts each time, no more than the limit and one round is ever there', async () => {
        const { k } = keeper();
        let most = 0;
        for (let round = 0; round < 30; round += 1) {
            phpWrites(cacheOf(), 25, round * 25);
            most = Math.max(most, filesIn(cacheOf()));
            await k.pass(); await k.idle();
        }
        expect(most).toBeLessThanOrEqual(60 + 25);
        expect(filesIn(toolchain)).toBeLessThanOrEqual(60);
    });
});

describe('a running site is not broken by it', () => {
    it('the folder is there again before anything else in Genie runs, so a PHP can start at any moment', async () => {
        phpWrites(cacheOf(), 80);
        const there: boolean[] = [];
        const { k } = keeper({ rename: (from, to) => { renameSync(from, to); if (from === cacheOf()) queueMicrotask(() => { there.push(existsSync(cacheOf())); }); } });
        await k.pass(); await k.idle();
        expect(there).toEqual([true]);
    });

    it('while a PHP has one of its files open nothing goes: every file stays in its place, and a later pass takes them', async () => {
        phpWrites(cacheOf(), 80);
        let held = true;
        let asked = 0;
        const { k, said } = keeper({ rename: (from, to) => { asked += 1; if (held) throw Object.assign(new Error('in use'), { code: 'EBUSY' }); renameSync(from, to); } });
        await k.pass(); await k.idle();
        expect(filesIn(cacheOf())).toBe(80);
        expect(asked).toBeGreaterThan(1);
        expect(asked).toBeLessThan(20);
        expect(said).toHaveLength(1);
        held = false;
        await k.pass(); await k.idle();
        expect(readdirSync(cacheOf())).toEqual([]);
    });

    it('when the folder cannot be made again the full one goes back to its place', async () => {
        phpWrites(cacheOf(), 80);
        const { k, said } = keeper({ mkdir: (p) => { if (p === cacheOf()) throw new Error('the disk is full'); mkdirSync(p, { recursive: true }); } });
        await k.pass(); await k.idle();
        expect(filesIn(cacheOf())).toBe(80);
        expect(said.join()).toContain('the disk is full');
    });
});

describe('the host is not held by it', () => {
    it('a pass does not wait for the files to be deleted, and one folder goes at a time', async () => {
        phpWrites(cacheOf(), 80);
        phpWrites(join(toolchain, 'php-opcache'), 80);
        let now = 0; let most = 0;
        const open: Array<() => void> = [];
        const { k } = keeper({ remove: async () => { now += 1; most = Math.max(most, now); await new Promise<void>((r) => { open.push(r); }); now -= 1; } });
        await k.pass();
        expect(filesIn(cacheOf())).toBe(0);
        const done = k.idle();
        await expect.poll(() => open.length).toBe(1);
        open[0]!();
        await expect.poll(() => open.length).toBe(2);
        open[1]!();
        await done;
        expect(most).toBe(1);
    });

    it('what a crash left is deleted once, one folder at a time, though the start of Genie looks for such folders too (Tynn #1240)', async () => {
        for (const n of ['.removing-0123abcd', '.removing-4567cdef']) phpWrites(join(toolchain, 'php-cache', n), 5);
        const gone: string[] = [];
        let now = 0; let most = 0;
        const trash = new TreeTrash({ remove: async (path) => { gone.push(path); now += 1; most = Math.max(most, now); await new Promise((r) => { setTimeout(r, 5); }); rmSync(path, { recursive: true }); now -= 1; } });
        const { k } = keeper({ remove: (path) => trash.finish(path) });
        await Promise.all([trash.sweep(toolchain), k.pass()]);
        await k.idle(); await trash.idle();
        expect(gone).toHaveLength(2);
        expect(new Set(gone).size).toBe(2);
        expect(most).toBe(1);
        expect(aside()).toEqual([]);
        expect(readFileSync('src/main/hosting-inputs.ts', 'utf8')).toContain('remove: (path) => toolchainTrash.finish(path)');
    });

    // The order the test above meets only on a busy machine: both looks have listed the folders before any of them has gone.
    it.each(['the start of Genie', 'the cache'])('each is deleted once when %s has looked first', async (first) => {
        for (const n of ['.removing-0123abcd', '.removing-4567cdef']) phpWrites(join(toolchain, 'php-cache', n), 5);
        const gone: string[] = [];
        let open = (): void => {};
        const opened = new Promise<void>((done) => { open = done; });
        const trash = new TreeTrash({ remove: async (path) => { await opened; gone.push(path); rmSync(path, { recursive: true, force: true }); } });
        const { k } = keeper({ remove: (path) => trash.finish(path) });
        const looks = [() => trash.sweep(toolchain), () => k.pass()];
        for (const look of first === 'the cache' ? looks.reverse() : looks) await look();
        open();
        await k.idle(); await trash.idle();
        expect(gone.map((path) => path.slice(-8)).sort()).toEqual(['0123abcd', '4567cdef']);
        expect(aside()).toEqual([]);
    });

    it('two passes at once are one', async () => {
        phpWrites(cacheOf(), 80);
        let renames = 0;
        const { k } = keeper({ rename: (from, to) => { renames += 1; renameSync(from, to); } });
        await Promise.all([k.pass(), k.pass()]); await k.idle();
        expect(renames).toBe(1);
    });

    it('it looks a while after the host has started, then every hour', () => {
        const asked: string[] = [];
        let passes = 0;
        keepPhpCache({ pass: async () => { passes += 1; } }, { after: (ms, run) => { asked.push(`after ${ms}`); run(); }, every: (ms, run) => { asked.push(`every ${ms}`); run(); } });
        expect(asked).toEqual(['after 90000', 'every 3600000']);
        expect(passes).toBe(2);
    });

    it('genie-host does it, on Windows, and gives it to the toolchain, whose Remove uses it', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toMatch(/process\.platform === 'win32'[^\n]*new PhpCacheKeeper\(/);
        expect(host).toContain('keepPhpCache(phpCache)');
        expect(host).toMatch(/nativeFeatureToolchain\(\{ home, [^\n]*phpCache/);
    });
});

describe('the caches inside the version folders, from before', () => {
    it('go once, in the background, after the ini names the new place; the rest of the version is not touched', async () => {
        const old = join(versionDir(), 'opcache');
        phpWrites(old, 30);
        writeFileSync(join(versionDir(), 'php-cgi.exe'), 'x');
        const order: string[] = [];
        const { k } = keeper({ prepare: () => { order.push('ini'); }, rename: (from, to) => { order.push(from); renameSync(from, to); } });
        await k.pass(); await k.idle();
        expect(order).toEqual(['ini', old]);
        // The empty folder stays: a Genie from before (an update taken back) names it in the ini it writes.
        expect(readdirSync(old)).toEqual([]);
        expect(existsSync(join(versionDir(), 'php-cgi.exe'))).toBe(true);
        expect(filesIn(toolchain)).toBe(1);
        await k.pass(); await k.idle();
        expect(order).toEqual(['ini', old, 'ini']);
    });

    it('an ini that could not be written keeps nothing else from being done', async () => {
        phpWrites(cacheOf(), 80);
        const { k, said } = keeper({ prepare: () => { throw new Error('read-only'); } });
        await k.pass(); await k.idle();
        expect(readdirSync(cacheOf())).toEqual([]);
        expect(said.join()).toContain('read-only');
    });
});

describe('when its PHP version goes', () => {
    it('the whole cache of that version goes with it, and no other', async () => {
        phpWrites(cacheOf(), 5);
        phpWrites(cacheOf('8.3.36'), 5);
        const { k } = keeper();
        k.drop('8.3.36');
        expect(existsSync(cacheOf('8.3.36'))).toBe(false);
        await k.idle();
        expect(aside()).toEqual([]);
        expect(filesIn(cacheOf())).toBe(5);
    });

    it('Remove does that, and only when the version was removed', () => {
        const root = join('/g', 'php-versions');
        const files = new Set([join(root, V, 'php-cgi')]);
        const dropped: string[] = [];
        const ports = (removes: boolean) => ({
            platform: 'linux' as const, root, dropCache: (v: string) => { dropped.push(v); },
            fs: { exists: (p: string) => files.has(p), list: () => [V], mkdirp: () => {}, writeText: () => {}, writeBytes: () => {}, rename: () => {}, removeTree: () => { if (removes) files.clear(); } } satisfies PhpVersionsFs,
        });
        expect(removePhpVersion(V, [{ host: 'shop.gen', pin: V }], ports(true)).kind).toBe('refused');
        expect(removePhpVersion(V, [], ports(false)).kind).toBe('refused');
        expect(dropped).toEqual([]);
        expect(removePhpVersion(V, [], ports(true)).kind).toBe('removed');
        expect(dropped).toEqual([V]);
    });

    it('one left behind by a version that is gone is found, and so is what a crash left half deleted', async () => {
        phpWrites(cacheOf('8.3.36'), 5);
        phpWrites(join(toolchain, 'php-cache', '.removing-0123abcd'), 5);
        phpWrites(cacheOf(), 5);
        const { k } = keeper();
        await k.pass(); await k.idle();
        expect(readdirSync(join(toolchain, 'php-cache'))).toEqual([V]);
        expect(filesIn(cacheOf())).toBe(5);
    });
});

describe('nothing outside Genie’s own cache folders', () => {
    const link = (target: string, at: string): void => { mkdirSync(dirname(at), { recursive: true }); symlinkSync(target, at, process.platform === 'win32' ? 'junction' : 'dir'); };
    let outside: string;
    beforeEach(() => { outside = join(base, 'mine'); phpWrites(outside, 80); });

    it('a cache folder that is a link is left alone, and so is what it leads to', async () => {
        link(outside, cacheOf());
        link(outside, join(toolchain, 'php-opcache'));
        link(outside, join(versionDir(), 'opcache'));
        const { k } = keeper();
        await k.pass(); k.drop(V); await k.idle();
        expect(filesIn(outside)).toBe(80);
        for (const at of [cacheOf(), join(toolchain, 'php-opcache'), join(versionDir(), 'opcache')]) expect(existsSync(at)).toBe(true);
    });

    it('when the whole cache folder is a link nothing is done at all', async () => {
        phpWrites(join(outside, V), 80);
        link(outside, join(toolchain, 'php-cache'));
        const { k } = keeper();
        await k.pass(); k.drop(V); await k.idle();
        expect(filesIn(join(outside, V))).toBe(80);
    });

    it('a link inside a cache is not entered: not counted, not deleted through', async () => {
        phpWrites(cacheOf(), 5);
        link(outside, join(cacheOf(), 'elsewhere'));
        const { k } = keeper();
        await k.pass(); await k.idle();
        expect(filesIn(join(cacheOf(), 'a'.repeat(32)))).toBe(5);
        phpWrites(cacheOf(), 80);
        await k.pass(); await k.idle();
        expect(readdirSync(cacheOf())).toEqual([]);
        expect(filesIn(outside)).toBe(80);
    });

    it('a folder there that Genie did not make is left, and no name but a version’s reaches a path', async () => {
        phpWrites(join(toolchain, 'php-cache', 'notes'), 80);
        const { k } = keeper();
        await k.pass(); k.drop('..'); k.drop('notes'); k.drop('8.4'); await k.idle();
        expect(filesIn(join(toolchain, 'php-cache', 'notes'))).toBe(80);
        expect(existsSync(toolchain)).toBe(true);
    });
});
