import type { TaskEvent } from './background-tasks.js';
import { cutWords, lastDid, LINE_REPORT, reportStart } from './helper-words.js';
import type { StreamEvent } from './stream-event.js';

/**
 * AN AGENT'S HELPERS, WHAT EACH IS DOING (Tynn #1426; the owner: "i do want status updates on what your helpers are doing
 * since they are nto reporting to chat"). Kept by the host from the agent's own rows as they arrive, and sent with its session,
 * so a window, another workstation and the phone show the same short list.
 *
 * A HELPER is a task the provider calls a local agent, started by the agent itself. What a helper starts (a command, another
 * agent) is a JOB of that helper, never a line of its own. Everything here is what the provider said: with no word from it
 * (Codex today) there is no list and no row.
 *
 * AN END IS NOT YET THE END. An agent resumes the same helper again and again (measured on real ledgers: 1,468 ends of 7
 * helpers), so an end is told to the chat only after it has stood a while: {@link FINISHED_AFTER_MS} for a finish,
 * {@link FAILED_AFTER_MS} for a failure; a finish never while a job of the helper's still runs.
 */
export const FINISHED_AFTER_MS = 10 * 60_000;
export const FAILED_AFTER_MS = 60_000;
/** How long one that was stopped, or left without a word, is still listed. */
const STOPPED_SHOWN_MS = 10 * 60_000;
/** Lines the list holds, helpers kept across a restart, helpers kept in a run, and calls remembered. */
const LISTED = 20, REMEMBERED = 40, KEPT = 100, CALLS = 500;
const WORKS_ON = 400;

export type HelperOutcome = 'finished' | 'failed';

/** One line of the list. */
export interface HelperView {
    readonly id: string;
    /** The call that first started it: its steps in the Agent view carry this id. */
    readonly call: string | null;
    /** What it works on, in the agent's own words. */
    readonly on: string;
    /** `waits`: it has reported, and something it started still runs. */
    readonly state: 'working' | 'waits' | 'stopped';
    readonly since: number;
    /** What it did last, and when. `null` = nothing seen yet. */
    readonly last: { readonly words: string; readonly at: number } | null;
    readonly waitsFor?: 'command' | 'helper';
    /** How it ended, while it is not at work. Absent = it was stopped, or nobody said. */
    readonly ended?: HelperOutcome;
    /** The first words of its report, from its end until the chat is told of it. Absent = none to show. */
    readonly report?: string;
    /** It failed then, and the person has not written since: said with whatever it did after. */
    readonly failedAt?: number;
}

/** What the chat is told once: a helper's end that stood. */
export interface HelperEnd {
    readonly id: string;
    readonly call: string | null;
    readonly on: string;
    readonly outcome: HelperOutcome;
    readonly since: number;
    readonly at: number;
    /** The start of its report; empty when there is none to show. */
    readonly report: string;
    /** A finish after a failure the person has not written since. */
    readonly failedAt?: number;
}

/** What is kept of a helper across a restart: its link, its name, and an end the chat was not told yet. */
export interface HelperMemo {
    readonly id: string;
    readonly call: string | null;
    readonly on: string;
    readonly since: number;
    readonly ended?: { readonly at: number; readonly outcome: HelperOutcome; readonly report: string };
    readonly failedAt?: number;
}

interface Helper {
    readonly id: string;
    call: string | null;
    on: string;
    since: number;
    last: { words: string; at: number } | null;
    /** A call of its own was seen since it was last started: the provider's progress says no more than that. */
    own: boolean;
    running: boolean;
    /** The provider's list of what runs has held it. */
    listed: boolean;
    ended: { at: number; outcome: HelperOutcome; report: string } | null;
    /** When it stopped running with no outcome. */
    stoppedAt: number | null;
    /** Its last job's end. */
    quietAt: number;
    failedAt: number | null;
}
interface Call { readonly name: string | null; readonly parent: string | null; summary: string | null; words: string | null }
interface Job { readonly owner: string; readonly kind: 'command' | 'helper'; listed: boolean }

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const textOf = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

export class Helpers {
    readonly #helpers = new Map<string, Helper>();
    /** A call that started a helper, or an agent of a helper's: whose steps the calls under it are. */
    readonly #byCall = new Map<string, string>();
    readonly #calls = new Map<string, Call>();
    readonly #jobs = new Map<string, Job>();
    /** Being brought back (Tynn #1119): what each had running for it was cut, so its finish is not told and not shown until it is known what becomes of it. */
    #held: ReadonlySet<string> = new Set();
    /** Being brought back too: the account's limit ended these (Tynn #1542), so that failure is not told unless it stays. */
    #heldFailed: ReadonlySet<string> = new Set();
    #set: ReadonlySet<string> = new Set();
    #setSeen = false;
    #dirty = false;
    readonly #views = new Map<boolean, readonly HelperView[]>();

