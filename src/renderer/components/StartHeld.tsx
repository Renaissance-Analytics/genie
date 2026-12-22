import { Icon } from '@particle-academy/react-fancy';

/**
 * A HELD START'S WORDS (Tynn #1159, core/start-refused.ts): Genie is checking or updating the agent's CLI and the agent starts
 * by itself. Progress in a neutral colour with a spinner, never the red of a start that failed. The host takes the words away
 * when the agent starts, and this goes with them.
 */
export function StartHeld({ words, className = '' }: { words: string; className?: string }) {
    return (
        <div data-start-held="" role="status" className={`flex items-start gap-2 text-[12px] text-[var(--fg-2)] ${className}`}>
            <Icon name="loader" size="xs" className="mt-0.5 shrink-0 animate-spin text-[var(--fg-3)]" />
            <span className="min-w-0">{words}</span>
        </div>
    );
}
