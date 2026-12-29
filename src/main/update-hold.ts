import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { ShutdownReason } from '../core/agent-shutdown-drain.js';
import type { Landed } from './flow-scheduler.js';
import { renameOverSync } from '../core/atomic-rename.js';

/** How long what came due may wait for the agents to be back. */
export const MAKE_UP_WAIT_MS = 5 * 60_000;

/** Something that starts work at its time (the flows, the scheduled commands), held while Genie stops. */
export interface HeldClock {
    /** `landed`: called as something is kept (`kept`), so it is written down at once. */
    hold(landed: () => void): void;
    release(): void;
    /** What would have started a flow since the hold. */
    kept?(): readonly Landed[];
    /** Start what came due since then, each once, and what landed. */
    makeUp(since: number, landed?: readonly Landed[]): void;
}

/**
 * NO FLOW AND NO SCHEDULE STARTS WORK DURING AN UPDATE (Tynn #1535), and what came due meanwhile runs once after it. An update ends
 * this process, so when it began, and what landed since, is written down: the next host makes up for it (`back`), once its agents are
 * back. A quit holds the same way and writes nothing: Genie may be opened days later, and a missed schedule is not caught up then.
 */
export class UpdateHold {
    readonly #file: string;
    readonly #now: () => number;
    readonly #clocks: HeldClock[] = [];
    #held: { since: number; upgrade: boolean } | null = null;
    /** What the last host wrote, until it is made up for. */
    #owed: { since: number; landed: readonly Landed[] } | null;
    /** What this host made up for, for a clock that comes later; `null` = its agents are not back yet, or nothing was owed. */
    #late: { since: number; landed: readonly Landed[] } | null = null;

    constructor(options: { file: string; now?: () => number }) {
        this.#file = options.file;
        this.#now = options.now ?? Date.now;
        this.#owed = this.#read();
    }

    /** A clock of this host. One that comes after `back` makes up for what is owed at once. */
    join(clock: HeldClock): void {
        this.#clocks.push(clock);
        if (this.#held) clock.hold(() => this.keep());
        else if (this.#late) clock.makeUp(this.#late.since, clock.kept ? this.#late.landed : []);
    }

    begin(reason: ShutdownReason): void {
        if (this.#held) return;
        // An update that comes before the last one was made up for: both.
        this.#held = { since: this.#owed?.since ?? this.#now(), upgrade: reason === 'upgrade' };
        for (const clock of this.#clocks) clock.hold(() => this.keep());
        this.keep();
    }

    /** Write down what landed, as it lands: a host that is ended by force in the swap has no last word. */
    keep(): void {
        if (!this.#held?.upgrade) return;
        const landed = [...(this.#owed?.landed ?? []), ...this.#clocks.flatMap((c) => c.kept?.() ?? [])];
        const temp = `${this.#file}.${process.pid}.tmp`;
        try { writeFileSync(temp, JSON.stringify({ since: this.#held.since, landed }), { mode: 0o600 }); renameOverSync(temp, this.#file); } catch { /* the update goes on; what came due waits for its next time */ }
    }

    /** The host the update brought, its agents back. Not when the next update holds already: that one's end makes up for both. */
    back(): void { if (!this.#held) this.over(); }

    /** The update is over: called off here, or `back`. */
    over(): void {
        const held = this.#held;
        const landed = held ? this.#clocks.flatMap((c) => c.kept?.() ?? []) : [];
        this.#held = null;
        const owed = held ? { since: held.since, landed: [...(this.#owed?.landed ?? []), ...landed] } : this.#owed;
        this.#owed = null;
        this.#late = held ? null : owed;
        try { rmSync(this.#file, { force: true }); } catch { /* read again at the next start: one run more, never one less */ }
        if (held) for (const clock of this.#clocks) clock.release();
        if (owed) for (const clock of this.#clocks) clock.makeUp(owed.since, clock.kept ? owed.landed : []);
    }

    #read(): { since: number; landed: readonly Landed[] } | null {
        try {
            const v = JSON.parse(readFileSync(this.#file, 'utf8')) as { since?: unknown; landed?: unknown };
            return typeof v.since === 'number' ? { since: v.since, landed: Array.isArray(v.landed) ? v.landed as Landed[] : [] } : null;
        } catch { return null; }
    }
}
