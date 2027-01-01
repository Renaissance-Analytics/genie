import { waitsOnPerson, type DeckItem } from './deck.js';
import { cueSubject, cueVerb, cueWorkspaceName, eventOf, type CueKind, type CueNames, type SoundCue, type SoundCues } from './sound-cues.js';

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
    started: null, stopped: null, resumed: null, edits: null, runs: null, reads: null, fetches: null, agentmail: null, outsidemail: null,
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

/** Of the Deck items a row is about, those that wait on the person; with no Deck known here, all of them. */
function waitingOf(cue: SoundCue, waiting: Waiting): string[] {
    const ids = cue.deckId !== undefined ? [cue.deckId] : (cue.about ?? []).map((a) => a.deckId);
    // A security alert an agent has is on the list and waits on nobody (Tynn #1195).
    return waiting === null ? ids : ids.filter((id) => { const item = waiting.get(id); return item !== undefined && waitsOnPerson(item); });
}

/**
 * WHETHER A ROW NEEDS THE PERSON: an agent's question or approval (amber, Answer), a security alert (red, Review), Genie's
 * own ask (amber, Review) — red, Retry, when it is a failure it offers to retry (a failed update). Only while it is unseen
 * and still waits: answered (its Deck item gone) or cleared, it is a plain row of the history. A security alert's row needs
 * them for as long as an alert in it asks, cleared or not: it may have been cleared while an agent had the alert, and it is
 * the only row that says so (Tynn #1195). Its toast and count are not decided here (Tynn #1068).
 */
