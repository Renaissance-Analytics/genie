import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RawReading } from '../src/core/load-attribution.js';
import { LinuxLoad, realLinuxPorts, statOf, usedMs, type LinuxPorts } from '../src/main/linux-load.js';
import { WindowsMeter, type MeterChild } from '../src/main/windows-meter.js';

/** The two systems' readers (Tynn #1439), each with its system written out by hand. */

const settled = () => new Promise((r) => setTimeout(r, 5));

class Child extends EventEmitter implements MeterChild {
    stdin = new PassThrough();
    stdout = new PassThrough();
    kill(): boolean { return true; }
    say(v: unknown): void { this.stdout.write(`${JSON.stringify(v)}\n`); }
    asked(): unknown[] { return String(this.stdin.read() ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l) as unknown); }
}

describe('Windows', () => {
    const made = () => {
        const child = new Child(), got: RawReading[] = [], ended: string[] = [];
        const meter = new WindowsMeter(() => child);
        meter.start({ reading: (r) => { got.push(r); }, ended: (w) => { ended.push(w); } });
        return { child, got, ended, meter };
    };
    const line = { at: 5000, cores: 8, busy: 900, memory: 100, used: 40, processes: [[7, 1, 100, 30, 11, 'node.exe'], [9, 4, 50, 5, 6, 'svchost.exe']], commands: [[7, 100, 'node app.js --password hunter22'], [9, 50, null]], groups: [{ key: 'k', claimed: false, cpu: 70, started: 3, missed: 1, live: [7], ended: [['git.exe', 2, 40, 'git push https://me:hunter22@host/x']] }] };

    it('gives the counter’s lines as a reading, with no secret in any command', async () => {
        const { child, got } = made();
        child.say(line);
        await settled();
        const r = got[0]!;
        expect(r).toMatchObject({ run: 'w1', atMs: 5000, cores: 8, busyMs: 900, memoryBytes: 100, memoryUsedBytes: 40 });
        expect(r.processes.map((p) => [p.pid, p.parent, p.name, p.cpuMs, p.system])).toEqual([[7, 1, 'node.exe', 30, false], [9, 4, 'svchost.exe', 5, true]]);
        expect(r.groups[0]).toMatchObject({ key: 'k', cpuMs: 70, started: 3, missed: 1, live: [7], waiting: true });
        expect(r.commandOf!(7, 100)).toMatch(/^node app[.]js --password /);
        expect(JSON.stringify([r.groups, r.commandOf!(7, 100)])).not.toContain('hunter22');
        // A command line is said once and kept while the program runs.
        child.say({ ...line, at: 7000, commands: [] });
        await settled();
        expect(got[1]!.commandOf!(7, 100)).toMatch(/^node/);
        expect(got[1]!.commandOf!(7, 101)).toBeNull();
    });

    it('asks and gets an answer, and one that never comes is a no', async () => {
        const { child, ended, meter } = made();
        const a = meter.put('agent', 7, false), b = meter.put('spawn', 8, true);
        meter.own('spawn', 9); meter.drop('agent');
        expect(child.asked()).toEqual([{ put: 7, key: 'agent', split: false }, { put: 8, key: 'spawn', split: true }, { own: 'spawn', pid: 9 }, { drop: 'agent' }]);
        child.say({ put: 'agent', ok: true, error: null, had: [11, 12] });
        expect(await a).toEqual({ ok: true, why: null, had: 2 });
        child.emit('exit', 1);
        expect((await b).ok).toBe(false);
        expect(ended).toEqual(['it exited (1)']);
        expect((await meter.put('later', 1, false)).ok).toBe(false);
    });

    it('says of a terminal that is claimed whether it was with nobody’s already', async () => {
        const { child, meter } = made();
        const a = meter.own('spawn', 9), b = meter.own('spawn', 10), c = meter.own('spawn', 11);
        child.say({ own: 'spawn', pid: 10, late: true });
        child.say({ own: 'spawn', pid: 9, late: false });
        await settled();
        child.emit('exit', 1);
        expect([await a, await b, await c]).toEqual([false, true, false]);
    });

    it('whose reading cannot be taken in is ended and said, and brings nothing else down', async () => {
        const child = new Child(), ended: string[] = [];
        const meter = new WindowsMeter(() => child);
        meter.start({ reading: () => { throw new Error('not to be counted'); }, ended: (w) => { ended.push(w); } });
        const thrown: unknown[] = [], on = (e: unknown): void => { thrown.push(e); };
        const had = process.listeners('uncaughtException');
        process.removeAllListeners('uncaughtException');
        process.on('uncaughtException', on);
        try { child.say(line); child.say(line); await settled(); await settled(); } finally { process.removeListener('uncaughtException', on); for (const l of had) process.on('uncaughtException', l); }
        expect(thrown).toEqual([]);
        expect(ended).toEqual(['not to be counted']);
        expect(child.stdin.writableEnded).toBe(true);
    });

    it('is ended by closing what it reads, and that is no failure', () => {
        const { child, ended, meter } = made();
        meter.stop();
        expect(child.stdin.writableEnded).toBe(true);
        child.emit('exit', 0);
        expect(ended).toEqual([]);
    });
});

