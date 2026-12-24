/**
 * CLAUDE CODE'S OWN SETTINGS FILE, .claude.json, IS DAMAGED (Tynn #1226): Claude Code quits at every start until it is put
 * right. The file is the person's, so nothing is changed before a yes: the host first says what it would do (a plan), and
 * does it only when asked again with that same plan's `agreed`.
 */
export interface ClaudeConfigPlan {
    /** The name the damaged file is kept under, beside where it was. */
    readonly kept: string;
    /** When Claude Code made the copy that is put back (ms); `null` = there is none, so it starts with default settings. */
    readonly copiedAt: number | null;
    /** What a yes agrees to: this damaged file and this copy, no other. */
    readonly agreed: string;
}

/** `done`: the file can be read now (`put` = what was changed; `null` = nothing had to be). Otherwise the plan to agree to. */
export type ClaudeConfigRepair =
    | { readonly ok: true; readonly done: true; readonly put: 'copy' | 'defaults' | null }
    | { readonly ok: true; readonly done: false; readonly plan: ClaudeConfigPlan }
    | { readonly ok: false; readonly reason: string };

/** The plan in words, with the button that agrees to it. */
export function repairAsk(plan: ClaudeConfigPlan, when: (ms: number) => string = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })): { readonly words: string; readonly yes: string } {
    return plan.copiedAt === null
        ? { words: `There is no copy to put back, so Claude Code will start with default settings and may ask you to sign in again. Genie keeps the damaged file as ${plan.kept}.`, yes: 'Start with default settings' }
        : { words: `Genie will put back Claude Code’s own copy from ${when(plan.copiedAt)}. The damaged file is kept beside it as ${plan.kept}.`, yes: 'Put the copy back' };
}

/** What was done, once it is; `null` = nothing had to be. */
export const repairedWords = (put: 'copy' | 'defaults' | null): string =>
    put === 'copy' ? 'The copy was put back.' : put === 'defaults' ? 'Claude Code has its default settings again.' : 'The file can be read again.';

/** The same in the agent's chat, where it is read later and by itself. */
export const repairedNotice = (put: 'copy' | 'defaults'): string =>
    put === 'copy' ? 'Genie put back Claude Code’s own copy of its settings file, .claude.json. The damaged one is kept beside it.'
        : 'Genie put Claude Code’s damaged settings file, .claude.json, aside under a new name beside it. Claude Code starts with default settings.';
