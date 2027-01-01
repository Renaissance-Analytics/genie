import { Button, Icon } from '@particle-academy/react-fancy';
import { HostButton } from './HostButton.js';

/** An answer to an agent the person stopped (Tynn #1771): it is kept, and does not start the agent. */
export const keptWords = (name: string | null): string => `Kept. ${name ?? 'The agent'} reads it when you start it.`;

export interface KeptAnswerProps {
    readonly agentId: string;
    readonly name: string | null;
    /** Absent: this window may not start it. */
    readonly onStart?: (() => unknown) | undefined;
    readonly onClose: () => void;
    /** On a phone: a finger's height. */
    readonly touch?: boolean;
}

/** What is said after that answer, with Start beside it, wherever the person answered: this window, the question window, the phone. */
export function KeptAnswer({ agentId, name, onStart, onClose, touch = false }: KeptAnswerProps) {
    return (
        <div role="status" data-answer-kept={agentId} className="flex min-h-8 shrink-0 items-center gap-3 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-1 text-[12px] text-[var(--fg-2)]">
            <Icon name="check" size="xs" className="shrink-0 text-[var(--success)]" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{keptWords(name)}</span>
            {onStart ? (
                <HostButton action="agent.start" of={agentId} type="button" size="xs" icon="play" data-action="kept-start" run={onStart} className={`shrink-0 rounded-md border border-[var(--border-1)] px-2 py-0.5 text-[11px] hover:bg-[var(--bg-2)] ${touch ? 'min-h-11' : ''}`}>Start</HostButton>
            ) : null}
            <Button variant="ghost" size="xs" icon="x" type="button" data-action="kept-close" aria-label="Close" onClick={onClose} className={`shrink-0 p-0 text-[var(--fg-4)] hover:bg-transparent hover:text-[var(--fg-2)] ${touch ? 'min-h-11 min-w-11' : 'h-auto'}`} />
        </div>
    );
}
