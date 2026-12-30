import { availableParallelism, freemem, totalmem } from 'node:os';
import { maskCommand } from '../core/command-mask.js';
import { ComputerLoad, type LoadAnswer, type LoadOwner, type LoadStep } from '../core/computer-load.js';
import { LoadAttribution, type RawProcess, type RawReading } from '../core/load-attribution.js';
import type { LoadReader } from './load-reader.js';
import { LinuxLoad, realLinuxPorts } from './linux-load.js';
import type { SpawnProfile } from './spawn-relay.js';
import { execFileRunner } from './toolchain-runner.js';
import { winLauncherPath } from './win-launcher.js';
import { meterProgram, startMeter, WindowsMeter } from './windows-meter.js';

/**
 * WHO USES THIS COMPUTER (Tynn #1439), held by genie-host for as long as it runs: what Genie starts is told here with whose it is, the
 * system's reader gives the numbers, and the last hour is kept in memory. Nothing is written to disk, and nothing here ends a program.
 */

export interface LoadHostPorts {
    readonly reader: LoadReader;
    /** An agent's name and workspace, as the person knows them. */
    readonly agent: (id: string) => { readonly name: string; readonly workspace: string } | null;
    /** Whose each terminal, kept process and site's server is now; `null`: nobody's yet, so Genie's own. */
    readonly ptyOwners: () => (pty: Pty) => LoadOwner | null;
    readonly log: (line: string) => void;
    readonly later: (fn: () => void, ms: number) => () => void;
}

export const GENIE_OWNER: LoadOwner = { kind: 'genie', id: 'host', name: 'Genie', workspace: null };
/** The counter ended by itself: started again after this long, longer each time. */
export const AGAIN_MS: readonly number[] = [5_000, 30_000, 120_000, 600_000];
export const RESTARTED = 'the counter ended while this ran, so it is only looked at every two seconds until it is started again; programs that ended in between are missing';
const LATE = 'what it used in its first seconds, before Genie knew whose it is, is with Genie’s own';
const hostNotCounted = (why: string): string => `${why}, so it is only looked at every two seconds; programs that ended in between are missing`;
const early = (n: number): string => `${n} program${n === 1 ? '' : 's'} it had started before Genie could count it ${n === 1 ? 'is' : 'are'} only looked at every two seconds; what ended in between is missing`;

export interface Pty { readonly profile: SpawnProfile; readonly id: string; readonly pid: number }
interface Started { readonly pid: number; readonly owner: LoadOwner }

export class ComputerLoadHost {
    readonly #load = new ComputerLoad();
    readonly #attribution = new LoadAttribution({ owner: GENIE_OWNER, pids: geniesOwn });
    readonly #agents = new Map<string, Started>();
    readonly #ptys = new Map<string, { readonly pty: Pty; named: boolean }>();
    /** The spawn hosts that are counted: put in before their first child, or never. */
    readonly #hosts = new Map<SpawnProfile, { readonly pid: number; /** `null`: it is; else why it is not. */ readonly counted: Promise<string | null> }>();
    #counted: Pick<RawReading, 'atMs' | 'processes'> | null = null;
    #failed = 0;
    #stopped = true;
    #again: (() => void) | null = null;

    constructor(private readonly ports: LoadHostPorts) {}

    start(): void {
        this.#stopped = false;
        this.#start();
    }

