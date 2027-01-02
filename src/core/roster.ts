import type { MoveAfter } from './account-move.js';
import type { MoveHold } from './move-hold.js';
import type { AccountPause } from './account-pause.js';
import type { GateView } from './rate-limit-gate.js';
import type { CommsLink } from './comms.js';
import type { Approval } from './approval.js';
import type { AgentRow, Delivery } from './dashboard-view.js';
import type { StartFailure } from './claude-start-failure.js';
import type { AgentRecord, PlanStepRecord } from './identity.js';
import type { OverloadRetryState, TurnState } from './session.js';
import type { ProviderExtensions } from './provider-commands.js';
import { afterStopOf, failureWords, type ProviderStopState } from './provider-stops.js';
import { isSleeping } from './agent-status.js';
import type { NotSaved } from './not-saved.js';
import type { RunningCall, StalledTurn } from './hung-call.js';

/**
 * RECORD + LIVE SESSION → DASHBOARD ROW.
 *
 * The one place "what Genie knows" becomes "what the board claims", which makes it the one
 * place the `null` discipline can be lost wholesale. A single `?? 0` here turns *we have not
 * heard* into *we looked and it was none*, across every row, and the surface has no way to
 * tell afterwards.
 *
 * ## The failure this file is shaped around
 *
 * §0.4. `sessionFidelity()` returned `observed` for every agent, because no declared field was
 * ever populated — so every agent rendered `Activity | Files | Changes` and the finished
 * Conversation UI was unreachable for three releases. **One mapping function, one wrong
 * default, and every test of the hidden feature stayed green.**
 *
 * So fidelity here is derived from the record's provider, which is a fact about whether the
 * thing speaks ACP, and `test/roster.test.ts` asserts it from a real record for every provider
 * Genie can register — counted, not spot-checked.
 */

/**
 * What a live session can tell the board.
 *
 * Deliberately a plain data interface rather than `AgentSession` itself: the mapping is pure
 * and testable, and the adapter that reads a real session is the only thing that has to know
 * about drivers. Every nullable field means **Genie has not been told**, never zero.
 */
