import { useState } from 'react';
import { Button, Icon } from '@particle-academy/react-fancy';
import { HostButton } from './HostButton.js';
import type { TakeOverAsk } from '../use-take-overs.js';

/** One Take Over under the title bar, on any page (Tynn #1230): being opened, or why it did not, until read. */
export function TakeOverNotice({ ask, name, nodes, onAgain, onSignIn, onNavigate, onClose }: { ask: TakeOverAsk; name: string; /** How many Node.js versions Genie has installed; absent: not known yet. */ nodes?: number | undefined; onAgain?: ((agentId: string) => void) | undefined; onSignIn?: ((agentId: string) => unknown) | undefined; onNavigate?: ((route: string) => void) | undefined; onClose?: ((agentId: string) => void) | undefined }) {
    const opening = ask.refused === null;
    // One more than the first number known since it was refused: what it missed is there now.
    const [first, setFirst] = useState<{ readonly ask: TakeOverAsk; readonly nodes: number } | null>(null);
    if (nodes !== undefined && first?.ask !== ask) setFirst({ ask, nodes });
    const there = ask.needs === 'node' && nodes !== undefined && first?.ask === ask && nodes > first.nodes;
    return (
        <div data-take-over-notice={opening ? 'opening' : 'refused'} role={opening ? 'status' : 'alert'} className="@container shrink-0 border-b border-[var(--border-1)] bg-[var(--bg-1)] text-[12px] leading-5 text-[var(--fg-2)]">
            <div className="flex min-h-8 items-start gap-3 px-4 py-1.5">
                {there ? <Icon name="check" size="xs" data-take-over-there="" className="mt-1 shrink-0 text-[var(--success)]" />
                    : <Icon name={opening ? 'loader' : 'circle-alert'} size="xs" className={`mt-1 shrink-0 ${opening ? 'animate-spin text-[var(--fg-3)]' : 'text-[var(--warning)]'}`} />}
                {/* Where the line is narrow its buttons stand under the words, so that the words have the whole of it (Tynn #1767). */}
                <div className="flex min-w-0 flex-1 flex-col gap-1.5 @xl:flex-row @xl:gap-3">
                    <span data-take-over-words="" className="min-w-0 break-words @xl:flex-1">{opening ? `Opening ${name} in a terminal window… This can take a few seconds.` : `${name}: ${there ? 'Node.js is installed now. Try again.' : ask.refused}`}</span>
                    {opening ? null : <div data-take-over-do="" className="flex shrink-0 flex-wrap items-start gap-3">
                        {/* It stays while that is installed, and is asked again from here (Tynn #1767). */}
                        {ask.needs && onNavigate ? <Button size="xs" icon="wrench" type="button" data-action="take-over-toolchain" onClick={() => onNavigate(`genie://settings/toolchain?tool=${ask.needs}`)} className="shrink-0">Open Toolchain</Button> : null}
                        {ask.signIn && onSignIn ? <HostButton action="agent.sign-in" of={ask.agentId} size="xs" type="button" data-action="sign-in-again" run={async () => { const answer = await onSignIn(ask.agentId); if ((answer as { ok?: boolean } | undefined)?.ok === true) onClose?.(ask.agentId); return answer; }} className="shrink-0">Try again</HostButton> : null}
                        {!ask.signIn && onAgain ? <HostButton action="agent.take-over" of={ask.agentId} size="xs" type="button" data-action="take-over-again" run={() => onAgain(ask.agentId)} className="shrink-0">Try again</HostButton> : null}
                    </div>}
                </div>
                {opening ? null : <Button variant="ghost" size="xs" icon="x" type="button" data-action="dismiss-take-over" aria-label="Dismiss" onClick={() => onClose?.(ask.agentId)} className="h-auto shrink-0 p-0 text-[var(--fg-4)] hover:bg-transparent hover:text-[var(--fg-2)]" />}
            </div>
        </div>
    );
}
