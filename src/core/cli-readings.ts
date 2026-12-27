import type { ProviderHold } from './provider-hold.js';
import { USAGE_FAILURE, UsageReadError, usageFailureCode } from './usage-failure.js';

/** How long an update waits for a reading to end by itself, before it ends it. */
export const READING_WAIT_MS = 10_000;
/** How long after that it waits for those still there (a reading gets a minute to end by itself, claude-usage-read.ts); then it goes on. */
export const READING_END_MS = 65_000;
/** How long an agent waits for a reading in its account's folder to leave; then it starts beside it (Tynn #1378). */
export const FOLDER_WAIT_MS = 15_000;
/** How long a message to an agent that rests there waits for it: the person sees it wait. */
export const MESSAGE_WAIT_MS = 3_000;
/** A reading whose process never says that it left keeps its folder no longer than this. */
const FOLDER_LOST_MS = 90_000;
/** How long a folder an agent waited for is kept for its start before the next reading: an agent that moves there takes a moment. */
export const FOLDER_KEPT_MS = 1_000;
/** What an agent that waits for its account's folder shows. */
export const FOLDER_WORDS = 'Genie is reading this account’s usage; this agent starts by itself in a moment.';

/** A reading of Genie's own that an agent took the place of: nothing was read, and nothing failed. */
export class GaveWay extends Error {}

/** No turn came in the time it had: what is in the folder stays, and nothing was run beside it. */
export class StillThere extends UsageReadError {
    constructor() { super(USAGE_FAILURE.timeout, 'Genie is still reading this account. Try again in a moment.'); }
}

/** What a reading is given: `signal` = leave as soon as you can, somebody waits; `gone(p)` = its process has left only when `p` settles. */
export interface CliReading {
    readonly signal: AbortSignal;
    gone(left: Promise<unknown>): void;
}

/**
 * GENIE'S OWN RUNS OF A PROVIDER'S CLI, AND ITS UPDATES, NEVER AT ONCE (Tynn #1163, issue #849). An account's usage, who is
 * signed in, the models: each is a short run of the program an update replaces, and one still running failed the update as in
 * use. So every reading comes through `run` and every update through `updating`:
 *  - while the provider is held (its CLI may be being replaced, provider-hold.ts) no reading begins;
 *  - an update holds the provider, waits for the readings running, and ends one that takes too long;
 *  - it lets them go after, however it ended. A reading it ended is no failure: `run` reads again and answers with that.
 * ONE AT A TIME IN AN ACCOUNT'S FOLDER (Tynn #1378): Claude Code renews an account's sign-in in its folder, and what is renewed by one
 * is over for another. So a reading given its `folder` waits for the one in it to leave, and an agent asks here before it starts and
 * goes first: a reading cut short for it, or not begun, comes after it, and one that `givesWay` (nobody asked for it) is not made at all.
 * Pure: what a reading does is its caller's.
 */
export class CliReadings {
    readonly #hold: ProviderHold;
    readonly #log: (line: string) => void;
    readonly #running = new Map<string, Set<{ readonly stop: AbortController; readonly left: Promise<void> }>>();
    readonly #folders = new Map<string, Folder>();
    readonly #freed: () => void;
    #closed = false;

