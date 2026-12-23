import type { AccountRecord } from '../core/accounts.js';
import { isAcpProvider, type AcpProvider } from '../core/engine.js';

/**
 * THE ACCOUNT A SESSION HOST STARTS ON (Tynn #1142, issue #829): the provider's active one, and no other. Normal Genie
 * (genie-host.ts) and doctor mode (doctor.ts, doctor-run.ts) hand their SessionHost this same function. No start looks for the
 * account a chat was made on: chats are the machine's (Tynn #1244, agent-chats.ts).
 */
export interface SessionAccounts {
    readonly activeAccount: (provider: string) => AccountRecord | null;
}

export function sessionAccountsOf(accounts: { activeFor(provider: AcpProvider): AccountRecord }): SessionAccounts {
    return {
        activeAccount: (provider) => (isAcpProvider(provider) ? accounts.activeFor(provider) : null),
    };
}
