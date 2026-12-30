/**
 * A CONNECTED CLOUD ACCOUNT, AS A PERSON READS IT (Tynn #872): what Genie may do with it, in words, and what is to be said about it.
 */

/**
 * How it was connected. `browser`: the provider's own page gave Genie a sign-in of its own. `tool`: the provider's own program, run by Genie,
 * which opens the browser. `key`: made at the provider by the person and pasted into Genie's own field.
 */
export type ConnectHow = 'browser' | 'tool' | 'key';
export type Capability = 'read' | 'costs' | 'deploy' | 'provision' | 'destroy';
export interface AccountIdentity { readonly id: string; readonly name: string }

/**
 * `denied`: the provider said no. `unknown`: it cannot be told without changing something, and is said so; a probe never tries a write.
 * `needs`: the provider's own names of the scopes, as its page shows them.
 */
export interface CapabilityReading { readonly capability: Capability; readonly access: 'allowed' | 'denied' | 'unknown'; readonly needs: readonly string[] }
export interface ScopeReading {
    readonly capabilities: readonly CapabilityReading[];
    /** The sign-in can do more than Genie needs: why, in one plain sentence. */
    readonly tooWide: string | null;
    /** False: nobody can tell whether it can do more. Then `tooWide` is null and says nothing. */
    readonly tooWideKnown: boolean;
    /** ISO date, or null when the provider does not say. */
    readonly expiresAt: string | null;
}

export const EVERY_CAPABILITY: readonly Capability[] = ['read', 'costs', 'deploy', 'provision', 'destroy'];
export const CAPABILITY_WORDS: Readonly<Record<Capability, string>> = { read: 'See services and logs', costs: 'See costs', deploy: 'Deploy', provision: 'Make services', destroy: 'Destroy services' };
export const ACCESS_WORDS: Readonly<Record<CapabilityReading['access'], string>> = { allowed: 'Yes', denied: 'No access', unknown: 'Not known' };

/**
 * What a sign-in may do, for a provider that says which scopes it has. `granted: null`: it does not say, so nothing is known. A capability
 * needs all of its scopes. `everything`: scopes that open the whole account; one of them allows all, and is more than Genie needs.
 */
export function scopesOf(granted: readonly string[] | null, needs: Readonly<Record<Capability, readonly string[]>>, everything: readonly string[], wide: string): Omit<ScopeReading, 'expiresAt'> {
    const all = granted?.some((g) => everything.includes(g)) ?? false;
    return {
        capabilities: EVERY_CAPABILITY.map((capability) => ({ capability, needs: needs[capability], access: granted === null ? 'unknown' : all || needs[capability].every((n) => granted.includes(n)) ? 'allowed' : 'denied' })),
        tooWide: all ? wide : null,
        tooWideKnown: granted !== null,
    };
}

const DAY = 86_400_000;
/** A person hears of it this long before (the spec, part 3 section 3.7). */
export const EXPIRY_WARNING_DAYS = 14;

export interface AccountWarning { readonly kind: 'sign-in-again' | 'expired' | 'expires' | 'too-wide'; readonly says: string }

export function accountWarnings(account: { readonly status: 'ok' | 'sign-in-again'; readonly expiresAt: string | null; readonly tooWide: string | null }, now: number): AccountWarning[] {
    const left = (account.expiresAt === null ? Number.NaN : Date.parse(account.expiresAt)) - now, days = Math.ceil(left / DAY);
    return [
        ...(account.status === 'sign-in-again' ? [{ kind: 'sign-in-again', says: 'Sign in again.' } as const] : []),
        ...(left <= 0 ? [{ kind: 'expired', says: 'The key is over.' } as const] : left <= EXPIRY_WARNING_DAYS * DAY ? [{ kind: 'expires', says: `The key ends in ${days} ${days === 1 ? 'day' : 'days'}.` } as const] : []),
        ...(account.tooWide === null ? [] : [{ kind: 'too-wide', says: account.tooWide } as const]),
    ];
}
