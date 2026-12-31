/**
 * SAFE MODE (spec .ai/plans/genie-crash-safe-mode-reporting-spec.md §1-§2; Tynn story #386; the owner, 2026-11-06: "we
 * need a way to make sure crashes are detected and we come up in safe mode, with no agents auto starting").
 *
 * THE CLEAN-EXIT MARKER is genie-host's: `runtime/clean-exit.json`, written LAST by the host's own end (a quit and "Shut
 * down everything" — the window asks the host to end —, an update's install, the idle exit, a SIGTERM) and removed by the
 * next one once it serves (Tynn #1153: a new host the launcher ends before that is not a crash of the host before it). A window is not a run: "Just close the UI" leaves the host, its agents, sites and processes running, so that run
 * has not ended and nothing is written. A window that hangs while the host lives on is the hang watchdog's (cut 3), which
 * puts the same state on with its own cause.
 *
 * Its absence at the next boot means the last run did not end cleanly, and that start is in SAFE MODE: nothing starts by
 * itself. Two unclean ends within {@link CRASH_LOOP_MS} are a crash loop, and safe mode is then KEPT across restarts, a
 * clean one included, until the person leaves it.
 *
 * The very first boot of a Genie that writes the marker finds neither the marker nor this record: there was no run of it
 * to end, and it is not safe mode (an upgrade from a Genie before this one would otherwise always start in it).
 *
 * A CLOUD WORKSTATION IS UNATTENDED (Tynn #1618): nobody sits there to start its agents again, so ONE unclean end is a normal
 * start, and who ran goes on ({@link BootDecision.comingBack}). Safe mode is for the crash loop only, and its machine going
 * down counts as an end like any other: nothing else would see one that takes its machine with it again and again.
 */

/** Written LAST by genie-host's own clean end, removed at its boot (`<genieRoot>/runtime/clean-exit.json`). */
export const CLEAN_EXIT_FILE = 'clean-exit.json';
/** Safe mode's own record: the unclean ends seen, and whether a crash loop keeps safe mode on. */
export const SAFE_MODE_FILE = 'safe-mode.json';
/** The host's last sign of life: when, and which agents had a session. */
export const ALIVE_FILE = 'alive.json';
/** The sign of life before the last one: read when the last one is torn or partial, so a cut write never reads as "nothing". */
export const ALIVE_PREV_FILE = 'alive.prev.json';
/** Two unclean ends this close are a crash loop. */
export const CRASH_LOOP_MS = 10 * 60 * 1000;
/** Until the hang watchdog (cut 3) names one ("it stopped responding"). */
export const UNKNOWN_CAUSE = 'unknown';
/** How many unclean ends the record keeps: enough to see a loop, never a growing file. */
const KEPT_ENDS = 5;

export interface CleanExit {
    readonly at: number;
    readonly reason: string;
    readonly pid: number;
    /** The host that booted on this clean end and has not served yet (Tynn #1153). Never written by an older Genie. */
    readonly boot?: { readonly pid: number; readonly build: string };
}

export interface Alive {
    readonly at: number;
    readonly pid: number;
    readonly agents: readonly string[];
    /** Those of them with a turn in flight. Only an unattended host writes it; absent = not known. */
    readonly midTurn?: readonly string[];
}

/** Who an unattended host's sudden end cut off: to be started again, those mid-turn told to go on. */
export interface ComingBack { readonly running: readonly string[]; readonly midTurn: readonly string[] }

export interface SafeModeRecord {
    /** When each recent unclean end happened (its run's last sign of life), oldest first. */
    readonly uncleanEnds: readonly number[];
    /** A crash loop: safe mode stays on, restart after restart, until the person leaves it. */
    readonly kept: boolean;
    /** When this record last changed: the order of what Tynn is told (Tynn #1650). Only an unattended host writes it. */
    readonly changedAt?: number;
    /** The last order Tynn took: the next one is after it whatever this machine's clock says by then, or Tynn drops it as an old one. */
    readonly toldOrder?: number;
}

