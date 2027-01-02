import { Icon } from '@particle-academy/react-fancy';
import type { ChatContext } from '../../core/chat-view.js';
import { FRESH_FIX } from '../../core/provider-stops.js';
import { HostButton } from './HostButton.js';
import { ProviderQuote } from './ProviderQuote.js';

/** Why an agent is broken, where no card says it: the same words in the desktop's chat and the phone's (Tynn #1220). */
export function FailureLine({ context, agentId, onFresh }: { readonly context: ChatContext; readonly agentId?: string | undefined; /** Absent: this window may not. */ readonly onFresh?: (() => unknown) | undefined }) {
    const { stop, note, text } = context;
    return (
        <>
            <Icon name="circle-alert" size="xs" />
            {stop ? (
                // A PROVIDER STOP, in words (Tynn #859): what it means and what to do, and how often it has happened.
                <div data-chat-stop={stop.code} data-chat-stop-next={stop.next} className="min-w-0 whitespace-normal font-sans">
                    {/* What comes of it, first (Tynn #1804). */}
                    {stop.next ? <p className="font-medium">{stop.next === 'goes-on' ? 'Stopped by its provider. It goes on with the next message.' : 'Stopped twice in a row by its provider. It waits for you, and its mail waits too: write to it, or start again without what was stopped.'}</p> : null}
                    {stop.words}
                    {stop.count > 1 ? <span data-chat-stop-count="" className={`ml-2 whitespace-nowrap rounded-full border px-1.5 font-mono ${stop.next === 'goes-on' ? 'border-[var(--warning)]' : 'border-[var(--danger)]'}`}>{stop.count} times this session</span> : null}
                    {/* The provider's own words (Tynn #921): a quote marked as the provider's, never Genie's sentence. */}
                    <ProviderQuote message={stop.providerMessage} details={stop.providerDetails} />
                    {stop.next === 'waits' && onFresh ? (
                        <HostButton type="button" size="xs" action="agent.restart" of={agentId} data-chat-stop-fresh="" className="mt-1.5" run={onFresh}>{FRESH_FIX}</HostButton>
                    ) : null}
                </div>
            ) : (
                <div className="min-w-0">
                    <span>{text.replace(/^Broken · /, '')}</span>
                    {note ? <p data-failure-note="" className="mt-1 whitespace-normal font-sans text-[12px] text-[var(--fg-1)] [overflow-wrap:anywhere]">{note}</p> : null}
                </div>
            )}
        </>
    );
}
