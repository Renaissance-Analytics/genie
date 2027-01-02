import { keyRefusedWords } from './account-key.js';
import { restartingWords, type MoveAfter } from './account-move.js';
import type { MoveHold } from './move-hold.js';
import { limitShort, limitTitle, limitWords } from './limit-words.js';
import { chatPlanView, type ChatPlanView } from './chat-plan.js';
import { planSteps } from './agent-view.js';
import type { TimeInText } from './timed-text.js';
import { isSleeping } from './agent-status.js';
import { stalledWords } from './hung-call.js';
import { comingStatus, type AgentRow, type Fidelity } from './dashboard-view.js';
import type { ComingAgent } from './restore-states.js';
import type { LiveSession } from './roster.js';
import { AFTER_STOP_SHORT, AFTER_STOP_WORDS, failureWords, type ProviderStopState } from './provider-stops.js';
import type { StartFailure } from './claude-start-failure.js';
import { GOES_ON } from './bring-back.js';
import { toolsBackWords } from './mcp-wait.js';
import { compactionWords, joinCompactions, saidTwice } from './compaction.js';
import { repeatsCompaction, type TimedEvent } from './stream-view.js';
import type { AttachmentRef, StreamEvent, ToolKind } from './stream-event.js';
import type { Attachment } from './prompt-content.js';
import type { HeldSend } from './send-grace.js';
import { promptDeliveries } from './prompt-delivery.js';
import { messageLines } from './chat-window.js';
import { ledgerCut, type OlderPages } from './older-chat.js';
import { UNNAMED_AGENT } from './inbox.js';
import { readPeer } from './cross-station.js';
import { awayEnd, type MailEnd } from './mail-line.js';
import { outsideSender } from './outside-comms.js';
import { continuesReply, joinThoughts } from './whole-replies.js';
import { unaskedNothing } from './no-reply.js';
import type { HelperEnd } from './helpers.js';
import { isDeployCall, readRefusal, refusalLines, type DeployRefusal } from './deploy-refusal.js';

/**
 * THE CHAT FLYOUT'S THREAD, derived — no React in sight.
 *
 * The board audit of 2026-10-12 found the renderer hard-coding `messages: []` with "AgentInbox lands with P4"
 * beside it: the only place a human types to an agent showed nothing the agent said back. The transcript was on
 * the wire all along — an agent's stream carries `message` events with a speaker — so the thread is derived from
 * the same detail the Agent view reads, and the two can never disagree.
 *
 * The board (`Chat Flyout.dc.html`):
 *  - a **context line** under the thread chips: `Working · Plan 4/7 · <target>` / `Parked · waiting on you`
 *    (amber) / `Broken · <reason>` (red) / `Observed · <provider> runs in a terminal` / `Idle`; a registered agent
 *    that never started reads `Not started`, which is not "Idle" (that would claim a session exists);
 *  - **message shapes**: you (right-aligned), the agent BY NAME (violet), a peer as `wren → atlas`. Rendering `role`
 *    alone once labelled a sibling agent's message `user` — the same word as the owner's;
 *  - **no thought ever appears in chat**: only `message` events become rows — and a stopped turn's one line;
 *  - **thread chips**: the agents sharing the subject's workspace, the subject marked active, each with its state.
 *    `unread` is `null` — nothing reads it yet, and `0` would claim you are up to date (§5).
 *
 * A time rides along only when the event had one. `delivered` is true for anything on the wire; the renderer
 * marks its OWN undelivered drafts separately (that is the next row).
 */

/**
 * `system`: one line Genie says about the thread (`Compacted the context`).
 * `mail`: a piece of the agent's AgentInbox mail — with the person or another agent, either way — `you → atlas`, its
 * whole text, opening that message in the AgentInbox (beta.33 items 7 + 18: an FTQ answer is one).
 * `delivery`: a legacy thread payload; its row is ignored now that the mail card is the notification.
 * `stopped`: a turn that was stopped — one line where its reply ends, `Stopped by you`, so a reply cut short reads as
 * stopped and not as the agent's last word.
 */
export type ChatWho = 'you' | 'agent' | 'peer' | 'system' | 'mail' | 'delivery' | 'stopped' | 'thinking';

/** One message a delivery told about: its inbox id (to open it), who wrote it, and one line of what it says. */
export interface ChatMailRef {
    readonly id: string;
    readonly from: string;
    readonly subject: string;
}

export interface ChatMessage {
    id: string;
    /** Mail with the person, on this side or the other (Tynn #1772): in full view. Other mail is in the line of its stretch (core/mail-line.ts). */
    person?: 'wrote' | 'got';
    /** A mail's two ends in parts, where the one is an agent of another workstation (Tynn #1802). */
    ends?: { from: MailEnd; to: MailEnd };
    /** What a mail of Genie's or of an app says it is about. */
    subject?: string;
    /** The oldest mail the host still sends. */
    oldest?: true;
    who: ChatWho;
    /** `you`, the agent's name, or `peer → agent`. */
    from: string;
    text: string;
    /** The times in `text`, which the window words for its reader (core/timed-text.ts, Tynn #1735). */
    times?: readonly TimeInText[];
    delivered: boolean;
    /** A compaction that runs (Tynn #1549): since when, epoch ms. Its line moves and counts; absent = it does not run. */
    runsSince?: number | null;
    /** Genie holds this message until the provider's current turn ends. */
    queued?: boolean;
    /** The turn has ended, but the provider is still paused. */
    queuedForProvider?: boolean;
    /** The agent is still starting (q_04ce323c: its first message started it); it goes the moment it is up. */
    queuedForStart?: boolean;
    /** It goes in a moment, once Genie's reading of the account's usage has left (Tynn #1378). */
    queuedForReading?: boolean;
    /** Genie is about to stop for an update or a quit: this is kept, and sent after it (Tynn #1535). */
    queuedForUpdate?: boolean;
    /** It goes right after the turn in which the agent starts its background work again (Tynn #1119). */
    queuedForBackground?: boolean;
    /** Tynn #1089: carried for the agent's next run while none is up: "Waiting · sent when <agent> is back". */
    queuedForReturn?: boolean;
    /** Kept because the agent did not start, or was ended as it started (Tynn #1541): nothing brings it back but the person's start, which sends this. */
    keptForStart?: boolean;
    /** Tynn #1089: held for the agent's move to this account (its label): "Waiting · moving to <account>". */
    movingTo?: string;
    /** The chat's last line names the switch it waits for (Tynn #1549): "Waiting" is enough here. */
    switchNamed?: true;
    /**
     * Queued behind a turn: when the agent last showed anything (Tynn #699) — after two minutes of nothing the message
     * offers "Send now (stop the current turn)". `null`: nothing from the agent in this thread.
     */
    silentSince?: number | null;
    /** Taken back by the person while it was queued (Tynn #843): never delivered, kept in the thread to edit or remove. */
    withdrawn?: boolean;
    /** The id the window gave it as it was sent (Tynn #1718), from the host's row or on the window's own copy (`send`): one key for both. */
    sendId?: string;
    /** This window's own copy, until the host's row is here (core/sent-rows.ts). */
    send?: HeldSend;
    /** Its durable queue id, for restarting/sending or discarding an unsent draft. */
    promptId?: string;
    /** A failed Send/Discard press, kept beside the draft so it can be tried again. */
    draftProblem?: string;
    /** `draftProblem` is a hold: its agent starts by itself (core/start-refused.ts), so it is drawn as progress. */
    draftHeld?: boolean;
    /** Epoch ms, or `null` when the event carried none — never synthesised. */
    at: number | null;
    /**
     * Legacy observed-chat bubble receipt. Current mail cards use `delivered`, from the existing inbox readAt.
     */
    read?: number | null;
    /**
     * A PROVIDER SWITCH'S CARRY-OVER (Tynn story #380): the exact text the turn carried above the person's words, drawn
     * as a collapsed marker that opens to it. So is what Genie asked of the agent, with its answer (Tynn #1119). Absent on every other message.
     */
    carried?: string;
    /** Genie switched off an entry of a .codex/config.toml (Tynn #1246): its id, for Put it back while it is off. */
    switchedOff?: string;
    /** A helper finished or failed (Tynn #1426): which one, and the start of its report. */
    helper?: HelperEnd;
    /** The person's own rules kept a deployment from the agent (Tynn #883): a card with the way to it. */
    refusal?: DeployRefusal;
    /** The names of the files sent with it (your message only); absent when there were none. */
    attachments?: readonly string[];
    /** Put back from that provider's own file, by the provider's name: this chat was not being saved when it was said (Tynn #1251). */
    putBackFrom?: string;
    /** The images among them the host kept (Tynn #642): what a pill asks for to show its image. Absent when none was kept. */
    attachmentRefs?: readonly AttachmentRef[];
    /** Why an undelivered draft was not sent, when the host said; absent = the agent is not running. */
    reason?: string;
    /** Your message, given to a run that ended, and nothing says whether it was read (Tynn #1214): yours to send again or to remove. */
    unsure?: boolean;
    /** An undelivered draft only: how it is sent now — `send` while its agent runs again, else `restart` (start it, then send). */
    resend?: 'send' | 'restart';
    /** A `mail` row: the inbox message it is, which a press opens in the AgentInbox. */
    mailId?: string;
    /** A `delivery` row: the messages Genie told the agent about. */
    mail?: readonly ChatMailRef[];
    /**
     * Your message, sent while the agent was in a step of its own that has not ended (beta.33 item 21): the step it waits
     * behind and when that step started. Claude reads a message at its next tool boundary; absent = not waiting
     * ({@link waitingMessages}).
     */
    waiting?: ChatWaitingOn;
}