/** What Tynn is told of an unattended machine (Tynn #1650). */
export interface SuddenEnds { readonly order: number; readonly safeMode: boolean; readonly ends: readonly number[] }

/** How far ahead of its own clock Tynn takes an order. */
export const CLOCK_AHEAD_MS = 5 * 60 * 1000;
/** So many changes after the last order Tynn took, one is still counted on from that, however far behind the clock is by then: two changes never have one order. */
const COUNTED_ON = 1_000;
/** The latest order Tynn takes now, as far as this machine knows. */
const latestTaken = (told: number | undefined, now: number): number => Math.max(now + CLOCK_AHEAD_MS, told === undefined ? 0 : told + COUNTED_ON);
/** The order of a change now: after the one before it, also when the clock was put back, and always after the last one Tynn took. One from a clock that was far ahead is not followed: Tynn did not take it. */
export function nextOrder({ changedAt: before, toldOrder: told }: Pick<SafeModeRecord, 'changedAt' | 'toldOrder'>, now: number): number {
    return Math.max(now, told === undefined ? 0 : told + 1, before !== undefined && before <= latestTaken(told, now) ? before + 1 : 0);
}
/** Whether Tynn would not take this record's order: it is from a clock that has been put back since, or before what Tynn has. */
export const orderIsStale = ({ changedAt: at, toldOrder: told }: Pick<SafeModeRecord, 'changedAt' | 'toldOrder'>, now: number): boolean =>
    at !== undefined && told !== at && (at > latestTaken(told, now) || (told !== undefined && at < told));

export interface SafeModeItem {
    readonly id: string;
    readonly name: string;
}

export interface SafeModeView {
    readonly active: boolean;
    /** When the last run ended uncleanly (its last sign of life); `null` = not known, or not in safe mode. */
    readonly at: number | null;
    /** Why, in a few words; {@link UNKNOWN_CAUSE} until the watchdog (cut 3) records one. */
    readonly cause: string;
    readonly crashLoop: boolean;
    /** The agents that were running, by id: each has its own Start. */
    readonly agents: readonly string[];
    /** The kept processes and the sites this start held down. */
    readonly processes: readonly SafeModeItem[];
    readonly sites: readonly SafeModeItem[];
    /** Nobody sits at this machine (a cloud workstation): it is the machine that stopped (Tynn #1618). */
    readonly unattended?: true;
}

export const NOT_SAFE: SafeModeView = { active: false, at: null, cause: UNKNOWN_CAUSE, crashLoop: false, agents: [], processes: [], sites: [] };

const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const objectOf = (raw: string | null): Record<string, unknown> | null => {
    if (raw === null) return null;
    try {
        const parsed: unknown = JSON.parse(raw);
        return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    } catch {
        return null;
    }
};

/** The marker, or `null` when there is none. One that cannot be read is no proof of a clean end: `null` too. */
export function parseCleanExit(raw: string | null): CleanExit | null {
    const o = objectOf(raw);
    if (!o || !isNumber(o.at)) return null;
    const boot = o.boot !== null && typeof o.boot === 'object' ? (o.boot as { pid?: unknown; build?: unknown }) : null;
    return {
        at: o.at, reason: typeof o.reason === 'string' ? o.reason : '', pid: isNumber(o.pid) ? o.pid : 0,
        ...(boot && typeof boot.build === 'string' ? { boot: { pid: isNumber(boot.pid) ? boot.pid : 0, build: boot.build } } : {}),
    };
}

export function parseAlive(raw: string | null): Alive | null {
    const o = objectOf(raw);
    // A sign of life without its list is a partial one: not believed (the one before it is read instead).
    if (!o || !isNumber(o.at) || !Array.isArray(o.agents)) return null;
    const texts = (v: readonly unknown[]): string[] => v.filter((a): a is string => typeof a === 'string');
    return { at: o.at, pid: isNumber(o.pid) ? o.pid : 0, agents: texts(o.agents), ...(Array.isArray(o.midTurn) ? { midTurn: texts(o.midTurn) } : {}) };
}

