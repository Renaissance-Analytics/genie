/**
 * WHAT USES THE COMPUTER, AND WHO STARTED IT (Tynn #1439). The numbers alone: a reader of the machine (one per system, src/main) gives a
 * reading every two seconds, and this keeps an hour of it and answers. No page yet; a page would read the same answer.
 *
 * ONE RULE: what could not be counted is said, never hidden in a total (the coordinator, 2026-12-28). So whatever the machine was busy
 * with beyond what somebody is named for stands as `notAssignedMs`, and every known hole has its own sentence in `notCounted`.
 */

export type LoadOwnerKind = 'agent' | 'terminal' | 'process' | 'service' | 'site' | 'genie' | 'left-over';

/** Whose processes: one agent, terminal, hosted process, service or site; Genie's own; or an agent's that is gone. */
export interface LoadOwner {
    readonly kind: LoadOwnerKind;
    readonly id: string;
    readonly name: string;
    /** `null`: no workspace's (Genie's own). */
    readonly workspace: string | null;
    /** The agent it belongs to, where it is not the agent itself: its terminal, its hosted process. */
    readonly agent?: string;
}

export interface LoadProcess {
    readonly pid: number;
    readonly parent: number;
    readonly name: string;
    /** Masked (core/command-mask.ts) before it gets here; `null`: not readable. */
    readonly command: string | null;
    readonly startedAtMs: number;
    /** Since it started. */
    readonly cpuMs: number;
    readonly memoryBytes: number;
}

/** The programs of one owner that have the same name, the ended ones too. */
export interface LoadProgram {
    readonly name: string;
    readonly count: number;
    readonly cpuMs: number;
    /** The command line of one of them, masked. */
    readonly example?: string | null;
}

/** One owner in one reading. The counters only grow while the reader runs. */
export interface OwnerReading {
    readonly owner: LoadOwner;
    readonly cpuMs: number;
    readonly started: number;
    /** Some may have started and ended unseen: `started` is a least number. */
    readonly atLeast: boolean;
    readonly live: readonly LoadProcess[];
    readonly programs: readonly LoadProgram[];
    /** Why not everything of it is in the numbers; `null`: everything is. */
    readonly notCounted: string | null;
    /** Under which name its counters ran until now: what an agent left behind was the agent's. */
    readonly was?: string;
}

export interface MachineReading {
    /** The same reader without a break. Another one starts its counters again, and what ran in between was counted by nobody. */
    readonly run: string;
    readonly atMs: number;
    readonly cores: number;
    /** All processors together, since the machine started. */
    readonly busyMs: number;
    readonly memoryBytes: number;
    readonly memoryUsedBytes: number;
    readonly owners: readonly OwnerReading[];
    /** Everybody else's programs that are running, by name. */
    readonly others: ReadonlyArray<LoadProgram & { readonly memoryBytes: number }>;
    /** Programs under nobody whose parent has ended: an agent may have started them before the reader ran, and nobody can tell. */
    readonly orphans: readonly LoadProcess[];
    /** What this reader never sees. */
    readonly notSeen?: readonly string[];
}

/** Of one owner over a stretch of time. `cores`: 1 is one processor in full use. */
export interface OwnerLoad {
    readonly owner: LoadOwner;
    readonly cores: number;
    readonly cpuMs: number;
    readonly started: number;
    readonly atLeast: boolean;
    readonly memoryBytes: number;
    readonly processes: readonly LoadProcess[];
    readonly programs: readonly LoadProgram[];
    readonly notCounted: string | null;
}

export interface LoadAnswer {
    readonly fromMs: number;
    readonly toMs: number;
    readonly cores: number;
    readonly busyCores: number;
    readonly memoryBytes: number;
    readonly memoryUsedBytes: number;
    readonly owners: readonly OwnerLoad[];
    readonly others: ReadonlyArray<{ readonly name: string; readonly count: number; readonly cores: number; readonly memoryBytes: number }>;
    readonly orphans: readonly LoadProcess[];
    /** What the machine was busy with and nobody above is named for. */
    readonly notAssignedCores: number;
    readonly notCounted: readonly string[];
}

/** Ten seconds of it: enough to see when something began, small enough to keep an hour of. */
export interface LoadStep {
    readonly fromMs: number;
    readonly toMs: number;
    readonly busyCores: number;
    readonly owners: ReadonlyArray<{ readonly key: string; readonly cores: number; readonly started: number }>;
}

export const STEP_MS = 10_000;
export const KEPT_MS = 3_600_000;
/** What "now" is: the shortest stretch in which one busy moment is not everything. */
export const NOW_MS = 10_000;

export const ownerKey = (o: LoadOwner): string => `${o.kind}:${o.id}`;

const clock = (at: number): string => new Date(at).toISOString().slice(11, 19);

interface Gap { readonly fromMs: number; readonly toMs: number }

export class ComputerLoad {
    /** The readings of the last stretch asked for as "now", newest last. */
    #recent: MachineReading[] = [];
    #steps: LoadStep[] = [];
    #stepFrom: MachineReading | null = null;
    #gaps: Gap[] = [];
    /** Whose names the steps carry. */
    readonly #names = new Map<string, LoadOwner>();

