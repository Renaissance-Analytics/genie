/**
 * A SWITCH OF ACCOUNTS MOVES EVERY AGENT (Tynn #1248): WHEN one goes, and the words for where it is. One that works goes within moments;
 * one that does not goes with its next work (Tynn #1480), so a switch starts nothing for an agent that has nothing to do.
 *
 * A move ends the agent's process and starts it again on the new account, on the same conversation. It goes at the end of the tool
 * call the agent is in, and {@link MOVE_BOUND_MS} after the switch at the latest; then a call that is still running is ended, and
 * named to the new run. Its helpers and its background commands hold it while the old account has room (Tynn #1542, core/move-hold.ts);
 * the rest of its turn and its scheduled jobs do not (core/cut-work.ts hands over what a move cuts).
 */

import { clockAmPm } from './clock-words.js';
import { HOLD_LEFT_PCT, type MoveHold } from './move-hold.js';

/** How long after the switch, or after what held the move is over, a call that is still running may hold it. */
export const MOVE_BOUND_MS = 30_000;
/** How much longer a file edit may: it is not cut half written, and one that takes a minute more is not writing. */
export const MOVE_EDIT_MS = 60_000;
/** Between a call's end and the move, so the provider has written the call's result to its conversation. */
export const MOVE_SETTLE_MS = 250;
/** Between two agents' moves on this machine: they do not all start at once. */
export const MOVE_GAP_MS = 1_500;

/**
 * `now`, or what it waits for: `step` (its call, or the first sign of a turn just opened), `edit`, `start` (it is still coming up),
 * `cooling` (Claude may still open a turn for what it took mid-turn); and, with no time limit: `answer` (the person's, to an
 * approval), `message` (nothing runs, and its failure is on screen), `account` (a sign-in or an update has the new account's folder) and
 * `quiet` (Genie goes back to an account by itself, and cuts nothing for it: Tynn #1428) and `work` (it does nothing now: Tynn #1480).
 * `holds`: its helpers or its commands are at work, for as long as core/move-hold.ts says (Tynn #1542).
 */
export type MoveWhen = 'now' | 'step' | 'edit' | 'start' | 'cooling' | 'answer' | 'message' | 'account' | 'quiet' | 'work' | 'holds';

export interface MoveState {
    /** Its process is up and takes prompts. */
    readonly usable: boolean;
    readonly approval: boolean;
    readonly accountBusy: boolean;
    /** Held on the old account's limit with nothing working. */
    readonly limitIdle: boolean;
    readonly editing: boolean;
    readonly starting: boolean;
    readonly inTurn: boolean;
    /** A call of the turn is running. */
    readonly inCall: boolean;
    /** The provider has begun the turn: its prompt is in the conversation. */
    readonly begun: boolean;
    readonly cooling: boolean;
    /** Its last turn failed, and nothing of it runs or waits. */
    readonly failedIdle: boolean;
    /** {@link MOVE_BOUND_MS} is over; `last`: {@link MOVE_EDIT_MS} too. */
    readonly due: boolean;
    readonly last: boolean;
    /** Only on the way back (core/switch-back.ts): whether nothing of it runs, its background work included. Absent: somebody switched. */
    readonly quiet?: boolean | undefined;
    /** It does nothing and nothing waits for it: no turn, no background agent of its own at work, no message, no turn the old account cut. */
    readonly idle?: boolean | undefined;
    /** Its helpers or its commands hold it (core/move-hold.ts), and the old account has room for them. */
    readonly holds?: boolean | undefined;
}

export function moveWhen(s: MoveState): MoveWhen {
    if (!s.usable) return 'message';
    // One the old account's limit holds has nothing to lose there.
    if (s.quiet === false && !s.limitIdle) return 'quiet';
    if (s.holds === true && !s.limitIdle) return 'holds';
    // The process that asked is the one the answer goes to: it is never ended with a question open.
    if (s.approval) return 'answer';
    if (s.idle === true) return 'work';
    if (s.accountBusy) return 'account';
    if (s.editing && !s.last) return 'edit';
    if (s.limitIdle || s.due) return s.failedIdle ? 'message' : 'now';
    if (s.starting) return 'start';
    if (s.inTurn) return s.inCall || !s.begun ? 'step' : 'now';
    if (s.cooling) return 'cooling';
    return s.failedIdle ? 'message' : 'now';
}

/** What it waits for with no time limit: the header says so. */
export type MoveAfter = 'answer' | 'message' | 'account';
export const moveAfter = (when: MoveWhen): MoveAfter | undefined => (when === 'answer' || when === 'message' || when === 'account' ? when : undefined);

