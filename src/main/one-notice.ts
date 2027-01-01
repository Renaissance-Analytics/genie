/**
 * ONE THING SAID BY THE SYSTEM, HOWEVER MANY WINDOWS SHOW THAT COMPUTER (Tynn #1768). Each window learns by itself that Do Not Disturb
 * ended, and asks here before the system says what needs the person. One of them gets the yes, and none where one of them is in front:
 * the person is in Genie then.
 *
 * `at`: which computer a window shows. What one computer asks says nothing of another.
 */
export interface OneNoticePorts {
    readonly now: () => number;
    readonly after: (ms: number, run: () => void) => void;
}
/** How long the first one waits for the others: they hear of the end within moments of each other. */
export const GATHER_MS = 300;
/** A window whose computer was slow to answer about a terminal asks up to three seconds later: that is the same end. */
export const SAME_END_MS = 4_000;

export class OneNotice {
    readonly #ports: OneNoticePorts;
    readonly #ends = new Map<string, { readonly at: number; front: boolean }>();

    constructor(ports: OneNoticePorts) { this.#ports = ports; }

    /** Whether this window is the one whose notice the system shows. */
    asks(at: string, inFront: boolean): Promise<boolean> {
        const now = this.#ports.now(), last = this.#ends.get(at);
        if (last && now - last.at < SAME_END_MS) { last.front ||= inFront; return Promise.resolve(false); }
        const end = { at: now, front: inFront };
        this.#ends.set(at, end);
        return new Promise((answer) => { this.#ports.after(GATHER_MS, () => { answer(!end.front); }); });
    }
}
