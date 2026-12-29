import { randomBytes } from 'node:crypto';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { ACP_PROVIDERS, isAcpProvider, type AcpProvider } from '../core/engine.js';
import { accountIdentityOf, accountLabel, accountLabelOf, legacyAccountId, unknownAccountIdentity, withoutSignIn, type AccountIdentity, type AccountRecord } from '../core/accounts.js';
import { forgetRefusal } from '../core/account-settings.js';
import { isClaudeLoginMethod } from '../core/claude-accounts.js';
import { cloudPlaceOf, type CloudPlace } from '../core/cloud-accounts.js';
import { CHAT_FOLDERS, joinChats, type ChatProvider } from './agent-chats.js';
import { prepareAccountDir, setAsideIn, syncCleanupPeriod, type PreparedAccountDir } from './claude-account-dirs.js';
import { type LinkFolder, prepareCodexAccountDir, removeCodexAccountDir, trustFolderInCodexAccount } from './codex-account-dirs.js';
import { runtimeDir } from './paths.js';
import { readJson, writeJsonAtomic } from './store.js';

export interface AccountsOptions {
    readonly root: string;
    readonly legacyHomes: Readonly<Record<AcpProvider, string>>;
    readonly now?: () => string;
    readonly mintId?: () => string;
    /** The ONE session store every Claude account directory links its history to (Tynn #1011): the default home's `projects`. */
    readonly sharedSessionStore?: string;
    /** How a Codex account's folder is linked to the main one's; the system's own way when absent. */
    readonly linkFolder?: LinkFolder;
}

const MANAGED_ID = /^account_[0-9a-f]{32}$/;
/** `active` names the ONE account each provider runs on; absent (or a provider missing from it) = the legacy account. */
type Book = { version: 1; accounts: readonly AccountRecord[]; active?: Readonly<Partial<Record<AcpProvider, string>>> };
type Parsed = { accounts: AccountRecord[]; active: Partial<Record<AcpProvider, string>> };
const detached = (account: AccountRecord): AccountRecord => ({ ...account, identity: { ...account.identity } });

function parseBook(value: unknown): Parsed {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid account book');
    const book = value as Record<string, unknown>;
    if (book.version !== 1 || !Array.isArray(book.accounts)) throw new Error('Invalid account book version or accounts');
    const seen = new Set<string>();
    const accounts = book.accounts.map((raw: unknown): AccountRecord => {
        if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new Error('Invalid account record');
        const a = raw as Record<string, unknown>;
        if (!isAcpProvider(a.provider as string) || typeof a.id !== 'string' || seen.has(a.id) || typeof a.legacy !== 'boolean' ||
            typeof a.label !== 'string' || typeof a.labelEdited !== 'boolean' || typeof a.home !== 'string' || !isAbsolute(a.home) ||
            typeof a.createdAt !== 'string' || !Number.isFinite(Date.parse(a.createdAt))) throw new Error('Invalid account record');
        const provider = a.provider as AcpProvider;
        if (a.legacy ? a.id !== legacyAccountId(provider) : !MANAGED_ID.test(a.id)) throw new Error('Invalid account id');
        seen.add(a.id);
        // A Claude account of its own (Tynn #1011): an absolute directory and the method chosen, both or neither. A Codex one
        // (Tynn #1190) has the directory and no method.
        const own = a.configDir !== undefined || a.method !== undefined;
        if (own && (a.legacy || typeof a.configDir !== 'string' || !isAbsolute(a.configDir) || (provider === 'claude' ? !isClaudeLoginMethod(a.method) : a.method !== undefined))) throw new Error('Invalid account directory');
        return { id: a.id, provider, label: accountLabelOf(a.label), labelEdited: a.labelEdited, home: a.home, legacy: a.legacy,
            identity: accountIdentityOf(a.identity), createdAt: a.createdAt,
            ...(own ? { configDir: a.configDir as string, ...(provider === 'claude' ? { method: a.method as 'subscription' | 'console' } : {}) } : {}) };
    });
    for (const provider of ACP_PROVIDERS) if (!seen.has(legacyAccountId(provider))) throw new Error('Invalid account book: missing legacy default');
    const active: Partial<Record<AcpProvider, string>> = {};
    if (book.active !== undefined) {
        if (typeof book.active !== 'object' || book.active === null || Array.isArray(book.active)) throw new Error('Invalid active accounts');
        for (const [provider, id] of Object.entries(book.active as Record<string, unknown>)) {
            if (!isAcpProvider(provider) || typeof id !== 'string' || !accounts.some(a => a.id === id && a.provider === provider)) throw new Error('Invalid active account');
            active[provider] = id;
        }
    }
    return { accounts, active };
}

