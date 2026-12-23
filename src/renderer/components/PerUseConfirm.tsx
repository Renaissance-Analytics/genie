import { Badge, Button } from '@particle-academy/react-fancy';
import { PAID_PER_USE, perUseWords, usageReadCosts, type PerUseQuestion } from '../../core/account-payment.js';
import type { AccountView } from '../../core/accounts-view.js';

/** "Paid per use" on an account (Tynn #1205), and in its title whether that is known. */
export function PerUseBadge({ perUse }: { readonly perUse: 'known' | 'unknown' }) {
    return (
        <Badge size="sm" variant="soft" color="amber" data-account-per-use={perUse}
            title={perUse === 'known' ? 'What agents do on this account is billed by use, not covered by a subscription.' : 'Genie does not know how this account is paid, so it treats it as paid per use.'}>
            {PAID_PER_USE}
        </Badge>
    );
}

/** Whether this account's usage is read only when the person asks (Tynn #1205): a read of it is a turn somebody pays for. */
export const usageReadPaid = (account: Pick<AccountView, 'provider' | 'perUse'>): boolean => account.perUse !== undefined && usageReadCosts(account.provider, 'perUse');

/** In place of "Usage unknown" and "Check usage now" on such an account: why it is not read, and the button that reads it once. */
export function PaidUsageRead({ unread, reading, onCheck }: { readonly unread: boolean; readonly reading: boolean; readonly onCheck?: (() => void) | undefined }) {
    return (
        <div data-account-usage-paid="" {...(unread ? { 'data-account-usage-unknown': '' } : {})} className="flex min-w-0 flex-col items-start gap-1 text-[11px] text-[var(--fg-3)]">
            <span>{PAID_PER_USE}: read only when you ask</span>
            {onCheck ? (
                <Button type="button" size="xs" variant="ghost" icon="refresh-cw" data-action="check-usage" disabled={reading} onClick={onCheck}
                    title="Runs one small Claude turn on this account, which is billed like any other">
                    Read once, costs a little
                </Button>
            ) : null}
        </div>
    );
}

/**
 * BEFORE A SWITCH TO AN ACCOUNT PAID PER USE (Tynn #1205): who is billed and for how many agents, said once, and nothing starts until the
 * person says Switch. The host asks it, for whatever window the switch came from.
 */
export function PerUseConfirm({ question, onConfirm, onCancel }: { readonly question: PerUseQuestion; readonly onConfirm: () => void; readonly onCancel: () => void }) {
    return (
        <div data-per-use-confirm="" role="alertdialog" aria-label={`Switch to ${question.label}, paid per use`}
            className="flex flex-col gap-1.5 rounded-md border border-[var(--warning)] bg-[var(--warning)]/10 p-2 text-xs text-[var(--fg-1)]">
            <span className="break-words">{perUseWords(question)}</span>
            <div className="flex flex-wrap gap-1.5">
                <Button type="button" size="xs" icon="arrow-right-left" data-action="per-use-confirm" onClick={onConfirm}>{`Switch to ${question.label}`}</Button>
                <Button type="button" size="xs" variant="ghost" data-action="per-use-cancel" onClick={onCancel}>Cancel</Button>
            </div>
        </div>
    );
}
