import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nodePhpVersionsFs } from '../src/main/php-versions.js';
import { TreeTrash } from '../src/main/tree-trash.js';
import { removeTreeNoFollow } from '../src/main/workspace-move-copy.js';
import { LAYOUTS, putVersion } from './helpers/toolchain-layouts.js';

/**
 * REMOVING A TOOLCHAIN VERSION NEVER HOLDS GENIE (Tynn #1240). On 2026-12-23 a PHP removal held genie-host 168 s: the version's
 * folder had PHP's opcache files in it, 126,805 files in 57,600 folders on the machine it was read on, and every one was
 * deleted in one synchronous call on the host's only loop. A version now goes aside with ONE rename, which is what takes it
 * off the list, and its files go afterwards, one operation at a time. What a crash leaves is taken at the next start.
 * Real files in a folder of the test's own; the deleter is held back where a test must look in between.
 */
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'genie-1240-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const put = (path: string) => { mkdirSync(join(path, '..'), { recursive: true }); writeFileSync(path, 'x'); };
const asides = (root: string) => readdirSync(root).filter((name) => name.startsWith('.removing-'));
function gate() { let open = () => {}; const opened = new Promise<void>((done) => { open = done; }); return { open, opened }; }
/** A trash whose deletes wait until `open`. */
function held() {
    const g = gate();
    const deleted: string[] = [];
    const lines: string[] = [];
    const trash = new TreeTrash({ remove: async (path) => { await g.opened; deleted.push(path); await removeTreeNoFollow(path, 1); }, log: (line) => { lines.push(line); } });
    return { trash, open: g.open, deleted, lines };
}

