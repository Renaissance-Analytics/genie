import { parseRoute } from './route.js';
import { SECURITY_DECK_PREFIX } from './security-notices.js';
import { CUE_KINDS, GITHUB_KINDS, type CueAbout, type CueKind, type NewCue, type SoundCue } from './sound-cues.js';

/**
 * THE ACTIVITY HISTORY LIVES ON THE HOST (Tynn #1139, issue #826). The Dashboard's Activity tab (Tynn #1134) read the
 * WINDOW's own record of what sounded: it started over whenever the window restarted, and a second window on the same host
 * saw a different list. Clients are dumb terminals over genie-host, so the history is genie-host's: one log, capped and
 * aged, kept across the host's restarts in its own state store (main/activity-log-host.ts, a JSON file under Genie's home
 * written atomically, as the notices beside it are), with what each PERSON has seen kept per person. Every window renders
 * it and posts what was seen and what was cleared back; none keeps a second copy.
 *
 * CLEARED IS NOT SEEN (Tynn #1481; the owner: "Clear all" must empty the list). A row a person cleared is off THEIR Activity
 * list, in every window and after a restart, and it is seen too, so no icon goes on about it. The log still has the row: another
 * person's list, the workspace's own dashboard and what waits on the person (its notice, its count) are as they were.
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
    /** By person: the ids of the rows that person took off their Activity list (Tynn #1481). Each is in `seen` as well. */
    readonly cleared: Readonly<Record<string, readonly string[]>>;
    /**
     * The rows whose Deck item left (answered anywhere, withdrawn, dismissed; Tynn #1188): seen by everyone, and still in the
     * history. Kept apart from `seen`, so an item that comes back is again what each person had made of it.
     */
    readonly left: readonly string[];
}

export const EMPTY_ACTIVITY_LOG: ActivityLogState = Object.freeze({ version: ACTIVITY_LOG_VERSION, rows: Object.freeze([]) as readonly NewCue[], seen: Object.freeze({}), cleared: Object.freeze({}), left: Object.freeze([]) as readonly string[] });

/** Who a caller is, for what it has seen: the host's owner (every one of the owner's windows), or a named guest. */
export function activityPersonOf(caller: { readonly isOwner: boolean; readonly label: string }): string {
    return caller.isOwner ? 'owner' : `guest:${caller.label}`;
}

/** What a seen / clear names: some rows, everything this caller can see, where the person went, or an agent opened. */
export type ActivitySee = { readonly ids: readonly string[] } | { readonly all: true } | { readonly route: string } | { readonly agentId: string };

/** A caller's reach: the one workspace a guest's link shares, or `null` for the whole host. */
export type ActivityScope = string | null;

const isText = (v: unknown): v is string => typeof v === 'string';
const clip = (v: string, max: number): string => (v.length > max ? v.slice(0, max) : v);
const optText = (v: unknown, max: number): string | undefined => (isText(v) && v !== '' ? clip(v, max) : undefined);
const KINDS: ReadonlySet<string> = new Set(CUE_KINDS);
const UTF8 = new TextEncoder();

/** One thing an alert row is about (a security alert: core/security-notices.ts), read strictly; anything else is dropped. */
function aboutOf(raw: unknown): CueAbout | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    if (!isText(r.ref) || !isText(r.title) || !isText(r.url) || !isText(r.deckId)) return null;
    return {
        ref: clip(r.ref, 200), title: clip(r.title, TEXT_MAX), url: clip(r.url, 1000), deckId: clip(r.deckId, 300),
        repo: isText(r.repo) ? clip(r.repo, 200) : null, severity: isText(r.severity) ? clip(r.severity, 40) : null,
    };
}

/**
 * ONE ROW AS IT IS KEPT: every field read strictly, every text clipped (a row is a line, never a document), anything that
 * is not a cue dropped. What a file or a probe hands the log goes through here, so nothing unbounded or untyped is kept.
 *
 * ONE THING THAT HAPPENED IS ONE ROW (Tynn #1195): a security alert's row is the one IssueWatch's word made (`ghsecurity`, with
 * the alerts it is about). Genie's notice that asks the person about it is that same alert again, so it is no row, and one kept
 * before this rule is not read back.
 */
export function activityCueOf(raw: unknown): NewCue | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    if (!isText(r.id) || r.id === '' || !isText(r.kind) || !KINDS.has(r.kind) || typeof r.at !== 'number' || !Number.isFinite(r.at) || !isText(r.detail)) return null;
    const workspaceId = isText(r.workspaceId) && r.workspaceId !== '' ? clip(r.workspaceId, 200) : null;
    const agentId = isText(r.agentId) && r.agentId !== '' ? clip(r.agentId, 200) : null;
    const who = isText(r.who) && r.who !== '' ? clip(r.who, NAME_MAX) : null;
    if (r.kind === 'genieneeds' && isText(r.deckId) && r.deckId.startsWith(SECURITY_DECK_PREFIX)) return null;
    const about = Array.isArray(r.about) ? r.about.slice(0, ABOUT_MAX).map(aboutOf).filter((a): a is CueAbout => a !== null) : [];
    const context = optText(r.context, TEXT_MAX);
    const step = optText(r.step, 40);
    const what = optText(r.what, 200);
    const deckId = optText(r.deckId, 300);
    return {
        id: clip(r.id, 300), kind: r.kind as CueKind, workspaceId, agentId, who, detail: clip(r.detail, TEXT_MAX), at: r.at,
        ...(about.length > 0 ? { about } : {}),
        ...(context !== undefined ? { context } : {}),
        ...(step !== undefined ? { step } : {}),
        ...(what !== undefined ? { what } : {}),
        ...(deckId !== undefined ? { deckId } : {}),
        ...(r.kind === 'outsidemail' && r.person === true ? { person: true as const } : {}),
    };
}

