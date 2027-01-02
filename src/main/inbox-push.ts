import type { AgentId, AgentRecord } from '../core/identity.js';
import type { LiveSession } from '../core/roster.js';
import type { PromptContext } from '../core/session.js';
import type { NoticeMail, StreamEvent } from '../core/stream-event.js';
import { inboxAgentPaused } from '../core/inbox.js';
import { AppTurnBudget, appDelivery, isAppCaused, restsUntilWork, type AppDelivery, type AppWakeCap } from '../core/app-inbox.js';

/**
 * §6.4 THE INBOX PUSH — GENIE'S, FOR EVERY PROVIDER. When mail lands for an agent, Genie puts the notice into that
 * agent's own session (`by: genie`, never the person's words) the way the person's typed message goes
 * (`AgentSession.deliver`): at once when the session can take it, MID-TURN INCLUDED; while it is still starting, held
 * on a limit or not running, the moment it can (its driver ready, the limit reset, it being started at all). Exactly
 * once per arrival batch (core/inbox-reminders.ts).
 *
 * MID-TURN, LIKE TYPED INPUT (genie#1411; the owner, 2026-11-01: "inbox nudges should queue up and post to the agent as
 * soon as possible just like user input"). The push used to wait for a session that could take a NEW turn, so a long
 * turn — or a background subagent keeping one open — held four messages for 22 minutes. Now Claude takes the notice at
 * its next step and folds it into the running turn; Codex refuses a prompt mid-turn, so `deliver` holds it and sends it
 * as its own turn the moment the running one ends.
 *
 * Nothing here asks a provider for anything but a prompt: no hook, no MCP notification, no provider interrupt. Both
 * events are Genie's own — a message landing (`inbox.onSend`) and the session changing (`host.subscribe`: a turn
 * ending, ready, started, stopped). A refused handoff also schedules its own retry: a quiet idle session need not emit
 * another event before its mail can arrive.
 *
 * TOLD MEANS DELIVERED: a notice is settled as told only when the turn that took it ends cleanly — the running turn it
 * was folded into, the new turn it opened, or, when it was held (Codex), its OWN turn after it left the queue. A prompt
 * that throws, a turn that crashes, a held notice dropped with the turn before it, a session stopped under it — each
 * leaves the batch untold, and the next moment the agent can take it tells it. While a notice is out the book holds it as
 * sending, so two events in one tick never both prompt. One exception, on an ARRIVAL only and only where each notice
 * counts everything unread (`cumulative`, the mail push): a notice the provider already has is settled told when a newer
 * one goes out, because the newer one covers it.
 *
 * NOBODY HAS TO TYPE (genie#1379; the owner on beta.53: "Users should not have to drive chat for agents to get
 * notifications they need"). Every agent with a session is told — app mail, agent mail, replies alike — after a short
 * COALESCING window (`coalesceMs`), so a burst is one notice naming them all. #1350 gave a manual agent no turn of its
 * own for an app's message, so it heard only after the person's next turn. What stays mode-shaped is only whether a
 * STOPPED agent is started (`appMail`), and THE APP WAKE CAP (`appBudget`): a notice for mail that is all from apps is
 * spent from it only when it OPENS a turn (an idle agent's, or one Codex holds for its own turn) — one folded into a turn
 * already running causes none. Past the cap the mail waits for the window, then one notice.
 *
 * It was inline in main.ts and keyed on `turnState === 'idle'`. A session just started read `working` until a turn
 * ended, with no turn running, so an agent started and mailed at once (a sidecar, the moment `runAgent` answered) was
 * told only after somebody else had prompted it and that turn had ended (B26, a Codex sidecar in beta.27). A started
 * session reads idle now (2026-11-01), and this still keys on `promptable`: a session still starting is idle too.
 */
