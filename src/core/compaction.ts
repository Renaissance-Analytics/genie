import type { StreamEvent } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';

/**
 * ONE COMPACTION IS ONE ROW (Tynn #1549): there from the moment it begins, and the same row says how it ended. The ledger keeps every
 * update as it came (began, ended, and the notice with the sizes); every view reads them joined, through here.
 */
export type CompactionEvent = Extract<StreamEvent, { kind: 'divider' }>;
/** `cut`: nothing said its end, and what came after it says that it is over. `nothing`: there was nothing to compact yet, so no row stands. */
export type CompactionPhase = 'running' | 'completed' | 'failed' | 'cancelled' | 'ended' | 'cut' | 'nothing';

/** The one reason that is no failure: the conversation has too little in it to leave anything out, and the provider tries again later. */
const NOTHING_YET = 'too_few_groups';

/** The words of an update, as the provider's driver says them. An end this Genie does not know is an end. */
export function compactionPhaseOf(status: string): CompactionPhase {
    return status === 'in_progress' ? 'running' : status === 'completed' || status === 'failed' || status === 'cancelled' ? status : 'ended';
}

/** It is done: said so, or recorded by a Genie that only recorded finished ones. */
export const isCompacted = (e: CompactionEvent): boolean => e.phase === undefined || e.phase === 'completed';

/** The newest compaction, as far as the rows read so far tell. */
export interface OpenCompaction {
    readonly event: CompactionEvent;
    /** Its sizes may still come: it is done and said none, and nothing has come since. */
    readonly wantsSizes: boolean;
}

export interface CompactionStep {
    readonly open: OpenCompaction | null;
    /** The compaction's own row reads this from now on. */
    readonly change?: CompactionEvent;
    /** The row read is no row of its own: it was more about the compaction that has one. */
    readonly joined?: true;
}

/** Rows after which a compaction that never said its end is over. */
const ENDS = new Set<StreamEvent['kind']>(['turn', 'run', 'stopped', 'finished']);
/** Rows that say nothing new, and may stand between its end and its sizes. */
const quiet = (e: StreamEvent): boolean => e.kind === 'usage' || e.kind === 'prompt_delivery' || (e.kind === 'notice' && e.level === 'debug');

/** What `event` does to the newest compaction. */
export function compactionStep(open: OpenCompaction | null, event: StreamEvent): CompactionStep {
    if (event.kind !== 'divider') {
        if (open === null) return { open };
        if (open.event.phase === 'running' && ENDS.has(event.kind)) {
            const change: CompactionEvent = { ...open.event, phase: 'cut' };
            return { open: { event: change, wantsSizes: false }, change };
        }
        return { open: open.wantsSizes && !quiet(event) ? { ...open, wantsSizes: false } : open };
    }
    const own = (e: CompactionEvent, wantsSizes: boolean): CompactionStep => ({ open: { event: e, wantsSizes }, change: e, joined: true });
    if (event.phase === undefined) {
        // The notice with the sizes: before its end was said, or right after.
        return open !== null && (open.event.phase === 'running' || open.wantsSizes)
            ? own({ ...open.event, phase: 'completed', before: event.before, after: event.after }, false)
            : { open: { event, wantsSizes: false } };
    }
    const same = open !== null && open.event.phase !== undefined && (open.event.id ?? null) === (event.id ?? null);
    if (event.phase === 'running') {
        // Said again while it runs; an id that had its end begins nothing new either.
        if (same && (open.event.phase === 'running' || event.id !== undefined)) return { open, joined: true };
        // Another one began and the first never said its end.
        return { open: { event, wantsSizes: false }, ...(open?.event.phase === 'running' ? { change: { ...open.event, phase: 'cut' as const } } : {}) };
    }
    const phase = event.phase === 'failed' && event.reason === NOTHING_YET ? 'nothing' : event.phase;
    if (same && (open.event.phase === 'running' || open.event.phase === 'cut')) return own({ ...open.event, phase, ...(event.reason === undefined ? {} : { reason: event.reason }) }, phase === 'completed');
    if (same && event.id !== undefined) return { open, joined: true };
    return { open: { event: { ...event, phase }, wantsSizes: phase === 'completed' } };
}

/** The rows with every compaction as one row, where it began and with its first time. */
export function joinCompactions(rows: readonly TimedEvent[]): readonly TimedEvent[] {
    if (!rows.some((r) => r.event.kind === 'divider' && r.event.phase !== undefined)) return rows;
    const out: TimedEvent[] = [];
    let open: OpenCompaction | null = null, at = -1;
    for (const row of rows) {
        const step: CompactionStep = compactionStep(open, row.event);
        open = step.open;
        if (step.change) out[at] = { ...out[at]!, event: step.change };
        if (step.joined) continue;
        if (row.event.kind === 'divider') at = out.length;
        out.push(row.event.kind === 'divider' && open !== null && open.event !== row.event ? { ...row, event: open.event } : row);
    }
    return out.filter((r) => r.event.kind !== 'divider' || r.event.phase !== 'nothing');
}

/** How a compaction reads in the chat. `live`: the agent is in a turn, so one with no end yet runs. */
export function compactionWords(e: CompactionEvent, live: boolean): string {
    switch (e.phase) {
        case 'running': return live ? 'Compacting the conversation' : 'Compacting stopped before it was done';
        case 'cut': return 'Compacting stopped before it was done';
        case 'failed': return 'The conversation could not be compacted';
        case 'cancelled': return 'Compacting was stopped';
        case 'ended': return 'Compacting ended';
        default: return `Compacted the context${e.before !== null && e.after !== null ? ` from ${e.before.toLocaleString('en-US')} to ${e.after.toLocaleString('en-US')} tokens` : ''}`;
    }
}

const COMPACT = /^\/compact(\s|$)/;

/**
 * A `/compact` THE PERSON SENT, SAID ONCE. The provider answers one that did not work with a message of its own. When it FAILED that answer
 * says why, so our line goes; when the person STOPPED it the line says it, and the answer goes. Which answer it is comes from the turn and
 * the order of the rows, never from its words. `rows` are joined ({@link joinCompactions}); the answer is the ids left out.
 */
export function saidTwice(rows: readonly TimedEvent[]): ReadonlySet<string> {
    const out = new Set<string>();
    /** Queued behind a turn: it is asked when it is handed over. */
    const waiting = new Set<string>();
    /** The turn that runs is a `/compact`'s. `begun`: something of that turn has come, so the next turn is another one. */
    let asked = false, begun = false;
    let failed: string | null = null, stopped = false;
    const ask = (yes: boolean): void => { asked = yes; begun = false; failed = null; stopped = false; };
    for (const { id, event: e } of rows) {
        if (e.kind === 'message' && e.speaker === 'you') {
            const compact = COMPACT.test(e.text.trim());
            if (e.pending !== undefined) { if (compact) waiting.add(e.pending.id); } else ask(compact);
        } else if (e.kind === 'prompt_delivery' && e.status === 'sent' && waiting.has(e.id)) ask(true);
        else if (e.kind === 'notice' && e.ran === 'compact') { ask(true); begun = true; }
        else if (e.kind === 'run' || (e.kind === 'turn' && begun)) ask(false);
        else if (e.kind === 'stopped' || e.kind === 'finished') begun = true;
        else if (e.kind === 'divider') {
            begun = true;
            failed = asked && e.phase === 'failed' ? id : null;
            stopped = asked && e.phase === 'cancelled';
        } else if (e.kind === 'message' && e.speaker === 'agent') {
            begun = true;
            if (stopped) out.add(id);
            if (failed !== null) out.add(failed);
        }
    }
    return out;
}
