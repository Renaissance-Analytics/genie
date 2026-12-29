/** From when an action that waits for its turn is said in the log (Tynn #1447). */
export const LONG_WAIT_MS = 5_000;

/** A kind is what a window sent: one that is not a word of ours is not written. */
const word = (kind: string): string => (/^[a-z0-9]+(?:[.][a-z0-9]+){0,3}$/i.test(kind) && kind.length <= 60 ? kind : 'unknown');

/**
 * ONE ACTION THAT WAITS LONG IS SAID IN THE LOG, with what it waits for (Tynn #1447): while it waits, since that may never end, and once
 * its turn comes. Kinds and times, no content. It waits only for what holds one of its lanes (work-lanes.ts, Tynn #1369).
 */
export class LongWait {
    #since: number | null = null;
    #now: { readonly behind: string; readonly since: number } | null = null;
    #longest: { readonly behind: string; readonly ms: number } | null = null;
    #timer: ReturnType<typeof setTimeout> | undefined;

    constructor(readonly kind: string, readonly log?: ((line: string) => void) | undefined) {}

    waits(behind: string): void {
        const now = Date.now();
        this.#count(now);
        this.#now = { behind, since: now };
        if (this.#since !== null) return;
        this.#since = now;
        this.#timer = setTimeout(() => { if (this.#now) this.#say('waiting', this.#now.behind, Date.now() - now); }, LONG_WAIT_MS);
        this.#timer.unref?.();
    }

    /** Its turn came. */
    over(): void {
        const now = Date.now(), since = this.#since;
        this.#count(now);
        if (since !== null && now - since >= LONG_WAIT_MS) this.#say('waited', this.#longest?.behind ?? '', now - since);
        this.drop();
    }

    /** It is over, or was never begun. */
    drop(): void { clearTimeout(this.#timer); this.#since = null; this.#now = null; this.#longest = null; }

    #count(now: number): void {
        if (this.#now && now - this.#now.since > (this.#longest?.ms ?? -1)) this.#longest = { behind: this.#now.behind, ms: now - this.#now.since };
        this.#now = null;
    }

    #say(how: 'waiting' | 'waited', behind: string, ms: number): void { this.log?.(`features ${how} action=${word(this.kind)} behind=${word(behind)} ms=${ms}`); }
}
