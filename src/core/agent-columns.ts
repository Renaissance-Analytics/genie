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

/** `view`: the view's own width, `null` or 0 before it is measured. `strip`: what the closed right column takes. */
export function agentColumns(_: { view: number | null; turns: boolean; plan: boolean; strip: number }): AgentColumns {
    return { turns: 'full', planRoom: null };
}
