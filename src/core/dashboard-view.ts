import { keyRefusedWords } from './account-key.js';
import type { WaitingBadge } from './waiting.js';
import { accountLine, type MoveAfter } from './account-move.js';
import type { MoveHold } from './move-hold.js';
import type { AccountPause } from './account-pause.js';
import { minutesWords, type StalledTurn } from './hung-call.js';
import { fullPlanView, type ChatPlanView } from './chat-plan.js';
import { limitTitle, limitWords } from './limit-words.js';
import { FRESH_FIX } from './provider-stops.js';
import type { GateView } from './rate-limit-gate.js';
import type { CommsLink } from './comms.js';
import type { ComingAgent } from './restore-states.js';
/**
 * THE DASHBOARD'S DECISIONS, with no React in sight.
 *
 * Every rule the board encodes — the sort, the status vocabulary, which cells exist for
 * which fidelity, when context appears — lives here as a pure function, so it can be tested
 * without a DOM. A decision taken inside a component is a decision nobody checks, and the
 * previous build put most of them there.
 *
 * ## What the Dashboard IS
 *
 * *"What is being produced, and by whom?"* A board you READ. It has **no resolving control
 * anywhere** — no approve, no deny, no answer, no composer, not even in a row tray. A row
 * click (a waiting one too) opens that agent's chat beside the board, which stays (the owner,
 * 2026-10-28); a question is answered on the Deck, its toast or that chat. `A`/`D` are
 * deliberately unbound on this surface.
 *
 * ## The rule that governs every cell
 *
 * A number Genie cannot see renders as **NOTHING** — never a dash, never a zero. A dash
 * reads as zero, and a zero is a confident claim: a `0` in a collaborator cell says this
 * agent works alone. The opposite also holds: `[]` and `0` from a *declared* agent are
 * FACTS. Those two cases are different types here, not a convention.
 */

/** What Genie can see of an agent. Decides which cells exist at all, not just their values. */
export type Fidelity =
    /** Speaks ACP. Reports plan, deliveries, comms, usage. */
    | 'declared'
    /** A TUI the user opened via Take Over. Genie sees activity and nothing else. */
    | 'observed'
    /** On another workstation. Presence only. */
    | 'remote';

/**
 * `cooling` (the owner, 2026-11-01): the 15 s after a turn that replied (core/session.ts COOLING_MS). It has its own word
 * and colour, and it is WORKING for every order, group and count on the board (`rankOf`), so an agent between turns does
 * not jump; the move to Idle 15 s later is the only reorder.
 */
/**
 * `starting` (Tynn #1164) is what a row SHOWS, never its `state`: the host says beside a stopped row that it is about to start
 * (`AgentRow.coming`), so a window that does not know the field reads Stopped, as before.
 */
export type AgentState = 'waiting' | 'broken' | 'working' | 'cooling' | 'starting' | 'idle' | 'sleeping' | 'stopped' | 'remote';

/** The Dashboard is one alphabetical list. Sleeping and Stopped are independent display filters. */
export function dashboardRows(rows: readonly AgentRow[], show: { sleeping: boolean; stopped: boolean; /** Stopped here, on this board: they stay where they are (Tynn #1771). */ stay?: ReadonlySet<string> }): readonly AgentRow[] {
    return rows.filter((row) => (shownState(row) !== 'sleeping' || show.sleeping) && (shownState(row) !== 'stopped' || show.stopped || show.stay?.has(row.id) === true))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }) || a.id.localeCompare(b.id));
}

export type DeliveryKind = 'commit' | 'file' | 'handoff' | 'answer';

export interface Delivery {
    kind: DeliveryKind;
    /** The commit sha, path, target or answer text. */
    main: string;
    sub: string | null;
    /** Only ever from a real diff. Never estimated — see `plus`/`minus` in the tests. */
    plus: number | null;
    minus: number | null;
    age: string;
}

