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

export const CLOUD_NAMES = { 'laravel-cloud': 'Laravel Cloud', digitalocean: 'DigitalOcean', vercel: 'Vercel', azure: 'Azure', aws: 'AWS', render: 'Render', linode: 'Linode' } as const;
export type CloudName = keyof typeof CLOUD_NAMES;

/** The sign-in answers for another account than the one the services are bound to. */
export const otherAccountWords = (now: string, was: string): string => `This sign-in is for ${now} now, not for ${was}. Connect ${was} again.`;

/** A day, or a time on one, that is in the calendar: "2027-03-31". Anything else is no date, and is never taken for "it does not end". */
export function isDate(text: string): boolean {
    const day = /^[0-9]{4}-[0-9]{2}-[0-9]{2}(?=T|$)/.exec(text)?.[0];
    const at = day === undefined ? Number.NaN : Date.parse(`${day}T00:00:00Z`);
    return !Number.isNaN(at) && new Date(at).toISOString().startsWith(day!) && !Number.isNaN(Date.parse(text));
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

/** What is wrong with an account that needs the person, short. `other`: whom its sign-in is for now. */
export function endedWords(account: { readonly how: ConnectHow; readonly other: string | null }): string {
    const key = account.how === 'key';
    if (account.other !== null) return `this ${key ? 'key' : 'sign-in'} is for ${account.other} now`;
    return key ? 'the key does not work any more' : 'the sign-in has ended';
}

export interface AccountWarning { readonly kind: 'sign-in-again' | 'another-account' | 'expired' | 'expires' | 'too-wide'; readonly says: string }

export function accountWarnings(account: { readonly provider: CloudName; readonly how: ConnectHow; readonly status: 'ok' | 'sign-in-again'; readonly other: string | null; readonly identity: AccountIdentity; readonly expiresAt: string | null; readonly tooWide: string | null }, now: number): AccountWarning[] {
    const left = (account.expiresAt === null ? Number.NaN : Date.parse(account.expiresAt)) - now, days = Math.ceil(left / DAY), name = CLOUD_NAMES[account.provider], it = account.how === 'key' ? 'key' : 'sign-in';
    const again = account.how === 'key' ? `Make a new one at ${name} and connect again.` : `Sign in at ${name} again.`;
    return [
        ...(account.status !== 'sign-in-again' ? [] : account.other !== null ? [{ kind: 'another-account', says: otherAccountWords(account.other, account.identity.name) } as const] : [{ kind: 'sign-in-again', says: `${name} refused this ${it}. ${again}` } as const]),
        ...(left <= 0 ? [{ kind: 'expired', says: `This ${it} has expired. ${again}` } as const] : left <= EXPIRY_WARNING_DAYS * DAY ? [{ kind: 'expires', says: `This ${it} ends in ${days} ${days === 1 ? 'day' : 'days'}. ${again}` } as const] : []),
        ...(account.tooWide === null ? [] : [{ kind: 'too-wide', says: account.tooWide } as const]),
    ];
}
