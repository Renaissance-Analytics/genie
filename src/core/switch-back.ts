import type { AccountPayment } from './account-payment.js';
import type { ActiveOutChoice, ActiveOutView } from './active-out.js';
import { LIMIT_DANGER_LEFT_PCT, type Headroom } from './headroom.js';
import { PROBE_STALE_MS } from './usage-probe.js';

/**
 * THE WAY BACK (Tynn #1428; the owner: "genie needs to switch back to accounts when their 5hr rate limit clears"). An account that was left
 * with a limit nearly used is the active one again once that limit has reset, whoever left it and wherever that was pressed: the
 * automatic switch, the line that says it ran out, the offer near a limit, the Accounts menu, a sign-in that makes another one active.
 *
 * WHEN: never on the clock alone. At the reset the account's usage is read once, and only that reading counts; it must leave more than
 * {@link LIMIT_DANGER_LEFT_PCT} in EVERY window. A limit that has reset while a longer one is nearly used is said, and waits for that one.
 * HOW: under `switch` Genie does it; under `ask` it is offered. No agent is cut for it: each follows once it is quiet (core/account-move.ts).
 * NOT: to an account that is signed out, or that is or may be paid per use. A way back that was refused is not tried again before
 * the next reset or sign-in. It ends when an account with room in every window is left for another one (that is a plain choice), when the
 * person goes back themselves, when the account is forgotten, and when Genie has gone back.
 *
 * What was left is kept in a file, so a restart in between changes nothing. Each machine has its own: two that use the same accounts
 * decide each for itself.
 */

/** One window of the account that was left. `window` null: the provider refused it, and did not say which limit it was. */
export interface BackWindow { readonly window: string | null; readonly leftPct: number; readonly resetsAtMs: number; readonly over: boolean }

export interface WayBack {
    readonly provider: string;
    /** The account to go back to, and the one that was taken for it. Any other active account is somebody's own choice. */
    readonly left: string;
    readonly taken: string;
    readonly at: number;
    /** The limits it was left for. */
    readonly spent: ReadonlyArray<{ readonly window: string | null; readonly resetsAtMs: number }>;
    /** What is known of every window: as it was left, then as it was read. */
    readonly windows: readonly BackWindow[];
    /** From when on a new reading counts, and the limit that resets then. */
    readonly dueAt: number;
    readonly dueWindow: string | null;
    readonly readAt?: number;
    readonly askedAt?: number;
    readonly refused?: { readonly reason: string; readonly signedIn: boolean | null };
}

/** After the reset, before it is asked for: the provider's clock need not be this one's. */
export const RESET_GRACE_MS = 5_000;
/** How long "Back on …" is said once no agent waits any more. */
export const BACK_SAID_MS = 10 * 60_000;
/** A refused way back, when nothing says when the account's next limit resets. */
const REFUSED_MS = 5 * 3_600_000;
/** A timer never waits longer: a machine that slept looks again soon after. */
const LOOK_MS = 3_600_000;

export const nearlyUsed = (w: { readonly leftPct: number; readonly over: boolean }): boolean => w.over || w.leftPct <= LIMIT_DANGER_LEFT_PCT;
const latest = <T extends { readonly resetsAtMs: number }>(windows: readonly T[]): T => windows.reduce((a, b) => (b.resetsAtMs > a.resetsAtMs ? b : a));

export const windowsOf = (room: Headroom | null): BackWindow[] => (room === null ? [] : (room.windows.length > 0 ? room.windows : [room]).map((w) => ({ window: w.window, leftPct: w.leftPct, resetsAtMs: w.resetsAtMs, over: w.over })));