export interface AgentRow {
    /** What the host will do with it while it does not run (Tynn #1164). Absent = nothing: a stopped agent is stopped. */
    coming?: ComingAgent | null | undefined;
    /** The person stopped it (Tynn #1771): only the person starts it again. Absent = not so, or an older Genie does not say it. */
    stoppedByYou?: true | undefined;
    /** It has had no run since Genie was opened (Tynn #1771), as its page and its chat say. Absent = it had one, or an older Genie does not say it. */
    notStarted?: true | undefined;
    /** Its last run is not over yet, or left programs running, which `left` names (Tynn #1771). Absent = it is over, or an older Genie does not say it. */
    ending?: { readonly left?: string } | undefined;
    /** When the run it has now began (Tynn #1771): it runs, and can be stopped. Absent = no run, or an older Genie does not say it. */
    runSince?: number | undefined;
    /** What it waits for, in words, while its turn is over (Tynn #1377): `Waiting for crank`. Absent = nothing. */
    waiting?: string | undefined;
    /** Its provider login's rate-limit gate (Tynn #794); absent/`null` = not reported. */
    limit?: GateView | null | undefined;
    /** Signed out of its provider (the login refused, #967): `Log in` fixes it. Absent = not reported. */
    signedOut?: boolean | undefined;
    /** The account whose API key was refused (Tynn #1452). Absent = not so. */
    keyRefused?: { readonly id: string; readonly label: string } | undefined;
    /** What it is missing of Tynn on this computer, in words (Tynn #1016): its row in the workspace's list says so. Absent = nothing. */
    tynnMissing?: string | undefined;
    /** Its account is paused by the provider: said, with why. Absent/`null` = not paused. */
    accountPaused?: AccountPause | null | undefined;
    /** Genie is about to stop for an update or a quit: nothing is started or moved now (Tynn #1542). */
    waitsForUpdate?: true | undefined;
    /** Tynn #1084: the account it is on, and the one it moves to (core/account-move.ts). Absent = not known. */
    account?: { readonly label: string; readonly movesTo?: string; readonly after?: MoveAfter; readonly whenQuiet?: true; readonly withWork?: true; readonly holds?: MoveHold; readonly restarting?: true; readonly stays?: string } | undefined;
    /** Background shells and tasks still running after its turn ended: it reads Working, not Idle. */
    background?: number | null | undefined;
    id: string;
    name: string;
    provider: string;
    workspaceId: string;
    fidelity: Fidelity;
    state: Exclude<AgentState, 'starting'>;
    /** `Working 12m` / `Idle 42m` — the duration half. */
    duration: string | null;
    /** It compacts its conversation (Tynn #1549), and for how long; `null` = under a minute. Absent = it does not. */
    compacting?: string | null | undefined;
    /** The question text, when waiting. */
    ask: string | null;
    /** Why it is broken, and what fixes it. */
    reason: string | null;
    /** The real reason comes a moment later, and nobody is told of this one (Tynn #1226). Absent = `reason` is it. */
    reasonComing?: true | undefined;
    fixes: readonly string[];
    /** `4/7` — a plan step, when the agent reports one. */
    step: string | null;
    /** That plan's steps, from the host's snapshot (`LiveSession.planSteps`): the plan cell's hover (Tynn #918). Absent/`null` = none reported. */
    planSteps?: readonly { readonly content: string; readonly status: string }[] | null | undefined;
    /** What started its current turn, first line (core/turn-now.ts); absent/`null` = not reported. */
    asked?: string | null | undefined;
    /** The tool its turn is in now, by title; absent/`null` = none running, or not reported. */
    tool?: string | null | undefined;
    /** Its turn was ended as stalled (Tynn #855): ranked with Broken, said as Stalled. Absent/`null` = not stalled. */
    stalled?: StalledTurn | null | undefined;
    /** Its provider stopped its turn (Tynn #1804), and what comes of it. Absent = not so, or an older host. */
    afterStop?: 'goes-on' | 'waits' | undefined;
    /** Its last finished turn's handoff (Genie's record of finished turns); absent/`null` = none. */
    handoff?: { text: string; at: number } | null | undefined;
    target: string | null;
    /** Byte activity for an observed agent. A measurement, where a target is a claim. */
    activity: readonly number[] | null;
    delivery: Delivery | null;
    /** `null` = Genie cannot attribute it. NEVER 0 — a zero claims the agent works alone. */
    collaborators: number | null;
    /**
     * Seconds since the most recent message on any of this agent's links.
     *
     * `null` = the edge is real but its recency is NOT observable, which is a different
     * claim from "it has been quiet" and must not render as one.
     *
     * This replaced a `commsLive: boolean`. The boolean was *derived* — "traffic in the
     * last 30s" is `age <= 30` — and keeping both let them disagree: a fixture with zero
     * collaborators and `commsLive: true` asserted traffic on a link that did not exist, and
     * the suite was green about it. One fact, stored once.
     */
    commsAgeSeconds: number | null;
    /** Each collaborator link (peer id, count, age), newest first — the collaborator reveal's lanes. `null` = not measured. */
    links?: readonly CommsLink[] | null | undefined;
    /** Tokens used. `null` = not reported (an observed agent never reports it). */
    contextUsed: number | null;
    contextSize: number | null;
}

/** Context is a *warning*, not a readout — it appears only once it is worth acting on. */
export const CONTEXT_WARN_AT = 160_000;
export const CONTEXT_DANGER_AT = 180_000;

/**
 * Sort order: **waiting → broken → working → idle → remote**.
 *
 * The board overruled a commissioned design that sorted by delivery recency and argued
 * explicitly against demanding rows first. The board wins: an agent that has stopped and is
 * waiting on a human is the only state where the human is the bottleneck, so it leads.
 */
const STATE_ORDER: Record<AgentState, number> = {
    waiting: 0, broken: 1, working: 2, cooling: 2, starting: 3, idle: 4, sleeping: 5, stopped: 6, remote: 7,
};

/**
 * THE STATE A ROW IS SORTED, GROUPED AND COUNTED AS: its own, except Cooling, which is Working (the owner: "Cooling is
 * treated the same as Working in terms of how the dashboard list is sorted"). Counted with Working too, rather than as a
 * chip of its own: a `1 cooling` chip would appear and vanish every turn, the flicker this state exists to remove, and
 * the count then always agrees with the Working group the row sits in.
 *
 * Background work is Working here too (the owner, genie#1528: "an agent that is working in the background is not an idle
 * agent, just an idle chat"). This is the board's rank only: `row.state` stays `idle`, as its chat is.
 */
export function rankOf(row: Pick<AgentRow, 'state' | 'fidelity' | 'background' | 'coming'>): Exclude<AgentState, 'cooling'> {
    const shown = shownState(row);
    return shown === 'cooling' ? 'working' : shown;
}

