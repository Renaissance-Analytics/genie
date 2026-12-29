import { keyProblem, rememberKey, type AccountKeyState, type KeepKeyResult } from '../core/account-key.js';
import type { AccountRecord } from '../core/accounts.js';
import type { Keychain, SecretName } from './keychain.js';

/**
 * THE API KEYS OF CLAUDE ACCOUNTS (Tynn #1452): each in the computer's keychain under its account's id, and nowhere else. A start reads its
 * key again and gets it as a function, so what is written down of the start has no key in it. What stopped a read is said in Genie's own
 * words: the keychain's may name anything.
 */
export type KeyForLaunch = { readonly ok: true; readonly key: () => string } | { readonly ok: false; readonly reason: string };

export interface AccountKeysPorts {
    readonly secrets: Pick<Keychain, 'get' | 'set' | 'delete'>;
    /** `file`: this machine keeps its secrets in files of Genie's own (GENIE_SECRET_BACKEND), and no key goes into one. */
    readonly backend: 'os' | 'file';
    /** The account written to the book once `keep` has its key kept (AccountsHost.addKey). */
    readonly add: (label: string, keep: (id: string) => Promise<void>) => Promise<AccountRecord>;
    readonly get: (id: string) => AccountRecord | null;
    /** What is known of a key changed. */
    readonly changed: () => void;
}

