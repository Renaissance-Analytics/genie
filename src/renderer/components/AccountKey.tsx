import { Badge, Button, Callout, Icon, Input } from '@particle-academy/react-fancy';
import { useState } from 'react';
import { keyProblem, type AccountKeyRequest, type KeepKeyResult } from '../../core/account-key.js';
import type { AccountView } from '../../core/accounts-view.js';
import { Acts } from '../only-look.js';
import { WARNING_IN_DARK } from './button-tints.js';
import { HostButton, refusalWords } from './HostButton.js';
import { CloudAccountTry } from './PerUseConfirm.js';

/**
 * AN ACCOUNT THAT WORKS WITH AN API KEY (Tynn #1452), in Settings and in the account menu. A typed key is in its field and in the one call that
 * brings it to the host: never in an account action, so no Retry, no notice and no snapshot has it.
 */
export type OnKeepKey = (request: AccountKeyRequest, key: string) => Promise<KeepKeyResult>;

export function AccountKeyBadge() {
    return <Badge size="sm" variant="outline" color="zinc" data-account-key-badge="" title="Works with an API key, which is only in this computer’s keychain.">API key</Badge>;
}

/** Where a key is pasted. What cannot be one is said here, in words that do not repeat it. */
export function KeyField({ label, value, onValue, autoFocus = false }: { readonly label: string; readonly value: string; readonly onValue: (typed: string) => void; readonly autoFocus?: boolean }) {
    const problem = value.trim() === '' ? null : keyProblem(value);
    return <Input size="sm" type="password" label={label} value={value} onValueChange={onValue} placeholder="Paste the key" autoComplete="off" spellCheck={false} autoFocus={autoFocus} data-account-key="" {...(problem === null ? {} : { error: problem })} />;
}

/** Sends a key once, and keeps what was typed when it was refused: the reason, or `null`. `true`: it is kept. */
export function useKeepKey(onKeepKey: OnKeepKey | undefined, kept: (id: string) => unknown) {
    const [reason, setReason] = useState<string | null>(null);
    const send = async (request: AccountKeyRequest, key: string): Promise<void> => {
        setReason(null);
        let answer: KeepKeyResult;
        try { answer = await onKeepKey?.(request, key) ?? { ok: false, reason: 'Genie cannot keep a key here.' }; } catch (error) { answer = { ok: false, reason: error instanceof Error ? error.message : String(error) }; }
        if (answer.ok) await kept(answer.id); else setReason(answer.reason);
    };
    return { reason, send };
}

/** Why a key was not kept, in the form it was typed in. */
export function KeyRefused({ reason }: { readonly reason: string | null }) {
    return reason === null ? null : <Callout color="red" icon={<Icon name="triangle-alert" size="sm" />} role="alert" data-account-key-refused=""><p className="break-words">{refusalWords(reason)}</p></Callout>;
}

/** From an agent that stands still over its key, to the account's row in Settings, which has the form. */
export function ReplaceKeyButton({ account, onReplaceKey }: { readonly account: { readonly id: string; readonly label: string }; readonly onReplaceKey: (accountId: string) => void }) {
    return (
        <Button size="xs" labelClassName="contents" type="button" data-action="replace-key" title={`Put in another API key for ${account.label}. Its agents come back once there is one.`} onClick={() => onReplaceKey(account.id)}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-[var(--warning)] bg-[var(--warning)]/10 px-2 py-0.5 text-xs text-[var(--fg-1)] hover:bg-[var(--warning)]/20 ${WARNING_IN_DARK}`}>
            <Icon name="key-round" size="xs" />
            Replace key
        </Button>
    );
}

/** Another key for an account that has one. */
export function ReplaceKeyForm({ account, onKeepKey, onClose }: { readonly account: Pick<AccountView, 'id'>; readonly onKeepKey: OnKeepKey; readonly onClose: () => void }) {
    const [typed, setTyped] = useState('');
    const { reason, send } = useKeepKey(onKeepKey, onClose);
    return (
        <form data-replace-key="" className="flex w-full max-w-md flex-col gap-2 text-xs text-[var(--fg-1)]" onSubmit={(e) => { e.preventDefault(); }}>
            <KeyField label="New API key" value={typed} onValue={setTyped} autoFocus />
            <span className="text-[var(--fg-3)]">The key kept now is replaced. Agents that are running keep the old one until they start again.</span>
            <KeyRefused reason={reason} />
            <div className="flex flex-wrap gap-1.5">
                <Acts><HostButton action="accounts.replace-key" of={account.id} type="submit" size="xs" icon="key-round" data-action="account-replace-key" disabled={keyProblem(typed) !== null} run={() => send({ kind: 'replace', id: account.id }, typed)}>Replace key</HostButton></Acts>
                <Button type="button" size="xs" variant="ghost" data-action="account-replace-key-cancel" onClick={onClose}>Cancel</Button>
            </div>
        </form>
    );
}

/** In place of usage, which such an account has none of: what is wrong with its key and what helps, and one turn to try it. */
export function AccountKeyTry({ account, replacing, onReplacing, onKeepKey, onTest, onCheck }: {
    readonly account: Pick<AccountView, 'id' | 'key' | 'test'>;
    /** Its Replace key form is open. */
    readonly replacing: boolean;
    readonly onReplacing: (open: boolean) => void;
    readonly onKeepKey?: OnKeepKey | undefined;
    readonly onTest?: (() => unknown) | undefined;
    readonly onCheck?: (() => unknown) | undefined;
}) {
    if (replacing && onKeepKey) return <ReplaceKeyForm account={account} onKeepKey={onKeepKey} onClose={() => onReplacing(false)} />;
    const { key } = account, state = key?.state ?? 'kept';
    // A test that worked was before Anthropic refused the key: one that works after it ends the refusal.
    const tried = state === 'refused' && account.test?.state === 'works' ? { id: account.id } : account;
    return (
        <div className="flex min-w-0 flex-col items-start gap-1 text-[11px]">
            {key && key.state !== 'kept' ? <span data-account-key-problem={key.state} role="alert" className="break-words text-xs text-[var(--danger)]">{key.reason}</span> : null}
            <Acts>
                {state === 'locked' && onCheck ? <HostButton action="accounts.check-key" of={account.id} type="button" size="xs" variant="ghost" icon="refresh-cw" data-action="account-key-again" run={onCheck}>Check again</HostButton> : null}
                {(state === 'missing' || state === 'refused') && onKeepKey ? <Button type="button" size="xs" variant="ghost" icon="key-round" data-action="account-ask-key" onClick={() => onReplacing(true)}>Replace key</Button> : null}
            </Acts>
            {state === 'kept' || state === 'refused' ? <CloudAccountTry account={tried} onTest={onTest} /> : null}
        </div>
    );
}
