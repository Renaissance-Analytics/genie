/**
 * A day in words (Tynn #1640), in one place, because there are two kinds of day and each goes wrong when it is read as the
 * other. test/day-1640.test.tsx finds a place that does it by hand.
 *
 * - `plainDay`: a day somebody means as a day ("2026-11-28"; a release's start and end, which Tynn sends as midnight in UTC).
 *   It is that day for everybody. `new Date` would take it for midnight in UTC: the evening before everywhere west of it.
 * - `momentDay`: a full time (shipped, signed, made). It is the day it was for the person who reads it, which its first ten
 *   characters, the day in UTC, are not. Made in the window: the host may be a computer in another time zone.
 *
 * Both give "Nov 28", with the year when it is asked for or is another one than now, and "" for what is no day.
 */
export interface DayWords { readonly year?: boolean | undefined; readonly now?: Date | undefined }

const PLAIN = /^(\d{4})-(\d{2})-(\d{2})/;

function words(at: Date, { year = false, now = new Date() }: DayWords): string {
    if (Number.isNaN(at.getTime())) return '';
    const withYear = year || at.getFullYear() !== now.getFullYear();
    return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(withYear ? { year: 'numeric' as const } : {}) });
}

export function plainDay(value: string | null | undefined, options: DayWords = {}): string {
    const m = PLAIN.exec(value ?? '');
    if (!m) return '';
    const month = Number(m[2]) - 1, day = Number(m[3]), at = new Date(Number(m[1]), month, day);
    return at.getMonth() === month && at.getDate() === day ? words(at, options) : '';
}

export function momentDay(value: string | number | null | undefined, options: DayWords = {}): string {
    return value === null || value === undefined || value === '' ? '' : words(new Date(value), options);
}

/** A day from somebody else, who may give either: the day alone, or a full time. */
export function givenDay(value: string, options: DayWords = {}): string {
    return (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) ? plainDay : momentDay)(value, options);
}