    #start(): void {
        const run = {
            reading: (raw: Parameters<LoadAttribution['read']>[0]) => {
                this.#counted = { atMs: raw.atMs, processes: raw.processes };
                // Who opened a terminal, and which process a pty is, is known a moment after the pty: so it is asked each time.
                this.#nameThem();
                this.#load.add(this.#attribution.read(raw));
                for (const key of this.#attribution.letGo()) this.ports.reader.drop(key);
            },
            ended: (why: string) => { if (!this.#stopped) this.#lost(why); },
        };
        try { this.ports.reader.start(run); } catch (error) { this.#lost(error instanceof Error ? error.message : String(error)); }
    }

    /** What it counted is not taken up again for a spawn host: that goes in before its first child, or not at all. */
    #lost(why: string): void {
        const wait = AGAIN_MS[Math.min(this.#failed, AGAIN_MS.length - 1)]!;
        this.#failed += 1;
        this.ports.log(`computer load: the counter is not running (${why}); again in ${wait / 1000} s`);
        this.#hosts.clear();
        if (this.ports.reader.countsTrees) for (const root of this.#attribution.roots) this.#attribution.change(root.key, { group: null, notCounted: RESTARTED });
        this.#again = this.ports.later(() => {
            this.#again = null;
            if (this.#stopped) return;
            this.#start();
            // An agent may go in while it runs: nothing changes for it (measured, 2026-12-28). What it runs already is only looked at.
            for (const [key, a] of this.#agents) this.#put(key, a);
        }, wait);
    }

    /** A provider was started: called at once, before it can have started anything itself. */
    agentStarted(agentId: string, run: number, pids: readonly number[]): void {
        const named = this.ports.agent(agentId);
        pids.forEach((pid, i) => {
            const key = `agent:${agentId}#${run}${i === 0 ? '' : `.${i}`}`;
            const started: Started = { pid, owner: { kind: 'agent', id: agentId, name: named?.name ?? agentId, workspace: named?.workspace ?? null, agent: agentId } };
            this.#agents.set(key, started);
            this.#attribution.add({ key, owner: started.owner, pid, group: null, notCounted: null });
            this.#put(key, started);
        });
    }

    #put(key: string, a: Started): void {
        const { reader } = this.ports;
        // Its count may be in a reading before the answer is here: it is this agent's from the first.
        this.#attribution.change(key, { group: key });
        void reader.put(key, a.pid, false).then((answer) => {
            if (!this.#agents.has(key)) { if (answer.ok) reader.drop(key); return; }
            if (answer.ok) this.#attribution.change(key, { group: key, notCounted: answer.had > 0 ? early(answer.had) : null });
            else if (!reader.countsTrees) this.#attribution.change(key, { group: null });
            else this.#attribution.change(key, { group: null, notCounted: `it is only looked at every two seconds, so programs that ended in between are missing: ${answer.why ?? 'it could not be counted'}` });
        });
    }

    agentEnded(agentId: string, run: number): void {
        for (const key of [...this.#agents.keys()]) if (key === `agent:${agentId}#${run}` || key.startsWith(`agent:${agentId}#${run}.`)) { this.#agents.delete(key); this.#attribution.gone(key); }
    }

    /** A spawn host was forked, and has started nothing yet. */
    spawnHost(profile: SpawnProfile, pid: number): void {
        const { reader } = this.ports, before = this.#hosts.get(profile);
        // The one before has ended.
        if (before) reader.drop(`spawn:${profile}:${before.pid}`);
        const counted = reader.put(`spawn:${profile}:${pid}`, pid, true).then((answer) => {
            // It had started something already: too late for it, and it is let go.
            const ok = answer.ok && answer.had === 0;
            if (answer.ok && !ok) reader.drop(`spawn:${profile}:${pid}`);
            const why = ok ? null : answer.ok ? 'its spawn host had started something before Genie could count it' : `its spawn host could not be counted (${answer.why ?? 'no reason given'})`;
            if (why !== null && reader.countsTrees) this.ports.log(`computer load: the ${profile} spawn host (pid ${pid}) is not counted: ${why}`);
            return why === null ? null : hostNotCounted(why);
        });
        this.#hosts.set(profile, { pid, counted });
    }

    /** Every pty there is now. */
    ptys(all: readonly Pty[]): void {
        const now = new Set<string>();
        for (const p of all) {
            const key = `pty:${p.profile}:${p.id}:${p.pid}`;
            now.add(key);
            if (this.#ptys.has(key)) continue;
            this.#ptys.set(key, { pty: p, named: false });
        }
        for (const key of [...this.#ptys.keys()]) if (!now.has(key)) { this.#ptys.delete(key); this.#attribution.gone(key); }
        this.#nameThem();
    }

    #nameThem(): void {
        if (this.#ptys.size === 0) return;
        const { reader } = this.ports, ownerOf = this.ports.ptyOwners();
        for (const [key, entry] of this.#ptys) {
            const p = entry.pty, owner = ownerOf(p);
            if (owner === null) continue;
            if (entry.named) { this.#attribution.change(key, { owner }); continue; }
            entry.named = true;
            this.#attribution.add({ key, owner, pid: p.pid, group: null, notCounted: null });
            const host = this.#hosts.get(p.profile);
            if (!host) { if (reader.countsTrees) this.#attribution.change(key, { notCounted: RESTARTED }); continue; }
            const group = `spawn:${p.profile}:${host.pid}`;
            void host.counted.then(async (why) => {
                // Another host, or none, since: that one's count is gone with it.
                if (this.#hosts.get(p.profile) !== host) return;
                if (why !== null) { if (reader.countsTrees) this.#attribution.change(key, { notCounted: why }); return; }
                const late = reader.own(group, p.pid);
                this.#attribution.change(key, { group: `${group}/${p.pid}` });
                if (await late && this.#hosts.get(p.profile) === host) this.#attribution.change(key, { notCounted: LATE });
            });
        }
    }

    /** Every program there was at the last look, for who has to know whether one works (server-watch.ts). */
    get counted(): Pick<RawReading, 'atMs' | 'processes'> | null { return this.#counted; }
    now(): LoadAnswer | null { return this.#load.now(); }
    history(): { readonly steps: readonly LoadStep[]; readonly names: ReadonlyMap<string, LoadOwner> } { return this.#load.history(); }

    stop(): void {
        this.#stopped = true;
        this.#again?.();
        this.ports.reader.stop();
    }
}

/** What the code that starts agents and terminals tells the counter. */
export type LoadTold = Pick<ComputerLoadHost, 'agentStarted' | 'agentEnded' | 'spawnHost' | 'ptys' | 'stop'>;
/** Counting never stops a start, nor an end: what goes wrong in it is logged, once for each, and goes no further. */
export function toldAside(load: LoadTold | null, log: (line: string) => void): LoadTold {
    const said = new Set<string>();
    const aside = (what: string, tell: () => void): void => {
        try { tell(); } catch (error) { if (!said.has(what)) { said.add(what); log(`computer load: ${what} was not taken in: ${error instanceof Error ? error.message : String(error)}`); } }
    };
    return {
        agentStarted: (id, run, pids) => { aside('an agent’s start', () => load?.agentStarted(id, run, pids)); },
        agentEnded: (id, run) => { aside('an agent’s end', () => load?.agentEnded(id, run)); },
        spawnHost: (profile, pid) => { aside('a spawn host’s start', () => load?.spawnHost(profile, pid)); },
        ptys: (all) => { aside('the terminals there are', () => load?.ptys(all)); },
        stop: () => { aside('Genie’s end', () => load?.stop()); },
    };
}

/** This host and what it starts; its windows and its launcher, which are not its children. */
export const geniesOwn = (processes: readonly RawProcess[]): readonly number[] => [process.pid, ...processes.filter((p) => p.system !== true && /^genie(?:[-.]|$)/i.test(p.name)).map((p) => p.pid)];

/** This system's reader; `null`: none (a Windows build without Genie's launcher). `folder`: where the counter's own program is kept. */
export function loadReaderHere(folder: string): LoadReader | null {
    if (process.platform === 'win32') {
        const launcher = winLauncherPath();
        return launcher === null ? null : new WindowsMeter(() => startMeter(meterProgram(launcher, folder)));
    }
    if (process.platform === 'linux') return new LinuxLoad(realLinuxPorts());
    return process.platform === 'darwin' ? new PsLoad() : null;
}

/** macOS: only what `ps` lists, every ten seconds. Genie does not support macOS yet, and it says so. */
export class PsLoad implements LoadReader {
    readonly countsTrees = false;
    #timer: NodeJS.Timeout | null = null;
    constructor(private readonly ps: () => Promise<string> = async () => (await execFileRunner('/bin/ps', ['-axo', 'pid=,ppid=,uid=,rss=,etime=,time=,comm='])).stdout) {}

    start(on: Parameters<LoadReader['start']>[0]): void {
        const look = async (): Promise<void> => {
            try {
                const now = Date.now(), processes = psRows(await this.ps(), now);
                on.reading({
                    run: 'm1', atMs: now, cores: availableParallelism(), busyMs: processes.reduce((n, p) => n + p.cpuMs, 0), memoryBytes: totalmem(), memoryUsedBytes: totalmem() - freemem(), processes, groups: [], reapers: [1],
                    commandOf: (pid) => { const name = processes.find((p) => p.pid === pid)?.name; return name === undefined ? null : maskCommand(name); },
                    notSeen: ['Genie does not support macOS yet: only programs that run for ten seconds and more are seen here'],
                });
            } catch (error) { on.ended(error instanceof Error ? error.message : String(error)); return; }
            this.#timer = setTimeout(() => { void look(); }, 10_000);
            this.#timer.unref();
        };
        void look();
    }
    put(): ReturnType<LoadReader['put']> { return Promise.resolve({ ok: false, why: null, had: 0 }); }
    own(): Promise<boolean> { /* nothing is counted as a whole */ return Promise.resolve(false); }
    drop(): void { /* nor let go */ }
    stop(): void { if (this.#timer) clearTimeout(this.#timer); }
}

/** `[[dd-]hh:]mm:ss[.cc]` in milliseconds. */
const spanMs = (text: string): number => {
    const [days, rest] = text.includes('-') ? [Number(text.split('-')[0]), text.split('-')[1]!] : [0, text];
    return (days * 86_400 + rest.split(':').reduce((n, part) => n * 60 + Number(part), 0)) * 1000;
};
export const psRows = (out: string, now: number): RawProcess[] => out.split('\n').flatMap((line): RawProcess[] => {
    const m = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/.exec(line);
    if (!m) return [];
    // `ps` gives an age in whole seconds: the same program keeps its number to about a second.
    const startedAtMs = Math.round((now - spanMs(m[5]!)) / 10_000) * 10_000;
    return [{ pid: Number(m[1]), parent: Number(m[2]), system: Number(m[3]) !== process.getuid?.(), memoryBytes: Number(m[4]) * 1024, startedAtMs, cpuMs: spanMs(m[6]!), name: m[7]!.split('/').at(-1)! }];
});

/** What Genie knows of its ptys, as its own lists say it. */
export interface PtyBooks {
    readonly terminals: ReadonlyArray<{ readonly id: string; readonly workspaceId: string; readonly shell: string }>;
    /** The supervisor's: kept processes, and what the sites and the hosting run. */
    readonly supervised: ReadonlyArray<{ readonly id: string; readonly workspaceId: string; readonly name: string; readonly pid: number | null }>;
    readonly kept: ReadonlyArray<{ readonly id: string; readonly by?: string }>;
    /** The agent that opened a terminal, or whose own terminal it is (a Take Over). */
    readonly openedBy: (terminalId: string) => string | null;
    /** A workspace's name; `null`: none of the person's (Genie's own terminals). */
    readonly workspace: (id: string) => string | null;
}

/** Which agent opened which terminal, for as long as that terminal is there. */
export class TerminalOpeners {
    readonly #by = new Map<string, string>();

    /** `terminals`: every terminal there is now. One that is starting is in it, with no number yet (0). */
    constructor(private readonly terminals: () => ReadonlyArray<{ readonly id: string; readonly pid: number }>) {}

    opened(terminalId: string, agentId: string): void { this.#by.set(terminalId, agentId); }
    of(terminalId: string): string | null { return this.#by.get(terminalId) ?? null; }

    /** Some terminal or process of Genie's started or ended. */
    changed(): void {
        const there = new Set(this.terminals().map((t) => t.id));
        for (const id of this.#by.keys()) if (!there.has(id)) this.#by.delete(id);
    }
}

export function ptyOwnersOf(books: PtyBooks): (pty: Pty) => LoadOwner | null {
    const terminals = new Map(books.terminals.map((t) => [t.id, t]));
    const supervised = new Map(books.supervised.flatMap((s) => (s.pid === null ? [] : [[s.pid, s] as const])));
    const kept = new Map(books.kept.map((k) => [k.id, k]));
    const names = new Map<string, string | null>();
    const nameOf = (id: string): string | null => { if (!names.has(id)) names.set(id, books.workspace(id)); return names.get(id) ?? null; };
    return ({ profile, id, pid }) => {
        if (profile === 'terminals') {
            const t = terminals.get(id);
            if (!t) return null;
            const agent = books.openedBy(id);
            return { kind: 'terminal', id, name: `Terminal ${t.shell}`, workspace: nameOf(t.workspaceId), ...(agent === null ? {} : { agent }) };
        }
        const s = supervised.get(pid);
        if (!s) return null;
        const own = kept.get(s.id), workspace = nameOf(s.workspaceId);
        if (!own) return { kind: workspace === null ? 'service' : 'site', id: s.id, name: s.name, workspace };
        return { kind: 'process', id: s.id, name: s.name, workspace, ...(own.by === undefined ? {} : { agent: own.by }) };
    };
}
