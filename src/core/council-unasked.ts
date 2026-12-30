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

/** How it was, and how it is while the vote is open. `one`: said of a single member. */
const WORDS: Readonly<Record<Unasked, { readonly was: string; readonly one?: string; readonly is: string }>> = {
    places: { was: 'too many agents were running', is: 'Too many agents are running. It is asked when a place is free.' },
    safe_mode: { was: 'Genie was in safe mode', is: 'Genie is in safe mode. It is asked when that ends.' },
    asleep: { was: 'their workspace was asleep', one: 'its workspace was asleep', is: 'Its workspace is asleep. It is asked when you wake it.' },
    not_here: { was: 'their workspace was not here', one: 'its workspace was not here', is: 'Its workspace is not here.' },
    not_taken: { was: 'their session did not take the request', one: 'its session did not take the request', is: 'Its session has not taken the request yet.' },
};
const was = (because: Unasked, single: boolean): string => (single ? WORDS[because].one : undefined) ?? WORDS[because].was;

/** How many could not be asked and why; '' for none. */
export function notAskedWords(all: readonly Unasked[]): string {
    return [...new Set(all)].map((because) => {
        const n = all.filter((b) => b === because).length;
        return `${n === 1 ? '1 member' : `${n} members`} could not be asked: ${was(because, n === 1)}.`;
    }).join(' ');
}

/** Of one member, on the page: while the vote is `open`, and after it. */
export function waitsWords(because: Unasked, open: boolean): { readonly label: string; readonly why: string } {
    if (open) return { label: because === 'asleep' ? 'Asleep' : 'Not asked yet', why: WORDS[because].is };
    const why = was(because, true);
    return { label: because === 'asleep' ? 'Asleep' : 'Could not be asked', why: `${why[0]!.toUpperCase()}${why.slice(1)}.` };
}
