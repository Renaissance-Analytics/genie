import { appendFile, mkdir, mkdtemp, rm, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { nodeMoveDisk } from '../src/main/workspace-move-host.js';

/**
 * BEFORE A MOVE THAT WAS CUT OFF IS FINISHED (Tynn #1778): the original and its copy are compared again, every byte of them. The person
 * may have worked in the original since, and a power cut may have left zeros where the copy had been checked in memory.
 */
let root = '', original = '', copy = '';
const QUIET = Date.parse('2026-12-30T10:00:00Z'), BEFORE = new Date(QUIET - 86_400_000), LATER = new Date(QUIET + 3_600_000);
const put = async (base: string, rel: string, text: string | Buffer, at = BEFORE) => { const p = join(base, ...rel.split('/')); await mkdir(dirname(p), { recursive: true }); await writeFile(p, text); await utimes(p, at, at); };
const both = async (rel: string, text: string | Buffer) => { await put(original, rel, text); await put(copy, rel, text); };
const look = (since: number | null = null, signal?: AbortSignal) => nodeMoveDisk().same!(original, copy, { since, ...(signal ? { signal } : {}) });
const not = (names: string, one = true) => ({ ok: false, reason: `${one ? '1 file is' : `${names.split(',').length} files are`} not the same in both (${names}).` });
beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'genie-same-')); original = join(root, 'here', 'orbit'); copy = join(root, 'there', 'orbit');
    await both('.env', 'KEY=1\n'); await both('src/a.ts', 'export const a = 1;\n'); await both('big.bin', Buffer.alloc(2_500_000, 7));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

describe('before the switch: the two must be the same', () => {
    it('they are, with paths the move had already written anew in the copy', async () => {
        await put(original, 'wt/.git', `gitdir: ${original}/.git/worktrees/wt\n`); await put(copy, 'wt/.git', `gitdir: ${copy}/.git/worktrees/wt\n`, LATER);
        expect(await look()).toEqual({ ok: true });
    });
    it('a link into the workspace leads into the copy, and one out of it where it led', async () => {
        await symlink(join(original, 'src'), join(original, 'inside'), 'junction'); await symlink(join(copy, 'src'), join(copy, 'inside'), 'junction');
        for (const base of [original, copy]) await symlink(join(root, 'nowhere'), join(base, 'out'), 'junction');
        expect(await look()).toEqual({ ok: true });
        await unlink(join(copy, 'inside')); await symlink(root, join(copy, 'inside'), 'junction');
        expect(await look()).toEqual(not('"inside"'));
    });
    it('the person changed a file of the original while Genie was off', async () => {
        await put(original, 'src/a.ts', 'export const a = 2;\n', LATER);
        expect(await look()).toEqual(not('"src/a.ts"'));
    });
    it('a power cut left zeros in the last part of a large file of the copy, with its size and time', async () => {
        const torn = Buffer.alloc(2_500_000, 7); torn.fill(0, 2_400_000);
        await put(copy, 'big.bin', torn);
        expect(await look()).toEqual(not('"big.bin"'));
    });
    it('bytes that are no text are compared as they are: é and è of an old encoding are two', async () => {
        await put(original, 'old.txt', Buffer.from([0x63, 0x61, 0x66, 0xe9])); await put(copy, 'old.txt', Buffer.from([0x63, 0x61, 0x66, 0xe8]));
        expect(await look()).toEqual(not('"old.txt"'));
    });
    it('what only one of them has, file or folder, counts on either side', async () => {
        await put(original, 'new.md', 'mine'); await put(copy, 'notes/b.md', 'mine');
        expect(await look()).toEqual(not('"new.md", "notes/b.md"', false));
    });
    it('of many it names three', async () => {
        for (const n of [1, 2, 3, 4, 5]) await put(original, `n${n}.md`, 'x');
        expect(await look()).toEqual({ ok: false, reason: '5 files are not the same in both ("n1.md", "n2.md", "n3.md" and 2 more).' });
    });
    it('one of them cannot be read: that is no yes', async () => {
        await rm(copy, { recursive: true });
        expect(await look()).toMatchObject({ ok: false, reason: expect.stringContaining('could not be compared') });
    });
    it('a Cancel ends it', async () => {
        const stop = new AbortController(); stop.abort();
        expect(await look(null, stop.signal)).toMatchObject({ ok: false });
    });
});

describe('after the switch: may the original go to the trash', () => {
    // The system's own time of the original's files is now, so "since" is after it here.
    const SINCE = () => Date.now() + 1_000, AFTER = () => new Date(Date.now() + 60_000);
    it('yes, where the copy went on since', async () => {
        await put(copy, 'src/a.ts', 'export const a = 3;\n', AFTER()); await put(copy, 'notes/new.md', 'new', AFTER());
        expect(await look(SINCE())).toEqual({ ok: true });
    });
    it('no, where the original was changed since', async () => {
        await put(copy, 'src/a.ts', 'export const a = 3;\n', AFTER());
        await appendFile(join(original, 'src', 'a.ts'), '// mine\n');
        expect(await look(Date.now() - 60_000)).toEqual(not('"src/a.ts"'));
    });
    it('no, where the copy differs and nobody changed it: it was never whole', async () => {
        await put(copy, 'big.bin', Buffer.alloc(2_500_000));
        expect(await look(SINCE())).toEqual(not('"big.bin"'));
    });
    it('no, where the original has a file that the copy has not', async () => {
        await unlink(join(copy, '.env'));
        expect(await look(SINCE())).toEqual(not('".env"'));
    });
});

describe('what stands at a path', () => {
    const see = (p: string) => nodeMoveDisk().see!(p);
    it('files, nothing in it, gone from a folder that is there, or not to be seen', async () => {
        await mkdir(join(root, 'empty'));
        expect([await see(original), await see(join(root, 'empty')), await see(join(root, 'gone')), await see(join(root, 'not', 'there'))]).toEqual(['files', 'empty', 'gone', 'unseen']);
    });
    it('a disk has a mark that stays, and none when it is not there', async () => {
        const mark = (p: string) => nodeMoveDisk().mark!(p);
        expect(await mark(root)).toMatch(/^[0-9]+:[0-9-]+:[0-9]+$/);
        expect(await mark(root)).toBe(await mark(root));
        expect(await mark(join(root, 'gone'))).toBeNull();
    });
});