/**
 * THE ACCOUNTS ON SOMEBODY'S CLOUD, AND THOSE WITH AN API KEY (Tynn #1452), HAVE A FILE OF THEIR OWN (Tynn #752). No key is in it: that is in
 * the computer's keychain (account-keys.ts). A Genie from before them refuses a book with an account it does not
 * know, and does not start: after a step back to it, it reads its own book, on the account that was active before. One of these it cannot
 * read is kept as it is, and is no account here.
 */
interface CloudBook { readonly version: 1; readonly accounts: readonly unknown[]; readonly active: string | null }
function parseCloudBook(value: unknown): { accounts: AccountRecord[]; others: unknown[]; active: string | null } {
    const book = value as Partial<CloudBook> | null;
    if (typeof book !== 'object' || book === null || book.version !== 1 || !Array.isArray(book.accounts)) throw new Error('Invalid cloud account book');
    const accounts: AccountRecord[] = [], others: unknown[] = [];
    for (const raw of book.accounts as unknown[]) {
        const a = (raw ?? {}) as Record<string, unknown>;
        const cloud = cloudPlaceOf(a.cloud), keyed = a.method === 'key' && a.cloud === undefined;
        if ((cloud === null && !keyed) || a.provider !== 'claude' || typeof a.id !== 'string' || !MANAGED_ID.test(a.id) || accounts.some((other) => other.id === a.id) || typeof a.label !== 'string' ||
            typeof a.home !== 'string' || !isAbsolute(a.home) || typeof a.configDir !== 'string' || !isAbsolute(a.configDir) || typeof a.createdAt !== 'string') { others.push(raw); continue; }
        accounts.push({ id: a.id, provider: 'claude', label: accountLabelOf(a.label), labelEdited: true, home: a.home, legacy: false, identity: unknownAccountIdentity(), createdAt: a.createdAt,
            configDir: a.configDir, ...(cloud === null ? { method: 'key' as const } : { method: 'cloud' as const, cloud }) });
    }
    return { accounts, others, active: accounts.some((a) => a.id === book.active) ? book.active! : null };
}

/** A single host owns this book. Every mutation is serialized, durable BEFORE it becomes visible, and rejects on failure.
 * Every account is a reference to the provider's one normal home (Tynn #753): nothing here creates, traverses or provisions a
 * provider home. An account folder an earlier build made is left exactly as it is.
 */
export class AccountsHost {
    readonly #options: AccountsOptions;
    readonly #file: string;
    #accounts: readonly AccountRecord[];
    #active: Readonly<Partial<Record<AcpProvider, string>>>;
    /** Claude's active account of those every Genie knows: what the book names while a cloud one is active. */
    #under: string | undefined;
    /** Kept in the cloud accounts' file, and not understood here. `null`: that file was never written. */
    #others: readonly unknown[] | null = null;
    #tail: Promise<unknown> = Promise.resolve();

    private constructor(options: AccountsOptions, accounts: readonly AccountRecord[], active: Readonly<Partial<Record<AcpProvider, string>>> = {}) {
        this.#options = options; this.#accounts = accounts; this.#active = active;
        this.#file = join(runtimeDir(options.root), 'accounts.json');
        this.#under = active.claude;
    }

