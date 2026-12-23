import { claudeAccounts, type ClaudeAccountSelection, type ClaudeAccountStatus } from '@particle-academy/prism-acp';
import type { AccountIdentity, AccountRecord } from '../core/accounts.js';
import { claudeLiveOf, type ClaudeAccountLive } from '../core/claude-accounts.js';
import type { KnownAccount } from '../core/switch-offer.js';

/**
 * EACH CLAUDE ACCOUNT'S LIVE STATE (Tynn #1011), asked of Claude Code itself with prism-acp's `describe` (`claude auth status
 * --json` in that directory, credentials withheld) and compared with what the person chose (`compare`: ready, signed out, or a
 * mismatch with typed differences). Nothing is read from a credential file; nothing the CLI said is parsed as text.
 *
 * An account with its own directory is described there. The default home is described once, and its status belongs only to the
 * default-home account whose email it reports: another default-home account is not signed in now, and is shown with no live
 * state rather than someone else's. A describe that fails says nothing.
 */
export interface ClaudeAccountsLivePorts {
    readonly accounts: () => readonly AccountRecord[];
    readonly describe: (configDir: string | null) => Promise<ClaudeAccountStatus>;
    /** The default account's directory as a launch uses it (`claudeLaunchConfigDir`): `null`, or Genie's own CLAUDE_CONFIG_DIR. */
    readonly defaultDir: () => string | null;
    /** Record what the CLI reported about who an account is (email, plan). */
    readonly recordIdentity: (id: string, identity: AccountIdentity) => Promise<void>;
    /** Something shown changed: windows re-read the accounts. */
    readonly changed: () => void;
}