/** AN AGENT ABOUT TO START, OR THAT COULD NOT (Tynn #1164): one state and one word, for its row and for its own page's header. */
export function comingStatus(coming: ComingAgent): { readonly state: 'starting' | 'broken' | 'stopped'; readonly cell: { readonly word: string; readonly detail: string; readonly tone: 'muted' | 'bad' } } {
    if (coming.phase === 'stopped-by-you') return { state: 'stopped', cell: { word: 'Stopped by you', detail: coming.words, tone: 'muted' } };
    if (coming.phase === 'ending') return { state: 'stopped', cell: { word: 'Stopping', detail: coming.words, tone: 'muted' } };
    if (coming.phase === 'not-ended') return { state: 'broken', cell: { word: 'Did not stop', detail: coming.words, tone: 'bad' } };
    return coming.phase === 'starting'
        ? { state: 'starting', cell: { word: 'Starting', detail: coming.words, tone: 'muted' } }
        : { state: 'broken', cell: { word: 'Could not start', detail: coming.words, tone: 'bad' } };
}

/** The person stopped it (Tynn #1771): why nothing happens there, and what changes that. */
const STOPPED_BY_YOU: ComingAgent = { phase: 'stopped-by-you', words: 'Its mail and flows wait until you start it or write to it.' };
const ENDING: ComingAgent = { phase: 'ending', words: 'Genie ends its programs.' };
/** What is said of a stopped agent: that it starts, or could not, comes first; then that it is not over yet, and at last who stopped it. */
function standing(row: Pick<AgentRow, 'state' | 'coming' | 'stoppedByYou' | 'ending'>): ComingAgent | null {
    if (row.state !== 'stopped') return null;
    if (row.coming) return row.coming;
    if (row.ending) return row.ending.left === undefined ? ENDING : { phase: 'not-ended', words: `Still running: ${row.ending.left}. Press Stop to try again.` };
    return row.stoppedByYou === true ? STOPPED_BY_YOU : null;
}

/** What the snapshot says of one agent that does not run, Genie's own included; `null` = nothing. */
export function comingOf(snapshot: { readonly agents: readonly AgentRow[]; readonly osAgent?: AgentRow | null | undefined }, id: string): ComingAgent | null {
    const row = snapshot.agents.find((a) => a.id === id) ?? (snapshot.osAgent?.id === id ? snapshot.osAgent : null);
    return row ? standing(row) : null;
}

/** Whether the person stopped it, and nothing but the person starts it (Tynn #1771). */
export function stoppedByYouIn(snapshot: { readonly agents: readonly AgentRow[]; readonly osAgent?: AgentRow | null | undefined }, id: string): boolean {
    const row = snapshot.agents.find((a) => a.id === id) ?? (snapshot.osAgent?.id === id ? snapshot.osAgent : null);
    return row?.state === 'stopped' && row.stoppedByYou === true && !row.coming;
}

/** What the background rule reads. The state is a string for the tab strip's roster, and a row with no fidelity is not declared. */
interface BackgroundFacts<S extends string = string> {
    readonly state: S;
    readonly fidelity?: Fidelity | undefined;
    readonly background?: number | null | undefined;
    readonly coming?: ComingAgent | null | undefined;
    readonly ending?: { readonly left?: string } | undefined;
}

/**
 * ITS TURN ENDED, ITS WORK DID NOT (the owner, 2026-10-21): background shells and tasks are still running. Only a declared
 * agent: an observed one is seen as bytes, and a remote one as presence. A waiting or broken row stays what it is.
 *
 * THE ONE RULE: the word (`statusOf`), the groups, counts and order (`rankOf`), the dots and the rail's pulse (`shownState`)
 * all come from here.
 */
function workingInBackground(row: BackgroundFacts): boolean {
    return (row.state === 'idle' || row.state === 'cooling' || row.state === 'sleeping') && row.fidelity === 'declared' && (row.background ?? 0) > 0;
}

/**
 * THE STATE A ROW'S DOT SHOWS: its own, except background work, which is Working, and a stopped agent the host is about to
 * start (Starting) or could not start (Broken: it needs the person; Tynn #1164). Unlike `rankOf`, Cooling keeps its own
 * colour. Display only: anything deciding behaviour reads the session, and `row.state` is unchanged.
 */
export function shownState<S extends string>(row: BackgroundFacts<S>): S | 'working' | 'starting' | 'broken' | 'stopped' {
    if (row.state === 'stopped' && row.coming) return comingStatus(row.coming).state;
    // Programs of it still run (Tynn #1771): that needs the person, and no filter hides it.
    if (row.state === 'stopped' && row.ending?.left !== undefined) return 'broken';
    return workingInBackground(row) ? 'working' : row.state;
}

/** It does not work, and nothing went wrong (Tynn #1771): never started, or only its turn was stopped and it still runs. */
const atRest = (row: AgentRow): boolean => row.notStarted === true || row.runSince !== undefined;

/** Only its turn was stopped: the agent runs, and can be stopped (Tynn #1771). */
export function onlyItsTurn(row: { readonly state?: string | undefined; readonly runSince?: number | undefined; readonly stoppedByYou?: true | undefined; readonly coming?: unknown; readonly ending?: unknown }): boolean {
    return row.state === 'stopped' && row.runSince !== undefined && row.stoppedByYou !== true && !row.coming && !row.ending;
}

