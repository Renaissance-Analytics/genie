import { Button, Icon } from '@particle-academy/react-fancy';
import { chatStripWords, type ChatStripView } from '../../core/narrow-window.js';

/**
 * THE CHAT, FOLDED (Tynn #1306): in a narrow window it is this strip at the right edge, and one click opens it over the page.
 * Whatever waits for the person in it is said here, in the colours it has everywhere else: a folded chat buries nothing.
 */
export function ChatStrip({ onOpen, hidden, ...view }: ChatStripView & { onOpen: () => void; hidden: boolean }) {
    const words = chatStripWords(view);
    return (
        <Button variant="ghost" size="xs" labelClassName="contents" type="button" data-chat-strip="" aria-label={words} title={words} onClick={onOpen}
            className={`flex h-full w-full flex-col items-center justify-start gap-2 rounded-none border-l border-[var(--border-1)] bg-[var(--surface)] px-0 py-3 text-[var(--fg-2)] hover:bg-[var(--bg-2)]${hidden ? ' invisible' : ''}`}>
            <Icon name="message-square" size="sm" />
            {view.approvals > 0 ? (
                <span data-chat-strip-approvals="" className="flex flex-col items-center gap-0.5 rounded-md border border-[var(--warning)]/40 bg-[var(--warning)]/15 px-1 py-1 font-mono text-[11px] font-semibold text-[var(--warning)]">
                    <Icon name="circle-help" size="xs" />{view.approvals}
                </span>
            ) : null}
            {view.waits ? <span data-chat-strip-waits="" className="flex rounded-md bg-[var(--warning)]/15 p-1 text-[var(--warning)]"><Icon name="circle-alert" size="xs" /></span> : null}
            {view.unread > 0 ? <span data-chat-strip-unread="" className="rounded-sm bg-[var(--warning)]/15 px-1 font-mono text-[11px] text-[var(--warning)]">{view.unread}</span> : null}
            {view.working ? <span data-chat-strip-working="" aria-hidden="true" className="size-2 shrink-0 rounded-full bg-[var(--accent)] motion-safe:animate-pulse" /> : null}
            <span className="min-h-0 truncate text-[12px] font-medium [writing-mode:vertical-rl]">{view.name}</span>
        </Button>
    );
}