export interface InboxPushPorts {
    readonly inbox: {
        onSend(listener: (to: string, message?: { readonly from: string }) => void): () => void;
        /** The mail could not be opened, and is (Tynn #1257): nothing of what is in it was announced. */
        onOpen?(listener: (open: boolean) => void): () => void;
    };
    /** Every agent, for `onOpen`: the ones with a session are told of their unread mail, once. A stopped one is not started for old mail. */
    readonly agents?: (() => readonly string[]) | undefined;
    readonly host: {
        subscribe(listener: (agentId: AgentId) => void): () => void;
        /**
         * The agent's run when a message handed over now reaches it at its next step, mid-turn included, else `null`
         * (SessionHost.deliverable: not running, starting, held on a limit, broken, stopped, or paused by the person's Stop
         * until they act, genie#1565).
         */
        deliverable(agentId: AgentId): number | null;
        /** The agent's current run while it has a session at all, else `null`. */
        runOf(agentId: AgentId): number | null;
        /** Turns ended in the agent's current run. */
        turnsEndedThisRun(agentId: AgentId): number;
        /** A turn is in flight, by Genie's own record (SessionHost.inTurn). */
        inTurn(agentId: AgentId): boolean;
        /** The prompt held under `id` is still waiting in the agent's current run (SessionHost.hasQueuedPrompt). */
        hasQueuedPrompt(agentId: AgentId, id: string): boolean;
        /** Actual delivery outcomes, when the host keeps a ledger: leaving a queue alone does not prove acceptance. */
        rowsFor?(agentId: AgentId): readonly { readonly event: StreamEvent }[];
        probe(agentId: AgentId): LiveSession | null;
        /** The mail that began a turn its provider stopped (SessionHost.stoppedMail): told, and not sent again (Tynn #1804). */
        stoppedMail?(agentId: AgentId): readonly string[];
        /** How the agent's last turn ended (SessionHost.lastTurnEnd): a notice whose turn was STOPPED was not told. */
        lastTurnEnd?(agentId: AgentId): 'replied' | 'stopped' | 'failed' | 'held' | 'signed-out' | null;
        /**
         * The typed-input path (SessionHost.handOff → AgentSession.deliver): `{ queued: null }` = the provider has it now;
         * `{ queued: id }` = held for the turn's end; `null` = no session. Throws when the provider refuses it outright.
         * In-process it answers now; through the agent host (the host split) it answers with a promise of the same.
         */
        handOff(agentId: AgentId, text: string, by?: string | null, context?: PromptContext): { queued: string | null } | null | Promise<{ queued: string | null } | null>;
    };
    /**
     * The notices due (compose's `inboxReminders`): decides and marks them sending; never sends. `mail`: the messages a
     * notice tells about, carried on its ledger row so the chat shows who wrote and what (beta.33 item 18).
     */
    readonly reminders: (input: { run: (agentId: string) => number | null }) => Array<{ agentId: string; text: string; mail?: readonly NoticeMail[] }>;
    /** A notice settled (compose's `inboxNoticeSettled`): delivered, or its batch untold. */
    readonly settled: (agentId: string, delivered: boolean) => void;
    /** The provider accepted this captured mail batch, not merely a queued handoff. */
    readonly delivered?: (agentId: AgentId, mail: readonly NoticeMail[]) => void;
    /** Five or more consecutive refusals: retain the reason on the captured pending mail, without acknowledging it. */
    readonly refused?: (agentId: AgentId, mail: readonly NoticeMail[], refusal: { readonly attempts: number; readonly reason: string }) => void;
    /**
     * MAIL WAKES THE AGENT (the owner, 2026-10-17: "agents don't wake up from inbox pushes unless I go to their screen").
     * Start the session of an agent that has none — main's `wakeAgent` (opening an agent no longer starts it, q_04ce323c), refusing by name for an asleep workspace or
     * the agent cap. Answers whether it started; its start event then delivers the notice. Absent = mail waits.
     */
    readonly wake?: ((agentId: AgentId) => boolean | Promise<boolean>) | undefined;
    /**
     * APP MAIL (genie#1345; genie#1379): whether a STOPPED agent is started for a message an APP sent — `push` (started,
     * as mail does) or `push-no-wake` (not: a manual agent, or the app wake cap is spent; its mail waits). Either way an
     * agent with a session is told exactly as for any mail. `null` = not an app's message. Absent = every message as mail.
     */
    readonly appMail?: ((to: AgentId, message: { readonly from: string }) => AppDelivery | null) | undefined;
    /**
     * THE APP WAKE CAP (core/app-inbox.ts AppTurnBudget): a notice whose mail is ALL from apps is sent only while
     * `waitMs` is 0; otherwise it waits `waitMs` (needs `schedule`) and is told then. It is `spend`t only when it OPENS a
     * turn — an idle agent's, or one held for its own turn (Codex); folded into a turn already running, it causes none
     * (genie#1411). A notice with any person's or agent's mail in it is never held. Absent = no cap.
     */
    readonly appBudget?: { waitMs(agentId: AgentId): number; spend(agentId: AgentId): void } | undefined;
    /** Genie's timer (host: setTimeout), answering a cancel. Also retries refused handoffs without another event. */
    readonly schedule?: ((fn: () => void, ms: number) => () => void) | undefined;
    /**
     * THE COALESCING WINDOW: mail arriving for an agent with a session is told this long after the FIRST arrival, so a
     * burst is one turn naming them all, not one per message. 0 or absent = at once.
     */
    readonly coalesceMs?: number | undefined;
    /**
     * EACH NOTICE COVERS EVERYTHING STILL UNREAD (the mail push), so a newer notice covers the one
     * before it. Then new mail arriving while a notice the provider already has is in flight is told at once, and the one
     * before is settled told. Absent (IssueWatch, whose notice names only what is new) = new mail waits for that turn's end.
     */
    readonly cumulative?: boolean | undefined;
}

