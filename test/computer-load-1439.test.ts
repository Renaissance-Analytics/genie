import { describe, expect, it } from 'vitest';
import { ComputerLoad, KEPT_MS, onlyOf, type LoadOwner, type LoadProcess, type MachineReading, type OwnerReading } from '../src/core/computer-load.js';

/** Tynn #1439: what uses the computer, and who started it. Counters as a reader gives them, every two seconds. */
const T = Date.UTC(2026, 11, 28, 4, 0, 0);
const atlas: LoadOwner = { kind: 'agent', id: 'a1', name: 'atlas', workspace: 'orbit' };
const nova: LoadOwner = { kind: 'agent', id: 'a2', name: 'nova', workspace: 'harbor' };
const genie: LoadOwner = { kind: 'genie', id: 'host', name: 'Genie', workspace: null };
const proc = (pid: number, name: string, more: Partial<LoadProcess> = {}): LoadProcess => ({ pid, parent: 1, name, command: `${name} run`, startedAtMs: T, cpuMs: 0, memoryBytes: 10, ...more });
const of = (owner: LoadOwner, cpuMs: number, more: Partial<OwnerReading> = {}): OwnerReading => ({ owner, cpuMs, started: 0, atLeast: false, live: [], programs: [], notCounted: null, ...more });
const at = (sec: number, busyMs: number, owners: OwnerReading[], more: Partial<MachineReading> = {}): MachineReading => ({
    run: 'r1', atMs: T + sec * 1000, cores: 8, busyMs, memoryBytes: 1000, memoryUsedBytes: 500, owners, others: [], orphans: [], ...more,
});
const fed = (...readings: MachineReading[]): ComputerLoad => { const load = new ComputerLoad(); for (const r of readings) load.add(r); return load; };

describe('who uses the computer now', () => {
    it('hundreds of programs that lived less than a second are under the agent that started them', () => {
        const now = fed(at(0, 0, [of(atlas, 100)]), at(10, 21_000, [of(atlas, 20_100, { started: 300, live: [proc(5, 'node')], programs: [{ name: 'git', count: 300, cpuMs: 19_500 }, { name: 'node', count: 1, cpuMs: 500 }] })])).now()!;
        expect(now.owners[0]).toMatchObject({ owner: atlas, cores: 2, cpuMs: 20_000, started: 300, memoryBytes: 10 });
        expect(now.owners[0]!.programs[0]).toEqual({ name: 'git', count: 300, cpuMs: 19_500 });
        expect(now.busyCores).toBe(2.1);
    });
    it('the biggest comes first, and only the last ten seconds count', () => {
        const now = fed(at(0, 0, [of(atlas, 0), of(nova, 0)]), at(10, 0, [of(atlas, 50_000), of(nova, 0)]), at(20, 0, [of(atlas, 50_100), of(nova, 5000)])).now()!;
        expect(now.owners.map((o) => [o.owner.name, o.cpuMs])).toEqual([['nova', 5000], ['atlas', 100]]);
    });
    it('one reading is no answer yet', () => {
        expect(new ComputerLoad().now()).toBeNull();
        expect(fed(at(0, 0, [])).now()).toBeNull();
    });
    it('somebody whose counters began again is not less than nothing', () => {
        const now = fed(at(0, 0, [of(atlas, 9000, { started: 9 })]), at(10, 0, [of(atlas, 400, { started: 1 })])).now()!;
        expect(now.owners[0]).toMatchObject({ cpuMs: 400, started: 1 });
    });
});