    add(reading: MachineReading): void {
        const last = this.#recent.at(-1);
        if (last && reading.atMs <= last.atMs) return;
        for (const o of reading.owners) this.#names.set(ownerKey(o.owner), o.owner);
        if (last && last.run !== reading.run) {
            this.#gaps.push({ fromMs: last.atMs, toMs: reading.atMs });
            this.#recent = [];
            this.#stepFrom = null;
        }
        this.#recent.push(reading);
        // One older than the stretch stays: it is what the stretch is measured from.
        while (this.#recent.length > 2 && this.#recent[1]!.atMs <= reading.atMs - NOW_MS) this.#recent.shift();
        this.#stepFrom ??= reading;
        if (reading.atMs - this.#stepFrom.atMs >= STEP_MS) {
            const a = difference(this.#stepFrom, reading);
            this.#steps.push({ fromMs: a.fromMs, toMs: a.toMs, busyCores: a.busyCores, owners: a.owners.filter((o) => o.cpuMs > 0 || o.started > 0).map((o) => ({ key: ownerKey(o.owner), cores: o.cores, started: o.started })) });
            this.#stepFrom = reading;
        }
        const from = reading.atMs - KEPT_MS;
        this.#steps = this.#steps.filter((s) => s.toMs > from);
        this.#gaps = this.#gaps.filter((g) => g.toMs > from);
        const named = new Set([...this.#steps.flatMap((s) => s.owners.map((o) => o.key)), ...reading.owners.map((o) => ownerKey(o.owner))]);
        for (const key of this.#names.keys()) if (!named.has(key)) this.#names.delete(key);
    }

    /** The last ten seconds; `null` until there are two readings of one reader. */
    now(): LoadAnswer | null {
        const [first, last] = [this.#recent[0], this.#recent.at(-1)];
        if (!first || !last || first === last) return null;
        const answer = difference(first, last);
        return { ...answer, notCounted: [...answer.notCounted, ...this.#gaps.map((g) => `everything from ${clock(g.fromMs)} to ${clock(g.toMs)} UTC: the reader was not running`)] };
    }

    /** The last hour, oldest first, and whose each key is. */
    history(): { readonly steps: readonly LoadStep[]; readonly names: ReadonlyMap<string, LoadOwner> } {
        return { steps: this.#steps, names: this.#names };
    }
}

/** What happened between two readings of the same reader. */
export function difference(a: MachineReading, b: MachineReading): LoadAnswer {
    const ms = b.atMs - a.atMs, cores = (cpu: number): number => (ms > 0 ? cpu / ms : 0);
    const before = new Map(a.owners.map((o) => [ownerKey(o.owner), o]));
    const owners = b.owners.map((o): OwnerLoad => {
        const was = before.get(ownerKey(o.owner)) ?? (o.was === undefined ? undefined : before.get(o.was));
        // Smaller than before: the counters of this one began again, so all it has now is new.
        const same = was !== undefined && o.cpuMs >= was.cpuMs && o.started >= was.started ? was : null;
        const programs = o.programs.map((p) => {
            const q = same?.programs.find((x) => x.name === p.name);
            return { ...p, count: p.count - (q?.count ?? 0), cpuMs: p.cpuMs - (q?.cpuMs ?? 0) };
        }).filter((p) => p.count > 0 || p.cpuMs > 0).sort((x, y) => y.cpuMs - x.cpuMs);
        const cpuMs = o.cpuMs - (same?.cpuMs ?? 0);
        return {
            owner: o.owner, cores: cores(cpuMs), cpuMs, started: o.started - (same?.started ?? 0), atLeast: o.atLeast,
            memoryBytes: o.live.reduce((n, p) => n + p.memoryBytes, 0), processes: o.live, programs, notCounted: o.notCounted,
        };
    }).sort((x, y) => y.cpuMs - x.cpuMs);
    const others = b.others.map((o) => {
        const was = a.others.find((x) => x.name === o.name);
        return { name: o.name, count: o.count, cores: cores(Math.max(0, o.cpuMs - (was?.cpuMs ?? 0))), memoryBytes: o.memoryBytes };
    }).sort((x, y) => y.cores - x.cores);
    const busyCores = cores(Math.max(0, b.busyMs - a.busyMs));
    const named = owners.reduce((n, o) => n + o.cores, 0) + others.reduce((n, o) => n + o.cores, 0);
    return {
        fromMs: a.atMs, toMs: b.atMs, cores: b.cores, busyCores, memoryBytes: b.memoryBytes, memoryUsedBytes: b.memoryUsedBytes,
        owners, others, orphans: b.orphans, notAssignedCores: Math.max(0, busyCores - named),
        notCounted: [...owners.filter((o) => o.notCounted !== null).map((o) => `${o.owner.name}: ${o.notCounted!}`), ...(b.notSeen ?? [])],
    };
}

/** What somebody other than the genie agent may see: their own, and nobody else's name, command or number. */
export function onlyOf(answer: LoadAnswer, mine: (owner: LoadOwner) => boolean): Pick<LoadAnswer, 'fromMs' | 'toMs' | 'cores' | 'owners' | 'notCounted'> {
    const owners = answer.owners.filter((o) => mine(o.owner));
    return { fromMs: answer.fromMs, toMs: answer.toMs, cores: answer.cores, owners, notCounted: owners.filter((o) => o.notCounted !== null).map((o) => `${o.owner.name}: ${o.notCounted!}`) };
}
