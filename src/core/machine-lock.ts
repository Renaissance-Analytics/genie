/**
 * THE MACHINE LOCK (Tynn #1351): "Lock this machine", set in Genie or on tynn.ai, and undone on tynn.ai alone. Tynn ends every
 * connection that came through it; the devices paired with a PIN come in without Tynn, so this Genie keeps them out itself.
 *
 * Not to be mixed up with "Block changes", which refuses changes, lets others look, and is undone at the machine.
 */

/** A lock in force, as this machine's window and a device that is kept out are told of it. */
export interface MachineLockView {
    /** Where it is undone, as a person reads it (`tynn.ai`), and the page there. */
    readonly tynn: string;
    readonly url: string;
    /** Nobody is signed in to Tynn here: an unlock there is only heard after a sign-in. */
    readonly signedOut?: true;
}

/** What a device that is kept out was told. */
export interface LockedOut {
    readonly reason: string;
    readonly url: string | null;
}

/** Never "not paired": a device forgets its pairing at that word, and it is to come back by itself. */
export const lockedWords = (host: string, tynn: string): string => `${host} is locked. Unlock it on ${tynn}.`;
export const noPairingWords = (host: string, tynn: string): string => `${host} is locked, so no device can pair with it. Unlock it on ${tynn}.`;

/** An address a person may open from another machine's word: a web page, nothing else. */
export function webPage(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    try { const url = new URL(raw); return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null; } catch { return null; }
}

/**
 * WHAT TYNN'S ANSWER ABOUT THIS MACHINE SAYS OF ITS LOCK. Only a definite word counts: `locked` for a machine Tynn says is
 * somebody's own computer, `open`, or `cloud`, which is never cut off. Anything else changes nothing (`null`, with why when a lock
 * was named): a suspended machine, a state this Genie does not know, an answer that does not say whose machine it is.
 */
export type LockWord = 'locked' | 'open' | 'cloud';
export function lockWordOf(raw: unknown): { readonly word: LockWord; readonly workstationId: string } | { readonly word: null; readonly why?: string } {
    const w = (raw as { workstation?: unknown } | null | undefined)?.workstation as { id?: unknown; is_local?: unknown; status?: unknown } | null | undefined;
    if (w === null || typeof w !== 'object' || typeof w.id !== 'string' || w.id === '') return { word: null };
    if (w.is_local === false) return { word: 'cloud', workstationId: w.id };
    if (w.is_local !== true) return w.status === 'locked' ? { word: null, why: 'Tynn says it is locked, and not whether it runs in the cloud' } : { word: null };
    if (w.status === 'locked') return { word: 'locked', workstationId: w.id };
    return w.status === 'active' || w.status === 'provisioning' ? { word: 'open', workstationId: w.id } : { word: null };
}

/** What a device goes on showing while it tries again: that it is locked out, until it is let in or hears something else. */
export function lockedOutAfter(before: LockedOut | null, now: { readonly connected: boolean; readonly lastRefusal: string | null; readonly lockedOut?: LockedOut | null | undefined } | null): LockedOut | null {
    if (now === null) return null;
    if (now.connected) return null;
    if (now.lockedOut) return now.lockedOut;
    return now.lastRefusal === null ? before : null;
}