/** The step a message waits behind: its title (the command, or the tool), when it started, and its kind (the Stream's icon). */
export interface ChatWaitingOn {
    readonly step: string;
    readonly since: number | null;
    readonly kind: ToolKind | null;
}

/**
 * THE STEP, IN WORDS A PERSON READS (the owner, 2026-11-01: "I know the agent is busy, why is it showing me the tool call
 * like that"). Claude titles an MCP call with its raw id, `mcp__<server>__<tool>`; that reads as its server — the name the
 * server was configured under (`playwright`, `tynn`, `genie`), with a plugin's `plugin_<plugin>_` prefix and claude.ai's
 * `claude_ai_` dropped. Anything else (a shell command's description, a tool's name) is kept as the provider titled it.
 * The raw step stays in the queued message's hover, for debugging.
 */
export function waitingStepLabel(step: string): string {
    const mcp = /^mcp__(.+?)__.+$/.exec(step);
    if (!mcp) return step;
    let server = mcp[1]!;
    const plugin = /^plugin_[^_]+_(.+)$/.exec(server);
    if (plugin) server = plugin[1]!;
    else if (server.startsWith('claude_ai_')) server = server.slice('claude_ai_'.length);
    return server.replace(/_/g, ' ');
}


/** The stop line's provider stop: Genie's sentence and count, and the provider's own message and details for the quote (#921). */
export type ProviderStopView = ProviderStopState;

function providerStopView(stop: ProviderStopState): ProviderStopView {
    return {
        code: stop.code, words: stop.words, count: stop.count,
        ...(stop.next ? { next: stop.next } : {}),
        ...(stop.providerMessage ? { providerMessage: stop.providerMessage } : {}),
        ...(stop.providerDetails && stop.providerDetails.length > 0 ? { providerDetails: stop.providerDetails } : {}),
    };
}

export interface ChatContext {
    text: string;
    tone: 'ok' | 'warn' | 'bad' | 'muted' | 'cool';
    /** The hover: the full date and time a rate-limit hold resumes. Absent = no hover. */
    title?: string;
    /** The state alone, where `text` gives a reason that can be long: what a header says. A card under it has the whole (Tynn #1664). */
    short?: string;
    /** The same where `text` is the whole of it: a header says these few words, and there is no card (Tynn #1664). */
    brief?: string;
    /** Held by its provider's limit: until when, in the words `text` has after "Paused" (Tynn #1761). Absent = not held. */
    held?: string;
    /** `Working · Plan n/m`: the plan's open items, listed when the line is hovered (Tynn #703). Absent = no plan to list. */
    planView?: ChatPlanView;
    /** A turn its PROVIDER stopped (Tynn #859): the stop in words and how many times it has stopped for that reason. */
    stop?: ProviderStopView;
    /** Claude Code did not start (Tynn #1218): the card with its own words and the button that fixes it. */
    start?: StartFailure;
    /** What Genie does not do about a failure, and why (Tynn #1246): under its reason. */
    note?: string;
    /** An overload's retry waiting (Tynn #1060): when it fires, epoch ms, so the line counts down. Absent = none. */
    retryAt?: number;
}

/** `Provider busy, retrying in N s` (Tynn #1060): the seconds left, never below 0. */
export function overloadRetryWords(at: number, now: number): string {
    return `Provider busy, retrying in ${Math.max(0, Math.ceil((at - now) / 1000))} s`;
}

/** `since`: epoch ms, `null` = not known. */
export interface ChatActivity { readonly words: string; readonly since: number | null; /** Nothing goes on: it says what the message waits for, and does not move. */ readonly still?: true }

export interface ChatThreadView {
    agentId: string;
    name: string;
    fidelity: Fidelity;
    unread: number | null;
    messages: readonly ChatMessage[];
    /** Sends the host has in a row that is no message here: a command it ran (Tynn #1718). */
    taken?: readonly string[];
    /** The person's newest message, once it was answered: the turn in which the agent wrote after it is over (Tynn #1718). */
    answered?: string;
    /** `null` until the agent's detail has been read — not "Idle". */
    context: ChatContext | null;
    /** WHAT THE AGENT IS DOING, for the end of the chat (Tynn #1549), until it has answered. `null` = nothing, or its last line says it. */
    activity?: ChatActivity | null;
    /** The subject's own conversation is loaded (the flyout's `data-chat-loaded`). `false` = nothing read for it yet. */
    loaded: boolean;
    /** Rows of the ledger lie before these messages ({@link chatTailStart}): earlier history, which pages in on request. */
    earlier: boolean;
    /** A page of older messages is on its way (Tynn #1252). */
    earlierLoading?: boolean;
    /** Why the last page of older messages did not come. */
    earlierProblem?: string;
    /** It did not because that machine's Genie is too old: no Try again (Tynn #1254). */
    earlierTooOld?: boolean;
    /** Paged back to the first message: nothing is before these. */
    beginning?: boolean;
    /** The message still arriving ({@link arrivingMessageId}), drawn progressively; `null` = every message is finished. */
    arriving: string | null;
    /** Tynn #1084: the account the agent is really on, and the active one it moves to (core/account-move.ts). Absent = not known. */
    account?: { readonly label: string; readonly movesTo?: string; readonly after?: MoveAfter; readonly whenQuiet?: true; readonly withWork?: true; readonly holds?: MoveHold; readonly restarting?: true; readonly stays?: string };
    /** Tynn #1089: the active account ran out — its line, and the account `Switch to` names (Ask me). */
    activeOut?: import('./active-out.js').ActiveOutView;
}

/** The slice of an agent's detail the thread reads (structurally `AgentDetail`, without binding core to the bridge). */
export interface ChatDetail {
    agent: { id: string; name: string; provider: string; fidelity: Fidelity };
    session: LiveSession | null;
    rows: readonly TimedEvent[];
    /** The agent's AgentInbox mail (both directions); absent or `null` = not read, which adds no rows. */
    comms?: readonly MailLike[] | null | undefined;
    /** How many of the ledger's rows are before `rows`, where the host sent a window on it and says so (Tynn #1260, a phone). */
    rowsBefore?: number | undefined;
    /** `rows` are not yet its conversation (Tynn #659, `AgentDetail.rowsPending`): the thread is not loaded, and shows no mail alone. */
    rowsPending?: boolean | undefined;
    /** `rows` are the newest of a chat the page had no room for (Tynn #1748, `AgentDetail.rowsKept`): the rest is on its way by itself. */
    rowsKept?: boolean | undefined;
}