/** What is kept when an account is left for `taken`; `null`: there is nothing to go back for. */
export function leaves(input: { readonly provider: string; readonly left: string; readonly taken: string; readonly room: Headroom | null; readonly refusedUntil: number | null; readonly now: number; readonly before: WayBack | null }): WayBack | null {
    const { provider, left, taken, now, before, refusedUntil } = input;
    // Taken again, there is nothing left to do.
    if (before && before.left === taken) return null;
    let windows = windowsOf(input.room).filter((w) => w.resetsAtMs > now);
    if (refusedUntil !== null && refusedUntil > now) {
        const same = windows.find((w) => Math.abs(w.resetsAtMs - refusedUntil) < 60_000);
        windows = same ? windows.map((w) => (w === same ? { ...w, over: true } : w)) : [...windows, { window: null, leftPct: 0, resetsAtMs: refusedUntil, over: true }];
    }
    const used = windows.filter(nearlyUsed);
    if (used.length === 0) return null;
    // B, taken for A, runs out too: A stays the one to go back to.
    if (before && before.left !== left && before.taken === left) return { ...before, taken };
    const last = latest(used);
    return { provider, left, taken, at: now, spent: used.map(({ window, resetsAtMs }) => ({ window, resetsAtMs })), windows, dueAt: last.resetsAtMs, dueWindow: last.window };
}

/** A new reading of the account that was left. One from before the reset says nothing, nor does one that still has the old window. */
export function readAgain(entry: WayBack, windows: readonly BackWindow[], at: number): WayBack {
    if (at < entry.dueAt || (entry.readAt !== undefined && at <= entry.readAt) || windows.length === 0) return entry;
    if (windows.some((w) => nearlyUsed(w) && w.resetsAtMs <= at)) return entry;
    const named = new Set(windows.map((w) => w.window));
    // A window the reading leaves out, and whose reset is still ahead, is as it was.
    const all = [...windows, ...entry.windows.filter((w) => !named.has(w.window) && w.resetsAtMs > at)];
    const near = all.filter(nearlyUsed), last = near.length > 0 ? latest(near) : null;
    const { refused: _refused, ...rest } = entry;
    return { ...rest, windows: all, readAt: at, ...(last ? { dueAt: last.resetsAtMs, dueWindow: last.window } : {}) };
}

export type WayBackNow =
    | { readonly kind: 'wait' }
    /** The limit it was left for has reset, but another one, `by`, is nearly used. */
    | { readonly kind: 'held'; readonly cleared: string | null; readonly by: string }
    | { readonly kind: 'read' }
    | { readonly kind: 'refused'; readonly reason: string }
    | { readonly kind: 'ready' };

export function wayBackNow(entry: WayBack, now: number): WayBackNow {
    const near = entry.windows.filter((w) => nearlyUsed(w) && w.resetsAtMs > now);
    if (near.length > 0) {
        const by = latest(near).window;
        const cleared = entry.spent.filter((s) => s.resetsAtMs <= now && !near.some((w) => w.window === s.window));
        return cleared.length > 0 && by !== null ? { kind: 'held', cleared: latest(cleared).window, by } : { kind: 'wait' };
    }
    if (entry.refused) return entry.dueAt > now ? { kind: 'refused', reason: entry.refused.reason } : { kind: 'read' };
    if (entry.dueAt > now) return { kind: 'wait' };
    return entry.readAt === undefined || entry.readAt < entry.dueAt ? { kind: 'read' } : { kind: 'ready' };
}

/** `5-hour limit`, `weekly limit`, `weekly opus limit`. */
export function limitName(window: string | null): string {
    if (window === null) return 'limit';
    const hours = /^(\d+)h$/.exec(window);
    if (hours) return `${hours[1]}-hour limit`;
    if (window === '7d' || window === '1w') return 'weekly limit';
    return window.startsWith('7d ') ? `weekly ${window.slice(3)} limit` : `${window} limit`;
}

/** An agent that has not followed yet, and what it still does. */
export interface Follower { readonly name: string; readonly does: string }
const NAMED = 3;

