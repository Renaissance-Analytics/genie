import { AsyncLocalStorage } from 'node:async_hooks';
import { NOT_DURING_UPDATE } from '../core/at-work.js';

/**
 * WORK THAT MAY NOT RUN BESIDE OTHER WORK (Tynn #1369). Each piece names its lanes: what it could disturb, or be disturbed by. It takes
 * its place in all of them at once, when it is asked, and waits only for what was asked before it in one of them. So nothing waits
 * for something that waits for it, and what shares no lane never waits.
 *
 * - The same work asked for twice (`same`) is one piece: the second joins the first and gets its answer.
 * - Whoever waits is told for what, and may take it back: it was not started, so nothing is undone.
 * - A lane is free when its work is over, and never sooner, however long that takes.
 */

/** What a wait says, and how to end it. */
export interface LaneWait { readonly for: string; /** The kind of what it waits for, where that has one: for the log. */ readonly behind?: string; /** Absent: the wait is inside of work that has begun. */ readonly takeBack?: () => void; /** That work can be ended. */ readonly end?: () => void }
/** Told to whoever asked: it waits; it runs (`end` where the work can be ended); it is over. */
export type LaneSays = { readonly waits: LaneWait } | { readonly runs: { readonly end?: () => void } } | null;

export interface LaneWork<T> {
    readonly lanes: readonly string[];
    /** What it is, for whoever waits for it: "the PHP install". Of a lane it holds, where one text does not fit them all. */
    readonly says: string | ((lane: string) => string);
    /** Its kind, a word of ours: for the log. */
    readonly kind?: string;
    /** Two with the same words here are one piece of work. */
    readonly same?: string | undefined;
    /** With `same`: only while nothing was asked after it in its lanes. The last one asked decides, so the first of A, B, A is not the third. */
    readonly last?: boolean;
    /** A stop: it waits for nothing, and what is asked after it waits for it. */
    readonly first?: boolean;
    /** It does not begin while Genie is about to stop, also when it waits for nothing. */
    readonly heldToo?: boolean;
    /** It can be ended while it runs: its programs and downloads listen to the signal. */
    readonly endable?: boolean;
    readonly run: (signal: AbortSignal) => T | Promise<T>;
}

/** Who asked took it back before it was started. */
export class TakenBack extends Error {
    constructor() { super('It was taken back before it had started'); this.name = 'TakenBack'; }
}

/** Told to an agent whose request is not started: it is not there to wait for it. */
export const NOT_DURING_UPDATE_TOLD = 'Genie is updating, so this was not started. Ask again once Genie is back';
/** Not started, because Genie is about to stop, for one who asked to be told so. */
export class NotNow extends Error { constructor(why: string) { super(why); this.name = 'NotNow'; } }

/** A lane every other one may be waited for with: what holds it asks for no further lane. */
export const LAST_LANE = 'packages';

interface Asker { readonly say: (says: LaneSays) => void; /** It is told this instead of waiting for Genie to stop. */ readonly why: string | undefined }
interface Job {
    readonly lanes: ReadonlySet<string>;
    readonly says: LaneWork<unknown>['says'];
    readonly kind: string | undefined;
    readonly same: string | undefined;
    readonly first: boolean;
    readonly endable: boolean;
    readonly ending: AbortController;
    readonly askers: Set<Asker & { readonly leave: (error?: Error) => void }>;
    /** Part of running work: it is not held. */
    readonly part: boolean;
    readonly heldToo: boolean;
    readonly answer: Promise<unknown>;
    /** Settled when it is over, whatever it came to. */
    readonly gone: Promise<void>;
    waitsFor: string | null;
    /** The kind of that. */
    behind: string | undefined;
    started: boolean;
    over: boolean;
    finish(result: () => unknown): void;
}

export class WorkLanes {
    /** In the order they were asked. */
    readonly #jobs: Job[] = [];
    /** What the running code is inside of: work asked in there does not wait for the lanes its own work holds. */
    readonly #inside = new AsyncLocalStorage<readonly Job[]>();
    /** Genie is about to stop (Tynn #1535): what had to wait does not start until this is over. */
    #hold: { readonly all: boolean; readonly over: Promise<void>; readonly end: () => void } | null = null;
    readonly #why = new AsyncLocalStorage<string>();

