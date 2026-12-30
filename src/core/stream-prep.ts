import { activityRows, deliveryStep, joinToolFrame, repeatsCompaction, resolveThinkTokens, resolveToolDurations, resolveTurnCosts, type TimedEvent } from './stream-view.js';
import { compactionStep, type OpenCompaction } from './compaction.js';
import type { PromptDelivery } from './prompt-delivery.js';
import type { StreamEvent } from './stream-event.js';
import { moreOfThought } from './whole-replies.js';
import { grewTogether } from './agent-push-wire.js';

/**
 * THE WORK STREAM'S PREPARATION (the owner, 2026-10-22: never rebuild the whole thread per update).
 *
 * What the Stream shows is the ledger's activity (`activityRows`: no messages, debug notices put their estimate on the
 * thought before them, a tool call's updates folded into the call's row), with each thought's token delta
 * (`resolveThinkTokens`), each usage report's rise (`resolveTurnCosts`), each call's duration (`resolveToolDurations`,
 * over every frame) and each compaction divider's summarised turns. `prepareStream` is that pipeline over the whole
 * ledger — the reference. `StreamPrep` is the same result as a FOLD: it keeps what those passes carry from row to row,
 * reads only the rows a push adds, and undoes the newest row when the wire replaces it. Proven equal at every step of
 * generated pushes (test/stream-prep.test.ts).
 *
 * IT READS THE RAW LEDGER, AND NOTHING ELSE. The wire appends rows or replaces the newest; where it changed an earlier one (an
 * agent that starts again, a history read: Tynn #1404) it says so, and the whole list is read again. A folded or filtered list
 * changes in its middle, which this cannot see: a call's end then never reached its row (Tynn #1296). Fold once, here, and
 * filter what comes out. A caller that breaks this is caught where it shows, at the calls still open (`#brokenAt`).
 */

/** How many activity rows the Stream holds while Following Live, and how many each page of history adds. */
export const STREAM_LIVE_ROWS = 500;

export interface PreparedStream {
    /** The activity rows, tokens and costs resolved. */
    readonly rows: readonly TimedEvent[];
    /** A call's first frame to its terminal update, by toolCallId. */
    readonly durations: ReadonlyMap<string, number>;
    /** Per compaction divider (by row id): the highest turn started before it. */
    readonly summarised: ReadonlyMap<string, number>;
    /** By a queued message's id, the row (its id) that says how it stands now: the newest shown of it (Tynn #1612). */
    readonly deliveries: ReadonlyMap<string, string>;
}

/** The reference: the whole pipeline over the whole ledger (what the Stream ran on every push). */
export function prepareStream(ledger: readonly TimedEvent[]): PreparedStream {
    const rows = resolveTurnCosts(resolveThinkTokens(activityRows(ledger)));
    const durations = resolveToolDurations(ledger);
    const summarised = new Map<string, number>();
    let turnsSoFar = 0;
    for (const row of rows) {
        if (row.event.kind === 'turn') turnsSoFar = Math.max(turnsSoFar, row.event.n);
        else if (row.event.kind === 'divider') summarised.set(row.id, turnsSoFar);
    }
    const deliveries = new Map<string, string>();
    for (const { id, event: e } of rows) if (e.kind === 'prompt_delivery') deliveries.set(e.id, id);
    return { rows, durations, summarised, deliveries };
}

type Totals = { cost: number | null; in: number | null; out: number | null };

/** What processing ONE ledger row changed — enough to put everything back as it was before it. */
interface Undo {
    outLength: number;
    replaced: Array<[number, TimedEvent]>;
    joinAdded: string | null;
    lastThink: number;
    usageSeen: boolean;
    lastUsed: number;
    pending: number[];
    previous: Totals;
    started: Array<[string, number | undefined]>;
    durations: Array<[string, number | undefined]>;
    turnsSoFar: number;
    summarisedAdded: string | null;
    lastActivity: StreamEvent | undefined;
    compaction: { readonly open: OpenCompaction | null; readonly at: number; readonly gone: number };
    open: readonly OpenCall[];
    delivery: { readonly id: string; readonly status: PromptDelivery | undefined; readonly at: number | undefined; readonly row: string | undefined } | null;
}

/** How many of the newest open calls are looked at again per push. */
const WATCHED = 16;
type OpenCall = { readonly id: string; readonly index: number; readonly row: TimedEvent };

