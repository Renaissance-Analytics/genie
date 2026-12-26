import type { HostActionName } from './host-actions.js';

/** One thing the host is doing because somebody asked, by the name its button has. */
export interface AtWork { readonly action: HostActionName; readonly of: string }

export const listedMs = (_action: HostActionName): number => 0;

/**
 * WHAT THE HOST IS DOING NOW, FOR EVERY WINDOW (Tynn #1285). A button shows its own press; the same work is under way in a second
 * window and on another machine that looks at this one, so the host says it, from when it begins until it has answered.
 */
export class WorkBook {
    readonly #on = new Map<string, { readonly work: AtWork; times: number }>();
    constructor(private readonly changed: () => void, private readonly log: (line: string) => void = () => {}) {}

    async during<T>(work: AtWork, run: () => Promise<T>): Promise<T> {
        const key = `${work.action} ${work.of}`, at = this.#on.get(key) ?? { work, times: 0 };
        at.times += 1; this.#on.set(key, at); this.changed();
        try { return await run(); } finally { at.times -= 1; if (at.times === 0) this.#on.delete(key); this.changed(); }
    }

    list(): readonly AtWork[] { return [...this.#on.values()].map((at) => at.work); }
}