/** A small machine: files by path, folders by what is in them. */
function machine(files: Record<string, string>, may = true) {
    const at = new Map(Object.entries(files)), done: string[] = [], timers: Array<{ fn: () => void; ms: number }> = [];
    let took = 0;
    const ports: LinuxPorts = {
        read: (path) => at.get(path) ?? null,
        list: (path) => [...new Set([...at.keys()].filter((k) => k.startsWith(`${path}/`)).map((k) => k.slice(path.length + 1).split('/')[0]!))],
        mkdir: (path) => { if (!may) throw new Error('EACCES'); done.push(`mkdir ${path}`); at.set(`${path}/cpu.stat`, 'usage_usec 0\n'); at.set(`${path}/cgroup.procs`, ''); },
        rmdir: (path) => { if ((at.get(`${path}/cgroup.procs`) ?? '') !== '') throw new Error('EBUSY'); done.push(`rmdir ${path}`); for (const k of [...at.keys()]) if (k.startsWith(`${path}/`)) at.delete(k); },
        write: (path, text) => { done.push(`write ${path} ${text}`); at.set(path, `${text}\n`); },
        now: () => 9000, clock: () => (took += 20), later: (fn, ms) => { timers.push({ fn, ms }); return () => { /* none */ }; }, pid: 42, uid: 1000,
    };
    return { at, done, timers, ports };
}
const stat = (pid: number, name: string, ppid: number, cpu: number, ended: number, start: number) => `${pid} (${name}) S ${ppid} 1 1 0 -1 0 0 0 0 0 ${cpu} 0 ${ended} 0 20 0 1 0 ${start} 1000 50 0`;
const FILES = {
    '/proc/stat': 'cpu  100 10 50 9000 700 5 5 0 0 0\nbtime 1000\n', '/proc/meminfo': 'MemTotal: 100 kB\nMemAvailable: 1 kB\n', '/proc/self/cgroup': '0::/user.slice/app\n',
    '/proc/2/stat': stat(2, 'kthreadd', 0, 0, 0, 1), '/proc/3/stat': stat(3, 'kworker', 2, 0, 0, 1),
    '/proc/50/stat': stat(50, 'my (odd) name', 42, 30, 7, 200), '/proc/50/cmdline': 'node\0a b.js\0--token\0hunter22hunter22\0', '/proc/50/status': 'Uid:\t1000\t1000\n', '/proc/50/cgroup': '0::/user.slice/app\n', '/proc/50/environ': 'A=1\0PRISM_ACP_TREE_ID=tree-9\0',
    '/proc/51/stat': stat(51, 'sshd', 1, 1, 0, 100), '/proc/51/cmdline': 'sshd\0', '/proc/51/status': 'Uid:\t0\t0\n',
    '/proc/52/stat': stat(52, 'kept', 1, 1, 0, 100), '/proc/52/cmdline': 'kept\0', '/proc/52/status': 'Uid:\t1000\t1000\n', '/proc/52/cgroup': '0::/user.slice/user@1000.service/app.slice/kept.service\n',
};

