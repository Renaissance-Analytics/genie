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
 * An account connected through the provider's own program (`how: 'tool'`: AWS, Azure) keeps nothing in Genie: that program has it, in a
 * folder of its own for this sign-in (main/deploy-program.ts).
 *
 * ONE ROW FOR ONE ACCOUNT AT THE PROVIDER. Whether it is there already is judged in the same turn that writes it, so two that connect at
 * once make one row and one key. `signIn` tells its sign-ins apart: each connecting gives a new one, and a late answer about the one
 * before says nothing about the one now.
 *
 * NO KEY WITHOUT A ROW. A new account's id is written down before its key is kept; a stop in between is found at the next start, and the
 * key is taken out of the keychain. A FILE THAT IS THERE AND CANNOT BE READ IS NOT AN EMPTY ONE: nothing is written over it, and a row that
 * this Genie does not know stays in it.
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
    /** Which sign-in this is; also the name of its program's folder. */
    readonly signIn: string;
    /** What Genie may do with it, as last read from the provider (deploy-connect.ts). */
    readonly capabilities: readonly CapabilityReading[];
    readonly tooWide: string | null;
    readonly tooWideKnown: boolean;
    readonly workspaces: readonly string[];
    readonly expiresAt: string | null;
}

export interface CloudAccount extends CloudAccountInput {
    readonly status: 'ok' | 'sign-in-again';
    /** Its sign-in works, and is for this other account now: the name of that one. */
    readonly other: string | null;
}

export interface CloudAccountBook {
    list(): CloudAccount[];
    /** Why the list cannot be read just now, or null. Then `list` is empty, and that does not mean that there is none. */
    problem(): string | null;
    /** The sign-ins that rows of the list have, those of rows this Genie does not know too. Null: it cannot be said, so nothing that belongs to a sign-in may be deleted. */
    signIns(): readonly string[] | null;
    /** Those this workspace may use. */
    forWorkspace(workspaceId: string): CloudAccount[];
    /** `kept`: what the keychain is to hold (a key, or a sign-in in the provider's own shape); null for the provider's own program. */
    connect(account: CloudAccountInput, kept: string | null): Promise<{ readonly ok: true; readonly account: CloudAccount; /** What it was before; its `id` and `label` stay, and its workspaces are joined. */ readonly was: CloudAccount | null } | { readonly ok: false; readonly reason: string }>;
    keptFor(id: string): Promise<KeychainRead>;
    /** A renewed sign-in of an account that is connected, in the place of the one it was renewed from, and of no other. */
    keep(id: string, kept: string, was: string | null): Promise<KeychainResult>;
    /** Null: there is no such account. */
    update(id: string, now: Partial<Pick<CloudAccount, 'identity' | 'capabilities' | 'tooWide' | 'tooWideKnown' | 'expiresAt' | 'status' | 'other' | 'workspaces'>>): CloudAccount | null;
    remove(id: string): Promise<{ readonly ok: true; readonly was: CloudAccount | null } | { readonly ok: false; readonly reason: string }>;
    /** Only of the sign-in that was refused, not of one that was connected meanwhile. */
    markSignInAgain(id: string, signIn: string, /** Whom it is for now, when it was not refused but is another account's. */ other?: string): void;
}

const ACCOUNT_ID = /^[A-Za-z0-9._-]{1,64}$/;
const nameOf = (id: string): SecretName => `deploy/${id}`;

/** Only the known fields, so nothing else a caller put on the object (a token) is ever written. */
function row(account: CloudAccountInput, status: CloudAccount['status'], other: string | null = null): CloudAccount {
    return {
        id: account.id,
        provider: account.provider,
        label: account.label,
        identity: { id: account.identity.id, name: account.identity.name },
        how: account.how,
        signIn: account.signIn,
        capabilities: account.capabilities.map((c) => ({ capability: c.capability, access: c.access, needs: [...c.needs] })),
        tooWide: account.tooWide,
        tooWideKnown: account.tooWideKnown,
        workspaces: [...account.workspaces],
        expiresAt: account.expiresAt,
        status,
        other: status === 'ok' ? null : other,
    };
}