export function wireInboxPush(ports: InboxPushPorts): () => void {
    const { inbox, host, reminders, settled } = ports;
    /**
     * The notice out per agent: the run it went to, how many of that run's turns had ended when the provider got it, and,
     * while it is HELD for the turn's end (Codex), the id it is held under. `opened`: it began a turn, not folded into one that ran.
     */
    type Outgoing = { run: number; endedBefore: number; queued: string | null; handingOff: boolean; acknowledged: boolean; opened: boolean; mail: readonly NoticeMail[] };
    const out = new Map<string, Outgoing>();
    /** An arrival's coalescing window, per agent: while one is open the agent is told when it closes, not before. */
    const coalescing = new Map<string, () => void>();
    /** An app-only notice held by the app wake cap, per agent: told when the window allows. */
    const deferred = new Map<string, () => void>();
    /** A refused handoff owes its own retry, even if no further mail or session event arrives. */
    const retrying = new Map<string, () => void>();
    const retryStates = new Map<string, { run: number | null; ready: number | null; failures: number }>();
    let disposed = false;
    const { schedule } = ports;
    const coalesceMs = ports.coalesceMs ?? 0;
    const cancelRetry = (id: string): void => {
        retrying.get(id)?.();
        retrying.delete(id);
    };
    const retryState = (id: string) => {
        const run = host.runOf(id as AgentId);
        const ready = host.deliverable(id as AgentId);
        let state = retryStates.get(id);
        // A new run or actual ready/held transition can rescue mail immediately. Ordinary ledger rows cannot.
        if (!state || state.run !== run || state.ready !== ready) {
            cancelRetry(id);
            state = { run, ready, failures: 0 };
            if (run === null) retryStates.delete(id);
            else retryStates.set(id, state);
        }
        return state;
    };
    const acknowledge = (id: AgentId, sent: Outgoing): void => {
        if (sent.acknowledged) return;
        sent.acknowledged = true;
        if (sent.mail.length > 0) ports.delivered?.(id, sent.mail);
    };

    /** Settle the agent's notice if its fate is known now. Answers whether one is still out. */
    const settle = (id: AgentId): boolean => {
        const sent = out.get(id);
        if (!sent) return false;
        if (host.runOf(id) !== sent.run) {
            // Stopped (or restarted) under it: the run it went to never finished its turn.
            out.delete(id);
            settled(id, false);
            return false;
        }
        if (sent.handingOff) return true;
        if (sent.queued !== null) {
            // HELD for the turn's end (Codex refuses a prompt mid-turn): still waiting, nothing to settle yet.
            if (host.hasQueuedPrompt(id, sent.queued)) return true;
            // The delivery row distinguishes acceptance from a discarded queue item, even during stop's reentrant
            // events before inTurn clears. Across a host link the row may arrive after the queue snapshot: wait for it.
            const delivery = host.rowsFor?.(id).map((r) => r.event)
                .findLast((e) => e.kind === 'prompt_delivery' && e.id === sent.queued);
            if (host.rowsFor && !delivery) return true;
            // Steered into a running Codex turn with an uncertain outcome (Tynn #440): MAYBE delivered. Told, so the
            // batch is never sent again (it could arrive twice), and not acknowledged as Delivered.
            if (delivery?.kind === 'prompt_delivery' && delivery.status === 'unconfirmed') {
                out.delete(id);
                settled(id, true);
                return false;
            }
            if (host.rowsFor ? delivery?.kind !== 'prompt_delivery' || delivery.status !== 'sent' : !host.inTurn(id)) {
                out.delete(id);
                settled(id, false);
                return false;
            }
            sent.queued = null;
            // Steered into the turn it waited behind, or given a turn of its own once that one was over.
            sent.opened ||= host.turnsEndedThisRun(id) > sent.endedBefore;
            sent.endedBefore = host.turnsEndedThisRun(id);
            acknowledge(id, sent);
            return true;
        }
        // The provider has it: the next turn to end in that run took it — the running turn it was folded into, or the one
        // it opened. That turn ending cleanly is the notice told, so the turn's end never sends the same batch again.
        if (host.turnsEndedThisRun(id) <= sent.endedBefore) return true;
        out.delete(id);
        // Not a turn that was STOPPED either: since prism-acp 0.37.0 a notice Claude took mid-turn is dropped by the Stop
        // (genie#1565), so it is told again once the person acts.
        const stopped = host.stoppedMail?.(id) ?? [];
        if (sent.mail.length > 0 && sent.mail.every((m) => stopped.includes(m.id))) { settled(id, true); return false; }
        // Nor one its provider refused, which may end without an error (Claude's `refusal`): what came while it ran goes with the next, and a
        // notice that began it is not put to the provider again (Tynn #1804). IssueWatch's carries no mail to know it by.
        const live = host.probe(id);
        if (live?.providerStop?.next !== undefined) { settled(id, sent.opened); return false; }
        settled(id, live?.turnState !== 'failed' && host.lastTurnEnd?.(id) !== 'stopped');
        return false;
    };

    // Only the agent the event is about is considered: another agent's batch is told on ITS events, not on this one's.
    // `arrival`: new mail, not a session event — a notice the provider already has may be overtaken (below).
    const push = (only: string, arrival = false): void => {
        if (disposed) return;
        retryState(only);
        if (retrying.has(only)) return;
        // Held mail remains due. The host's resume/start event retries it; no notice bypasses a provider pause.
        if (inboxAgentPaused(host.probe(only as AgentId))) return;
        const prior = out.get(only);
        if (settle(only as AgentId)) {
            // NEW MAIL ON TOP OF A NOTICE THE PROVIDER HAS (Claude folded it, or its turn is running): told now, as typed
            // input would be, not at that turn's end. The newer notice counts everything still unread, so the one before
            // it is settled told — if the newer one is not delivered, its batch is untold and covers both. A notice still
            // HELD (Codex) is not overtaken: a second held notice would be a second turn.
            if (!ports.cumulative || !arrival || prior === undefined || prior.handingOff || prior.queued !== null || host.deliverable(only as AgentId) === null) return;
            out.delete(only);
            settled(only, true);
        }
        // An arrival's window is open: its close tells everything that came in it, once.
        if (coalescing.has(only)) return;
        for (const r of reminders({ run: (id) => (id === only ? host.deliverable(id as AgentId) : null) })) {
            const id = r.agentId as AgentId;
            const run = host.runOf(id);
            if (run === null) { settled(id, false); continue; }
            // What could open a turn: everything but a council's mail (Tynn #1868). With nothing else, it is told only in
            // a turn that already runs; the start of the next one is an event of the host and comes here again.
            const causes = r.mail?.filter((m) => !restsUntilWork(m.from));
            if (r.mail && r.mail.length > 0 && causes?.length === 0 && !host.inTurn(id)) { settled(id, false); continue; }
            // Only apps' mail: spent from the app wake cap if it opens a turn; past the cap, told when the window allows.
            // Held then even mid-turn: whether the provider folds it (no turn) or holds it (its own turn) is known only
            // once it is handed over.
            const appCaused = ports.appBudget !== undefined && causes !== undefined && causes.length > 0 && causes.every((m) => isAppCaused(m.from));
            if (appCaused) {
                const wait = ports.appBudget!.waitMs(id);
                if (wait > 0) {
                    settled(id, false);
                    if (schedule && !deferred.has(id)) deferred.set(id, schedule(() => { deferred.delete(id); push(id); }, wait));
                    continue;
                }
            }
            const midTurn = host.inTurn(id);
            // Out BEFORE the prompt: the prompt itself announces a change, and that re-entry must see it in flight.
            const sent: Outgoing = { run, endedBefore: host.turnsEndedThisRun(id), queued: null,
                handingOff: true, acknowledged: false, opened: !midTurn, mail: r.mail ?? [] };
            out.set(id, sent);
            // What the hand-off answered: nothing took it = settled untold; taken = the turn it opens is spent.
            const handedOff = (handed: { queued: string | null } | null, refusalError?: unknown): void => {
                // A stopped wire or a replaced batch cannot settle newer mail or arm a stale retry.
                if (disposed || out.get(id) !== sent) return;
                sent.handingOff = false;
                if (handed === null) {
                    out.delete(id);
                    settled(id, false);
                    if (host.runOf(id) !== run) return;
                    const state = retryState(id);
                    state.failures = Math.min(state.failures + 1, Number.MAX_SAFE_INTEGER);
                    const detail = refusalError instanceof Error ? refusalError.message : typeof refusalError === 'string' ? refusalError : '';
                    const reason = (detail.trim() || 'The session did not accept this mail handoff.').slice(0, 2_000);
                    if (state.failures >= 5 && sent.mail.length > 0) ports.refused?.(id, sent.mail, { attempts: state.failures, reason });
                    if (schedule && !retrying.has(id)) {
                        retrying.set(id, schedule(() => {
                            retrying.delete(id);
                            // A retry never starts or follows a different run. push rechecks pause/Stop/budget gates.
                            if (host.runOf(id) === run) push(id);
                        }, Math.min(1_000 * 2 ** (state.failures - 1), 60_000)));
                    }
                    return;
                }
                cancelRetry(id);
                retryStates.delete(id);
                sent.queued = handed.queued;
                if (handed.queued === null) acknowledge(id, sent);
                // It opens a turn when the agent was idle, or when it is held for a turn of its own.
                if (appCaused && (!midTurn || handed.queued !== null)) ports.appBudget!.spend(id);
                // Across a host link the queued prompt may already have left the queue before the answer arrived.
                if (handed.queued !== null) settle(id);
            };
            let handed: { queued: string | null } | null | Promise<{ queued: string | null } | null>;
            let refusalError: unknown;
            try {
                // `retold`: held and then dropped, it is not kept as a draft a Restart owes — this book tells it again.
                handed = host.handOff(id, r.text, 'genie', { ...(r.mail ? { mail: r.mail } : {}), retold: true });
            } catch (error) {
                handed = null;
                refusalError = error;
            }
            // In-process the answer is here now; the agent host's (the host split) arrives as a promise of the same.
            if (handed instanceof Promise) void handed.then(handedOff, (error: unknown) => handedOff(null, error));
            else handedOff(handed, refusalError);
        }
    };
    /** Mail arrived for an agent with a session: told when the coalescing window closes (at once without one). */
    const arrived = (to: string): void => {
        if (!schedule || coalesceMs <= 0 || host.runOf(to as AgentId) === null) { push(to, true); return; }
        if (coalescing.has(to)) return;
        coalescing.set(to, schedule(() => { coalescing.delete(to); push(to, true); }, coalesceMs));
    };
    // Only an ARRIVAL wakes an agent with no session: on the host's own events (its stop among them) it is not restarted.
    const offSend = inbox.onSend((to, message) => {
        if (to === 'human') return;
        if (inboxAgentPaused(host.probe(to as AgentId))) return;
        const app = message ? ports.appMail?.(to as AgentId, message) ?? null : null;
        // Only WHETHER a stopped agent is started differs for an app's message; one with a session is told as for any.
        // A council's mail starts nobody (Tynn #1868).
        if (host.runOf(to as AgentId) === null && ports.wake && app !== 'push-no-wake' && !(message && restsUntilWork(message.from))) {
            let started: boolean | Promise<boolean> = false;
            try { started = ports.wake(to as AgentId); } catch { started = false; }
            if (started === true) return; // its start announces itself, and that event delivers the notice
            // The agent host's answer (the host split): not started means the mail is told as for any arrival.
            if (started !== false) { void started.then((ok) => { if (!ok) arrived(to); }, () => arrived(to)); return; }
        }
        arrived(to);
    });
    const offHost = host.subscribe((agentId) => push(agentId));
    const offOpen = inbox.onOpen?.((open) => { if (open) for (const id of ports.agents?.() ?? []) if (host.runOf(id as AgentId) !== null) push(id); });
    return () => {
        disposed = true;
        offSend();
        offHost();
        offOpen?.();
        for (const cancel of [...coalescing.values(), ...deferred.values(), ...retrying.values()]) cancel();
        retryStates.clear();
        coalescing.clear();
        deferred.clear();
        retrying.clear();
    };
}

