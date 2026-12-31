import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { ShutdownReason } from '../core/agent-shutdown-drain.js';
import type { Landed } from './flow-scheduler.js';
import { renameOverSync } from '../core/atomic-rename.js';

/** How long what came due may wait for the agents to be back. */
export const MAKE_UP_WAIT_MS = 5 * 60_000;

/** The last slot of each flow or task that ran, by its id. */
export type Fired = ReadonlyMap<string, number>;
/** An update that was not made up for yet. */
interface Owed { readonly since: number; readonly landed: readonly Landed[]; readonly fired: Fired; /** Stopped agents that mail came for. */ readonly wakes: readonly string[] }

/** Something that starts work at its time (the flows, the scheduled commands), held while Genie stops. */
export interface HeldClock {
    /** `landed`: called as something is kept (`kept`), so it is written down at once. */
    hold(landed: () => void): void;
    release(): void;
    /** What would have started a flow since the hold. */
    kept?(): readonly Landed[];
    /** Start what came due since then, each once, and what landed. `fired`: the last slot of each that a host before this one ran. */
    makeUp(since: number, landed?: readonly Landed[], fired?: Fired): void;
    /** Told of each slot this clock is about to run, before it does. */
    onFired(tell: (id: string, at: number) => void): void;
}

/** The starts for mail, held while Genie stops: a stopped agent that mail comes for is kept, and started after it (Tynn #1535). */
export class HeldWakes {
    #kept: { readonly ids: Set<string>; readonly told: () => void } | null = null;
    #wake: (id: string) => void = () => undefined;
    onWake(wake: (id: string) => void): void { this.#wake = wake; }
    /** `true` = nothing starts now, and it is kept. */
    keep(id: string): boolean {
        if (!this.#kept) return false;
        if (!this.#kept.ids.has(id)) { this.#kept.ids.add(id); this.#kept.told(); }
        return true;
    }
    drop(id: string): void { if (this.#kept?.ids.delete(id)) this.#kept.told(); }
    hold(told: () => void): void { this.#kept ??= { ids: new Set(), told }; }
    kept(): readonly string[] { return [...this.#kept?.ids ?? []]; }
    release(): void { this.#kept = null; }
    makeUp(ids: readonly string[]): void { for (const id of new Set(ids)) this.#wake(id); }
}

/**
 * NO FLOW AND NO SCHEDULE STARTS WORK DURING AN UPDATE (Tynn #1535), and what came due meanwhile runs once after it. An update ends
 * this process, so when it began, and what landed since, is written down: the next host makes up for it (`back`), once its agents are
 * back. That host's clocks run before its agents are back, and it may end before that too: each slot they run meanwhile is written down
 * first, so no later host runs it again. A quit holds the same way and writes nothing: Genie may be opened days later, and a missed schedule is not caught up then.
 */
export class UpdateHold {
    readonly #file: string;
    readonly #now: () => number;
    readonly #clocks: HeldClock[] = [];
    #wakes: HeldWakes | null = null;
    #held: { since: number; upgrade: boolean } | null = null;
    /** What the last host wrote, until it is made up for. */
    #owed: Owed | null;
    /** What this host made up for, for a clock that comes later; `null` = its agents are not back yet, or nothing was owed. */
    #late: Owed | null = null;

    readonly #log: (line: string) => void;

    constructor(options: { file: string; now?: () => number; log?: (line: string) => void }) {
        this.#log = options.log ?? (() => undefined);
        this.#file = options.file;
        this.#now = options.now ?? Date.now;
        this.#owed = this.#read();
    }

    /** A clock of this host. One that comes after `back` makes up for what is owed at once. */
    join(clock: HeldClock): void {
        this.#clocks.push(clock);
        clock.onFired((id, at) => { this.#ran(id, at); });
        if (this.#held) clock.hold(() => this.keep());
        else if (this.#late) clock.makeUp(this.#late.since, clock.kept ? this.#late.landed : [], this.#late.fired);
    }

    /** The starts for mail of this host. */
    joinWakes(wakes: HeldWakes): void {
        this.#wakes = wakes;
        if (this.#held) wakes.hold(() => this.keep());
        else if (this.#late) wakes.makeUp(this.#late.wakes);
    }

    /** The person stopped this agent: the mail from before that does not start it any more. */
    stopped(id: string): void {
        if (this.#owed?.wakes.includes(id)) {
            this.#owed = { ...this.#owed, wakes: this.#owed.wakes.filter((w) => w !== id) };
            if (this.#held) this.keep(); else this.#write(this.#owed);
        }
        this.#wakes?.drop(id);
    }

    begin(reason: ShutdownReason): void {
        if (this.#held) return;
        // An update that comes before the last one was made up for: both.
        this.#held = { since: this.#owed?.since ?? this.#now(), upgrade: reason === 'upgrade' };
        for (const clock of this.#clocks) clock.hold(() => this.keep());
        this.#wakes?.hold(() => this.keep());
        this.keep();
    }

    /** Write down what landed, as it lands: a host that is ended by force in the swap has no last word. */
    keep(): void {
        if (!this.#held?.upgrade) return;
        const landed = [...(this.#owed?.landed ?? []), ...this.#clocks.flatMap((c) => c.kept?.() ?? [])];
        this.#write({ since: this.#held.since, landed, fired: this.#owed?.fired ?? new Map(), wakes: [...(this.#owed?.wakes ?? []), ...(this.#wakes?.kept() ?? [])] });
    }

    /** A slot runs now, and the last update was not made up for yet: the host that does must not run it again. */
    #ran(id: string, at: number): void {
        if (!this.#owed) return;
        this.#owed = { ...this.#owed, fired: new Map(this.#owed.fired).set(id, at) };
        this.#write(this.#owed);
    }

    #write({ since, landed, fired, wakes }: Owed): void {
        const temp = `${this.#file}.${process.pid}.tmp`;
        try { writeFileSync(temp, JSON.stringify({ since, landed, fired: Object.fromEntries(fired), wakes }), { mode: 0o600 }); renameOverSync(temp, this.#file); } catch { /* the update goes on; what came due waits for its next time */ }
    }

    /** The host the update brought, its agents back. Not when the next update holds already: that one's end makes up for both. */
    back(): void { if (!this.#held) this.over(); }

    /** The update is over: called off here, or `back`. */
    over(): void {
        const held = this.#held;
        const landed = held ? this.#clocks.flatMap((c) => c.kept?.() ?? []) : [];
        this.#held = null;
        const owed = held ? { since: held.since, landed: [...(this.#owed?.landed ?? []), ...landed], fired: this.#owed?.fired ?? new Map<string, number>(), wakes: [...(this.#owed?.wakes ?? []), ...(this.#wakes?.kept() ?? [])] } : this.#owed;
        this.#owed = null;
        this.#late = held ? null : owed;
        try { rmSync(this.#file, { force: true }); } catch { /* read again at the next start: one run more, never one less */ }
        if (held) { for (const clock of this.#clocks) clock.release(); this.#wakes?.release(); }
        if (owed) for (const clock of this.#clocks) clock.makeUp(owed.since, clock.kept ? owed.landed : [], owed.fired);
        if (owed) this.#wakes?.makeUp(owed.wakes);
    }

    #read(): Owed | null {
        try {
            const v = JSON.parse(readFileSync(this.#file, 'utf8')) as { since?: unknown; landed?: unknown; fired?: unknown; wakes?: unknown };
            if (typeof v.since !== 'number') throw new Error('it does not say since when');
            const fired = Object.entries(v.fired ?? {}).filter((e): e is [string, number] => typeof e[1] === 'number');
            return { since: v.since, landed: Array.isArray(v.landed) ? v.landed as Landed[] : [], fired: new Map(fired), wakes: Array.isArray(v.wakes) ? v.wakes.filter((w): w is string => typeof w === 'string') : [] };
        } catch (error) {
            // None there is the usual start: no update was on.
            if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') this.#log(`what waited for the last update could not be read, so none of it is started, and mail stays unread: ${error instanceof SyntaxError ? 'it is no JSON' : error instanceof Error ? error.message : String(error)}`);
            return null;
        }
    }
}
