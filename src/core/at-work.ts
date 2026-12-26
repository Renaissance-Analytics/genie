import type { HostActionName } from './host-actions.js';

/** One thing the host is doing because somebody asked, by the name its button has. */
export interface AtWork {
    readonly action: HostActionName;
    readonly of: string;
    /** It waits for this ("the PHP install"; Tynn #1369). */
    readonly waits?: string;
    /** It has not started, and can be taken back. */
    readonly back?: true;
    /** Under way for longer than anything of its kind takes, and not over. */
    readonly late?: true;
    /** It can be ended while it runs. */
    readonly stops?: true;
}

/** One press on the list, while it lasts. */
export interface Listed {
    /** `null`: it waits for nothing (any more). */
    waits(words: string | null, back?: boolean): void;
    /** Whether it can be ended now. */
    stops(can: boolean): void;
    end(): void;
}

/** Which one it is, and nothing of what it says: ids and names hold folders, addresses and what people typed. The same in every window. */
export function markOf(...said: readonly string[]): string {
    const text = JSON.stringify(said);
    let a = 0xdeadbeef, b = 0x41c6ce57;
    for (let i = 0; i < text.length; i += 1) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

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
    readonly #on = new Map<string, { readonly work: AtWork; times: number; shown: boolean }>();
    /** `after`: what is over sooner is never listed, and nobody is told of it. */
    constructor(private readonly changed: () => void, private readonly log: (line: string, work?: AtWork) => void = () => {}, private readonly after = 0) {}

    /** Not built yet (Tynn #1369): it says neither what it waits for nor that it can be ended. */
    begin(work: AtWork, { most }: { readonly most?: number | undefined; readonly stays?: boolean } = {}): Listed {
        let end!: () => void;
        void this.during(work, () => new Promise<void>((done) => { end = done; }), most);
        return { waits: () => {}, stops: () => {}, end };
    }

    async during<T>(work: AtWork, run: () => Promise<T>, most = listedMs(work.action)): Promise<T> {
        const key = `${work.action} ${work.of}`, at = this.#on.get(key) ?? { work, times: 0, shown: false };
        let listed = true;
        const show = () => { if (!at.shown) { at.shown = true; this.#say(); } };
        const end = () => {
            if (!listed) return;
            listed = false; clearTimeout(limit); clearTimeout(begun); at.times -= 1;
            if (at.times > 0) return;
            this.#on.delete(key);
            if (at.shown) this.#say();
        };
        // The action itself goes on, and answers whoever asked when it can.
        const limit = later(most, () => { this.log(`${work.action} has not answered for ${most / MINUTE} min: its button can be pressed again`, work); end(); });
        const begun = this.after > 0 ? later(this.after, show) : undefined;
        try { at.times += 1; this.#on.set(key, at); if (this.after === 0) show(); return await run(); } finally { end(); }
    }

    /** Whoever listens: its failure is not the action's. */
    #say(): void { try { this.changed(); } catch (error) { this.log(`what is under way could not be told: ${error instanceof Error ? error.message : String(error)}`); } }

    list(): readonly AtWork[] { return [...this.#on.values()].filter((at) => at.shown).map((at) => at.work); }
}

/** A timer that keeps no process alive. */
function later(ms: number, run: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(run, ms);
    (timer as { unref?: () => void }).unref?.();
    return timer;
}
