import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { recordOrRefuse, recordShutdown, type AtQuitLists } from '../src/main/shutdown-record.js';
import { Store } from '../src/main/store.js';
import { hostDrainAgents } from '../src/main/updates-host.js';

/**
 * WHO COMES BACK, WRITTEN BEFORE THE LAUNCHER IS ASKED (Tynn #1146), and taken back when it says no: the next restart, or a
 * crash, must not start an agent that was running then and that the person has stopped since.
 */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-record-1146-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

/** A record of these agents' sessions, `cut` of them in a turn. */
const of = (running: string[], cut: string[] = []) => (lists: AtQuitLists) => recordShutdown({
    agents: () => ['waiting', 'a', 'b', 'c'].map((id) => ({ id })),
    probe: (id) => (running.includes(id) ? { running: true, turnState: 'idle', inTurn: cut.includes(id) } : null),
    ...lists,
});
const onDisk = async (store: Store) => ({ running: [...(await store.readRunningAtQuit())].sort(), interrupted: [...(await store.readInterruptedAtQuit())].sort() });

describe('the record of an update that is then refused', () => {
    it('is taken back: the lists are what they were, and a restore that was under way goes on', async () => {
        const store = new Store(dir);
        await store.atQuitStep(of(['waiting'], ['waiting']));
        await store.beginRestore();
        const undo = await store.recordAtQuit(of(['a', 'b'], ['b']));
        expect(await onDisk(store)).toEqual({ running: ['a', 'b', 'waiting'], interrupted: ['b', 'waiting'] });
        await undo();
        expect(await onDisk(store)).toEqual({ running: ['waiting'], interrupted: ['waiting'] });
        expect(await store.restoreStarted('waiting')).toBe(true);
        expect(await onDisk(store)).toEqual({ running: [], interrupted: [] });
    });

    it('one whose start went through meanwhile is on no list after it', async () => {
        const store = new Store(dir);
        await store.atQuitStep(of(['waiting', 'c']));
        await store.beginRestore();
        const undo = await store.recordAtQuit(of([]));
        await store.restoreStarted('waiting');
        await undo();
        expect(await onDisk(store)).toEqual({ running: ['c'], interrupted: [] });
    });

    it('what was put on the lists or taken off them meanwhile stands', async () => {
        const store = new Store(dir);
        const first = await store.recordAtQuit(of([]));
        await first();
        await store.addToAtQuit('a', true);
        const undo = await store.recordAtQuit(of(['b'], ['b']));
        await store.addToAtQuit('c', false);
        await store.dropFromAtQuit('a');
        await undo();
        expect(await onDisk(store)).toEqual({ running: ['c'], interrupted: [] });
    });

    it('a later record is not touched', async () => {
        const store = new Store(dir);
        const undo = await store.recordAtQuit(of(['a']));
        await store.atQuitStep(of(['a', 'b']));
        await undo();
        expect((await onDisk(store)).running).toEqual(['a', 'b']);
    });

    it('one of its two files that cannot be written: refused, and the other is as it was', async () => {
        const store = new Store(dir);
        const failing = (lists: AtQuitLists) => of(['a'])({ ...lists, markInterruptedAtQuit: async () => { throw new Error('no space left'); } });
        await expect(store.recordAtQuit(failing)).rejects.toThrow('no space left');
        expect(await onDisk(store)).toEqual({ running: [], interrupted: [] });
    });
});

describe('a disk that does not answer', () => {
    it('is waited for only so long; what it writes after all is taken back', async () => {
        let writes!: (undo: () => Promise<void>) => void;
        let back = false;
        const going = recordOrRefuse(() => new Promise((r) => { writes = r; }), 20);
        await expect(going).rejects.toThrow('the disk did not answer');
        writes(async () => { back = true; });
        await new Promise((r) => setTimeout(r, 5));
        expect(back).toBe(true);
    });
});

describe('the host', () => {
    it('hands its record over, and its stop still writes one when nobody asked before', async () => {
        const order: string[] = [];
        const port = hostDrainAgents({
            agents: () => [], probe: () => null,
            record: async () => { order.push('record'); },
            recordFirst: async () => { order.push('record first'); return async () => { order.push('undo'); }; },
            stopAll: async () => { order.push('stop'); },
        });
        await (await port.record!())();
        await port.stopAll();
        expect(order).toEqual(['record first', 'undo', 'record', 'stop']);
    });

    it('writes it through the store, and says its stop from the yes on', () => {
        const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(host).toContain('recordFirst: () => recordOrRefuse((givenUp) => registryStore.recordAtQuit(');
        expect(host).toContain('stopping: (step, left) => stopSaid().step(step, left),');
        expect(host).toContain('const stopping = stopSaid();');
        expect(host).toContain('const env = launcherEnvFrom(process.env);');
    });
});
