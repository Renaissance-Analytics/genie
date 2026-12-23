import { Badge, Button } from '@particle-academy/react-fancy';
import { PAID_PER_USE, perUseWords, type PerUseQuestion } from '../../core/account-payment.js';

/** "Paid per use" on an account (Tynn #1205), and in its title whether that is known. */
export function PerUseBadge({ perUse }: { readonly perUse: 'known' | 'unknown' }) {
    return (
        <Badge size="sm" variant="soft" color="amber" data-account-per-use={perUse}
            title={perUse === 'known' ? 'What agents do on this account is billed by use, not covered by a subscription.' : 'Genie does not know how this account is paid, so it treats it as paid per use.'}>
            {PAID_PER_USE}
        </Badge>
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
