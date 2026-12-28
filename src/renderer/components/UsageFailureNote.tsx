import { Icon } from '@particle-academy/react-fancy';
import { usageFailureWords } from '../../core/usage-failure.js';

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

/** The provider refused it once, which may pass: it is read again by itself (Tynn #1378). */
export function UsageReadAgain() {
    return <span role="status" data-account-usage-again="" className="text-[11px] text-[var(--fg-3)]">Usage could not be read. Genie tries again in a few minutes.</span>;
}
