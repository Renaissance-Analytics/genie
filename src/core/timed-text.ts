import { shortDateTime, timeOrDate } from './clock-words.js';

/**
 * A TEXT WITH TIMES IN IT THAT THE READER'S WINDOW WORDS (Tynn #1735). The host makes the words, in its own time zone, and may be another
 * machine than the one they are read on. So beside the text travels each time in it: the instant, and its place in the text. The text
 * alone stays whole, with the host's full date, for what words nothing: an agent, a file, an older window.
 */
export interface TimeInText { readonly from: number; readonly to: number; readonly at: number }
export interface TimedText { readonly text: string; readonly times: readonly TimeInText[] }

export function timedText(...parts: ReadonlyArray<string | { readonly at: number } | TimedText>): TimedText {
    let text = '';
    const times: TimeInText[] = [];
    for (const part of parts) {
        const from = text.length;
        if (typeof part === 'string') { text += part; continue; }
        if ('at' in part) { text += shortDateTime(part.at); times.push({ from, to: text.length, at: part.at }); continue; }
        text += part.text;
        times.push(...part.times.map((t) => ({ from: from + t.from, to: from + t.to, at: t.at })));
    }
    return { text, times };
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
