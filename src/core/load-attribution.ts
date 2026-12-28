import type { LoadOwner, LoadProcess, LoadProgram, MachineReading, OwnerReading } from './computer-load.js';

/**
 * WHOSE EACH PROGRAM IS (Tynn #1439). A reader of the machine gives every process there is, and, where the system can count a whole tree by
 * itself (a job on Windows, a group on Linux), that count. This puts an owner to each: what Genie started says who it is for, a child is its
 * parent's, and once known it stays known, so a program whose parent ended is still the agent's.
 *
 * ONE COUNT FOR EACH PROGRAM. The system's count has the programs that came and went between two looks; what it does not cover (started
 * before it) is added from the looks, and then `notCounted` says that the short ones of those are missing.
 */

export interface RawProcess {
    readonly pid: number;
    readonly parent: number;
    readonly name: string;
    readonly startedAtMs: number;
    readonly cpuMs: number;
    /** Of its ended children, where the system hands it to the parent (Linux). */
    readonly endedCpuMs?: number;
    readonly memoryBytes: number;
    /** Another person's or the system's, or a service of the system: never listed as one whose parent ended. */
    readonly system?: boolean;
}

/** What the system counted by itself. Counters only grow while the reader runs. */
export interface RawGroup {
    readonly key: string;
    readonly cpuMs: number;
    readonly started: number;
    /** Started and ended before the reader could look at them: in the CPU, without a name. */
    readonly missed: number;
    readonly live: readonly number[];
    /** By name, those that ended. */
    readonly ended: readonly LoadProgram[];
    /** Nobody asked for it yet: it is shown nowhere until somebody has, or it is Genie's own. */
    readonly waiting?: boolean;
    /** The system gives the CPU alone (a group on Linux): names and numbers come from the looks. */
    readonly cpuOnly?: boolean;
}

export interface RawReading {
    readonly run: string;
    readonly atMs: number;
    readonly cores: number;
    readonly busyMs: number;
    readonly memoryBytes: number;
    readonly memoryUsedBytes: number;
    readonly processes: readonly RawProcess[];
    readonly groups: readonly RawGroup[];
    /** The command line, already masked; `null`: not readable. Asked only for what is shown. */
    readonly commandOf?: (pid: number, startedAtMs: number) => string | null;
    /** What prism puts into the environment of an agent's programs (Linux), asked only where no parent says it. */
    readonly cookieOf?: (pid: number) => string | null;
    /** Who becomes the parent of a program whose parent ended (Linux). */
    readonly reapers?: readonly number[];
    /** What this reader never sees, in a person's words. */
    readonly notSeen?: readonly string[];
}

/** One thing Genie started. `gone`: what it was for has ended. */
export interface LoadRoot {
    readonly key: string;
    readonly owner: LoadOwner;
    readonly pid: number;
    /** The system's count of it, by its key; `null`: none, so it is only looked at. */
    readonly group: string | null;
    /** Why something of it is missing; `null`: nothing is. */
    readonly notCounted: string | null;
}

/** An owner without programs stays this long, so that the last seconds of its work are still in an answer. */
export const STAYS_MS = 15_000;
export const ENDED_UNSEEN = '(ended before they were seen)';

interface Known { readonly pid: number; key: string | null; cpu: number; ended: number; outside: number; parent: number }
interface Count { cpu: number; started: number; programs: Map<string, { count: number; cpu: number; example: string | null }>; lastAt: number }

const idOf = (p: { readonly pid: number; readonly startedAtMs: number }): string => `${p.pid}@${p.startedAtMs}`;

export class LoadAttribution {
    readonly #roots = new Map<string, LoadRoot & { gone: boolean }>();
    readonly #cookies = new Map<string, string>();
    #known = new Map<string, Known>();
    readonly #looked = new Map<string, Count>();
    readonly #others = new Map<string, number>();
    /** Genie's own of the system's counts, as they were: one that is let go stays in Genie's number, which only grows. */
    #rest = new Map<string, { readonly cpu: number; readonly started: number; readonly programs: readonly LoadProgram[] }>();
    /** Counts whose owner is gone: the reader is asked to let them go, and until it has they are nobody's. */
    readonly #left = new Set<string>();
    readonly #said = new Set<string>();
    #run: string | null = null;

    constructor(private readonly genie: { readonly owner: LoadOwner; readonly pids: (processes: readonly RawProcess[]) => readonly number[] }) {}

