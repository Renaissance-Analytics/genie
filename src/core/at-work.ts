import type { HostActionName } from './host-actions.js';

/** One thing the host is doing because somebody asked, by the name its button has. */
export interface AtWork { readonly action: HostActionName; readonly of: string }

const MINUTE = 60_000;
/** Longer than any single ask of a provider's program (30 s; 60 s to sign out). */
const LISTED_MS = 2 * MINUTE;
/**
 * What may wait first: a read of a provider's program waits while Genie updates that program, for as long as its installer runs, and
 * removing an account deletes its folder.
 */
const LONGER: Partial<Record<HostActionName, number>> = { 'accounts.switch': 10 * MINUTE, 'accounts.sign-in': 10 * MINUTE, 'accounts.remove': 10 * MINUTE };
/** How long an action is listed at most. One that never answers would keep its button off in every window until the host restarts. */
export const listedMs = (action: HostActionName): number => LONGER[action] ?? LISTED_MS;

/**
 * WHAT THE HOST IS DOING NOW, FOR EVERY WINDOW (Tynn #1285). A button shows its own press; the same work is under way in a second
 * window and on another machine that looks at this one, so the host says it, from when it begins until it has answered.
 */
export class WorkBook {
    readonly #on = new Map<string, { readonly work: AtWork; times: number }>();
    constructor(private readonly changed: () => void, private readonly log: (line: string) => void = () => {}) {}

    async during<T>(work: AtWork, run: () => Promise<T>): Promise<T> {
        const key = `${work.action} ${work.of}`, at = this.#on.get(key) ?? { work, times: 0 }, most = listedMs(work.action);
        let listed = true;
        const end = () => {
            if (!listed) return;
            listed = false; clearTimeout(limit); at.times -= 1;
            if (at.times === 0) this.#on.delete(key);
            this.#say();
        };
        // The action itself goes on, and answers whoever asked when it can.
        const limit = setTimeout(() => { this.log(`${work.action} has not answered for ${most / MINUTE} min: its button can be pressed again`); end(); }, most);
        (limit as { unref?: () => void }).unref?.();
        try { at.times += 1; this.#on.set(key, at); this.#say(); return await run(); } finally { end(); }
    }

    /** Whoever listens: its failure is not the action's. */
    #say(): void { try { this.changed(); } catch (error) { this.log(`what is under way could not be told: ${error instanceof Error ? error.message : String(error)}`); } }

    list(): readonly AtWork[] { return [...this.#on.values()].map((at) => at.work); }
}
