import { describe, expect, it } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { sessionAccountsOf } from '../src/main/session-accounts.js';

/**
 * ONE ACCOUNTS LOOKUP FOR EVERY SESSION HOST (Tynn #1142): normal Genie and doctor mode hand their SessionHost the same two
 * functions, made here, so the two cannot drift again (doctor mode had none, issue #829). Fixtures name no person.
 */
const own = (n: string, configDir: string, provider: 'claude' | 'codex' = 'claude'): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider, label: `Account ${n}`, labelEdited: false, home: '/genie/default', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-12-20T00:00:00Z', ...(provider === 'claude' ? { configDir, method: 'subscription' as const } : {}),
});

describe('one lookup for normal Genie and doctor mode', () => {
    it('the active account of an ACP provider (null for any other), and every account of a provider', () => {
        const A = own('a', '/genie/accounts/claude/a');
        const B = own('b', '/genie/accounts/claude/b');
        const codex = own('c', '', 'codex');
        const lookup = sessionAccountsOf({ list: () => [A, B, codex], activeFor: (p) => (p === 'claude' ? A : codex) });
        expect(lookup.activeAccount('claude')?.id).toBe(A.id);
        expect(lookup.activeAccount('not-a-provider')).toBeNull();
        expect(lookup.accountsOf('claude').map((a) => a.id)).toEqual([A.id, B.id]);
        expect(lookup.accountsOf('codex').map((a) => a.id)).toEqual([codex.id]);
    });
});
