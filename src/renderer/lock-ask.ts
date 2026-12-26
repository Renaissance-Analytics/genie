/** What came of asking Tynn whether this machine is still locked, for the notices that say it is (Tynn #1355). */
export type LockAsk = { readonly state: 'asking' | 'still-locked' } | { readonly state: 'failed'; readonly why: string } | null;

export function useLockAsk(): LockAsk { return null; }

export function useAskLockOnFocus(_locked: boolean, _ask: (() => Promise<{ ok: true } | { ok: false; reason: string }>) | null): void { /* nothing yet */ }
