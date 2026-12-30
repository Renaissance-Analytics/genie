import { claudeAccounts, type ClaudeAccountSelection, type ClaudeAccountStatus } from '@particle-academy/prism-acp';
import { accountPayment, type PaymentFacts } from '../core/account-payment.js';
import { withoutSignIn, type AccountIdentity, type AccountRecord } from '../core/accounts.js';
import { claudeLiveOf, isClaudeLoginMethod, type ClaudeAccountLive } from '../core/claude-accounts.js';
import { claudePlanName, MAX_UNSURE, planName, type ClaudePlanFacts } from '../core/plan-name.js';
import { StillThere } from '../core/cli-readings.js';
import { signedOutLive } from '../core/refused-sign-ins.js';
import type { KnownAccount } from '../core/switch-offer.js';
import { homeOtherAccount, nobodySignedIn, USAGE_FAILURE, type UsageFailure } from '../core/usage-failure.js';

/**
 * EACH CLAUDE ACCOUNT'S LIVE STATE (Tynn #1011), asked of Claude Code itself with prism-acp's `describe` (`claude auth status
 * --json` in that directory, credentials withheld) and compared with what the person chose (`compare`: ready, signed out, or a
 * mismatch with typed differences). Nothing is read from a credential file; nothing the CLI said is parsed as text.
 *
 * An account with its own directory is described there. The default home is described once, and its status belongs only to the
 * default-home account whose email it reports: another default-home account is shown as elsewhere (Tynn #1325), with nothing of
 * someone else's state; nobody signed in there is signed out for each of them. A describe that fails says nothing.
 */
export interface ClaudeAccountsLivePorts {
    readonly accounts: () => readonly AccountRecord[];
    readonly describe: (configDir: string | null) => Promise<ClaudeAccountStatus & ClaudePlanFacts>;
    /** The default account's directory as a launch uses it (`claudeLaunchConfigDir`): `null`, or Genie's own CLAUDE_CONFIG_DIR. */
    readonly defaultDir: () => string | null;
    /** Record what the CLI reported about who an account is (email, plan). */
    readonly recordIdentity: (id: string, identity: AccountIdentity) => Promise<void>;
    /** Something shown changed: windows re-read the accounts. */
    readonly changed: () => void;
    readonly signedOut?: SignedOutBook;
}

const sameEmail = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/**
 * WHOSE THE MAIN CODEX HOME'S SIGN-IN IS: the account with its email, else the one nobody has named yet. A sign-in that names nobody (an
 * API key) is that of the home's one account; with more of them it is `unknown`, and nobody is guessed. `null`: somebody else's.
 */
function codexHomeOwner(home: readonly AccountRecord[], status: CodexStatus): AccountRecord | null | 'unknown' {
    if (!status.signedIn) return null;
    const unnamed = home.find((a) => a.identity.email === null);
    if (status.email) return home.find((a) => sameEmail(a.identity.email, status.email)) ?? unnamed ?? null;
    return home.length === 1 ? home[0]! : 'unknown';
}

/**
 * WHETHER THE PROVIDER SAYS AN ACCOUNT IS SIGNED IN NOW (Claude Code, and Codex since Tynn #1190), asked fresh for a Switch (the review of #2139): never the popover's
 * last view, which may be seconds old or not read yet. An account with a folder of its own is asked there. The default home
 * holds ONE sign-in: it is a default-home account's when it reports that account's email, or, for the account nobody has
 * named yet, when it is no other default-home account's (the rule the book uses for who signed in, `recordSignedIn`).
 * `null` when Claude Code could not be asked: the caller says so and guesses nothing.
 */
export async function claudeSignedInNow(account: AccountRecord, ports: WhoIsSignedIn): Promise<boolean | null> {
    const whose = await whoseSignIn(account, ports);
    return whose === null ? null : whose === 'its';
}

