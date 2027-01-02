import type { PreAuth } from './remote-protocol.js';
import { PIN_TTL_MS } from './remote.js';

/**
 * "PAIR THIS DEVICE?" — THE DESKTOP'S HALF OF PAIRING (the owner, 2026-10-31, q_8c07b142: "add the confirm").
 *
 * A correct PIN is not enough. Genie 1 (v0.7.0-beta.342, main/mobile/auth.ts:20) raised a one-time desktop confirm
 * before minting a token, "so a tailnet peer who somehow learns the PIN still can't pair silently", answered with Pair or
 * Deny, a dismissal counting as Deny (main/background.ts:2841). Kept from it: the prompt names the device and where it
 * connects from, says what pairing grants, and only an explicit Allow pairs. Changed: it is not an OS-modal question but
 * a prompt in Genie's own window that never takes focus, and it lapses after a PIN's lifetime rather than waiting forever.
 *
 * This is the pure queue: the RemoteHost asks, the desktop window answers through a feature action. Clock and timer are
 * injected.
 */

/** How long the prompt waits for Allow: a PIN's lifetime (two minutes). No answer by then is a refusal. */
export const PAIR_CONFIRM_MS = PIN_TTL_MS;

/** How a prompt ended: Allow, Deny, nobody answered, or the device hung up first. */
export type PairAnswer = 'allow' | 'deny' | 'timeout' | 'gone';

export interface PairRequest {
    readonly id: string;
    /** The device's own name for itself (the phone's model, or what was typed). */
    readonly label: string;
    /** Where it connects from (its tailnet address). */
    readonly from: string;
    /** This machine. */
    readonly host: string;
    /** A Re-pair: the device this pairing takes the place of. */
    readonly replaces: { readonly id: string; readonly label: string } | null;
    readonly raisedAt: number;
    readonly expiresAt: number;
    /**
     * A GUEST asking to come in (Tynn #731), not a device pairing: what its grant would reach. Absent on a
     * pairing. Nothing of the connection gets through until Allow.
     */
    readonly guest?: GuestReach;
    /** An own device of the person here that is not one of their registered computers (Tynn #1117): full control after Allow. */
    readonly own?: true;
}

/** What a guest's grant reaches: one workspace (its folder's name) or the whole machine (`null`), and whether read-only. */
export interface GuestReach {
    readonly workspace: string | null;
    readonly readonly: boolean;
    /** They were given access; absent = they opened a share link. */
    readonly given?: true;
}

/**
 * WHO WAITS FOR ALLOW (Tynn #1117), of those who came through Tynn: everybody but the owner's own registered computers. A
 * connection that brings agent mail only has nothing to be let in to.
 */
export function waitsForAllow(who: Pick<PreAuth, 'isOwner' | 'station' | 'mail'>): boolean {
    return who.mail !== true && !(who.isOwner && typeof who.station === 'string' && who.station !== '');
}

/** How long after it was lost a connection that was let in may come back without another Allow (Tynn #1117): as long as its window dials again by itself. */
export const COMES_BACK_MS = 5 * 60_000;

/** What the RemoteHost needs of the confirm: ask, and withdraw the question if the device leaves. */
export interface PairConfirm {
    ask(input: { label: string; from: string; replaces?: { id: string; label: string } | null; guest?: GuestReach; own?: true }): { id: string; expiresAt: number; answer: Promise<PairAnswer> };
    cancel(id: string): void;
    /** The owner's Allow or Deny from their own connected Genie, where nobody sits at this machine; absent = it cannot be given that way. */
    answer?(id: string, allow: boolean): { ok: true } | { ok: false; reason: string };
    requests?(): readonly PairRequest[];
}

const NOT_WAITING = 'that pairing request is no longer waiting — it was answered, it timed out, or the device went away';

/** What the phone is told when the pairing did not happen. */
export function pairRefusal(answer: Exclude<PairAnswer, 'allow'>, host: string): string {
    if (answer === 'deny') return `Pairing was denied on ${host}. Ask for a new PIN to try again.`;
    if (answer === 'timeout') return `Nobody pressed Allow on ${host} within ${Math.round(PAIR_CONFIRM_MS / 60_000)} minutes. Ask for a new PIN to try again.`;
    return `The pairing with ${host} was abandoned.`;
}

interface Pending {
    readonly request: PairRequest;
    readonly settle: (answer: PairAnswer) => void;
    readonly stopTimer: () => void;
}

export class PairApprovals implements PairConfirm {
    readonly #host: string;
    readonly #now: () => number;
    readonly #schedule: (ms: number, fn: () => void) => () => void;
    readonly #ttlMs: number;
    readonly #pending = new Map<string, Pending>();
    readonly #listeners = new Set<() => void>();
    #next = 0;