/** `coming`: what the host will do with it while it does not run, from its row (Tynn #1164): the chat says what the Dashboard does. */
export function chatContext(detail: ChatDetail, coming?: ComingAgent | null): ChatContext {
    if (detail.agent.fidelity === 'observed') return { text: `Observed · ${detail.agent.provider} runs in a terminal`, tone: 'muted' };
    const s = detail.session;
    // The row can lag the session: an agent that runs is not about to start.
    if (coming && s?.running !== true) {
        const { word, detail: words, tone } = comingStatus(coming).cell;
        return { text: `${word} · ${words}`, tone, title: words, ...(tone === 'bad' ? { short: word } : {}) };
    }
    if (!s) return { text: 'Not started', tone: 'muted' };
    if (s.accountPaused) return { text: `Account paused · ${s.accountPaused.words}`, short: 'Account paused', tone: 'bad' };
    // CLAUDE CODE DID NOT START (Tynn #1218): its card says why and has the one button, signed out or not.
    if (s.failure?.start) return { text: `Broken · ${s.failure.start.words}`, short: 'Broken', tone: 'bad', start: s.failure.start };
    if (s.signedOut) return { text: 'Signed out · log in to continue', brief: 'Signed out', tone: 'warn' };
    if (s.keyRefused) return { text: keyRefusedWords(s.keyRefused.label), short: 'API key refused', tone: 'warn' };
    if (s.pendingApproval !== null) return { text: 'Parked · waiting on you', tone: 'warn' };
    // Held for its provider's limit (Tynn #794): until when, never Idle.
    const held = limitWords(s.limit);
    if (held) { const title = limitTitle(s.limit), few = limitShort(s.limit)!; return { text: `Paused · ${held}`, tone: 'warn', held, ...(s.limit?.state === 'needs-person' && s.limit.message ? { short: few } : { brief: few }), ...(title ? { title } : {}) }; }
    // AN OVERLOADED PROVIDER IS WAITED OUT (Tynn #1060): the retry's count-down, and Stop beside it.
    if (s.overloadRetry) return { text: overloadRetryWords(s.overloadRetry.at, Date.now()), tone: 'warn', retryAt: s.overloadRetry.at, title: `Try ${s.overloadRetry.attempt} of ${s.overloadRetry.of}: ${failureWords(s.overloadRetry.reason)}` };
    // ENDED AS STALLED (Tynn #855): the line says so, with how long it was silent.
    if (s.stalled && s.turnState !== 'working') return { text: stalledWords(s.stalled), tone: 'bad' };
    // STOPPED BY ITS PROVIDER, AND IT GOES ON (Tynn #1804): said where a failure is, and no fault.
    if (s.providerStop?.next === 'goes-on' && s.turnState !== 'working') return { text: AFTER_STOP_WORDS['goes-on'], short: AFTER_STOP_SHORT['goes-on'], tone: 'warn', stop: providerStopView(s.providerStop) };
    if (s.failure !== null) {
        // A failure the PROVIDER's stop explains (Tynn #859): the red line says what it means and how often, not the bare code.
        const stop = s.providerStop && s.providerStop.code === s.failure.reason ? s.providerStop : null;
        return { text: stop?.next === 'waits' ? AFTER_STOP_WORDS.waits : `Broken · ${failureWords(s.failure.reason, stop)}`, short: stop?.next === 'waits' ? AFTER_STOP_SHORT.waits : 'Broken', tone: 'bad', ...(stop ? { stop: providerStopView(stop) } : {}), ...(s.failure.note ? { note: s.failure.note } : {}) };
    }
    // COMING UP (q_04ce323c): its first message waits for the start, and the line says why.
    // A move to another account (Tynn #1248): between its two processes it is coming up, not stopped.
    if ((s.running || s.account?.restarting === true) && s.starting === true && s.turnState !== 'working') return { text: 'Starting', tone: 'muted' };
    if (s.running && s.turnState === 'working') {
        if (!s.plan) return { text: 'Working', tone: 'ok' };
        const planView = chatPlanView(s.planSteps && s.planSteps.length > 0 ? s.planSteps : planSteps(detail.rows));
        return { text: `Working · Plan ${s.plan.step}/${s.plan.of} · ${s.plan.doing}`, tone: 'ok', ...(planView ? { planView } : {}) };
    }
    // ITS TURN ENDED, ITS WORK DID NOT (the owner, 2026-10-21).
    // ...AND ITS PLAN STAYS IN VIEW (Tynn #918): the background count joins the plan's step, never replaces it.
    if (s.running && (s.background ?? 0) > 0) {
        const here = `Working · ${s.background} in the background`;
        if (!s.plan) return { text: here, tone: 'ok' };
        const planView = chatPlanView(s.planSteps && s.planSteps.length > 0 ? s.planSteps : planSteps(detail.rows));
        return { text: `${here} · Plan ${s.plan.step}/${s.plan.of}${s.plan.doing ? ` · ${s.plan.doing}` : ''}`, tone: 'ok', ...(planView ? { planView } : {}) };
    }
    // COOLING (core/session.ts COOLING_MS): the 15 s after a turn that replied.
    if (s.running && s.cooling === true) return { text: 'Cooling', tone: 'cool' };
    if (isSleeping(s, Date.now())) return { text: 'Sleeping', tone: 'muted' };
    return { text: 'Idle', tone: 'muted' };
}

/** Provider bookkeeping is not another chat message: the actual mail card is the notification. */
function inboxNotice(event: StreamEvent): boolean {
    return event.kind === 'message' && event.speaker === 'peer' && (
        (event.mail?.length ?? 0) > 0
        || (event.peerName === 'genie' && /^You have \d+ unread AgentInbox messages?; collect (?:it|them) with agentinbox receive\.$/.test(event.text))
    );
}

/**
 * ONE LINE FOR ONE CASE OF MISSING TOOLS (Tynn #1483): what each of its rows says in the chat; `null` = nothing. The last one stands while they
 * are missing, and that they are there again takes its place. A run that says only for the record which tools it has (level debug: Genie was
 * started again meanwhile) ends a case that is still open, when it has all of them.
 */
function toolLines(rows: readonly TimedEvent[]): ReadonlyMap<string, string | null> {
    const out = new Map<string, string | null>();
    /** The line that stands for the open case, and every server that was missing in it. */
    let open: string | null = null;
    const missing = new Set<string>();
    for (const { id, event: e } of rows) {
        if (e.kind !== 'notice' || e.tools === undefined) continue;
        const { state, names } = e.tools;
        if (state === 'missing') {
            if (open !== null) out.set(open, null);
            open = id;
            for (const name of names) missing.add(name);
            out.set(id, e.message);
            continue;
        }
        if (e.level === 'debug' && (open === null || ![...missing].every((name) => names.includes(name)))) { out.set(id, null); continue; }
        if (open !== null) out.set(open, null);
        // What the host said names what it looked at; the other is read here, against what was missing.
        out.set(id, open === null || e.level !== 'debug' ? e.message : toolsBackWords([...missing]));
        open = null;
        missing.clear();
    }
    return out;
}

/** The rows about a helper's end that a newer one took the place of: one per helper between two messages of the person. */
function replacedEnds(rows: readonly TimedEvent[]): ReadonlySet<string> {
    const out = new Set<string>();
    const newest = new Map<string, string>();
    for (const { id, event: e } of rows) {
        if (e.kind === 'message' && e.speaker === 'you') newest.clear();
        if (e.kind !== 'notice' || !e.helper) continue;
        const older = newest.get(e.helper.id);
        if (older !== undefined) out.add(older);
        newest.set(e.helper.id, id);
    }
    return out;
}

/** In a turn, by the protocol's word: what began and has no end yet runs. */
const inTurnNow = (s: LiveSession | null): boolean => s?.running === true && (s.turnState === 'working' || s.compactingSince != null);

/**
 * What Genie told an agent so that it goes on (Tynn #1537): the words are the agent's, so they are in the line of the same run that says
 * it goes on, whichever came first. `line`: that notice's row, with the words; `inside`: the messages that are in one.
 */
