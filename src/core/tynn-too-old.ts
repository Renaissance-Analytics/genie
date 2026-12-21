/**
 * GENIE IS TOO OLD FOR TYNN (Tynn #1106, beta.68). At the PM cutover Tynn cuts off every Genie that sends no
 * `Tynn-Version` header (all Genies before beta.68): any Genie-family route answers 426 with
 * `{code: "update_genie", message, min_genie}` (tynn NegotiateTynnVersion, C-4). The owner: they are still cut off,
 * "but tell them to update".
 *
 * So a 426 is ONE state for the whole Genie, not one call's failure: whichever route said it (sign-in, the Tynn tab,
 * remote access, the relay), Genie stops asking, never retries it with a backoff, and every place Tynn shows says
 * "update Genie", with Genie's own update button, never "unreachable".
 *
 * Keyed on the status: a 426 whose body is Tynn's is read for `min_genie`; a 426 with no body, or one that is not
 * JSON, is still too old. A 426 whose JSON names ANOTHER code is not this answer (the coordinator, 2026-12-16).
 */

/** What the person is told, and the oldest Genie Tynn takes when it said so. */
export interface TynnTooOld {
    /** Tynn's `min_genie`, only when it is a version (never free text from the wire). */
    readonly minGenie: string | null;
    readonly reason: string;
}

export const TYNN_TOO_OLD_STATUS = 426;

/** The sentence, in Genie's words (Tynn's own message also addresses scripts). */
export function tooOldReason(minGenie: string | null): string {
    return `This Genie is too old for Tynn. Update Genie to keep using Tynn.${minGenie ? ` Tynn needs Genie ${minGenie} or newer.` : ''}`;
}

/** Tynn's answer read: the too-old state for a 426 that is Tynn's update_genie (or carries no readable body), else null. */
export function tynnTooOld(status: number, body: unknown): TynnTooOld | null {
    if (status !== TYNN_TOO_OLD_STATUS) return null;
    const said = typeof body === 'object' && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : null;
    if (said && 'code' in said && said.code !== 'update_genie') return null;
    const min = said?.min_genie;
    const minGenie = typeof min === 'string' && min.length <= 64 && VERSION.test(min) ? min : null;
    return { minGenie, reason: tooOldReason(minGenie) };
}

/** A Genie version as Tynn names one (`2.0.0-beta.68`); anything else from the wire is not shown. */
const VERSION = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** Tynn's answer as text (the relay reads the body as text): parsed if it is JSON, else no body. */
export function tynnTooOldFromText(status: number, text: string): TynnTooOld | null {
    let body: unknown = null;
    try { body = text === '' ? null : JSON.parse(text); } catch { body = null; }
    return tynnTooOld(status, body);
}

/**
 * TYNN'S REFUSAL, AS A HOST FROM BEFORE BETA.68 PASSES IT ON (Tynn #1129): that host has no too-old state, so its pages
 * answer with Tynn's own sentence, or the bare status. Read only where the window already knows its host is the older one.
 */
export function tooOldSaidByOldHost(reason: string): TynnTooOld | null {
    return /^Tynn answered 426\b|^This Genie is older than Tynn\b/.test(reason.trim()) ? { minGenie: null, reason: tooOldReason(null) } : null;
}

/** The account refuses a Tynn call while Genie is too old: no call is made. Typed, so callers never read it by its words. */
export class TynnTooOldError extends Error {
    constructor(readonly tooOld: TynnTooOld) {
        super(tooOld.reason);
        this.name = 'TynnTooOldError';
    }
}

export const isTynnTooOld = (error: unknown): error is TynnTooOldError =>
    error instanceof TynnTooOldError || (error instanceof Error && error.name === 'TynnTooOldError' && typeof (error as { tooOld?: unknown }).tooOld === 'object');

/**
 * THE ONE STATE. Held once per Genie host: the account (its session calls) and the relay (its host-proof calls) both
 * write it, and the account's status carries it to every window. Cleared only when Tynn answers /me again.
 */
export class TynnTooOldLatch {
    #now: TynnTooOld | null = null;
    readonly #listeners = new Set<() => void>();

    current(): TynnTooOld | null { return this.#now; }

    note(tooOld: TynnTooOld): void {
        // A later 426 with no min_genie does not forget the one an earlier answer named.
        const next = this.#now?.minGenie && !tooOld.minGenie ? this.#now : tooOld;
        if (this.#now && this.#now.minGenie === next.minGenie && this.#now.reason === next.reason) return;
        this.#now = next;
        for (const l of [...this.#listeners]) l();
    }

    clear(): void {
        if (this.#now === null) return;
        this.#now = null;
        for (const l of [...this.#listeners]) l();
    }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }
}
