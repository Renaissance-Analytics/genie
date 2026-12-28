import { describe, expect, it } from 'vitest';
import type { LoadOwner } from '../src/core/computer-load.js';
import { ENDED_UNSEEN, LoadAttribution, STAYS_MS, type RawGroup, type RawProcess, type RawReading } from '../src/core/load-attribution.js';

/** WHOSE EACH PROGRAM IS (Tynn #1439): from what the system says and what Genie started, with no system in the test. */

const GENIE: LoadOwner = { kind: 'genie', id: 'host', name: 'Genie', workspace: null };
const NOVA: LoadOwner = { kind: 'agent', id: 'a1', name: 'nova', workspace: 'shop', agent: 'a1' };
const p = (pid: number, parent: number, name: string, cpuMs: number, more: Partial<RawProcess> = {}): RawProcess => ({ pid, parent, name, cpuMs, startedAtMs: pid * 10, memoryBytes: 1000, ...more });
const raw = (atMs: number, processes: RawProcess[], more: Partial<RawReading> = {}): RawReading => ({ run: 'r1', atMs, cores: 4, busyMs: atMs, memoryBytes: 1e9, memoryUsedBytes: 1e8, processes, groups: [], ...more });
const fresh = () => new LoadAttribution({ owner: GENIE, pids: () => [10] });
const group = (more: Partial<RawGroup> = {}): RawGroup => ({ key: 'g1', cpuMs: 0, started: 0, missed: 0, live: [], ended: [], ...more });
const of = (r: ReturnType<LoadAttribution['read']>, id: string) => r.owners.find((o) => o.owner.id === id);

describe('whose a program is', () => {
    it('is its parent’s, and stays so when the parent has ended', () => {
        const a = fresh();
        a.add({ key: 'agent', owner: NOVA, pid: 20, group: null, notCounted: null });
        a.read(raw(1000, [p(1, 0, 'init', 0), p(10, 1, 'genie', 5), p(20, 10, 'claude', 5), p(30, 20, 'sh', 1), p(40, 30, 'server', 1)]));
        const r = a.read(raw(3000, [p(1, 0, 'init', 0), p(10, 1, 'genie', 5), p(20, 10, 'claude', 5), p(40, 1, 'server', 700)]));
        expect(of(r, 'a1')!.live.map((x) => x.pid)).toEqual([20, 40]);
        expect(of(r, 'a1')!.cpuMs).toBe(699);
        expect(of(r, 'host')!.live.map((x) => x.pid)).toEqual([10]);
    });

    it('is not a younger parent’s: that one only has the number of the one that ended', () => {
        const a = fresh();
        a.add({ key: 'agent', owner: NOVA, pid: 20, group: null, notCounted: null });
        const r = a.read(raw(1000, [p(10, 1, 'genie', 0), p(20, 10, 'claude', 0, { startedAtMs: 900 }), p(15, 20, 'old', 0, { startedAtMs: 100 })]));
        expect(of(r, 'a1')!.live.map((x) => x.pid)).toEqual([20]);
        expect(r.orphans.map((x) => x.pid)).toEqual([15]);
    });

    it('lists a program whose parent has ended and nobody is named for, but none of the system’s', () => {
        const r = fresh().read(raw(1000, [p(1, 0, 'init', 0, { system: true }), p(50, 1, 'dev-server', 9), p(51, 1, 'sshd', 9, { system: true }), p(52, 999, 'lost', 1)], { reapers: [1] }));
        expect(r.orphans.map((x) => x.name)).toEqual(['dev-server', 'lost']);
        expect(r.others.map((o) => o.name).sort()).toEqual(['dev-server', 'init', 'lost', 'sshd']);
    });

    it('is the agent’s by what prism wrote into its environment, where no parent says it any more', () => {
        const a = fresh();
        a.add({ key: 'agent', owner: NOVA, pid: 20, group: null, notCounted: null });
        const r = a.read(raw(1000, [p(10, 1, 'genie', 0), p(20, 10, 'watch', 0), p(21, 20, 'claude', 0), p(60, 1, 'detached', 0), p(61, 1, 'mine', 0)], { cookieOf: (pid) => (pid === 21 || pid === 60 ? 'tree-7' : null) }));
        expect(of(r, 'a1')!.live.map((x) => x.pid)).toEqual([20, 21, 60]);
    });
});

