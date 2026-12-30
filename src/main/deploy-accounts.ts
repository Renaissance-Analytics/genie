import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { EVERY_CAPABILITY, type AccountIdentity, type CapabilityReading, type ConnectHow } from '../core/deploy-account.js';
import type { Keychain, KeychainRead, KeychainResult, SecretName } from './keychain.js';
import type { CloudProvider } from './deploy-plan.js';

/**
 * DEPLOYMENT: THE CLOUD ACCOUNT BOOK (Tynn #871; spec .ai/plans/specs/deployment.md §3, decision D2).
 *
 * SEVERAL ACCOUNTS PER PROVIDER AT ONCE (D2). Unlike Claude accounts, a cloud account is a billing boundary: a deploy target
 * is bound to the account it lives in, and accounts are not interchangeable.
 *
 * THE TOKEN GOES ONLY TO THE OS KEYCHAIN (src/main/keychain.ts) as `deploy/<accountId>`, written and read back. The file
 * says who each account is and what it may do (provider, label, identity read from the provider, scopes, expiry, status) and
 * NEVER holds the token: only the known fields are copied into a row, so a token riding on an extra key is dropped. With no
 * keychain, connecting is refused and nothing is written (fail closed, never plain text).
 *
 * An account connected through the provider's own program (`how: 'tool'`: AWS, Azure) keeps nothing in Genie: that program has it.
 *
 * THE PERSON SAYS WHICH WORKSPACES MAY USE IT (spec part 7). `forWorkspace` is what a workspace, its agents too, gets to see.
 *
 * REMOVE removes Genie's copy only; revoking the token at the provider is a separate approval item. A locked keychain on
 * remove keeps the row, because the secret is still there. A 401/403 marks the account "sign in again", never deleted.
 */

export interface CloudAccountInput {
    readonly id: string;
    readonly provider: CloudProvider;
    readonly label: string;
    readonly identity: AccountIdentity;
    readonly how: ConnectHow;
    /** What Genie may do with it, as last read from the provider (deploy-connect.ts). */
    readonly capabilities: readonly CapabilityReading[];
    readonly tooWide: string | null;
    readonly tooWideKnown: boolean;
    readonly workspaces: readonly string[];
    readonly expiresAt: string | null;
}

export interface CloudAccount extends CloudAccountInput {
    readonly status: 'ok' | 'sign-in-again';
}

export interface CloudAccountBook {
    list(): CloudAccount[];
    /** Those this workspace may use. */
    forWorkspace(workspaceId: string): CloudAccount[];
    /** `kept`: what the keychain is to hold (a key, or a sign-in in the provider's own shape); null for the provider's own program. */
    connect(account: CloudAccountInput, kept: string | null): Promise<KeychainResult>;
    keptFor(id: string): Promise<KeychainRead>;
    /** A renewed sign-in of an account that is connected, in the place of the one it was renewed from, and of no other. */
    keep(id: string, kept: string, was: string | null): Promise<KeychainResult>;
    /** Null: there is no such account. */
    update(id: string, now: Partial<Pick<CloudAccount, 'identity' | 'capabilities' | 'tooWide' | 'tooWideKnown' | 'expiresAt' | 'status' | 'workspaces'>>): CloudAccount | null;
    remove(id: string): Promise<KeychainResult>;
    markSignInAgain(id: string): void;
}

const ACCOUNT_ID = /^[A-Za-z0-9._-]{1,64}$/;
const nameOf = (id: string): SecretName => `deploy/${id}`;

/** Only the known fields, so nothing else a caller put on the object (a token) is ever written. */
function row(account: CloudAccountInput, status: CloudAccount['status']): CloudAccount {
    return {
        id: account.id,
        provider: account.provider,
        label: account.label,
        identity: { id: account.identity.id, name: account.identity.name },
        how: account.how,
        capabilities: account.capabilities.map((c) => ({ capability: c.capability, access: c.access, needs: [...c.needs] })),
        tooWide: account.tooWide,
        tooWideKnown: account.tooWideKnown,
        workspaces: [...account.workspaces],
        expiresAt: account.expiresAt,
        status,
    };
}

const HOWS: ReadonlySet<unknown> = new Set<ConnectHow>(['browser', 'tool', 'key']), ACCESS: ReadonlySet<unknown> = new Set<CapabilityReading['access']>(['allowed', 'denied', 'unknown']);
const texts = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((x) => typeof x === 'string');

/** A row as this Genie writes them. Anything else in the file is no account: what it may do is never guessed. */
function isRow(value: unknown): value is CloudAccount {
    const a = value as Partial<CloudAccount> | null;
    return a !== null && typeof a === 'object' && typeof a.id === 'string' && ACCOUNT_ID.test(a.id) && typeof a.provider === 'string' && typeof a.label === 'string'
        && typeof a.identity?.id === 'string' && typeof a.identity.name === 'string' && HOWS.has(a.how) && texts(a.workspaces)
        && (a.tooWide === null || typeof a.tooWide === 'string') && typeof a.tooWideKnown === 'boolean' && (a.expiresAt === null || typeof a.expiresAt === 'string')
        && Array.isArray(a.capabilities) && a.capabilities.every((c) => EVERY_CAPABILITY.includes(c?.capability) && ACCESS.has(c.access) && texts(c.needs));
}