/** The state whose colour a row has: its own, except that a stopped one is grey where nothing went wrong (Tynn #1771). Red is for one that ended by itself. */
export function colourState(row: AgentRow): AgentState {
    if (row.state !== 'stopped') return shownState(row);
    const phase = standing(row)?.phase;
    const calm = phase === undefined ? atRest(row) : phase === 'stopped-by-you' || (phase === 'ending' && row.stoppedByYou === true);
    return calm ? 'sleeping' : shownState(row);
}

export interface StatusCell {
    /** The word. `Working`/`Cooling`/`Idle` for declared; `Active`/`Quiet` for observed. */
    word: string;
    /** The detail beside it: a duration, the question, the failure reason. */
    detail: string | null;
    /** `cool`: Cooling's own colour, distinct from Working's `ok` and Idle's `muted`. */
    tone: 'ok' | 'warn' | 'bad' | 'muted' | 'cool';
    /** The hover on the detail: the full date and time a rate-limit hold resumes. Absent = no hover. */
    title?: string;
}

/**
 * The status word and its detail.
 *
 * Declared and observed use DIFFERENT vocabularies on purpose. `Working` is a claim about
 * what an agent is doing, which Genie only knows when the agent says so. For a TUI it can
 * see bytes and nothing else, so `Active` — the grammar carries the epistemology.
 */
export function statusOf(row: AgentRow): StatusCell {
    // ABOUT TO START BY ITSELF, or could not (Tynn #1164): the host's own words, and no error for one that only waits.
    const stands = standing(row);
    if (stands) return comingStatus(stands).cell;
    // It waited for the person when Genie ended, and nobody has started it since (Tynn #1804).
    if (row.state === 'stopped' && row.afterStop === 'waits') return { word: 'Waits for you', detail: 'stopped twice by its provider', tone: 'bad' };
    if (row.state === 'stopped') return { word: row.notStarted === true ? 'Not started' : 'Stopped', detail: null, tone: atRest(row) ? 'muted' : 'bad' };
    if (row.fidelity === 'remote') {
        return { word: 'Unreachable', detail: row.reason, tone: 'muted' };
    }
    // HELD FOR ITS PROVIDER'S LIMIT (Tynn #794): Paused, with until when — a waiting question still comes first.
    const held = row.state === 'waiting' ? null : limitWords(row.limit);
    if (held) { const title = limitTitle(row.limit); return { word: 'Paused', detail: held, tone: 'warn', ...(title ? { title } : {}) }; }
    // SIGNED OUT of its provider (the owner, 2026-10-18): what to do; the Agent view, the chat and the tray offer `Log in`.
    // ACCOUNT PAUSED by the provider (the owner, 2026-10-21): the account, not the agent; a waiting question still first.
    if (row.accountPaused && row.state !== 'waiting') return { word: 'Account paused', detail: row.accountPaused.words, tone: 'bad' };
    if (row.signedOut && row.state !== 'waiting') return { word: 'Signed out', detail: 'log in to continue', tone: 'warn' };
    if (row.keyRefused && row.state !== 'waiting') return { word: 'Key refused', detail: keyRefusedWords(row.keyRefused.label), tone: 'warn', title: keyRefusedWords(row.keyRefused.label) };
    // ENDED AS STALLED (Tynn #855): the provider stopped answering mid-turn — never Working.
    if (row.stalled && row.state === 'broken') return { word: 'Stalled', detail: `no events for ${minutesWords(row.stalled.silentMs)}`, tone: 'bad' };
    // STOPPED BY ITS PROVIDER (Tynn #1804): once, and its next message brings it on; twice in a row, and it waits for the person.
    if (row.afterStop === 'goes-on' && row.state !== 'waiting' && row.state !== 'working') return { word: 'Stopped by its provider', detail: 'goes on with the next message', tone: 'warn' };
    if (row.afterStop === 'waits' && row.state === 'broken') return { word: 'Waits for you', detail: 'stopped twice by its provider', tone: 'bad' };
    // The stronger fact than Cooling or Idle: its work is still running.
    if (workingInBackground(row)) return { word: 'Working', detail: `${row.background} in the background`, tone: 'ok' };
    switch (row.state) {
        case 'waiting':
            return { word: 'Waiting on you', detail: row.ask, tone: 'warn' };
        case 'broken':
            return { word: 'Broken', detail: row.reason, tone: 'bad' };
        case 'working':
            if (row.compacting !== undefined) return { word: 'Compacting', detail: row.compacting, tone: 'ok', title: 'Compacting the conversation' };
            return { word: row.fidelity === 'observed' ? 'Active' : 'Working', detail: row.duration, tone: 'ok' };
        case 'cooling':
            return { word: 'Cooling', detail: null, tone: 'cool' };
        case 'sleeping':
            return { word: 'Sleeping', detail: null, tone: 'muted' };
        default:
            return { word: row.fidelity === 'observed' ? 'Quiet' : 'Idle', detail: row.duration, tone: 'muted' };
    }
}

export type ContextCell = { used: number; size: number; pct: number; tone: 'warn' | 'bad' } | null;

/**
 * The context cell, or `null` for "render nothing".
 *
 * Three separate reasons to render nothing, and they are not the same thing:
 *  - an **observed** agent never reports context, so the cell does not exist for it;
 *  - a declared agent that has not reported yet is `null` — unknown, not zero;
 *  - a declared agent **below the threshold** is fine, and a readout nobody needs is noise.
 *
 * Only the third is "nothing is wrong". The first two are "we cannot see", and neither may
 * render a dash, because a dash reads as zero.
 */