function toldToGoOn(rows: readonly TimedEvent[], discarded: (id: string) => boolean): { readonly line: ReadonlyMap<string, string>; readonly inside: ReadonlySet<string> } {
    const line = new Map<string, string>(), inside = new Set<string>();
    /** By run: a row read back from the file names its own (`ofRun`), any other is of the run that the newest `run` row began. */
    const runs = new Map<string, { says?: string; told?: { readonly id: string; readonly text: string } }>();
    let began = 0;
    for (const { id, event: e } of rows) {
        if (e.kind === 'run') { began += 1; continue; }
        const says = e.kind === 'notice' && e.chat === true && e.message.endsWith(GOES_ON);
        if (!says && !(e.kind === 'message' && e.behind !== undefined && !(e.pending && discarded(e.pending.id)))) continue;
        const key = e.ofRun === undefined ? `began ${began}` : `run ${e.ofRun}`, run = runs.get(key) ?? {};
        runs.set(key, run);
        if (e.kind === 'message') run.told = { id, text: e.text };
        else run.says = id;
        if (run.says !== undefined && run.told !== undefined) { line.set(run.says, run.told.text); inside.add(run.told.id); }
    }
    return { line, inside };
}

export function chatMessages(detail: ChatDetail, _rows: readonly AgentRow[] = []): ChatMessage[] {
    const out: ChatMessage[] = [];
    const waiting = waitingMessages(detail.rows);
    const deliveries = promptDeliveries(detail.rows);
    const ofTools = toolLines(detail.rows);
    const goesOn = toldToGoOn(detail.rows, (id) => deliveries.get(id) === 'discarded');
    const nothing = unaskedNothing(detail.rows, detail.session?.running === true && detail.session.turnState === 'working');
    const replaced = replacedEnds(detail.rows);
    // Whether the row before was a thought: a reply (or any other row) between two thoughts splits them.
    let lastWasThink = false;
    // The row before, debug notices aside: a compaction repeating it is the same compaction (genie#1249).
    let previous: StreamEvent | undefined;
    // The agent's reply newest in this turn: a row that continues it puts its whole text there (Tynn #1235, core/whole-replies.ts).
    let reply = -1;
    // The calls of the `deploy` tool that have no answer yet: only what one of them answers is read (Tynn #883).
    const deploys = new Set<string>();
    // What Genie asked of the agent in the turn that runs (Tynn #1119): the answer to it is Genie's, and goes into the same closed line.
    let asked: { readonly at: number; readonly parts: string[]; reply: string | null } | null = null;
    // The agent's last sign of life: any row that is not the person's own message (Tynn #699).
    let lastOutputAt: number | null = null;
    for (const row of detail.rows) if (!(row.event.kind === 'message' && row.event.speaker === 'you') && row.at !== null && (lastOutputAt === null || row.at > lastOutputAt)) lastOutputAt = row.at;
    const rows = joinThoughts(joinCompactions(detail.rows)), twice = saidTwice(rows), live = inTurnNow(detail.session);
    for (const row of rows) {
        const e = row.event;
        if (twice.has(row.id)) continue;
        if (repeatsCompaction(previous, e)) continue;
        if (!(e.kind === 'notice' && e.level === 'debug')) previous = e;
        // Its turn is over, or somebody else's words went into it (one that waits has not yet): what follows is not the answer to Genie.
        if (e.kind === 'turn' || e.kind === 'run' || e.kind === 'stopped' || (e.kind === 'message' && e.speaker !== 'agent' && e.pending === undefined) || (e.kind === 'prompt_delivery' && e.status === 'sent')) asked = null;
        if (e.kind === 'message' && e.foldedAs !== undefined) {
            if (e.pending && deliveries.get(e.pending.id) === 'discarded') continue;
            asked = { at: out.length, parts: [e.text], reply: null };
            out.push({ id: row.id, who: 'system', from: '', text: e.foldedAs, delivered: true, at: row.at, carried: e.text });
            continue;
        }
        if (e.kind === 'message' && e.behind !== undefined) {
            lastWasThink = false;
            if (goesOn.inside.has(row.id) || (e.pending && deliveries.get(e.pending.id) === 'discarded')) continue;
            out.push({ id: row.id, who: 'system', from: '', text: e.behind, delivered: true, at: row.at, carried: e.text });
            continue;
        }
        if (asked !== null && (e.kind === 'think' || (e.kind === 'message' && e.speaker === 'agent'))) {
            if (e.text.trim() === '') continue;
            if (e.kind === 'message' && asked.reply !== null && continuesReply(e, asked.reply)) asked.parts.pop();
            asked.parts.push(`${detail.agent.name}${e.kind === 'think' ? ', thinking' : ''}:\n${e.text.trim()}`);
            asked.reply = e.kind === 'message' ? e.text : null;
            out[asked.at] = { ...out[asked.at]!, carried: asked.parts.join('\n\n') };
            continue;
        }
        if (e.kind === 'stopped') {
            const text = e.by === null ? 'Stopped' : `Stopped by ${e.by}`;
            out.push({ id: row.id, who: 'stopped', from: e.by ?? '', text, delivered: true, at: row.at });
            continue;
        }
        // What a provider switch carried into this turn: a marker, never the person's words (Tynn story #380).
        if (e.kind === 'notice' && e.carried) {
            out.push({ id: row.id, who: 'system', from: '', text: e.message, delivered: true, at: row.at, carried: e.carried.text });
            continue;
        }
        // Said by Genie in the chat itself (Tynn #1248): the steps of an account move.
        if (e.kind === 'notice' && e.chat === true) {
            const text = ofTools.has(row.id) ? ofTools.get(row.id)! : e.message;
            if (text === null) continue;
            out.push({ id: row.id, who: 'system', from: '', text, ...(e.times && text === e.message ? { times: e.times } : {}), delivered: true, at: row.at, ...(e.switchedOff === undefined ? {} : { switchedOff: e.switchedOff }), ...(goesOn.line.has(row.id) ? { carried: goesOn.line.get(row.id)! } : {}) });
            continue;
        }
        // A helper's end, said once (Tynn #1426).
        if (e.kind === 'notice' && e.helper) {
            if (!replaced.has(row.id)) out.push({ id: row.id, who: 'system', from: '', text: e.message, delivered: true, at: row.at, helper: e.helper });
            continue;
        }
        if (e.kind === 'divider' && e.variant === 'compaction') {
            // `/compact`, said in one line where it happened (the owner, 2026-10-19) — the sizes only when reported.
            // One that runs is there from its beginning, and the same line says how it ended (Tynn #1549).
            out.push({ id: row.id, who: 'system', from: '', text: compactionWords(e, live), delivered: true, at: row.at, ...(e.phase === 'running' && live ? { runsSince: row.at } : {}) });
            continue;
        }
        // THE AGENT'S THINKING, IN THE CHAT (the owner, 2026-10-20: "the thinking content should be posting in the chat
        // stream, not the work stream"): in its order with the replies; thoughts in a row are one; a wordless one is none.
        if (e.kind === 'think') {
            const text = e.text.trim();
            if (text === '' || nothing.has(row.id)) continue;
            const last = out[out.length - 1];
            if (last?.who === 'thinking' && lastWasThink) last.text = `${last.text}\n\n${text}`;
            else out.push({ id: row.id, who: 'thinking', from: detail.agent.name, text, delivered: true, at: row.at });
            lastWasThink = true;
            continue;
        }
        lastWasThink = false;
        if (e.kind === 'tool') {
            if (isDeployCall(e)) deploys.add(e.toolCallId);
            const refusal = deploys.has(e.toolCallId) ? readRefusal(e.output) : null;
            if (refusal !== null) { deploys.delete(e.toolCallId); out.push({ id: row.id, who: 'system', from: '', text: refusalLines(refusal).why, delivered: true, at: row.at, refusal }); }
            continue;
        }
        if (e.kind === 'turn') reply = -1;
        if (e.kind !== 'message' || nothing.has(row.id)) continue;
        if (reply >= 0 && continuesReply(e, out[reply]!.text)) {
            out[reply] = { ...out[reply]!, text: e.text };
            continue;
        }
        if (e.speaker === 'agent') reply = out.length;
        // One handed over at once has an id too, and a word on it only when its run ended before it was read (Tynn #1214).
        const promptId = e.pending?.id ?? e.promptId;
        const delivery = promptId === undefined ? undefined : deliveries.get(promptId);
        if (delivery === 'discarded') continue;
        if (inboxNotice(e)) continue;
        const who: ChatWho = e.speaker;
        const from = who === 'you' ? 'you' : who === 'peer' ? `${e.peerName ?? 'peer'} → ${detail.agent.name}` : detail.agent.name;
        const delivered = delivery === undefined || delivery === 'sent' || delivery === 'unsettled';
        // `carried` (Tynn #702): kept across the restart an unconfirmed interrupt made, waiting for the new run like a queued one.
        // WITH NO RUN UP (the moment of a move, a restart starting; Tynn #1089) a carried or queued message still waits: the next
        // start delivers both (`deliverOwed`). Queued without its delivery row is the window's view before the stopped run's
        // row has reached it; it read "Not delivered. Kept for you to send again." for that moment.
        const awaitsReturn = (delivery === 'carried' || delivery === 'queued') && detail.session?.running !== true;
        const queued = ((delivery === 'queued' || delivery === 'carried') && detail.session?.running === true) || awaitsReturn;
        // Taken back by the person while it waited (Tynn #843): kept, marked, never delivered and never owed.
        const withdrawn = delivery === 'withdrawn';
        const waits = who === 'you' && delivered ? waiting.get(row.id) : undefined;
        out.push({ id: row.id, who, from, text: e.text, delivered, at: row.at,
            ...(e.sendId === undefined ? {} : { sendId: e.sendId }),
            ...(withdrawn ? { withdrawn: true } : {}),
            ...(delivery === 'unconfirmed' && who === 'you' ? { unsure: true } : {}),
            ...(promptId !== undefined && delivery !== undefined ? { promptId, queued, resend: detail.session?.running && detail.session.turnState !== 'failed' ? 'send' as const : 'restart' as const } : {}),
            ...(awaitsReturn ? (detail.session?.failure?.start ? { keptForStart: true } : { queuedForReturn: true })
                : queued && detail.session?.waitsForUpdate === true ? { queuedForUpdate: true }
                : queued && detail.session?.starting === true ? { queuedForStart: true }
                : queued && detail.session?.waitsForReading === true ? { queuedForReading: true }
                : queued && detail.session?.bringsBack === true ? { queuedForBackground: true }
                : queued && detail.session?.turnState === 'idle' && detail.session.inTurn !== true ? { queuedForProvider: true } : {}),
            ...(queued ? { silentSince: lastOutputAt } : {}),
            // Waiting for its move (Tynn #1089): the run it waits in is on another account than the active one.
            ...(queued && detail.session?.account?.movesTo && !detail.session.account.movesTo.whenQuiet && !detail.session.account.movesTo.holds && detail.session.account.stays === undefined ? { movingTo: detail.session.account.movesTo.label } : {}),
            ...(e.recoveredFrom ? { putBackFrom: e.recoveredFrom === 'codex' ? 'Codex' : 'Claude Code' } : {}),
            ...(e.attachments && e.attachments.length > 0 ? { attachments: e.attachments } : {}),
            ...(e.attachmentRefs && e.attachmentRefs.length > 0 ? { attachmentRefs: e.attachmentRefs } : {}), ...(waits ? { waiting: waits } : {}) });
    }
    return out;
}

