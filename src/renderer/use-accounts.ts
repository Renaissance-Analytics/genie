import { useCallback, useEffect, useRef, useState } from 'react';
import type { AccountsSnapshot } from '../core/accounts-view.js';
import type { GenieBridge } from './bridge.js';

/** What the accounts of the host this window shows are read with, and what says that they changed. */
export type AccountsSource = Pick<GenieBridge, 'accounts' | 'onAction' | 'onAccountsChanged'>;

/** Another machine's changes are read this long after the last of them, and no later than this after the first. */
const QUIET_MS = 100;
const LONGEST_MS = 1_000;

/**
 * EVERY KNOWN ACCOUNT of the host this window shows, and the standing offers (Tynn #483). Read for each new `bridge`: as the window
 * opens, and as a lost line comes back, for every dial makes a bridge of its own. Read again as `room` (the rate limits) or `watching`
 * changes, and whenever the host says so: this machine's by its actions, another machine's by its event (Tynn #1285), several of them
 * close together as one. An answer that comes after a later read's is let go.
 */
export function useAccounts(bridge: AccountsSource | undefined, room: unknown, watching: unknown): readonly [AccountsSnapshot | undefined, () => void] {
    const [shown, setShown] = useState<AccountsSnapshot | undefined>(undefined);
    const asked = useRef(0), answered = useRef(0);
    const read = useCallback(() => {
        const turn = ++asked.current;
        void bridge?.accounts?.().then((s) => { if (s && turn > answered.current) { answered.current = turn; setShown(s); } }, () => {});
    }, [bridge]);
    useEffect(() => { read(); }, [read, room, watching]);
    useEffect(() => bridge?.onAction?.((action) => { if (action.kind === 'account-switch' || action.kind === 'accounts-changed' || action.kind === 'account-notice') read(); }), [bridge, read]);
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | undefined, first: number | null = null;
        const off = bridge?.onAccountsChanged?.(() => {
            const now = Date.now(); first ??= now;
            clearTimeout(timer);
            timer = setTimeout(() => { first = null; read(); }, Math.max(0, Math.min(QUIET_MS, first + LONGEST_MS - now)));
        });
        return () => { clearTimeout(timer); off?.(); };
    }, [bridge, read]);
    return [shown, read];
}
