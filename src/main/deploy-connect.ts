import { randomUUID } from 'node:crypto';
import type { CloudAccount, CloudAccountBook } from './deploy-accounts.js';
import type { ConnectHow, ProviderAdapter, Reply } from './deploy-provider.js';
import type { KeptSignIn, ProviderSessions } from './deploy-session.js';

/**
 * CONNECTING A CLOUD ACCOUNT, AND LOOKING AGAIN AT WHAT IT MAY DO (Tynn #872). Who it is and what it may do are read from the provider
 * before anything is kept: a key that does not work leaves nothing behind. The person picks the workspaces that may use it.
 */

/** The keychain's place of an account that is connected. */
export function keptInBook(book: CloudAccountBook, account: Pick<CloudAccount, 'id' | 'how'>): KeptSignIn {
    return {
        read: async () => {
            if (account.how === 'tool') return { ok: true, kept: null };
            const found = await book.keptFor(account.id);
            return found.kind === 'value' ? { ok: true, kept: found.value }
                : found.kind === 'missing' ? { ok: false, why: 'sign-in-again', reason: 'Genie has no sign-in for this account any more.' }
                : { ok: false, why: 'unreachable', reason: `The keychain did not answer: ${found.reason}` };
        },
        write: async (kept, was) => {
            const done = await book.keep(account.id, kept, was);
            return done.ok ? { ok: true } : { ok: false, why: 'unreachable', reason: done.reason };
        },
    };
}

export interface ConnectAsk {
    readonly how: ConnectHow;
    /** What the sign-in gave, or the key. Null: the provider's own program keeps it. */
    readonly kept: string | null;
    readonly workspaces: readonly string[];
    /** For a provider that does not say when a key ends: what the person typed. */
    readonly expiresAt?: string | null;
}

export async function connectAccount(sessions: ProviderSessions, book: CloudAccountBook, adapter: ProviderAdapter, ask: ConnectAsk): Promise<Reply<{ readonly account: CloudAccount }>> {
    if (!adapter.ways.some((w) => w.how === ask.how)) return { ok: false, why: 'refused', reason: 'This provider is not connected that way.' };
    const id = randomUUID();
    let kept = ask.kept;
    const handle = { accountId: id, how: ask.how, kept: { read: async () => ({ ok: true, kept }) as const, write: async (fresh: string) => { kept = fresh; return { ok: true } as const; } } };
    try {
        const who = await sessions.call(adapter, handle, (s) => adapter.identity(s));
        if (!who.ok) return who.why === 'sign-in-again' ? { ...who, reason: 'The provider refused the sign-in.' } : who;
        const may = await sessions.call(adapter, handle, (s) => adapter.probeScopes(s));
        if (!may.ok) return may;
        // The same account at the provider, connected again: it stays the one that the workspaces' services point to.
        const before = book.list().find((a) => a.provider === adapter.provider && a.identity.id === who.identity.id);
        const { capabilities, tooWide, tooWideKnown, expiresAt } = may.scopes;
        const row = {
            id: before?.id ?? id, provider: adapter.provider, label: before?.label ?? who.identity.name, identity: who.identity, how: ask.how,
            capabilities, tooWide, tooWideKnown, expiresAt: expiresAt ?? ask.expiresAt ?? null,
            workspaces: [...new Set([...(before?.workspaces ?? []), ...ask.workspaces])],
        };
        const done = await book.connect(row, kept);
        if (!done.ok) return { ok: false, why: 'refused', reason: done.reason };
        sessions.forget(row.id);
        return { ok: true, account: { ...row, status: 'ok' } };
    } finally {
        sessions.forget(id);
    }
}

/** Who it is and what it may do, now. An account whose sign-in is refused is marked, and kept. */
export async function checkAccount(sessions: ProviderSessions, book: CloudAccountBook, adapter: ProviderAdapter, accountId: string): Promise<Reply<{ readonly account: CloudAccount }>> {
    const account = book.list().find((a) => a.id === accountId);
    if (!account) return { ok: false, why: 'not-found', reason: 'There is no such cloud account.' };
    const handle = { accountId, how: account.how, kept: keptInBook(book, account) };
    const who = await sessions.call(adapter, handle, (s) => adapter.identity(s));
    if (!who.ok) { if (who.why === 'sign-in-again') book.markSignInAgain(accountId); return who; }
    // Another account answers (the provider's own program was signed in anew): it is not the one the services are bound to.
    if (who.identity.id !== account.identity.id) { book.markSignInAgain(accountId); sessions.forget(accountId); return { ok: false, why: 'sign-in-again', reason: `This sign-in is for ${who.identity.name} now, not for ${account.identity.name}.` }; }
    const may = await sessions.call(adapter, handle, (s) => adapter.probeScopes(s));
    if (!may.ok) { if (may.why === 'sign-in-again') book.markSignInAgain(accountId); return may; }
    const { capabilities, tooWide, tooWideKnown, expiresAt } = may.scopes;
    const now = book.update(accountId, { identity: who.identity, capabilities, tooWide, tooWideKnown, expiresAt: expiresAt ?? account.expiresAt, status: 'ok' });
    return now ? { ok: true, account: now } : { ok: false, why: 'not-found', reason: 'The account was removed meanwhile.' };
}

/**
 * The person disconnects. Where the provider lets Genie, the access is ended there too; else the sign-in would go on being valid at the
 * provider. When that fails Genie forgets it all the same, and says what stays and where the person can end it.
 */
export async function disconnectAccount(sessions: ProviderSessions, book: CloudAccountBook, adapter: ProviderAdapter, accountId: string): Promise<{ readonly ok: true; readonly stays: { readonly reason: string; readonly pageUrl: string } | null } | { readonly ok: false; readonly reason: string }> {
    const account = book.list().find((a) => a.id === accountId), way = adapter.ways.find((w) => w.how === account?.how);
    if (!account) return { ok: true, stays: null };
    let stays: { reason: string; pageUrl: string } | null = null;
    if (way?.how === 'browser' && way.end) {
        const kept = await book.keptFor(accountId);
        let ended = false;
        if (kept.kind === 'value') { try { ended = (await way.end.now(kept.value, { http: sessions.withoutSignIn(adapter, new AbortController().signal), now: sessions.now })).ok; } catch { /* said below */ } }
        if (!ended) stays = { reason: 'Genie forgot this sign-in, but could not end it at the provider.', pageUrl: way.end.pageUrl };
    }
    sessions.forget(accountId);
    const gone = await book.remove(accountId);
    return gone.ok ? { ok: true, stays } : { ok: false, reason: gone.reason };
}