export function contextOf(row: AgentRow): ContextCell {
    if (row.fidelity !== 'declared') return null;
    if (row.contextUsed === null || row.contextSize === null || row.contextSize <= 0) return null;
    if (row.contextUsed < CONTEXT_WARN_AT) return null;

    return {
        used: row.contextUsed,
        size: row.contextSize,
        pct: Math.round((row.contextUsed / row.contextSize) * 100),
        tone: row.contextUsed >= CONTEXT_DANGER_AT ? 'bad' : 'warn',
    };
}

/**
 * How recently an edge carried traffic. Structurally Fancy's `ActivityLevel`, declared here
 * so that `src/core` stays free of anything that imports React — the assignment is checked
 * at the component boundary instead.
 *
 * `'unseen'` exists in the component and is deliberately NOT in this union: it means "it
 * moved and you have not looked", which is a badge, and **the Deck is the only surface that
 * carries badges**.
 */
export type CommsLevel = 'live' | 'recent' | 'quiet';

/** The board's own words: "a violet pulsing dot when a link carried traffic in the last 30s". */
export const COMMS_LIVE_WITHIN = 30;
/**
 * Beyond live, still part of what is happening now. Five minutes is roughly one turn, so
 * inside it a link belongs to the current work; past it the honest word is quiet.
 */
export const COMMS_RECENT_WITHIN = 300;

export type CommsCell = { count: number; level: CommsLevel | null } | null;

/**
 * The comms cell, or `null` for "this cell does not exist".
 *
 * **Three different nothings live in this one function**, and collapsing any two of them is
 * the mistake §5 is about:
 *
 *  1. **No cell.** An observed or remote agent does not report collaborators, so the cell is
 *     absent — not empty, not zero.
 *  2. **No cell.** A declared agent whose count could not be attributed. `0` here would say
 *     it works alone, when the truth is Genie could not join the table.
 *  3. **A cell with no light.** `level: null` — the count is a fact we hold, the recency is
 *     not. `ActivityLight` renders nothing for it, because a grey dot asserts "quiet".
 *
 * And a measured `0` (Tynn #769; the owner, 2026-11-29, a board whose Comms column was twenty zeros: "so much wasted
 * space"): **no cell either**. It used to render, as the fact "works alone"; on a board where most agents work alone
 * it was a column of zeros nobody reads, and it held the column open. An agent with collaborators shows their count;
 * one without shows nothing, the same as Context below its threshold.
 */
export function commsOf(row: AgentRow): CommsCell {
    if (row.fidelity !== 'declared') return null;
    if (row.collaborators === null || row.collaborators <= 0) return null;

    const level: CommsLevel | null =
        row.commsAgeSeconds === null ? null
        : row.commsAgeSeconds <= COMMS_LIVE_WITHIN ? 'live'
        : row.commsAgeSeconds <= COMMS_RECENT_WITHIN ? 'recent'
        : 'quiet';

    return { count: row.collaborators, level };
}

/** The board's columns, in order. */
export type DashboardColumn = 'agent' | 'workspace' | 'status' | 'target' | 'delivery' | 'comms' | 'context' | 'windows' | 'stop';

/**
 * EACH COLUMN'S TRACK (Tynn #769; the owner, 2026-11-29, ~1130 px and ~20 agents: "so much wasted space and cutoff data").
 * They were fixed (`150px 120px …`): every name cut to a letter beside its account's address, the workspace cut at 120 px,
 * while three empty columns kept their width. Now:
 *  - **agent** is `max-content`: the longest name on the board sets it, so a name is never cut (its cell caps a
 *    pathological one, with the whole name as its tooltip). The header and every row share the ONE grid (subgrid), which is
 *    what lets a content-sized track line up.
 *  - **workspace** grows to its name up to 16rem (`fit-content`), then cuts with its tooltip.
 *  - **status / target / delivery** share what is left, target the largest share; their minimums keep a word readable.
 *  - **comms / context / windows** are as wide as what they show. The first and last tracks must be content-sized: in a
 *    subgrid the row's own padding is added to their items, and a fixed track (windows was 1.75rem) cannot grow for it.
 */
export const COLUMN_TRACK: Readonly<Record<DashboardColumn, string>> = {
    agent: 'max-content',
    workspace: 'minmax(6rem,max-content)',
    // Never narrower than its word and badges, which are read whole; only the detail after them is cut (Tynn #1337).
    status: 'minmax(max-content,1fr)',
    // A rem less than the others: that is what Stop costs a board of 600 px, which keeps its target (Tynn #1771).
    target: 'minmax(5rem,2fr)',
    delivery: 'minmax(6rem,1.25fr)',
    comms: 'max-content',
    context: 'max-content',
    windows: 'max-content',
    stop: 'max-content',
};

export const COLUMN_LABEL: Readonly<Record<DashboardColumn, string>> = {
    agent: 'Agent', workspace: 'Workspace', status: 'Status', target: 'Current target', delivery: 'Latest delivery',
    comms: 'Comms', context: 'Context', windows: 'Open in a new window', stop: 'Stop or start',
};

