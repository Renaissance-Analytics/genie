import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { filesUnder, unlessGone } from '../scripts/files-under.mjs';

/** The app checks search the folders of a Genie that still runs: `account-key` was red over a folder made for a moment, which went away during the search. */
let dir: string;
const put = (name: string, text = 'x') => { mkdirSync(join(dir, name, '..'), { recursive: true }); writeFileSync(join(dir, name), text); };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'files-under-')); put('a.txt'); put('moment/deep/b.txt'); put('z/c.txt', 'the key'); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const names = () => [...filesUnder(dir)].map((f) => f.name).sort();

it('finds every file, in every folder', () => {
    expect(names()).toEqual(['a.txt', 'moment/deep/b.txt', 'z/c.txt']);
    expect([...filesUnder(dir)].find((f) => f.name === 'z/c.txt')).toEqual({ path: join(dir, 'z', 'c.txt'), name: 'z/c.txt', file: true });
});

it.each(['moment', 'moment/deep'])('a folder that goes away after it was listed (%s) is passed over, and what comes after it is still found', (goes) => {
    const list = (at: string) => { const all = readdirSync(at, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); if (join(at) === join(dir, goes, '..')) rmSync(join(dir, goes), { recursive: true }); return all; };
    expect([...filesUnder(dir, { list })].map((f) => f.name)).toEqual(['a.txt', 'z/c.txt']);
});

it('a file that goes away before it is read is passed over too; one that is there is read', () => {
    const read = [...filesUnder(dir)].map((f) => { if (f.name === 'a.txt') rmSync(f.path); return [f.name, unlessGone(() => readFileSync(f.path, 'utf8'))]; });
    expect(Object.fromEntries(read)).toEqual({ 'a.txt': null, 'moment/deep/b.txt': 'x', 'z/c.txt': 'the key' });
});

it('any other error is not passed over: what could not be read was not searched', () => {
    const no = Object.assign(new Error('EACCES'), { code: 'EACCES' });
    const list = (at: string) => { if (at === join(dir, 'moment')) throw no; return readdirSync(at, { withFileTypes: true }); };
    expect(() => [...filesUnder(dir, { list })]).toThrow(no);
    expect(() => unlessGone(() => { throw no; })).toThrow(no);
});

it('a start that is not there is an error, never an empty folder', () => {
    expect(() => [...filesUnder(join(dir, 'none'))]).toThrow(/ENOENT/);
});

it('leaves out what it is told to, and goes only as deep as it is told to', () => {
    expect([...filesUnder(dir, { skip: (name) => name === 'moment' })].map((f) => f.name).sort()).toEqual(['a.txt', 'z/c.txt']);
    expect([...filesUnder(dir, { depth: 1 })].map((f) => f.name).sort()).toEqual(['a.txt', 'z/c.txt']);
    expect([...filesUnder(dir, { depth: 0 })].map((f) => f.name)).toEqual(['a.txt']);
});