export class StreamPrep {
    #out: TimedEvent[] = [];
    /** toolCallId → its row in `#out` (joinToolCalls). */
    #join = new Map<string, number>();
    /** The newest thought in `#out` — where a debug notice's estimate goes (activityRows); -1 = none yet. */
    #lastThink = -1;
    /** resolveThinkTokens: a usage report seen yet, the last one's `used`, the thoughts since it. */
    #usageSeen = false;
    #lastUsed = 0;
    #pending: number[] = [];
    /** resolveTurnCosts: the last value of each running total. */
    #previous: Totals = { cost: null, in: null, out: null };
    /** resolveToolDurations. */
    #started = new Map<string, number>();
    #durations = new Map<string, number>();
    #turnsSoFar = 0;
    #summarised = new Map<string, number>();
    /** How each queued message stands, and the row in `#out` that says it (Tynn #1612). */
    #deliveries = new Map<string, PromptDelivery>();
    #deliveryAt = new Map<string, number>();
    /** That row's id: what the Stream reads. */
    #deliveryRow = new Map<string, string>();
    /** The newest ACTIVITY row read (activityRows' last, before its tool updates fold): a compaction repeating it is not a row (genie#1249). */
    #lastActivity: StreamEvent | undefined;
    /** joinCompactions: the newest compaction, its row in `#out`, and how many of those rows stand for nothing (too little to compact). */
    #compaction: Undo['compaction'] = { open: null, at: -1, gone: 0 };
    /** What the fold has read: how many ledger rows, the first, the newest and the one before it, and the mark the list came with (agent-push-wire.ts). */
    #length = 0;
    #first: TimedEvent | undefined;
    #last: TimedEvent | undefined;
    #beforeLast: TimedEvent | undefined;
    #mark: object | undefined;
    #undo: Undo | null = null;

    /** The newest calls not ended yet: where each one's first frame stands in the ledger, and the row read there. */
    #open: readonly OpenCall[] = [];
    readonly #onBroken: (why: string) => void;
    #said = false;