/**
 * THE COLUMNS THIS BOARD DRAWS: a column no row fills is not drawn at all (Tynn #769), header and cells both, so its width
 * goes to the columns that have something to say. Agent, Workspace and Status always have something. `windows` is whether
 * any row may open windows (a renderer fact: its openers and the window's scope).
 */
export function dashboardColumns(rows: readonly AgentRow[], has: { windows: boolean; /** This window may stop agents (Tynn #1771). */ stop?: boolean }): readonly DashboardColumn[] {
    const columns: DashboardColumn[] = ['agent', 'workspace', 'status'];
    if (rows.some((row) => targetOf(row) !== null)) columns.push('target');
    if (rows.some((row) => row.delivery !== null)) columns.push('delivery');
    if (rows.some((row) => commsOf(row) !== null)) columns.push('comms');
    if (rows.some((row) => contextOf(row) !== null)) columns.push('context');
    if (has.windows) columns.push('windows');
    // On every row, whether it has a Stop now or not: nothing moves when one comes or goes (Tynn #1771).
    if (has.stop) columns.push('stop');
    return columns;
}

/**
 * EACH COLUMN'S FLOOR, in px, for fitting (the tracks' own minimums; comms and context as wide as what they show). The agent's
 * is estimated from the longest name (`agentColumnPx`): its track is `max-content`, which only layout knows exactly.
 */
const COLUMN_MIN_PX: Readonly<Record<Exclude<DashboardColumn, 'agent'>, number>> = {
    workspace: 96, status: 96, target: 80, delivery: 96, comms: 56, context: 80, windows: 28, stop: 16,
};
/** The row's own edge: `pl-7` + its 2 px status border + `pr-5`; and the table's column gap (`gap-x-4`). */
const ROW_EDGE_PX = 28 + 2 + 20;
const COLUMN_GAP_PX = 16;
/** Least needed first: what the board gives up as it narrows. The floors keep Workspace and Current target both down to ~580 px; below that Current target goes first, then Workspace. Agent, Status and Stop (Tynn #1771) are never dropped. */
export const DROP_ORDER: readonly DashboardColumn[] = ['delivery', 'context', 'comms', 'windows', 'target', 'workspace'];

/**
 * The agent column's width, estimated: the longest name (capped at the cell's 28ch) at ~7.3 px a character in the 13px
 * medium face, plus the fidelity dot, the provider logo and their gaps. Generous on purpose: an overestimate drops a
 * column early, an underestimate overflows the board.
 */
export function agentColumnPx(names: readonly string[]): number {
    const longest = Math.min(28, Math.max(5, ...names.map((name) => name.length)));
    return Math.ceil(longest * 7.3) + 40;
}

/** The narrowest these columns can be laid out: the agent's estimate, each floor, the gaps between, the row's edge. */
export function columnsMinPx(columns: readonly DashboardColumn[], names: readonly string[], status: number = COLUMN_MIN_PX.status): number {
    const tracks = columns.reduce((sum, column) => sum + (column === 'agent' ? agentColumnPx(names) : column === 'status' ? status : COLUMN_MIN_PX[column]), 0);
    return tracks + COLUMN_GAP_PX * Math.max(0, columns.length - 1) + ROW_EDGE_PX;
}

/**
 * THE COLUMNS THAT FIT THE BOARD (Tynn #769). The board's width is the window's less the sidebar and genie's chat dock
 * (on every page, resizable): ~1130 px on the owner's screen, ~400 px in a 1130 px window with the dock at its default.
 * Drawing every column at any width cut the name (the fixed grid) or overflowed the board sideways. Columns are
 * dropped in `DROP_ORDER` until what is left fits `width` (the table's measured width); Agent and Status always stay.
 * `width: null` (not measured: a server render, a test with no layout) keeps every column given.
 */
export function fitColumns(columns: readonly DashboardColumn[], { width, names, status }: { width: number | null; names: readonly string[]; status?: number }): readonly DashboardColumn[] {
    if (width === null) return columns;
    let kept = [...columns];
    for (const drop of DROP_ORDER) {
        if (columnsMinPx(kept, names, status) <= width) break;
        kept = kept.filter((column) => column !== drop);
    }
    return kept;
}

/** What a row's Status cell must show whole: its word, and a badge for each kind of thing that waits. */
export interface StatusParts { readonly word: string; readonly badges: readonly WaitingBadge[] }

/** The Status column's floor, estimated as the agent's is: the widest word with its badges, whole, or with their counts alone. */
export function statusColumnPx(rows: readonly StatusParts[], short: boolean): number {
    const px = ({ word, badges }: StatusParts): number => badges.length === 0 ? 0
        : word.length * 7.3 + badges.reduce((sum, b) => sum + 6 + 18 + (short ? String(b.count) : b.label).length * 6, 0);
    return Math.ceil(Math.max(COLUMN_MIN_PX.status, ...rows.map(px)));
}

/**
 * THE COLUMNS THAT FIT, WITH WHAT WAITS (Tynn #1337). A badge is never cut and never lies over the next column, so the Status
 * column's floor grows with it. Before that costs the board a column, or where there is no more to give, badges show their count
 * alone (`short`), named in full for a screen reader and on hover.
 */
