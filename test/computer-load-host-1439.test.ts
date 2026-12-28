import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LoadOwner } from '../src/core/computer-load.js';
import type { RawGroup, RawProcess, RawReading } from '../src/core/load-attribution.js';
import { mintAgentId } from '../src/core/identity.js';
import { makeProcessTree } from '../src/core/process-tree.js';
import { AgentSession } from '../src/core/session.js';
import { openDurableStore } from '../src/core/thread-store.js';
import { AGAIN_MS, ComputerLoadHost, psRows, ptyOwnersOf, RESTARTED, TerminalOpeners, toldAside, type LoadTold, type Pty } from '../src/main/computer-load-host.js';
import type { LoadReader, PutAnswer } from '../src/main/load-reader.js';

/** What genie-host tells the reader and when (Tynn #1439), with a reader that only writes down what it was asked. */

class Fake implements LoadReader {
    said: string[] = [];
    on: Parameters<LoadReader['start']>[0] | null = null;
    answer: PutAnswer = { ok: true, why: null, had: 0 };
    run = 0;
    at = 0;
    constructor(readonly countsTrees = true) {}
    start(on: Parameters<LoadReader['start']>[0]): void { this.on = on; this.run += 1; this.said.push('start'); }
    put(key: string, pid: number, split: boolean): Promise<PutAnswer> { this.said.push(`put ${key} ${pid}${split ? ' split' : ''}`); return Promise.resolve(this.answer); }
    late = false;
    own(key: string, pid: number): Promise<boolean> { this.said.push(`own ${key} ${pid}`); return Promise.resolve(this.late); }
    drop(key: string): void { this.said.push(`drop ${key}`); }
    stop(): void { this.said.push('stop'); }
    read(processes: RawProcess[], groups: RawGroup[] = []): void {
        this.at += 2000;
        const raw: RawReading = { run: `r${this.run}`, atMs: this.at, cores: 4, busyMs: this.at, memoryBytes: 1e9, memoryUsedBytes: 1e8, processes, groups };
        this.on!.reading(raw);
    }
}
const row = (pid: number, parent: number, name: string, cpuMs = 0): RawProcess => ({ pid, parent, name, cpuMs, startedAtMs: 1, memoryBytes: 1 });
const settled = () => new Promise((r) => setTimeout(r, 0));
const TERMINAL: LoadOwner = { kind: 'terminal', id: 't1', name: 'Terminal bash', workspace: 'shop' };

function made(countsTrees = true) {
    const reader = new Fake(countsTrees), timers: Array<{ fn: () => void; ms: number }> = [], logged: string[] = [];
    const owners = new Map<string, LoadOwner>();
    const host = new ComputerLoadHost({
        reader, agent: (id) => (id === 'a1' ? { name: 'nova', workspace: 'shop' } : null), ptyOwners: () => (p: Pty) => owners.get(p.id) ?? null,
        log: (l) => { logged.push(l); }, later: (fn, ms) => { timers.push({ fn, ms }); return () => { /* not in this test */ }; },
    });
    host.start();
    const owner = (id: string) => host.now()!.owners.find((o) => o.owner.id === id);
    return { reader, timers, logged, owners, host, owner };
}