/**
 * WHICH OF YOUR MESSAGES WAIT, and behind what (beta.33 item 21; the owner's moic, inside one shell command from 14:31,
 * three messages unanswered and nothing saying why). Read from the ledger: a message of yours sent while a step OF THE
 * AGENT'S OWN had started and not ended waits, until the agent can read it or has shown it did (genie#1473, measured in the
 * ledgers; test/waiting-answered-1473.test.tsx has the rows):
 *  - its own steps have all ended: the boundary Claude reads queued messages at. One ending while another of the batch runs
 *    leaves the message waiting, behind that one;
 *  - it says something, a reply or a thought: it is past those steps, so whatever still reads open is a step whose end was
 *    never recorded, and holds nothing, this message or a later one. A later step of its own proves nothing: Claude starts
 *    a batch's calls while still writing them;
 *  - the turn ends or is stopped.
 * A SUBAGENT's steps are neither: the agent runs beside them and reads your message straight away, and their rows say
 * nothing about it having read anything. A message sent between steps does not wait.
 */
export function waitingMessages(ledger: readonly TimedEvent[]): Map<string, ChatWaitingOn> {
    /** The agent's own steps started and not ended, in the turn now running: id → what it is and when it started. */
    const open = new Map<string, ChatWaitingOn>();
    /** Messages waiting, and the step each waits behind. */
    const waits = new Map<string, { on: string; waiting: ChatWaitingOn }>();
    for (const { id, event: e, at } of ledger) {
        if (e.kind === 'turn' || e.kind === 'stopped' || e.kind === 'run') {
            open.clear();
            waits.clear();
            continue;
        }
        if ((e.kind === 'think' || (e.kind === 'message' && e.speaker === 'agent')) && e.text.trim() !== '') {
            open.clear();
            waits.clear();
            continue;
        }
        if (e.kind === 'tool') {
            if (e.toolCallId === '' || e.parentToolCallId !== undefined) continue;
            if (e.status === 'completed' || e.status === 'failed') {
                open.delete(e.toolCallId);
                const running = [...open.entries()].at(-1);
                for (const [m, w] of waits) {
                    if (w.on !== e.toolCallId) continue;
                    if (running) waits.set(m, { on: running[0], waiting: running[1] });
                    else waits.delete(m);
                }
                continue;
            }
            const known = open.get(e.toolCallId);
            // A row of a call often has no title: the name it started under stands, and one that started before the agent last spoke has none to stand on.
            const step = (known && !e.title ? known.step : e.title || e.name) || 'a step';
            open.set(e.toolCallId, { step, since: known?.since ?? at, kind: e.toolKind ?? known?.kind ?? null });
            continue;
        }
        if (e.kind === 'message' && e.speaker === 'you' && open.size > 0) {
            // Behind the step started last: the one running now.
            const [on, waiting] = [...open.entries()].at(-1)!;
            waits.set(id, { on, waiting });
        }
    }
    return new Map([...waits].map(([m, w]) => [m, w.waiting]));
}

/** Rows after which nothing earlier changes a chat message: each resets the waiting state, and starts a fresh run of thoughts. */
const BOUNDARY = new Set(['turn', 'stopped', 'run']);

/**
 * WHERE AN UPDATE STARTS READING THE LEDGER (the owner, 2026-10-22: never recompute the whole thread per update).
 *
 * Everything a chat message depends on comes from rows at or after the last turn/stopped/run boundary before it: whether
 * it waits behind a step (`waitingMessages` clears at each boundary), whether thoughts merge (a boundary is not a
 * thought), and a queued prompt's delivery (it always follows its message). So the chat's last `lines` lines are derived
 * exactly from the boundary at or before where those lines begin — `0` when the ledger holds fewer, or has no boundary
 * there. Walks back only as far as it needs: the window, and the turn it starts in.
 */
export function chatTailStart(ledger: readonly TimedEvent[], lines: number): number {
    let seen = 0;
    let i = ledger.length - 1;
    for (; i >= 0; i -= 1) {
        const e = ledger[i]!.event;
        if (inboxNotice(e)) continue;
        if (e.kind === 'message' || e.kind === 'think') seen += messageLines(e);
        else if (e.kind === 'stopped' || (e.kind === 'divider' && e.phase === undefined)) seen += 1;
        if (seen >= lines) break;
    }
    for (; i > 0; i -= 1) if (BOUNDARY.has(ledger[i]!.event.kind)) return i;
    return 0;
}

/**
 * The chat thread for a subject. `lines`: derive only the last `lines` lines' worth of the ledger (from
 * {@link chatTailStart}) — what an update while Following Live needs; absent = the whole history. `coming`: {@link chatContext}.
 * `older`: the pages from before the ledger (Tynn #1252; renderer/older-chat.ts), read in front of it when the ledger holds
 * fewer lines than asked. Absent = this surface cannot page: the ledger is all there is.
 */
