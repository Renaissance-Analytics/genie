import type { CloudPlace } from './cloud-accounts.js';
import type { AcpProvider } from './engine.js';

/** Provider-owned login material is deliberately not part of Genie's account book. */
export interface AccountIdentity {
    readonly name: string | null;
    readonly email: string | null;
    readonly plan: string | null;
}

export type AccountMethod = 'subscription' | 'console' | 'cloud' | 'key';
/**
 * An account Claude Code has no sign-in of its own for: on somebody's cloud (Tynn #752) or with an API key (Tynn #1452). Nobody asks it who is
 * signed in there, and there are no limits to read.
 */
export const withoutSignIn = (account: { readonly method?: string | undefined; readonly cloud?: unknown }): boolean => account.cloud !== undefined || account.method === 'key';
/** Who such an account pays, for a look at the settings that could change it; `null`: Claude Code's own sign-in says. */
export const paysThrough = (account: Pick<AccountRecord, 'method' | 'cloud'> | undefined): CloudPlace | 'console' | null => account?.cloud ?? (account?.method === 'key' ? 'console' : null);

export interface AccountRecord {
    readonly id: string;
    readonly provider: AcpProvider;
    readonly label: string;
    readonly labelEdited: boolean;
    readonly home: string;
    /** Legacy launches inherit the parent home variables, including their absence. */
    readonly legacy: boolean;
    readonly identity: AccountIdentity;
    readonly createdAt: string;
    /**
     * A CLAUDE ACCOUNT OF ITS OWN (Tynn #1011, prism-acp claudeAccounts): the configuration directory it signs in to and runs in.
     * Absent = the CLI's default directory (`configDir: null` to prism-acp), as every account was before. Genie keeps this path,
     * a label and what the CLI reported (email, organization); never a key, a token or a read of a credential file.
     * A CODEX ACCOUNT OF ITS OWN (Tynn #1190) has one too, as its CODEX_HOME, and no method: Codex has one way to sign in here.
     */
    readonly configDir?: string;
    /** What the person chose to sign in with there: a claude.ai subscription, or a Console login billed per token. `key` (Tynn #1452): an API key, which is in the keychain and never here. */
    readonly method?: AccountMethod;
    /** Where its models come from, with `method: 'cloud'` (Tynn #752): names of a place, never a key. */
    readonly cloud?: CloudPlace;
}

/**
 * The home a provider runs in. R2 (Tynn #753): ONE home per provider, the provider's own normal one, never an environment of
 * Genie's making; this describes an account, it is not a launch input.
 */
export type ProviderAccountHome = Pick<AccountRecord, 'provider' | 'home' | 'legacy' | 'configDir' | 'cloud'> & Partial<Pick<AccountRecord, 'method' | 'label'>>;

/** S4 supplies ONLY fields returned by the provider's own status command. */
export function accountLabel(email: string | null, ordinal: number): string {
    return email?.trim() || `Account ${ordinal}`;
}

export function legacyAccountId(provider: AcpProvider): string {
    return `account_legacy_${provider}`;
}

export function unknownAccountIdentity(): AccountIdentity { return { name: null, email: null, plan: null }; }

/** Narrow the metadata API as well as disk data; never retain fields outside this model. */
export function accountIdentityOf(value: unknown): AccountIdentity {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid account identity');
    const data = value as Record<string, unknown>;
    const field = (key: string): string | null => {
        const v = data[key];
        if (v === null) return null;
        if (typeof v !== 'string' || !v.trim() || v.length > 512 || /[\x00-\x1f\x7f]/.test(v)) throw new Error('Invalid account identity field');
        return v.trim();
    };
    return { name: field('name'), email: field('email'), plan: field('plan') };
}

export function accountLabelOf(value: string): string {
    if (typeof value !== 'string' || !value.trim() || value.length > 512 || /[\x00-\x1f\x7f]/.test(value)) throw new Error('Invalid account label');
    return value.trim();
}