    constructor(onBroken: (why: string) => void = (why) => { console.error(`[genie] ${why}`); }) { this.#onBroken = onBroken; }

    /** The prepared stream for `ledger`, reading only what changed since the last call. */
    update(ledger: readonly TimedEvent[]): PreparedStream {
        const n = ledger.length;
        // Did it only grow since? The mark says it, where both lists have one.
        const mark = grewTogether(ledger), marked = mark !== undefined && this.#mark !== undefined;
        const sameBase = this.#length > 0 && n >= this.#length && ledger[0] === this.#first && (!marked || mark === this.#mark);
        this.#mark = mark;
        const broken = sameBase ? this.#brokenAt(ledger) : null;
        if (broken !== null && !this.#said) {
            this.#said = true;
            this.#onBroken(`StreamPrep was given a list whose row ${broken} of ${n} changed. It reads the raw ledger, which only grows or replaces its newest row; it read the whole list again.`);
        }
        // Without one: where only the newest row was replaced, the row before it is as it was.
        const earlier = !marked && this.#length > 1 && ledger[this.#length - 1] !== this.#last && ledger[this.#length - 2] !== this.#beforeLast;
        if (!sameBase || broken !== null || earlier) {
            this.#reset();
            this.#process(ledger, 0);
        } else if (ledger[this.#length - 1] !== this.#last) {
            // The newest row was replaced (it grew, or its status moved): undo it, then read it and anything after again.
            if (this.#undo === null || this.#length < 2) {
                this.#reset();
                this.#process(ledger, 0);
            } else {
                this.#rollback(this.#undo);
                this.#length -= 1;
                this.#process(ledger, this.#length);
            }
        } else if (n > this.#length) {
            this.#process(ledger, this.#length);
        }
        // The fold's own array and maps, read by the caller now (a copy would cost the whole history again).
        return { rows: this.#compaction.gone > 0 ? this.#out.filter((r) => r.event.kind !== 'divider' || r.event.phase !== 'nothing') : this.#out, durations: this.#durations, summarised: this.#summarised, deliveries: this.#deliveryRow };
    }

    /** A row before the newest that is not the row read there: only the open calls' are looked at, a handful a push. */
    #brokenAt(ledger: readonly TimedEvent[]): number | null {
        for (const { index, row } of this.#open) if (index < this.#length - 1 && ledger[index] !== row) return index;
        return null;
    }

    #reset(): void {
        this.#open = [];
        this.#out = [];
        this.#join = new Map();
        this.#lastThink = -1;
        this.#usageSeen = false;
        this.#lastUsed = 0;
        this.#pending = [];
        this.#previous = { cost: null, in: null, out: null };
        this.#started = new Map();
        this.#durations = new Map();
        this.#turnsSoFar = 0;
        this.#summarised = new Map();
        this.#deliveries = new Map();
        this.#deliveryAt = new Map();
        this.#deliveryRow = new Map();
        this.#lastActivity = undefined;
        this.#compaction = { open: null, at: -1, gone: 0 };
        this.#length = 0;
        this.#first = undefined;
        this.#last = undefined;
        this.#beforeLast = undefined;
        this.#undo = null;
    }

    #process(ledger: readonly TimedEvent[], from: number): void {
        for (let j = from; j < ledger.length; j += 1) {
            const row = ledger[j]!;
            this.#undo = this.#fold(row, j);
            if (j === 0) this.#first = row;
            this.#beforeLast = j === 0 ? undefined : ledger[j - 1];
            this.#last = row;
        }
        this.#length = ledger.length;
    }

    /** One ledger row through every pass; returns how to undo it. */
    #fold(row: TimedEvent, index: number): Undo {
        const undo: Undo = {
            outLength: this.#out.length, replaced: [], joinAdded: null, lastThink: this.#lastThink,
            usageSeen: this.#usageSeen, lastUsed: this.#lastUsed, pending: this.#pending.slice(), previous: { ...this.#previous },
            started: [], durations: [], turnsSoFar: this.#turnsSoFar, summarisedAdded: null, lastActivity: this.#lastActivity, compaction: this.#compaction, open: this.#open, delivery: null,
        };
        const replace = (i: number, next: TimedEvent) => { undo.replaced.push([i, this.#out[i]!]); this.#out[i] = next; };
        const e = row.event;

        // resolveToolDurations: over EVERY frame, before the updates fold into their call.
        if (e.kind === 'tool') {
            const id = e.toolCallId;
            const terminal = e.status === 'completed' || e.status === 'failed';
            if (terminal) { if (this.#open.some((c) => c.id === id)) this.#open = this.#open.filter((c) => c.id !== id); }
            else if (id !== '' && !this.#join.has(id)) this.#open = [...this.#open.slice(1 - WATCHED), { id, index, row }];
            if (!terminal) {
                if (!this.#started.has(id) && row.at !== null) { undo.started.push([id, undefined]); this.#started.set(id, row.at); }
            } else if (row.at !== null) {
                const from = this.#started.get(id);
                if (from !== undefined) { undo.durations.push([id, this.#durations.get(id)]); this.#durations.set(id, row.at - from); }
            }
        }

        // joinCompactions: what more is said of a compaction goes into the row it began with.
        const step = compactionStep(this.#compaction.open, e);
        const { at: began, gone } = this.#compaction;
        if (step.change) replace(began, { ...this.#out[began]!, event: step.change });
        this.#compaction = { open: step.open, at: began, gone: gone + (step.joined && step.change?.phase === 'nothing' ? 1 : 0) };
        if (step.joined) return undo;

        // activityRows: messages are the chat's; a debug notice is not a row, its estimate goes on the newest thought.
        if (e.kind === 'message') return undo;
        if (e.kind === 'notice' && e.level === 'debug') {
            if (typeof e.estimate === 'number' && this.#lastThink >= 0) {
                const t = this.#out[this.#lastThink]!;
                if (t.event.kind === 'think' && typeof t.event.estimate !== 'number') replace(this.#lastThink, { ...t, event: { ...t.event, estimate: e.estimate } });
            }
            return undo;
        }

        // joinThoughts: more of the newest thought goes to it.
        if (e.kind === 'think' && e.joins === true && this.#lastThink >= 0) {
            replace(this.#lastThink, moreOfThought(this.#out[this.#lastThink]!, e));
            return undo;
        }

        // A message kept again says nothing new; one the next run took was no draft (deliveryStep).
        if (e.kind === 'prompt_delivery') {
            const before = this.#deliveries.get(e.id), at = this.#deliveryAt.get(e.id), step = deliveryStep(before, e.status);
            undo.delivery = { id: e.id, status: before, at, row: this.#deliveryRow.get(e.id) };
            this.#deliveries.set(e.id, e.status);
            if (step === 'instead') replace(at!, { ...this.#out[at!]!, event: e });
            if (step !== 'row') return undo;
            this.#deliveryAt.set(e.id, this.#out.length);
            this.#deliveryRow.set(e.id, row.id);
        }

        // A compaction divider repeating the one before it, nothing shown between (repeatsCompaction): one compaction.
        if (repeatsCompaction(this.#lastActivity, e)) return undo;
        this.#lastActivity = e;

        // joinToolCalls: a call's later frames fold into its row.
        if (e.kind === 'tool' && e.toolCallId !== '') {
            const at = this.#join.get(e.toolCallId);
            if (at !== undefined) {
                const prev = this.#out[at]!;
                replace(at, { ...prev, event: joinToolFrame(prev.event as typeof e, e) });
                return undo;
            }
            this.#join.set(e.toolCallId, this.#out.length);
            undo.joinAdded = e.toolCallId;
        }

        const outAt = this.#out.length;
        if (e.kind === 'usage') {
            // resolveThinkTokens: the rise in `used` since the last report, shared by the thoughts between.
            if (this.#usageSeen && this.#pending.length > 0) {
                const delta = e.used - this.#lastUsed;
                if (delta > 0) {
                    const share = Math.round(delta / this.#pending.length);
                    for (const i of this.#pending) {
                        const t = this.#out[i]!;
                        if (t.event.kind === 'think') replace(i, { ...t, event: { ...t.event, tokens: share } });
                    }
                }
            }
            this.#pending = [];
            this.#usageSeen = true;
            this.#lastUsed = e.used;
            // resolveTurnCosts: each running total's rise from the previous report that carried it.
            const rise = (key: keyof Totals, now: number | null | undefined, round: number): number | null => {
                if (typeof now !== 'number') return null;
                const before = this.#previous[key];
                this.#previous[key] = now;
                const d = before === null ? now : now - before;
                return d >= 0 ? Math.round(d * round) / round : null;
            };
            this.#out.push({ ...row, event: { ...e, turnCost: rise('cost', e.cost, 1e6), turnIn: rise('in', e.inTokens, 1), turnOut: rise('out', e.outTokens, 1) } });
            return undo;
        }

        if (e.kind === 'divider') this.#compaction = { ...this.#compaction, at: outAt, gone: gone + (step.open?.event.phase === 'nothing' ? 1 : 0) };
        this.#out.push(e.kind === 'divider' && step.open ? { ...row, event: step.open.event } : { ...row });
        if (e.kind === 'think') {
            this.#pending.push(outAt);
            this.#lastThink = outAt;
        } else if (e.kind === 'turn') this.#turnsSoFar = Math.max(this.#turnsSoFar, e.n);
        else if (e.kind === 'divider') {
            undo.summarisedAdded = row.id;
            this.#summarised.set(row.id, this.#turnsSoFar);
        }
        return undo;
    }

    #rollback(u: Undo): void {
        for (let k = u.replaced.length - 1; k >= 0; k -= 1) { const [i, prev] = u.replaced[k]!; this.#out[i] = prev; }
        this.#out.length = u.outLength;
        if (u.joinAdded !== null) this.#join.delete(u.joinAdded);
        this.#lastThink = u.lastThink;
        this.#usageSeen = u.usageSeen;
        this.#lastUsed = u.lastUsed;
        this.#pending = u.pending;
        this.#previous = u.previous;
        for (const [id, prev] of u.started) { if (prev === undefined) this.#started.delete(id); else this.#started.set(id, prev); }
        for (const [id, prev] of u.durations) { if (prev === undefined) this.#durations.delete(id); else this.#durations.set(id, prev); }
        this.#turnsSoFar = u.turnsSoFar;
        if (u.summarisedAdded !== null) this.#summarised.delete(u.summarisedAdded);
        if (u.delivery !== null) {
            const { id, status, at, row } = u.delivery;
            if (status === undefined) this.#deliveries.delete(id); else this.#deliveries.set(id, status);
            if (at === undefined) this.#deliveryAt.delete(id); else this.#deliveryAt.set(id, at);
            if (row === undefined) this.#deliveryRow.delete(id); else this.#deliveryRow.set(id, row);
        }
        this.#lastActivity = u.lastActivity;
        this.#compaction = u.compaction;
        this.#open = u.open;
        this.#undo = null;
    }
}
