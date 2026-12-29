import { useCallback, useEffect, useState } from 'react';
import type { AccountsSnapshot } from '../core/accounts-view.js';
import type { GenieBridge } from './bridge.js';

/** What ends in the accounts of the host this window shows (Tynn #483). */
export type AccountsSource = Pick<GenieBridge, 'accounts' | 'onAction' | 'onAccountsChanged'>;

/** Every known account of the host this window shows, and the standing offers, read again whenever they may have changed. */
export function useAccounts(bridge: AccountsSource | undefined, room: unknown, _watching?: unknown): readonly [AccountsSnapshot | undefined, () => void] {
    const [shown, setShown] = useState<AccountsSnapshot | undefined>(undefined);
    const read = useCallback(() => { void bridge?.accounts?.().then((s) => { if (s) setShown(s); }, () => {}); }, [bridge]);
    useEffect(() => { read(); }, [read, room]);
    useEffect(() => bridge?.onAction?.((action) => { if (action.kind === 'account-switch' || action.kind === 'accounts-changed' || action.kind === 'account-notice') read(); }), [bridge, read]);
    return [shown, read];
}
