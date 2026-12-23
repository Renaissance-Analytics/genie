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

/**
 * Every folder a provider may keep a conversation's own file under (Tynn #1251): its main one, then each account's. Chats are the
 * machine's, and an account's folder leads to them, but only from its next start on: one made before that may still be in its own.
 */
export function chatHomesOf(provider: string, accounts: readonly Pick<AccountRecord, 'provider' | 'configDir'>[], main: Readonly<Record<AcpProvider, string>>): string[] {
    if (!isAcpProvider(provider)) return [];
    return [main[provider], ...accounts.flatMap((a) => (a.provider === provider && a.configDir !== undefined ? [a.configDir] : []))];
}
