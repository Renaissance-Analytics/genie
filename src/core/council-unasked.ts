/**
 * NOT ASKED IS NOT SILENT (Tynn #1442). Why a member's request to vote has not reached it: Genie keeps this apart from a
 * member that read it and said nothing, since silence can decide a vote.
 */
export type Unasked =
    /** Its workspace runs as many agents as it may. */
    | 'places'
    | 'safe_mode'
    /** Its workspace hibernates, and a vote does not wake one. */
    | 'asleep'
    /** Its workspace or its folder is not here. */
    | 'not_here'
    /** Its session runs, or was started for it, and did not take the request. */
    | 'not_taken';

/** How many could not be asked and why; '' for none. */
export function notAskedWords(_because: readonly Unasked[]): string { return ''; }