export interface LiveSession {
    /**
     * Tynn #1089: the active account this agent waits on ran out — the line where it is held ("<active> is out until <reset> ·
     * <other> has room.") and, under Ask me, the account `Switch to` names. Absent: nothing to say.
     */
    activeOut?: import('./active-out.js').ActiveOutView;
    /**
     * The last turn its PROVIDER stopped (Tynn #859): the code verbatim, what it means and what to do
     * (core/provider-stops.ts), how many times this session has stopped for that reason, and the provider's own message and
     * details, kept apart for a quote (Tynn #921). Absent / `null` = none.
     */
    providerStop?: ProviderStopState | null | undefined;
    /**
     * An overloaded provider's retry waiting (Tynn #1060): `Provider busy, retrying in N s`, with Stop. Absent / `null` = none.
     */
    overloadRetry?: OverloadRetryState | null | undefined;
    /** It asks the person nothing ("all tools" in a trusted workspace): a stricter tool setting stops this run and starts it again. */
    asksNothing?: true | undefined;
    /**
     * The provider login's rate-limit gate as this agent sees it (Tynn #793/#794): `open`, or paused until a reset,
     * retrying on a stated backoff, or waiting for the person. Absent = not reported (an older snapshot).
     */
    limit?: GateView | undefined;
    /** Signed out of its provider (the login refused): `Log in` fixes it. Absent = not signed out, or not reported. */
    signedOut?: boolean | undefined;
    /** The account whose API key Anthropic refused (Tynn #1452): it needs another key, and `signedOut` is false. Absent = not so. */
    keyRefused?: { readonly id: string; readonly label: string } | undefined;
    /** Its account is paused by the provider (core/account-pause.ts): the account is put right, then `Try again`. */
    accountPaused?: AccountPause | null | undefined;
    /** Its chat is not being saved (Tynn #1251): why, and the one button. Absent / `null` = it is, or not reported. */
    notSaved?: NotSaved | null | undefined;
    /**
     * The account it is really on (Tynn #1084), and the active one it moves to when that differs (Tynn #1248: at the end of the
     * step it is in, or after what `after` names).
     * Absent = not known (no account, or an older snapshot).
     */
    account?: {
        readonly id: string;
        readonly label: string;
        readonly movesTo?: { readonly id: string; readonly label: string; readonly after?: MoveAfter; readonly whenQuiet?: true; readonly withWork?: true; /** What of it holds the move (Tynn #1542). */ readonly holds?: MoveHold };
        /** Its process starts again on this account now (Tynn #1248): the old one has ended or is ending, the new one is not up. */
        readonly restarting?: true;
        /** It cannot move to the active account (`id`, `label`), and why, in plain words: it stays. */
        readonly stays?: { readonly id: string; readonly label: string; readonly why: string };
    } | undefined;
    /** Background shells and tasks it still has running (core/background-count.ts); absent/`null` = not reported. */
    background?: number | null | undefined;
    /** Its helpers, what each is doing (Tynn #1426, core/helpers.ts). Absent = none, or its provider says nothing about them. */
    helpers?: readonly import('./helpers.js').HelperView[] | undefined;
    running: boolean;
    turnState: TurnState;
    /**
     * COOLING (core/session.ts COOLING_MS): its turn ended cleanly under 15 s ago — the board shows `Cooling` and sorts it
     * with Working. Display only: `turnState` is `idle` and nothing waits for it. Absent = not cooling (or an older host).
     */
    cooling?: boolean | undefined;
    /** Since when its provider compacts the conversation (Tynn #1549), by Genie's clock: the Dashboard, the agent's row and its page say so. Absent/`null` = it does not. */
    compactingSince?: number | null | undefined;
    /** When this running session became Idle after Cooling; display only, never a work gate. */
    idleSince?: number | null | undefined;
    /** Its person stopped the last turn; the process may still be alive. Display only here. */
    stoppedByYou?: boolean | undefined;
    /**
     * A turn in flight by Genie's own record (`AgentSession.inTurn`) — not `working`, which provider activity before any
     * turn of the run reads as too. A Restart that cuts one tells the agent (genie#1238). Absent = not reported.
     */
    inTurn?: boolean | undefined;
    /** Still coming up (`AgentSession.starting`): `Starting` in the header and the chat. Absent = not reported. */
    starting?: boolean | undefined;
    /** What was sent to it waits a moment for Genie's reading of its account's usage to leave (Tynn #1378). */
    waitsForReading?: true | undefined;
    /** Genie is about to stop for an update or a quit: what is sent now is kept, and sent after it (Tynn #1535). */
    waitsForUpdate?: true | undefined;
    /** Genie has its background work started again first (Tynn #1119): what was sent to it waits for that turn, a minute at most. */
    bringsBack?: true | undefined;
    /** Epoch ms. `null` when the session never recorded a start. */
    startedAt: number | null;
    /**
     * The approval waiting on a human, or `null`. Its presence is what makes a row `waiting`.
     *
     * The whole approval rather than just its question text, because the row is not the only
     * reader: the Deck and the composer need the OPTIONS, and deriving the question here while
     * carrying the options separately would be two copies of one fact.
     */
    pendingApproval: Approval | null;
    /** When the parked approval was parked, by Genie's clock. Absent = not reported (an older snapshot); `null` = nothing parked. */
    parkedAt?: number | null | undefined;
    /** A reported failure and the routes out of it. `null` is not a fault — see below. */
    failure: {
        reason: string;
        fixes: readonly string[];
        /**
         * How the provider process ended, as node reported it — an exit code or a signal. Absent = not reported (a
         * failure recorded before any exit, or an older snapshot); `null` = the process has not exited.
         */
        exit?: { code: number | null; signal: string | null } | null | undefined;
        /** When the failure was recorded, by Genie's clock. Absent = not reported (an older snapshot). */
        at?: number | null | undefined;
        /** Claude Code did not start (Tynn #1218): why, its own last lines and how it ended. Absent = any other failure. */
        start?: StartFailure | undefined;
        /** It failed as it started: no turn had begun (Tynn #1246). Absent = in a turn, or an older host. */
        atStart?: true | undefined;
        /** What Genie does not do about it, and why: a sentence of its own under the reason (Tynn #1246). */
        note?: string | undefined;
        /** `reason` is what is said until the real one is known, a moment later (Tynn #1226). Absent = it is the reason. */
        reasonComing?: true | undefined;
    } | null;
    contextUsed: number | null;
    contextSize: number | null;
    lastDelivery: Delivery | null;
    collaborators: number | null;
    commsAgeSeconds: number | null;
    /** The links behind `collaborators` (core/comms.ts); absent or `null` = not measured. */
    links?: readonly CommsLink[] | null | undefined;
    /** The agent's own plan, when it reports one. */
    plan: { step: number; of: number; doing: string } | null;
    /**
     * That plan's steps — the kept plan's at a run's start, before any plan row of this run is in the rows (identity.ts
     * `plan`). Absent or `null` (an older remote host does not send it) = the column reads its steps from the rows.
     */
    planSteps?: readonly PlanStepRecord[] | null | undefined;
    /** What started this turn and the tool it is in now (core/turn-now.ts); absent or `null` = not reported. */
    asked?: string | null | undefined;
    tool?: string | null | undefined;
    /** The call the turn is in now, with its command and start (Tynn #855); absent or `null` = none, or an older host. */
    call?: RunningCall | null | undefined;
    /** The turn Genie ended as stalled (Tynn #855), until a turn starts again; absent or `null` = none. */
    stalled?: StalledTurn | null | undefined;
    /** When the provider last sent anything (Tynn #855); absent or `null` = not known. */
    lastEventAt?: number | null | undefined;
    /**
     * The model IN USE, as the provider reported it (a notice carrying `particle.academy/model`); the latest report
     * wins. `null` or absent (an older remote host does not send it) = not reported — never the model Genie asked for, which is the agent's setting, not a reading.
     */
    model?: string | null;
    /** What the agent's own CLI can run (core/provider-commands.ts); `null` = not reported, absent from an older host. */
    extensions?: ProviderExtensions | null;
    /** The MCP servers the session was started with, by name (`genie` = Genie's own); absent from an older host. */
    mcpServers?: readonly string[] | undefined;
    /**
     * Whether a running turn can be STOPPED with the agent kept: its driver declares a turn cancel (prism-acp's
     * `DriverCapabilities.cancel`) AND has one. `false` or absent (unknown, or an older host) = no turn Stop is offered;
     * ending the agent stays "Stop agent".
     */
    cancelTurn?: boolean | undefined;
    /** A stop of this turn is accepted and the turn has not ended yet (Tynn #1285): its Stop shows that. Absent from an older host. */
    stopAsked?: boolean | undefined;
    /** Turns ended in this run (Tynn #1285): with the run's start it names the turn running now. Absent from an older host. */
    turnsEnded?: number | undefined;
}

