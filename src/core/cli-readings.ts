import type { ProviderHold } from './provider-hold.js';

/** How long an update waits for a reading to end by itself, before it ends it. */
export const READING_WAIT_MS = 10_000;
/** How long after that it waits for those still there; then it goes on. */
export const READING_END_MS = 10_000;
export const FOLDER_WAIT_MS = 15_000;
export const FOLDER_WORDS = 'Genie is reading this account’s usage; this agent starts by itself in a moment.';

/** What a reading is given: `signal` = end now, an update waits; `gone(p)` = its process has left only when `p` settles. */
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
 * Pure: what a reading does is its caller's.
 */
export class CliReadings {
    readonly #hold: ProviderHold;
    readonly #log: (line: string) => void;
    readonly #running = new Map<string, Set<{ readonly stop: AbortController; readonly left: Promise<void> }>>();

    constructor(hold: ProviderHold, log: (line: string) => void, _freed?: () => void) { this.#hold = hold; this.#log = log; }

    wait(_provider: string, _folder: string | null): string | null { return null; }
    async clear(_provider: string, _folder: string | null): Promise<void> { /* nothing is waited for */ }
    expect(_provider: string, _folder: string | null): () => void { return () => {}; }
    async close(_ms: number): Promise<void> { /* nothing is waited for */ }

    async run<T>(provider: string, read: (reading: CliReading) => Promise<T>, _folder?: string | null): Promise<T> {
        for (;;) {
            // Looked at again after each wait: it may be held anew before this went on.
            while (this.#hold.words(provider) !== null) await this.#hold.wait(provider);
            const stop = new AbortController();
            const leaving: Promise<unknown>[] = [];
            let left!: () => void;
            const entry = { stop, left: new Promise<void>((done) => { left = done; }) };
            const running = this.#running.get(provider) ?? new Set();
            this.#running.set(provider, running.add(entry));
            try {
                return await read({ signal: stop.signal, gone: (p) => { leaving.push(p); } });
            } catch (error) {
                if (!stop.signal.aborted) throw error;
            } finally {
                void Promise.allSettled(leaving).then(() => { running.delete(entry); left(); });
            }
        }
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

/** Whether all of them left within `ms`. */
async function emptied(running: ReadonlySet<{ readonly left: Promise<void> }>, ms: number): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<false>((done) => { timer = setTimeout(() => done(false), ms); });
    try { return await Promise.race([Promise.all([...running].map((r) => r.left)).then(() => true as const), late]); } finally { clearTimeout(timer); }
}
