import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classifyDataPath } from '../src/main/data-root.js';
import { AskedList } from '../src/main/asked-list.js';

/** WHAT AGENTS ASKED THE PERSON FOR IS NEVER WRITTEN OVER (Tynn #1394): the list and its file, for each state the file can be in. */
let dir = '', file = '', logs: string[] = [];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'asked-')); file = join(dir, 'asked.json'); logs = []; });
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
    it('its name is one Genie knows in its data folder', () => {
        expect(classifyDataPath('runtime/council-changes.json.corrupt-1700000000000')).not.toBeNull();
    });
});