export function fitBoard(columns: readonly DashboardColumn[], { width, names, status }: { width: number | null; names: readonly string[]; status: readonly StatusParts[] }): { columns: readonly DashboardColumn[]; short: boolean } {
    if (width === null || status.every((s) => s.badges.length === 0)) return { columns: fitColumns(columns, { width, names }), short: false };
    const words = statusColumnPx(status, false), whole = fitColumns(columns, { width, names, status: words });
    const counted = fitColumns(columns, { width, names, status: statusColumnPx(status, true) });
    // In words wherever that costs nothing.
    return whole.length === counted.length && columnsMinPx(whole, names, words) <= width ? { columns: whole, short: false } : { columns: counted, short: true };
}

/**
 * The grid template for those columns: one value, set once on the table (the header and rows are its subgrids). With Workspace gone
 * there is no column left to give up, so the agent's name gives way: it is whole wherever there is room (Tynn #1842).
 */
export function dashboardGridTemplate(columns: readonly DashboardColumn[]): string {
    return columns.map((column) => column === 'agent' && !columns.includes('workspace') ? 'minmax(0,max-content)' : COLUMN_TRACK[column]).join(' ');
}

/** What the agent cell's provider logo says on hover about the account (Tynn #1084, #769), and whether it is a warning. */
export function accountWords(account: AgentRow['account']): { words: string; warn: boolean } | null {
    if (!account) return null;
    if (account.stays) return { words: `Stays on ${account.label}: ${account.stays}`, warn: true };
    const { words, warn } = accountLine(account);
    return { words, warn };
}

/** What occupies the "current target" column — they are mutually exclusive. */
export type TargetCell =
    | { kind: 'target'; step: string | null; text: string; /** The whole plan, listed on hover (Tynn #918); `null` = no steps to list. */ plan: ChatPlanView | null }
    | { kind: 'activity'; bars: readonly number[] }
    | { kind: 'fixes'; fixes: readonly string[] }
    | null;

export function targetOf(row: AgentRow): TargetCell {
    // A broken row replaces its target with the route to fix it. What it *was* doing is no
    // longer the useful fact.
    if (row.state === 'broken' && row.fixes.length > 0) return { kind: 'fixes', fixes: row.fixes };
    if (row.fidelity === 'observed' && row.activity) return { kind: 'activity', bars: row.activity };
    if (row.target) return { kind: 'target', step: row.step, text: row.target, plan: fullPlanView(row.planSteps) };
    return null;
}

/**
 * A WORKSPACE-LEVEL fault on the group header (the board: `⚠ repo site not found in moic.agi  [Locate repo]`): a
 * registered repo whose folder is not where the manifest says. One at a time — the first missing repo; the fix is a
 * door to the workspace's registry, where the path is edited. `null` when every registered repo is there, and when
 * the repos have not been read (not a fault Genie has seen).
 */
export interface WorkspaceFault {
    readonly text: string;
    /** The missing repo's slug; empty for the folder kind. */
    readonly repo: string;
    /** `folder`: the workspace's own folder is not there (host split P7), fixed by "Locate folder". Absent or `repo`: a registered repo's. */
    readonly kind?: 'repo' | 'folder' | undefined;
}

/** What is said of a workspace whose folder is not there. */
export const folderNotFound = (path: string): string => `folder not found: ${path}`;

/**
 * The workspace's fault. Its own folder not being there WINS over a missing repo: the repos of a folder that is gone
 * cannot be read, so nothing about them is a fact. The workspace is still listed; the fault rides its row.
 */
export function workspaceFault(
    repos: readonly { slug: string; missing?: boolean | undefined }[] | null,
    workspaceName: string,
    folder?: { readonly path: string; readonly missing?: boolean | undefined } | undefined,
): WorkspaceFault | null {
    if (folder?.missing === true) return { kind: 'folder', text: folderNotFound(folder.path), repo: '' };
    const gone = repos?.find((r) => r.missing === true);
    if (!gone) return null;
    return { text: `repo ${gone.slug} not found in ${workspaceName}.agi`, repo: gone.slug };
}

/**
 * A fault's text in two parts, for a line that has no room for all of it: everything before the path's LAST folder, which
 * may be cut short, and that last folder, which is always shown (a path is told apart by its end). The two are the text;
 * a text with no path in it is all head.
 */
export function faultTextParts(text: string): { head: string; tail: string } {
    const end = text.replace(/[\\/]+$/, '').length;
    const cut = Math.max(text.lastIndexOf('/', end - 1), text.lastIndexOf('\\', end - 1));
    return cut < 0 ? { head: text, tail: '' } : { head: text.slice(0, cut), tail: text.slice(cut) };
}

export interface WorkspaceGroup {
    workspaceId: string;
    rows: readonly AgentRow[];
    /** `4 agents · 1 waiting · 1 broken` — omits a clause that is zero rather than saying 0. */
    summary: string;
    /** True when the workspace has no agents, which offers "Add agent" rather than a blank. */
    empty: boolean;
    /** Present only when an ops project governs this workspace (§6.1). */
    governedBy?: string;
    /** Present only when the workspace has a fault of its own (its folder not there, or a missing repo). */
    fault?: WorkspaceFault;
}

