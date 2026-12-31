/**
 * THE PROCESSES GENIE ENDED ITSELF (Tynn #1660). `app` says 'child-process-gone' for them too, and one that Genie ended is no
 * crash: it is in no crash record and in no line of the log. Only that: one that ended by itself, or was ended by anything
 * else, is still kept.
 */
export class OwnEnds {
    readonly #name: string;
    readonly #known = new WeakSet<object>();
    #open = 0;

    /** `name`: the `serviceName` it was started with. */
    constructor(name: string) {
        this.#name = name;
    }

    /** One of them is being ended now. */
    ended(): void {
        this.#open += 1;
    }

    /** Whether this is what `app` says of one of them. Asked by several, about the same event: the same answer. */
    has(details: { readonly name?: unknown; readonly reason?: unknown }): boolean {
        if (this.#known.has(details)) return true;
        if (details.name !== this.#name || details.reason !== 'killed' || this.#open === 0) return false;
        this.#open -= 1;
        this.#known.add(details);
        return true;
    }
}
