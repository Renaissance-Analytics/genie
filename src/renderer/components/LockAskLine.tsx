import { useLockAsk } from '../lock-ask.js';

/** That Tynn is being asked, and what came of it, under the words of the lock (Tynn #1355). */
export function LockAskLine({ tynn }: { tynn: string }) {
    const ask = useLockAsk();
    if (ask === null) return null;
    return <p role="status" data-lock-ask={ask.state} className="pt-0.5 text-xs text-[var(--fg-3)]">{ask.state === 'failed' ? `${ask.why}. Genie goes on asking.` : ask.state === 'asking' ? `Asking ${tynn} whether it is unlocked…` : `${tynn} says that it is still locked.`}</p>;
}
