import type { DeckItem } from './deck.js';
import { cueEvent, cueSubject, cueVerb, type CueKind, type CueNames, type SoundCue, type SoundCues } from './sound-cues.js';

/**
 * THE DASHBOARD'S ACTIVITY TAB, ITS RULES (Tynn #1134; the owner, 2026-12-18: "why am I still seeing all these notices piling
 * up in the dashboard? I don't need this in the dashboard. Add an Activity tab to the dashboard that shows these with better
 * context and in rows, not a little box at the top of the main dashboard view"). Mockup A, the one he picked.
 *
 * What the tab lists is the window's ONE record of what sounded (core/sound-cues.ts), seen and unseen alike: it is the
 * history, never a second store and never the only place something waiting is said — what needs the person keeps its toast
 * and its attention count (Tynn #1068). Pure: no React, no Electron; renderer/components/ActivityTab.tsx draws this.
 */

export type ActivityKind = 'all' | 'replies' | 'plans' | 'flows' | 'questions' | 'alerts';
export type ActivityGroup = Exclude<ActivityKind, 'all'>;

/** The kind chips, in their order: a label and an icon (renderer/icons.ts), All first with none. */
export const ACTIVITY_KINDS: readonly { readonly kind: ActivityKind; readonly label: string; readonly icon: string | null }[] = [
    { kind: 'all', label: 'All', icon: null },
    { kind: 'replies', label: 'Replies', icon: 'message-circle-reply' },
    { kind: 'plans', label: 'Plans', icon: 'list-checks' },
    { kind: 'flows', label: 'Flows', icon: 'workflow' },
    { kind: 'questions', label: 'Questions', icon: 'message-circle-question' },
    { kind: 'alerts', label: 'Alerts', icon: 'shield-alert' },
];

/**
 * Each kind's chip, or `null` for All only (the busy, quiet ones: a chip of their own would be one nobody asked for). Typed
 * as a Record, so a kind added to ALERT_KINDS has no place here until it is given one.
 */
const GROUP: Readonly<Record<CueKind, ActivityGroup | null>> = {
    replied: 'replies', finished: 'replies', thumbsup: 'replies',
    plans: 'plans',
    flowdone: 'flows',
    question: 'questions', approval: 'questions', genieneeds: 'questions', mail: 'questions',
    ghsecurity: 'alerts', ghci: 'alerts', broken: 'alerts', sitedown: 'alerts', exits: 'alerts', ratelimit: 'alerts', limited: 'alerts',
    started: null, stopped: null, resumed: null, edits: null, runs: null, reads: null, fetches: null, agentmail: null,
    siteup: null, serviceup: null, ghissue: null, ghpr: null,
};

export function activityGroupOf(kind: CueKind): ActivityGroup | null {
    return GROUP[kind];
}

const WEEKDAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const dayStart = (ms: number): number => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

/** The day line an event sits under, in local time: Today, Yesterday, else "Thu 17 Dec". */
export function activityDay(at: number, now: number): string {
    const today = dayStart(now);
    const day = dayStart(at);
    if (day === today) return 'Today';
    // A day back from today's midnight, read as a date (a DST day is 23 or 25 hours long).
    const d = new Date(today);
    if (day === new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime()) return 'Yesterday';
    const a = new Date(at);
    return `${WEEKDAY[a.getDay()]} ${a.getDate()} ${MONTH[a.getMonth()]}`;
}

/** What needs the person, and how its row says so: its colour, its badge, its one action. */
export interface ActivityNeeds {
    readonly tone: 'warn' | 'bad';
    readonly badge: string;
    readonly action: 'answer' | 'review' | 'retry';
}

/** What still waits, by Deck item id; `null` = not known here (a window with no Deck): a cue's own word stands. */
export type Waiting = ReadonlyMap<string, DeckItem> | null;

/** The option a Genie notice offers to try again with (a failed update's Retry). */
export const RETRY_OPTION = 'retry';

const retries = (item: DeckItem | undefined): boolean => item?.answer.kind === 'inline' && item.answer.options.some((o) => o.id === RETRY_OPTION);

/**
 * WHETHER A ROW NEEDS THE PERSON: an agent's question or approval (amber, Answer), a security alert (red, Review), Genie's
 * own ask (amber, Review) — red, Retry, when it is a failure it offers to retry (a failed update). Only while it is unseen
 * and still waits: answered (its Deck item gone) or cleared, it is a plain row of the history. Its toast and count are not
 * decided here (Tynn #1068).
 */
export function activityNeeds(cue: SoundCue, waiting: Waiting): ActivityNeeds | null {
    if (cue.seen) return null;
    const ids = cue.deckId !== undefined ? [cue.deckId] : (cue.about ?? []).map((a) => a.deckId);
    if (waiting !== null && ids.length > 0 && !ids.some((id) => waiting.has(id))) return null;
    switch (cue.kind) {
        case 'question':
        case 'approval':
            return { tone: 'warn', badge: 'Needs you', action: 'answer' };
        case 'ghsecurity':
            return { tone: 'bad', badge: 'Needs review', action: 'review' };
        case 'genieneeds':
            return retries(cue.deckId !== undefined ? waiting?.get(cue.deckId) : undefined)
                ? { tone: 'bad', badge: 'Needs a fix', action: 'retry' }
                : { tone: 'warn', badge: 'Needs you', action: 'review' };
        default:
            return null;
    }
}

/**
 * THE CONTEXT COLUMN: what the cue captured when it was made (a reply's first line, a plan's step and what it is, a flow's
 * result), else its detail — without the verb the row already says ("Ready: tests pass" is "tests pass"; "Replied" alone is
 * nothing more).
 */