export function chatThreadFrom(detail: ChatDetail | null, subjectId: string, rows: readonly AgentRow[], _now: () => number, lines?: number, coming?: ComingAgent | null, older?: OlderPages): ChatThreadView {
    const row = rows.find((r) => r.id === subjectId || r.name === subjectId) ?? null;
    // Only the SUBJECT's detail is its conversation (a route may name it by id or, for genie, by name). A detail still
    // loaded for another agent is never drawn under this one's name.
    const own = detail !== null && (detail.agent.id === subjectId || detail.agent.id === row?.id || detail.agent.name === subjectId);
    if (!own) detail = null;
    // ROWS STILL COMING (Tynn #659): the mail is there at once and the replies are not, so drawing it would be a chat of
    // mail cards alone — the switch the owner saw. Not loaded: the chat draws loading until the conversation is whole.
    const conversation = detail !== null && detail.rowsPending !== true ? detail : null;
    let start = conversation && lines !== undefined ? chatTailStart(conversation.rows, lines) : 0;
    // The pages are this agent's once they have been asked about; until then a ledger that was cut has more before it.
    const kept = conversation?.rowsKept === true, pages = conversation && !kept && older?.agentId === conversation.agent.id ? older : null;
    const more = kept || (pages ? pages.more : older !== undefined && conversation !== null && ledgerCut(conversation.rows, older.tail, conversation.rowsBefore) !== null);
    let read = conversation;
    if (conversation && start === 0 && pages && pages.rows.length > 0) {
        // In front of the ledger, whose own first row only says rows were left out.
        read = { ...conversation, rows: [...pages.rows, ...conversation.rows.slice(conversation.rows[0]?.event.kind === 'earlier' ? 1 : 0)] };
        start = lines !== undefined ? chatTailStart(read.rows, lines) : 0;
    }
    const drawn = read ? tailMessages(read, rows, start, more) : [];
    // From the rows the messages were read from, never from further back: an update reads the ledger's tail.
    const tail = !read ? [] : start > 0 ? read.rows.slice(start) : read.rows, activity = read ? chatActivity(read, tail, drawn, coming) : null, messages = conversation ? namedOnce(drawn, conversation, activity) : drawn;
    // NEVER THE MAIL ALONE while the log may hold what was said (Tynn #1252): still loading, until a page has it or none does.
    const waiting = more && (pages?.problem ?? null) === null && messages.length === 0;
    const taken = commandsTaken(tail), answered = answeredOf(tail, messages);
    return {
        agentId: subjectId,
        name: detail?.agent.name ?? row?.name ?? subjectId,
        fidelity: detail?.agent.fidelity ?? row?.fidelity ?? 'declared',
        unread: null,
        messages,
        ...(taken.length > 0 ? { taken } : {}),
        ...(answered === null ? {} : { answered }),
        context: detail ? chatContext(detail, coming) : null,
        activity,
        loaded: conversation !== null && !waiting,
        earlier: start > 0 || more,
        ...(pages?.loading || kept ? { earlierLoading: true } : {}),
        ...(pages?.problem != null ? { earlierProblem: pages.problem } : {}),
        ...(pages?.tooOld ? { earlierTooOld: true } : {}),
        ...(pages?.paged && !more && start === 0 ? { beginning: true } : {}),
        arriving: conversation ? arrivingMessageId(conversation, messages) : null,
        ...(detail?.session?.activeOut ? { activeOut: detail.session.activeOut } : {}),
        ...(detail?.session?.account ? { account: { label: detail.session.account.label, ...(detail.session.account.movesTo ? { movesTo: detail.session.account.movesTo.label, ...(detail.session.account.movesTo.after ? { after: detail.session.account.movesTo.after } : {}), ...(detail.session.account.movesTo.whenQuiet ? { whenQuiet: true as const } : {}), ...(detail.session.account.movesTo.withWork ? { withWork: true as const } : {}), ...(detail.session.account.movesTo.holds ? { holds: detail.session.account.movesTo.holds } : {}) } : {}), ...(detail.session.account.restarting ? { restarting: true as const } : {}), ...(detail.session.account.stays ? { stays: detail.session.account.stays.why } : {}) } } : {}),
    };
}

/** Of the newest rows, the sends the host ran as a command, which the chat draws no message for (Tynn #1718). */
const commandsTaken = (rows: readonly TimedEvent[]): string[] => rows.slice(-200).flatMap(({ event: e }) => (e.kind === 'notice' && e.sendId !== undefined ? [e.sendId] : []));

/** When the newest row that `is` one came; `null` = there is none, or it carried no time. */
const lastAt = (rows: readonly TimedEvent[], is: (e: StreamEvent) => boolean): number | null => rows.findLast((r) => is(r.event))?.at ?? null;
const saidByGenie = (e: StreamEvent): boolean => e.kind === 'notice' && e.chat === true;

/**
 * WHAT THE AGENT IS DOING, FROM A MESSAGE TO ITS ANSWER (Tynn #1549; the owner: "I saw no activity until the response came"). What waits for
 * the person, for a limit or on a failure has its own words, and so has a compaction that runs: its line.
 */
function chatActivity(detail: ChatDetail, rows: readonly TimedEvent[], messages: readonly ChatMessage[], coming?: ComingAgent | null): ChatActivity | null {
    const s = detail.session;
    if (detail.agent.fidelity !== 'declared' || (coming && (coming.phase === 'starting' || coming.phase === 'not-started') && s?.running !== true)) return null;
    const owed = unanswered(rows, messages, s), still = { words: owed?.queued ? 'Waiting until it runs again' : 'Stopped before it answered', since: null, still: true as const };
    if (!s) return owed ? still : null;
    if (s.pendingApproval !== null || s.failure !== null || messages.some((m) => m.runsSince !== undefined)) return null;
    const said = lastAt(rows, saidByGenie), sent = owed?.at ?? null, { account } = s, works = s.running && (s.turnState === 'working' || s.inTurn === true);
    if (!works) {
        // From the message on, through the wait for the switch and the restart: one line, one clock. What holds the old account does not hold this. A move that its helpers hold is none yet: the message goes to the process it is in.
        if (account?.restarting === true) return { words: switchingTo(account.movesTo?.label ?? account.label), since: sent ?? said };
        if (owed && s.waitsForUpdate !== true && (s.running || s.starting === true) && account?.movesTo && account.stays === undefined && !account.movesTo.whenQuiet && !account.movesTo.holds) return { words: `${switchingTo(account.movesTo.label)}${account.movesTo.after === 'account' ? ' once it is ready' : ''}`, since: sent };
    }
    if (s.accountPaused || s.signedOut || s.keyRefused || s.overloadRetry || limitWords(s.limit)) return null;
    if (works) return { words: 'Working', since: lastAt(rows, (e) => e.kind === 'turn') };
    if (s.starting === true) return { words: 'Starting', since: sent === null || (said !== null && said > sent) ? said : sent };
    if (!owed) return null;
    if (s.waitsForUpdate === true) return { words: 'Waiting until Genie is back', since: null, still: true };
    if (s.bringsBack === true) return { words: 'Starting its background work again', since: sent };
    if (s.waitsForReading === true) return { words: 'Reading the account’s usage', since: sent };
    return s.running ? { words: 'Sending', since: sent } : still;
}

const switchingTo = (label: string): string => `Switching to ${label}`;

/** The person's newest message that no turn has answered (Tynn #1549): one that waits, or one handed over whose turn is not over. */
function unanswered(rows: readonly TimedEvent[], messages: readonly ChatMessage[], s: LiveSession | null): ChatMessage | null {
    const m = messages.findLast((x) => x.who === 'you' && x.withdrawn !== true && x.unsure !== true && (x.delivered || x.queued === true));
    if (!m || m.queued === true) return m ?? null;
    const at = handedAt(rows, m);
    // An agent between turns has ended the one it began, also when nothing says so; but a run that began for an account move goes on with it.
    const between = s?.running === true && s.starting !== true && s.account?.restarting !== true && s.turnState !== 'working' && s.inTurn !== true;
    const moved = rows.findLastIndex((r) => r.event.kind === 'run' && r.event.quiet === true);
    const over = (e: StreamEvent): boolean => e.kind === 'finished' || e.kind === 'stopped' || (e.kind === 'run' && e.quiet !== true) || (e.kind === 'message' && e.speaker === 'agent');
    return at >= 0 && !rows.slice(at + 1).some((r, i) => over(r.event) || (r.event.kind === 'turn' && between && at + 1 + i > moved)) ? m : null;
}

