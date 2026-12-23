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
export function repairAsk(_plan: ClaudeConfigPlan, _when?: (ms: number) => string): { readonly words: string; readonly yes: string } {
    return { words: '', yes: '' };
}