    constructor(memos: readonly HelperMemo[] = []) {
        for (const m of memos) {
            this.#helpers.set(m.id, { id: m.id, call: m.call, on: m.on, since: m.since, last: null, own: false, running: false, listed: false, ended: m.ended ? { ...m.ended } : null, stoppedAt: null, quietAt: 0, failedAt: m.failedAt ?? null });
            if (m.call !== null) this.#byCall.set(m.call, m.id);
        }
    }

    /** These waited for work of their own when the run before ended, and the agent is asked to start that again (core/bring-back.ts). */
    hold(ids: ReadonlySet<string>, failed: ReadonlySet<string> = new Set()): void {
        this.#held = ids;
        this.#heldFailed = failed;
        this.#changed(false);
    }

    /** The agent has had its turn for them: a finish they stay with is told, counted from now. */
    release(at: number): void {
        if (this.#held.size === 0 && this.#heldFailed.size === 0) return;
        for (const id of this.#held) { const h = this.#helpers.get(id); if (h) h.quietAt = at; }
        this.hold(new Set());
    }

    /** One row of the agent's, as it arrives. */
    take(e: StreamEvent, at: number): void {
        if (e.kind === 'tool') this.#tool(e, at);
        else if (e.kind === 'notice') {
            if (e.tasks) this.#listed(new Set(e.tasks.map((t) => t.taskId)), at);
            if (e.task && !e.task.ambient) this.#task(e.task, at);
        } else if (e.kind === 'message') {
            // The person has written, so they were here: a failure needs no more keeping.
            if (e.speaker === 'you' && e.recoveredFrom === undefined) for (const h of this.#helpers.values()) if (h.failedAt !== null) { h.failedAt = null; this.#changed(true); }
        } else if (e.kind === 'finished' || e.kind === 'stopped') {
            // One the provider never listed ran inside the turn, and cannot outlive it. With no list at all, nobody can say.
            if (this.#setSeen) for (const h of this.#helpers.values()) if (h.running && !h.listed) this.#left(h, at);
        }
    }

    #tool(e: Extract<StreamEvent, { kind: 'tool' }>, at: number): void {
        if (e.toolCallId === '') return;
        let call = this.#calls.get(e.toolCallId);
        if (!call) {
            call = { name: e.name ?? e.title, parent: e.parentToolCallId ?? null, summary: null, words: null };
            this.#calls.set(e.toolCallId, call);
            if (this.#calls.size > CALLS) this.#calls.delete(this.#calls.keys().next().value!);
        }
        if (call.name === 'SendMessage' && isRecord(e.rawInput)) call.summary = textOf(e.rawInput['summary']) ?? call.summary;
        // The input comes once, on a row of its own; the rows after it say nothing of it.
        if (call.words === null || isRecord(e.rawInput)) call.words = lastDid(call.name, e.toolKind, e.rawInput);
        const h = this.#ownerOf(call.parent);
        if (!h?.running) return;
        h.last = { words: call.words, at };
        h.own = true;
        this.#changed(false);
    }

    /** The helper whose steps the calls under `parent` are; a nested agent's are its owner's. */
    #ownerOf(parent: string | null): Helper | undefined {
        for (let at = parent, steps = 0; at !== null && steps < 8; at = this.#calls.get(at)?.parent ?? null, steps += 1) {
            const id = this.#byCall.get(at);
            if (id !== undefined) return this.#helpers.get(id);
        }
        return undefined;
    }

    #task(t: TaskEvent, at: number): void {
        const job = this.#jobs.get(t.taskId);
        const known = this.#helpers.get(t.taskId);
        if (t.event === 'started') return this.#started(t, known, at);
        const outcome = t.status === 'completed' ? 'finished' as const : t.status === 'failed' ? 'failed' as const : null;
        const over = t.event === 'ended' || (t.event === 'updated' && (outcome !== null || t.status === 'killed' || t.status === 'stopped'));
        if (job) {
            const owner = this.#helpers.get(job.owner);
            if (over) this.#jobEnded(t.taskId, at);
            else if (t.event === 'progress' && owner?.running && owner.last !== null) { owner.last = { ...owner.last, at }; this.#changed(false); }
            return;
        }
        if (!known) return;
        if (t.event === 'progress') {
            if (!known.running) return;
            // Its own calls say more than the name of the last tool; where they do not come, the name is what there is.
            const words = known.own ? known.last?.words : t.lastTool !== undefined ? lastDid(t.lastTool, null, null) : known.last?.words;
            if (words !== undefined) { known.last = { words, at }; this.#changed(false); }
            return;
        }
        if (!over) return;
        // Already told, or never seen running: an end said again is not a second end.
        if (!known.running && known.ended === null && known.stoppedAt === null) return;
        known.running = false;
        if (outcome === null) { known.ended = null; known.stoppedAt ??= at; }
        else {
            const before = known.ended?.outcome === outcome ? known.ended : null;
            known.stoppedAt = null;
            known.ended = { at: before?.at ?? at, outcome, report: reportStart(t.summary) || (before?.report ?? '') };
            // Kept from the moment it failed: a later finish must not take its place before the person could see it.
            if (outcome === 'failed') known.failedAt ??= at;
        }
        this.#changed(true);
    }

    #started(t: TaskEvent, known: Helper | undefined, at: number): void {
        const call = t.toolUseId === null ? undefined : this.#calls.get(t.toolUseId);
        const listed = this.#set.has(t.taskId);
        if (!known) {
            const parentTask = t.parentTaskId;
            const nested = parentTask !== undefined || (call !== undefined && call.parent !== null);
            if (nested) {
                const owner = (parentTask === undefined ? undefined : this.#helpers.get(parentTask) ?? this.#helpers.get(this.#jobs.get(parentTask)?.owner ?? '')) ?? this.#ownerOf(call?.parent ?? null);
                // Whose it is is not known: nothing is claimed.
                if (!owner) return;
                const agent = t.taskType === 'local_agent' || t.taskType === 'remote_agent';
                this.#jobs.set(t.taskId, { owner: owner.id, kind: agent ? 'helper' : 'command', listed });
                if (agent && t.toolUseId !== null) this.#byCall.set(t.toolUseId, owner.id);
                this.#changed(false);
                return;
            }
            if (t.taskType !== 'local_agent') return;
        }
        const h: Helper = known ?? { id: t.taskId, call: t.toolUseId, on: '', since: at, last: null, own: false, running: false, listed: false, ended: null, stoppedAt: null, quietAt: 0, failedAt: null };
        if (!known) { this.#helpers.set(h.id, h); if (h.call !== null) this.#byCall.set(h.call, h.id); this.#forget(); }
        // Resumed before its end stood: the same piece of work goes on. Otherwise a new one begins.
        if (!h.running && h.ended === null) { h.since = at; h.last = null; h.own = false; }
        // The limit's failure, and it goes on by Genie's asking: nothing for the person to be told of later.
        if (this.#heldFailed.has(h.id) && h.ended?.outcome === 'failed' && h.failedAt === h.ended.at) h.failedAt = null;
        h.on = cutWords(call?.summary ?? (h.on || (t.description ?? '').trim()), WORKS_ON);
        h.running = true;
        h.listed = listed;
        h.ended = null;
        h.stoppedAt = null;
        this.#changed(true);
    }

    /** A long run starts many: the oldest with nothing left to say go, with their links. */
    #forget(): void {
        for (const h of this.#helpers.values()) {
            if (this.#helpers.size <= KEPT) return;
            if (h.running || h.ended !== null || h.stoppedAt !== null || h.failedAt !== null || this.#jobOf(h.id)) continue;
            this.#helpers.delete(h.id);
            for (const [call, id] of [...this.#byCall]) if (id === h.id) this.#byCall.delete(call);
        }
    }

    /** The provider's whole list of what runs: one it held and holds no longer has ended. */
    #listed(now: ReadonlySet<string>, at: number): void {
        this.#set = now;
        this.#setSeen = true;
        for (const h of this.#helpers.values()) {
            if (!h.running) continue;
            if (now.has(h.id)) h.listed = true;
            else if (h.listed) this.#left(h, at);
        }
        for (const [id, job] of [...this.#jobs]) {
            if (now.has(id)) job.listed = true;
            else if (job.listed) this.#jobEnded(id, at);
        }
    }

    /** It runs no longer, and nobody said how it ended; its end may still come. */
    #left(h: Helper, at: number): void {
        h.running = false;
        h.stoppedAt = at;
        this.#changed(true);
    }

    #jobEnded(id: string, at: number): void {
        const owner = this.#helpers.get(this.#jobs.get(id)?.owner ?? '');
        this.#jobs.delete(id);
        if (owner) owner.quietAt = at;
        this.#changed(false);
    }

    #jobOf(id: string): Job | undefined {
        for (const job of this.#jobs.values()) if (job.owner === id) return job;
        return undefined;
    }

    /** When something is due for one that does not run: its end is told, or it leaves the list. */
    #dueAt(h: Helper): number | null {
        if (h.running) return null;
        if (h.ended?.outcome === 'failed' && this.#heldFailed.has(h.id)) return null;
        // A failure waits for nothing it left running.
        if (h.ended?.outcome === 'failed') return h.ended.at + FAILED_AFTER_MS;
        if (this.#jobOf(h.id)) return null;
        if (this.#held.has(h.id)) return null;
        if (h.ended !== null) return Math.max(h.ended.at, h.quietAt) + FINISHED_AFTER_MS;
        return h.stoppedAt === null ? null : h.stoppedAt + STOPPED_SHOWN_MS;
    }

    /** When {@link settle} next has something to do; `null` = nothing waits. */
    nextDue(): number | null {
        let next: number | null = null;
        for (const h of this.#helpers.values()) { const due = this.#dueAt(h); if (due !== null && (next === null || due < next)) next = due; }
        return next;
    }

    /** The ends that have stood by `now`, each told once. */
    settle(now: number): HelperEnd[] {
        const out: HelperEnd[] = [];
        for (const h of this.#helpers.values()) {
            const due = this.#dueAt(h);
            if (due === null || due > now) continue;
            if (h.ended !== null) {
                const { at, outcome, report } = h.ended;
                out.push({ id: h.id, call: h.call, on: h.on, outcome, since: h.since, at, report, ...(outcome === 'finished' && h.failedAt !== null ? { failedAt: h.failedAt } : {}) });
            }
            h.ended = null;
            h.stoppedAt = null;
            this.#changed(true);
        }
        return out.sort((a, b) => a.at - b.at);
    }

    /** The list, oldest first; the same array while nothing changed. `alive` = the agent's process runs: without it nothing does. */
    view(alive = true): readonly HelperView[] {
        const kept = this.#views.get(alive);
        if (kept) return kept;
        const out: HelperView[] = [];
        for (const h of this.#helpers.values()) {
            const job = h.running ? undefined : this.#jobOf(h.id);
            if (!h.running && !job && h.ended?.outcome === 'finished' && this.#held.has(h.id)) continue;
            if (!h.running && h.ended?.outcome === 'failed' && this.#heldFailed.has(h.id)) continue;
            // Told in the chat, it leaves the list with the same change; a failure told there is still said if it goes on.
            if (!h.running && !job && h.ended === null && h.stoppedAt === null) continue;
            const state = !alive ? 'stopped' : h.running ? 'working' : job ? 'waits' : 'stopped';
            const ended = h.running ? undefined : h.ended?.outcome;
            const report = h.running ? '' : cutWords(h.ended?.report ?? '', LINE_REPORT);
            out.push({ id: h.id, call: h.call, on: h.on, state, since: h.since, last: h.last,
                ...(state === 'waits' ? { waitsFor: job!.kind } : {}), ...(ended ? { ended } : {}), ...(report === '' ? {} : { report }), ...(h.failedAt !== null ? { failedAt: h.failedAt } : {}) });
        }
        const view = out.sort((a, b) => a.since - b.since).slice(-LISTED);
        this.#views.set(alive, view);
        return view;
    }

    /** What to keep, when it changed since the last ask; else `null`. */
    takeMemo(): readonly HelperMemo[] | null {
        if (!this.#dirty) return null;
        this.#dirty = false;
        return [...this.#helpers.values()].sort((a, b) => a.since - b.since).slice(-REMEMBERED).map((h) => ({
            id: h.id, call: h.call, on: h.on, since: h.since, ...(h.ended ? { ended: { ...h.ended } } : {}), ...(h.failedAt !== null ? { failedAt: h.failedAt } : {}),
        }));
    }

    #changed(memo: boolean): void {
        this.#views.clear();
        if (memo) this.#dirty = true;
    }
}

/** The words of the chat's one row about an end. */
export function helperEndWords(end: HelperEnd): string {
    return `${end.outcome === 'finished' ? 'Helper finished' : 'Helper failed'}${end.failedAt === undefined ? '' : ' after a failure'}: ${end.on || 'no description'}${end.report === '' ? '' : `. ${end.report}`}`;
}
