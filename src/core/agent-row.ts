import { limitShort } from './limit-words.js';
import type { HeaderActions, StatePill } from './agent-view.js';
import type { LiveSession } from './roster.js';

/**
 * THE THIN ROW OVER AN AGENT'S WORK (Tynn #1664; the owner: "the agent pulse ui can be a thin row above the workstream panel"). It says
 * the turn and draws the pulse, and what needs the person stands in the pulse's place with the button that settles it. Of one height
 * always, so nothing under it moves.
 */
export type RowAct = 'login' | 'replace-key' | 'retry-account' | 'restart' | 'open-tui' | 'resume-limit' | 'move-now';
export interface RowSays {
    readonly tone: 'warn' | 'bad';
    readonly words: string;
    /** In a narrow row, where the whole would be cut to a stump: the whole is its tooltip. */
    readonly short: string;
    readonly title: string;
    /** What the words leave out, for who has no mouse: read out in the row, and the first line of the "⋯" menu. */
    readonly more: string | null;
    /** A time that runs, beside the words. */
    readonly elapsed: string | null;
    readonly acts: readonly RowAct[];
}

export interface RowFacts {
    readonly session: LiveSession | null;
    readonly pill: StatePill;
    readonly actions: HeaderActions;
    /** What is said of its account (core/account-move.ts `accountLine`). */
    readonly account: { readonly words: string; readonly title: string; readonly warn: boolean } | null;
}

/** What stands in the pulse's place; `null` = the pulse. */
export function rowSays({ session, pill, actions, account }: RowFacts): RowSays | null {
    const stays = session?.account?.stays;
    const acts: RowAct[] = [
        ...(actions.login ? ['login' as const] : []), ...(actions.replaceKey ? ['replace-key' as const] : []), ...(actions.retryAccount ? ['retry-account' as const] : []),
        // One that starts fresh on the other account needs no restart on this one beside it.
        ...(actions.openTerminal ? [...(actions.moveNow ? [] : ['restart' as const]), 'open-tui' as const] : []),
        ...(actions.resumeLimit ? ['resume-limit' as const] : []), ...(actions.moveNow ? ['move-now' as const] : []),
    ];
    const says = (tone: RowSays['tone'], words: string, short: string, title = pill.title ?? (pill.short === undefined ? words : pill.word), elapsed = pill.elapsed, more = title === words ? null : title): RowSays => ({ tone, words, short, title, more, elapsed, acts });
    if (session?.pendingApproval) return says('warn', 'Waits for your answer', 'Your answer', pill.word, undefined, null);
    // The state alone: the reason, however long, stands in the card under the row (`more` has it on the views with no card).
    const state = pill.short ?? pill.word;
    if (actions.resumeLimit) return says('warn', limitShort(session?.limit) ?? state, 'Rate limit', [pill.word, pill.title].filter(Boolean).join('. '));
    if (actions.retryAccount) return says('bad', state, 'Account paused');
    if (actions.login) return says('warn', 'Signed out. Log in to go on', 'Signed out', undefined, null);
    if (actions.replaceKey) return says('warn', 'API key refused', 'Key refused');
    if (actions.openTerminal || pill.tone === 'bad') return says('bad', state, pill.word.split(' · ')[0]!);
    if (stays) return says('warn', `Stays on ${session!.account!.label}: ${stays.why}`, 'Did not move', `It did not move to ${stays.label}: ${stays.why}. Restart on ${stays.label} now starts a new chat there.`, null);
    // A move under way (Tynn #1297): for as long as it takes.
    if (account?.warn) return says('warn', account.words, account.words, account.title);
    return null;
}

/** THE BAR'S ONE PLACE FOR THE TURN'S STOP OR THE AGENT'S START, never both: of one width whatever it holds, `null` too. */
export function barPlace({ actions, comes, chatShown }: { readonly actions: HeaderActions; /** Its start is under way: nothing to press. */ readonly comes: boolean; /** This agent's chat is on the page, with the turn's Stop in it. */ readonly chatShown: boolean }): 'stop' | 'start' | null {
    if (actions.stop) return chatShown ? null : 'stop';
    return actions.start && !actions.login && !comes ? 'start' : null;
}

const at = (ms: number): string => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });

/** The turn in few words, beside the pulse. `endedAt`: when its last turn ended, where that is known. */
export function turnWords({ session, pill, turns, endedAt }: { readonly session: LiveSession | null; readonly pill: StatePill; readonly turns: number; readonly endedAt: number | null }): string {
    const working = session?.running === true && session.turnState === 'working';
    if (working && pill.elapsed !== null) return session.compactingSince != null ? 'Compacting' : `Turn ${turns}`;
    const over = session?.running === true && turns > 0 && endedAt !== null && (session.background ?? 0) === 0 && (pill.tone === 'muted' || pill.tone === 'cool') && session.starting !== true;
    return over ? `Turn ${turns} ended ${at(endedAt)}` : pill.word;
}