/**
 * `Working 12m` / `Idle 42m`, or nothing.
 *
 * Under a minute there is no useful number and `0m` reads as a stalled agent, so it is absent
 * — the same rule as everywhere else: a measurement or nothing.
 */
function durationOf(startedAt: number | null, now: number): string | null {
    if (startedAt === null) return null;

    const minutes = Math.floor((now - startedAt) / 60_000);
    if (minutes < 1) return null;
    if (minutes < 60) return `${minutes}m`;

    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/**
 * The row for one agent.
 *
 * The state ladder, in the order it is decided and for the reasons it is decided that way:
 *
 *  1. **A parked question wins.** It is the only state where the human is the bottleneck.
 *  2. **A reported failure is `broken`.** Only a *reported* one — see 4.
 *  3. **`working` requires the protocol to have said so.** `turnState: 'unknown'` means it has
 *     not, and rendering `Working` there would be Genie asserting activity it cannot see,
 *     which is the one thing it must never do.
 *  4. **`cooling` for 15 s after a turn that replied** (`LiveSession.cooling`): the board's Working rank, its own word.
 *  5. **Everything else is `idle`.** A session that simply ended is idle, not broken: painting
 *     a stopped agent red is how a board learns to cry wolf, and then nobody reads the reds.
 */
export function agentRowFor(
    record: AgentRecord,
    session: LiveSession | null,
    clock: () => number,
): AgentRow {
    const now = clock();

    // Declared because the provider speaks ACP. `observed` belongs to a Take Over window,
    // which Genie does not manage and does not register, and `remote` to another workstation.
    const fidelity = 'declared' as const;

    const state: AgentRow['state'] =
        session === null ? 'stopped'
        : session.pendingApproval !== null ? 'waiting'
        // Stopped by its provider, and it goes on with its next message (Tynn #1804): nothing for a person to put right.
        : session.failure !== null && session.providerStop?.next !== 'goes-on' ? 'broken'
        // ENDED AS STALLED (Tynn #855): never Working, never a quiet Idle either.
        : session.stalled != null && session.turnState !== 'working' ? 'broken'
        // Between the two processes of an account move (Tynn #1248): not stopped, it comes up by itself.
        : !session.running && session.account?.restarting === true ? 'idle'
        : !session.running || session.turnState === 'stopped' || session.stoppedByYou === true ? 'stopped'
        : session.running && session.turnState === 'working' ? 'working'
        // Between turns: Cooling for COOLING_MS, sorted with Working, so a turn ending does not reorder the board.
        : session.running && session.turnState === 'idle' && session.cooling === true ? 'cooling'
        : isSleeping(session, now) ? 'sleeping'
        : 'idle';

    return {
        // Byte-identical to the record's id, which is the id the session store is keyed by.
        // An id split here is invisible: the UI looks up a session keyed by something else and
        // renders an empty one forever.
        id: record.id,
        name: record.name,
        provider: record.provider,
        workspaceId: record.workspaceId,
        fidelity,
        state,
        // A duration belongs to a state that is actually running. A `working` row's elapsed
        // time is a fact; an idle row's would be the age of a session that is no longer doing
        // anything with it.
        duration: state === 'working' ? durationOf(session?.startedAt ?? null, now) : null,
        ...(state === 'working' && session?.compactingSince != null ? { compacting: durationOf(session.compactingSince, now) } : {}),
        ask: session?.pendingApproval?.question ?? null,
        reason: session?.failure && session.providerStop?.next === 'waits' ? 'its provider stopped it twice in a row' : session?.failure ? failureWords(session.failure.reason, session.providerStop) : null,
        fixes: session?.failure?.fixes ?? [],
        ...(session?.failure?.reasonComing ? { reasonComing: true as const } : {}),
        step: session?.plan ? `${session.plan.step}/${session.plan.of}` : null,
        target: session?.plan?.doing ?? null,
        // The plan cell's hover lists every step (Tynn #918): the host's own copy, never one a window kept.
        planSteps: session?.planSteps ?? null,
        // The workspace dashboard's card (q_09d1f4a0): what it was asked, and the tool it is in now.
        asked: session?.asked ?? null,
        tool: session?.tool ?? null,
        stalled: session?.stalled ?? null,
        ...((next) => (next ? { afterStop: next } : {}))(afterStopOf(record, session)),
        // Byte activity, and only for an observed agent. A declared one reports a plan, so
        // there is nothing to measure and nothing to draw.
        activity: null,
        delivery: session?.lastDelivery ?? null,
        collaborators: session?.collaborators ?? null,
        commsAgeSeconds: session?.commsAgeSeconds ?? null,
        links: session?.links ?? null,
        contextUsed: session?.contextUsed ?? null,
        contextSize: session?.contextSize ?? null,
        limit: session?.limit ?? null,
        signedOut: session?.signedOut === true,
        ...(session?.keyRefused ? { keyRefused: session.keyRefused } : {}),
        accountPaused: session?.accountPaused ?? null,
        ...(session === null ? { notStarted: true as const } : {}),
        ...(session?.running && session.startedAt !== null ? { runSince: session.startedAt } : {}),
        ...(session?.waitsForUpdate ? { waitsForUpdate: true as const } : {}),
        ...(session?.account ? { account: { label: session.account.label, ...(session.account.movesTo ? { movesTo: session.account.movesTo.label, ...(session.account.movesTo.after ? { after: session.account.movesTo.after } : {}), ...(session.account.movesTo.whenQuiet ? { whenQuiet: true as const } : {}), ...(session.account.movesTo.withWork ? { withWork: true as const } : {}), ...(session.account.movesTo.holds ? { holds: session.account.movesTo.holds } : {}) } : {}), ...(session.account.restarting ? { restarting: true as const } : {}), ...(session.account.stays ? { stays: session.account.stays.why } : {}) } } : {}),
        // Only a running process has work running: a process that exited leaves its last count behind, until its next `run`.
        background: session?.running ? session.background ?? null : null,
    };
}