    /** `freed`: a folder an agent waited for is free, or it waited long enough. */
    constructor(hold: ProviderHold, log: (line: string) => void, freed: () => void = () => {}) { this.#hold = hold; this.#log = log; this.#freed = freed; }

    /**
     * `folder`: the account's own, `null` = the provider's default one; absent = it touches no account's. `waitMs`: how long it waits for
     * its turn, at most; then it fails as `StillThere`. What the person presses has a limit, what Genie asks by itself has none.
     */
    async run<T>(provider: string, read: (reading: CliReading) => Promise<T>, folder?: string | null, givesWay = false, waitMs = Infinity): Promise<T> {
        const place = folder === undefined ? null : this.#folder(provider, folder), asks = place?.asks, until = Date.now() + waitMs;
        for (;;) {
            // Looked at again after each wait: it may be held anew before this went on.
            while (this.#hold.words(provider) !== null) { if (!(await inTime(this.#hold.wait(provider), until))) throw new StillThere(); }
            // Genie stops: nobody waits for this one any more, and it is no failure of the account's.
            if (this.#closed) return new Promise<never>(() => {});
            const stop = new AbortController();
            if (place) {
                // Whoever is in it is asked to leave: it still gives its answer when it can.
                while (place.inIt !== null || place.kept) { place.inIt?.abort(); if (!(await this.#turn(place, until))) throw new StillThere(); }
                if (givesWay && place.asks !== asks) { this.#next(place); throw new GaveWay(); }
                place.inIt = stop;
                if (this.#closed || this.#hold.words(provider) !== null) { this.#leave(place); continue; }
            }
            const leaving: Promise<unknown>[] = [];
            let left!: () => void;
            const entry = { stop, left: new Promise<void>((done) => { left = done; }) };
            const running = this.#running.get(provider) ?? new Set();
            this.#running.set(provider, running.add(entry));
            try {
                return await read({ signal: stop.signal, gone: (p) => { leaving.push(p); } });
            } catch (error) {
                // Its own answer counts, a refusal or a time-out too; only one that was cut short is read again.
                if (!stop.signal.aborted || this.#closed || !CUT_SHORT.has(usageFailureCode(error))) throw error;
                if (givesWay && place?.asks !== asks) throw new GaveWay();
            } finally {
                const gone = Promise.allSettled(leaving);
                void gone.then(() => { running.delete(entry); left(); });
                if (place) {
                    let lost: ReturnType<typeof setTimeout> | undefined;
                    const free = (): void => { clearTimeout(lost); if (place.inIt === stop) this.#leave(place); };
                    if (leaving.length > 0) { lost = setTimeout(free, FOLDER_LOST_MS); lost.unref?.(); }
                    void gone.then(free);
                }
            }
        }
    }

    /**
     * WHY AN AGENT MAY NOT START IN THAT FOLDER YET, or `null`. Asking tells the reading in it to leave, and `freed` is called once it
     * has. After `ms` (15 seconds for a start, 3 for a message) the answer is `null` all the same: a reading that hangs keeps nobody from working.
     */
    wait(provider: string, folder: string | null, ms = FOLDER_WAIT_MS): string | null {
        const place = this.#folder(provider, folder);
        if (place.inIt === null) return null;
        place.inIt.abort();
        if (place.wanted.size === 0) place.asks += 1;
        let wanted = place.wanted.get(ms);
        if (!wanted) {
            const mine: Wanted = { passed: false, timer: setTimeout(() => {
                mine.passed = true;
                this.#log(`cli readings provider=${provider}: an account's reading did not leave in ${ms / 1000} s; what waited starts beside it`);
                this.#tell(place);
            }, ms) };
            place.wanted.set(ms, wanted = mine);
        }
        return wanted.passed ? null : FOLDER_WORDS;
    }

    /** The same, waited for: it resolves once something may start in that folder. */
    async clear(provider: string, folder: string | null): Promise<void> {
        while (this.wait(provider, folder) !== null) await new Promise<void>((go) => { this.#folder(provider, folder).waiting.push(go); });
    }

    /**
     * A session of Genie's own in an account's folder (a compliance review), inside its `run`: it waits there as an agent does, and until
     * its process has left it `works` there. `folder` is asked again after the wait: another account may be the active one by then.
     */
    async working<T>(provider: string, folder: () => string | null | undefined, reading: CliReading, work: (reading: CliReading) => Promise<T>): Promise<T> {
        let at = folder();
        for (let next = at; at !== undefined; at = next) {
            await this.clear(provider, at);
            if ((next = folder()) === at) break;
        }
        // An update came meanwhile: `run` begins it again after that.
        if (reading.signal.aborted) throw new UsageReadError(USAGE_FAILURE.ended, 'It was ended before it began');
        if (at === undefined) return work(reading);
        const place = this.#folder(provider, at), leaving: Promise<unknown>[] = [];
        place.works += 1;
        try { return await work({ signal: reading.signal, gone: (p) => { leaving.push(p); reading.gone(p); } }); } finally {
            let lost: ReturnType<typeof setTimeout> | undefined;
            await Promise.race([Promise.allSettled(leaving), new Promise((r) => { lost = setTimeout(r, FOLDER_LOST_MS); lost.unref?.(); })]);
            clearTimeout(lost);
            place.works -= 1;
        }
    }

    works(provider: string, folder: string | null): boolean { return this.#folder(provider, folder).works > 0; }

    /** Genie stops: no reading begins any more, and those running get `ms` to end by themselves. */
    async close(ms: number): Promise<void> {
        this.#closed = true;
        const running = new Set([...this.#running.values()].flatMap((all) => [...all]));
        for (const r of running) r.stop.abort();
        if (running.size > 0 && !(await emptied(running, ms))) this.#log('cli readings: one did not end before Genie stopped');
    }

    #folder(provider: string, folder: string | null): Folder {
        const key = JSON.stringify([provider, folder]);
        let place = this.#folders.get(key);
        if (!place) this.#folders.set(key, place = { inIt: null, works: 0, asks: 0, kept: false, queue: [], waiting: [], wanted: new Map() });
        return place;
    }

    #leave(place: Folder): void {
        place.inIt = null;
        if (place.wanted.size === 0) { this.#next(place); return; }
        // What waited to start goes first: the next reading takes the folder a moment after that.
        for (const { timer } of place.wanted.values()) clearTimeout(timer);
        place.wanted.clear();
        place.kept = true;
        setTimeout(() => { place.kept = false; this.#next(place); }, FOLDER_KEPT_MS);
        this.#tell(place);
    }

    /** Whether the folder came free before `until`; one that waits no longer leaves the line. */
    async #turn(place: Folder, until: number): Promise<boolean> {
        let go!: () => void;
        const came = new Promise<void>((free) => { go = free; });
        place.queue.push(go);
        if (await inTime(came, until)) return true;
        const at = place.queue.indexOf(go);
        if (at !== -1) place.queue.splice(at, 1);
        return at === -1;
    }

    #next(place: Folder): void { place.queue.shift()?.(); }

    #tell(place: Folder): void {
        for (const go of place.waiting.splice(0)) go();
        this.#freed();
    }

    /**
     * Do `work`, which replaces the provider's CLI, with no reading of it running. `words` is what an agent asked for meanwhile
     * is told; a provider the start holds already stays held after. `waiting` is told how many readings it waits for, if any.
     */
    async updating<T>(provider: string, words: string, work: () => Promise<T>, waiting?: (readings: number) => void): Promise<T> {
        const mine = this.#hold.words(provider) === null;
        if (mine) this.#hold.hold(provider, words);
        try {
            await this.#clear(provider, waiting);
            return await work();
        } finally {
            if (mine) this.#hold.release(provider);
        }
    }

    async #clear(provider: string, waiting?: (readings: number) => void): Promise<void> {
        const running = this.#running.get(provider);
        if (!running || running.size === 0) return;
        const tag = `cli readings provider=${provider}`;
        this.#log(`${tag}: ${running.size} running, waiting for ${running.size === 1 ? 'it' : 'them'}`);
        waiting?.(running.size);
        if (!(await emptied(running, READING_WAIT_MS))) {
            for (const r of running) r.stop.abort();
            await emptied(running, READING_END_MS);
        }
        this.#log(running.size === 0 ? `${tag}: ended` : `${tag}: ${running.size} did not end; the update goes on`);
    }
}

interface Folder {
    inIt: AbortController | null;
    /** Sessions of Genie's own in it that are no readings. */
    works: number;
    /** How often somebody had to wait to start in it. */
    asks: number;
    /** Free, and kept a moment for what waited. */
    kept: boolean;
    /** Readings waiting for their turn, and what else waits to start. */
    readonly queue: Array<() => void>;
    readonly waiting: Array<() => void>;
    /** Who waits to start in it, by how long they wait at most. */
    readonly wanted: Map<number, Wanted>;
}

/** `passed`: long enough. */
interface Wanted { passed: boolean; readonly timer: ReturnType<typeof setTimeout> }

/** How a reading that was told to leave fails when it had no answer yet. */
const CUT_SHORT: ReadonlySet<string> = new Set([USAGE_FAILURE.ended, USAGE_FAILURE.unknown]);

/** Whether it settled before `until`. */
async function inTime(work: Promise<unknown>, until: number): Promise<boolean> {
    if (until === Infinity) { await work; return true; }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((done) => { timer = setTimeout(() => done(false), Math.max(0, until - Date.now())); });
    try { return await Promise.race([work.then(() => true as const), late]); } finally { clearTimeout(timer); }
}

/** Whether all of them left within `ms`. */
async function emptied(running: ReadonlySet<{ readonly left: Promise<void> }>, ms: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((done) => { timer = setTimeout(() => done(false), ms); });
    try { return await Promise.race([Promise.all([...running].map((r) => r.left)).then(() => true as const), late]); } finally { clearTimeout(timer); }
}
