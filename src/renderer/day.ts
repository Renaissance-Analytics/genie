/**
 * A day in words (Tynn #1640), in one place, because there are two kinds of day and each goes wrong when it is read as the
 * other. test/day-1640.test.tsx finds a place that does it by hand.
 *
 * - `plainDay`: a day somebody means as a day ("2026-11-28"; a release's start and end, which Tynn sends as midnight in UTC).
 *   It is that day for everybody. `new Date` would take it for midnight in UTC: the evening before everywhere west of it.
 * - `momentDay`: a full time (shipped, signed, made). It is the day it was for the person who reads it, which its first ten
 *   characters, the day in UTC, are not. Made in the window: the host may be a computer in another time zone.
 *
 * What a date field gives is a day alone. Where Tynn wants a moment (the end of a Spike's time-box) it is sent as `endOfDay`.
 *
 * Both give "Nov 28", with the year when it is asked for or is another one than now, and "" for what is no day.
 *
 * - `agoDay`: a full time as days from today ("today", "yesterday", "4 days ago"), by the reader's calendar: at nine in the
 *   morning, ten hours ago is yesterday. What is a little ahead, by the clock of another computer, is today.
 */
export interface DayWords { readonly year?: boolean | undefined; readonly now?: Date | undefined }

const PLAIN = /^(\d{4})-(\d{2})-(\d{2})/;

function words(at: Date, { year = false, now = new Date() }: DayWords): string {
    if (Number.isNaN(at.getTime())) return '';
    const withYear = year || at.getFullYear() !== now.getFullYear();
    return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' as const } : {}) });
}

/** That day here, at this time of it; null for what is no day. */
function on(value: string, hour = 0, minute = 0): Date | null {
    const m = PLAIN.exec(value);
    if (!m) return null;
    const month = Number(m[2]) - 1, day = Number(m[3]), at = new Date(Number(m[1]), month, day, hour, minute);
    return at.getMonth() === month && at.getDate() === day ? at : null;
}

export function plainDay(value: string | null | undefined, options: DayWords = {}): string {
    const at = on(value ?? '');
    return at === null ? '' : words(at, options);
}

/** The last minute of a picked day ("2026-12-20", what a date field gives) for the person here, as a full time. A day sent alone is midnight in UTC to Tynn. What is no day goes on as it is, for Tynn to refuse. */
export function endOfDay(day: string): string {
    return (day.length === 10 ? on(day, 23, 59)?.toISOString() : undefined) ?? day;
}

export function momentDay(value: string | number | null | undefined, options: DayWords = {}): string {
    return value === null || value === undefined || value === '' ? '' : words(new Date(value), options);
}

/** A day from somebody else, who may give either: the day alone, or a full time. */
export function givenDay(value: string, options: DayWords = {}): string {
    return (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) ? plainDay : momentDay)(value, options);
}

export function agoDay(value: string | number | null | undefined, { now = new Date() }: Pick<DayWords, 'now'> = {}): string {
    const at = new Date(value === null || value === undefined || value === '' ? NaN : value);
    if (Number.isNaN(at.getTime())) return '';
    // As days of the calendar: one of them has 23 hours in spring, and one 25 in autumn.
    const day = (d: Date): number => Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000, days = day(now) - day(at);
    return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}