export function activityNeeds(cue: SoundCue, waiting: Waiting): ActivityNeeds | null {
    const about = cue.deckId !== undefined || (cue.about ?? []).length > 0;
    const asks = waitingOf(cue, waiting).length > 0;
    if (about && !asks) return null;
    if (cue.seen && !(cue.kind === 'ghsecurity' && waiting !== null && asks)) return null;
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

/** How many things in these rows need the person: a row is one, a security alert's row the alerts in it that ask, each once. */
function needsCount(cues: SoundCues, waiting: Waiting): number {
    const things = new Set<string>();
    for (const cue of cues) {
        if (activityNeeds(cue, waiting) === null) continue;
        const alerts = cue.kind === 'ghsecurity' ? waitingOf(cue, waiting) : [];
        for (const thing of alerts.length > 0 ? alerts : [cue.id]) things.add(thing);
    }
    return things.size;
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
    if (detail === verb || detail === eventOf(cue)) return { step, text: '' };
    return { step, text: detail.startsWith(`${verb}: `) ? detail.slice(verb.length + 2) : detail };
}

/** One row: an event, or a run of the same event on the same subject back to back (newest first), with its count. */
export interface ActivityEvent {
    readonly type: 'event';
    readonly key: string;
    readonly kind: CueKind;
    readonly newest: SoundCue;
    /** Every event in the row, newest first: what its Clear takes off the list. */
    readonly ids: readonly string[];
    readonly count: number;
    /** Any of its events unseen. */
    readonly unseen: boolean;
    readonly subject: string;
    readonly event: string;
    readonly workspaceId: string | null;
    /**
     * Where it happened, in words (Tynn #1141): the workspace's name, "Genie" for Genie's own internal workspace (never its
     * `__genie__` id), {@link MACHINE_NAME} for what belongs to none. Resolved here, so nothing that draws a row reads an id.
     */
    readonly workspace: string;
    readonly needs: ActivityNeeds | null;
}

export interface ActivityDayLine { readonly type: 'day'; readonly key: string; readonly label: string }

export interface ActivityFilter {
    readonly kind: ActivityKind;
    /** `all`, a workspace's id, or {@link MACHINE} for what belongs to none. */
    readonly workspace: string;
    /** What needs the person above the rest, under a line of its own. It hides nothing. */
    readonly needsFirst?: boolean | undefined;
    /** Leave out what was seen. */
    readonly unseenOnly?: boolean | undefined;
    /** Only the rows that hold each of these words, anywhere in what they show. */
    readonly text?: string | undefined;
}

/** The workspace filter's entry for what belongs to no workspace. */
export const MACHINE = 'machine';
export const MACHINE_NAME = 'This workstation';

export interface ActivityViewModel {
    readonly items: readonly (ActivityEvent | ActivityDayLine)[];
    /** Events per chip, of the workspace filtered to: how many it would show, so of what is unseen or searched for only, when that is on. */
    readonly counts: Record<ActivityKind, number>;
    /**
     * The workspace filter's entries: each workspace with events, by name, in the order of its newest; the machine last. The one
     * filtered to is there with none too: once its rows were cleared the filter would name another (Tynn #1481).
     */
    readonly workspaces: readonly { id: string; name: string; count: number }[];
    /** Events shown (not rows): the footer's "N events"; how many are new; how many things in them need the person ({@link needsCount}). */
    readonly total: number;
    readonly fresh: number;
    readonly needs: number;
    /** Anything on the list at all, whatever the filter leaves out. */
    readonly any: boolean;
}

/** The line over what needs the person, with `needsFirst`. */
export const NEEDS_LINE = 'Needs you';

const placeOf = (cue: SoundCue): string => cue.workspaceId ?? MACHINE;
const subjectKey = (cue: SoundCue, subject: string): string => (cue.agentId ? `agent:${cue.agentId}` : cue.workspaceId ? `workspace:${cue.workspaceId}` : `machine:${subject}`);

/** What is on the person's Activity list: all but what they cleared (Tynn #1481). */
const listed = (cues: SoundCues): SoundCues => cues.filter((c) => c.cleared !== true);

const placeName = (cue: SoundCue, names: CueNames): string => (cue.workspaceId === null ? MACHINE_NAME : cueWorkspaceName(cue.workspaceId, names));

/** Everything a row says, and what its alerts are about: what Search looks through. */
function wordsOf(cue: SoundCue, names: CueNames): string {
    const { step, text } = activityContext(cue);
    return [cueSubject(cue, names), placeName(cue, names), eventOf(cue), cue.what, step, text, ...(cue.about ?? []).flatMap((a) => [a.title, a.repo, a.ref])].filter(Boolean).join(' ').toLowerCase();
}

/**
 * The tab's rows and totals for `filter`: newest first, a day line wherever the day changes (none for today at the top); with
 * `needsFirst`, what needs the person before all of it.
 */
export function activityView(log: SoundCues, filter: ActivityFilter, ctx: { now: number; names?: CueNames | undefined; waiting?: Waiting | undefined }): ActivityViewModel {
    const list = listed(log);
    const names = ctx.names ?? {};
    const waiting = ctx.waiting ?? null;
    const wanted = (filter.text ?? '').toLowerCase().split(' ').filter(Boolean);
    const cues = list.filter((c) => {
        if (filter.unseenOnly && c.seen) return false;
        if (wanted.length === 0) return true;
        const words = wordsOf(c, names);
        return wanted.every((w) => words.includes(w));
    });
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
        items.push({ type: 'event', key: `${newest.id}`, kind: newest.kind, newest, ids: run.cues.map((c) => c.id), count: run.cues.length, unseen: run.cues.some((c) => !c.seen), subject: run.subject, event: eventOf(newest), workspaceId: newest.workspaceId, workspace: placeName(newest, names), needs });
        run = null;
    };
    const first = filter.needsFirst ? shown.filter((c) => activityNeeds(c, waiting) !== null) : [];
    const up = new Set(first);
    for (const cue of [...first, ...shown.filter((c) => !up.has(c))]) {
        const label = up.has(cue) ? NEEDS_LINE : activityDay(cue.at, ctx.now);
        if (label !== day) {
            close();
            if (day !== null || label !== 'Today') items.push({ type: 'day', key: `day:${label}`, label });
            day = label;
        }
        const subject = cueSubject(cue, names);
        // A question is its own row, each waiting on its own answer: two from one agent back to back are two rows.
        const own = GROUP[cue.kind] === 'questions' ? `|${cue.deckId ?? cue.detail}` : '';
        // Mail from another workstation is one row per sender (Tynn #1111): its context is who wrote.
        const from = cue.kind === 'outsidemail' ? `|${cue.person ? 'person' : ''}|${cue.context ?? ''}` : '';
        const key = `${cue.kind}|${subjectKey(cue, subject)}|${cue.what ?? ''}${own}${from}`;
        if (run && run.key === key) { run.cues.push(cue); continue; }
        close();
        run = { key, cues: [cue], subject };
    }
    close();

    const byPlace = new Map<string, number>();
    // Every workspace of the list, also one the other filters leave nothing of: the choice does not shrink while someone types.
    const kept = new Set(cues);
    for (const c of [...list].sort((a, b) => b.at - a.at)) byPlace.set(placeOf(c), (byPlace.get(placeOf(c)) ?? 0) + (kept.has(c) ? 1 : 0));
    if (filter.workspace !== 'all' && !byPlace.has(filter.workspace)) byPlace.set(filter.workspace, 0);
    const workspaces = [...byPlace].filter(([id]) => id !== MACHINE).map(([id, count]) => ({ id, name: cueWorkspaceName(id, names), count }));
    if (byPlace.has(MACHINE)) workspaces.push({ id: MACHINE, name: MACHINE_NAME, count: byPlace.get(MACHINE)! });

    return {
        items, counts, workspaces,
        total: shown.length,
        fresh: shown.filter((c) => !c.seen).length,
        needs: needsCount(shown, waiting),
        any: list.length > 0,
    };
}