describe('a version leaves at once, its files afterwards', () => {
    it.each(LAYOUTS)('$name: off the list and out of its place while every file of it is still on disk', async (layout) => {
        const at = putVersion(layout, dir, 40);
        const root = layout.root(dir);
        const h = held();
        const fs = nodePhpVersionsFs(h.trash);
        expect(layout.managed(root, fs).map((m) => m.version)).toEqual([layout.version]);
        expect(await layout.remove(layout.version, root, fs)).toEqual({ kind: 'removed', version: layout.version });
        expect(layout.managed(root, fs)).toEqual([]);
        expect(existsSync(at)).toBe(false);
        // Nothing has been deleted yet: the tree stands aside, whole.
        expect(h.deleted).toEqual([]);
        expect(asides(root)).toHaveLength(1);
        expect(existsSync(join(root, asides(root)[0]!, layout.binary))).toBe(true);
        // Nor is what stands aside ever listed as something in the folder.
        expect(fs.list(root)).toEqual([]);
        h.open();
        await h.trash.idle();
        expect(readdirSync(root)).toEqual([]);
    });

    it('two trees go one after the other, never side by side: the host shares its file threads with everything else', async () => {
        let now = 0; let most = 0;
        const trash = new TreeTrash({ remove: async (path) => { now += 1; most = Math.max(most, now); await removeTreeNoFollow(path, 1); now -= 1; } });
        for (const name of ['a', 'b', 'c']) { put(join(dir, name, 'x')); trash.take(join(dir, name)); }
        await trash.idle();
        expect(most).toBe(1);
        expect(readdirSync(dir)).toEqual([]);
    });

    it('one tree is deleted one operation at a time when asked', async () => {
        for (let i = 0; i < 20; i += 1) put(join(dir, 'tree', `f${i}`));
        await removeTreeNoFollow(join(dir, 'tree'), 1);
        expect(existsSync(join(dir, 'tree'))).toBe(false);
        // A width of nothing would never finish: refused by its own words.
        await expect(removeTreeNoFollow(dir, 0)).rejects.toThrow(/at least one/);
    });

    it('a single file and a link go at once, and a link\'s target stays', () => {
        const trash = new TreeTrash({ remove: async () => { throw new Error('nothing is deleted in the background here'); } });
        put(join(dir, 'archive.zip')); put(join(dir, 'kept', 'mine.txt'));
        symlinkSync(join(dir, 'kept'), join(dir, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
        trash.take(join(dir, 'archive.zip')); trash.take(join(dir, 'link')); trash.take(join(dir, 'never-there'));
        expect(readdirSync(dir)).toEqual(['kept']);
        expect(existsSync(join(dir, 'kept', 'mine.txt'))).toBe(true);
    });

    it('a folder something still uses is refused in plain words, and stays whole', async () => {
        const php = LAYOUTS.find((l) => l.lang === 'php')!;
        const at = putVersion(php, dir, 3);
        const trash = new TreeTrash({ rename: () => { throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' }); }, pause: () => {} });
        const answer = await php.remove(php.version, php.root(dir), nodePhpVersionsFs(trash));
        expect(answer).toEqual({ kind: 'refused', reason: 'PHP 8.4.27 could not be removed: something still uses its files (EBUSY); stop what uses it and try again' });
        expect(existsSync(join(at, php.binary))).toBe(true);
        expect(asides(php.root(dir))).toEqual([]);
        await trash.idle();
    });

    it('a rename another program held for a moment is tried again; one that fails for another reason is not', () => {
        put(join(dir, 'a', 'x'));
        let tries = 0; const paused: number[] = [];
        const busy = new TreeTrash({ rename: () => { tries += 1; if (tries < 3) throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); }, pause: (ms) => { paused.push(ms); }, remove: async () => {} });
        busy.take(join(dir, 'a'));
        expect(tries).toBe(3);
        // Never the second the host may be held for.
        expect(paused.reduce((sum, ms) => sum + ms, 0)).toBeLessThan(400);
        let other = 0;
        const full = new TreeTrash({ rename: () => { other += 1; throw Object.assign(new Error('ENOSPC: no space left'), { code: 'ENOSPC' }); }, pause: () => {} });
        expect(() => full.take(join(dir, 'a'))).toThrow(/ENOSPC/);
        expect(other).toBe(1);
    });
});

describe('what a crash or a held file left goes at the next start', () => {
    it('a delete that failed is said, and the next sweep finishes it', async () => {
        put(join(dir, 'php-versions', '8.4.27', 'php-cgi'));
        const lines: string[] = [];
        const first = new TreeTrash({ remove: async () => { throw new Error('EPERM: operation not permitted, unlink php-cgi.exe'); }, log: (line) => { lines.push(line); } });
        first.take(join(dir, 'php-versions', '8.4.27'));
        await first.idle();
        expect(lines).toEqual([expect.stringMatching(/not deleted yet.*EPERM.*next start/)]);
        expect(asides(join(dir, 'php-versions'))).toHaveLength(1);
        const next = new TreeTrash();
        expect(await next.sweep(dir)).toBe(1);
        await next.idle();
        expect(readdirSync(join(dir, 'php-versions'))).toEqual([]);
    });

    it('takes only what a removal put aside: versions, an install under way and other names stay, a link is not entered', async () => {
        const outside = mkdtempSync(join(tmpdir(), 'genie-1240-out-'));
        try {
            put(join(outside, '.removing-0a1b2c3d', 'theirs.txt'));
            put(join(dir, 'php-versions', '8.4.29', 'php-cgi'));
            put(join(dir, 'php-versions', '.staging-8.5.1', 'half'));
            put(join(dir, 'php-versions', '.removing-notes', 'mine.txt'));
            put(join(dir, 'php-versions', '.removing-0a1b2c3d', 'left'));
            put(join(dir, 'playwright', 'cli', '.removing-ffffffff', 'left'));
            symlinkSync(outside, join(dir, 'current'), process.platform === 'win32' ? 'junction' : 'dir');
            const trash = new TreeTrash();
            expect(await trash.sweep(dir)).toBe(2);
            await trash.idle();
            expect(readdirSync(join(dir, 'php-versions')).sort()).toEqual(['.removing-notes', '.staging-8.5.1', '8.4.29']);
            expect(readdirSync(join(dir, 'playwright', 'cli'))).toEqual([]);
            expect(existsSync(join(outside, '.removing-0a1b2c3d', 'theirs.txt'))).toBe(true);
        } finally { rmSync(outside, { recursive: true, force: true }); }
    });

    it('no toolchain folder yet: nothing to do', async () => { expect(await new TreeTrash().sweep(join(dir, 'nowhere'))).toBe(0); });

    it('genie-host sweeps its toolchain folder after it is up', () => {
        const host = readFileSync(resolve('src/main/genie-host.ts'), 'utf8');
        expect(host).toMatch(/toolchainTrash\.sweep\(join\(home, 'genie2-toolchain'\)\)/);
    });
});

/** EVERY OTHER SYNCHRONOUS TREE DELETE ON THE HOST (criterion c): each one here, and why it cannot hold the loop. */
const SMALL: Readonly<Record<string, { readonly times: number; readonly why: string }>> = {
    'src/main/doctor-run.ts': { times: 1, why: 'the doctor\'s copy of Genie\'s JSON stores: one folder of files, no trees' },
    'src/main/scratch-area.ts': { times: 1, why: 'a login\'s empty scratch folder' },
    'src/main/tailscale-cli.ts': { times: 1, why: 'a folder with the one downloaded installer in it' },
};
describe('no other tree is deleted on the host\'s loop', () => {
    it('every synchronous recursive delete in src is on the list, with its reason', async () => {
        const { readdir } = await import('node:fs/promises');
        const files = (await readdir(resolve('src'), { recursive: true })).map((f) => f.replaceAll(String.fromCharCode(92), '/')).filter((f) => /[.]tsx?$/.test(f));
        const found: Record<string, number> = {};
        for (const file of files) {
            const text = readFileSync(resolve('src', file), 'utf8');
            const n = [...text.matchAll(/\brm(?:dir)?Sync\([^;]*?recursive: true/g)].length;
            if (n > 0) found[`src/${file}`] = n;
        }
        expect(found).toEqual(Object.fromEntries(Object.entries(SMALL).map(([file, { times }]) => [file, times])));
        // Nor a hand-made one: a synchronous function that walks a folder and unlinks what it finds.
        const walkers = files.filter((f) => /function removeTree\b/.test(readFileSync(resolve('src', f), 'utf8')));
        expect(walkers).toEqual([]);
    });
});
