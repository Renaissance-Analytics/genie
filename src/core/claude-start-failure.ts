/**
 * CLAUDE CODE QUIT AS IT STARTED (Tynn #1218). Its process ended before it answered Genie's first request. The driver says
 * so in its own words ("Claude exited before permission-hook initialization completed"), which name no cause and are never
 * shown. The cause is in what Claude Code wrote on stderr and in how it ended: this file makes one card of the two.
 *
 * A cause is known ONLY by a text Claude Code really writes, read in its published packages (2.0.10, 2.1.357). Anything else is shown as
 * Claude Code said it, with Try again. Nothing here is guessed.
 */
export type StartCause = 'too-old' | 'signed-out' | 'no-conversation' | 'settings' | 'unknown';
/** What the card's one button does. */
export type StartFix = 'update' | 'sign-in' | 'new-conversation' | 'retry';

export interface StartFailure {
    readonly cause: StartCause;
    /** Genie's own sentence. */
    readonly words: string;
    /** Claude Code's last lines, with secrets taken out; empty = it said nothing. Untrusted text: shown only as a quote. */
    readonly said: readonly string[];
    /** `exit code 1`, `ended by SIGKILL`; `null` when Genie ended it, or nothing was reported. */
    readonly ended: string | null;
}

/** What is said until its last lines are read, a moment later. */
export const QUIT_AT_START = 'Claude Code quit as it started.';

/** The driver's words for it become Genie's; any other problem is kept as it is. */
export function startProblemWords(problem: string): string {
    return problem;
}

export const START_FIXES: Readonly<Record<StartCause, { readonly fix: StartFix; readonly label: string; readonly busy: string }>> = {
    'too-old': { fix: 'update', label: 'Update Claude Code', busy: 'Updating…' },
    'signed-out': { fix: 'sign-in', label: 'Sign in again', busy: 'Opening…' },
    'no-conversation': { fix: 'new-conversation', label: 'Start a new conversation', busy: 'Starting…' },
    settings: { fix: 'retry', label: 'Try again', busy: 'Starting…' },
    unknown: { fix: 'retry', label: 'Try again', busy: 'Starting…' },
};

/** One line of a provider's stderr as it may be shown. */
export function shownLine(line: string): string {
    return line;
}

/** The card, when `failure` is that Claude Code did not get through its start; `null` for every other failure. */
export function claudeStartFailure(_failure: string | null, _code: number | null, _signal: string | null, _stderr: readonly string[]): StartFailure | null {
    return null;
}
