/**
 * WHETHER THE LOOP IS STILL AT WHAT CAME IN DURING A LONG HOLD (Tynn #1629). While something computes, calls wait unread and their callers
 * may give up; once it goes on, it reads them one after the other. Only of those can it be said that they waited through it.
 *
 * It has caught up as soon as it WAITS for something to do: Node counts that time (`eventLoopUtilization().idle`), so no number of turns or
 * of calls has to be guessed.
 */

import { performance } from 'node:perf_hooks';

import { performance } from 'node:perf_hooks';

/**
 * A hold as long as this is not ordinary work. Taken from what was logged, not chosen: of 787 holds of over a second on a busy machine in
 * three days, those of the fault itself left out, half were under 1.5 s, one in a hundred over 8.2 s, and the longest was 17.2 s. The fault
 * held for minutes.
 */
export const LONG_HOLD_MS = 20_000;
/** How often the loop shows that it goes on. */
const BEAT_MS = 200;
/** Asking what is there takes a few microseconds each time, and counts as waiting too. */
const WAITED_MS = 1;

export interface LoopHoldOptions {
    readonly longMs?: number | undefined;
    readonly now?: () => number;
    /** How long the loop has had nothing to do since it began, in ms. */
    readonly idle?: () => number;
}

export class LoopHold {
    readonly #longMs: number;
    readonly #now: () => number;
    readonly #idle: () => number;
    #last = 0;
    /** The idle time at the end of the last long hold; `null` = it has caught up. */
    #heldAt: number | null = null;
    #timer: ReturnType<typeof setInterval> | null = null;

    constructor({ longMs = LONG_HOLD_MS, now = () => performance.now(), idle = () => performance.eventLoopUtilization().idle }: LoopHoldOptions = {}) {
        this.#longMs = longMs;
        this.#now = now;
        this.#idle = idle;
    }

    start(): void {
        if (this.#timer !== null) return;
        this.#last = this.#now();
        this.#timer = setInterval(() => this.beat(), BEAT_MS);
        this.#timer.unref();
    }

    stop(): void {
        if (this.#timer !== null) clearInterval(this.#timer);
        this.#timer = null;
        this.#heldAt = null;
    }

    /** The loop goes on. */
    beat(): void {
        const now = this.#now(), gap = now - this.#last - BEAT_MS;
        this.#last = now;
        if (gap >= this.#longMs) this.#heldAt = this.#idle();
    }

    /** Whether what is read now waited through a long hold. */
    catchingUp(): boolean {
        if (this.#timer === null) return false;
        // What is read first may be read before the timer has its turn.
        if (this.#now() - this.#last - BEAT_MS >= this.#longMs) this.beat();
        if (this.#heldAt !== null && this.#idle() - this.#heldAt >= WAITED_MS) this.#heldAt = null;
        return this.#heldAt !== null;
    }
}
