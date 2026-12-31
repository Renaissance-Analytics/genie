/** How far from its own clock Tynn takes a key's proof, or a time it is told. */
export const TYNN_CLOCK_SLACK_MS = 5 * 60_000;

/**
 * How far this machine's clock is off Tynn's, when that is why Tynn refused (Tynn #1574, #1650): `date` is Tynn's own time, on its
 * answer. Null = the clock is not why, or it cannot be known.
 */
export function clockOff(status: number, date: string | null, now: number): { readonly by: string; readonly ahead: boolean } | null {
    // What Tynn answers a proof or a time it does not take.
    if (![401, 404, 422].includes(status)) return null;
    const off = now - Date.parse(date ?? ''), minutes = Math.round(Math.abs(off) / 60_000);
    // Tynn's time is in whole seconds.
    if (!(Math.abs(off) > TYNN_CLOCK_SLACK_MS - 2_000)) return null;
    return { by: minutes < 120 ? `${minutes} minutes` : minutes < 48 * 60 ? `${Math.round(minutes / 60)} hours` : `${Math.round(minutes / 1440)} days`, ahead: off > 0 };
}
