import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { classifyDataPath } from '../src/main/data-root.js';
import { AskedList } from '../src/main/asked-list.js';

/** The disk's own refusals, one step at a time: the real functions unless a test names one. A write that fails leaves its beginning. */
const disk = vi.hoisted(() => ({ refuses: null as string | null }));
vi.mock('node:fs', async (original) => {
    const real = await original<typeof import('node:fs')>();
    const over = Object.fromEntries((['copyFileSync', 'writeFileSync', 'renameSync'] as const).map((step) => [step, (...args: unknown[]) => {
        if (disk.refuses !== step) return (real[step] as (...a: unknown[]) => unknown)(...args);
        if (step === 'writeFileSync') real.writeFileSync(args[0] as string, '[{');
        throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    }]));
    return { ...real, ...over, default: { ...real, ...over } };
});

/** WHAT AGENTS ASKED THE PERSON FOR IS NEVER WRITTEN OVER (Tynn #1394): the list and its file, for each state the file can be in. */
let dir = '', file = '', logs: string[] = [];
beforeEach(() => { disk.refuses = null; dir = mkdtempSync(join(tmpdir(), 'asked-')); file = join(dir, 'asked.json'); logs = []; });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
interface Entry { readonly id: string }
const open = () => new AskedList<Entry>(file, 'the changes', (e) => typeof e?.id === 'string', (line) => { logs.push(line); }, () => 1_700_000_000_000);
const onDisk = (name = file): unknown => JSON.parse(readFileSync(name, 'utf8'));

it('no file is an empty list, and nothing is said about it', async () => {
    const list = open();
    expect([list.all, list.load(), logs]).toEqual([[], true, []]);
    await list.add({ id: 'a' });
    expect(onDisk()).toEqual([{ id: 'a' }]);
    expect(open().all).toEqual([{ id: 'a' }]);
    expect(readdirSync(dir)).toEqual(['asked.json']);
});

it('ONE THAT CANNOT BE READ is not written over, and is read again', async () => {
    // There, and not to be read.
    mkdirSync(file);
    const list = open();
    expect(list.load()).toBe(false);
    await expect(list.add({ id: 'b' })).rejects.toThrow('cannot be read right now');
    expect(list.all).toEqual([]);
    rmdirSync(file);
    writeFileSync(file, JSON.stringify([{ id: 'a' }]));
    expect(list.load()).toBe(true);
    await list.add({ id: 'b' });
    expect(onDisk()).toEqual([{ id: 'a' }, { id: 'b' }]);
});

describe('A DAMAGED ONE is set aside whole', () => {
    it.each([
        ['cut off', '[{"id":"a"},{"i', []], ['empty, as after a power cut', '', []], ['another shape', '{"id":"a"}', []], ['one entry of it', '[{"id":"a"},{"no":1},null]', [{ id: 'a' }]],
    ])('%s', async (_what, text, left) => {
        writeFileSync(file, text);
        const list = open(), aside = `${file}.corrupt-1700000000000`;
        expect(list.all).toEqual(left);
        expect(readFileSync(aside, 'utf8')).toBe(text);
        expect(logs.join()).toContain('damaged');
        // What was left of it is there at the next start too, before anything else is written.
        expect(open().all).toEqual(left);
        await list.add({ id: 'c' });
        expect(onDisk()).toEqual([...left, { id: 'c' }]);
        expect(readFileSync(aside, 'utf8')).toBe(text);
    });
    it.each(['copyFileSync', 'writeFileSync', 'renameSync'])('A STEP THAT FAILS (%s) leaves it where it is, whole, and it is read again', async (step) => {
        const text = '[{"id":"a"},{"no":1},{"id":"b"}]';
        writeFileSync(file, text);
        disk.refuses = step;
        const list = open();
        expect(list.load()).toBe(false);
        expect(readFileSync(file, 'utf8')).toBe(text);
        await expect(list.add({ id: 'c' })).rejects.toThrow('cannot be read right now');
        // Looked at again and again meanwhile, it leaves nothing beside the file.
        expect(readdirSync(dir)).toEqual(['asked.json']);
        disk.refuses = null;
        // The next start finds what waited, and so does the list that had to wait for it.
        expect(list.load()).toBe(true);
        expect(list.all).toEqual([{ id: 'a' }, { id: 'b' }]);
        expect(open().all).toEqual([{ id: 'a' }, { id: 'b' }]);
        expect(readFileSync(`${file}.corrupt-1700000000000`, 'utf8')).toBe(text);
        expect(readdirSync(dir)).toHaveLength(2);
    });
    it('its name is one Genie knows in its data folder', () => {
        expect(classifyDataPath('runtime/council-changes.json.corrupt-1700000000000')).not.toBeNull();
    });
});