export function followWords(agents: readonly Follower[]): string {
    if (agents.length === 0) return '';
    const said = agents.slice(0, NAMED).map((a) => `${a.name} ${a.does}`);
    const more = agents.length - said.length;
    return `${agents.length === 1 ? '1 agent follows when it is quiet' : `${agents.length} agents follow when they are quiet`}: ${said.join(', ')}${more > 0 ? ` and ${more} more` : ''}.`;
}
export const backWords = (label: string, window: string | null): string => `Back on ${label}: its ${limitName(window)} has reset.`;
/** In the chat of an agent that has not followed yet. */
export const followsWords = (back: string, withWork = false): string => `${back} This agent follows ${withWork ? 'with its next work' : 'when it is quiet'}.`;

interface Account { readonly id: string; readonly provider: string; readonly label: string; readonly signedIn?: boolean | null; readonly payment?: AccountPayment }

export interface SwitchBackPorts {
    readonly load: () => unknown;
    readonly save: (entries: readonly WayBack[]) => void;
    readonly now: () => number;
    readonly later: (run: () => void, ms: number) => () => void;
    readonly known: () => readonly Account[];
    readonly activeId: (provider: string) => string;
    /** The account's last reading; `at` null: from before this Genie started. */
    readonly reading: (accountId: string) => { readonly room: Headroom; readonly at: number | null } | null;
    readonly refusedUntil: (accountId: string) => number | null;
    readonly choice: () => ActiveOutChoice;
    /** Reads this account's usage now. The reading arrives like any other, and `check()` decides again. */
    readonly readUsage: (accountId: string) => void;
    /** The switch, made so that no agent is cut for it; `words` is what the agents are told. It opens no sign-in. */
    readonly switchBack: (accountId: string, words: string) => Promise<{ ok: boolean; reason?: string }>;
    /** What `view` answers has changed. */
    readonly changed: (provider: string) => void;
}

type Result = { ok: boolean; reason?: string };

export class SwitchBackService {
    readonly #p: SwitchBackPorts;
    readonly #entries = new Map<string, WayBack>();
    readonly #busy = new Set<string>();
    /** Gone back: said while agents follow, and for a while after. */
    readonly #said = new Map<string, { readonly id: string; readonly words: string; readonly until: number }>();
    readonly #told = new Map<string, string>();
    #timer: (() => void) | null = null;

    constructor(ports: SwitchBackPorts) {
        this.#p = ports;
        for (const e of savedWaysBack(ports.load())) this.#entries.set(e.provider, e);
    }