    static async open(options: AccountsOptions): Promise<AccountsHost> {
        if (!isAbsolute(options.root)) throw new Error('Account root must be absolute');
        const root = resolve(options.root);
        const at = join(runtimeDir(root), 'accounts.json');
        const missing = Symbol('missing account book');
        const stored = await readJson<unknown>(at, missing);
        if (stored !== missing) {
            const parsed = parseBook(stored);
            const host = new AccountsHost({ ...options, root }, parsed.accounts, parsed.active);
            const onCloud = await readJson<unknown>(host.#cloudFile, missing);
            if (onCloud !== missing) {
                const cloud = parseCloudBook(onCloud);
                host.#others = cloud.others;
                host.#accounts = [...parsed.accounts, ...cloud.accounts.filter((a) => !parsed.accounts.some((known) => known.id === a.id))];
                if (cloud.active !== null) host.#active = { ...parsed.active, claude: cloud.active };
            }
            return host;
        }
        const createdAt = (options.now ?? (() => new Date().toISOString()))();
        const accounts = ACP_PROVIDERS.map((provider): AccountRecord => {
            const home = options.legacyHomes[provider];
            if (!isAbsolute(home)) throw new Error('Legacy account home must be absolute');
            return { id: legacyAccountId(provider), provider, label: accountLabel(null, 1), labelEdited: false, home,
                legacy: true, identity: unknownAccountIdentity(), createdAt };
        });
        const host = new AccountsHost({ ...options, root }, accounts);
        await host.#write(accounts, {});
        return host;
    }

    list(): readonly AccountRecord[] { return this.#accounts.map(detached); }
    get(id: string): AccountRecord | null { const a = this.#accounts.find(a => a.id === id); return a ? detached(a) : null; }
    /**
     * THE ACCOUNT EVERY AGENT OF THE PROVIDER RUNS ON (Tynn #751; the owner: "the logged in account is the active account
     * on the host machine. All agents use the logged in account"). One per provider; the legacy account until another is chosen.
     */
    activeFor(provider: AcpProvider): AccountRecord {
        return this.get(this.#active[provider] ?? legacyAccountId(provider)) ?? this.get(legacyAccountId(provider))!;
    }

    /** Choose the provider's active account: durable BEFORE it is visible; an unknown account, or another provider's, is refused. */
    setActive(provider: AcpProvider, id: string): Promise<void> {
        return this.#queue(async () => {
            if (!isAcpProvider(provider)) throw new Error('Invalid account provider');
            const account = this.#accounts.find(a => a.id === id);
            if (!account) throw new Error('Unknown account');
            if (account.provider !== provider) throw new Error('That account belongs to another provider');
            const next = { ...this.#active, [provider]: id };
            await this.#write(this.#accounts, next); this.#active = next;
        });
    }

    /**
     * A KNOWN ACCOUNT (Tynn #753). It has no folder of its own: every account of a provider runs in the provider's ONE normal
     * home, so its `home` is that reference and nothing is created on disk.
     */
    add(input: { provider: AcpProvider; label?: string }): Promise<AccountRecord> {
        return this.#queue(async () => {
            const account = this.#newAccount(input.provider, input.label, null);
            const next = [...this.#accounts, account];
            await this.#write(next, this.#active); this.#accounts = next;
            return detached(account);
        });
    }

    /**
     * A CLAUDE ACCOUNT OF ITS OWN (Tynn #1011): a configuration directory under Genie's data, made now with its session history
     * linked to the one shared store (claude-account-dirs.ts), and the method the person chose. Nothing is signed in yet: the
     * person signs in with Claude Code's own login in a terminal they see. No credential is written, read or kept here.
     */
    addClaude(input: { method: 'subscription' | 'console'; label?: string }): Promise<AccountRecord> {
        return this.#queue(async () => {
            if (!isClaudeLoginMethod(input.method)) throw new Error('Invalid sign-in method');
            const base = this.#newAccount('claude', input.label, null);
            const configDir = resolve(this.#options.root, 'accounts', 'claude', base.id);
            const prepared = prepareAccountDir(configDir, this.#sharedStore());
            if (!prepared.ok) throw new Error(prepared.reason);
            syncCleanupPeriod(configDir, this.#options.legacyHomes.claude);
            const account: AccountRecord = { ...base, configDir, method: input.method };
            const next = [...this.#accounts, account];
            await this.#write(next, this.#active); this.#accounts = next;
            return detached(account);
        });
    }

    /** A CLAUDE ACCOUNT ON SOMEBODY'S CLOUD (Tynn #752): a folder of its own as every added one, and the names of the place. It is not made active. */
    addCloud(input: { label: string; place: CloudPlace }): Promise<AccountRecord> {
        return this.#queue(async () => {
            const cloud = cloudPlaceOf(input.place);
            if (cloud === null) throw new Error('Those are not the names of a place Genie knows.');
            const base = this.#newAccount('claude', input.label, null);
            const configDir = resolve(this.#options.root, 'accounts', 'claude', base.id);
            const prepared = prepareAccountDir(configDir, this.#sharedStore());
            if (!prepared.ok) throw new Error(prepared.reason);
            syncCleanupPeriod(configDir, this.#options.legacyHomes.claude);
            const account: AccountRecord = { ...base, configDir, method: 'cloud', cloud };
            const next = [...this.#accounts, account];
            await this.#write(next, this.#active); this.#accounts = next;
            return detached(account);
        });
    }

    /**
     * A CLAUDE ACCOUNT WITH AN API KEY (Tynn #1452): a folder of its own as every added one. `keep` puts its key in the keychain and comes first;
     * it throws when it could not, and then there is no account. It is not made active, and nothing here ever has the key.
     */
    addKey(input: { label: string; keep: (id: string) => Promise<void> }): Promise<AccountRecord> {
        return this.#queue(async () => {
            const base = this.#newAccount('claude', input.label, null);
            await input.keep(base.id);
            const configDir = resolve(this.#options.root, 'accounts', 'claude', base.id);
            const prepared = prepareAccountDir(configDir, this.#sharedStore());
            if (!prepared.ok) throw new Error(prepared.reason);
            syncCleanupPeriod(configDir, this.#options.legacyHomes.claude);
            const account: AccountRecord = { ...base, configDir, method: 'key' };
            const next = [...this.#accounts, account];
            await this.#write(next, this.#active); this.#accounts = next;
            return detached(account);
        });
    }

    /**
     * A CODEX ACCOUNT OF ITS OWN (Tynn #1190): a CODEX_HOME under Genie's data, its conversations linked to the main home's
     * (codex-account-dirs.ts). When they cannot be linked no account is added. Nothing is signed in yet.
     */
    addCodex(input: { label?: string } = {}): Promise<AccountRecord> {
        return this.#queue(async () => {
            const base = this.#newAccount('codex', input.label, null);
            const configDir = resolve(this.#options.root, 'accounts', 'codex', base.id);
            const prepared = prepareCodexAccountDir(configDir, this.#options.legacyHomes.codex, this.#options.linkFolder);
            try {
                if (!prepared.ok) throw new Error(prepared.reason);
                const account: AccountRecord = { ...base, configDir };
                const next = [...this.#accounts, account];
                await this.#write(next, this.#active); this.#accounts = next;
                return detached(account);
            } catch (error) {
                // A folder that belongs to no account would keep its link to the main account's conversations: taken back.
                const removed = await removeCodexAccountDir(configDir, dirname(configDir));
                if (removed.ok) throw error;
                throw new Error(`${error instanceof Error ? error.message : String(error)} The folder made for it is still there: ${removed.reason}`);
            }
        });
    }

    /**
     * ONE ACCOUNT'S FOLDER JOINED TO THE MACHINE'S CHATS AGAIN (Tynn #1244), by `prepareClaudeDir` and `prepareCodexDir` when
     * nothing runs in it: what is in the way of the link is set aside whole. One that cannot be is left, and says so as before.
     */
    #join(provider: ChatProvider, configDir: string): void {
        const home = this.#options.legacyHomes[provider];
        const stores = provider === 'claude' ? { projects: this.#sharedStore() } : Object.fromEntries(CHAT_FOLDERS.codex.map((name) => [name, join(home, name)]));
        try { joinChats(configDir, resolve(this.#options.root, 'accounts', provider), stores); } catch { /* the caller's own look says what is wrong */ }
    }

    /** The machine's chats of a provider, and every other folder an agent's chat may have been left in (Tynn #1244, agent-chats.ts). */
    chatPlaces(provider: ChatProvider): { readonly store: string; readonly others: readonly string[] } {
        const name = CHAT_FOLDERS[provider][0]!;
        const dirs = this.#accounts.flatMap((a) => (a.provider === provider && a.configDir !== undefined ? [a.configDir] : []));
        return {
            store: provider === 'claude' ? this.#sharedStore() : join(this.#options.legacyHomes.codex, name),
            others: dirs.flatMap((dir) => [join(dir, name), ...setAsideIn(dir, name)]),
        };
    }

    /** One Codex account's folder made ready again, before a sign-in runs in it: as `prepareClaudeDir`, and as strict. `free`: nothing runs in it. */
    prepareCodexDir(configDir: string, free = false): PreparedAccountDir {
        if (!this.#accounts.some((a) => a.provider === 'codex' && a.configDir === configDir)) {
            return { ok: false, code: 'unknown', reason: 'That is not the folder of an account Genie knows, so Genie leaves it as it is.' };
        }
        if (free) this.#join('codex', configDir);
        return prepareCodexAccountDir(configDir, this.#options.legacyHomes.codex);
    }

    /** A workspace trusted in Genie, trusted in one Codex account too: only in the folder of an account in this book, never the main one. */
    trustInCodexDir(configDir: string, folder: string): 'written' | 'there' | 'left' {
        if (!this.#accounts.some((a) => a.provider === 'codex' && a.configDir === configDir)) return 'left';
        return trustFolderInCodexAccount(configDir, this.#options.legacyHomes.codex, folder);
    }

    /** At the host's start: every Codex account's conversations are still the main home's. Returns what could not be made ready. */
    syncCodexDirs(): string[] {
        return this.#accounts.flatMap((a) => {
            if (a.provider !== 'codex' || a.configDir === undefined) return [];
            const prepared = this.prepareCodexDir(a.configDir, true);
            return prepared.ok ? [] : [`${a.label}: ${prepared.reason}`];
        });
    }

    /**
     * KEEP EVERY DIRECTORY GENIE MADE IN STEP (at the host's start): its history still shared, and its `cleanupPeriodDays` the
     * default account's, so no account prunes the shared store sooner than the default does. Nothing runs yet, so one that leads
     * anywhere else is joined again (Tynn #1244).
     */
    syncClaudeDirs(): void {
        // At the host's start only, before any sign-in can be running in one of them.
        for (const a of this.#accounts) if (a.provider === 'claude' && a.configDir !== undefined) this.prepareClaudeDir(a.configDir, true);
    }

    /**
     * ONE ACCOUNT'S DIRECTORY MADE READY AGAIN: before a sign-in runs in it (the review of #2139), so a folder whose removal
     * stopped half-way has its link to the machine's chats back. Only the directory of an account in this book; anything else is
     * refused and nothing is made. Never throws: a refusal comes back in words. `free`: nothing runs in it.
     */
    prepareClaudeDir(configDir: string, free = false): PreparedAccountDir {
        if (!this.#accounts.some((a) => a.provider === 'claude' && a.configDir === configDir)) {
            return { ok: false, code: 'unknown', reason: 'That is not the folder of an account Genie knows, so Genie leaves it as it is.' };
        }
        try {
            if (free) this.#join('claude', configDir);
            const prepared = prepareAccountDir(configDir, this.#sharedStore());
            // Its cleanup period follows the default account's either way (a directory that is not there is left alone).
            try { syncCleanupPeriod(configDir, this.#options.legacyHomes.claude); } catch { /* left as it is */ }
            return prepared;
        } catch (error) {
            return { ok: false, code: 'unknown', reason: `The folder for this account could not be made ready: ${error instanceof Error ? error.message : String(error)}` };
        }
    }

    /** The one store every Claude account directory shares: the default home's own `projects`. */
    #sharedStore(): string {
        return this.#options.sharedSessionStore ?? join(this.#options.legacyHomes.claude, 'projects');
    }

    /**
     * THE ACCOUNT SIGNED IN TO THE PROVIDER'S ONE HOME NOW (Tynn #753): matched by email to a known account, which becomes the
     * provider's active one; a new email becomes a new known account (labelled by its email until renamed). A placeholder that
     * has never been told who it is (the legacy account on a fresh book) is the account that was in use, so it takes the first
     * email. An identity with no email says nothing about who is signed in and changes nothing. Usage is attributed to the
     * active account from here on; no agent is touched.
     */
    recordSignedIn(provider: AcpProvider, identity: AccountIdentity): Promise<AccountRecord | null> {
        return this.#queue(async () => {
            if (!isAcpProvider(provider)) throw new Error('Invalid account provider');
            const reported = accountIdentityOf(identity);
            const email = reported.email?.toLowerCase() ?? null;
            if (email === null) return null;
            // Only the accounts that live in the provider's ONE default home: one with its own directory (Tynn #1011) is chosen,
            // never taken over by whoever signs in to the default home, even with the same email.
            const mine = this.#accounts.filter(a => a.provider === provider && a.configDir === undefined);
            const match = mine.find(a => a.identity.email?.toLowerCase() === email) ?? mine.find(a => a.identity.email === null);
            let accounts: readonly AccountRecord[];
            let account: AccountRecord;
            if (match) {
                const ordinal = mine.findIndex(a => a.id === match.id) + 1;
                const kept = { ...reported, email: match.identity.email ?? reported.email };
                account = { ...detached(match), identity: kept, label: match.labelEdited ? match.label : accountLabel(kept.email, ordinal) };
                accounts = this.#accounts.map(a => a.id === match.id ? account : a);
            } else {
                account = this.#newAccount(provider, undefined, reported);
                accounts = [...this.#accounts, account];
            }
            // An account with a folder of its own was CHOSEN, perhaps while this was being read: who is in the main home is recorded, not switched to.
            const active = this.activeFor(provider).configDir !== undefined ? this.#active : { ...this.#active, [provider]: account.id };
            await this.#write(accounts, active); this.#accounts = accounts; this.#active = active;
            return detached(account);
        });
    }

    #newAccount(provider: AcpProvider, label: string | undefined, identity: AccountIdentity | null): AccountRecord {
        if (!isAcpProvider(provider)) throw new Error('Invalid account provider');
        const id = (this.#options.mintId ?? (() => `account_${randomBytes(16).toString('hex')}`))();
        if (!MANAGED_ID.test(id) || this.get(id)) throw new Error('Invalid or occupied account id');
        const ordinal = this.#accounts.filter(a => a.provider === provider).length + 1;
        return { id, provider, label: label === undefined ? accountLabel(identity?.email ?? null, ordinal) : accountLabelOf(label),
            labelEdited: label !== undefined, home: this.#options.legacyHomes[provider], legacy: false,
            identity: identity ?? unknownAccountIdentity(), createdAt: (this.#options.now ?? (() => new Date().toISOString()))() };
    }

    /**
     * FORGET A KNOWN ACCOUNT (Tynn #484). The account signed in now is refused, and says so: every agent of its provider uses
     * it. Another is removed from the book. The provider's first account (the book's placeholder, which the book always keeps)
     * is reset to an unnamed placeholder instead, so the next account signed in that Genie does not know takes its place.
     * Nothing on disk but the book changes; no credential is touched.
     */
    forget(id: string): Promise<void> {
        return this.#queue(async () => {
            const account = this.#accounts.find((a) => a.id === id);
            if (!account) throw new Error('Unknown account');
            const refused = forgetRefusal({ label: account.label, active: this.activeFor(account.provider).id === id, ...(account.method ? { method: account.method } : {}) });
            if (refused) throw new Error(refused);
            const ordinal = this.#accounts.filter((a) => a.provider === account.provider).findIndex((a) => a.id === id) + 1;
            const next = account.legacy
                ? this.#accounts.map((a) => a.id === id ? { ...detached(a), identity: unknownAccountIdentity(), label: accountLabel(null, ordinal), labelEdited: false } : a)
                : this.#accounts.filter((a) => a.id !== id);
            await this.#write(next, this.#active); this.#accounts = next;
        });
    }

    rename(id: string, label: string): Promise<void> {
        return this.#update(id, a => ({ ...a, label: accountLabelOf(label), labelEdited: true }));
    }

    /** S4's status adapter is the only producer; this method performs no provider or credential I/O. */
    recordIdentity(id: string, identity: AccountIdentity): Promise<void> {
        return this.#update(id, a => {
            const reported = accountIdentityOf(identity);
            return { ...a, identity: reported, label: a.labelEdited ? a.label : accountLabel(reported.email, this.#accounts.filter(x => x.provider === a.provider).findIndex(x => x.id === id) + 1) };
        });
    }

    #update(id: string, update: (a: AccountRecord) => AccountRecord): Promise<void> {
        return this.#queue(async () => {
            if (!this.get(id)) throw new Error('Unknown account');
            const next = this.#accounts.map(a => a.id === id ? update(detached(a)) : a);
            await this.#write(next, this.#active); this.#accounts = next;
        });
    }

    #queue<T>(run: () => Promise<T>): Promise<T> {
        const next = this.#tail.catch(() => undefined).then(run);
        this.#tail = next;
        return next;
    }

    get #cloudFile(): string { return join(runtimeDir(this.#options.root), 'claude-cloud-accounts.json'); }

    async #write(accounts: readonly AccountRecord[], active: Readonly<Partial<Record<AcpProvider, string>>>): Promise<void> {
        const onCloud = accounts.filter(withoutSignIn), known = accounts.filter((a) => !withoutSignIn(a));
        const chosen = onCloud.find((a) => a.id === active.claude);
        const { claude: _claude, ...rest } = active;
        // Under a cloud account the book goes on naming the one from before; if that one has gone, none.
        const under = chosen ? known.find((a) => a.id === this.#under)?.id : active.claude;
        const said = { ...rest, ...(under !== undefined ? { claude: under } : {}) };
        const book: Book = { version: 1, accounts: known, ...(Object.keys(said).length > 0 ? { active: said } : {}) };
        await writeJsonAtomic(this.#file, book);
        this.#under = under;
        if (onCloud.length === 0 && this.#others === null) return;
        this.#others ??= [];
        const cloudBook: CloudBook = { version: 1, accounts: [...onCloud.map(({ identity: _who, labelEdited: _edited, legacy: _legacy, method, ...kept }) => (method === 'key' ? { ...kept, method } : kept)), ...this.#others], active: chosen?.id ?? null };
        await writeJsonAtomic(this.#cloudFile, cloudBook);
    }
}
