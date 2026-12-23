import { Icon } from '@particle-academy/react-fancy';
import type { McpProblem } from '../../core/genie-mcp-wait.js';

/**
 * A HELD START'S WORDS (Tynn #1159, core/start-refused.ts): Genie is checking or updating the agent's CLI and the agent starts
 * by itself. Progress in a neutral colour with a spinner, never the red of a start that failed. The host takes the words away
 * when the agent starts, and this goes with them.
 */
export function StartHeld({ words, spin = true, className = '' }: { words: string; /** `false`: nothing is under way any more, only said. */ spin?: boolean; className?: string }) {
    return (
        <div data-start-held="" role="status" className={`flex items-start gap-2 text-[12px] text-[var(--fg-2)] ${className}`}>
            <Icon name={spin ? 'loader' : 'info'} size="xs" className={`mt-0.5 shrink-0 ${spin ? 'animate-spin ' : ''}text-[var(--fg-3)]`} />
            <span className="min-w-0">{words}</span>
        </div>
    );
}

export interface HeldRetry { readonly trying: boolean; readonly run: () => void }

/** As it is now: no button. */
export function mcpRetryOf(_problem: McpProblem | null | undefined, _act: ((action: { kind: 'integrations.mcpRetry' }) => unknown) | undefined): HeldRetry | undefined { return undefined; }
