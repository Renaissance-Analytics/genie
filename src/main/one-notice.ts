/**
 * ONE THING SAID BY THE SYSTEM, HOWEVER MANY WINDOWS SHOW THAT COMPUTER (Tynn #1768). Each window learns by itself that Do Not Disturb
 * ended, and asks here at once. The one that has shown that computer the longest gets the yes: one opened while it was on has not heard
 * which agents broke meanwhile, and cannot tell what was seen before. None gets it where one of them is in front: the person is in Genie then.
 *
 * `at`: which computer a window shows. What one computer asks says nothing of another.
 */
export interface OneNoticePorts {
    readonly now: () => number;
    readonly after: (ms: number, run: () => void) => void;
}
/** How long the first one waits for the others: they hear of the end within moments of each other. */
export const GATHER_MS = 500;
/** One that hears of it later still: that is the same end. */
export const SAME_END_MS = 2_000;

export class OneNotice {
    readonly #ports: OneNoticePorts;
    readonly #ends = new Map<string, { readonly at: number; front: boolean; since: number }>();

    constructor(ports: OneNoticePorts) { this.#ports = ports; }

    /** Whether this window is the one whose notice the system shows. `since`: when it began to show that computer. */
    asks(at: string, inFront: boolean, since: number): Promise<boolean> {
        const now = this.#ports.now(), last = this.#ends.get(at);
        if (last && now - last.at >= GATHER_MS && now - last.at < SAME_END_MS) return Promise.resolve(false);
        const end = last && now - last.at < GATHER_MS ? last : { at: now, front: false, since: Infinity };
        this.#ends.set(at, end);
        end.front ||= inFront;
        // Two of the same moment: the first to ask.
        const before = end.since;
        end.since = Math.min(before, since);
        return new Promise((answer) => { this.#ports.after(end.at + GATHER_MS - now, () => { answer(!end.front && since < before && end.since === since); }); });
    }
}

/** How long the same words are the same event: the windows hear of one within moments of each other, over ways that are not equally fast. */
export const SAME_EVENT_MS = 10_000;
/** One that is told from others by its own time or number: a window whose line was away hears of it much later. */
const LASTING_MS = 10 * 60_000;

/** One window asks whether it is the one that plays a sound, or has the system say something. */
export interface AlertAsk {
    readonly what: 'sound' | 'notice';
    /** What it is about, in the same words in every window. */
    readonly event: string;
    /** `event` holds a time or a number of its own, so the same one is never another. */
    readonly lasting: boolean;
    readonly inFront: boolean;
}

/**
 * ONE THING ALERTS ONCE, HOWEVER MANY WINDOWS OF THAT COMPUTER ARE OPEN (Tynn #1841). Each window learns of it by itself, and asks here.
 * It is told by what it is about, not by the way a window reaches that computer: one may come over Tynn's relay, another by an address.
 *
 * - THE FIRST TO ASK does it. A sound at once; what the system says after the others had a moment, and not where one of them is in front,
 *   which shows it itself.
 * - THE SAME ONCE MORE from a window that asked before is the next event: each window counts, and the one furthest ahead does it.
 */
export class OneAlert {
    readonly #ports: OneNoticePorts;
    readonly #events = new Map<string, { until: number; readonly asked: Map<number, number>; readonly front: Set<number> }>();

    constructor(ports: OneNoticePorts) { this.#ports = ports; }

    asks({ window, what, event, lasting, inFront }: AlertAsk & { readonly window: number }): Promise<boolean> {
        const now = this.#ports.now(), key = `${what} ${event}`;
        for (const [k, e] of this.#events) if (e.until < now) this.#events.delete(k);
        const e = this.#events.get(key) ?? { until: 0, asked: new Map<number, number>(), front: new Set<number>() };
        this.#events.set(key, e);
        e.until = now + (lasting ? LASTING_MS : SAME_EVENT_MS);
        const nth = (e.asked.get(window) ?? 0) + 1, first = nth > Math.max(0, ...e.asked.values());
        e.asked.set(window, nth);
        if (inFront) e.front.add(nth);
        if (what === 'sound' || !first) return Promise.resolve(first);
        return new Promise((answer) => { this.#ports.after(GATHER_MS, () => { answer(!e.front.has(nth)); }); });
    }

    /** That window is closed: what it was ahead of the others by is not waited for. */
    gone(window: number): void { for (const e of this.#events.values()) e.asked.delete(window); }
}
