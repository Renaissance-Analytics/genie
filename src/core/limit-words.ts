import { fullDateTime, timeOrDate } from './clock-words.js';
import type { GateView } from './rate-limit-gate.js';

/** The state of a limit that needs the person, without what the provider wrote. */
export const LIMIT_NEEDS_YOU = 'Paused · rate limit · needs you';

/** The same in a few words, for a line that has little room (Tynn #1664): until when, by the one rule (`timeOrDate`, Tynn #1735); or what comes next. */
export function limitShort(limit: GateView | null | undefined, nowMs: number = Date.now()): string | null {
    if (!limit) return null;
    if (limit.state === 'paused') return `Paused until ${timeOrDate(limit.resumeAtMs, nowMs)}`;
    if (limit.state === 'retrying') return `Next try ${timeOrDate(limit.nextTryAtMs, nowMs)}`;
    return limit.state === 'needs-person' ? 'Paused · needs you' : null;
}

/**
 * ONE WORDING FOR A HELD LOGIN, wherever an agent is shown (Tynn #794): the Dashboard row, the chat's context line, the
 * Agent view. Until when it resumes; the next try on the no-reset backoff; or that it needs the person, in the
 * provider's own words when it gave any. `null` when the login is open or nothing was reported — never a guessed time.
 */
export function limitWords(limit: GateView | null | undefined, nowMs: number = Date.now()): string | null {
    if (!limit) return null;
    switch (limit.state) {
        case 'paused':
            return `rate limit · resumes ${timeOrDate(limit.resumeAtMs, nowMs)}`;
        case 'retrying':
            return `rate limit · next try ${timeOrDate(limit.nextTryAtMs, nowMs)}`;
        case 'needs-person':
            return limit.message ? `rate limit · needs you: ${limit.message}` : 'rate limit · needs you';
        default:
            return null;
    }
}

/**
 * The HOVER for that wording: the full date and time it resumes, or the next try (the owner, 2026-10-25). `null` when
 * there is no time to show — needing the person, open, nothing reported.
 */
export function limitTitle(limit: GateView | null | undefined): string | null {
    if (!limit) return null;
    if (limit.state === 'paused') return `Resumes ${fullDateTime(limit.resumeAtMs)}`;
    if (limit.state === 'retrying') return `Next try ${fullDateTime(limit.nextTryAtMs)}`;
    return null;
}