/** `absent` = no record (the first boot of this Genie); `unreadable` = there is one, and it is not believed. */
export function parseRecord(raw: string | null): SafeModeRecord | 'absent' | 'unreadable' {
    if (raw === null) return 'absent';
    const o = objectOf(raw);
    if (!o) return 'unreadable';
    const ends = Array.isArray(o.uncleanEnds) ? o.uncleanEnds.filter(isNumber) : [];
    return { uncleanEnds: ends, kept: o.kept === true, ...(isNumber(o.changedAt) ? { changedAt: o.changedAt } : {}), ...(isNumber(o.toldOrder) ? { toldOrder: o.toldOrder } : {}) };
}

export interface BootDecision {
    readonly active: boolean;
    readonly at: number | null;
    readonly crashLoop: boolean;
    readonly agents: readonly string[];
    readonly record: SafeModeRecord;
    /** Set after one sudden end of an unattended host, which is no safe mode. */
    readonly comingBack?: ComingBack;
}

/** What this boot is: from the marker, the record and the last run's last sign of life. */
export function bootDecision(input: {
    readonly cleanExit: CleanExit | null; readonly record: SafeModeRecord | 'absent' | 'unreadable'; readonly alive: Alive | null; readonly now: number;
    /** When this machine booted; absent = not known. */
    readonly machineBootedAt?: number;
    /** Whether the last run left a crash record of its own (a hang, an exit code): asked only when it matters. */
    readonly leftATrace?: () => boolean;
    /** Nobody sits at this machine (a cloud workstation). */
    readonly unattended?: boolean;
}): BootDecision {
    const { cleanExit, alive, now } = input;
    if (input.record === 'absent' && cleanExit === null) {
        return { active: false, at: null, crashLoop: false, agents: [], record: { uncleanEnds: [], kept: false } };
    }
    const record: SafeModeRecord = input.record === 'absent' || input.record === 'unreadable' ? { uncleanEnds: [], kept: false } : input.record;
    if (cleanExit !== null) {
        // A clean end. Only a crash loop the person has not left keeps safe mode on.
        return { active: record.kept, at: record.kept ? (record.uncleanEnds.at(-1) ?? null) : null, crashLoop: record.kept, agents: [], record };
    }
    // THE MACHINE WENT DOWN, NOT GENIE (Tynn #598): the last run's last sign of life is from before this machine booted, and
    // it left no crash record of its own. A restart, a shutdown or a power cut ended it, as it ended everything else.
    if (input.unattended !== true && alive !== null && input.machineBootedAt !== undefined && alive.at < input.machineBootedAt && input.leftATrace?.() === false) {
        return { active: record.kept, at: record.kept ? (record.uncleanEnds.at(-1) ?? null) : null, crashLoop: record.kept, agents: [], record };
    }
    const end = alive?.at ?? now;
    const previous = record.uncleanEnds.at(-1);
    const loop = record.kept || (previous !== undefined && Math.abs(end - previous) <= CRASH_LOOP_MS);
    const seen: SafeModeRecord = { ...record, uncleanEnds: [...record.uncleanEnds, end].slice(-KEPT_ENDS), kept: loop };
    if (input.unattended === true && !loop) {
        return { active: false, at: null, crashLoop: false, agents: [], record: seen, comingBack: { running: alive?.agents ?? [], midTurn: alive?.midTurn ?? [] } };
    }
    return { active: true, at: end, crashLoop: loop, agents: alive?.agents ?? [], record: seen };
}

/** The banner's first line: "Genie didn't shut down cleanly at 11:12 PM (unknown). Nothing was started." */
export function safeModeWords(view: SafeModeView, clock: (at: number) => string): string {
    const when = view.at === null ? '' : ` at ${clock(view.at)}`;
    return `Genie didn’t shut down cleanly${when} (${view.cause}). Nothing was started.`;
}

/** A crash loop's second line: why safe mode is still on after a restart. */
export const CRASH_LOOP_WORDS = 'It happened twice within 10 minutes, so Genie stays in safe mode until you leave it.';