describe('the system’s own count', () => {
    it('has the programs that came and went between two looks, by name, and those nobody could look at', () => {
        const a = fresh();
        a.add({ key: 'agent', owner: NOVA, pid: 20, group: 'g1', notCounted: null });
        a.read(raw(1000, [p(10, 1, 'genie', 0), p(20, 10, 'claude', 0)], { groups: [group({ started: 1, live: [20] })] }));
        const r = a.read(raw(3000, [p(10, 1, 'genie', 0), p(20, 10, 'claude', 50)], { groups: [group({ cpuMs: 1050, started: 301, missed: 20, live: [20], ended: [{ name: 'git', count: 280, cpuMs: 900, example: 'git status' }] })] }));
        const o = of(r, 'a1')!;
        expect([o.cpuMs, o.started, o.atLeast]).toEqual([1050, 301, false]);
        expect(o.programs.map((x) => [x.name, x.count, x.cpuMs])).toEqual([['git', 280, 900], ['claude', 1, 50], [ENDED_UNSEEN, 20, 100]]);
    });

    it('is not added to what was looked at: each program counts once', () => {
        const a = fresh();
        a.add({ key: 'agent', owner: NOVA, pid: 20, group: 'g1', notCounted: 'one was there before' });
        const at = (t: number, inside: number, outside: number) => a.read(raw(t, [p(10, 1, 'genie', 0), p(20, 10, 'claude', inside), p(30, 20, 'before', outside)], { groups: [group({ cpuMs: inside, started: 1, live: [20] })] }));
        at(1000, 0, 100); at(3000, 10, 200);
        const x = of(at(5000, 20, 300), 'a1')!, y = of(at(7000, 520, 800), 'a1')!;
        expect(y.cpuMs - x.cpuMs).toBe(1000);
        expect(y.notCounted).toBe('one was there before');
    });

    it('of nobody is Genie’s own, and what is in it is not added a second time from the looks', () => {
        const a = fresh();
        const at = (t: number, cpu: number) => a.read(raw(t, [p(10, 1, 'genie', 0), p(40, 10, 'git', cpu)], { groups: [group({ key: 'rest', cpuMs: cpu, started: 1, live: [40] })] }));
        at(1000, 50);
        expect(of(at(3000, 200), 'host')!.cpuMs).toBe(200);
    });

    it('of nobody that is let go stays in Genie’s own number, and what still runs goes on from there', () => {
        const a = fresh();
        const rest = group({ key: 'spawn/rest', cpuMs: 900, started: 5, missed: 2, live: [40], ended: [{ name: 'git', count: 2, cpuMs: 300, example: null }] });
        a.read(raw(1000, [p(10, 1, 'genie', 0), p(40, 10, 'node', 500)], { groups: [rest] }));
        const x = of(a.read(raw(3000, [p(10, 1, 'genie', 1000), p(40, 10, 'node', 500)], { groups: [rest] })), 'host')!;
        const y = of(a.read(raw(5000, [p(10, 1, 'genie', 1000), p(40, 10, 'node', 560)])), 'host')!;
        expect([x.cpuMs, y.cpuMs]).toEqual([1900, 1960]);
        expect([x.started, y.started]).toEqual([5, 5]);
        const named = (o: typeof x) => Object.fromEntries(o.programs.map((q) => [q.name, [q.count, q.cpuMs]]));
        expect(named(x)).toMatchObject({ git: [2, 300], [ENDED_UNSEEN]: [2, 100] });
        expect(named(y)).toMatchObject({ git: [2, 300], [ENDED_UNSEEN]: [2, 100] });
    });

    it('of nobody that is let go stays in Genie’s own number also where the system gives the CPU alone', () => {
        const a = fresh(), rest = group({ key: 'rest', cpuMs: 900, live: [40], cpuOnly: true });
        a.read(raw(1000, [p(10, 1, 'genie', 0), p(40, 10, 'node', 500)], { groups: [rest] }));
        const x = of(a.read(raw(3000, [p(10, 1, 'genie', 1000), p(40, 10, 'node', 500)], { groups: [rest] })), 'host')!;
        const y = of(a.read(raw(5000, [p(10, 1, 'genie', 1000), p(40, 10, 'node', 560)])), 'host')!;
        expect([x.cpuMs, y.cpuMs]).toEqual([1900, 1960]);
    });

    it('of nobody is Genie’s own, and one that waits for its owner is shown nowhere yet', () => {
        const r = fresh().read(raw(1000, [p(10, 1, 'genie', 0)], { groups: [group({ key: 'rest', cpuMs: 40, started: 4 }), group({ key: 'new', cpuMs: 900, started: 1, waiting: true })] }));
        expect(of(r, 'host')!.cpuMs).toBe(40);
        expect(r.owners).toHaveLength(1);
    });
});

