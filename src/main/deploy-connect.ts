import { randomUUID } from 'node:crypto';
import { CLOUD_NAMES, isDate, otherAccountWords } from '../core/deploy-account.js';
import { NOT_THERE, type CloudAccount, type CloudAccountBook } from './deploy-accounts.js';
import type { ConnectHow, ProviderAdapter, Reply } from './deploy-provider.js';
import type { AccountHandle, KeptSignIn, ProviderSessions } from './deploy-session.js';

/**
 * CONNECTING A CLOUD ACCOUNT, LOOKING AGAIN AT WHAT IT MAY DO, AND DISCONNECTING IT (Tynn #872). Who it is and what it may do are read from
 * the provider before anything is kept: a key that does not work leaves nothing behind. The person picks the workspaces that may use it.
 */

/** Why an account is not in the list: it is gone, or the list cannot be read just now. */
const absent = (book: CloudAccountBook): Reply<never> => {
    const problem = book.problem();
    return problem === null ? { ok: false, why: 'not-found', reason: NOT_THERE } : { ok: false, why: 'unreachable', reason: problem };
};

/** The keychain's place of an account that is connected. */
export function keptInBook(book: CloudAccountBook, account: Pick<CloudAccount, 'id' | 'how' | 'signIn'>): KeptSignIn {
    return {
        read: async () => {
            const now = book.list().find((a) => a.id === account.id);
            if (!now) return absent(book);
            if (now.signIn !== account.signIn) return { ok: false, why: 'busy', reason: 'This account was connected again meanwhile. Try again.' };
            if (account.how === 'tool') return { ok: true, kept: null };
            const found = await book.keptFor(account.id);
            return found.kind === 'value' ? { ok: true, kept: found.value }
                : found.kind === 'missing' ? { ok: false, why: 'sign-in-again', reason: 'Genie has no sign-in for this account any more. Connect it again.' }
                : { ok: false, why: 'unreachable', reason: `The keychain did not answer, so nothing was sent. Unlock it and try again. It said: ${found.reason}` };
        },
        write: async (kept, was) => {
            const done = await book.keep(account.id, kept, was);
            return done.ok ? { ok: true } : { ok: false, why: 'unreachable', reason: done.reason };
        },
    };
}

/** A connected account, for a call. */
export const handleOf = (book: CloudAccountBook, account: CloudAccount): AccountHandle => ({ accountId: account.id, how: account.how, signIn: account.signIn, identity: account.identity, kept: keptInBook(book, account) });

export interface ConnectAsk {
    readonly how: ConnectHow;
    /** What the sign-in gave, or the key. Null: the provider's own program keeps it. */
    readonly kept: string | null;
    readonly workspaces: readonly string[];
    /** For a provider that does not say when a key ends: what the person typed. */
    readonly expiresAt?: string | null;
    /** Of a sign-in with the provider's own program: the folder it was made in. */
    readonly signIn?: string;
}

export async function connectAccount(sessions: ProviderSessions, book: CloudAccountBook, adapter: ProviderAdapter, ask: ConnectAsk): Promise<Reply<{ readonly account: CloudAccount }>> {
    if (!adapter.ways.some((w) => w.how === ask.how)) return { ok: false, why: 'refused', reason: 'Genie cannot connect this provider that way. Pick one of the ways it shows.' };
    const typed = ask.expiresAt ?? null;
    if (typed !== null && !isDate(typed)) return { ok: false, why: 'refused', reason: 'Genie cannot read the end date, so nothing was connected. Write it as year-month-day, like 2027-03-31.' };
    const id = randomUUID(), signIn = ask.signIn ?? randomUUID();
    let kept = ask.kept, connected = false;
    const handle: AccountHandle = { accountId: id, how: ask.how, signIn, identity: null, kept: { read: async () => ({ ok: true, kept }), write: async (fresh) => { kept = fresh; return { ok: true }; } } };
    try {
        const who = await sessions.call(adapter, handle, (s) => adapter.identity(s));
        if (!who.ok) return who;
        const may = await sessions.call(adapter, handle, (s) => adapter.probeScopes(s));
        if (!may.ok) return may;
        const { capabilities, tooWide, tooWideKnown, expiresAt } = may.scopes;
        // The same account at the provider, connected again, stays the one that the workspaces' services point to: the book finds it.
        const done = await book.connect({
            id, provider: adapter.provider, label: who.identity.name, identity: who.identity, how: ask.how, signIn, capabilities, tooWide, tooWideKnown,
            expiresAt: expiresAt !== null && isDate(expiresAt) ? expiresAt : typed, workspaces: ask.workspaces,
        }, kept);
        if (!done.ok) return { ok: false, why: 'refused', reason: done.reason };
        connected = true;
        if (done.was) { sessions.close(done.account.id); if (done.was.how === 'tool' && done.was.signIn !== signIn) await sessions.leave(done.was.signIn); }
        return { ok: true, account: done.account };
    } finally {
        sessions.close(id);
        if (!connected && ask.how === 'tool') await sessions.leave(signIn);
    }
}