export function groupByWorkspace(
    rows: readonly AgentRow[],
    workspaceIds: readonly string[],
    governedBy: Readonly<Record<string, string>> = {},
    faults: Readonly<Record<string, WorkspaceFault | null | undefined>> = {},
): readonly WorkspaceGroup[] {
    // Governed workspaces follow their governor (§6.1), in the given order.
    const ids = new Set(workspaceIds);
    const ordered: string[] = [];
    for (const id of workspaceIds) {
        const governor = governedBy[id];
        if (governor !== undefined && ids.has(governor)) continue;
        ordered.push(id);
        for (const child of workspaceIds) if (governedBy[child] === id) ordered.push(child);
    }
    return ordered.map((workspaceId) => {
        const mine = rows
            .filter((r) => r.workspaceId === workspaceId)
            .slice()
            .sort((a, b) => STATE_ORDER[rankOf(a)] - STATE_ORDER[rankOf(b)]);

        const count = (s: AgentState): number => mine.filter((r) => rankOf(r) === s).length;
        const parts: string[] = [];
        if (mine.length > 0) parts.push(`${mine.length} ${mine.length === 1 ? 'agent' : 'agents'}`);
        if (count('waiting') > 0) parts.push(`${count('waiting')} waiting`);
        if (count('broken') > 0) parts.push(`${count('broken')} broken`);

        return { workspaceId, rows: mine, summary: parts.join(' · '), empty: mine.length === 0, ...(governedBy[workspaceId] ? { governedBy: governedBy[workspaceId]! } : {}), ...(faults[workspaceId] ? { fault: faults[workspaceId]! } : {}) };
    });
}

export interface SummaryChip {
    label: string;
    state: Exclude<AgentState, 'cooling'>;
}

/**
 * The header chips.
 *
 * A state with no agents in it produces **no chip** rather than `0 broken`. Signals appear
 * only when true; a strip of zeroes is furniture that trains people to stop reading it.
 */
export function summaryChips(rows: readonly AgentRow[]): readonly SummaryChip[] {
    const label: Record<Exclude<AgentState, 'cooling'>, string> = {
        waiting: 'waiting on you', broken: 'broken', working: 'working', starting: 'starting', idle: 'idle', sleeping: 'sleeping', stopped: 'stopped', remote: 'unreachable',
    };
    const order: Exclude<AgentState, 'cooling'>[] = ['waiting', 'broken', 'working', 'starting', 'idle', 'sleeping', 'stopped', 'remote'];

    return order.flatMap((state) => {
        const n = rows.filter((r) => rankOf(r) === state).length;
        return n > 0 ? [{ label: `${n} ${label[state]}`, state }] : [];
    });
}

export interface StatusGroup {
    /** Never `cooling`: a Cooling row is in the Working group (`rankOf`). */
    state: Exclude<AgentState, 'cooling'>;
    /** `Waiting on you` / `Broken` / `Working` / `Idle` / `Unreachable`. */
    label: string;
    rows: readonly AgentRow[];
}

/**
 * `By status` (the header's segmented control): one group per state in the board's order, and NO group for a
 * state with no agents — an empty heading would be a count of zero wearing a label.
 */
export function groupByStatus(rows: readonly AgentRow[]): readonly StatusGroup[] {
    const label: Record<Exclude<AgentState, 'cooling'>, string> = { waiting: 'Waiting on you', broken: 'Broken', working: 'Working', starting: 'Starting', idle: 'Idle', sleeping: 'Sleeping', stopped: 'Stopped', remote: 'Unreachable' };
    const order: Exclude<AgentState, 'cooling'>[] = ['waiting', 'broken', 'working', 'starting', 'idle', 'sleeping', 'stopped', 'remote'];
    return order.flatMap((state) => {
        // In the order given: a row going Working -> Cooling keeps its place in the Working group.
        const mine = rows.filter((r) => rankOf(r) === state);
        return mine.length > 0 ? [{ state, label: label[state], rows: mine }] : [];
    });
}

export type FixRoute = { kind: 'restart' | 'fresh' | 'takeover' | 'open'; agentId: string };

/**
 * What a broken row's fix button DOES. The labels come from the session's failure report (`Sign in to kimi`,
 * `Restart`, `Terminal`); two of them are verbs Genie can perform, and anything else is a route to the agent, whose
 * header carries the real controls. A button that only looks like a button is the audit finding this replaces.
 */
export function fixRoute(agentId: string, fix: string): FixRoute {
    if (fix === 'Restart') return { kind: 'restart', agentId };
    if (fix === FRESH_FIX) return { kind: 'fresh', agentId };
    if (fix === 'Terminal') return { kind: 'takeover', agentId };
    return { kind: 'open', agentId };
}

/**
 * THE WINDOWS COLUMN (Tynn #706): each agent row opens a menu of exactly two entries, each a NEW window for the row's
 * workspace — its terminals view, or its file browser. The current window does not navigate.
 */
export type WindowEntryKind = 'terminal' | 'files';
export const WINDOW_ENTRIES: ReadonlyArray<{ readonly kind: WindowEntryKind; readonly label: string; readonly icon: string }> = [
    { kind: 'terminal', label: 'Terminal', icon: 'square-terminal' },
    { kind: 'files', label: 'Files', icon: 'folder' },
];

/**
 * The entries a row offers. A workstation window (`scopeWorkspaceId` null or absent) offers every workspace's; a
 * workspace-share window (Tynn #690/#691) offers only its own workspace's, whatever its rows say.
 */
export function windowEntriesFor(workspaceId: string, scopeWorkspaceId: string | null | undefined): typeof WINDOW_ENTRIES {
    return scopeWorkspaceId == null || scopeWorkspaceId === workspaceId ? WINDOW_ENTRIES : [];
}