/** What a seen / clear names, read strictly; `null` = nothing it can mean. */
export function activitySeeOf(raw: unknown): ActivitySee | null {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    if (Array.isArray(r.ids)) return r.ids.every((id) => isText(id) && id !== '') ? { ids: (r.ids as string[]).slice(0, ACTIVITY_LOG_MAX_ROWS) } : null;
    if (r.all === true) return { all: true };
    if (isText(r.route) && r.route !== '') return { route: r.route };
    if (isText(r.agentId) && r.agentId !== '') return { agentId: r.agentId };
    return null;
}

/** What a clear came to. Refused = nothing was cleared, and why, in the person's words. */
export type ActivityCleared = { readonly ok: true } | { readonly ok: false; readonly reason: string };

/** What a clear names: the rows the person was shown, by id. Never "all", so what happens meanwhile is not gone unread. `null` = nothing it can mean. */
export function activityClearOf(raw: unknown): readonly string[] | null {
    const what = activitySeeOf(raw);
    return what !== null && 'ids' in what && what.ids.length > 0 ? what.ids : null;
}

/** The log as its file holds it, read defensively: what does not read is dropped, never thrown. */
export function activityLogOf(raw: unknown): ActivityLogState {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return EMPTY_ACTIVITY_LOG;
    const r = raw as { rows?: unknown; seen?: unknown; cleared?: unknown; left?: unknown };
    const rows: NewCue[] = [];
    const ids = new Set<string>();
    for (const row of Array.isArray(r.rows) ? r.rows : []) {
        const read = activityCueOf(row);
        if (read && !ids.has(read.id)) { ids.add(read.id); rows.push(read); }
    }
    rows.sort((a, b) => b.at - a.at);
    return { version: ACTIVITY_LOG_VERSION, rows: rows.slice(0, ACTIVITY_LOG_MAX_ROWS), seen: perPerson(r.seen, ids), cleared: perPerson(r.cleared, ids), left: Array.isArray(r.left) ? r.left.filter((id): id is string => isText(id) && ids.has(id)) : [] };
}

/** Each person's list of rows, as a file has it: ids of rows that are there, anything else dropped. */
function perPerson(raw: unknown, ids: ReadonlySet<string>): Record<string, readonly string[]> {
    const out: Record<string, readonly string[]> = {};
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return out;
    for (const [person, list] of Object.entries(raw as Record<string, unknown>)) {
        if (!Array.isArray(list)) continue;
        const kept = list.filter((id): id is string => isText(id) && ids.has(id));
        if (kept.length > 0) out[person] = kept;
    }
    return out;
}

/** Each person's list, kept to the rows that are left. */
function keepOf(seen: ActivityLogState['seen'], ids: ReadonlySet<string>): Record<string, readonly string[]> {
    const out: Record<string, readonly string[]> = {};
    for (const [person, list] of Object.entries(seen)) {
        const kept = list.filter((id) => ids.has(id));
        if (kept.length > 0) out[person] = kept;
    }
    return out;
}

/** What is older than the week and what is past the cap leave, and what anyone had seen or cleared of them; the same state back when nothing did. */
export function logPrune(state: ActivityLogState, now: number): ActivityLogState {
    const floor = now - ACTIVITY_LOG_MAX_AGE_MS;
    const rows = state.rows.filter((r) => r.at >= floor).slice(0, ACTIVITY_LOG_MAX_ROWS);
    if (rows.length === state.rows.length) return state;
    const ids = new Set(rows.map((r) => r.id));
    return { version: ACTIVITY_LOG_VERSION, rows, seen: keepOf(state.seen, ids), cleared: keepOf(state.cleared, ids), left: state.left.filter((id) => ids.has(id)) };
}

/**
 * AN EVENT, KEPT: newest first. An id the log already has is not added again and stays as each person had it, seen or cleared: an alert's id is
 * the alert's (a Deck item's, a tool's), so the same thing heard again — after a host restart, say — is the same row.
 */
export function logAdd(state: ActivityLogState, cue: NewCue, now: number): ActivityLogState {
    const row = activityCueOf(cue);
    if (row === null || state.rows.some((r) => r.id === row.id)) return state;
    const added: ActivityLogState = { ...state, rows: [row, ...state.rows].sort((a, b) => b.at - a.at) };
    const pruned = logPrune(added, now);
    // A row already older than the week is not kept: what is left is what was there.
    return pruned.rows.some((r) => r.id === row.id) ? pruned : state;
}

