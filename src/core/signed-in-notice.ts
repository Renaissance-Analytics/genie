import type { AccountsSnapshot } from './accounts-view.js';

/**
 * "STUDIO IS SIGNED IN." IS OVER ONCE ITS PROVIDER HAS REFUSED IT (Tynn #1333, seen with #1325): the notice stood beside a card that
 * said Not signed in. It is about the account by this key, so it goes when a read of that account has ended in signed out. An
 * account that only LOOKS signed out is no reason: right after a sign-in the last look can still be the one from before it.
 */
export const signedInNotice = (accountId: string): string => `signed-in:${accountId}`;

/** The notices the accounts, as a window reads them now, have made untrue. */
export function signedInNoticesOver(accounts: AccountsSnapshot | undefined): string[] {
    return (accounts?.providers ?? []).flatMap((p) => p.accounts).filter((a) => a.live?.signedIn === false && a.usage?.state === 'failed' && a.usage.at !== undefined).map((a) => signedInNotice(a.id));
}
