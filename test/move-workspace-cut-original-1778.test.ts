import { mkdir, mkdtemp, rm, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nodeMoveDisk } from '../src/main/workspace-move-host.js';

/**
 * BEFORE AN UNFINISHED COPY IS REMOVED (Tynn #1778): Genie looks whether the original has everything that is in it, on the
 * disk and by content. Whatever is only in the copy, or was changed there, would be lost; then nothing is removed.
 */
let root = '', original = '', copy = '';
const BEGAN = Date.parse('2026-12-30T10:00:00Z'), BEFORE = new Date(BEGAN - 86_400_000), LATER = new Date(BEGAN + 3_600_000);
const put = async (base: string, rel: string, text: string | Buffer, at = BEFORE) => { const p = join(base, ...rel.split('/')); await mkdir(dirname(p), { recursive: true }); await writeFile(p, text); await utimes(p, at, at); };
const both = async (rel: string, text: string) => { await put(original, rel, text); await put(copy, rel, text); };
const look = () => nodeMoveDisk().holds!(original, copy, BEGAN);
beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'genie-cut-')); original = join(root, 'here', 'orbit'); copy = join(root, 'there', 'orbit');
    await both('.env', 'KEY=1\n'); await both('src/a.ts', 'export const a = 1;\n'); await put(original, 'src/not-copied-yet.ts', 'later\n');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('the original has it all: the copy may go', () => {
    it('some files not copied yet, one copied half, one made but still empty, and one a power cut left as zeros', async () => {
        await put(original, 'big.bin', Buffer.alloc(300_000, 7)); await put(copy, 'big.bin', Buffer.alloc(120_000, 7), LATER);
        await put(original, 'new.txt', 'text'); await put(copy, 'new.txt', '', LATER);
        await put(original, 'cut.txt', 'some words'); await put(copy, 'cut.txt', Buffer.alloc(10), LATER);
        expect(await look()).toEqual({ ok: true });
    });
    it('a file that was changed in the original since the move began: the workspace went on there', async () => {
        await put(original, 'src/a.ts', 'export const a = 2;\n', LATER);
        expect(await look()).toEqual({ ok: true });
    });
    it('a file in which the move had already written the new folder in place of the old', async () => {
        await put(original, 'wt/.git', `gitdir: ${original}/.git/worktrees/wt\n`); await put(copy, 'wt/.git', `gitdir: ${copy}/.git/worktrees/wt\n`, LATER);
        await put(original, 'x.json', JSON.stringify({ at: join(original, 'src') })); await put(copy, 'x.json', JSON.stringify({ at: join(copy, 'src') }), LATER);
        expect(await look()).toEqual({ ok: true });
    });
    it('a link to a folder that is not there is compared as a link, never followed', async () => {
        for (const base of [original, copy]) await symlink(join(root, 'nowhere'), join(base, 'gone'), 'junction');
        expect(await look()).toEqual({ ok: true });
    });
});

describe('something would be lost: nothing may be removed, and it says what', () => {
    it('files that are only in the copy: how many, and the first three by name', async () => {
        for (const n of [1, 2, 3, 4]) await put(copy, `notes/${n}.md`, 'mine');
        expect(await look()).toEqual({ ok: false, reason: `Nothing was removed: 4 files are only in the copy ("notes/1.md", "notes/2.md", "notes/3.md" and 1 more). Copy what you need to ${original}, then try again.` });
    });
    it('a file that was changed in the copy', async () => {
        await put(copy, 'src/a.ts', 'export const a = 3;\n', LATER);
        expect(await look()).toEqual({ ok: false, reason: `Nothing was removed: 1 file has other contents in the copy ("src/a.ts"). Copy what you need to ${original}, then try again.` });
    });
    it('the copy has more in a file than the original: something was added there', async () => {
        await put(copy, 'src/a.ts', 'export const a = 1;\nexport const b = 2;\n', LATER);
        expect(await look()).toMatchObject({ ok: false, reason: expect.stringContaining('1 file has other contents in the copy ("src/a.ts")') });
    });
    it('a file stands where the original has a folder, and a link that only the copy has', async () => {
        await put(copy, 'lib', 'a file'); await mkdir(join(original, 'lib')); await symlink(root, join(copy, 'link'), 'junction');
        expect(await look()).toMatchObject({ ok: false, reason: expect.stringContaining('2 files are only in the copy ("lib", "link")') });
    });
    it('the original cannot be read now, for example its disk is not connected', async () => {
        await unlink(join(original, '.env')); await rm(original, { recursive: true });
        expect(await look()).toEqual({ ok: false, reason: `Nothing was removed: Genie cannot read ${original} now. If it is on a disk that is not connected, connect it and try again.` });
    });
});