export function activityContext(cue: SoundCue): { step: string | null; text: string } {
    const step = cue.step ?? null;
    if (cue.context !== undefined) return { step, text: cue.context };
    const verb = cueVerb(cue.kind);
    const detail = cue.detail.trim();
    if (detail === verb || detail === cueEvent(cue.kind)) return { step, text: '' };
    return { step, text: detail.startsWith(`${verb}: `) ? detail.slice(verb.length + 2) : detail };
}

/** One row: an event, or a run of the same event on the same subject back to back (newest first), with its count. */
export interface ActivityEvent {
    readonly type: 'event';
    readonly key: string;
    readonly kind: CueKind;
    readonly newest: SoundCue;
    /** Every event in the row, newest first: what its Clear marks seen. */
    readonly ids: readonly string[];
    readonly count: number;
    /** Any of its events unseen. */
    readonly unseen: boolean;
    readonly subject: string;
    readonly event: string;
    readonly workspaceId: string | null;
    readonly needs: ActivityNeeds | null;
}

export interface ActivityDayLine { readonly type: 'day'; readonly key: string; readonly label: string }

/** `workspace`: `all`, a workspace's id, or {@link MACHINE} for what belongs to none. */
export interface ActivityFilter { readonly kind: ActivityKind; readonly workspace: string }

/** The workspace filter's entry for what belongs to no workspace. */
export const MACHINE = 'machine';
export const MACHINE_NAME = 'This workstation';

export interface ActivityViewModel {
    readonly items: readonly (ActivityEvent | ActivityDayLine)[];
    /** Events per chip, of the workspace filtered to. */
    readonly counts: Record<ActivityKind, number>;
    /** The workspace filter's entries: each workspace with events, by name, in the order of its newest; the machine last. */
    readonly workspaces: readonly { id: string; name: string; count: number }[];
    /** Events shown (not rows): the footer's "N events"; of them, how many are new and how many need the person. */
    readonly total: number;
    readonly fresh: number;
    readonly needs: number;
}

const placeOf = (cue: SoundCue): string => cue.workspaceId ?? MACHINE;
const subjectKey = (cue: SoundCue, subject: string): string => (cue.agentId ? `agent:${cue.agentId}` : cue.workspaceId ? `workspace:${cue.workspaceId}` : `machine:${subject}`);

/** The tab's rows and totals for `filter`: newest first, a day line wherever the day changes (none for today at the top). */
export function activityView(cues: SoundCues, filter: ActivityFilter, ctx: { now: number; names?: CueNames | undefined; waiting?: Waiting | undefined }): ActivityViewModel {
    const names = ctx.names ?? {};
    const waiting = ctx.waiting ?? null;
    const inPlace = filter.workspace === 'all' ? [...cues] : cues.filter((c) => placeOf(c) === filter.workspace);
    const counts: Record<ActivityKind, number> = { all: inPlace.length, replies: 0, plans: 0, flows: 0, questions: 0, alerts: 0 };
    for (const c of inPlace) { const g = GROUP[c.kind]; if (g) counts[g] += 1; }
    const shown = (filter.kind === 'all' ? inPlace : inPlace.filter((c) => GROUP[c.kind] === filter.kind)).sort((a, b) => b.at - a.at);

    const items: (ActivityEvent | ActivityDayLine)[] = [];
    let day: string | null = null;
    let run: { key: string; cues: SoundCue[]; subject: string } | null = null;
    const close = (): void => {
        if (!run) return;
        const newest = run.cues[0]!;
        const needs = run.cues.map((c) => activityNeeds(c, waiting)).find((n) => n !== null) ?? null;
        items.push({ type: 'event', key: `${newest.id}`, kind: newest.kind, newest, ids: run.cues.map((c) => c.id), count: run.cues.length, unseen: run.cues.some((c) => !c.seen), subject: run.subject, event: cueEvent(newest.kind), workspaceId: newest.workspaceId, needs });
        run = null;
    };
    for (const cue of shown) {
        const label = activityDay(cue.at, ctx.now);
        if (label !== day) {
            close();
            if (day !== null || label !== 'Today') items.push({ type: 'day', key: `day:${label}`, label });
            day = label;
        }
        const subject = cueSubject(cue, names);
        // A question is its own row, each waiting on its own answer: two from one agent back to back are two rows.
        const own = GROUP[cue.kind] === 'questions' ? `|${cue.deckId ?? cue.detail}` : '';
        const key = `${cue.kind}|${subjectKey(cue, subject)}|${cue.what ?? ''}${own}`;
        if (run && run.key === key) { run.cues.push(cue); continue; }
        close();
        run = { key, cues: [cue], subject };
    }
    close();

    const byPlace = new Map<string, number>();
    for (const c of [...cues].sort((a, b) => b.at - a.at)) byPlace.set(placeOf(c), (byPlace.get(placeOf(c)) ?? 0) + 1);
    const workspaces = [...byPlace].filter(([id]) => id !== MACHINE).map(([id, count]) => ({ id, name: names.workspaces?.[id] ?? id, count }));
    if (byPlace.has(MACHINE)) workspaces.push({ id: MACHINE, name: MACHINE_NAME, count: byPlace.get(MACHINE)! });

    return {
        items, counts, workspaces,
        total: shown.length,
        fresh: shown.filter((c) => !c.seen).length,
        needs: shown.filter((c) => activityNeeds(c, waiting) !== null).length,
    };
}

/** The Activity tab's own words: how many events are new, and how many need the person, over everything kept. */
export function activityTabCounts(cues: SoundCues, waiting: Waiting): { fresh: number; needs: number } {
    return { fresh: cues.filter((c) => !c.seen).length, needs: cues.filter((c) => activityNeeds(c, waiting) !== null).length };
}