    entry(provider: string): WayBack | null { return this.#entries.get(provider) ?? null; }

    /** The active account is left for `taken`: `make` makes that one active. What there is to go back to is kept once that has happened. */
    async leave<R extends Result>(provider: string, taken: string, make: () => Promise<R>): Promise<R> {
        const left = this.#p.activeId(provider), now = this.#p.now();
        const next = leaves({ provider, left, taken, room: this.#p.reading(left)?.room ?? null, refusedUntil: this.#p.refusedUntil(left), now, before: this.#standing(provider) });
        this.#busy.add(provider);
        let made: R;
        try { made = await make(); } finally { this.#busy.delete(provider); }
        // A sign-in that has only begun is no switch yet.
        if (made.ok && left !== taken && this.#p.activeId(provider) === taken) { this.#said.delete(provider); this.#keep(provider, next); }
        this.check();
        return made;
    }

    /** The person's click on "Switch back". */
    async back(provider: string, accountId: string): Promise<Result> {
        const entry = this.#standing(provider);
        if (!entry || entry.left !== accountId || this.#busy.has(provider)) return { ok: false, reason: 'This is no longer open. The account can be chosen in the account menu.' };
        const state = wayBackNow(entry, this.#p.now());
        if (state.kind !== 'ready' && state.kind !== 'refused') return { ok: false, reason: 'It has no room any more. Genie looks again at its next reset.' };
        return this.#go(entry);
    }

    /** The account to go back to, when it has room: if the one in use runs out first, it is taken before any other. */
    ready(provider: string): string | null {
        const entry = this.#standing(provider);
        return entry && this.#mayUse(entry) && wayBackNow(entry, this.#p.now()).kind === 'ready' ? entry.left : null;
    }

    check(): void {
        let next = LOOK_MS;
        const now = this.#p.now();
        for (const provider of [...this.#entries.keys()]) {
            if (this.#busy.has(provider)) continue;
            let entry = this.#standing(provider);
            // Another account is active, or it is not known any more: somebody chose, and the way back is over.
            if (!entry) { this.#keep(provider, null); continue; }
            const account = this.#account(entry)!;
            const reading = this.#p.reading(entry.left);
            if (reading && reading.at !== null) entry = readAgain(entry, windowsOf(reading.room), reading.at);
            if (entry.refused && account.signedIn === false && entry.refused.signedIn !== false) entry = { ...entry, refused: { ...entry.refused, signedIn: false } };
            // Signed in since it was refused: tried again.
            if (entry.refused && account.signedIn === true && entry.refused.signedIn !== true) { const { refused: _refused, ...rest } = entry; entry = { ...rest, dueAt: Math.min(entry.dueAt, entry.readAt ?? entry.dueAt) }; }
            this.#keep(provider, entry);
            const state = wayBackNow(entry, now), may = this.#mayUse(entry);
            if (state.kind === 'read' && may) {
                if (entry.dueAt + RESET_GRACE_MS > now) next = Math.min(next, entry.dueAt + RESET_GRACE_MS - now);
                else {
                    if (entry.askedAt === undefined || now - entry.askedAt >= PROBE_STALE_MS || entry.askedAt < entry.dueAt) {
                        entry = { ...entry, askedAt: now };
                        this.#keep(provider, entry);
                        this.#p.readUsage(entry.left);
                    }
                    next = Math.min(next, entry.askedAt! + PROBE_STALE_MS - now);
                }
            } else if (state.kind === 'ready' && may && this.#p.choice() === 'switch') void this.#go(entry);
            for (const at of [entry.dueAt, ...entry.spent.map((s) => s.resetsAtMs)]) if (at > now) next = Math.min(next, at + RESET_GRACE_MS - now);
        }
        for (const [provider, said] of [...this.#said]) {
            if (this.#p.activeId(provider) !== said.id) this.#said.delete(provider);
            else if (said.until > now) next = Math.min(next, said.until - now + 1);
        }
        this.#timer?.();
        this.#timer = this.#entries.size + this.#said.size === 0 ? null : this.#p.later(() => { this.#timer = null; this.check(); }, Math.max(1_000, next));
        this.#tell();
    }

    /** What the Accounts chip and its panel say. `following`: the agents that have not come along yet. */
    view(provider: string, following: readonly Follower[] = []): ActiveOutView | null {
        const said = this.#said.get(provider);
        if (said && this.#p.activeId(provider) === said.id) {
            if (following.length > 0) return { words: `${said.words} ${followWords(following)}`, moveNow: true, calm: true };
            return said.until > this.#p.now() ? { words: said.words, calm: true } : null;
        }
        const entry = this.#busy.has(provider) ? null : this.#standing(provider);
        if (!entry || !this.#mayUse(entry)) return null;
        const { label } = this.#account(entry)!, state = wayBackNow(entry, this.#p.now());
        const switchTo = { id: entry.left, label };
        if (state.kind === 'held') return { words: `${label}’s ${limitName(state.cleared)} has reset, but its ${state.by === '7d' || state.by === '1w' ? 'week' : limitName(state.by)} is nearly used.`, calm: true };
        if (state.kind === 'refused') return { words: `${label}’s ${limitName(entry.dueWindow)} has reset. Genie could not switch back to it: ${state.reason}`, switchTo, back: true, failed: true };
        return state.kind === 'ready' && this.#p.choice() !== 'switch' ? { words: `${label}’s ${limitName(entry.dueWindow)} has reset.`, switchTo, back: true } : null;
    }

    /** The same for the chats of the agents on the active account: only what can be pressed. */
    chatView(provider: string): ActiveOutView | null {
        const view = this.view(provider);
        return view?.switchTo ? view : null;
    }

    async #go(entry: WayBack): Promise<Result> {
        const { provider } = entry, account = this.#account(entry)!;
        const words = backWords(account.label, entry.dueWindow);
        this.#busy.add(provider);
        let made: Result;
        try { made = await this.#p.switchBack(entry.left, words); }
        catch (error) { made = { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
        finally { this.#busy.delete(provider); }
        const now = this.#p.now();
        if (made.ok) {
            this.#said.set(provider, { id: entry.left, words, until: now + BACK_SAID_MS });
            this.#keep(provider, null);
        } else {
            const ahead = entry.windows.map((w) => w.resetsAtMs).filter((at) => at > now);
            this.#keep(provider, { ...entry, dueAt: ahead.length > 0 ? Math.min(...ahead) : now + REFUSED_MS, refused: { reason: made.reason ?? 'it was refused.', signedIn: account.signedIn ?? null } });
        }
        this.check();
        return made;
    }

    #account(entry: WayBack): Account | undefined { return this.#p.known().find((a) => a.id === entry.left && a.provider === entry.provider); }
    /** The entry, while the account that was taken is the active one. */
    #standing(provider: string): WayBack | null {
        const entry = this.#entries.get(provider);
        return entry && this.#account(entry) && this.#p.activeId(provider) === entry.taken ? entry : null;
    }
    #mayUse(entry: WayBack): boolean { const a = this.#account(entry); return a !== undefined && a.signedIn !== false && a.payment === 'subscription'; }

    #keep(provider: string, entry: WayBack | null): void {
        if ((this.#entries.get(provider) ?? null) === entry) return;
        if (entry) this.#entries.set(provider, entry); else this.#entries.delete(provider);
        this.#p.save([...this.#entries.values()]);
    }

    /** Said again only when the words changed: a reading a minute is no news. */
    #tell(): void {
        for (const provider of new Set([...this.#entries.keys(), ...this.#said.keys(), ...this.#told.keys()])) {
            const view = this.view(provider), key = view === null ? '' : `${view.words}|${view.switchTo?.id ?? ''}`;
            if ((this.#told.get(provider) ?? '') === key) continue;
            this.#told.set(provider, key);
            this.#p.changed(provider);
        }
    }
}

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const name = (v: unknown): v is string | null => v === null || typeof v === 'string';

/** What the file has, checked; anything that is not one is left out. */
export function savedWaysBack(raw: unknown): WayBack[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((e): WayBack[] => {
        if (!isRec(e) || typeof e['provider'] !== 'string' || typeof e['left'] !== 'string' || typeof e['taken'] !== 'string' || !finite(e['at']) || !finite(e['dueAt']) || !name(e['dueWindow']) || !Array.isArray(e['spent']) || !Array.isArray(e['windows'])) return [];
        const spent = e['spent'].flatMap((s) => (isRec(s) && name(s['window']) && finite(s['resetsAtMs']) ? [{ window: s['window'], resetsAtMs: s['resetsAtMs'] }] : []));
        const windows = e['windows'].flatMap((w) => (isRec(w) && name(w['window']) && finite(w['leftPct']) && finite(w['resetsAtMs']) && typeof w['over'] === 'boolean' ? [{ window: w['window'], leftPct: w['leftPct'], resetsAtMs: w['resetsAtMs'], over: w['over'] }] : []));
        const refused = e['refused'];
        return [{
            provider: e['provider'], left: e['left'], taken: e['taken'], at: e['at'], spent, windows, dueAt: e['dueAt'], dueWindow: e['dueWindow'],
            ...(finite(e['readAt']) ? { readAt: e['readAt'] } : {}), ...(finite(e['askedAt']) ? { askedAt: e['askedAt'] } : {}),
            ...(isRec(refused) && typeof refused['reason'] === 'string' ? { refused: { reason: refused['reason'], signedIn: typeof refused['signedIn'] === 'boolean' ? refused['signedIn'] : null } } : {}),
        }];
    });
}
