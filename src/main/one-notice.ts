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