/** Where a message was handed over: its own row, or the later one that says so. */
const handedAt = (rows: readonly TimedEvent[], m: ChatMessage): number => rows.findLastIndex((r) => r.id === m.id || (m.promptId !== undefined && r.event.kind === 'prompt_delivery' && r.event.id === m.promptId));

/** The person's newest message, when the turn in which the agent wrote after it is over; else `null`. */
function answeredOf(rows: readonly TimedEvent[], messages: readonly ChatMessage[]): string | null {
    const m = messages.findLast((x) => x.who === 'you' && x.withdrawn !== true), at = m && m.queued !== true ? handedAt(rows, m) : -1;
    if (!m || at < 0) return null;
    // Sent while a turn about something else ended, it starts one of its own: that one answers it.
    const from = Math.max(at, rows.findLastIndex((r) => r.event.kind === 'turn' && r.event.by === 'you'));
    const wrote = rows.findIndex((r, i) => i > from && r.event.kind === 'message' && r.event.speaker === 'agent');
    return wrote >= 0 && rows.some((r, i) => i > wrote && (r.event.kind === 'finished' || r.event.kind === 'stopped' || r.event.kind === 'turn')) ? m.id : null;
}

/**
 * While the last line says that it switches, Genie's own "Restarting on …" does not stand above it (Tynn #1549): one line for one thing. It is
 * drawn as the record once that line is gone. A message that waits for the switch says only that it waits.
 */
function namedOnce(all: ChatMessage[], detail: ChatDetail, activity: ChatActivity | null): ChatMessage[] {
    const account = detail.session?.account;
    if (!account || !activity?.words.startsWith(switchingTo(account.movesTo?.label ?? account.label))) return all;
    const messages = all.map((m) => (m.queued ? { ...m, switchNamed: true as const } : m));
    if (account.restarting !== true) return messages;
    const to = account.movesTo?.label ?? account.label, words = [restartingWords(to, false), restartingWords(to, true)];
    const at = messages.findLastIndex((m) => m.who === 'system' && words.includes(m.text));
    return at < 0 || messages.slice(at + 1).some((m) => m.who === 'agent') ? messages : messages.toSpliced(at, 1);
}

/** Rows that say nothing new about the conversation: they arrive beside a reply without ending it. */
function quiet(e: StreamEvent): boolean {
    return e.kind === 'usage' || e.kind === 'prompt_delivery' || e.kind === 'unknown' || (e.kind === 'notice' && e.level === 'debug');
}

/**
 * THE MESSAGE STILL ARRIVING (react-fancy 5.68 `streaming="progressive"`): the agent's words — a reply or a thought — that
 * are the last thing in its ledger while its turn is working. react-fancy draws that one progressively (an open <result>
 * as its card with the body so far, an open fence as code with no copy button yet) and every other message whole, which
 * is its contract: `streaming={done ? false : "progressive"}`. Anything after it that says something (a tool call, a
 * turn boundary, your message) means it is finished; so does a turn that is not working. A peer's message is delivered
 * whole and never arrives.
 */
export function arrivingMessageId(detail: ChatDetail, messages: readonly ChatMessage[]): string | null {
    const s = detail.session;
    if (!s || !s.running || s.turnState !== 'working') return null;
    let at = detail.rows.length - 1;
    while (at >= 0 && quiet(detail.rows[at]!.event)) at -= 1;
    const last: TimedEvent | undefined = detail.rows[at];
    if (!last) return null;
    const e = last.event;
    const id = last.id;
    // More of a reply that stands above the row it was interrupted by: that reply is the one arriving (Tynn #1235).
    if (continuesReply(e)) return messages.findLast((m) => m.who === 'agent')?.id ?? null;
    if (e.kind === 'message' && e.speaker === 'agent') return messages.some((m) => m.id === id && m.who === 'agent') ? id : null;
    if (e.kind === 'think') {
        // Thoughts in a row are one message, under the first one's id: the thinking row last in the thread holds it.
        const thought = [...messages].reverse().find((m) => m.who === 'thinking');
        return thought?.id ?? null;
    }
    return null;
}

/** The OS agent's address in a route (`chat=genie`); its minted id resolves from the name. */
const GENIE = 'genie';
/** How many conversations the tabs remember. */
const KEPT = 8;

/** A conversation opened: first in the list a workspace's chat is chosen from, once; eight are kept. genie is never remembered — it is every other view's. */
export function rememberThread(opened: readonly string[], id: string): string[] {
    if (id === GENIE) return [...opened];
    return [id, ...opened.filter((x) => x !== id)].slice(0, KEPT);
}

/** How long a subject line runs before it is cut. */
const SUBJECT_CHARS = 160;

/**
 * ONE LINE OF WHAT A MESSAGE SAYS — a mail card's preview. The whole message, not its first line: an FTQ answer's first line
 * is `Answer to your question q_…:`, which says nothing, and what matters (the question's header, the option chosen, the
 * note) is on the lines under it. Markdown marks and list bullets go, lines join, a `Note:` is set off with `·`; capped.
 */
