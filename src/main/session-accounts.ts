import type { AccountRecord } from '../core/accounts.js';
import { isAcpProvider, type AcpProvider } from '../core/engine.js';

/**
 * THE ACCOUNTS A SESSION HOST STARTS ON (Tynn #1142, issue #829): the active account a start takes, and every account of a
 * provider, where a start that would resume a Claude conversation looks when the active account's history lacks it (Tynn
 * #1131, #2278). Normal Genie (genie-host.ts) and doctor mode (doctor.ts, doctor-run.ts) hand their SessionHost these same
 * two functions: doctor mode had none, so its resumes ran on the provider's default home and never looked anywhere else.
 */
export interface SessionAccounts {
    readonly activeAccount: (provider: string) => AccountRecord | null;
    readonly accountsOf: (provider: string) => readonly AccountRecord[];
}

export function sessionAccountsOf(accounts: { list?(): readonly AccountRecord[]; activeFor(provider: AcpProvider): AccountRecord }): SessionAccounts {
    return {
        activeAccount: (provider) => (isAcpProvider(provider) ? accounts.activeFor(provider) : null),
        accountsOf: (provider) => (accounts.list?.() ?? []).filter((a) => a.provider === provider),
    };
}