interface SaysWho { readonly signedIn: boolean; readonly email?: string | null }
/** `heard`: what was answered there, for the badges (Tynn #1579). */
type WhoIsSignedIn<S extends SaysWho = SaysWho> = Pick<ClaudeAccountsLivePorts, 'accounts' | 'defaultDir'> & { readonly describe: (configDir: string | null) => Promise<S>; readonly heard?: (configDir: string | null, status: S) => Promise<void> };

/** The sign-in where this account is asked: its own, nobody's, or another account's (only the default home has those). `null`: not known. */
async function whoseSignIn<S extends SaysWho>(account: AccountRecord, ports: WhoIsSignedIn<S>): Promise<'its' | 'nobody' | 'other' | null> {
    try {
        const dir = account.configDir ?? ports.defaultDir(), status = await ports.describe(dir);
        await ports.heard?.(dir, status).catch(() => undefined);
        if (!status.signedIn) return 'nobody';
        if (account.configDir !== undefined) return 'its';
        const home = ports.accounts().filter((a) => a.provider === account.provider && a.configDir === undefined);
        const owner = account.provider === 'codex' ? codexHomeOwner(home, status) : home.find((a) => sameEmail(a.identity.email, status.email)) ?? home.find((a) => a.identity.email === null);
        return owner === 'unknown' ? null : owner?.id === account.id ? 'its' : 'other';
    } catch {
        return null;
    }
}

/**
 * Why an account's usage cannot be read here now, asked of its provider's CLI afresh; `null`: it can. Nobody signed in to the default home
 * is signed out, for every account of it: only somebody else's sign-in there is "on another account" (Tynn #1325).
 */
export async function usageReadRefusal<S extends SaysWho>(account: AccountRecord, ports: WhoIsSignedIn<S>): Promise<UsageFailure | null> {
    const cli = account.provider === 'codex' ? 'Codex' : 'Claude Code';
    const whose = await whoseSignIn(account, ports);
    // Codex in an account's own folder says itself what is wrong (Tynn #1190): it is asked first for the badge, which a read that works puts right (Tynn #1591).
    if (whose === 'its' || (whose === null && account.provider === 'codex' && account.configDir !== undefined)) return null;
    if (whose === null) return { code: USAGE_FAILURE.whoUnknown, detail: `${cli} could not be asked who is signed in` };
    return whose === 'other'
        ? homeOtherAccount(account.provider)
        : nobodySignedIn(account.provider);
}

/**
 * WHETHER AN ACCOUNT IS SIGNED IN BY THE LAST READ OF ALL OF THEM (Tynn #1160), for what is offered; a Switch asks afresh. The
 * default home holds ONE sign-in, so when it is one default-home account's the others there are signed out. `null`: not known.
 */
export function claudeSignedInByView(account: Pick<AccountRecord, 'id' | 'provider' | 'configDir'>, accounts: readonly Pick<AccountRecord, 'id' | 'provider' | 'configDir'>[], view: Readonly<Record<string, { readonly signedIn: boolean }>>): boolean | null {
    const own = view[account.id];
    if (own) return own.signedIn;
    if (account.configDir !== undefined) return null;
    return accounts.some((a) => a.provider === account.provider && a.configDir === undefined && view[a.id]?.signedIn === true) ? false : null;
}

/** How old the last answer of a folder may be when that folder is not free to ask again: a reading asks as it begins, and is over sooner than this. */
export const SAID_LATELY_MS = 120_000;

export interface WhoPorts<T> {
    readonly ask: (dir: string | null) => Promise<T>;
    /** A turn in that folder; it fails as `StillThere` when none came in `waitMs`. */
    readonly turn: (dir: string | null, ask: () => Promise<T>, waitMs: number) => Promise<T>;
    readonly log: (line: string) => void;
}

/**
 * WHO IS SIGNED IN IN A FOLDER, ASKED IN TURN (Tynn #1378), and what was said last. The person's Switch waits a moment for a reading there
 * to leave; when it stays, nothing is run beside it: the reading asked the same question as it began, and that answer counts.
 */
export class WhoSignedIn<T> {
    readonly #p: WhoPorts<T>;
    readonly #said = new Map<string | null, { readonly status: T; readonly at: number }>();
    /** Counts the sign-ins and sign-outs: an answer from before one says nothing after it. */
    #changes = 0;

