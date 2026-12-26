import { Icon } from '@particle-academy/react-fancy';
import type { ChatContext } from '../../core/chat-view.js';
import { ProviderQuote } from './ProviderQuote.js';

/** Why an agent is broken, where no card says it: the same words in the desktop's chat and the phone's (Tynn #1220). */
export function FailureLine({ context }: { readonly context: ChatContext }) {
    const { stop, note, text } = context;
    return (
        <>
            <Icon name="circle-alert" size="xs" />
            {stop ? (
                // A PROVIDER STOP, in words (Tynn #859): what it means and what to do, and how often it has happened.
                <div data-chat-stop={stop.code} className="min-w-0 whitespace-normal font-sans">
                    {stop.words}
                    {stop.count > 1 ? <span data-chat-stop-count="" className="ml-2 rounded-full border border-[var(--danger)] px-1.5 font-mono">{stop.count} times</span> : null}
                    {/* The provider's own words (Tynn #921): a quote marked as the provider's, never Genie's sentence. */}
                    <ProviderQuote message={stop.providerMessage} details={stop.providerDetails} />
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