describe('what could not be counted is said, never hidden', () => {
    it('what the machine was busy with and nobody is named for stands by itself', () => {
        const now = fed(at(0, 0, [of(atlas, 0)], { others: [{ name: 'dockerd', count: 1, cpuMs: 0, memoryBytes: 5 }] }), at(10, 40_000, [of(atlas, 10_000)], { others: [{ name: 'dockerd', count: 1, cpuMs: 20_000, memoryBytes: 5 }] })).now()!;
        expect(now.others).toEqual([{ name: 'dockerd', count: 1, cores: 2, memoryBytes: 5 }]);
        expect(now.notAssignedCores).toBeCloseTo(1);
    });
    it('an owner that is not counted in full says so, beside its name', () => {
        const why = 'ran before Genie could count it, so programs that ended quickly are missing';
        const now = fed(at(0, 0, [of(atlas, 0, { notCounted: why })]), at(10, 0, [of(atlas, 5, { notCounted: why })])).now()!;
        expect(now.notCounted).toEqual([`atlas: ${why}`]);
        expect(now.owners[0]!.notCounted).toBe(why);
    });
    it('a reader that ended leaves a gap with its times, and its counters are not taken for the new one\'s', () => {
        const load = fed(at(0, 0, [of(atlas, 0)]), at(10, 90_000, [of(atlas, 80_000)]), at(40, 200_000, [of(atlas, 90_000)], { run: 'r2' }));
        expect(load.now()).toBeNull();
        load.add(at(50, 201_000, [of(atlas, 91_000)], { run: 'r2' }));
        expect(load.now()!.owners[0]!.cpuMs).toBe(1000);
        expect(load.now()!.notCounted).toEqual(['everything from 04:00:10 to 04:00:40 UTC: the reader was not running']);
    });
    it('programs whose parent has ended are listed with what they cost', () => {
        const orphan = proc(77, 'chrome', { cpuMs: 60_000, memoryBytes: 900 });
        expect(fed(at(0, 0, []), at(10, 0, [], { orphans: [orphan] })).now()!.orphans).toEqual([orphan]);
    });
});

describe('the last hour', () => {
    it('in steps of ten seconds, and nothing older', () => {
        const load = new ComputerLoad();
        for (let s = 0; s <= 4000; s += 2) load.add(at(s, s * 1000, [of(atlas, s * 500, { started: s })]));
        const { steps, names } = load.history();
        expect(steps.length).toBe(360);
        expect(steps.every((s) => s.toMs - s.fromMs === 10_000 && s.toMs > T + 4_000_000 - KEPT_MS)).toBe(true);
        expect(steps[0]!.owners).toEqual([{ key: 'agent:a1', cores: 0.5, started: 10 }]);
        expect(names.get('agent:a1')).toEqual(atlas);
    });
    it('no step reaches over a gap, and a name goes with its last step', () => {
        const load = fed(at(0, 0, [of(nova, 0)]), at(10, 0, [of(nova, 10)]), at(15, 0, []), at(30, 0, [], { run: 'r2' }), at(40, 0, [], { run: 'r2' }));
        expect(load.history().steps.map((s) => [(s.fromMs - T) / 1000, (s.toMs - T) / 1000])).toEqual([[0, 10], [30, 40]]);
        expect(load.history().names.has('agent:a2')).toBe(true);
        load.add(at(3700, 0, [], { run: 'r2' }));
        expect(load.history().names.has('agent:a2')).toBe(false);
    });
});

describe('any other agent', () => {
    it('gets its own, and nobody else\'s name, command or number', () => {
        const now = fed(at(0, 0, []), at(10, 9000, [
            of(atlas, 10, { live: [proc(1, 'mine')] }), of(nova, 4321, { live: [proc(2, 'theirs')], notCounted: 'a gap' }), of(genie, 5),
        ], { others: [{ name: 'dockerd', count: 1, cpuMs: 1, memoryBytes: 1 }], orphans: [proc(3, 'left')] })).now()!;
        const own = onlyOf(now, (o) => o.kind === 'agent' && o.id === 'a1');
        expect(own.owners.map((o) => o.owner.name)).toEqual(['atlas']);
        expect(JSON.stringify(own)).not.toMatch(/nova|harbor|theirs|4321|dockerd|left|Genie|busy/);
    });
});
