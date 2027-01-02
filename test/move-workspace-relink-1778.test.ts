import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A MOVE NEVER LOSES A LINK (Tynn #1778). After a same-disk rename, the links that name the old folder are made anew. The old
 * link was removed before the new one stood, and the way back was noted only after both: refused the new one (a file link on
 * Windows, without the right to make one), the link was gone, and the rollback did not know of it.
 */
const refuse = vi.hoisted(() => ({ symlink: null as null | ((path: string) => boolean), rename: null as null | ((from: string, to: string) => boolean) }));
vi.mock('node:fs/promises', async (original) => {
    const real = await original<typeof import('node:fs/promises')>();
    const refused = (what: string) => Object.assign(new Error(`EPERM: operation not permitted, ${what}`), { code: 'EPERM' });
    return {
        ...real,
        symlink: async (target: string, path: string, type?: string) => { if (refuse.symlink?.(path)) throw refused('symlink'); return real.symlink(target, path, type as 'file'); },
        rename: async (from: string, to: string) => { if (refuse.rename?.(from, to)) throw refused('rename'); return real.rename(from, to); },
    };
});
const { relinkInside, undoAll } = await import('../src/main/workspace-move-fixups.js');

const WIN = process.platform === 'win32';
/** What Windows writes before the target of a junction. */
const LONG = String.fromCharCode(92, 92, 63, 92);
let root: string, from: string, to: string;
/** What a link names now. */
const names = (at: string) => { const raw = readlinkSync(at); return resolve(raw.startsWith(LONG) ? raw.slice(LONG.length) : raw); };
const link = (target: string, at: string) => symlinkSync(target, at, WIN ? 'junction' : 'dir');
beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'relink-1778-'));
    from = join(root, 'old');
    to = join(root, 'new');
    // As a rename leaves it: the files are in the new folder, and the links still name the old one.
    for (const d of ['one', 'two']) { mkdirSync(join(to, 'packages', d), { recursive: true }); writeFileSync(join(to, 'packages', d, 'keep.txt'), d); }
    mkdirSync(join(to, 'links'));
    for (const d of ['one', 'two']) link(join(from, 'packages', d), join(to, 'links', d));
});
afterEach(() => { refuse.symlink = null; refuse.rename = null; rmSync(root, { recursive: true, force: true }); });
const run = () => relinkInside({ target: to, from, to });
const all = () => readdirSync(join(to, 'links')).sort();

describe('the links of a renamed folder', () => {
    it('CONTROL: each is made to name the new folder, and nothing else is left beside it', async () => {
        const done = await run();
        expect(done.changed).toHaveLength(2);
        for (const d of ['one', 'two']) {
            expect(names(join(to, 'links', d))).toBe(join(to, 'packages', d));
            expect(readFileSync(join(to, 'links', d, 'keep.txt'), 'utf8')).toBe(d);
        }
        expect(all()).toEqual(['one', 'two']);
    });

    it('A NEW LINK IS REFUSED: the old one is still there, naming what it named', async () => {
        refuse.symlink = () => true;
        await expect(run()).rejects.toThrow(/EPERM/);
        expect(all()).toEqual(['one', 'two']);
        for (const d of ['one', 'two']) expect(names(join(to, 'links', d)), d).toBe(join(from, 'packages', d));
    });

    it('the second is refused: the way back puts the first one back, and both name the old folder', async () => {
        let asked = 0;
        refuse.symlink = () => (asked += 1) === 2;
        const failure = await run().then(() => null, (e: Error & { undo?: [] }) => e);
        expect(failure?.message).toMatch(/EPERM/);
        refuse.symlink = null;
        expect(await undoAll(failure!.undo ?? [])).toEqual([]);
        expect(all()).toEqual(['one', 'two']);
        for (const d of ['one', 'two']) expect(names(join(to, 'links', d)), d).toBe(join(from, 'packages', d));
    });

    it('the new one stands but may not take the old one\'s place: the old one is put back', async () => {
        // Every rename onto a link's own name is refused but the one that puts an old link back.
        const places = ['one', 'two'].map((d) => join(to, 'links', d));
        refuse.rename = (a, b) => places.includes(b) && !names(a).startsWith(from);
        await expect(run()).rejects.toThrow(/EPERM/);
        expect(all()).toEqual(['one', 'two']);
        for (const d of ['one', 'two']) { expect(lstatSync(join(to, 'links', d)).isSymbolicLink()).toBe(true); expect(names(join(to, 'links', d)), d).toBe(join(from, 'packages', d)); }
    });

    it('what a link names is never entered or removed', async () => {
        const outside = join(root, 'outside');
        mkdirSync(outside); writeFileSync(join(outside, 'keep.txt'), 'outside');
        link(outside, join(to, 'links', 'far'));
        await run();
        expect(names(join(to, 'links', 'far'))).toBe(outside);
        expect(existsSync(join(outside, 'keep.txt'))).toBe(true);
    });
});