/** The Activity tab's own words: how many events are new, and how many need the person, over everything on the list. */
export function activityTabCounts(log: SoundCues, waiting: Waiting): { fresh: number; needs: number } {
    const cues = listed(log);
    return { fresh: cues.filter((c) => !c.seen).length, needs: needsCount(cues, waiting) };
}

/** The Activity table's columns, in mockup A's order: unseen dot, When, Agent, Workspace, What happened, Context, Actions. */
export type ActivityColumn = 'dot' | 'when' | 'agent' | 'workspace' | 'what' | 'context' | 'actions';
export const ACTIVITY_COLUMNS: readonly ActivityColumn[] = ['dot', 'when', 'agent', 'workspace', 'what', 'context', 'actions'];

/**
 * Least needed first: what folds into the second line under the event text as the board narrows (Tynn #1141). The event,
 * its time, its unseen dot and its actions never fold: they are the row.
 */
export const FOLD_ORDER: readonly ActivityColumn[] = ['workspace', 'context', 'agent'];

/**
 * EACH COLUMN'S FLOOR, in px, for fitting: the width under which its words are cut to a few letters (the #2282 picture).
 * The agent's holds its dot, its logo and 88 px of its name: its end and some of its start, so two are told apart (Tynn #1134).
 * The dot's track holds the row's left edge too (2 px border, 18 px padding: a subgrid row's padding is taken out of its
 * first track). Actions is as wide as the widest row's buttons: Answer/Review/Retry with Open and Clear, else the two icons.
 */
const FLOOR_PX: Readonly<Record<Exclude<ActivityColumn, 'actions'>, number>> = { dot: 28, when: 40, agent: 124, workspace: 96, what: 160, context: 120 };
const ACTIONS_PX = { withAction: 132, iconsOnly: 52 } as const;
/** The table's column gap (`gap-x-3`) and the row's right padding (`pr-5`, added to the last track). */
const GAP_PX = 12;
const RIGHT_EDGE_PX = 20;

/**
 * THE ROOM A NAME NEEDS TO STAND THERE WHOLE (Tynn #1134), from the letters of the longest one on the list: in its column with its dot and
 * logo, and on a line of its own under the event, in that line's smaller type. Genie's letters are about this wide; one a little wider
 * is cut in its middle or goes on to a second line, never lost. One name beyond {@link LONGEST_NAME} letters takes no more room from
 * the rest of the list.
 */
const NAME_MARKS_PX = 36;
const LONGEST_NAME = 32;
const nameRoomPx = (longest: number, letterPx: number): number => Math.ceil(Math.min(longest, LONGEST_NAME) * letterPx) + NAME_MARKS_PX;
const nameColumnPx = (longest: number): number => Math.max(FLOOR_PX.agent, nameRoomPx(longest, 7.2));
const nameLinePx = (longest: number): number => Math.max(FLOOR_PX.what, nameRoomPx(longest, 6.3));

