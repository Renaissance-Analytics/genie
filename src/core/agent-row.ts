import { clockOrDay } from './clock-words.js';
import { limitShort } from './limit-words.js';
import type { HeaderActions, StatePill } from './agent-view.js';
import type { LiveSession } from './roster.js';
import { turnIsOver } from './stream-event.js';
import type { TimedEvent } from './stream-view.js';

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
    /** The one that settles what the words say. `null`: nothing here does (an answer it waits for stands in its own card). */
    readonly first: RowAct | null;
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
    const stalled = !actions.openTerminal && !actions.retryAccount && actions.restart && pill.tone === 'bad';
    const acts: RowAct[] = [
        ...(actions.login ? ['login' as const] : []), ...(actions.replaceKey ? ['replace-key' as const] : []), ...(actions.retryAccount ? ['retry-account' as const] : []),
        // One that starts fresh on the other account needs no restart on this one beside it.
        ...(actions.openTerminal ? [...(actions.moveNow ? [] : ['restart' as const]), 'open-tui' as const] : []),
        // Stalled: its notice names Restart.
        ...(stalled ? ['restart' as const] : []),
        ...(actions.resumeLimit ? ['resume-limit' as const] : []), ...(actions.moveNow ? ['move-now' as const] : []),
    ];
    const says = (tone: RowSays['tone'], first: RowAct | null, words: string, short: string, title = pill.title ?? (pill.short === undefined ? words : pill.word), elapsed = pill.elapsed, more = title === words ? null : title): RowSays => ({ tone, words, short, title, more, elapsed, acts, first });
    if (session?.pendingApproval) return says('warn', null, 'Waits for your answer', 'Your answer', pill.word, undefined, null);
    // The state alone: the reason, however long, stands in the card under the row (`more` has it on the views with no card).
    const state = pill.short ?? pill.word;
    if (actions.resumeLimit) return says('warn', 'resume-limit', limitShort(session?.limit) ?? state, 'Rate limit', [pill.word, pill.title].filter(Boolean).join('. '));
    if (actions.retryAccount) return says('bad', 'retry-account', state, 'Account paused');
    if (actions.login) return says('warn', 'login', 'Signed out. Log in to go on', 'Signed out', undefined, null);
    if (actions.replaceKey) return says('warn', 'replace-key', 'API key refused', 'Key refused');
    if (actions.openTerminal || pill.tone === 'bad') return says('bad', actions.openTerminal && actions.moveNow ? 'move-now' : 'restart', state, pill.word.split(' · ')[0]!);
    if (stays) return says('warn', 'move-now', `Stays on ${session!.account!.label}: ${stays.why}`, 'Did not move', `It did not move to ${stays.label}: ${stays.why}. Restart on ${stays.label} now starts a new chat there.`, null);
    // A move under way (Tynn #1297): for as long as it takes.
    if (account?.warn) return says('warn', null, account.words, account.words, account.title);
    return null;
}

/** THE BAR'S ONE PLACE FOR THE TURN'S STOP OR THE AGENT'S START, never both: of one width whatever it holds, `null` too. */
export function barPlace({ actions, comes, chatShown }: { readonly actions: HeaderActions; /** Its start is under way: nothing to press. */ readonly comes: boolean; /** This agent's chat is on the page, with the turn's Stop in it. */ readonly chatShown: boolean }): 'stop' | 'start' | null {
    if (actions.stop) return chatShown ? null : 'stop';
    return actions.start && !actions.login && !comes ? 'start' : null;
}

/** What each button takes in a wide row, in px. A longest account's name for the last. */
const ACT_WIDE: Readonly<Record<RowAct, number>> = { login: 50, 'replace-key': 80, 'retry-account': 66, restart: 56, 'open-tui': 63, 'resume-limit': 84, 'move-now': 224 };
/** A view this wide and wider has the row's words whole (`@container` 640, and the row's own 12 px at its ends). */
const ROW_WIDE = 652;

/**
 * WHICH BUTTONS STAND IN THE ROW: the one that settles the first reason, and in a wide row a second where it fits beside the whole words.
 * Every other one goes to the top of the "⋯" menu, so none ever lies over the four views. `measured`: how wide the page is, `null` or 0
 * before it is laid out.
 */
export function rowActs(says: RowSays | null, measured: number | null, can: (act: RowAct) => boolean): { readonly row: readonly RowAct[]; readonly menu: readonly RowAct[] } {
    const acts = says?.acts.filter(can) ?? [], first = acts.find((act) => act === says!.first);
    if (says === null || first === undefined) return { row: [], menu: acts };
    const view = measured || Infinity, others = acts.filter((act) => act !== first), second = others[0], one = { row: [first], menu: others };
    if (second === undefined || view < ROW_WIDE) return one;
    // The views, the plan's button, the row's ends and the gaps between the three.
    const room = view - 304 - 24 - 12 - 16;
    const taken = 14 + 8 + Math.max(52, Math.min(200, says.words.length * 6.2)) + (says.elapsed === null ? 0 : 8 + 45) + 8 + ACT_WIDE[first] + 8 + ACT_WIDE[second];
    return taken <= room ? { row: [first, second], menu: others.slice(1) } : one;
}

/** When the last turn ended: the time of its own end, whatever rows came after. `null` where it has none of its own, or none with a time. */
export function turnEndedAt(rows: readonly TimedEvent[]): number | null {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
        const { event, at } = rows[i]!;
        if (turnIsOver(event)) return at;
        if (event.kind === 'turn') return null;
    }
    return null;
}

/** The turn in few words, beside the pulse. `endedAt`: when its last turn ended, `null` where that is not known. */
export function turnWords({ session, pill, turns, endedAt, now }: { readonly session: LiveSession | null; readonly pill: StatePill; readonly turns: number; readonly endedAt: number | null; readonly now: number }): string {
    const working = session?.running === true && session.turnState === 'working';
    if (working && pill.elapsed !== null) return session.compactingSince != null ? 'Compacting' : `Turn ${turns}`;
    const over = session?.running === true && turns > 0 && (session.background ?? 0) === 0 && (pill.tone === 'muted' || pill.tone === 'cool') && session.starting !== true;
    return over ? `Turn ${turns} ended${endedAt === null ? '' : ` ${clockOrDay(endedAt, now)}`}` : pill.word;
}
