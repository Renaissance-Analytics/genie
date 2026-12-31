/**
 * THE PROCESSES GENIE ENDED ITSELF (Tynn #1660). `app` can say 'child-process-gone' for them too (on Linux it does, on Windows
 * not), and one that Genie ended is no crash: it is in no crash record and in no line of the log. Only that: one that ended by
 * itself, or was ended by anything else, is still kept.
 */
export class OwnEnds {
    readonly #name: string;
    readonly #known = new WeakSet<object>();
    /** Being ended, or ended a moment ago, and `app` has not said so. */
    readonly #open = new Set<object>();

    /** `name`: the `serviceName` it was started with. */
    constructor(name: string) {
        this.#name = name;
    }

    /** One of them is being ended now. To be called when it is gone: where nothing is said of it, it stands for no other. */
    ended(): () => void {
        const one = {};
        this.#open.add(one);
        return () => { setTimeout(() => { this.#open.delete(one); }, SAID_WITHIN_MS).unref(); };
    }

    /** Whether this is what `app` says of one of them. Asked by several, about the same event: the same answer. */
    has(details: { readonly name?: unknown; readonly reason?: unknown }): boolean {
        if (this.#known.has(details)) return true;
        const [one] = this.#open;
        if (one === undefined || details.name !== this.#name || details.reason !== 'killed') return false;
        this.#open.delete(one);
        this.#known.add(details);
        return true;
    }
}

const SAID_WITHIN_MS = 1_000;