const AFTER: Record<MoveAfter, string> = { answer: ' after you answer', message: ' with your next message', account: ' once it is ready' };

/** On "Move now", for an agent whose helpers or commands hold its move. */
export const MOVE_NOW_TITLE = 'Move it now: what it runs is stopped, and it starts that again';

/** What holds the move, and until when at the latest: "when its 3 helpers are done, by 2:50 PM at the latest" (Tynn #1542). */
export function holdWords(h: MoveHold): string {
    const some = (n: number, one: string): string[] => (n === 0 ? [] : [n === 1 ? `its ${one}` : `its ${n} ${one}s`]);
    const what = [...some(h.helpers, 'helper'), ...some(h.commands, 'command')].join(' and ');
    return `when ${what} ${h.helpers + h.commands === 1 ? 'is' : 'are'} done${h.until === null ? '' : `, by ${clockAmPm(h.until)} at the latest`}`;
}

/** The account line of an agent that is not staying: the header's and the Dashboard's words, and what they mean, on hover. */
export function accountLine(a: { readonly label: string; readonly movesTo?: string | undefined; readonly after?: MoveAfter | undefined; /** Genie went back by itself (Tynn #1428). Apart from `after`: an older window would read it as "undefined". */ readonly whenQuiet?: boolean | undefined; /** It does nothing now (Tynn #1480). Apart from `after` for the same reason. */ readonly withWork?: boolean | undefined; /** Its helpers or commands hold it (Tynn #1542). */ readonly holds?: MoveHold | undefined; readonly restarting?: boolean | undefined }): { words: string; title: string; warn: boolean } {
    if (a.restarting) return { words: `Restarting on ${a.label}`, title: `Its process starts again on ${a.label}, and it carries on by itself`, warn: true };
    if (a.movesTo === undefined) return { words: `On ${a.label}`, title: `Running on ${a.label}`, warn: false };
    if (a.withWork) return { words: `Switching to ${a.movesTo} with its next work`, title: `It is not working, so it stays on ${a.label} until there is something for it to do. Its next message, mail or flow step runs on ${a.movesTo}, in this same chat`, warn: false };
    if (a.holds) return { words: `Switching to ${a.movesTo} ${holdWords(a.holds)}`, title: `Running on ${a.label} until then, and what you send goes on there. It moves sooner if ${a.label} has ${HOLD_LEFT_PCT}% or less left`, warn: false };
    const why = a.after === 'answer' ? 'It moves once you have answered what it asks and that step is over'
        : a.after === 'message' ? 'It is not working. Your next message goes to the new account'
        : a.after === 'account' ? `A sign-in or an update is using ${a.movesTo}; it moves when that is over`
        : a.whenQuiet ? `Genie went back to ${a.movesTo} by itself, so nothing is cut for it: it moves once its turn and what it runs in the background are over`
        : 'It moves when the step it is in is over, after 30 seconds at the latest, and carries on by itself. Many agents move one after another';
    return { words: `Switching to ${a.movesTo}${a.after ? AFTER[a.after] : a.whenQuiet ? ' when it is quiet' : ''}`, title: `Running on ${a.label}. ${why}.`, warn: true };
}

/** The panel's line for the agents not yet on the active account. */
export function switchingWords(count: number, to: string, after?: MoveAfter, how: 'quiet' | 'work' | null = null): string {
    const agents = `${count} ${count === 1 ? 'agent' : 'agents'}`;
    if (after === 'answer') return `${agents} ${count === 1 ? 'switches' : 'switch'} to ${to} after you answer`;
    if (after === 'message') return `${agents} ${count === 1 ? 'switches' : 'switch'} to ${to} with your next message`;
    if (after === 'account') return `${agents} ${count === 1 ? 'switches' : 'switch'} to ${to} once it is ready`;
    if (how === 'work') return `${agents} ${count === 1 ? 'switches' : 'switch'} to ${to} with ${count === 1 ? 'its' : 'their'} next work`;
    if (how === 'quiet') return `${agents} ${count === 1 ? 'follows' : 'follow'} to ${to} when ${count === 1 ? 'it is' : 'they are'} quiet`;
    return `${agents} switching to ${to}`;
}

/** The steps, as the agent's chat says them. */
export const restartingWords = (to: string, fresh: boolean): string => `Restarting on ${to}${fresh ? ' with a new chat' : ''}.`;
export const runningWords = (to: string): string => `Running on ${to} now.`;