export function mailSubject(text: string): string {
    const lines = text
        .split('\n')
        .map((l) => l.trim().replace(/^[-*]\s+/, '').replace(/\*\*|__|`/g, '').trim())
        .filter((l) => l.length > 0);
    const line = lines.reduce((acc, l) => (acc === '' ? l : /^note:/i.test(l) ? `${acc} · ${l}` : `${acc} ${l}`), '');
    return line.length > SUBJECT_CHARS ? `${line.slice(0, SUBJECT_CHARS - 1)}…` : line;
}

/**
 * WHAT MAIN HANDS THE CHAT of an agent's AgentInbox mail: every message it sent or received — the person's included. It
 * used to drop the person's, on the reading that mail with the person "is the conversation itself"; for a declared agent
 * it is not (the session sees it only when the agent calls `receive`), so the person's FTQ answer never reached the chat
 * at all (the owner, beta.33: "I did not see the msg post from answering the FTQ appear").
 */
export function chatCommsOf(messages: readonly (MailLike & { readonly app?: { readonly label: string; readonly subject?: string }; readonly origin?: { readonly stationName: string; readonly agentName?: string } | undefined; readonly outbound?: { readonly stationName?: string; readonly agentName?: string } | undefined })[], nameOf: (id: string) => string | null = () => null): MailLike[] {
    // BOTH ENDS NAMED WHERE THE REGISTRY IS (Tynn #621): the chat's own rows are one workspace's agents, and a sender outside
    // them (Genie's own agent, an agent of another workspace, an app) was shown as its raw id.
    // An agent on another machine, the owner's or another person's (Tynn #1268), is its address with that machine's name.
    const away = (id: string, at: { readonly stationName?: string; readonly agentName?: string } | undefined): string | null => {
        const station = readPeer(id)?.station;
        return station === undefined ? null : outsideSender({ from: id, origin: { station, stationName: at?.stationName ?? station, agentName: at?.agentName } });
    };
    const named = (id: string, at?: { readonly stationName?: string; readonly agentName?: string }, app?: { readonly label: string }): string | null => (id === 'human' ? null : app?.label ?? nameOf(id) ?? away(id, at));
    return messages.map((m) => {
        const fromName = named(m.from, m.origin, m.app);
        const toName = named(m.to, m.outbound);
        return { id: m.id, from: m.from, to: m.to, text: m.text, sentAt: m.sentAt, readAt: m.readAt,
            ...(fromName !== null ? { fromName } : {}), ...(toName !== null ? { toName } : {}),
            ...(m.app?.subject ? { subject: m.app.subject } : {}),
            ...(m.deliveryRefusal ? { deliveryRefusal: m.deliveryRefusal } : {}),
        };
    });
}

/**
 * The agent's AgentInbox mail as MAIL rows — with the person and with other agents, either way (beta.33 items 7 + 18):
 * `you → atlas`, `atlas → wren`, with the whole text, each opening its message in the AgentInbox. Mail between two other
 * agents is not this agent's.
 */
function commsRows(detail: ChatDetail, rows: readonly AgentRow[]): ChatMessage[] {
    return mailRows(detail.comms ?? [], detail.agent.id, detail.agent.name, rows);
}

/** How many of an agent's mails its picture carries (main/agent-detail.ts). */
export const MAILS_SENT = 50;

/** One mail record and receipt in declared and observed chats, on either side of the conversation. */
function mailRows(messages: readonly MailLike[], self: string, selfName: string, rows: readonly AgentRow[]): ChatMessage[] {
    // Never the id: the rows' name, else the name main carried, else words.
    const name = (id: string, carried: string | undefined): string => (id === 'human' ? 'you' : id === self ? selfName : rows.find((r) => r.id === id)?.name ?? carried ?? UNNAMED_AGENT);
    return messages
        .filter((m) => m.from === self || m.to === self)
        .map((m, i, all) => {
            const at = Date.parse(m.sentAt);
            const delivered = m.readAt != null;
            const from = name(m.from, m.fromName), to = name(m.to, m.toName), end = (id: string, said: string): MailEnd => (readPeer(id) ? awayEnd(said) : { name: said });
            return { id: m.id, who: 'mail' as const, from: `${from} → ${to}`, text: m.text, delivered, at: Number.isNaN(at) ? null : at, mailId: m.id,
                ...(!delivered && m.deliveryRefusal ? { reason: m.deliveryRefusal.reason } : {}),
                ...(m.from === 'human' ? { person: 'wrote' as const } : m.to === 'human' ? { person: 'got' as const } : {}),
                ...(readPeer(m.from) || readPeer(m.to) ? { ends: { from: end(m.from, from), to: end(m.to, to) } } : {}),
                ...(m.subject ? { subject: m.subject } : {}),
                ...(i === 0 && all.length === MAILS_SENT ? { oldest: true as const } : {}),
            };
        });
}

/**
 * The messages from ledger row `start` on, with the mail among them. Mail sent before the first of those messages is
 * earlier history, as it is in the whole chat — placed before it there, it would arrive at the top of this one. `more`: the
 * log holds messages before these rows, so that mail is earlier history even when the rows start here (Tynn #1252).
 */
function tailMessages(detail: ChatDetail, rows: readonly AgentRow[], start: number, more: boolean): ChatMessage[] {
    if (start === 0 && !more) return byTime(chatMessages(detail, rows), commsRows(detail, rows));
    const own = chatMessages({ ...detail, rows: detail.rows.slice(start) }, rows);
    const first = own.find((m) => m.at !== null)?.at ?? null;
    const mail = commsRows(detail, rows).filter((m) => m.at === null || (first !== null && m.at > first));
    return byTime(own, mail);
}

/** The system rows placed among the messages by when they were sent; a message with no time keeps its place. */
function byTime(messages: readonly ChatMessage[], system: readonly ChatMessage[]): ChatMessage[] {
    if (system.length === 0) return [...messages];
    const pending = [...system].sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity));
    const out: ChatMessage[] = [];
    for (const m of messages) {
        if (m.at !== null) while (pending.length > 0 && (pending[0]!.at ?? Infinity) <= m.at) out.push(pending.shift()!);
        out.push(m);
    }
    return [...out, ...pending];
}

/**
 * How an undelivered message reaches its agent: a session that BROKE restarts on its thread; an agent that is not running
 * (never started, or stopped) is STARTED — a graceful restart would refuse it when there is no thread yet, which is how a
 * fresh install's genie could never be reached.
 */
export function draftSendVia(session: { failure: unknown } | null): 'start' | 'restart' {
    return session !== null && session.failure !== null && session.failure !== undefined ? 'restart' : 'start';
}

/** The fields of an inbox message the observed thread reads (`main/inbox-store.ts`'s `InboxMessage`). */
export interface MailLike {
    readonly id: string;
    readonly from: string;
    readonly to: string;
    readonly text: string;
    readonly sentAt: string;
    readonly readAt: string | null;
    /** Each end's name as main read it from the registry (Tynn #621); absent = the person, or nobody it knows. */
    readonly fromName?: string;
    readonly toName?: string;
    /** What an app's or Genie's own says it is about (Tynn #1772); an older host does not send it. */
    readonly subject?: string;
    readonly deliveryRefusal?: { readonly attempts: number; readonly reason: string; readonly at: string };
}

/**
 * AN OBSERVED AGENT'S CHAT IS ITS INBOX THREAD (§4.4). Shared mail cards include its peer conversations and receipts;
 * `unread` still counts its mail to the person that the person has not read. A Take Over window's replies in its
 * terminal are not here — that TUI does not report them. `recent === null` (the inbox not read yet) gives `unread:
 * null`, never `0`, which would claim you are up to date.
 */
export function observedMail(recent: readonly MailLike[] | null, agentId: string, name: string, rows: readonly AgentRow[] = []): { messages: ChatMessage[]; unread: number | null } {
    if (recent === null) return { messages: [], unread: null };
    return { messages: mailRows(recent, agentId, name, rows), unread: recent.filter(m => m.from === agentId && m.to === 'human' && m.readAt === null).length };
}

/**
 * Where the composer sends. A declared agent is prompted in its session; an observed one has no session — its mail
 * goes to its inbox by full address (`{workspace}:{provider}:{name}`, core/inbox.ts), which its TUI reads over MCP.
 */
export function chatSendFor(agent: { fidelity: Fidelity; workspaceId: string; provider: string; name: string }): { kind: 'prompt' } | { kind: 'inbox'; to: string } {
    return agent.fidelity === 'observed' ? { kind: 'inbox', to: `${agent.workspaceId}:${agent.provider}:${agent.name}` } : { kind: 'prompt' };
}

/** A message the renderer could not deliver: the agent was not running. Kept, never dropped (§4.4). */
export interface Draft {
    id: string;
    /** The machine its agent is on ('' or absent = this one). */
    machine?: string;
    agentId: string;
    text: string;
    /** When you sent it — a real time, the renderer's own clock. */
    at: number;
    /** The files you attached: KEPT with the draft, so sending it again sends them too. */
    attachments?: readonly Attachment[];
    /** Why the host did not send it; absent = the agent is not running. */
    reason?: string;
}

/**
 * The thread with THIS agent's undelivered drafts, as `you`, not delivered, each WHERE IT WAS WRITTEN — before any later
 * message (the owner, 2026-10-20: a draft appended after everything sat under the newer messages, "stuck on my screen").
 * `running`: the agent runs now, so a draft is sent as it is (`Send now`); otherwise it is started first (`Restart <agent>
 * and send`). Showing a draft as sent would have someone wait for an answer that cannot come; dropping it loses what
 * they wrote — so it stays until it is sent or discarded.
 */
export function withDrafts<T extends { agentId: string; messages: readonly ChatMessage[] }>(thread: T, drafts: readonly Draft[], opts: { running?: boolean } = {}): T {
    // One the host has after all is its row.
    const mine = drafts.filter((d) => d.agentId === thread.agentId && !thread.messages.some((m) => m.sendId === d.id)).sort((a, b) => a.at - b.at);
    if (mine.length === 0) return thread;
    const pending = mine.map((d): ChatMessage => ({
        id: d.id, who: 'you', from: 'you', text: d.text, delivered: false, at: d.at, resend: opts.running === true ? 'send' : 'restart',
        ...(d.attachments && d.attachments.length > 0 ? { attachments: d.attachments.map((a) => a.name) } : {}),
        ...(d.reason ? { reason: d.reason } : {}),
    }));
    const messages: ChatMessage[] = [];
    for (const m of thread.messages) {
        // A wire message with no time keeps its place; it never pulls a draft past it.
        if (m.at !== null) while (pending.length > 0 && pending[0]!.at! < m.at) messages.push(pending.shift()!);
        messages.push(m);
    }
    return { ...thread, messages: [...messages, ...pending] };
}

/**
 * WHAT THE CHAT READS OF THE ESTATE'S AGENTS (genie#1340): their ids, names and fidelity — the subject's name, a mail
 * sender's name — and nothing else. The estate snapshot changes whenever any agent's status does (20 times a second
 * with eleven at work); keyed on this, the chat's thread is derived again only when something it shows could change.
 */
export function chatAgentsKey(rows: readonly AgentRow[]): string {
    return rows.map((r) => `${r.id}\u0000${r.name}\u0000${r.fidelity}`).join('\u0001');
}
