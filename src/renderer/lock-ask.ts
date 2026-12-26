import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { RemoteSection } from './features.js';

/** What came of asking Tynn whether this machine is still locked, for the notices that say it is (Tynn #1355). */
export type LockAsk = { readonly state: 'asking' | 'still-locked' } | { readonly state: 'failed'; readonly why: string } | null;

let now: LockAsk = null;
const listeners = new Set<() => void>();
const say = (next: LockAsk): void => { now = next; for (const l of [...listeners]) l(); };
const subscribe = (l: () => void): (() => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function useLockAsk(): LockAsk { return useSyncExternalStore(subscribe, () => now, () => now); }

/** Whether this window asks: it is this machine's own, its genie-host knows the question, and Tynn can be asked for whoever is signed in. */
export function mayAskLock(elsewhere: boolean, remote: RemoteSection | null | undefined): boolean {
    return !elsewhere && remote?.asksLock === true && remote.machineLock !== undefined && remote.machineLock.signedOut !== true;
}

/**
 * COMING BACK TO A LOCKED GENIE ASKS TYNN AT ONCE: it is unlocked on Tynn's page, so whoever comes back may just have done it.
 * One question at a time; how often Tynn is asked at most is genie-host's to say (main/machine-lock.ts).
 */
export function useAskLockOnFocus(locked: boolean, ask: (() => Promise<{ ok: true } | { ok: false; reason: string }>) | null): void {
    const asks = useRef(ask);
    asks.current = ask;
    const can = locked && ask !== null;
    useEffect(() => {
        if (!can) return;
        let here = true;
        const onFocus = (): void => {
            if (now?.state === 'asking' || !asks.current) return;
            say({ state: 'asking' });
            void asks.current().then((r) => { if (here) say(r.ok ? { state: 'still-locked' } : { state: 'failed', why: r.reason }); });
        };
        window.addEventListener('focus', onFocus);
        // Unlocked, or another window's now: nothing of this lock is said of the next one.
        return () => { here = false; window.removeEventListener('focus', onFocus); say(null); };
    }, [can]);
}