const HOWS: ReadonlySet<unknown> = new Set<ConnectHow>(['browser', 'tool', 'key']), ACCESS: ReadonlySet<unknown> = new Set<CapabilityReading['access']>(['allowed', 'denied', 'unknown']);
const texts = (value: unknown): value is readonly string[] => Array.isArray(value) && value.every((x) => typeof x === 'string');

/** A row as this Genie writes them. Anything else in the file is no account: what it may do is never guessed. */
function isRow(value: unknown): value is CloudAccount {
    const a = value as Partial<CloudAccount> | null;
    return a !== null && typeof a === 'object' && typeof a.id === 'string' && ACCOUNT_ID.test(a.id) && typeof a.provider === 'string' && typeof a.label === 'string'
        && typeof a.identity?.id === 'string' && typeof a.identity.name === 'string' && HOWS.has(a.how) && typeof a.signIn === 'string' && texts(a.workspaces)
        && (a.tooWide === null || typeof a.tooWide === 'string') && typeof a.tooWideKnown === 'boolean' && (a.expiresAt === null || typeof a.expiresAt === 'string')
        && Array.isArray(a.capabilities) && a.capabilities.every((c) => EVERY_CAPABILITY.includes(c?.capability) && ACCESS.has(c.access) && texts(c.needs));
}

interface Read { readonly ok: true; readonly accounts: readonly CloudAccount[]; /** Rows this Genie does not know, as they were. */ readonly others: readonly unknown[]; /** Ids whose key may be in the keychain without a row. */ readonly connecting: readonly string[] }
type State = Read | { readonly ok: false; readonly reason: string };

export const NOT_THERE = 'This account is not connected any more. Connect it again if you need it.';
const ONLY_KEYCHAIN = 'Genie keeps cloud sign-ins only in the OS keychain';

