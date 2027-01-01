/**
 * TIMES AS A PERSON READS THEM (the owner, 2026-10-25: "don't show the rate limit resume time in military time, use the
 * standard am/pm format and include a tooltip on hover that shows the full date and time").
 *
 * `2:31 PM` on the surface; `Sunday, October 25, 2026 at 2:31 PM` on hover — in the viewer's own time zone. ICU puts a
 * narrow no-break space before AM/PM; it is written as a plain space, so every surface (and every test) reads the same
 * characters.
 */

/** No line breaks inside it: "resets Sun, Jan" at the end of a line and "3, 4:02 PM" on the next is no date (Tynn #1735). */
const whole = (s: string) => s.replace(/ /g, '\u00a0');

const plain = (s: string) => s.replace(/ /g, ' ');

/** `2:31 PM`, `9:05 AM`, `12:00 AM`. */
export function clockAmPm(at: number): string {
    return plain(new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true }));
}

/** `Sunday, October 25, 2026 at 2:31 PM` — for a hover. */
export function fullDateTime(at: number): string {
    return plain(new Date(at).toLocaleString('en-US', { dateStyle: 'full', timeStyle: 'short' }));
}

/** Where there is room for one of them: `3:40 PM` of the day it is, `Oct 31` of any other. */
export function clockOrDay(at: number, now: number): string {
    return new Date(at).toDateString() === new Date(now).toDateString() ? clockAmPm(at) : new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/**
 * WHEN SOMETHING WILL BE, IN WORDS (Tynn #1089, #1735): `3:40 PM` when that is today, `Sat, Oct 31, 3:40 PM` on any other day. A weekly
 * limit's "resets 7:15 PM" read as minutes away, six days early. Every reset of a limit is said by this. It never breaks inside.
 */
export function timeOrDate(at: number, now: number): string {
    return new Date(at).toDateString() === new Date(now).toDateString() ? whole(clockAmPm(at)) : whole(shortDateTime(at));
}

/** `Sat, Oct 31, 3:40 PM` — the exact time set small under a relative one. */
export function shortDateTime(at: number): string {
    return plain(new Date(at).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }));
}

/** The reader's day and time zone, as one word: what was written for another one is written again (Tynn #1735). */
export function readersDay(now: number = Date.now()): string {
    return `${new Date(now).toDateString()} ${Intl.DateTimeFormat().resolvedOptions().timeZone}`;
}
