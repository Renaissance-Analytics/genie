import { shortDateTime, timeOrDate } from './clock-words.js';

/**
 * A TEXT WITH TIMES IN IT THAT THE READER'S WINDOW WORDS (Tynn #1735). The host makes the words, in its own time zone, and may be another
 * machine than the one they are read on. So beside the text travels each time in it: the instant, and its place in the text. The text
 * alone stays whole, with the host's full date, for what words nothing: an agent, a file, an older window.
 */
export interface TimeInText { readonly from: number; readonly to: number; readonly at: number }
export interface TimedText { readonly text: string; readonly times: readonly TimeInText[] }

/** `as`: how the text alone says it, where the host's own date is not it. */
export function timedText(...parts: ReadonlyArray<string | { readonly at: number; readonly as?: string } | TimedText>): TimedText {
    let text = '';
    const times: TimeInText[] = [];
    for (const part of parts) {
        const from = text.length;
        if (typeof part === 'string') { text += part; continue; }
        if ('at' in part) { text += part.as ?? shortDateTime(part.at); times.push({ from, to: text.length, at: part.at }); continue; }
        text += part.text;
        times.push(...part.times.map((t) => ({ from: from + t.from, to: from + t.to, at: t.at })));
    }
    return { text, times };
}

/** Its first line that says something, and no more of it than `max`: the times that are in that are kept with it, whole. */
export function firstLineOf({ text, times }: { readonly text: string; readonly times?: readonly TimeInText[] | undefined }, max: number): TimedText {
    let from = 0;
    for (const line of text.split('\n')) {
        const said = line.trim();
        if (said === '') { from += line.length + 1; continue; }
        from += line.indexOf(said);
        const mine = (Array.isArray(times) ? times : []).filter((t) => t.from >= from && t.to <= from + said.length).map((t) => ({ from: t.from - from, to: t.to - from, at: t.at }));
        const end = Math.max(max, ...mine.filter((t) => t.from < max).map((t) => t.to));
        return { text: said.slice(0, end), times: mine.filter((t) => t.to <= end) };
    }
    return { text: '', times: [] };
}

/** The furthest a date can be from 1970; past it there is no such day. */
const LAST_DAY_MS = 8.64e15;

/** `text` with its times as they are now for whoever reads it. Without times, or with times that do not fit it, the text as it is. */
export function readTimed(text: string, times: unknown, nowMs: number = Date.now()): string {
    if (!Array.isArray(times)) return text;
    let said = '', done = 0;
    for (const time of times as unknown[]) {
        const { from, to, at } = (typeof time === 'object' && time !== null ? time : {}) as Partial<Record<keyof TimeInText, unknown>>;
        if (!Number.isInteger(from) || !Number.isInteger(to) || typeof at !== 'number' || !(Math.abs(at) <= LAST_DAY_MS)) return text;
        const a = from as number, b = to as number;
        if (a < done || b <= a || b > text.length) return text;
        said += text.slice(done, a) + timeOrDate(at, nowMs);
        done = b;
    }
    return said + text.slice(done);
}

/** Up to the end of the sentence its last time is in, where more than a line follows; `null` = it is read whole. */
export function timedSentence(text: string, times: readonly TimeInText[] | undefined, line: number): string | null {
    const last = Array.isArray(times) ? times.at(-1) : undefined;
    if (last === undefined) return null;
    const end = text.slice(last.to).search(/[.!?;](\s|$)/);
    return end < 0 || text.length - (last.to + end + 1) <= line ? null : text.slice(0, last.to + end + 1);
}