describe('Linux hands an ended program’s CPU to the parent that waited for it', () => {
    it('so a short one is in the agent’s CPU, and one that was looked at is not counted twice', () => {
        const a = fresh();
        a.add({ key: 'agent', owner: NOVA, pid: 20, group: null, notCounted: null });
        a.read(raw(1000, [p(10, 1, 'genie', 0), p(20, 10, 'claude', 0, { endedCpuMs: 0 })]));
        a.read(raw(3000, [p(10, 1, 'genie', 0), p(20, 10, 'claude', 0, { endedCpuMs: 0 }), p(30, 20, 'build', 400)]));
        // The build ended with 500 and forty short ones used 300: 800 were handed over.
        const r = a.read(raw(5000, [p(10, 1, 'genie', 0), p(20, 10, 'claude', 0, { endedCpuMs: 800 })]));
        expect(of(r, 'a1')!.cpuMs).toBe(800);
        expect(of(r, 'host')?.cpuMs ?? 0).toBe(0);
    });

    it('and Genie is not given what its agent used when the agent ends', () => {
        const a = fresh();
        a.add({ key: 'agent', owner: NOVA, pid: 20, group: null, notCounted: null });
        a.read(raw(1000, [p(10, 1, 'genie', 0, { endedCpuMs: 0 }), p(20, 10, 'claude', 0)]));
        a.read(raw(3000, [p(10, 1, 'genie', 0, { endedCpuMs: 0 }), p(20, 10, 'claude', 2000)]));
        const r = a.read(raw(5000, [p(10, 1, 'genie', 0, { endedCpuMs: 2000 })]));
        expect(of(r, 'host')?.cpuMs ?? 0).toBe(0);
    });
});

describe('an agent that is gone', () => {
    it('leaves its programs as left over, still named after it, and their use goes on from where it was', () => {
        const a = fresh();
        a.add({ key: 'agent:a1#3', owner: NOVA, pid: 20, group: null, notCounted: null });
        a.read(raw(1000, [p(10, 1, 'genie', 0), p(20, 10, 'claude', 0), p(30, 20, 'server', 10)]));
        a.gone('agent:a1#3');
        const r = a.read(raw(3000, [p(10, 1, 'genie', 0), p(30, 1, 'server', 60)]));
        const left = r.owners.find((o) => o.owner.kind === 'left-over')!;
        expect(left.owner).toMatchObject({ name: 'nova', workspace: 'shop', agent: 'a1', id: 'agent:a1#3' });
        expect(left.live.map((x) => x.pid)).toEqual([30]);
        expect([left.cpuMs, left.was]).toEqual([50, 'agent:a1']);
    });

    it('without programs stays a moment, and then its count is let go, once', () => {
        const a = fresh();
        a.add({ key: 'agent', owner: NOVA, pid: 20, group: 'g1', notCounted: null });
        const at = (t: number, live: number[]) => a.read(raw(t, [p(10, 1, 'genie', 0), ...live.map((x) => p(x, 10, 'claude', 5))], { groups: [group({ cpuMs: 500, started: 9, live })] }));
        at(1000, [20]);
        a.gone('agent');
        expect(of(at(3000, []), 'a1')!.cpuMs).toBe(500);
        expect(a.letGo()).toEqual([]);
        const r = at(3000 + STAYS_MS, []);
        expect(of(r, 'a1')).toBeUndefined();
        expect(of(r, 'host')?.cpuMs ?? 0).toBe(0);
        expect(a.letGo()).toEqual(['g1']);
        expect(a.letGo()).toEqual([]);
    });
});
