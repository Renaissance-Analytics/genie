import { Icon } from '@particle-academy/react-fancy';
import type { ReactNode } from 'react';
import { usageFailureWords } from '../../core/usage-failure.js';
import type { UsageProbeState } from '../../core/usage-probe.js';

/**
 * WHY AN ACCOUNT'S USAGE COULD NOT BE READ (Tynn #789): plain words and the next step, the raw detail behind "details".
 * Everything may shrink and wraps inside its card: the raw detail is often one unbreakable run of JSON, which used to run
 * off the card's edge and give the whole popover a sideways scrollbar.
 */
export function UsageFailureNote({ code, reason, provider, className = '' }: { code: string; reason: string; provider?: string; className?: string }) {
    const { words, next } = usageFailureWords(code, provider);
    return (
        <div data-account-usage-failed="" data-usage-failure={code} className={`flex min-w-0 flex-col gap-1 text-[11px] ${className}`.trim()}>
            <div className="flex min-w-0 items-start gap-2 text-[var(--warning)]">
                <Icon name="triangle-alert" size="xs" className="mt-0.5 shrink-0" />
                <span data-usage-failure-words="" className="min-w-0 [overflow-wrap:anywhere]">{words}</span>
            </div>
            {next ? <span data-usage-failure-next="" className="min-w-0 pl-5 text-[var(--fg-2)] [overflow-wrap:anywhere]">{next}</span> : null}
            <details data-usage-failure-details="" className="min-w-0 pl-5 text-[var(--fg-4)]">
                <summary className="cursor-pointer select-none">Details</summary>
                <code data-usage-failure-raw="" className="mt-1 block min-w-0 whitespace-pre-wrap font-mono text-[10px] [overflow-wrap:anywhere]">{reason}</code>
            </details>
        </div>
    );
}

/**
 * THE ONE LINE A CARD KEEPS FOR WHAT IS SAID OF ITS USAGE (Tynn #1591): there also when nothing is said, so no card and no button moves when
 * it comes, changes or goes. A few words, whole in its title; Why opens the rest, and only that press makes the card taller.
 */
export function UsageLine({ usage, reading, provider, className = '' }: { usage: UsageProbeState | undefined; /** Said here while it is read; absent: said in another place, or by the button. */ reading?: ReactNode; provider: string; className?: string }) {
    const why = usage?.state === 'failed' ? <UsageFailureNote code={usage.code} reason={usage.reason} provider={provider} /> : usage?.state === 'again' ? <UsageReadAgain /> : null;
    const short = usage?.state === 'failed' ? usageFailureWords(usage.code, provider).short : 'Tried again soon';
    return (
        <div data-account-line="" className={`min-h-5 min-w-0 text-[11px] ${className}`.trim()}>
            {why ? (
                <details data-usage-why="" className="min-w-0">
                    <summary title={short} className="flex h-5 min-w-0 cursor-pointer select-none list-none items-center gap-1.5 [&::-webkit-details-marker]:hidden">
                        {usage?.state === 'failed' ? <Icon name="triangle-alert" size="xs" className="shrink-0 text-[var(--warning)]" /> : null}
                        <span data-usage-short="" className={`min-w-0 truncate ${usage?.state === 'failed' ? 'text-[var(--warning)]' : 'text-[var(--fg-3)]'}`}>{short}</span>
                        <span className="shrink-0 text-[var(--fg-2)] underline">Why</span>
                    </summary>
                    <div className="pt-1">{why}</div>
                </details>
            ) : usage?.state === 'reading' && reading ? <div className="flex h-5 min-w-0 items-center">{reading}</div> : null}
        </div>
    );
}

/** The provider refused it once, which may pass: it is read again by itself (Tynn #1378). */
export function UsageReadAgain() {
    return <span role="status" data-account-usage-again="" className="text-[11px] text-[var(--fg-3)]">Usage could not be read. Genie tries again in a few minutes.</span>;
}