export function cloudAccountBook(file: string, keychain: Pick<Keychain, 'get' | 'set' | 'delete'>): CloudAccountBook {
    const unreadable = { ok: false, reason: `Genie could not read its list of cloud accounts, so it changed nothing. Try again. If it stays so, this file is damaged: ${file}` } as const;
    const state = (): State => {
        let text: string;
        try { text = readFileSync(file, 'utf8'); } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { ok: true, accounts: [], others: [], connecting: [] }; return unreadable; }
        try {
            const { accounts, connecting } = JSON.parse(text) as { accounts?: unknown; connecting?: unknown };
            if (!Array.isArray(accounts)) return unreadable;
            return {
                ok: true, accounts: accounts.filter(isRow).map((a) => row(a, a.status === 'sign-in-again' ? 'sign-in-again' : 'ok', typeof a.other === 'string' ? a.other : null)), others: accounts.filter((a) => !isRow(a)),
                connecting: texts(connecting) ? connecting.filter((id) => ACCOUNT_ID.test(id)) : [],
            };
        } catch { return unreadable; }
    };
    const read = (): readonly CloudAccount[] => { const now = state(); return now.ok ? now.accounts : []; };
    const write = ({ accounts, others, connecting }: Omit<Read, 'ok'>): void => {
        mkdirSync(dirname(file), { recursive: true });
        const fresh = `${file}.tmp`;
        writeFileSync(fresh, JSON.stringify({ accounts: [...accounts, ...others], ...(connecting.length > 0 ? { connecting } : {}) }, null, 2), { mode: 0o600 });
        renameOverSync(fresh, file);
    };
    /** In its place in the list, so that nothing moves for the person. */
    const put = (now: Read, account: CloudAccount): void => write({
        ...now, connecting: now.connecting.filter((id) => id !== account.id),
        accounts: now.accounts.some((a) => a.id === account.id) ? now.accounts.map((a) => (a.id === account.id ? account : a)) : [...now.accounts, account],
    });
    const update: CloudAccountBook['update'] = (id, change) => {
        const now = state(), found = now.ok ? now.accounts.find((a) => a.id === id) : undefined;
        if (!now.ok || !found) return null;
        const next = row({ ...found, ...change }, change.status ?? found.status, change.other === undefined ? found.other : change.other);
        put(now, next);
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

    /** The key of an account that never got its row: Genie was stopped in between. */
    const dropKey = async (id: string): Promise<void> => {
        const gone = await keychain.delete(nameOf(id)), now = state();
        if (gone.ok && now.ok) write({ ...now, connecting: now.connecting.filter((x) => x !== id) });
    };
    void inTurn(async () => {
        const now = state();
        if (!now.ok) return;
        for (const id of now.connecting) if (!now.accounts.some((a) => a.id === id)) await dropKey(id);
    }).catch(() => undefined);

    return {
        list: () => [...read()],
        problem: () => { const now = state(); return now.ok ? null : now.reason; },
        signIns: () => {
            const now = state();
            if (!now.ok) return null;
            const all = [...now.accounts, ...now.others].map((a) => (a as { signIn?: unknown } | null)?.signIn);
            return texts(all) ? all : null;
        },
        forWorkspace: (workspaceId) => read().filter((a) => a.workspaces.includes(workspaceId)),
        connect: (account, kept) => inTurn(async () => {
            if (!ACCOUNT_ID.test(account.id)) return { ok: false, reason: 'A cloud account id is 1 to 64 letters, digits, dots, dashes or underscores.' };
            const before = state();
            if (!before.ok) return before;
            const was = before.accounts.find((a) => a.provider === account.provider && a.identity.id === account.identity.id) ?? null, id = was?.id ?? account.id;
            if (account.how === 'tool') {
                if (kept !== null) return { ok: false, reason: 'An account connected through a program of the provider keeps nothing in Genie.' };
                // It had a key before, which is not needed any more.
                if (was && was.how !== 'tool') { const gone = await keychain.delete(nameOf(id)); if (!gone.ok) return gone; }
            } else {
                if (!kept) return { ok: false, reason: 'This account needs its key or its sign-in.' };
                const there = await keychain.get(nameOf(id));
                if (there.kind === 'unavailable') return { ok: false, reason: `The account was not connected. ${ONLY_KEYCHAIN}, and it did not answer: ${there.reason}` };
                const noted = state();
                if (!noted.ok) return noted;
                if (!was) write({ ...noted, connecting: [...noted.connecting.filter((x) => x !== id), id] });
                const done = await keepIn(id, kept);
                if (!done.ok) { if (!was) await dropKey(id); return { ok: false, reason: `The account was not connected. ${done.reason}` }; }
            }
            // Read again: the person may have given it to another workspace while the keychain was at work.
            const now = state();
            if (!now.ok) return now;
            const held = now.accounts.find((a) => a.id === id), next = row({ ...account, id, label: held?.label ?? account.label, workspaces: [...new Set([...(held?.workspaces ?? []), ...account.workspaces])] }, 'ok');
            put(now, next);
            return { ok: true, account: next, was };
        }),
        keptFor: (id) => keychain.get(nameOf(id)),
        keep: (id, kept, was) => inTurn(async () => {
            if (!read().some((a) => a.id === id && a.how !== 'tool')) return { ok: false, reason: NOT_THERE };
            const now = await keychain.get(nameOf(id));
            if (now.kind === 'unavailable') return { ok: false, reason: now.reason };
            return now.kind === 'value' && now.value === was ? keepIn(id, kept) : { ok: false, reason: 'This account was connected again meanwhile. Try again.' };
        }),
        update,
        remove: (id) => inTurn(async () => {
            const before = state();
            if (!before.ok) return before;
            const was = before.accounts.find((a) => a.id === id);
            if (!was) return { ok: true, was: null };
            if (was.how !== 'tool') {
                const removed = await keychain.delete(nameOf(id));
                if (!removed.ok) return removed;
            }
            const now = state();
            if (!now.ok) return now;
            write({ ...now, accounts: now.accounts.filter((a) => a.id !== id) });
            return { ok: true, was };
        }),
        markSignInAgain: (id, signIn, other) => { if (read().some((a) => a.id === id && a.signIn === signIn)) update(id, { status: 'sign-in-again', other: other ?? null }); },
    };
}
