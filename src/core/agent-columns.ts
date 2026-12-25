import { INDEX_FULL_WIDTH, INDEX_NUMBERS_WIDTH } from './index-column.js';
import { PLAN_WIDTH_DEFAULT, PLAN_WIDTH_MIN } from './plan-column.js';

/**
 * WHO GIVES WAY IN A NARROW AGENT VIEW (Tynn #1223). At 1280 px wide, with the chat and the Active Plan open, the view has
 * 552 px: the turns column took 216 of them and the plan 260, and the agent's own work got 76. Its cards could not be read.
 *
 * The work keeps WORK_KEEP. First the turns column goes to its numbers; then the plan narrows, down to its floor. Neither is
 * taken away, and what the person chose is never written over: with more room both are as they left them.
 */
export const WORK_KEEP = 400;
/** Narrower than this, the plan column is not drawn at all (Tynn #1062). */
export const PLAN_HIDDEN_BELOW = 520;

export interface AgentColumns {
    /** The turns column: whole, or its numbers. */
    readonly turns: 'full' | 'numbers';
    /** The widest the plan column may be drawn; `null` = no limit. */
    readonly planRoom: number | null;
}

/**
 * THE LIMITS ARE WHAT FITS, NOT A WINDOW'S SIZE (Tynn #1297, #1306). With the chat and the plan open the work has 400 px at 1440 and
 * 717 at 1920, the view 712 and 1192.
 *
 * The work draws its rows for a narrow column: on one line, 25 letters beside the time, the icon, the kind and the longest end
 * (`+128 −45 applied`) take 502. The same number is in the classes of the rows and the turn cards.
 */
export const WORK_NARROW_BELOW = 520;
/**
 * Narrower than this, the find box has a line of its own and the filters stand under it (Tynn #1306): beside it, with a figure of one
 * digit each, they take 754. With longer figures they go to a second line at any width. The same number is in ChipsRow's classes.
 */
export const WORK_FILTERS_BELOW = 770;
/**
 * Narrower than this, the bar folds what does not fit into its ⋯ menu: its right end with every word takes 416, and the tabs need
 * the rest for the agent's name between the views' icons. The same number is in TopBar's classes.
 */
export const BAR_FOLDS_BELOW = 820;
export const barFolds = (view: number | null): boolean => view !== null && view > 0 && view < BAR_FOLDS_BELOW;

/** `view`: the view's own width, `null` or 0 before it is measured. `strip`: what the closed right column takes. */
export function agentColumns({ view, turns, plan, strip }: { view: number | null; turns: boolean; plan: boolean; strip: number }): AgentColumns {
    if (view === null || view <= 0) return { turns: 'full', planRoom: null };
    const room = view - strip;
    const planTakes = plan && view >= PLAN_HIDDEN_BELOW ? PLAN_WIDTH_DEFAULT : 0;
    const full = room - planTakes - INDEX_FULL_WIDTH >= WORK_KEEP;
    const left = room - (turns ? (full ? INDEX_FULL_WIDTH : INDEX_NUMBERS_WIDTH) : 0);
    return { turns: full ? 'full' : 'numbers', planRoom: Math.max(PLAN_WIDTH_MIN, left - WORK_KEEP) };
}
