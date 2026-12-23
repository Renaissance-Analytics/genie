import { Button, Checkbox, Input, MultiSwitch } from '@particle-academy/react-fancy';
import { useState } from 'react';
import type { AccountsAction } from '../../core/account-settings.js';
import type { ClaudeLoginMethodChoice } from '../../core/claude-accounts.js';

/**
 * ADD A CLAUDE ACCOUNT (Tynn #1181), the same form in the Accounts popover and in Settings: its name, who pays, and whether it
 * becomes the active account; then Claude Code's own sign-in in the browser. An added account used to be "Account 5" until it was
 * renamed. Without a name there is nothing to sign in to, so Sign in waits for one.
 */
const PAID_BY: ReadonlyArray<{ value: ClaudeLoginMethodChoice; label: string }> = [
    { value: 'subscription', label: 'Claude subscription' },
    { value: 'console', label: 'Console (API usage)' },
];
const NAME_MAX = 60;

export function AddAccountForm({ onAdd, onCancel }: { provider?: string; onAdd: (action: AccountsAction) => void; onCancel: () => void }) {
    const [name, setName] = useState('');
    const [method, setMethod] = useState<ClaudeLoginMethodChoice>('subscription');
    const [activate, setActivate] = useState(true);
    const label = name.trim();
    return (
        <form data-add-account="" className="flex max-w-md flex-col gap-3 text-xs" onSubmit={(e) => {
            e.preventDefault();
            if (label !== '') onAdd({ kind: 'use-another', method, label, ...(activate ? {} : { activate: false as const }) });
        }}>
            <div className="text-sm font-semibold">Add an account</div>
            <div className="flex flex-col gap-1">
                <Input size="sm" label="Name" value={name} onValueChange={setName} maxLength={NAME_MAX} autoComplete="off" autoFocus data-add-account-name="" />
                <span className="text-[var(--fg-3)]">Only you see it. You can rename it later.</span>
            </div>
            <div data-add-account-method="" className="flex flex-col items-start gap-1">
                <span className="font-medium">Paid by</span>
                <MultiSwitch size="sm" list={PAID_BY.map((c) => ({ value: c.value, label: c.label }))} value={method} onValueChange={(v) => setMethod(v === 'console' ? 'console' : 'subscription')} aria-label="Paid by" />
            </div>
            <div data-add-account-activate=""><Checkbox checked={activate} label="Switch to it once it is signed in" onCheckedChange={setActivate} /></div>
            <div className="flex gap-1.5">
                <Button type="submit" size="sm" icon="log-in" data-action="account-add-sign-in" disabled={label === ''}>Sign in in browser</Button>
                <Button type="button" size="sm" variant="ghost" data-action="account-add-cancel" onClick={onCancel}>Cancel</Button>
            </div>
        </form>
    );
}
