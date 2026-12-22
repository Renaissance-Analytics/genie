/**
 * AN UPDATE THAT FAILED IS NOT RUN AGAIN AT EVERY START (Tynn #1155). The start's update of a provider CLI holds the host
 * for as long as it takes; one that failed for this version, from this version, waits before it is tried by itself again:
 * a day, then three, then seven each time it fails the same way. Another version, installed or offered, is another update and
 * runs at once, and so does the person's Retry. Pure; `main/cli-update-failures.ts` keeps it.
 */
export interface CliUpdateFailure {
    readonly from: string | null;
    readonly to: string;
    readonly reason: string;
    readonly at: number;
    /** How many times in a row it failed this same way. */
    readonly times: number;
}

const DAY = 86_400_000;
const WAITS = [DAY, 3 * DAY, 7 * DAY] as const;

/** When the start tries it again. */
export const retryAt = (f: CliUpdateFailure): number => f.at + WAITS[Math.min(Math.max(f.times, 1), WAITS.length) - 1]!;

export const sameUpdate = (f: CliUpdateFailure, from: string | null, to: string): boolean => f.from === from && f.to === to;

/** Whether the start leaves this update for now. A failure from the future (a clock set back) holds nothing. */
export function heldBack(f: CliUpdateFailure | null, from: string | null, to: string, now: number): f is CliUpdateFailure {
    return f !== null && sameUpdate(f, from, to) && now >= f.at && now < retryAt(f);
}

export function nextFailure(previous: CliUpdateFailure | null, update: { readonly from: string | null; readonly to: string; readonly reason: string }, now: number): CliUpdateFailure {
    const again = previous !== null && sameUpdate(previous, update.from, update.to) && previous.reason === update.reason;
    return { ...update, at: now, times: again ? previous.times + 1 : 1 };
}
