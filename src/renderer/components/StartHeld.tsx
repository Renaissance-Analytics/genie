import { HostButton } from './HostButton.js';
import { Icon } from '@particle-academy/react-fancy';
import type { McpProblem } from '../../core/genie-mcp-wait.js';

/**
 * A HELD START'S WORDS (Tynn #1159, core/start-refused.ts): Genie is checking or updating the agent's CLI and the agent starts
 * by itself. Progress in a neutral colour with a spinner, never the red of a start that failed. The host takes the words away
 * when the agent starts, and this goes with them.
 *
 * `retry` (Tynn #1230): what it waits for keeps failing. Genie goes on trying; the one button tries now.
 */
export function StartHeld({ words, spin = true, className = '', retry }: { words: string; /** `false`: nothing is under way any more, only said. */ spin?: boolean; className?: string; retry?: HeldRetry | undefined }) {
    const turns = retry ? retry.trying : spin;
    return (
        <div data-start-held="" role="status" className={`flex items-start gap-2 text-[12px] text-[var(--fg-2)] ${className}`}>
            <Icon name={turns ? 'loader' : 'info'} size="xs" className={`mt-0.5 shrink-0 ${turns ? 'animate-spin ' : ''}text-[var(--fg-3)]`} />
            <span className="min-w-0">{words}</span>
            {retry ? <McpRetryButton {...retry} /> : null}
        </div>
    );
}

export interface HeldRetry { readonly trying: boolean; readonly run: () => unknown }

/** An agent waits for Genie's own MCP and it cannot serve: its Try again, or nothing when this window may not or need not. */
export function mcpRetryOf(problem: McpProblem | null | undefined, act: ((action: { kind: 'integrations.mcpRetry' }) => unknown) | undefined): HeldRetry | undefined {
    return problem && act ? { trying: problem.trying, run: () => act({ kind: 'integrations.mcpRetry' }) } : undefined;
}

export function McpRetryButton({ trying, run }: HeldRetry) {
    return <HostButton action="mcp.retry" type="button" size="xs" data-action="mcp-retry" underWay={trying} run={run} className="ml-auto shrink-0">{trying ? 'Trying…' : 'Try again'}</HostButton>;
}
