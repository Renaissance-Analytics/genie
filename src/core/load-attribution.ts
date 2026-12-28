import type { LoadOwner, LoadProgram, MachineReading } from './computer-load.js';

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

export class LoadAttribution {
    constructor(_genie: { readonly owner: LoadOwner; readonly pids: (processes: readonly RawProcess[]) => readonly number[] }) {}
    add(_root: LoadRoot): void { /* not yet */ }
    change(_key: string, _more: Partial<Pick<LoadRoot, 'group' | 'notCounted' | 'owner'>>): void { /* not yet */ }
    gone(_key: string): void { /* not yet */ }
    get roots(): readonly LoadRoot[] { return []; }
    letGo(): string[] { return []; }
    read(raw: RawReading): MachineReading {
        return { run: raw.run, atMs: raw.atMs, cores: raw.cores, busyMs: raw.busyMs, memoryBytes: raw.memoryBytes, memoryUsedBytes: raw.memoryUsedBytes, owners: [], others: [], orphans: [] };
    }
}
