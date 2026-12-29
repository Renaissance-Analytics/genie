/** From when an action that waits for its turn is said in the log (Tynn #1447). */
export const LONG_WAIT_MS = 5_000;

interface Waiting { readonly since: number; /** What it waited for longest. */ longest: { readonly kind: string; readonly ms: number } | null }

/** A kind is what a window sent: one that is not a word of ours is not written. */
const word = (kind: string): string => (/^[a-z0-9]+(?:[.][a-z0-9]+){1,3}$/i.test(kind) && kind.length <= 60 ? kind : 'unknown');

/**
 * ONE WINDOW'S ACTIONS, ONE AFTER ANOTHER: each sees what the one before it left. One that waits long is said in the log, with
 * what it waits for (Tynn #1447): while it waits, since that may never end, and once its turn comes. Kinds and times, no content.
 */
export class FeatureQueue {
    #tail: Promise<void> = Promise.resolve();
    #running: { readonly kind: string; readonly since: number } | null = null;
    readonly #waiting = new Set<Waiting>();

    constructor(readonly log?: ((line: string) => void) | undefined) {}

    run<T>(kind: string, work: () => Promise<T>): Promise<T> {
        const me: Waiting = { since: Date.now(), longest: null };
        this.#waiting.add(me);
        const long = setTimeout(() => this.#say('waiting', kind, this.#running?.kind, Date.now() - me.since), LONG_WAIT_MS);
        long.unref?.();
        const turn = this.#tail.then(async () => {
            clearTimeout(long);
            this.#waiting.delete(me);
            const since = Date.now();
            if (since - me.since >= LONG_WAIT_MS) this.#say('waited', kind, me.longest?.kind, since - me.since);
            this.#running = { kind, since };
            try { return await work(); } finally {
                this.#running = null;
                const end = Date.now();
                for (const w of this.#waiting) {
                    const ms = end - Math.max(since, w.since);
                    if (!w.longest || ms > w.longest.ms) w.longest = { kind, ms };
                }
            }
        });
        this.#tail = turn.then(() => {}, () => {});
        return turn;
    }

    #say(how: 'waiting' | 'waited', kind: string, behind: string | undefined, ms: number): void {
        this.log?.(`features ${how} action=${word(kind)} behind=${word(behind ?? '')} ms=${ms}`);
    }
}
