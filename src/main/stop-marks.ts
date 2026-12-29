/**
 * A STOP IN THE MIDDLE OF A START (Tynn #1285). A start that waits for something first (a file, Docker) asks, before it goes on,
 * whether the same thing was stopped since it was asked: then it was, and it stays stopped.
 */
export class StopMarks {
    readonly #stops = new Map<string, number>();
    stopped(id: string): void { this.#stops.set(id, (this.#stops.get(id) ?? 0) + 1); }
    /** Asked when a start begins; the answer says whether a stop came since. */
    since(id: string): () => boolean {
        const before = this.#stops.get(id);
        return () => this.#stops.get(id) !== before;
    }
}

/** Why a start came to nothing, in words a person reads. */
export const stoppedFirst = (what: string): string => `${what} was stopped before it had started`;