/** Who it is and what it may do, now. An account whose sign-in is refused is marked, and kept. */
export async function checkAccount(sessions: ProviderSessions, book: CloudAccountBook, adapter: ProviderAdapter, accountId: string): Promise<Reply<{ readonly account: CloudAccount }>> {
    const account = book.list().find((a) => a.id === accountId);
    if (!account) return absent(book);
    const handle = handleOf(book, account);
    const who = await sessions.call(adapter, handle, (s) => adapter.identity(s));
    const may = who.ok && who.identity.id === account.identity.id ? await sessions.call(adapter, handle, (s) => adapter.probeScopes(s)) : null;
    // What was heard is about the sign-in it was asked with. Connected again meanwhile, the account was looked at then.
    const now = book.list().find((a) => a.id === accountId);
    if (!now) return absent(book);
    if (now.signIn !== account.signIn) return { ok: true, account: now };
    if (!who.ok) { if (who.why === 'sign-in-again') book.markSignInAgain(accountId, account.signIn, who.other); return who; }
    // Another account answers (the provider's own program was signed in anew): it is not the one the services are bound to.
    if (may === null) {
        const other = who.identity.name;
        book.markSignInAgain(accountId, account.signIn, other); sessions.forget(accountId);
        return { ok: false, why: 'sign-in-again', reason: otherAccountWords(other, account.identity.name), other };
    }
    if (!may.ok) { if (may.why === 'sign-in-again') book.markSignInAgain(accountId, account.signIn, may.other); return may; }
    const { capabilities, tooWide, tooWideKnown, expiresAt } = may.scopes;
    const next = book.update(accountId, { identity: who.identity, capabilities, tooWide, tooWideKnown, expiresAt: expiresAt !== null && isDate(expiresAt) ? expiresAt : now.expiresAt, status: 'ok' });
    return next ? { ok: true, account: next } : absent(book);
}

/** What is left at the provider, or here, after an account was disconnected, and where the person can end it. */
export interface Stays { readonly reason: string; readonly pageUrl: string | null }

/**
 * The person disconnects. Where the provider lets Genie, the access is ended there too; else the sign-in would go on being valid at the
 * provider. When that fails Genie forgets it all the same, and says what stays and where the person can end it.
 */
export async function disconnectAccount(sessions: ProviderSessions, book: CloudAccountBook, adapter: ProviderAdapter, accountId: string): Promise<{ readonly ok: true; readonly stays: Stays | null } | { readonly ok: false; readonly reason: string }> {
    const before = book.list().find((a) => a.id === accountId), name = CLOUD_NAMES[adapter.provider], way = adapter.ways.find((w) => w.how === before?.how);
    const end = way?.how === 'browser' ? way.end : undefined;
    let ended = false;
    if (end) {
        const kept = await book.keptFor(accountId);
        if (kept.kind === 'value') { try { ended = (await end.now(kept.value, { http: sessions.withoutSignIn(adapter, new AbortController().signal), now: sessions.now })).ok; } catch { /* said below */ } }
    }
    const gone = await book.remove(accountId);
    if (!gone.ok) return gone;
    sessions.close(accountId);
    if (!gone.was) return { ok: true, stays: null };
    const { how, signIn } = gone.was, left = how === 'tool' && !await sessions.leave(signIn);
    if (end) return { ok: true, stays: ended ? null : { reason: 'Genie forgot this sign-in, but could not end it at the provider. End it there.', pageUrl: end.pageUrl } };
    if (how === 'key') return { ok: true, stays: { reason: `Genie deleted this key here. It still works at ${name}. Delete it there too if you do not need it any more.`, pageUrl: way?.how === 'key' ? way.pageUrl : null } };
    if (left) return { ok: true, stays: { reason: `The program of ${name} is still signed in, in Genie's own folder: Genie could not delete it now. It tries again when it starts.`, pageUrl: null } };
    return { ok: true, stays: { reason: `Genie deleted this sign-in here. ${name} may accept it until it ends. You can end it there.`, pageUrl: null } };
}