    constructor(ports: WhoPorts<T>) { this.#p = ports; }

    /** Asked by what has its turn there already. */
    async ask(dir: string | null): Promise<T> {
        const changes = this.#changes, status = await this.#p.ask(dir);
        if (changes === this.#changes) this.#said.set(dir, { status, at: Date.now() });
        return status;
    }

    inTurn(dir: string | null, waitMs = Infinity): Promise<T> { return this.#p.turn(dir, () => this.ask(dir), waitMs); }

    /** For the person's own press. Fails when the folder is not free and nothing was said there lately. */
    async soon(dir: string | null, waitMs: number): Promise<T> {
        try { return await this.inTurn(dir, waitMs); } catch (error) {
            const said = error instanceof StillThere ? this.#said.get(dir) : undefined;
            if (said === undefined || Date.now() - said.at > SAID_LATELY_MS) throw error;
            this.#p.log(`accounts: a folder was not free in ${waitMs / 1000} s; who is signed in there is what was said ${Math.round((Date.now() - said.at) / 1000)} s ago`);
            return said.status;
        }
    }

    /** Somebody signs in or out: what was said before is over. */
    forget(): void { this.#changes += 1; this.#said.clear(); }
}

/** What an offer of a switch needs of each account: only one the last read says is signed in is offered (Tynn #1160; Codex, issue #860), and paid by a subscription (Tynn #1205). */
export function accountsToOffer(all: readonly AccountRecord[], views: Readonly<Partial<Record<string, Readonly<Record<string, NonNullable<PaymentFacts['live']> & { readonly signedIn: boolean }>>>>>): KnownAccount[] {
    return all.map((a) => ({ id: a.id, provider: a.provider, label: a.label, signedIn: claudeSignedInByView(a, all, views[a.provider] ?? {}), payment: accountPayment({ live: views[a.provider]?.[a.id], plan: a.identity.plan, method: a.method }), ...(a.identity.email === null && a.configDir === undefined && views[a.provider]?.[a.id] === undefined ? { nobody: true as const } : {}) }));
}

/** The accounts whose last read ended in signed out, and what a look at them says of that (Tynn #1325). */
export interface SignedOutBook {
    readonly mark: () => number;
    readonly told: (id: string, signedIn: boolean, since: number) => void;
    readonly elsewhere: (id: string, since: number) => void;
    readonly replaced: (id: string, since: number) => void;
    readonly over: (view: Readonly<Record<string, ClaudeAccountLive>>, ids: readonly string[]) => Readonly<Record<string, ClaudeAccountLive>>;
}

/** What a read of every account of one provider says, kept and read again (the class below); `read` never rejects for one account. */
abstract class AccountsLive {
    /** `since`: when it began, for the book of signed-out ones. */
    protected abstract read(since: number, only?: string): Promise<Record<string, ClaudeAccountLive>>;
    /** Whether that account can be asked about without the others: it has a folder of its own. */
    protected alone(_id: string): boolean { return false; }
    protected abstract ids(): readonly string[];
    readonly #out: SignedOutBook | undefined;
    readonly #changed: () => void;
    #view: Readonly<Record<string, ClaudeAccountLive>> = {};
    #running: Promise<void> | null = null;
    #at = 0;

    constructor(changed: () => void, out?: SignedOutBook) { this.#changed = changed; this.#out = out; }

    /** One whose read ended in signed out is signed out here too, whatever the last look said (Tynn #1325). */
    view(): Readonly<Record<string, ClaudeAccountLive>> { return this.#out ? this.#out.over(this.#view, this.ids()) : this.#view; }

    /** The view now, and a refresh behind it when it is older than `maxAgeMs`: a window reading the accounts is when to ask again. */
    current(maxAgeMs: number): Readonly<Record<string, ClaudeAccountLive>> {
        this.refreshIfOlder(maxAgeMs);
        return this.view();
    }

    /** Refresh when the last one is older than `maxAgeMs` (a window opening the popover asks for this). */
    refreshIfOlder(maxAgeMs: number, now = Date.now()): void {
        if (this.#running === null && now - this.#at >= maxAgeMs) void this.refresh();
    }

    /**
     * The view, read again first unless that was done in the last `maxAgeMs` (0: always). What it costs is said before a switch (Tynn
     * #1205), which waits `waitMs` at most and then goes by the last look (Tynn #1378).
     */
    async upToDate(maxAgeMs: number, now = Date.now(), waitMs = Infinity): Promise<Readonly<Record<string, ClaudeAccountLive>>> {
        if (this.#running !== null || now - this.#at >= maxAgeMs) {
            const read = this.refresh();
            let late: ReturnType<typeof setTimeout> | undefined;
            if (waitMs === Infinity) await read;
            else try { await Promise.race([read, new Promise<void>((go) => { late = setTimeout(go, waitMs); })]); } finally { clearTimeout(late); }
        }
        return this.view();
    }

    /** One account's state, asked now: its own folder alone where it has one, so a switch does not wait for every account's. */
    async nowOf(id: string): Promise<ClaudeAccountLive | undefined> {
        if (this.#running !== null || !this.alone(id)) return (await this.upToDate(0))[id];
        const since = this.#out?.mark() ?? 0;
        const live = (await this.read(since, id))[id];
        if (live) {
            const same = JSON.stringify(live) === JSON.stringify(this.#view[id]);
            this.#view = { ...this.#view, [id]: live };
            this.#out?.told(id, live.signedIn, since);
            if (!same) this.#changed();
        }
        return this.view()[id];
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

    /** When somebody else's question was answered for an account: a look begun before that is older. */
    readonly #heardAt = new Map<string, number>();
    #clock = 0;

    /**
     * What a usage read was told of who is signed in, by the question it asks anyway (Tynn #1579): the read worked, and the badge went on
     * saying "On another account now" until the next look.
     */
    protected take(next: Readonly<Record<string, ClaudeAccountLive>>, since: number): void {
        this.#clock += 1;
        for (const id of Object.keys(next)) this.#heardAt.set(id, this.#clock);
        this.#show({ ...this.#view, ...next }, next, since);
    }

    async #refresh(): Promise<void> {
        const since = this.#out?.mark() ?? 0, began = this.#clock;
        const seen = await this.read(since), kept = this.#view;
        const next = Object.fromEntries(Object.entries(seen).map(([id, live]) => [id, (this.#heardAt.get(id) ?? 0) > began ? kept[id] ?? live : live]));
        this.#show(next, next, since);
    }

    #show(view: Readonly<Record<string, ClaudeAccountLive>>, next: Readonly<Record<string, ClaudeAccountLive>>, since: number): void {
        const before = JSON.stringify(this.#view);
        this.#view = view;
        for (const [id, live] of Object.entries(next)) { if (live.elsewhere) this.#out?.elsewhere(id, since); else this.#out?.told(id, live.signedIn, since); }
        if (JSON.stringify(view) !== before) this.#changed();
    }
}

export class ClaudeAccountsLive extends AccountsLive {
    readonly #p: ClaudeAccountsLivePorts;

    constructor(ports: ClaudeAccountsLivePorts) { super(ports.changed, ports.signedOut); this.#p = ports; }
    protected ids(): readonly string[] { return this.#p.accounts().filter((a) => a.provider === 'claude').map((a) => a.id); }

    protected override alone(id: string): boolean { return this.#p.accounts().some((a) => a.id === id && a.provider === 'claude' && a.configDir !== undefined); }

    protected async read(since: number, only?: string): Promise<Record<string, ClaudeAccountLive>> {
        // Nobody signs in to Claude on a cloud account (Tynn #752) or with an API key (Tynn #1452): Claude Code has nothing to say of it.
        const claude = this.#p.accounts().filter((a) => a.provider === 'claude' && !withoutSignIn(a));
        const next: Record<string, ClaudeAccountLive> = {};
        // One after another (Tynn #1378): each is a start of Claude Code in an account's folder.
        for (const account of claude) {
            if (account.configDir === undefined || (only !== undefined && account.id !== only)) continue;
            try { await this.#tell(next, account, await this.#p.describe(account.configDir), account.configDir); } catch { /* says nothing */ }
        }
        const home = only === undefined ? claude.filter((a) => a.configDir === undefined) : [];
        if (home.length > 0) {
            const dir = this.#p.defaultDir();
            try { await this.#home(next, home, await this.#p.describe(dir), dir, since); } catch { /* says nothing */ }
        }
        return next;
    }

    /** What Claude Code answered of that folder, to a usage read. */
    async heard(configDir: string | null, status: ClaudeAccountStatus & ClaudePlanFacts): Promise<void> {
        const since = this.#p.signedOut?.mark() ?? 0, next: Record<string, ClaudeAccountLive> = {};
        const claude = this.#p.accounts().filter((a) => a.provider === 'claude' && !withoutSignIn(a)), own = claude.find((a) => a.configDir !== undefined && a.configDir === configDir);
        if (own) await this.#tell(next, own, status, configDir);
        // Of a folder that is nobody's here any more (its account was forgotten while it was asked) it says nothing of the main one (Tynn #1579).
        else if (configDir === this.#p.defaultDir()) await this.#home(next, claude.filter((a) => a.configDir === undefined), status, configDir, since);
        else return;
        this.take(next, since);
    }

    async #tell(next: Record<string, ClaudeAccountLive>, account: AccountRecord, status: ClaudeAccountStatus & ClaudePlanFacts, configDir: string | null): Promise<void> {
        const selection: ClaudeAccountSelection = {
            configDir,
            // What the person chose; a default-home account never chose, so the CLI's own answer is what it expects.
            method: isClaudeLoginMethod(account.method) ? account.method : (status.method === 'console' ? 'console' : 'subscription'),
            ...(account.identity.email ? { email: account.identity.email } : {}),
        };
        next[account.id] = claudeLiveOf(status, claudeAccounts.compare(selection, status));
        // An older name is corrected here, with no new sign-in (Tynn #1236). A check that cannot tell Max from Ultra leaves what an
        // earlier one could, by its present name: the person is the same, and the plan is still one of the two.
        const had = account.identity.plan, told = claudePlanName(status), earlier = planName(had);
        const same = sameEmail(status.email, account.identity.email);
        const plan = same && told === MAX_UNSURE && (earlier === 'Ultra' || earlier === 'Max') ? earlier : told;
        if (status.email && !(same && plan === had)) await this.#p.recordIdentity(account.id, { name: same ? account.identity.name : null, email: status.email, plan }).catch(() => undefined);
    }

    /** The main folder, which holds one sign-in for every account of it. */
    async #home(next: Record<string, ClaudeAccountLive>, home: readonly AccountRecord[], status: ClaudeAccountStatus & ClaudePlanFacts, dir: string | null, since: number): Promise<void> {
        const owner = home.find((a) => sameEmail(a.identity.email, status.email));
        if (owner) await this.#tell(next, owner, status, dir);
        // Nobody at all: every account of the main folder is signed out (Tynn #1325). One nobody has named yet never was signed in.
        if (!status.signedIn) for (const a of home) { this.#p.signedOut?.told(a.id, false, since); if (a.identity.email !== null) await this.#tell(next, a, status, dir); }
        // Somebody else: each account it is not says so; of one nobody has named yet, what was said before is over.
        else for (const a of home) if (a !== owner) { if (a.identity.email !== null) next[a.id] = signedOutLive(undefined, true); else this.#p.signedOut?.replaced(a.id, since); }
    }
}

export interface CodexAccountsLivePorts {
    readonly accounts: () => readonly AccountRecord[];
    /** Codex asked who is signed in, in that folder; `null` is the main one. */
    readonly describe: (configDir: string | null) => Promise<CodexStatus>;
    /** The main home, as a usage read names it. */
    readonly defaultDir: () => string | null;
    readonly recordIdentity: (id: string, identity: AccountIdentity) => Promise<void>;
    readonly changed: () => void;
    readonly signedOut?: SignedOutBook;
}
interface CodexStatus { readonly signedIn: boolean; readonly email?: string | null; readonly subscriptionType?: string }

/** Codex says no more than this: nothing of who pays, an organization or when a sign-in ends. */
const codexLive = (status: CodexStatus): ClaudeAccountLive => ({
    signedIn: status.signedIn, method: status.signedIn ? 'other' : 'none', billing: 'unknown', email: status.email ?? null, org: null, plan: status.subscriptionType ?? null,
    loginExpiresAt: null, directoryMatched: true, check: { state: status.signedIn ? 'ready' : 'signedOut', differences: [] },
});

/** The main home, which holds one sign-in for every account of it; nothing when it cannot be told whose it is. */
function codexHomeStates(home: readonly AccountRecord[], status: CodexStatus): Record<string, ClaudeAccountLive> {
    const owner = codexHomeOwner(home, status);
    return owner === 'unknown' ? {} : Object.fromEntries(home.map((a) => [a.id, a.id === owner?.id ? codexLive(status) : signedOutLive(undefined, status.signedIn)]));
}

/** The one account of a folder of its own; who it is is written down where Codex says more or other than was known. */
async function codexOwnState(account: AccountRecord, status: CodexStatus, ports: Pick<CodexAccountsLivePorts, 'recordIdentity'>): Promise<ClaudeAccountLive> {
    if (status.email && (!sameEmail(status.email, account.identity.email) || (status.subscriptionType ?? null) !== account.identity.plan)) {
        await ports.recordIdentity(account.id, { name: null, email: status.email, plan: status.subscriptionType ?? null }).catch(() => undefined);
    }
    return codexLive(status);
}

/**
 * EACH CODEX ACCOUNT'S STATE (Tynn #1190), asked of Codex in its own folder, and once in the main home. That one holds ONE sign-in, so
 * every other account listed there from an earlier switch IS signed out and says so, with Sign in as its one action.
 */
export async function codexAccountStates(ports: Omit<CodexAccountsLivePorts, 'changed' | 'signedOut' | 'defaultDir'>): Promise<Record<string, ClaudeAccountLive>> {
    const codex = ports.accounts().filter((a) => a.provider === 'codex');
    const next: Record<string, ClaudeAccountLive> = {};
    const home = codex.filter((a) => a.configDir === undefined);
    await Promise.all([
        ...codex.filter((a) => a.configDir !== undefined).map(async (account) => {
            try {
                const status = await ports.describe(account.configDir!);
                next[account.id] = await codexOwnState(account, status, ports);
            } catch { /* says nothing */ }
        }),
        (async () => {
            if (home.length === 0) return;
            try {
                Object.assign(next, codexHomeStates(home, await ports.describe(null)));
            } catch { /* says nothing */ }
        })(),
    ]);
    return next;
}

export class CodexAccountsLive extends AccountsLive {
    readonly #p: CodexAccountsLivePorts;
    constructor(ports: CodexAccountsLivePorts) { super(ports.changed, ports.signedOut); this.#p = ports; }
    protected ids(): readonly string[] { return this.#p.accounts().filter((a) => a.provider === 'codex').map((a) => a.id); }
    protected read(): Promise<Record<string, ClaudeAccountLive>> { return codexAccountStates(this.#p); }

    /** What Codex answered of that folder, to a usage read; of one that is nobody's here any more it says nothing. */
    async heard(dir: string | null, status: CodexStatus): Promise<void> {
        const since = this.#p.signedOut?.mark() ?? 0, codex = this.#p.accounts().filter((a) => a.provider === 'codex'), own = codex.find((a) => a.configDir !== undefined && a.configDir === dir);
        if (own) this.take({ [own.id]: await codexOwnState(own, status, this.#p) }, since);
        else if (dir === this.#p.defaultDir()) this.take(codexHomeStates(codex.filter((a) => a.configDir === undefined), status), since);
    }
}