const ONLY_KEYCHAIN = 'Genie keeps cloud sign-ins only in the OS keychain';

export function cloudAccountBook(file: string, keychain: Pick<Keychain, 'get' | 'set' | 'delete'>): CloudAccountBook {
    const read = (): CloudAccount[] => {
        try {
            const parsed = JSON.parse(readFileSync(file, 'utf8')) as { accounts?: unknown };
            return Array.isArray(parsed.accounts) ? parsed.accounts.filter(isRow).map((a) => row(a, a.status === 'sign-in-again' ? 'sign-in-again' : 'ok')) : [];
        } catch {
            return [];
        }
    };
    const write = (accounts: readonly CloudAccount[]): void => {
        mkdirSync(dirname(file), { recursive: true });
        const fresh = `${file}.tmp`;
        writeFileSync(fresh, JSON.stringify({ accounts }, null, 2), { mode: 0o600 });
        renameOverSync(fresh, file);
    };
    /** In its place in the list, so that nothing moves for the person. */
    const upsert = (account: CloudAccount): void => { const all = read(); write(all.some((a) => a.id === account.id) ? all.map((a) => (a.id === account.id ? account : a)) : [...all, account]); };
    const update: CloudAccountBook['update'] = (id, now) => {
        const found = read().find((a) => a.id === id);
        if (!found) return null;
        const next = row({ ...found, ...now }, now.status ?? found.status);
        upsert(next);
        return next;
    };
    /** Written, and read back: what the keychain did not keep is not used. */
    const keepIn = async (id: string, kept: string): Promise<KeychainResult> => {
        const written = await keychain.set(nameOf(id), kept);
        if (!written.ok) return { ok: false, reason: `${ONLY_KEYCHAIN}, and it did not keep this one: ${written.reason}` };
        const back = await keychain.get(nameOf(id));
        return back.kind === 'value' && back.value === kept ? { ok: true } : { ok: false, reason: `${ONLY_KEYCHAIN}, and it did not read this one back${back.kind === 'unavailable' ? `: ${back.reason}` : '.'}` };
    };

    /** One change at a time: a renewed sign-in would else be written over the one the person connected while it was looked at. */
    let last: Promise<unknown> = Promise.resolve();
    const inTurn = <T>(change: () => Promise<T>): Promise<T> => { const mine = last.then(change); last = mine.catch(() => undefined); return mine; };

    return {
        list: read,
        forWorkspace: (workspaceId) => read().filter((a) => a.workspaces.includes(workspaceId)),
        connect: (account, kept) => inTurn(async () => {
            if (!ACCOUNT_ID.test(account.id)) return { ok: false, reason: 'A cloud account id is 1 to 64 letters, digits, dots, dashes or underscores.' };
            if (account.how === 'tool') {
                if (kept !== null) return { ok: false, reason: 'An account connected through the provider\'s own program keeps nothing in Genie.' };
                // It had a key before, which is not needed any more.
                if (read().some((a) => a.id === account.id && a.how !== 'tool')) { const gone = await keychain.delete(nameOf(account.id)); if (!gone.ok) return gone; }
                upsert(row(account, 'ok'));
                return { ok: true };
            }
            if (!kept) return { ok: false, reason: 'This account needs its key or its sign-in.' };
            const done = await keepIn(account.id, kept);
            if (!done.ok) return { ok: false, reason: `The account was not connected. ${done.reason}` };
            upsert(row(account, 'ok'));
            return { ok: true };
        }),
        keptFor: (id) => keychain.get(nameOf(id)),
        keep: (id, kept, was) => inTurn(async () => {
            if (!read().some((a) => a.id === id && a.how !== 'tool')) return { ok: false, reason: 'There is no such cloud account.' };
            const now = await keychain.get(nameOf(id));
            if (now.kind === 'unavailable') return { ok: false, reason: now.reason };
            return now.kind === 'value' && now.value === was ? keepIn(id, kept) : { ok: false, reason: 'This account was connected again meanwhile.' };
        }),
        update,
        remove: (id) => inTurn(async () => {
            const found = read().find((a) => a.id === id);
            if (!found) return { ok: true };
            if (found.how !== 'tool') {
                const removed = await keychain.delete(nameOf(id));
                if (!removed.ok) return removed;
            }
            write(read().filter((a) => a.id !== id));
            return { ok: true };
        }),
        markSignInAgain: (id) => { update(id, { status: 'sign-in-again' }); },
    };
}