describe('an agent', () => {
    it('is counted the moment it is started, under its name and workspace', async () => {
        const { reader, host, owner } = made();
        host.agentStarted('a1', 3, [50]);
        expect(reader.said).toEqual(['start', 'put agent:a1#3 50']);
        await settled();
        const g = (cpuMs: number): RawGroup[] => [{ key: 'agent:a1#3', cpuMs, started: 1, missed: 0, live: [50], ended: [] }];
        reader.read([row(process.pid, 1, 'node'), row(50, process.pid, 'claude')], g(0));
        reader.read([row(process.pid, 1, 'node'), row(50, process.pid, 'claude')], g(2000));
        expect(owner('a1')).toMatchObject({ owner: { name: 'nova', workspace: 'shop', agent: 'a1' }, cores: 1, notCounted: null });
    });

    it('whose programs were there before says so, and one that could not be counted says why', async () => {
        for (const [answer, words] of [[{ ok: true, why: null, had: 2 }, /2 programs it had started before/], [{ ok: false, why: 'access denied', had: 0 }, /looked at every two seconds.*access denied/]] as const) {
            const { reader, host, owner } = made();
            reader.answer = answer;
            host.agentStarted('a1', 1, [50]);
            await settled();
            reader.read([row(50, process.pid, 'claude')]); reader.read([row(50, process.pid, 'claude')]);
            expect(owner('a1')!.notCounted).toMatch(words);
        }
    });

    it('is no gap on a system that counts no trees: its reader says once what it never sees', async () => {
        const { reader, host, owner } = made(false);
        reader.answer = { ok: false, why: 'no group', had: 0 };
        host.agentStarted('a1', 1, [50]);
        await settled();
        reader.read([row(50, process.pid, 'claude')]); reader.read([row(50, process.pid, 'claude', 5)]);
        expect(owner('a1')!.notCounted).toBeNull();
    });

    it('that has ended leaves what still runs as left over', async () => {
        const { reader, host } = made();
        host.agentStarted('a1', 1, [50]);
        await settled();
        reader.read([row(50, process.pid, 'claude'), row(60, 50, 'server')]);
        host.agentEnded('a1', 1);
        reader.read([row(60, 50, 'server')]);
        expect(host.now()!.owners.filter((o) => o.owner.kind === 'left-over').map((o) => [o.owner.name, o.processes.map((p) => p.pid)])).toEqual([['nova', [60]]]);
    });
});

describe('a spawn host and its terminals', () => {
    it('goes in before its first child, and each terminal is told apart once it is known whose it is', async () => {
        const { reader, host, owners } = made();
        host.spawnHost('terminals', 70);
        host.ptys([{ profile: 'terminals', id: 't1', pid: 71 }]);
        await settled();
        expect(reader.said).toEqual(['start', 'put spawn:terminals:70 70 split']);
        owners.set('t1', TERMINAL);
        reader.read([row(70, process.pid, 'node'), row(71, 70, 'bash')]);
        await settled();
        expect(reader.said.at(-1)).toBe('own spawn:terminals:70 71');
    });

    it('takes the agent that opened a terminal, also when that is known later', async () => {
        const { reader, host, owners, owner } = made();
        host.spawnHost('terminals', 70);
        owners.set('t1', TERMINAL);
        host.ptys([{ profile: 'terminals', id: 't1', pid: 71 }]);
        owners.set('t1', { ...TERMINAL, agent: 'a1' });
        await settled();
        reader.read([row(71, 70, 'bash')]); reader.read([row(71, 70, 'bash')]);
        expect(owner('t1')!.owner.agent).toBe('a1');
    });

    it('that had started something already is let go again, never counted later', async () => {
        const { reader, host, owners, logged, owner } = made();
        reader.answer = { ok: true, why: null, had: 1 };
        owners.set('t1', TERMINAL);
        host.spawnHost('terminals', 70);
        host.ptys([{ profile: 'terminals', id: 't1', pid: 71 }]);
        await settled();
        expect(reader.said).toContain('drop spawn:terminals:70');
        expect(reader.said.some((s) => s.startsWith('own'))).toBe(false);
        expect(logged.join()).toMatch(/terminals spawn host .* is not counted/);
        reader.read([row(71, 70, 'bash')]); reader.read([row(71, 70, 'bash')]);
        expect(owner('t1')!.notCounted).toMatch(/its spawn host had started something before Genie could count it/);
    });
});

describe('a spawn host that is started again', () => {
    it('takes the place of the one before: that one is let go', async () => {
        const { reader, host } = made();
        host.spawnHost('terminals', 70);
        host.spawnHost('supervised', 75);
        await settled();
        host.spawnHost('terminals', 80);
        await settled();
        expect(reader.said).toEqual(['start', 'put spawn:terminals:70 70 split', 'put spawn:supervised:75 75 split', 'drop spawn:terminals:70', 'put spawn:terminals:80 80 split']);
    });
});

describe('a terminal Genie knew too late', () => {
    it('says that its first seconds are with Genie’s own', async () => {
        const { reader, host, owners, owner } = made();
        reader.late = true;
        owners.set('t1', TERMINAL);
        host.spawnHost('terminals', 70);
        host.ptys([{ profile: 'terminals', id: 't1', pid: 71 }]);
        await settled();
        const all = [row(70, process.pid, 'node'), row(71, 70, 'bash')];
        reader.read(all); reader.read(all);
        expect(owner('t1')!.notCounted).toMatch(/first seconds.*with Genie’s own/);
    });
});