    constructor(deps: { host: string; now: () => number; schedule?: (ms: number, fn: () => void) => () => void; ttlMs?: number }) {
        this.#host = deps.host;
        this.#now = deps.now;
        this.#schedule = deps.schedule ?? ((ms, fn) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); });
        this.#ttlMs = deps.ttlMs ?? PAIR_CONFIRM_MS;
    }

    ask(input: { label: string; from: string; replaces?: { id: string; label: string } | null; guest?: GuestReach; own?: true }): { id: string; expiresAt: number; answer: Promise<PairAnswer> } {
        const id = `pair_${++this.#next}_${this.#now().toString(36)}`;
        const raisedAt = this.#now();
        const request: PairRequest = { id, label: input.label, from: input.from, host: this.#host, replaces: input.replaces ?? null, raisedAt, expiresAt: raisedAt + this.#ttlMs, ...(input.guest ? { guest: input.guest } : {}), ...(input.own ? { own: true as const } : {}) };
        let settle: (answer: PairAnswer) => void = () => {};
        const answer = new Promise<PairAnswer>((resolve) => { settle = resolve; });
        const stopTimer = this.#schedule(this.#ttlMs, () => this.#end(id, 'timeout'));
        this.#pending.set(id, { request, settle, stopTimer });
        this.#changed();
        return { id, expiresAt: request.expiresAt, answer };
    }

    /** The person's Allow (`true`) or Deny (`false`). Who may give it, the callers decide: this machine's own window, or remote-host.ts. */
    answer(id: string, allow: boolean): { ok: true } | { ok: false; reason: string } {
        const p = this.#pending.get(id);
        if (!p || this.#now() >= p.request.expiresAt) {
            if (p) this.#end(id, 'timeout');
            return { ok: false, reason: NOT_WAITING };
        }
        this.#end(id, allow ? 'allow' : 'deny');
        return { ok: true };
    }

    cancel(id: string): void {
        this.#end(id, 'gone');
    }

    /** What is waiting on the person now, oldest first. */
    requests(): PairRequest[] {
        return [...this.#pending.values()].map((p) => p.request);
    }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    #end(id: string, answer: PairAnswer): void {
        const p = this.#pending.get(id);
        if (!p) return;
        this.#pending.delete(id);
        p.stopTimer();
        p.settle(answer);
        this.#changed();
    }

    #changed(): void {
        for (const l of this.#listeners) l();
    }
}

/** What the guest is told when it was not let in (Tynn #731). `nobodyThere`: nobody who could have answered was connected (a cloud workstation). */
export function guestRefusal(answer: Exclude<PairAnswer, 'allow'>, host: string, nobodyThere = false): string {
    if (answer === 'timeout' && nobodyThere) return `No owner of ${host} was connected to let you in. Try again later.`;
    if (answer === 'timeout') return `Nobody on ${host} answered within ${Math.round(PAIR_CONFIRM_MS / 60_000)} minutes. Try again.`;
    return `${host} did not let you in.`;
}

/** The desktop notification for a guest asking to come in (Tynn #731): the window may be hidden, and the ask lapses. It says the time that is left (Tynn #1817). */
export function guestAskNotice(request: PairRequest, now: number): { title: string; body: string } {
    // Said a moment after it was asked, a whole minute is still a minute.
    const minutes = Math.floor((Math.min(request.expiresAt - now, request.expiresAt - request.raisedAt) + 5_000) / 60_000);
    return { title: request.own ? `A device of yours wants to connect to ${request.host}` : `${request.label} wants to connect to ${request.host}`, body: minutes < 1 ? 'Allow or Deny in Genie. Less than a minute is left.' : `Allow or Deny in Genie within ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.` };
}

/** Somebody who came through Tynn and waits to be let in, not a device that is being paired. */
export const asksToComeIn = (r: PairRequest): boolean => r.guest !== undefined || r.own === true;

/** The guest requests not seen before, each once; `seen` keeps only what is still waiting (Tynn #731). */
export function newGuestAsks(seen: Set<string>, requests: readonly PairRequest[]): PairRequest[] {
    const guests = requests.filter(asksToComeIn);
    const live = new Set(guests.map((r) => r.id));
    for (const id of [...seen]) if (!live.has(id)) seen.delete(id);
    const fresh = guests.filter((r) => !seen.has(r.id));
    for (const r of fresh) seen.add(r.id);
    return fresh;
}

/** "1:42 left" — a prompt's countdown, never below zero. */
export function timeLeftWords(ms: number): string {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} left`;
}
