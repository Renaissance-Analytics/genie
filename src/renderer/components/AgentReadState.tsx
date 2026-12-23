import { useEffect, useState } from 'react';
import { Button, Icon } from '@particle-academy/react-fancy';

/** Why an agent could not be read, and the way to ask again. */
export interface AgentReadProblem { readonly reason: string; readonly retry: () => void }

/** Shown only once the wait is long enough to see: a read on this machine is over before it, and nothing flashes. */
function useSoon(ms: number): boolean {
    const [soon, setSoon] = useState(ms <= 0);
    useEffect(() => {
        if (soon) return undefined;
        const timer = setTimeout(() => setSoon(true), ms);
        return () => clearTimeout(timer);
    }, [soon, ms]);
    return soon;
}

const reading = (name: string, what: string) => `Reading ${name}’s ${what}…`;

/**
 * AN AGENT THAT IS STILL READ, OR COULD NOT BE (Tynn #1260). Its page was blank and its chat drew loading bars for good when
 * the machine it runs on refused the read. In words, in both places: what is waited for, or why it did not come, with Retry.
 */
export function AgentReadState({ name, problem, what = 'chat and work', delayMs = 250 }: { name: string; problem?: AgentReadProblem | null | undefined; what?: string | undefined; delayMs?: number | undefined }) {
    const soon = useSoon(delayMs);
    if (problem) {
        return (
            <div data-agent-read="problem" role="alert" className="flex flex-col items-center gap-2 px-4 py-6 text-center text-[13px] text-[var(--fg-2)]">
                <span className="flex items-center gap-2 text-[var(--danger)]"><Icon name="circle-alert" size="xs" />{`${name}’s ${what} could not be read`}</span>
                <span className="max-w-[46ch] text-[12px] text-[var(--fg-3)] [overflow-wrap:anywhere]">{problem.reason}</span>
                <Button size="xs" type="button" data-action="agent-read-retry" onClick={problem.retry}>Retry</Button>
            </div>
        );
    }
    return soon ? (
        <div data-agent-read="reading" role="status" aria-busy="true" className="flex items-center justify-center gap-2 px-4 py-6 text-[13px] text-[var(--fg-3)]">
            <Icon name="loader" size="xs" className="animate-spin" />{reading(name, what)}
        </div>
    ) : null;
}

/** One line under what IS shown: it is not kept up any more, or its earlier part is still on its way. */
export function AgentReadLine({ name, problem, delayMs = 250 }: { name: string; problem?: AgentReadProblem | null | undefined; delayMs?: number | undefined }) {
    const soon = useSoon(delayMs);
    if (problem) {
        return (
            <div data-agent-read="stale" role="alert" className="flex shrink-0 items-center gap-2 border-t border-[var(--border-1)] px-3 py-1 text-[12px] text-[var(--fg-2)]">
                <Icon name="circle-alert" size="xs" className="text-[var(--danger)]" />
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{`What you see may be old: ${problem.reason}`}</span>
                <Button size="xs" type="button" data-action="agent-read-retry" onClick={problem.retry}>Retry</Button>
            </div>
        );
    }
    return soon ? (
        <div data-agent-read="reading" role="status" aria-busy="true" className="flex shrink-0 items-center gap-2 border-t border-[var(--border-1)] px-3 py-1 text-[12px] text-[var(--fg-3)]">
            <Icon name="loader" size="xs" className="animate-spin" />{reading(name, 'earlier work')}
        </div>
    ) : null;
}