describe('a reading that comes before the counter’s answer', () => {
    it('is the agent’s, not Genie’s', async () => {
        const { reader, host, owner } = made();
        const genie = row(process.pid, 1, 'node');
        reader.read([genie]);
        host.agentStarted('a1', 3, [50]);
        reader.read([genie, row(50, process.pid, 'claude', 500)], [{ key: 'agent:a1#3', cpuMs: 500, started: 1, missed: 0, live: [50], ended: [] }]);
        expect(owner('a1')!.cpuMs).toBe(500);
        expect(owner('host')?.cpuMs ?? 0).toBe(0);
        await settled();
    });
});

describe('a counter that throws', () => {
    const bad = (): never => { throw new Error('the counter is broken'); };
    const broken: LoadTold = { agentStarted: bad, agentEnded: bad, spawnHost: bad, ptys: bad, stop: bad };

    it('stops no agent from starting', () => {
        const logged: string[] = [], told = toldAside(broken, (l) => { logged.push(l); });
        const dir = mkdtempSync(join(tmpdir(), 'genie-1439-'));
        let started = false;
        const session = new AgentSession({
            agentId: mintAgentId(), cwd: dir, store: openDurableStore(dir), onLaunched: (pids) => { told.agentStarted('a1', 1, pids); },
            processTree: makeProcessTree({ snapshot: () => [], killOne: () => { /* none */ }, snapshotAsync: () => Promise.resolve([]), killOneAsync: () => Promise.resolve(), captureSpawns: (fn, sink) => { fn(); sink.push(930_001); } }),
            driverFactory: () => ({ start: () => { started = true; }, prompt: () => { /* not here */ }, kill: () => { /* none */ }, cliSessionId: null }),
        });
        expect(() => { session.start(); }).not.toThrow();
        expect(started).toBe(true);
        expect(logged.join()).toMatch(/the counter is broken/);
        rmSync(dir, { recursive: true, force: true });
    });

    it('nor a terminal, a spawn host, or Genie from ending; and it is said once for each', () => {
        const logged: string[] = [], told = toldAside(broken, (l) => { logged.push(l); });
        for (const tell of [() => { told.spawnHost('terminals', 70); }, () => { told.ptys([]); }, () => { told.agentEnded('a1', 1); }, () => { told.stop(); }]) for (let i = 0; i < 3; i += 1) expect(tell).not.toThrow();
        expect(logged).toHaveLength(4);
    });
});

describe('a counter that ended by itself', () => {
    it('is started again, takes the agents up again, and never a spawn host: its terminals say so', async () => {
        const { reader, host, owners, timers, owner } = made();
        owners.set('t1', TERMINAL);
        host.agentStarted('a1', 1, [50]);
        host.spawnHost('terminals', 70);
        host.ptys([{ profile: 'terminals', id: 't1', pid: 71 }]);
        await settled();
        const all = [row(50, process.pid, 'claude'), row(70, process.pid, 'node'), row(71, 70, 'bash')];
        reader.read(all); reader.read(all);
        expect(owner('t1')!.notCounted).toBeNull();
        reader.on!.ended('it exited (1)');
        expect(timers.map((t) => t.ms)).toEqual([AGAIN_MS[0]]);
        reader.said = [];
        reader.answer = { ok: true, why: null, had: 4 };
        timers[0]!.fn();
        await settled();
        expect(reader.said).toEqual(['start', 'put agent:a1#1 50']);
        reader.read(all); reader.read(all);
        expect(owner('t1')!.notCounted).toBe(RESTARTED);
        expect(owner('a1')!.notCounted).toMatch(/4 programs/);
        // A terminal that is opened after it, by the same spawn host, is not counted either, and says so.
        owners.set('t2', { ...TERMINAL, id: 't2' });
        host.ptys([{ profile: 'terminals', id: 't1', pid: 71 }, { profile: 'terminals', id: 't2', pid: 72 }]);
        await settled();
        reader.read([...all, row(72, 70, 'bash')]);
        expect(reader.said).toEqual(['start', 'put agent:a1#1 50']);
        expect(owner('t2')!.notCounted).toBe(RESTARTED);
        expect(host.now()!.notCounted.join()).toMatch(/the reader was not running/);
    });

    it('is not started again after Genie has stopped it, and waits longer each time', () => {
        const { reader, host, timers } = made();
        for (let i = 0; i < 6; i += 1) { reader.on!.ended('x'); timers.at(-1)!.fn(); }
        expect(timers.map((t) => t.ms)).toEqual([...AGAIN_MS, AGAIN_MS.at(-1), AGAIN_MS.at(-1)]);
        host.stop();
        reader.on!.ended('stopped');
        expect(timers).toHaveLength(6);
    });
});