/** The narrowest these columns can be laid out: their floors, the gaps between, the row's right edge. */
export function activityColumnsMinPx(columns: readonly ActivityColumn[], actions: boolean, longest = 0): number {
    const floor = (c: Exclude<ActivityColumn, 'actions'>): number => (c === 'agent' ? nameColumnPx(longest) : c === 'what' && !columns.includes('agent') ? nameLinePx(longest) : FLOOR_PX[c]);
    const tracks = columns.reduce((sum, c) => sum + (c === 'actions' ? (actions ? ACTIONS_PX.withAction : ACTIONS_PX.iconsOnly) : floor(c)), 0);
    return tracks + GAP_PX * Math.max(0, columns.length - 1) + RIGHT_EDGE_PX;
}

/**
 * THE COLUMNS THAT FIT THE BOARD (Tynn #1141, issue #828). Genie's chat sits beside the Dashboard on every page, so in a
 * 1280 px window the board is ~550 px; mockup A's seven columns at that width cut What happened and Context to a few
 * letters. Columns fold in {@link FOLD_ORDER} — into a second line under the event text, never dropped — until what is left
 * fits `width` (the table's measured width). `actions`: whether any row shown has its Answer/Review/Retry. `width: null`
 * (not measured: a server render, a test with no layout) keeps every column, as mockup A drew them. `longest`: the letters of the
 * longest name on the list; one that its column cannot hold gives the column up before the context does (Tynn #1134).
 */
export function fitActivityColumns({ width, actions, longest = 0 }: { width: number | null; actions: boolean; longest?: number }): { columns: readonly ActivityColumn[]; folded: readonly ActivityColumn[] } {
    if (width === null) return { columns: ACTIVITY_COLUMNS, folded: [] };
    let columns = [...ACTIVITY_COLUMNS];
    const folded: ActivityColumn[] = [];
    const order: readonly ActivityColumn[] = nameColumnPx(longest) > FLOOR_PX.agent ? ['workspace', 'agent', 'context'] : FOLD_ORDER;
    for (const fold of order) {
        if (activityColumnsMinPx(columns, actions, longest) <= width) break;
        columns = columns.filter((c) => c !== fold);
        folded.push(fold);
    }
    return { columns, folded };
}

/**
 * Each column's track: mockup A's proportions (agent 3 : workspace 2.5 : what 4 : context 6) rather than its pixels, each with
 * a floor so a column is never squeezed to letters: the fit above folds a column before its floor is reached, and below the
 * last fold the table scrolls sideways rather than cut the event.
 */
const TRACK: Readonly<Record<ActivityColumn, string>> = {
    dot: '28px', when: '40px', agent: 'minmax(124px,3fr)', workspace: 'minmax(80px,2.5fr)', what: 'minmax(150px,4fr)', context: 'minmax(100px,6fr)', actions: 'auto',
};

/**
 * The grid template for those columns: one value, set once on the table (the header and rows are its subgrids). Once Context
 * folds, its words are on the event's second line, so the event column takes Context's share as well (4 + 6): at ~552 px the
 * Agent column kept its 3 : 4 and the second line was cut to a word (the first #1141 picture at 1280).
 */
export function activityGridTemplate(columns: readonly ActivityColumn[], actions = false, longest = 0): string {
    // Without the agent's column it is the narrowest board there is (382 px in a 480 px window): the row stays inside it, beside an Answer.
    const what = columns.includes('context') ? (columns.includes('agent') ? TRACK.what : `minmax(${nameLinePx(longest)}px,5fr)`) : columns.includes('agent') ? 'minmax(150px,10fr)' : 'minmax(112px,10fr)';
    // Beside Genie's chat the workspace has folded: a name is cut there and the context has room over, so the two share alike (Tynn #1134).
    const beside = columns.includes('context') && !columns.includes('workspace');
    return columns.map((c) => (c === 'what' ? what : c === 'agent' ? `minmax(${nameColumnPx(longest)}px,${beside ? 5 : 3}fr)` : beside && c === 'context' ? 'minmax(100px,5fr)' : c === 'actions' && actions ? `minmax(${ACTIONS_PX.withAction + RIGHT_EDGE_PX}px,auto)` : TRACK[c])).join(' ');
}
