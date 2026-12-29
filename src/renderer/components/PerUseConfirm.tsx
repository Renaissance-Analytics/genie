import { Badge, Button } from '@particle-academy/react-fancy';
import { useState } from 'react';
import { PAID_PER_USE, PAYMENT_UNKNOWN, perUseWords, usageReadCosts, type PerUseQuestion } from '../../core/account-payment.js';
import type { AccountView } from '../../core/accounts-view.js';
import { Acts } from '../only-look.js';
import { HostButton } from './HostButton.js';

/** What an account that is not known to be a subscription says of itself (Tynn #1205): "Paid per use" only when that is known. */
export const perUseName = (perUse: 'known' | 'unknown'): string => (perUse === 'known' ? PAID_PER_USE : PAYMENT_UNKNOWN);

/** That, as a badge on the account, with why in its title. */
export function PerUseBadge({ perUse }: { readonly perUse: 'known' | 'unknown' }) {
    return (
        <Badge size="sm" variant="soft" color="amber" data-account-per-use={perUse}
            title={perUse === 'known' ? 'What agents do on this account is billed by use, not covered by a subscription.' : 'Genie does not know how this account is paid, so it treats it as paid per use.'}>
            {perUseName(perUse)}
        </Badge>
    );
}

/** Whether this account's usage is read only when the person asks (Tynn #1205): a read of it is a turn somebody pays for. */
export const usageReadPaid = (account: Pick<AccountView, 'provider' | 'perUse'>): boolean => account.perUse !== undefined && usageReadCosts(account.provider, 'perUse');

/**
 * In place of "Usage unknown" and "Check usage now" on such an account: why it is not read, and the button that reads it once. No button
 * where nobody is signed in: there is nothing to read.
 */
export function PaidUsageRead({ of, perUse, unread, reading, onCheck }: { readonly of: string; readonly perUse: 'known' | 'unknown' | undefined; readonly unread: boolean; readonly reading: boolean; readonly onCheck?: (() => unknown) | undefined }) {
    const known = perUse === 'known';
    return (
        <div data-account-usage-paid="" {...(unread ? { 'data-account-usage-unknown': '' } : {})} className="flex min-w-0 flex-col items-start gap-1 text-[11px] text-[var(--fg-3)]">
            <span>{`${unread && !known ? 'Usage unknown. ' : ''}${perUseName(known ? 'known' : 'unknown')}: ${onCheck ? 'read only when you ask' : 'not read by itself'}`}</span>
            {onCheck ? (
                <HostButton action="accounts.read-usage" of={of} underWay={reading} type="button" size="xs" variant="ghost" icon="refresh-cw" data-action="check-usage" run={onCheck}
                    title={`Runs one small Claude turn on this account, which ${known ? 'is' : 'may be'} billed like any other`}>
                    {known ? 'Read once, costs a little' : 'Read once, may cost a little'}
                </HostButton>
            ) : null}
        </div>
    );
}

/** Longer than this, the rest of a reason is behind Show all. */
const SHORT = 300;
/** Why a test failed, in the provider's words, which can be long. */
function WhyItFailed({ reason }: { readonly reason: string }) {
    const [whole, setWhole] = useState(false), long = reason.length > SHORT;
    return (
        <>
            <span data-account-test="failed" role="alert" className="max-w-full text-[var(--danger)] [overflow-wrap:anywhere]">{long && !whole ? `${reason.slice(0, SHORT).trimEnd()}…` : reason}</span>
            {long ? <Button type="button" size="xs" variant="ghost" data-action="account-test-whole" aria-expanded={whole} onClick={() => setWhole((w) => !w)}>{whole ? 'Show less' : 'Show all'}</Button> : null}
        </>
    );
}

/** An account on somebody's cloud (Tynn #752), or with an API key (Tynn #1452), has no usage to read: where it is, and one turn to try it, which says that it costs. */
export function CloudAccountTry({ account, onTest }: { readonly account: Pick<AccountView, 'id' | 'test'> & Partial<Pick<AccountView, 'cloud'>>; readonly onTest?: (() => unknown) | undefined }) {
    const { test } = account;
    return (
        <div data-account-cloud="" className="flex min-w-0 flex-col items-start gap-1 text-[11px] text-[var(--fg-3)]">
            {account.cloud ? <span className="max-w-full [overflow-wrap:anywhere]">{account.cloud}</span> : null}
            {test?.state === 'works' ? <span data-account-test="works" role="status" className="max-w-full text-[var(--success)] [overflow-wrap:anywhere]">{`It works${test.model === null ? '.' : `. Claude Code started on ${test.model}.`}`}</span> : null}
            {test?.state === 'failed' ? <WhyItFailed key={test.at} reason={test.reason} /> : null}
            {onTest ? (
                <HostButton action="accounts.test" of={account.id} underWay={test?.state === 'running'} type="button" size="xs" variant="ghost" icon="circle-play" data-action="account-test" run={onTest}
                    title="Asks for one word on this account. It is billed like any other turn.">
                    {test?.state === 'running' ? 'Testing' : 'Test: one small paid turn'}
                </HostButton>
            ) : null}
        </div>
    );
}

/**
 * BEFORE A SWITCH TO AN ACCOUNT PAID PER USE (Tynn #1205): who is billed and for how many agents, said once, and nothing starts until the
 * person says Switch. The host asks it, for whatever window the switch came from. It stays until the host has answered the yes.
 */
export function PerUseConfirm({ question, of, onConfirm, onCancel }: { readonly question: PerUseQuestion; /** The account it is about. */ readonly of: string; readonly onConfirm: () => unknown; readonly onCancel: () => void }) {
    const [sent, setSent] = useState(false);
    const yes = async () => { setSent(true); try { return await onConfirm(); } finally { setSent(false); } };
    return (
        <div data-per-use-confirm="" role="alertdialog" aria-label={`Switch to ${question.label}, ${perUseName(question.known ? 'known' : 'unknown').toLowerCase()}`}
            className="flex flex-col gap-1.5 rounded-md border border-[var(--warning)] bg-[var(--warning)]/10 p-2 text-xs text-[var(--fg-1)]">
            <span className="break-words">{perUseWords(question)}</span>
            {question.notes?.map((note) => <span key={note} data-per-use-note="" className="break-words text-[var(--fg-2)]">{note}</span>)}
            <Acts><div className="flex flex-wrap gap-1.5">
                <HostButton action="accounts.switch" of={of} type="button" size="xs" icon="arrow-right-left" data-action="per-use-confirm" run={yes}>{`Switch to ${question.label}`}</HostButton>
                <Button type="button" size="xs" variant="ghost" data-action="per-use-cancel" onClick={onCancel}>{sent ? 'Close' : 'Cancel'}</Button>
            </div></Acts>
        </div>
    );
}