describe('the agent that opened a terminal', () => {
    it('is known though something else of Genie’s starts before that terminal has its number', () => {
        let there = [{ id: 't1', pid: 0 }];
        const openers = new TerminalOpeners(() => there);
        openers.opened('t1', 'nova');
        // Another program's start or end, while the terminal is still starting (Windows, in a real run).
        openers.changed();
        expect(openers.of('t1')).toBe('nova');
        there = [{ id: 't1', pid: 41 }];
        openers.changed();
        expect(openers.of('t1')).toBe('nova');
    });
    it('is forgotten when that terminal is gone, and no other', () => {
        let there = [{ id: 't1', pid: 41 }, { id: 't2', pid: 42 }];
        const openers = new TerminalOpeners(() => there);
        openers.opened('t1', 'nova'); openers.opened('t2', 'orla');
        there = [{ id: 't2', pid: 42 }];
        openers.changed();
        expect([openers.of('t1'), openers.of('t2'), openers.of('t3')]).toEqual([null, 'orla', null]);
    });
});

describe('whose a pty is', () => {
    const owner = ptyOwnersOf({
        terminals: [{ id: 't1', workspaceId: 'w1', shell: 'bash' }, { id: 't2', workspaceId: '__genie__', shell: 'bash' }],
        supervised: [{ id: 'p1', workspaceId: 'w1', name: 'queue', pid: 80 }, { id: 's1', workspaceId: 'w1', name: 'site server', pid: 81 }, { id: 'c', workspaceId: '__genie__', name: 'front door', pid: 82 }],
        kept: [{ id: 'p1', by: 'a1' }], openedBy: (id) => (id === 't1' ? 'a1' : null), workspace: (id) => (id === 'w1' ? 'shop' : null),
    });
    it('is said by Genie’s own lists: a terminal, a kept process and who added it, a site, the hosting', () => {
        expect(owner({ profile: 'terminals', id: 't1', pid: 1 })).toEqual({ kind: 'terminal', id: 't1', name: 'Terminal bash', workspace: 'shop', agent: 'a1' });
        expect(owner({ profile: 'terminals', id: 't2', pid: 2 })).toEqual({ kind: 'terminal', id: 't2', name: 'Terminal bash', workspace: null });
        expect(owner({ profile: 'supervised', id: 'x', pid: 80 })).toEqual({ kind: 'process', id: 'p1', name: 'queue', workspace: 'shop', agent: 'a1' });
        expect(owner({ profile: 'supervised', id: 'x', pid: 81 })).toEqual({ kind: 'site', id: 's1', name: 'site server', workspace: 'shop' });
        expect(owner({ profile: 'supervised', id: 'x', pid: 82 })).toEqual({ kind: 'service', id: 'c', name: 'front door', workspace: null });
        expect(owner({ profile: 'supervised', id: 'x', pid: 99 })).toBeNull();
    });
});

it('reads what macOS lists', () => {
    const rows = psRows('    1     0     0  12000 05-01:00:00   3:20.50 /sbin/launchd\n  501     1   501   2048    00:20   0:01.25 /Applications/Some App/tool\n', 1_000_000_000);
    expect(rows.map((r) => [r.pid, r.parent, r.name, r.cpuMs, r.memoryBytes, r.startedAtMs])).toEqual([[1, 0, 'launchd', 200_500, 12_288_000, 1_000_000_000 - 435_600_000], [501, 1, 'tool', 1250, 2_097_152, 999_980_000]]);
});
