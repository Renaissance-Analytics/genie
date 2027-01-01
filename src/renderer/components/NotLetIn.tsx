import type { ReactNode } from 'react';
import { notLetInWords } from '../../core/who-has-access.js';

/** SOMEBODY ON THE LIST OF WHO HAS ACCESS IS NOT LET IN YET (Tynn #1117): in words in a menu, and where it is folded to its icons as a small count. */
export function NotLetInBadge({ count }: { count: number }) {
    return <span data-not-let-in={count} className="ml-auto shrink-0 whitespace-nowrap rounded-sm bg-[var(--warning)]/15 px-1.5 text-[11px] text-[var(--warning-text)]">{notLetInWords(count)}</span>;
}

export function NotLetInCorner({ count, also, children }: { count: number; /** What else there is to say at this icon. */ also?: string | undefined; children: ReactNode }) {
    return (
        <span className="relative inline-flex">
            {children}
            <span data-not-let-in={count} title={[notLetInWords(count), also].filter(Boolean).join('. ')} className="absolute -right-2 -top-1.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--danger)] px-0.5 text-[9px] font-semibold leading-none text-white">{count > 9 ? '9+' : count}</span>
        </span>
    );
}
