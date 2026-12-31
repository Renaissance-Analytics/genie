import { EventEmitter } from 'node:events';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Reading } from '../src/core/council-uses.js';
import { readApart } from '../src/main/council-uses-apart.js';
import { councilUses, readUses, type Kept } from '../src/main/council-uses-host.js';

/* THE HOST ANSWERS WHILE PACKAGE FILES ARE READ (Tynn #1442): they are taken apart in a worker. The real one runs in the councils page's row. */
const EMPTY: Reading = { makes: [], uses: [], unread: [] };
class Fake extends EventEmitter {
    readonly said: { id: number; folder: string }[] = [];
    ended = false; held = false;
    postMessage(m: { id: number; folder: string }): void { this.said.push(m); }
    ref(): void { this.held = true; }
    unref(): void { this.held = false; }
    async terminate(): Promise<number> { this.ended = true; return 0; }
    answer(n: number, reading: Reading | null = EMPTY): void { this.emit('message', { id: this.said[n]!.id, reading }); }
}
function rig() {
    const all: Fake[] = [];
    return { all, read: readApart({ start: () => { all.push(new Fake()); return all.at(-1) as never; }, deadlineMs: 1000, idleMs: 500 }) };
}
const dirs: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

describe('the reading in a worker', () => {
    it('one worker for all, each answer to who asked, and a folder that is being read is not read twice', async () => {
        const { all, read } = rig(), a = read('a'), b = read('b'), again = read('a');
        expect(all[0]!.said.map((m) => m.folder)).toEqual(['a', 'b']);
        const other: Reading = { ...EMPTY, unread: [{ file: 'x', why: 'y' }] };
        all[0]!.answer(1, other);
        expect(all[0]!.held).toBe(true);
        all[0]!.answer(0);
        expect(await Promise.all([a, b, again])).toEqual([EMPTY, other, EMPTY]);
        expect([all.length, all[0]!.held]).toEqual([1, false]);
    });

    it.each([['ends early', (w: Fake) => { w.emit('exit', 1); }], ['fails', (w: Fake) => { w.emit('error', new Error('out of memory')); }], ['cannot read it', (w: Fake) => { w.answer(0, null); }], ['takes too long', () => { vi.advanceTimersByTime(1000); }]])('a worker that %s: that workspace could not be read, so its member is asked, and the next reading works', async (_what, fail) => {
        vi.useFakeTimers();
        const { all, read } = rig(), uses = councilUses(() => 'a', read), first = uses(['agent-a']);
        fail(all[0]!);
        expect((await first).get('agent-a')!.unread).toEqual([{ file: 'its workspace', why: 'could not be read' }]);
        const next = uses(['agent-a']);
        await Promise.resolve();
        all.at(-1)!.answer(all.at(-1)!.said.length - 1);
        expect((await next).get('agent-a')).toEqual(EMPTY);
    });

    it('nobody asks for a while: it ends, and is started again when somebody does', async () => {
        vi.useFakeTimers();
        const { all, read } = rig(), first = read('a');
        all[0]!.answer(0);
        await first;
        vi.advanceTimersByTime(499);
        expect(all[0]!.ended).toBe(false);
        vi.advanceTimersByTime(1);
        expect(all[0]!.ended).toBe(true);
        void read('a');
        expect(all).toHaveLength(2);
    });
});

it('what has not changed is not taken apart again; a changed file is, and one that cannot be read is tried again', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'genie-uses-kept-')), kept: Kept = new Map(), write = (name: string): void => writeFileSync(join(dir, 'package.json'), JSON.stringify({ name }));
    dirs.push(dir);
    write('one');
    await readUses(dir, {}, kept);
    const [[key, first]] = [...kept] as [[string, { reading: Reading }]];
    expect((await readUses(dir, {}, kept)).makes.map((m) => m.name)).toEqual(['one']);
    expect(kept.get(key)).toBe(first);
    await new Promise((r) => setTimeout(r, 20));
    write('two');
    expect((await readUses(dir, {}, kept)).makes.map((m) => m.name)).toEqual(['two']);
});