    /** `said`: called for each one who asked, in the context it asked in. `log`: what is ours to read, and nobody else's. */
    constructor(private readonly said: (says: LaneSays) => void = () => {}, private readonly log: (line: string) => void = () => {}) {}

    run<T>(work: LaneWork<T>): Promise<T> {
        const inside = (this.#inside.getStore() ?? []).filter((job) => !job.over);
        const lanes = new Set(work.lanes.filter((lane) => !inside.some((job) => job.lanes.has(lane))));
        // All its lanes are held by the work it is part of: it is that work.
        if (work.lanes.length > 0 && lanes.size === 0) return (async () => work.run(inside.at(-1)!.ending.signal))();
        // Two that each hold what the other asks for next would wait for ever. Inside a lane only the last one may still be asked for.
        if (inside.some((job) => job.lanes.size > 0) && [...lanes].some((lane) => lane !== LAST_LANE || inside.some((job) => job.lanes.has(LAST_LANE)))) {
            this.log(`${[...lanes].join(', ')} was asked for by work that holds ${inside.flatMap((job) => [...job.lanes]).join(', ')}: refused`);
            return Promise.reject(new Error('Genie could not do this now'));
        }
        const twin = work.same === undefined ? undefined : this.#jobs.find((job, i) => job.same === work.same && !job.over && !(work.last === true && this.#jobs.slice(i + 1).some((other) => !other.over && shares(other.lanes, lanes))));
        if (twin) return this.#ask<T>(twin, inside);
        const before = work.first === true ? [] : this.#jobs.filter((job) => shares(job.lanes, lanes));
        const job = newJob(work, lanes, inside.length > 0);
        this.#jobs.push(job);
        const asked = this.#ask<T>(job, inside);
        void this.#go(job, before, inside, work);
        return asked;
    }

    /**
     * What waits, or will have to, stays waiting. What runs goes on, and so does what is asked inside of it, and a stop. What waits for
     * nothing begins as ever, unless it is `heldToo`, or `all` are.
     */
    hold(all = false): void {
        if (this.#hold) return;
        let end!: () => void;
        this.#hold = { all, over: new Promise<void>((resolve) => { end = resolve; }), end };
        for (const job of [...this.#jobs]) if (this.#keeps(job)) for (const asker of [...job.askers]) if (asker.why !== undefined) asker.leave(new NotNow(asker.why));
    }

    get held(): boolean { return this.#hold !== null; }

    /** What is asked in here is not kept waiting for Genie to stop: it is not started, and whoever asked is told `why`. */
    answerNow<T>(why: string, run: () => T): T { return this.#why.run(why, run); }

    #keeps(job: Job): boolean { return this.#hold !== null && !job.started && !job.first && !job.part && (this.#hold.all || job.heldToo || job.waitsFor !== null); }

    /** Genie does not stop after all: what waited goes on, in the order it was asked. */
    release(): void { const held = this.#hold; this.#hold = null; held?.end(); }

    /** Whether nothing holds it, and nothing waits for it. */
    free(lane: string): boolean { return !this.#jobs.some((job) => job.lanes.has(lane)); }

    /**
     * The signal of the work the running code is part of, where that work can be ended. An installer of the system inside of it is not cut
     * off half way: it goes on to its end, and the next command does not begin.
     */
    signal(): AbortSignal | undefined {
        const inside = (this.#inside.getStore() ?? []).filter((job) => !job.over);
        return inside.some((job) => job.lanes.has(LAST_LANE)) ? undefined : inside.find((job) => job.endable)?.ending.signal;
    }

    async #go(job: Job, before: readonly Job[], inside: readonly Job[], work: LaneWork<unknown>): Promise<void> {
        // A stop asked later goes before one that has not started: it is looked for each time.
        const ahead = () => before.find((other) => !other.over) ?? (job.first ? undefined : this.#jobs.find((other) => other !== job && other.first && !other.over && shares(other.lanes, job.lanes)));
        const wait = (words: string, kind: string | undefined) => { if (words !== job.waitsFor || kind !== job.behind) { job.waitsFor = words; job.behind = kind; for (const asker of job.askers) asker.say(saysOf(job, asker)); } };
        for (let other = ahead(); !job.over; other = ahead()) {
            if (other === undefined) {
                if (!this.#keeps(job)) break;
                wait(NOT_DURING_UPDATE, 'update');
                await Promise.race([this.#hold!.over, job.gone]);
                continue;
            }
            const lane = [...other.lanes].find((one) => job.lanes.has(one))!, words = typeof other.says === 'string' ? other.says : other.says(lane);
            wait(words, other.kind);
            await other.gone;
        }
        if (job.over) return;
        job.started = true; job.waitsFor = null;
        for (const asker of job.askers) asker.say(saysOf(job, asker));
        try {
            const result = await this.#inside.run([...inside, job], () => work.run(job.ending.signal));
            this.#end(job, () => result);
        } catch (error) { this.#end(job, () => { throw error; }); }
    }

    #end(job: Job, result: () => unknown): void {
        job.over = true;
        const at = this.#jobs.indexOf(job); if (at >= 0) this.#jobs.splice(at, 1);
        for (const asker of job.askers) asker.say(null);
        job.askers.clear();
        job.finish(result);
    }

    /** One who wants its answer. */
    #ask<T>(job: Job, inside: readonly Job[]): Promise<T> {
        return new Promise<T>((resolve, reject) => {
            // What waits inside of other work is that work waiting: it cannot be taken back alone, and it goes on when the wait is over.
            const outer = inside[0];
            const say = AsyncLocalStorage.bind((says: LaneSays) => {
                try { this.said(outer === undefined ? says : says !== null && 'waits' in says ? { waits: { for: says.waits.for, ...(says.waits.behind !== undefined ? { behind: says.waits.behind } : {}), ...(outer.endable ? { end: () => { outer.ending.abort(); } } : {}) } } : saysOf(outer, NOBODY)); } catch { /* whoever listens: its failure is not the work's */ }
            });
            const asker = { say, why: this.#why.getStore(), leave: (error: Error = new TakenBack()) => {
                if (job.started || !job.askers.delete(asker)) return;
                say(null); reject(error);
                // Nobody wants it any more: it is not done.
                if (job.askers.size === 0) this.#end(job, () => { throw new TakenBack(); });
            } };
            job.askers.add(asker);
            if (asker.why !== undefined && this.#keeps(job)) { asker.leave(new NotNow(asker.why)); return; }
            // The work it is part of is ended: it does not wait on.
            outer?.ending.signal.addEventListener('abort', () => { asker.leave(); }, { once: true });
            job.answer.then((value) => { resolve(value as T); }, reject);
            if (job.waitsFor !== null || job.started) say(saysOf(job, asker));
        });
    }
}

const NOBODY = { leave: () => {} };
const shares = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean => [...a].some((lane) => b.has(lane));

function saysOf(job: Job, asker: { readonly leave: (error?: Error) => void }): LaneSays {
    if (job.waitsFor !== null) return { waits: { for: job.waitsFor, ...(job.behind !== undefined ? { behind: job.behind } : {}), takeBack: () => { asker.leave(); } } };
    return { runs: job.endable ? { end: () => { job.ending.abort(); } } : {} };
}

function newJob(work: LaneWork<unknown>, lanes: ReadonlySet<string>, part: boolean): Job {
    let yes!: (value: unknown) => void, no!: (reason: unknown) => void, gone!: () => void;
    const answer = new Promise<unknown>((resolve, reject) => { yes = resolve; no = reject; });
    // It may be that nobody waits for it any more.
    answer.catch(() => {});
    return {
        lanes, says: work.says, kind: work.kind, behind: undefined, same: work.same, first: work.first === true, part, heldToo: work.heldToo === true, endable: work.endable === true, ending: new AbortController(), askers: new Set(), answer,
        gone: new Promise<void>((resolve) => { gone = resolve; }), waitsFor: null, started: false, over: false,
        finish: (result) => { try { yes(result()); } catch (error) { no(error); } gone(); },
    };
}
