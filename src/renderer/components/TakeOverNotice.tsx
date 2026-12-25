import { Button, Icon } from '@particle-academy/react-fancy';
import { HostButton } from './HostButton.js';
import type { TakeOverAsk } from '../use-take-overs.js';

/** One Take Over under the title bar, on any page (Tynn #1230): being opened, or why it did not, until read. */
export function TakeOverNotice({ ask, name, onAgain, onDismiss }: { ask: TakeOverAsk; name: string; onAgain?: ((agentId: string) => void) | undefined; onDismiss?: ((agentId: string) => void) | undefined }) {
    const opening = ask.refused === null;
    return (
        <div data-take-over-notice={opening ? 'opening' : 'refused'} role={opening ? 'status' : 'alert'} className="flex min-h-8 shrink-0 items-start gap-3 border-b border-[var(--border-1)] bg-[var(--bg-1)] px-4 py-1.5 text-[12px] leading-5 text-[var(--fg-2)]">
            <Icon name={opening ? 'loader' : 'circle-alert'} size="xs" className={`mt-1 shrink-0 ${opening ? 'animate-spin text-[var(--fg-3)]' : 'text-[var(--warning)]'}`} />
            <span className="min-w-0 flex-1 break-words">{opening ? `Opening ${name} in a terminal window… This can take up to 20 seconds.` : `${name}: ${ask.refused}`}</span>
            {!opening && onAgain ? <HostButton action="agent.take-over" of={ask.agentId} size="xs" type="button" data-action="take-over-again" run={() => onAgain(ask.agentId)} className="shrink-0">Try again</HostButton> : null}
            {opening ? null : <Button variant="ghost" size="xs" icon="x" type="button" data-action="dismiss-take-over" aria-label="Dismiss" onClick={() => onDismiss?.(ask.agentId)} className="h-auto shrink-0 p-0 text-[var(--fg-4)] hover:bg-transparent hover:text-[var(--fg-2)]" />}
        </div>
    );
}