    add(root: LoadRoot): void { this.#roots.set(root.key, { ...root, gone: false }); }

    /** The count of a group is there from now on, or something of it is missing. */
    change(key: string, more: Partial<Pick<LoadRoot, 'group' | 'notCounted' | 'owner'>>): void {
        const root = this.#roots.get(key);
        if (root) this.#roots.set(key, { ...root, ...more });
    }

    /** What it was for has ended. Programs of it that still run are left over. */
    gone(key: string): void {
        const root = this.#roots.get(key);
        if (root) root.gone = true;
    }

    get roots(): readonly LoadRoot[] { return [...this.#roots.values()]; }

    /** The counts nobody needs any more, each said once. */
    letGo(): string[] { const now = [...this.#left].filter((k) => !this.#said.has(k)); for (const k of now) this.#said.add(k); return now; }

    read(raw: RawReading): MachineReading {
        // Another reader: its groups count from nothing, and nobody saw what ran in between.
        if (this.#run !== raw.run) { this.#run = raw.run; this.#looked.clear(); this.#others.clear(); this.#rest.clear(); for (const k of this.#known.values()) k.outside = 2; }
        const first = this.#known.size === 0;
        const byPid = new Map(raw.processes.map((p) => [p.pid, p]));
        const groups = new Map(raw.groups.map((g) => [g.key, g]));
        const keyOfGroup = new Map([...this.#roots.values()].flatMap((r) => (r.group === null ? [] : [[r.group, r.key] as const])));
        const inGroup = new Map<number, string>();
        for (const g of raw.groups) for (const pid of g.live) inGroup.set(pid, g.key);
        for (const [key, was] of this.#rest) if (!groups.has(key)) {
            const look = this.#lookOf(GENIE, raw.atMs);
            look.cpu += was.cpu;
            look.started += was.started;
            for (const p of was.programs) { const q = look.programs.get(p.name); look.programs.set(p.name, { count: (q?.count ?? 0) + p.count, cpu: (q?.cpu ?? 0) + p.cpuMs, example: q?.example ?? p.example ?? null }); }
        }
        this.#rest = new Map();
        const keyOfPid = new Map<number, string>(this.genie.pids(raw.processes).map((pid) => [pid, GENIE]));
        for (const r of this.#roots.values()) if (!r.gone) keyOfPid.set(r.pid, r.key);

        const keys = new Map<number, string | null>();
        const keyOf = (p: RawProcess, seen: Set<number>): string | null => {
            const had = keys.get(p.pid);
            if (had !== undefined) return had;
            seen.add(p.pid);
            const parent = byPid.get(p.parent);
            const known = this.#known.get(idOf(p));
            const group = inGroup.get(p.pid);
            const key = (group !== undefined ? keyOfGroup.get(group) ?? GENIE : undefined)
                ?? keyOfPid.get(p.pid)
                ?? (known?.key === GENIE ? null : known?.key)
                // A parent that is younger than its child has only taken the number of the one that ended.
                ?? (parent && !seen.has(parent.pid) && parent.startedAtMs <= p.startedAtMs ? keyOf(parent, seen) : null)
                ?? (known === undefined && p.system !== true ? this.#byCookie(raw, p) : null)
                ?? known?.key ?? null;
            keys.set(p.pid, key);
            return key;
        };

        const counts = new Map<string, LoadProcess[]>();
        const next = new Map<string, Known>();
        const others = new Map<string, { count: number; memory: number }>();
        const orphans: LoadProcess[] = [];
        const shown = (p: RawProcess): LoadProcess => ({
            pid: p.pid, parent: p.parent, name: p.name, command: raw.commandOf?.(p.pid, p.startedAtMs) ?? null, startedAtMs: p.startedAtMs, cpuMs: p.cpuMs, memoryBytes: p.memoryBytes,
        });
        const grew = new Map<string, number>();
        for (const p of raw.processes) {
            const key = keyOf(p, new Set());
            const id = idOf(p), known = this.#known.get(id);
            const root = key === null || key === GENIE ? undefined : this.#roots.get(key);
            const counted = inGroup.has(p.pid), cpuOnly = counted && groups.get(inGroup.get(p.pid)!)!.cpuOnly === true;
            // One look late: a program that began this moment is in the system's count before its name is.
            const outside = counted && !cpuOnly ? 0 : (known?.outside ?? (first ? 1 : 0)) + 1;
            next.set(id, { pid: p.pid, key, cpu: p.cpuMs, ended: p.endedCpuMs ?? 0, outside, parent: p.parent });
            if (key === null) {
                const d = known ? Math.max(0, p.cpuMs - known.cpu) : first ? 0 : p.cpuMs;
                this.#others.set(p.name, (this.#others.get(p.name) ?? 0) + d);
                const o = others.get(p.name) ?? { count: 0, memory: 0 };
                others.set(p.name, { count: o.count + 1, memory: o.memory + p.memoryBytes });
                const parent = byPid.get(p.parent);
                if (p.system !== true && (!parent || parent.startedAtMs > p.startedAtMs || raw.reapers?.includes(parent.pid) === true)) orphans.push(shown(p));
                continue;
            }
            counts.set(key, [...(counts.get(key) ?? []), shown(p)]);
            if (counted && !cpuOnly) continue;
            const grouped = !cpuOnly && root !== undefined && root.group !== null && groups.has(root.group);
            // With a group, only what stays outside of it is added; the second look decides, and takes both.
            if (grouped && outside < 2) continue;
            const late = grouped && known?.outside === 1;
            const before = late ? { cpu: 0, ended: 0 } : known ?? (first ? { cpu: p.cpuMs, ended: p.endedCpuMs ?? 0 } : { cpu: 0, ended: 0 });
            const look = this.#lookOf(key, raw.atMs);
            const own = Math.max(0, p.cpuMs - before.cpu);
            if (!cpuOnly) grew.set(key, (grew.get(key) ?? 0) + own + (p.endedCpuMs ?? 0) - before.ended);
            const prog = look.programs.get(p.name) ?? { count: 0, cpu: 0, example: null };
            const isNew = late || (known === undefined && !first);
            if (isNew) look.started += 1;
            look.programs.set(p.name, { count: prog.count + (isNew ? 1 : 0), cpu: prog.cpu + own, example: prog.example ?? raw.commandOf?.(p.pid, p.startedAtMs) ?? null });
        }
        // Linux hands an ended program's CPU to the parent that waited for it. What was counted while it ran is not counted again.
        const ended = new Map([...this.#known].filter(([id]) => !next.has(id)).map(([, k]) => [k.pid, k]));
        for (const k of ended.values()) {
            let up = k.parent;
            for (let q = ended.get(up), n = 0; q !== undefined && n < 64; q = ended.get(up), n += 1) up = q.parent;
            const p = byPid.get(up);
            const to = keys.get(up) ?? null;
            // The agent's own waiting is in the system's count; Genie's waiting for the agent is not.
            if (to !== null && groups.get(this.#roots.get(to)?.group ?? '')?.cpuOnly === true) continue;
            // Its own agent's, or Genie's: Genie waits for the agent itself, and would be given all that the agent used.
            if (!p || to === null || k.key === null || (p.endedCpuMs ?? 0) <= (this.#known.get(idOf(p))?.ended ?? 0)) continue;
            grew.set(to, (grew.get(to) ?? 0) - k.cpu - k.ended);
        }
        for (const [key, n] of grew) {
            const look = this.#lookOf(key, raw.atMs);
            const byName = groups.get(this.#roots.get(key)?.group ?? '')?.cpuOnly !== true;
            const named = byName ? [...look.programs.values()].reduce((s, p) => s + p.cpu, 0) : 0;
            look.cpu = Math.max(look.cpu, named, look.cpu + n);
        }
        this.#known = next;

        const owners = new Map<string, OwnerReading>();
        const put = (o: OwnerReading): void => {
            const k = `${o.owner.kind}:${o.owner.id}`, was = owners.get(k);
            owners.set(k, was ? merged(was, o) : o);
        };
        for (const [key, root] of [[GENIE, null] as const, ...this.#roots]) {
            const live = counts.get(key) ?? [], look = this.#looked.get(key);
            const own = root === null ? raw.groups.filter((g) => !keyOfGroup.has(g.key) && !this.#left.has(g.key) && g.waiting !== true) : root.group === null ? [] : [groups.get(root.group)].filter((g) => g !== undefined);
            if (root?.gone === true && live.length === 0) {
                const last = look?.lastAt ?? raw.atMs;
                if (!look) this.#lookOf(key, raw.atMs);
                if (raw.atMs - last >= STAYS_MS) { if (root.group !== null) this.#left.add(root.group); this.#roots.delete(key); this.#looked.delete(key); this.#cookies.delete(key); continue; }
            } else if (look) look.lastAt = raw.atMs;
            const programs = programsOf([...own.flatMap((g) => g.ended), ...live.filter((p) => own.some((g) => g.cpuOnly !== true && g.key === inGroup.get(p.pid))).map((p) => ({ name: p.name, count: 1, cpuMs: p.cpuMs, example: p.command })),
                ...[...(look?.programs ?? [])].map(([name, p]) => ({ name, count: p.count, cpuMs: p.cpu, example: p.example }))]);
            const cpuMs = own.reduce((n, g) => n + g.cpuMs, 0) + (look?.cpu ?? 0);
            if (root === null) for (const g of own) {
                const inIt = g.cpuOnly === true ? [] : programsOf([...g.ended, ...live.filter((p) => inGroup.get(p.pid) === g.key).map((p) => ({ name: p.name, count: 1, cpuMs: p.cpuMs, example: p.command }))]);
                this.#rest.set(g.key, { cpu: g.cpuMs, started: g.started, programs: g.cpuOnly === true ? [] : [...inIt, { name: ENDED_UNSEEN, count: g.missed, cpuMs: Math.max(0, g.cpuMs - inIt.reduce((n, p) => n + p.cpuMs, 0)), example: null }] });
            }
            const seen = programs.filter((p) => p.name !== ENDED_UNSEEN);
            const rest = cpuMs - seen.reduce((n, p) => n + p.cpuMs, 0), missed = own.reduce((n, g) => n + g.missed, 0) + (look?.programs.get(ENDED_UNSEEN)?.count ?? 0);
            const over = root?.gone === true && live.length > 0;
            const owner = root === null ? this.genie.owner : over ? { ...root.owner, kind: 'left-over' as const, id: key } : root.owner;
            put({
                owner, cpuMs, started: own.reduce((n, g) => n + g.started, 0) + (look?.started ?? 0), atLeast: own.length === 0 || own.some((g) => g.cpuOnly === true) || (look?.started ?? 0) > 0, live,
                programs: rest > 1 || missed > 0 ? [...seen, { name: ENDED_UNSEEN, count: missed, cpuMs: Math.max(0, rest), example: null }] : seen,
                notCounted: root?.notCounted ?? null, ...(over ? { was: `${root.owner.kind}:${root.owner.id}` } : {}),
            });
        }
        return {
            run: raw.run, atMs: raw.atMs, cores: raw.cores, busyMs: raw.busyMs, memoryBytes: raw.memoryBytes, memoryUsedBytes: raw.memoryUsedBytes,
            owners: [...owners.values()].filter((o) => o.live.length > 0 || o.cpuMs > 0 || o.started > 0 || o.notCounted !== null),
            others: [...others].map(([name, o]) => ({ name, count: o.count, cpuMs: this.#others.get(name) ?? 0, memoryBytes: o.memory, example: null })),
            orphans, notSeen: raw.notSeen ?? [],
        };
    }

    /** What prism wrote into the environment of an agent's programs: learned from the agent, asked of a program nobody is named for. */
    #byCookie(raw: RawReading, p: RawProcess): string | null {
        if (!raw.cookieOf) return null;
        for (const r of this.#roots.values()) {
            if (this.#cookies.has(r.key)) continue;
            // The root itself is the one that watches; the program under it has it.
            for (const q of raw.processes) if (q.pid === r.pid || q.parent === r.pid) { const c = raw.cookieOf(q.pid); if (c !== null) { this.#cookies.set(r.key, c); break; } }
        }
        if (this.#cookies.size === 0) return null;
        const mine = raw.cookieOf(p.pid);
        if (mine === null) return null;
        for (const [key, c] of this.#cookies) if (c === mine) return key;
        return null;
    }

    #lookOf(key: string, atMs: number): Count {
        let look = this.#looked.get(key);
        if (!look) { look = { cpu: 0, started: 0, programs: new Map(), lastAt: atMs }; this.#looked.set(key, look); }
        return look;
    }
}

const GENIE = 'genie';

function programsOf(all: readonly LoadProgram[]): LoadProgram[] {
    const by = new Map<string, LoadProgram>();
    for (const p of all) {
        const q = by.get(p.name);
        by.set(p.name, q ? { name: p.name, count: p.count + q.count, cpuMs: p.cpuMs + q.cpuMs, example: q.example ?? p.example ?? null } : p);
    }
    return [...by.values()].sort((a, b) => b.cpuMs - a.cpuMs);
}

/** Two runs of one agent, or two terminals of one name. */
function merged(a: OwnerReading, b: OwnerReading): OwnerReading {
    return {
        owner: b.owner, cpuMs: a.cpuMs + b.cpuMs, started: a.started + b.started, atLeast: a.atLeast || b.atLeast, live: [...a.live, ...b.live],
        programs: programsOf([...a.programs, ...b.programs]), notCounted: a.notCounted ?? b.notCounted, ...(b.was ?? a.was ? { was: (b.was ?? a.was)! } : {}),
    };
}