/** THE COALESCING WINDOW main gives the mail push: a burst arriving inside it is one turn (genie#1379). */
export const INBOX_COALESCE_MS = 1_500;

/**
 * MAIN'S APP POLICY for the mail push (genie#1379), one place so main and the VM harness cannot drift: whether a stopped
 * agent is started for an app's message (automated, while the cap allows), THE APP WAKE CAP (AppTurnBudget), Genie's
 * timer and the coalescing window.
 */
export function appMailPushPorts(input: {
    readonly modeOf: (agentId: AgentId) => AgentRecord['mode'] | undefined;
    /** The agent's own cap (Tynn #1053), asked each time. Absent = the default for every agent. */
    readonly capOf?: ((agentId: AgentId) => AppWakeCap) | undefined;
    readonly now: () => number;
    readonly schedule: (fn: () => void, ms: number) => () => void;
}): { [K in 'appMail' | 'appBudget' | 'schedule' | 'coalesceMs']-?: NonNullable<InboxPushPorts[K]> } {
    const { capOf } = input;
    const budget = new AppTurnBudget(input.now, capOf ? (agentId) => capOf(agentId as AgentId) : undefined);
    return {
        appMail: (to, message) => (isAppCaused(message.from) ? appDelivery(input.modeOf(to) ?? 'manual', budget.waitMs(to) === 0) : null),
        appBudget: budget,
        schedule: input.schedule,
        coalesceMs: INBOX_COALESCE_MS,
    };
}
