import { mkdirSync, readdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs';
import { availableParallelism, totalmem } from 'node:os';
import { maskCommand } from '../core/command-mask.js';
import type { RawGroup, RawProcess } from '../core/load-attribution.js';
import type { LoadReader, PutAnswer } from './load-reader.js';

/**
 * LINUX (Tynn #1439), without root: /proc for every program there is. Linux hands the CPU of an ended program to the parent that waited for
 * it, so the short ones are in the CPU of who started them. Where this Genie may make a group (cgroup) inside its own, each agent gets one,
 * and then the kernel counts the detached ones too. Never a group anywhere else: a program of a systemd scope outlives a session that is
 * ended, and one without does not (measured, 2026-12-28), and measuring changes nothing for a program.
 */

export interface LinuxPorts {
    readonly read: (path: string) => string | null;
    readonly list: (path: string) => readonly string[];
    readonly mkdir: (path: string) => void;
    readonly rmdir: (path: string) => void;
    readonly write: (path: string, text: string) => void;
    readonly now: () => number;
    /** The processor time used so far: what a look cost, for the pause after it. By the wall's clock a busy computer would be looked at less. */
    readonly clock: () => number;
    readonly later: (fn: () => void, ms: number) => () => void;
    readonly pid: number;
    readonly uid: number;
}

const EVERY_MS = 2_000;
/** A tick of /proc is a hundredth of a second on every Linux there is. */
const TICK_MS = 10;
const PAGE = 4096;
const GROUPS = '/sys/fs/cgroup';
const GROUP = 'genie-agent-';
/** `ms`: how long it had not looked. */
const notSeen = (ms: number): string => `programs that ended within ${ms <= EVERY_MS ? 'two' : Math.ceil(ms / 1000)} seconds: their CPU is with who started them, their number is not; one that was started detached and ended that fast is only in what nobody is named for`;

/** `name`: another one when the program became another by exec. */
interface Known { readonly name: string; readonly command: string | null; readonly system: boolean }

/** The processor time used so far by the thread that asks: a busy worker of this host is no reason to look less. All threads' where Node cannot say it (before 23.9). */
export function usedMs(of: Pick<NodeJS.Process, 'cpuUsage'> & Partial<Pick<NodeJS.Process, 'threadCpuUsage'>>): number {
    const u = of.threadCpuUsage?.() ?? of.cpuUsage();
    return (u.user + u.system) / 1000;
}

export function realLinuxPorts(): LinuxPorts {
    return {
        read: (path) => { try { return readFileSync(path, 'latin1'); } catch { return null; } },
        list: (path) => { try { return readdirSync(path); } catch { return []; } },
        mkdir: (path) => { mkdirSync(path); }, rmdir: (path) => { rmdirSync(path); }, write: (path, text) => { writeFileSync(path, text); },
        now: Date.now, clock: () => usedMs(process),
        later: (fn, ms) => { const t = setTimeout(fn, ms); t.unref(); return () => { clearTimeout(t); }; },
        pid: process.pid, uid: process.getuid?.() ?? -1,
    };
}

/** `pid (name) state ppid ...`: a name may hold brackets and spaces, so it ends at the last bracket. */
export function statOf(text: string): { name: string; parent: number; cpuTicks: number; endedTicks: number; startTicks: number; pages: number } | null {
    const open = text.indexOf('('), close = text.lastIndexOf(')');
    if (open < 0 || close < open) return null;
    const f = text.slice(close + 2).split(' ').map(Number);
    if (f.length < 22) return null;
    return { name: text.slice(open + 1, close), parent: f[1]!, cpuTicks: f[11]! + f[12]!, endedTicks: f[13]! + f[14]!, startTicks: f[19]!, pages: f[21]! };
}

export class LinuxLoad implements LoadReader {
    readonly countsTrees = false;
    #stop: (() => void) | null = null;
    #run = 0;
    #known = new Map<string, Known>();
    #made = 0;
    #pause = EVERY_MS;
    readonly #groups = new Map<string, string>();
    readonly #base: string | null;
    readonly #boot: number;

    constructor(private readonly ports: LinuxPorts = realLinuxPorts()) {
        this.#boot = Number(/^btime (\d+)$/m.exec(ports.read('/proc/stat') ?? '')?.[1] ?? 0) * 1000;
        const own = /^0::(\/.*)$/m.exec(ports.read('/proc/self/cgroup') ?? '')?.[1];
        this.#base = own === undefined ? null : `${GROUPS}${own === '/' ? '' : own}`;
        // What a Genie before this one left, once nothing runs in it: a group with a program in it is not removed.
        if (this.#base !== null) for (const name of ports.list(this.#base)) if (name.startsWith(GROUP)) this.#remove(`${this.#base}/${name}`);
    }

    start(on: Parameters<LoadReader['start']>[0]): void {
        const run = `l${(this.#run += 1)}`;
        let first = true;
        const look = (): void => {
            const from = this.ports.clock();
            try { on.reading(this.#read(run)); } catch (error) { this.#stop = null; on.ended(error instanceof Error ? error.message : String(error)); return; }
            // Under one percent of one processor, with thousands of programs too. The first look reads every command line, once: that is no measure.
            this.#pause = first ? EVERY_MS : Math.max(EVERY_MS, (this.ports.clock() - from) * 150);
            first = false;
            this.#stop = this.ports.later(look, this.#pause);
        };
        this.#stop = this.ports.later(look, 0);
    }

    put(key: string, pid: number, split: boolean): Promise<PutAnswer> {
        const no = (why: string): Promise<PutAnswer> => Promise.resolve({ ok: false, why, had: 0 });
        if (split) return no('a spawn host is looked at');
        if (this.#base === null) return no('no group of its own');
        const path = `${this.#base}/${GROUP}${this.ports.pid}-${(this.#made += 1)}`;
        try {
            this.ports.mkdir(path);
        } catch { return no('this Genie may make no group'); }
        try {
            if (this.ports.read(`${path}/cpu.stat`) === null) throw new Error('no numbers');
            this.ports.write(`${path}/cgroup.procs`, String(pid));
        } catch {
            this.#remove(path);
            return no('this Genie may move nothing into a group');
        }
        this.#groups.set(key, path);
        return Promise.resolve({ ok: true, why: null, had: 0 });
    }
    own(): Promise<boolean> { /* each terminal is known by its shell */ return Promise.resolve(false); }
    drop(key: string): void { const path = this.#groups.get(key); if (path !== undefined && this.#remove(path)) this.#groups.delete(key); }
    stop(): void { this.#stop?.(); this.#stop = null; }

    #remove(path: string): boolean {
        for (const name of this.ports.list(path)) if (!name.includes('.')) this.#remove(`${path}/${name}`);
        try { this.ports.rmdir(path); return true; } catch { return false; }
    }

    #read(run: string): Parameters<Parameters<LoadReader['start']>[0]['reading']>[0] {
        const { ports } = this;
        const processes: RawProcess[] = [], reapers: number[] = [1], known = new Map<string, Known>();
        for (const name of ports.list('/proc')) {
            const pid = Number(name);
            if (!Number.isInteger(pid)) continue;
            const stat = statOf(ports.read(`/proc/${name}/stat`) ?? '');
            // Ended between the two reads; or a thread of the kernel, which is the machine itself.
            if (!stat || pid === 2 || stat.parent === 2) continue;
            const startedAtMs = this.#boot + stat.startTicks * TICK_MS, id = `${pid}@${startedAtMs}`;
            let one = this.#known.get(id);
            if (!one || one.name !== stat.name) one = this.#look(pid, stat.name);
            known.set(id, one);
            if (stat.name === 'systemd' && pid !== 1) reapers.push(pid);
            processes.push({ pid, parent: stat.parent, name: stat.name, startedAtMs, cpuMs: stat.cpuTicks * TICK_MS, endedCpuMs: stat.endedTicks * TICK_MS, memoryBytes: stat.pages * PAGE, system: one.system });
        }
        this.#known = known;
        const cpu = /^cpu +(.*)$/m.exec(ports.read('/proc/stat') ?? '')?.[1]?.split(' ').map(Number) ?? [];
        // user, nice, system, irq, softirq; not idle, not waiting for the disk, not another machine's. A guest's time is in user already.
        const busy = [0, 1, 2, 5, 6].reduce((n, i) => n + (cpu[i] ?? 0), 0) * TICK_MS;
        const free = Number(/^MemAvailable: +(\d+) kB$/m.exec(ports.read('/proc/meminfo') ?? '')?.[1] ?? 0) * 1024;
        const groups = [...this.#groups].flatMap(([key, path]): RawGroup[] => {
            const usage = /^usage_usec (\d+)$/m.exec(ports.read(`${path}/cpu.stat`) ?? '')?.[1];
            return usage === undefined ? [] : [{ key, cpuMs: Number(usage) / 1000, started: 0, missed: 0, live: this.#pidsIn(path), ended: [], cpuOnly: true }];
        });
        const memory = totalmem();
        return {
            run, atMs: ports.now(), cores: availableParallelism(), busyMs: busy, memoryBytes: memory, memoryUsedBytes: Math.max(0, memory - free), processes, groups, reapers,
            commandOf: (pid, startedAtMs) => known.get(`${pid}@${startedAtMs}`)?.command ?? null,
            cookieOf: (pid) => (ports.read(`/proc/${pid}/environ`) ?? '').split('\0').find((e) => e.startsWith(COOKIE))?.slice(COOKIE.length) ?? null,
            notSeen: [notSeen(this.#pause)],
        };
    }

    #pidsIn(path: string): number[] {
        return [...(this.ports.read(`${path}/cgroup.procs`) ?? '').split('\n').filter((l) => l !== '').map(Number), ...this.ports.list(path).filter((n) => !n.includes('.')).flatMap((n) => this.#pidsIn(`${path}/${n}`))];
    }

    /** What does not change while a program runs, read once. */
    #look(pid: number, name: string): Known {
        const words = Buffer.from(this.ports.read(`/proc/${pid}/cmdline`) ?? '', 'latin1').toString('utf8').split('\0');
        if (words.at(-1) === '') words.pop();
        const text = words.map((a) => (/^[^\s"']+$/.test(a) ? a : JSON.stringify(a))).join(' ');
        const uid = Number(/^Uid:\s+(\d+)/m.exec(this.ports.read(`/proc/${pid}/status`) ?? '')?.[1] ?? -1);
        const group = /^0::(.*)$/m.exec(this.ports.read(`/proc/${pid}/cgroup`) ?? '')?.[1] ?? '';
        // Another person's, or one that systemd keeps: its parent never ended, it has none.
        return { name, command: text === '' ? null : maskCommand(text), system: uid !== this.ports.uid || /[.]service(?:[/]|$)/.test(group.replace(/[/]user@\d+[.]service/, '')) };
    }
}

/** prism-acp's own name for an agent's whole tree, in the environment of each of its programs. */
const COOKIE = 'PRISM_ACP_TREE_ID=';
