import { Button, Checkbox, Input, MultiSwitch } from '@particle-academy/react-fancy';
import { useState } from 'react';
import { askedOf, type AccountsAction } from '../../core/account-settings.js';
import { useHostWork } from './HostButton.js';
import type { ClaudeLoginMethodChoice } from '../../core/claude-accounts.js';

/**
 * ADD AN ACCOUNT (Tynn #1181; Codex too since #1190), the same form in the Accounts popover and in Settings: its name, who pays (Claude's
 * question only: Codex signs in with ChatGPT), and whether it becomes the active account; then the provider's own sign-in in the browser. An added account used to be "Account 5" until it was
 * renamed. Without a name there is nothing to sign in to, so Sign in waits for one. It is at work until `onAdd` has its answer (Tynn #1285).
 */
const PAID_BY: ReadonlyArray<{ value: ClaudeLoginMethodChoice; label: string }> = [
    { value: 'subscription', label: 'Claude subscription' },
    { value: 'console', label: 'Console (paid per use)' },
];
const NAME_MAX = 60;

export function AddAccountForm({ provider, onAdd, onCancel }: { provider?: string; onAdd: (action: AccountsAction) => unknown; onCancel: () => void }) {
    const [name, setName] = useState('');
    const [method, setMethod] = useState<ClaudeLoginMethodChoice>('subscription');
    // An account paid per use is switched to only when the person asks for it (Tynn #1205).
    const [chosen, setChosen] = useState<boolean | null>(null);
    const activate = chosen ?? method !== 'console';
    const codex = provider === 'codex';
    const label = name.trim();
    const action: AccountsAction = { kind: 'use-another', method, ...(codex ? { provider: 'codex' as const } : {}), label, ...(activate ? {} : { activate: false as const }) };
    const work = useHostWork('accounts.switch', askedOf(action)), busy = work.theirs || (work.on && !work.late);
    return (
        <form data-add-account="" className="flex max-w-md flex-col gap-3 text-xs" onSubmit={(e) => {
            e.preventDefault();
            if (label !== '' && !work.on && !work.theirs) work.start(() => onAdd(action));
        }}>
            <div className="text-sm font-semibold">Add an account</div>
            <div className="flex flex-col gap-1">
                <Input size="sm" label="Name" value={name} disabled={busy} onValueChange={setName} maxLength={NAME_MAX} autoComplete="off" autoFocus data-add-account-name="" />
                <span className="text-[var(--fg-3)]">Only you see it. You can rename it later.</span>
            </div>
            {codex ? null : <div data-add-account-method="" className="flex flex-col items-start gap-1">
                <span className="font-medium">Paid by</span>
                <MultiSwitch size="sm" list={PAID_BY.map((c) => ({ value: c.value, label: c.label }))} value={method} onValueChange={(v) => setMethod(v === 'console' ? 'console' : 'subscription')} aria-label="Paid by" />
            </div>}
            <div data-add-account-activate=""><Checkbox checked={activate} label="Switch to it once it is signed in" onCheckedChange={setChosen} /></div>
            <div className="flex gap-1.5">
                <Button type="submit" size="sm" icon="log-in" data-action="account-add-sign-in" disabled={label === '' || work.on} loading={busy} aria-busy={busy ? true : undefined}>{work.late && !work.theirs ? 'No answer yet' : 'Sign in in browser'}</Button>
                <Button type="button" size="sm" variant="ghost" data-action="account-add-cancel" onClick={onCancel}>Cancel</Button>
            </div>
        </form>
    );
}