/** Whether a caller of `scope` reaches the row: the whole host reaches every row; a guest, its workspace's only, and none of what GitHub told the owner. */
const reaches = (row: NewCue, scope: ActivityScope): boolean => scope === null || (row.workspaceId === scope && !GITHUB_KINDS.has(row.kind));

/** The rows `what` names, of those the caller reaches. */
function named(state: ActivityLogState, what: ActivitySee, scope: ActivityScope): NewCue[] {
    const visible = state.rows.filter((r) => reaches(r, scope));
    if ('ids' in what) { const ids = new Set(what.ids); return visible.filter((r) => ids.has(r.id)); }
    if ('all' in what) return visible;
    if ('agentId' in what) return visible.filter((r) => r.agentId === what.agentId);
    // Going to it sees it (the workspace pulse's rule): a workspace's page what happened there, an agent's page that agent's.
    const at = parseRoute(what.route);
    if (at.surface === 'workspace') return visible.filter((r) => r.workspaceId === at.workspaceId);
    if (at.surface === 'agent') return visible.filter((r) => r.agentId === at.agentId);
    return [];
}

/** `what` marked seen for `person`; the same state back when nothing new was seen, so nothing is written or said. */
export function logSee(state: ActivityLogState, person: string, what: ActivitySee, scope: ActivityScope = null): ActivityLogState {
    const had = new Set(state.seen[person] ?? []);
    const fresh = named(state, what, scope).map((r) => r.id).filter((id) => !had.has(id));
    if (fresh.length === 0) return state;
    return { ...state, seen: { ...state.seen, [person]: [...had, ...fresh] } };
}

/**
 * THE ROWS `person` TOOK OFF THEIR LIST (Tynn #1481), of those the caller reaches: cleared, and seen. The same state back when
 * none was new.
 */
export function logClear(state: ActivityLogState, person: string, ids: readonly string[], scope: ActivityScope = null): ActivityLogState {
    const had = new Set(state.cleared[person] ?? []);
    const fresh = named(state, { ids }, scope).map((r) => r.id).filter((id) => !had.has(id));
    if (fresh.length === 0) return state;
    return { ...logSee(state, person, { ids: fresh }, scope), cleared: { ...state.cleared, [person]: [...had, ...fresh] } };
}

/** A provider's permission request: one Deck id per agent, so the next request has the id of the last. */
export const reusesDeckId = (deckId: string): boolean => deckId.startsWith('approval:');

/**
 * THE DECK AS IT IS NOW (Tynn #1188): a row whose item is not on it any more has left, when `gone` says that is known. One
 * whose item is back waits again, unless the id is reused (then it is another request, with a row of its own).
 */
export function logDeck(state: ActivityLogState, present: ReadonlySet<string>, gone: (row: NewCue) => boolean): ActivityLogState {
    const had = new Set(state.left);
    const left = state.rows.filter((r) => {
        if (r.deckId === undefined) return had.has(r.id);
        if (had.has(r.id)) return !present.has(r.deckId) || reusesDeckId(r.deckId);
        return !present.has(r.deckId) && gone(r);
    }).map((r) => r.id);
    if (left.length === had.size && left.every((id) => had.has(id))) return state;
    return { ...state, left };
}

/** Rows of what is over have left: seen by everyone, still in the history (as a Deck item's that left). */
export function logOver(state: ActivityLogState, over: (row: NewCue) => boolean): ActivityLogState {
    const had = new Set(state.left);
    const fresh = state.rows.filter((r) => !had.has(r.id) && over(r)).map((r) => r.id);
    return fresh.length === 0 ? state : { ...state, left: [...state.left, ...fresh] };
}

/**
 * THE ROWS AS ONE CALLER HAS THEM: those it reaches, newest first, each seen or not by its person, and marked when that person
 * cleared it (left in, so a clear never brings up older rows that did not fit before; core/activity.ts leaves them out of the
 * Activity list) — at most `maxBytes` of
 * them, the oldest left out first, so the answer always fits the frame it travels in.
 */
export function logCuesFor(state: ActivityLogState, person: string, scope: ActivityScope = null, maxBytes = ACTIVITY_LOG_LIST_MAX_BYTES): SoundCue[] {
    const seen = new Set([...(state.seen[person] ?? []), ...state.left]);
    const cleared = new Set(state.cleared[person] ?? []);
    const out: SoundCue[] = [];
    let bytes = 2;
    for (const row of state.rows) {
        if (!reaches(row, scope)) continue;
        const cue: SoundCue = { ...row, seen: seen.has(row.id), ...(cleared.has(row.id) ? { cleared: true as const } : {}) };
        const size = UTF8.encode(JSON.stringify(cue)).length + 1;
        if (bytes + size > maxBytes) break;
        bytes += size;
        out.push(cue);
    }
    return out;
}
