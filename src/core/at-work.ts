import type { HostActionName } from './host-actions.js';

/** What work that does not begin during an update waits for (Tynn #1535). A window of before this one reads "Waits for Genie to update". */
export const NOT_DURING_UPDATE = 'Genie to update';
/** Said at the button of what waits. */
export const waitsWords = (waits: string): string => (waits === NOT_DURING_UPDATE ? 'Not started while Genie updates' : `Waits for ${waits}`);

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
 * removing an account deletes its folder. A package of the Marketplace is a download, and a workspace
 * that is added may be several clones.
 */
const LONGER: Partial<Record<HostActionName, number>> = { 'accounts.switch': 10 * MINUTE, 'accounts.sign-in': 10 * MINUTE, 'accounts.remove': 10 * MINUTE, 'marketplace.install': 10 * MINUTE, 'workspace.add': 60 * MINUTE };
/** How long an action is listed at most. One that never answers would keep its button off in every window until the host restarts. */
export const listedMs = (action: HostActionName): number => LONGER[action] ?? LISTED_MS;

/**
 * WHAT THE HOST IS DOING NOW, FOR EVERY WINDOW (Tynn #1285). A button shows its own press; the same work is under way in a second
 * window and on another machine that looks at this one, so the host says it, from when it begins until it has answered.
 */
export class WorkBook {
    readonly #on = new Map<string, { readonly work: AtWork; readonly each: Set<{ waits: string | null; back: boolean; late: boolean; stops: boolean }>; shown: boolean }>();
    /** `after`: what is over sooner is never listed, and nobody is told of it. */
    constructor(private readonly changed: () => void, private readonly log: (line: string, work?: AtWork) => void = () => {}, private readonly after = 0) {}

    /**
     * It begins, or its wait does. `stays`: something else waits until it is over, so after `most` it is listed as not answered instead of
     * being taken off the list: a second one beside it would be worse than a button that is held.
     */
    begin(work: AtWork, { most = listedMs(work.action), stays = false }: { readonly most?: number | undefined; readonly stays?: boolean } = {}): Listed {
        const key = `${work.action} ${work.of}`, at = this.#on.get(key) ?? { work: { action: work.action, of: work.of }, each: new Set(), shown: false }, me = { waits: null as string | null, back: false, late: false, stops: false };
        let listed = true, limit: ReturnType<typeof setTimeout> | undefined;
        const show = () => { if (listed && !at.shown) { at.shown = true; this.#say(); } };
        const end = () => {
            if (!listed) return;
            const before = JSON.stringify(shownAs(at));
            listed = false; clearTimeout(limit); clearTimeout(begun); at.each.delete(me);
            if (at.each.size === 0) this.#on.delete(key);
            else if (JSON.stringify(shownAs(at)) === before) return;
            if (at.shown) this.#say();
        };
        const change = (to: Partial<typeof me>) => {
            if (!listed || Object.entries(to).every(([part, value]) => me[part as keyof typeof me] === value)) return;
            Object.assign(me, to); if (at.shown) this.#say();
        };
        // The action itself goes on, and answers whoever asked when it can.
        const bound = () => {
            limit = later(most, () => {
                this.log(`${work.action} has not answered for ${most / MINUTE} min: ${stays ? 'what waits for it goes on waiting' : 'its button can be pressed again'}`, work);
                if (stays) change({ late: true }); else end();
            });
        };
        at.each.add(me); this.#on.set(key, at);
        const begun = this.after > 0 ? later(this.after, show) : undefined;
        if (this.after === 0) show();
        bound();
        return {
            // Its own time begins when its wait is over.
            waits: (words, back = false) => { if (me.waits !== null && words === null) { clearTimeout(limit); bound(); } else if (words !== null) clearTimeout(limit); change({ waits: words, back: words !== null && back }); },
            stops: (can) => { change({ stops: can }); }, end,
        };
    }

    async during<T>(work: AtWork, run: () => Promise<T>, most?: number): Promise<T> {
        const listed = this.begin(work, { most });
        try { return await run(); } finally { listed.end(); }
    }

    /** Whoever listens: its failure is not the action's. */
    #say(): void { try { this.changed(); } catch (error) { this.log(`what is under way could not be told: ${error instanceof Error ? error.message : String(error)}`); } }

    list(): readonly AtWork[] { return [...this.#on.values()].filter((at) => at.shown).map(shownAs); }
}

/** How it stands: it waits only while every press of it does. */
function shownAs({ work, each }: { readonly work: AtWork; readonly each: ReadonlySet<{ readonly waits: string | null; readonly back: boolean; readonly late: boolean; readonly stops: boolean }> }): AtWork {
    const all = [...each], waits = all.every((one) => one.waits !== null) ? all[0]?.waits ?? null : null;
    return { ...work, ...(waits === null ? {} : { waits, ...(all.some((one) => one.back) ? { back: true as const } : {}) }), ...(all.some((one) => one.late) ? { late: true as const } : {}), ...(all.some((one) => one.stops) ? { stops: true as const } : {}) };
}

/** A timer that keeps no process alive. */
function later(ms: number, run: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(run, ms);
    (timer as { unref?: () => void }).unref?.();
    return timer;
}