describe('Linux', () => {
    const read = (m: ReturnType<typeof machine>): RawReading => {
        const got: RawReading[] = [];
        new LinuxLoad(m.ports).start({ reading: (r) => { got.push(r); }, ended: (w) => { throw new Error(w); } });
        m.timers[0]!.fn();
        return got[0]!;
    };

    it('reads /proc: a name with brackets, times in ticks, no thread of the kernel, and whose a program is', () => {
        const r = read(machine(FILES));
        expect(r.processes.map((p) => [p.pid, p.parent, p.name, p.cpuMs, p.endedCpuMs, p.startedAtMs, p.memoryBytes, p.system])).toEqual([
            [50, 42, 'my (odd) name', 300, 70, 1_002_000, 204_800, false], [51, 1, 'sshd', 10, 0, 1_001_000, 204_800, true], [52, 1, 'kept', 10, 0, 1_001_000, 204_800, true],
        ]);
        expect(r.busyMs).toBe(1700);
        expect(r.commandOf!(50, 1_002_000)).toMatch(/^node "a b[.]js" --token /);
        expect(r.commandOf!(50, 1_002_000)).not.toContain('hunter22');
        expect(r.cookieOf!(50)).toBe('tree-9');
        expect(statOf('nothing')).toBeNull();
    });

    it('waits long enough after a slow look to stay under one percent of a processor', () => {
        const m = machine(FILES), got: RawReading[] = [];
        new LinuxLoad(m.ports).start({ reading: (r) => { got.push(r); }, ended: (w) => { throw new Error(w); } });
        // The first look reads each command line once, and no later one does: the second is not made to wait for that.
        m.timers[0]!.fn();
        expect(m.timers[1]!.ms).toBe(2000);
        m.timers[1]!.fn();
        expect(m.timers[2]!.ms).toBe(3000);
        // And what is said to be missing is what is missing: three seconds went by before this look.
        m.timers[2]!.fn();
        expect(got.map((r) => /ended within (.*?):/.exec(r.notSeen![0]!)![1])).toEqual(['two seconds', 'two seconds', '3 seconds']);
    });

    it('goes by the processor time a look took, so that a busy computer is not looked at less', async () => {
        const { clock } = realLinuxPorts(), from = clock();
        await new Promise((r) => setTimeout(r, 400));
        const idle = clock() - from;
        expect(idle).toBeLessThan(200);
        const busy = clock(), end = Date.now() + 300;
        while (Date.now() < end) { /* busy */ }
        expect(clock() - busy).toBeGreaterThan(50);
    });

    it('goes by its own thread’s, where the system says it: a busy worker of the host is no reason to look less', () => {
        const cpuUsage = (() => ({ user: 900_000, system: 100_000 })) as NodeJS.Process['cpuUsage'];
        expect(usedMs({ cpuUsage, threadCpuUsage: () => ({ user: 3000, system: 1000 }) })).toBe(4);
        expect(usedMs({ cpuUsage })).toBe(1000);
    });

    it('counts an agent in a group inside Genie’s own, and nowhere else', async () => {
        const m = machine(FILES), load = new LinuxLoad(m.ports);
        expect(await load.put('agent', 50, false)).toEqual({ ok: true, why: null, had: 0 });
        expect(m.done).toEqual(['mkdir /sys/fs/cgroup/user.slice/app/genie-agent-42-1', 'write /sys/fs/cgroup/user.slice/app/genie-agent-42-1/cgroup.procs 50']);
        m.at.set('/sys/fs/cgroup/user.slice/app/genie-agent-42-1/cpu.stat', 'usage_usec 90000\n');
        const got: RawReading[] = [];
        load.start({ reading: (r) => { got.push(r); }, ended: () => { /* no */ } });
        m.timers[0]!.fn();
        expect(got[0]!.groups).toEqual([{ key: 'agent', cpuMs: 90, started: 0, missed: 0, live: [50], ended: [], cpuOnly: true }]);
        // A group with a program in it stays, and that ends nothing.
        load.drop('agent');
        expect(m.done.some((d) => d.startsWith('rmdir'))).toBe(false);
        expect((await load.put('spawn', 51, true)).ok).toBe(false);
    });

    it('is only looked at where Genie may make no group', async () => {
        const m = machine(FILES, false);
        expect((await new LinuxLoad(m.ports).put('agent', 50, false)).ok).toBe(false);
        expect(m.done).toEqual([]);
    });
});