const sameEmail = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * WHETHER THE PROVIDER SAYS AN ACCOUNT IS SIGNED IN NOW (Claude Code, and Codex since Tynn #1190), asked fresh for a Switch (the review of #2139): never the popover's
 * last view, which may be seconds old or not read yet. An account with a folder of its own is asked there. The default home
 * holds ONE sign-in: it is a default-home account's when it reports that account's email, or, for the account nobody has
 * named yet, when it is no other default-home account's (the rule the book uses for who signed in, `recordSignedIn`).
 * `null` when Claude Code could not be asked: the caller says so and guesses nothing.
 */
export async function claudeSignedInNow(account: AccountRecord, ports: Pick<ClaudeAccountsLivePorts, 'accounts' | 'defaultDir'> & { readonly describe: (configDir: string | null) => Promise<{ readonly signedIn: boolean; readonly email?: string | null }> }): Promise<boolean | null> {
    try {
        if (account.configDir !== undefined) return (await ports.describe(account.configDir)).signedIn;
        const status = await ports.describe(ports.defaultDir());
        if (!status.signedIn) return false;
        const home = ports.accounts().filter((a) => a.provider === account.provider && a.configDir === undefined);
        const owner = home.find((a) => sameEmail(a.identity.email, status.email)) ?? home.find((a) => a.identity.email === null);
        return owner?.id === account.id;
    } catch {
        return null;
    }
}

/**
 * WHETHER AN ACCOUNT IS SIGNED IN BY THE LAST READ OF ALL OF THEM (Tynn #1160), for what is offered; a Switch asks afresh. The
 * default home holds ONE sign-in, so when it is one default-home account's the others there are signed out. `null`: not known.
 */
export function claudeSignedInByView(account: Pick<AccountRecord, 'id' | 'provider' | 'configDir'>, accounts: readonly Pick<AccountRecord, 'id' | 'provider' | 'configDir'>[], view: Readonly<Record<string, { readonly signedIn: boolean }>>): boolean | null {
    const own = view[account.id];
    if (own) return own.signedIn;
    if (account.configDir !== undefined) return null;
    return accounts.some((a) => a.provider === 'claude' && a.configDir === undefined && view[a.id]?.signedIn === true) ? false : null;
}

/** What an offer of a switch needs of an account: a provider Genie has no view of says nothing of who is signed in. */
export function accountsToOffer(all: readonly AccountRecord[], views: Readonly<Partial<Record<string, Readonly<Record<string, { readonly signedIn: boolean }>>>>>): KnownAccount[] {
    const view = views['claude'] ?? {};
    return all.map((a) => ({ id: a.id, provider: a.provider, label: a.label, ...(a.provider === 'claude' ? { signedIn: claudeSignedInByView(a, all, view) } : {}) }));
}

export interface CodexAccountsLivePorts {
    readonly accounts: () => readonly AccountRecord[];
    /** Codex asked who is signed in, in that folder; `null` is the main one. */
    readonly describe: (configDir: string | null) => Promise<{ readonly signedIn: boolean; readonly email?: string; readonly subscriptionType?: string }>;
    readonly recordIdentity: (id: string, identity: AccountIdentity) => Promise<void>;
    readonly changed: () => void;
}
export async function codexAccountStates(_ports: Omit<CodexAccountsLivePorts, 'changed'>): Promise<Record<string, ClaudeAccountLive>> { return {}; }

export class ClaudeAccountsLive {
    readonly #p: ClaudeAccountsLivePorts;
    #view: Readonly<Record<string, ClaudeAccountLive>> = {};
    #running: Promise<void> | null = null;
    #at = 0;

    constructor(ports: ClaudeAccountsLivePorts) { this.#p = ports; }

    view(): Readonly<Record<string, ClaudeAccountLive>> { return this.#view; }

    /** The view now, and a refresh behind it when it is older than `maxAgeMs`: a window reading the accounts is when to ask again. */
    current(maxAgeMs: number): Readonly<Record<string, ClaudeAccountLive>> {
        this.refreshIfOlder(maxAgeMs);
        return this.#view;
    }

    /** Refresh when the last one is older than `maxAgeMs` (a window opening the popover asks for this). */
    refreshIfOlder(maxAgeMs: number, now = Date.now()): void {
        if (this.#running === null && now - this.#at >= maxAgeMs) void this.refresh();
    }

    /**
     * Read every account's state again. A refresh asked while one is under way READS AGAIN AFTER IT (Tynn #1081): the one under
     * way may have described a folder before what asked (a sign-in that just finished) changed it, and handing that run back
     * showed the old state, told no window and stamped the view fresh. Any number asked meanwhile make ONE more read, and each
     * of them resolves once that read is done.
     */
    refresh(): Promise<void> {
        if (this.#running) {
            // On either outcome of the one under way: a failed read is no reason to skip the one asked for.
            const next = (): Promise<void> => { this.#again = null; return this.refresh(); };
            this.#again ??= this.#running.then(next, next);
            return this.#again;
        }
        this.#running = this.#refresh().finally(() => { this.#running = null; this.#at = Date.now(); });
        return this.#running;
    }

    /** The one read more that refreshes asked while one was under way are waiting for. */
    #again: Promise<void> | null = null;

    async #refresh(): Promise<void> {
        const claude = this.#p.accounts().filter((a) => a.provider === 'claude');
        const next: Record<string, ClaudeAccountLive> = {};
        const tell = async (account: AccountRecord, status: ClaudeAccountStatus, configDir: string | null) => {
            const selection: ClaudeAccountSelection = {
                configDir,
                // What the person chose; a default-home account never chose, so the CLI's own answer is what it expects.
                method: account.method ?? (status.method === 'console' ? 'console' : 'subscription'),
                ...(account.identity.email ? { email: account.identity.email } : {}),
            };
            next[account.id] = claudeLiveOf(status, claudeAccounts.compare(selection, status));
            if (account.configDir !== undefined && status.email && (!sameEmail(status.email, account.identity.email) || (status.subscriptionType ?? null) !== account.identity.plan)) {
                await this.#p.recordIdentity(account.id, { name: null, email: status.email, plan: status.subscriptionType ?? null }).catch(() => undefined);
            }
        };
        await Promise.all(claude.filter((a) => a.configDir !== undefined).map(async (account) => {
            try { await tell(account, await this.#p.describe(account.configDir!), account.configDir!); } catch { /* says nothing */ }
        }));
        const home = claude.filter((a) => a.configDir === undefined);
        if (home.length > 0) {
            const dir = this.#p.defaultDir();
            try {
                const status = await this.#p.describe(dir);
                const owner = home.find((a) => sameEmail(a.identity.email, status.email));
                if (owner) await tell(owner, status, dir);
            } catch { /* says nothing */ }
        }
        const before = JSON.stringify(this.#view);
        this.#view = next;
        if (JSON.stringify(next) !== before) this.#p.changed();
    }
}
