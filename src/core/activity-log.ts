import { ALERT_KINDS } from './alerts.js';
import { parseRoute } from './route.js';
import { CUE_KINDS, type CueAbout, type CueKind, type NewCue, type SoundCue } from './sound-cues.js';

/**
 * THE ACTIVITY HISTORY LIVES ON THE HOST (Tynn #1139, issue #826). The Dashboard's Activity tab (Tynn #1134) read the
 * WINDOW's own record of what sounded: it started over whenever the window restarted, and a second window on the same host
 * saw a different list. Clients are dumb terminals over genie-host, so the history is genie-host's: one log, capped and
 * aged, kept across the host's restarts in its own state store (main/activity-log-host.ts, a JSON file under Genie's home
 * written atomically, as the notices beside it are), with what each PERSON has seen kept per person. Every window renders
 * it and posts seen / clear / clear all back; none keeps a second copy.
 *
 * Each event's context (a reply's first line, a plan's step, a flow's result, the question's text, the alert) is captured
 * on the host WHEN THE EVENT HAPPENS, never read later from what an agent's row says by then.
 *
 * This file is the log's pure rules: no Electron, no disk.
 *
 * ## The limits, and why
 *
 * - {@link ACTIVITY_LOG_MAX_AGE_MS}, 7 days: the tab's day lines read "Today", "Yesterday", then "Thu 17 Dec"; a week
 *   covers a weekend away and the days a person would scroll back to, and nothing older than that is acted on from a
 *   history (what still waits keeps its toast and its attention count, Tynn #1068).
 * - {@link ACTIVITY_LOG_MAX_ROWS}, 500: the window kept 200 (CUE_LOG); a busy day with flows and replies is a few hundred
 *   events, so 500 holds that day whole, and it bounds the file (a few hundred KB at most) and the one read every window
 *   makes of it, which must fit a remote frame ({@link ACTIVITY_LOG_LIST_MAX_BYTES}).
 */

export const ACTIVITY_LOG_MAX_ROWS = 500;
export const ACTIVITY_LOG_MAX_AGE_MS = 7 * 86_400_000;
/** What one list answer may weigh: under the remote frame's 512 KB with room for the frame itself; the oldest go first. */
export const ACTIVITY_LOG_LIST_MAX_BYTES = 400 * 1024;
export const ACTIVITY_LOG_VERSION = 1;

/** Each text kept on a row, at most this long: a reply's first line or a flow's result is a line, never a document. */
const TEXT_MAX = 500;
const NAME_MAX = 120;
const ABOUT_MAX = 20;

export interface ActivityLogState {
    readonly version: typeof ACTIVITY_LOG_VERSION;
    /** Newest first. A row has no `seen`: what is seen is each person's own. */
    readonly rows: readonly NewCue[];
    /** By person ({@link activityPersonOf}): the ids of the rows that person has seen. */
    readonly seen: Readonly<Record<string, readonly string[]>>;
}

export const EMPTY_ACTIVITY_LOG: ActivityLogState = Object.freeze({ version: ACTIVITY_LOG_VERSION, rows: Object.freeze([]) as readonly NewCue[], seen: Object.freeze({}) });

/** Who a caller is, for what it has seen: the host's owner (every one of the owner's windows), or a named guest. */
export function activityPersonOf(caller: { readonly isOwner: boolean; readonly label: string }): string {
    return caller.isOwner ? 'owner' : `guest:${caller.label}`;
}

/** What a seen / clear names: some rows, everything this caller can see, where the person went, or an agent opened. */
export type ActivitySee = { readonly ids: readonly string[] } | { readonly all: true } | { readonly route: string } | { readonly agentId: string };

/** A caller's reach: the one workspace a guest's link shares, or `null` for the whole host. */
export type ActivityScope = string | null;

export function logAdd(state: ActivityLogState, _cue: NewCue, _now: number): ActivityLogState {
    return state;
}

export function logPrune(state: ActivityLogState, _now: number): ActivityLogState {
    return state;
}

export function logSee(state: ActivityLogState, _person: string, _what: ActivitySee, _scope: ActivityScope = null): ActivityLogState {
    return state;
}

export function logCuesFor(_state: ActivityLogState, _person: string, _scope: ActivityScope = null, _maxBytes = ACTIVITY_LOG_LIST_MAX_BYTES): SoundCue[] {
    return [];
}

export function activityLogOf(_raw: unknown): ActivityLogState {
    return EMPTY_ACTIVITY_LOG;
}

export function activitySeeOf(_raw: unknown): ActivitySee | null {
    return null;
}

export function activityCueOf(_raw: unknown): NewCue | null {
    return null;
}

// Referenced by the implementation that follows the failing tests.
void ALERT_KINDS; void parseRoute; void CUE_KINDS; void TEXT_MAX; void NAME_MAX; void ABOUT_MAX;
export type { CueAbout, CueKind };
