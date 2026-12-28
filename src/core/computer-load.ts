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

export class ComputerLoad {
    add(_reading: MachineReading): void {}
    now(): LoadAnswer | null { return null; }
    history(): { readonly steps: readonly LoadStep[]; readonly names: ReadonlyMap<string, LoadOwner> } { return { steps: [], names: new Map() }; }
}

export function onlyOf(answer: LoadAnswer, _mine: (owner: LoadOwner) => boolean): Pick<LoadAnswer, 'fromMs' | 'toMs' | 'cores' | 'owners' | 'notCounted'> {
    return answer;
}
