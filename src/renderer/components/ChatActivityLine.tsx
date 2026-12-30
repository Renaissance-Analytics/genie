import { Icon } from '@particle-academy/react-fancy';
import type { ChatActivity } from '../../core/chat-view.js';
import { formatElapsed } from '../toolchain-view.js';
import { useNow } from '../use-now.js';

/** Something the agent is in now: it moves, its words, and how long it has taken. A compaction's own line in the chat reads the same. */
export function ChatRunning({ words, since }: { words: string; since: number | null }) {
    const now = useNow(since !== null);
    return (
        <>
            <Icon name="loader" size="xs" className="shrink-0 animate-spin text-[var(--violet-400)]" />
            <span className="min-w-0 truncate">{words}</span>
            {since === null ? null : <span data-chat-elapsed="" aria-hidden="true" className="shrink-0 tabular-nums text-[var(--fg-4)]">{formatElapsed(now - since)}</span>}
        </>
    );
}

/**
 * THE END OF THE CHAT SAYS WHAT THE AGENT IS DOING (Tynn #1549), from a message until its answer is there. Its room is always kept, so nothing
 * above it moves when it comes or goes.
 */
export function ChatActivityLine({ activity }: { activity: ChatActivity | null | undefined }) {
    return (
        <div data-chat-activity={activity?.words ?? ''} role="status" className="flex h-5 shrink-0 items-center gap-2 font-mono text-[11px] text-[var(--fg-3)]">
            {!activity ? null : activity.still ? <><Icon name="clock" size="xs" className="shrink-0" /><span className="min-w-0 truncate">{activity.words}</span></> : <ChatRunning words={activity.words} since={activity.since} />}
        </div>
    );
}