const nameOf = (id: string): SecretName => `account/key/${id}`;
const NO_KEYCHAIN = 'Genie keeps API keys only in the keychain of a computer, and this one keeps its secrets another way.';
const NO_ANSWER = 'The keychain of this computer is locked or did not answer';
/** On the account's row, which says its name already. */
const LOCKED: AccountKeyState = { state: 'locked', reason: `${NO_ANSWER}, so Genie cannot read the key. Agents on this account do not start until you unlock it. Genie does not switch to another account.` };
const MISSING: AccountKeyState = { state: 'missing', reason: 'The key of this account is no longer in the keychain. Agents on it do not start until you put one in.' };
const REFUSED: AccountKeyState = { state: 'refused', reason: 'Anthropic refused this key. It may have been deleted or switched off in the Claude Console.' };
const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class AccountKeys {
    readonly #p: AccountKeysPorts;
    /** What the last read of each found. */
    readonly #read = new Map<string, AccountKeyState>();
    /** The accounts whose key was read, or is known to be gone: nothing an agent repeats of one goes by unseen. */
    readonly #known = new Set<string>();
    #looking: Promise<void> | null = null;
    #lookAgain = false;
    readonly #refused = new Set<string>();
    /** When the key an account has now was kept: what a turn begun before says is about another one. */
    readonly #keptAt = new Map<string, number>();

    constructor(ports: AccountKeysPorts) { this.#p = ports; }

    /** A new account with that key: kept first, and deleted again when the account could not be written. */
    async add(label: string, typed: string): Promise<KeepKeyResult> {
        const key = typed.trim(), problem = this.#p.backend === 'os' ? keyProblem(key) : NO_KEYCHAIN;
        if (problem !== null) return { ok: false, reason: problem };
        let kept: string | null = null, noAnswer = false;
        try {
            const { id } = await this.#p.add(label, async (account) => {
                rememberKey(key);
                if (!(await this.#p.secrets.set(nameOf(account), key)).ok) { noAnswer = true; throw new Error(NO_ANSWER); }
                kept = account;
                this.#nowKept(account);
            });
            this.#p.changed();
            return { ok: true, id };
        } catch (error) {
            if (noAnswer) return { ok: false, reason: `${NO_ANSWER}, so the key was not saved and no account was added. Unlock it, then press Add account again.` };
            const left = kept !== null && !(await this.drop(kept)).ok;
            return { ok: false, reason: `The account could not be added: ${words(error)}${left ? ' Its key is still in the keychain, under the name Genie.' : ''}` };
        }
    }

    /** Another key for an account that has one. Agents that run keep the one they started with. */
    async replace(id: string, typed: string): Promise<KeepKeyResult> {
        const key = typed.trim(), account = this.#p.get(id);
        if (account?.method !== 'key') return { ok: false, reason: 'That account does not work with an API key.' };
        const problem = this.#p.backend === 'os' ? keyProblem(key) : NO_KEYCHAIN;
        if (problem !== null) return { ok: false, reason: problem };
        rememberKey(key);
        if (!(await this.#p.secrets.set(nameOf(id), key)).ok) {
            this.#found(id, LOCKED);
            return { ok: false, reason: `${NO_ANSWER}, so the new key was not saved. Unlock it, then try again.` };
        }
        // Removed in another window meanwhile: no key stays behind for an account that is gone.
        if (this.#p.get(id) === null) { await this.drop(id); return { ok: false, reason: 'That account was removed.' }; }
        this.#nowKept(id);
        this.#p.changed();
        return { ok: true, id };
    }

    /** The key for one start of that account, read now. */
    async forLaunch(account: Pick<AccountRecord, 'id' | 'label'>): Promise<KeyForLaunch> {
        if (this.#p.backend !== 'os') return { ok: false, reason: NO_KEYCHAIN };
        const read = await this.#p.secrets.get(nameOf(account.id));
        if (read.kind === 'value') {
            const { value } = read;
            rememberKey(value);
            this.#found(account.id, { state: 'kept' });
            return { ok: true, key: () => value };
        }
        const locked = read.kind === 'unavailable';
        this.#found(account.id, locked ? LOCKED : MISSING);
        return { ok: false, reason: locked ? `Genie cannot read the key of ${account.label}: the keychain of this computer is locked or did not answer. Unlock it, then try again.`
            : `The key of ${account.label} is no longer in the keychain of this computer. Use Replace key in Settings, Providers.` };
    }

    /** What is known of its key, with the keychain asked now. */
    async state(account: Pick<AccountRecord, 'id' | 'label'>): Promise<AccountKeyState> {
        const read = await this.forLaunch(account);
        return this.#stateOf(account.id) ?? (read.ok ? { state: 'kept' } : { state: 'locked', reason: read.reason });
    }

    /**
     * Every such account's key read once, so that none is repeated from an old chat, and the accounts say what is wrong. One look at a time:
     * a read can be what tells that the keychain answers, and that asks for a look. Then those that were not read are read once more.
     */
    look(accounts: readonly AccountRecord[]): Promise<void> {
        if (this.#looking !== null) { this.#lookAgain = true; return this.#looking; }
        const read = async (some: readonly AccountRecord[]): Promise<void> => { for (const account of some) if (account.method === 'key') await this.forLaunch(account); };
        this.#lookAgain = false;
        this.#looking = (async () => {
            await read(accounts);
            if (this.#lookAgain) await read(accounts.filter((a) => !this.#known.has(a.id)));
        })().finally(() => { this.#looking = null; });
        return this.#looking;
    }

    /** Whether the key of each of them is known, or known to be gone. */
    allRead(accounts: readonly AccountRecord[]): boolean {
        return accounts.every((a) => a.method !== 'key' || this.#known.has(a.id));
    }

    /** A turn on that account, in a run begun at `sinceMs`, ended signed out or was answered. */
    turned(account: Pick<AccountRecord, 'id' | 'method'>, signedIn: boolean, sinceMs: number): void {
        if (account.method !== 'key' || sinceMs < (this.#keptAt.get(account.id) ?? 0) || signedIn !== this.#refused.has(account.id)) return;
        if (signedIn) this.#refused.delete(account.id); else this.#refused.add(account.id);
        this.#p.changed();
    }

    /** Its key deleted. Refused, in words, when the keychain does not answer: one left behind would be seen by nobody. */
    async drop(id: string): Promise<{ readonly ok: true } | { readonly ok: false; readonly reason: string }> {
        if (!(await this.#p.secrets.delete(nameOf(id))).ok) return { ok: false, reason: `${NO_ANSWER}, so the key was not deleted and the account stays. Unlock it, then try again.` };
        this.#read.delete(id); this.#known.delete(id); this.#refused.delete(id); this.#keptAt.delete(id);
        return { ok: true };
    }

    states(): Readonly<Record<string, AccountKeyState>> {
        return Object.fromEntries([...this.#read.keys()].map((id) => [id, this.#stateOf(id)!]));
    }

    #stateOf(id: string): AccountKeyState | undefined {
        const read = this.#read.get(id);
        return read?.state === 'kept' && this.#refused.has(id) ? REFUSED : read;
    }
    #nowKept(id: string): void {
        this.#read.set(id, { state: 'kept' }); this.#known.add(id); this.#refused.delete(id); this.#keptAt.set(id, Date.now());
    }
    #found(id: string, now: AccountKeyState): void {
        const was = this.#read.get(id)?.state;
        this.#read.set(id, now);
        if (now.state !== 'locked') this.#known.add(id);
        if (was !== now.state) this.#p.changed();
    }
}
