import { restsUntilWork } from '../core/app-inbox.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import { AgentWaits, UNREAD_MS, mailPairs, planKey, waitsOf, type HelperAt, type MailPairs, type Reading, type Wait } from '../core/agent-waits.js';
import { isPeer } from '../core/cross-station.js';
import { asAgentId } from '../core/identity.js';
import { PlanKeepalive, skipReason, type KeepGoingState, type TurnEndCause } from '../core/plan-keepalive.js';
import type { LiveSession } from '../core/roster.js';
import { TurnStallWatchdog, stallMsFrom } from '../core/turn-stall.js';
import { runningCallWords, stallNoticeText, stalledAutoRestartFrom, toolTimeoutMsFrom, type StalledTurnBook } from '../core/hung-call.js';
import type { HostRegistry } from './host-registry.js';
import type { InboxStore } from './inbox-store.js';
import type { SessionHost } from './session-host.js';
import type { SettingsStore } from './settings-store.js';

/**
 * THE PLAN KEEPALIVE AND THE STALL WATCHDOG, IN GENIE-HOST (Tynn #754). They lived in the window (main.ts), so they ran
 * only while a window was attached and read every turn end through the engine link; the host owns the sessions, so the
 * host runs them — one keepalive, no window's to double it. See core/plan-keepalive.ts and core/turn-stall.ts for the
 * rules; this is the host's wiring, and what it says in its log when it leaves an agent alone.
 */

/** What the keepalive reads of the host: the session host's own answers. */
export interface KeepaliveHostView {
    probe(agentId: AgentId): LiveSession | null;
    lastTurnEnd(agentId: AgentId): KeepGoingState['lastTurnEnd'];
    promptable(agentId: AgentId): number | null;
    stoppedByYou(agentId: AgentId): boolean;
}

/** The agent as the keepalive reads it; `null` = gone (no record, or no session). */
export function keepGoingStateOf(
    host: KeepaliveHostView,
    find: (agentId: AgentId) => AgentRecord | undefined,
    asked: (agentId: AgentId) => boolean,
    agentId: AgentId,
): KeepGoingState | null {
    const record = find(agentId);
    const live = host.probe(agentId);
    if (!record || !live) return null;
    return {
        mode: record.mode,
        lastTurnEnd: host.lastTurnEnd(agentId),
        plan: live.plan ?? null,
        promptable: host.promptable(agentId) != null,
        waitingOnPerson: asked(agentId) || live.pendingApproval !== null,
        background: live.background ?? null,
        stoppedByYou: host.stoppedByYou(agentId),
        ...(live.providerStop?.next === 'goes-on' ? { goesOn: true } : {}),
    };
}

/** How an agent that somebody waits for stands, by the host's own answers (core/agent-waits.ts, Tynn #1377). */
export function helperAt(p: {
    readonly host: KeepaliveHostView & { inTurn(agentId: AgentId): boolean };
    readonly known: (agentId: AgentId) => 'here' | 'asleep' | 'gone';
    readonly asked: (agentId: AgentId) => boolean;
    /** Something is on its way to it: mail it has not taken, or a nudge. */
    readonly toCome: (agentId: AgentId) => boolean;
    /** The person stopped it (Tynn #1771): what is on its way to it waits. */
    readonly stoppedByPerson?: ((agentId: AgentId) => boolean) | undefined;
}, id: AgentId): HelperAt {
    const known = p.known(id);
    if (known !== 'here') return known;
    if (p.asked(id)) return 'asks';
    const live = p.host.probe(id);
    // Not running: its mail starts it, and a restart is over in a moment. One that stays away rests.
    if (!live?.running && p.stoppedByPerson?.(id) === true) return 'stopped';
    if (!live || !live.running) return live?.account?.restarting === true || p.toCome(id) ? 'works' : 'rests';
    if (live.pendingApproval !== null) return 'asks';
    if (p.host.inTurn(id) || live.starting === true || (live.background ?? 0) !== 0 || live.overloadRetry) return 'works';
    const end = p.host.lastTurnEnd(id);
    if (end === 'held' || end === 'signed-out') return end;
    const next = live.providerStop?.next;
    if (next === 'waits') return 'provider-waits';
    if (p.toCome(id)) return 'works';
    if (next === 'goes-on') return 'provider-stopped';
    if (end === 'failed') return 'failed';
    return end === 'stopped' && p.host.stoppedByYou(id) ? 'stopped' : 'rests';
}

/**
 * How long looks at who waits for whom leave the host alone (Tynn #1629). Every event of every agent asks for one, a piece of
 * text too: the event names the agent and not what changed, and such a look also finds what sends no event of its own (a mode, a workspace
 * put to sleep, a question on the Deck). So none is left out; one that took long is followed by a pause that keeps them to a twentieth of the time.
 */
const LOOK_MS = 1_000, PAUSE_FOR_EACH_MS = 20, LONGEST_PAUSE_MS = 10_000;

export interface HostPlanKeepalive {
    /** What the agent waits for, in words, while it does (Tynn #1377). */
    waiting(agentId: AgentId): string | null;
    /** A turn ended: `replied`, or a stop Genie did itself. */
    turnEnded(agentId: AgentId, cause: TurnEndCause): void;
    /** The person wrote to an agent. */
    personTurn(agentId: AgentId): void;
    stop(): void;
}

export function wireHostPlanKeepalive(p: {
    readonly host: SessionHost;
    readonly registry: Pick<HostRegistry, 'find' | 'listAgents'> & Partial<Pick<HostRegistry, 'anyAgent' | 'workspaceStates'>>;
    /** The agents' mail: who waits for whom (Tynn #1377). Absent = only what a plan says. */
    readonly inbox?: Pick<InboxStore, 'stored' | 'markWaitTold' | 'onMessagesChanged' | 'unread'>;
    /** What an agent waits for changed: its page is told. */
    readonly waitingChanged?: (agentId: AgentId) => void;
    /** The agent has its own open ForceTheQuestion. */
    readonly asked: (agentId: AgentId) => boolean;
    /** The person stopped it (Tynn #1771): whoever waits for it is told so. */
    readonly stoppedByPerson?: (agentId: AgentId) => boolean;
    readonly settings: Pick<SettingsStore, 'snapshot'>;
    readonly log: (line: string) => void;
    /** The Deck's stalled turns (Tynn #855): one item per agent whose turn Genie ended as stalled. Absent = not on the Deck. */
    readonly stalledTurns?: StalledTurnBook;
    /** Restart an agent on its conversation (the one Restart, genie#1238): `stalled_auto_restart`. Absent = never on its own. */
    readonly restart?: (agentId: AgentId) => Promise<unknown>;
}): HostPlanKeepalive {
    const nameOf = (id: string): string => p.registry.find(id)?.name ?? p.registry.anyAgent?.(id)?.name ?? id;
    const plain = (id: string): KeepGoingState | null => keepGoingStateOf(p.host, (a) => p.registry.find(a) ?? undefined, p.asked, id as AgentId);
    const schedule = (ms: number, fn: () => void): (() => void) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); };

    // WHO WAITS FOR WHOM (Tynn #1377). The mail is read again only when it changed.
    let pairs: { of: readonly unknown[]; length: number; at: number; pairs: MailPairs } | null = null;
    const pairsNow = (): MailPairs => {
        const mail = p.inbox?.stored ?? [], now = Date.now();
        if (pairs === null || pairs.of !== mail || pairs.length !== mail.length || now - pairs.at > 3_600_000) pairs = { of: mail, length: mail.length, at: now, pairs: mailPairs(mail, (a) => asAgentId(a) !== null || isPeer(a), now) };
        return pairs.pairs;
    };
    /** A plan's wait has no mail to mark: told is remembered until Genie closes. */
    const told = new Set<string>();
    const awayName = (id: string): string => {
        const at = p.inbox?.stored.findLast((m) => m.to === id && m.outbound !== undefined)?.outbound?.stationName;
        return p.registry.find(id)?.name ?? (at ? `the agent on ${at}` : 'an agent on another computer');
    };
    const waitsNow = (id: string): Wait[] => waitsOf(id, pairsNow(), p.host.probe(id as AgentId)?.planSteps ?? [], Date.now(), awayName, (key) => told.has(key));
    const known = (id: AgentId): 'here' | 'asleep' | 'gone' => {
        if (p.registry.find(id)) return 'here';
        const record = p.registry.anyAgent?.(id);
        return record && p.registry.workspaceStates?.().some((w) => w.id === record.workspaceId && w.asleep === true) ? 'asleep' : 'gone';
    };
    const toCome = (id: AgentId): boolean => {
        // What began a stopped turn is not sent again: it is not on its way (Tynn #1804).
        const stopped = p.host.stoppedMail?.(id) ?? [];
        const oldest = p.inbox?.unread(id).find((m) => !stopped.includes(m.id) && !restsUntilWork(m.from));
        return keepalive.pending(id) || (oldest !== undefined && Date.parse(oldest.sentAt) + UNREAD_MS > Date.now());
    };
    let last = { to: 0, pause: 0 };
    const timed = (look: () => void) => (): void => { const from = Date.now(); try { look(); } finally { const to = Date.now(); last = { to, pause: Math.min(LONGEST_PAUSE_MS, PAUSE_FOR_EACH_MS * (to - from)) }; } };
    /** A clock that was set back ends the pause. */
    const pauseLeft = (): number => { const since = Date.now() - last.to; return since < 0 ? 0 : Math.max(0, last.pause - since); };
    const waits = new AgentWaits({
        now: Date.now,
        // A look whose time has come keeps its own clock.
        schedule: (ms, look) => schedule(ms, timed(look)),
        waiters: () => p.registry.listAgents().filter((a) => { if (a.mode !== 'automated') return false; const s = plain(a.id); return s !== null && s.promptable && skipReason(s, 'replied') === null; }).map((a) => a.id),
        waits: waitsNow,
        helper: (id) => helperAt({ host: p.host, known, asked: p.asked, toCome, stoppedByPerson: p.stoppedByPerson }, id as AgentId),
        busy: (id) => { const live = p.host.probe(id as AgentId); return p.host.inTurn(id as AgentId) || live?.starting === true || live?.account?.restarting === true || (live?.background ?? 0) !== 0; },
        name: nameOf,
        tell: (id, text) => {
            let given = false;
            try { given = p.host.prompt(id as AgentId, text, 'genie'); } catch { /* It could not take it now. */ }
            if (given) { keepalive.wrote(id); p.log(`${nameOf(id)} is told that its wait is over: ${text}`); }
            return given;
        },
        markTold: (id, wait) => {
            if (wait.mail === null) told.add(planKey(id, wait.on!, wait.since));
            else void p.inbox?.markWaitTold(wait.mail).catch((error: unknown) => p.log(`a wait that was told could not be written down: ${error instanceof Error ? error.message : String(error)}`));
        },
        resume: (id) => { keepalive.turnEnded(id); },
        changed: (id) => { p.waitingChanged?.(id as AgentId); },
        log: p.log,
    });
    const read = (id: string): KeepGoingState | null => {
        const s = plain(id);
        if (s === null || s.mode !== 'automated' || s.plan === null) return s;
        const w: Reading = waits.read(id);
        return w.state !== 'none' ? { ...s, waiting: true } : w.outside === null ? s : { ...s, outside: w.outside };
    };
    // Many events, one look; asked for in the pause, it comes at its end.
    let look: (() => void) | null = null;
    const lookIn = (ms: number): void => {
        look ??= schedule(ms, () => {
            look = null;
            // Another look came first, and it took long.
            const left = pauseLeft();
            if (left > 0) { lookIn(left); return; }
            timed(() => { try { waits.check(); } catch (error) { p.log(`the waits could not be looked at: ${error instanceof Error ? error.message : String(error)}`); } })();
        });
    };
    const lookSoon = (): void => { lookIn(Math.max(LOOK_MS, pauseLeft())); };
    const offMail = p.inbox?.onMessagesChanged(lookSoon);
    const keepalive = new PlanKeepalive({
        graceMs: 5_000,
        // A restarted session needs a moment to be ready to take a prompt.
        restartGraceMs: 20_000,
        schedule,
        read,
        prompt: (id, text) => { p.host.prompt(id as AgentId, text, 'genie'); },
        stalled: (id, text) => { p.host.notice(id as AgentId, text); p.log(`plan nudges for ${nameOf(id)} stopped: ${text}`); },
        // A manual agent is not nudged by design, on every turn it takes: not worth a line each.
        skipped: (id, reason) => { if (reason === 'waiting') waits.keep(id); if (reason !== 'manual') p.log(`plan nudge skipped for ${nameOf(id)}: ${reason}`); },
    });

    // The stall watchdog: its own flag/prompt must not count as the agent's output.
    let own = false;
    const quietly = (fn: () => void): void => { own = true; try { fn(); } finally { own = false; } };
    const minutes = (ms: number): number => Math.round(ms / 60_000);
    const watchdog = new TurnStallWatchdog({
        now: Date.now,
        stallMs: () => stallMsFrom(p.settings.snapshot()),
        agents: () => p.registry.listAgents().map((a) => a.id),
        read: (id) => {
            const record = p.registry.find(id);
            const live = p.host.probe(id as AgentId);
            if (!record || !live || !live.running) return null;
            return { inTurn: p.host.inTurn(id as AgentId), mode: record.mode, waitingOnPerson: p.asked(id as AgentId) || live.pendingApproval !== null, call: live.call ?? null };
        },
        // THE CALL, NAMED (Tynn #855): the notice says which call the turn is in, and since when.
        flag: (id, ms, call) => {
            p.log(`${nameOf(id)}: no output for ${minutes(ms)} minutes inside one turn${call ? ` (in ${runningCallWords(call, Date.now())})` : ', no call running'}`);
            quietly(() => { p.host.notice(id as AgentId, stallNoticeText(ms, call, Date.now())); });
        },
        // A HUNG CALL ENDED (Tynn #855): the no-output timeout; the agent is told by the session, the host's log says so.
        toolTimeoutMs: () => toolTimeoutMsFrom(p.settings.snapshot()),
        endCall: (id, toolCallId, ms) => {
            void p.host.stopToolCall(id as AgentId, toolCallId, 'timeout').then(
                (r) => p.log(r.ok ? `${nameOf(id)}: ended a tool call with no output for ${minutes(ms)} minutes (${r.ended} processes)` : `${nameOf(id)}: could not end a tool call with no output for ${minutes(ms)} minutes: ${r.reason}`),
                (error: unknown) => p.log(`${nameOf(id)}: ending a hung tool call failed: ${error instanceof Error ? error.message : String(error)}`));
        },
        // IS THE PROVIDER THERE (Tynn #855): the process, then a ping when the driver has one (prism G-314).
        checkAlive: (id) => p.host.checkAlive(id as AgentId, 10_000),
        stall: (id, ms, reason) => {
            if (!p.host.endStalled(id as AgentId, reason, ms)) return;
            p.log(`${nameOf(id)}: turn ended as stalled after ${minutes(ms)} minutes with no events (${reason === 'dead' ? 'its provider process is gone' : 'its provider did not answer'})`);
            const record = p.registry.find(id);
            p.stalledTurns?.record({ agentId: id, agentName: nameOf(id), workspaceId: record?.workspaceId ?? null, reason, silentMs: ms, at: Date.now() });
            if (p.restart && stalledAutoRestartFrom(p.settings.snapshot())) {
                p.log(`${nameOf(id)}: restarting it on its conversation (Restart a stalled agent is on)`);
                void p.restart(id as AgentId).then(() => { p.stalledTurns?.clear(id); }, (error: unknown) => p.log(`${nameOf(id)}: the restart after a stalled turn failed: ${error instanceof Error ? error.message : String(error)}`));
            }
        },
        nudge: (id, ms) => {
            quietly(() => { p.host.prompt(id as AgentId, `Your turn has been silent for ${minutes(ms)} minutes. If you are waiting on something, say what; otherwise carry on with the plan.`, 'genie', { aside: true }); });
        },
    });
    const offActivity = p.host.subscribe((id) => {
        lookSoon();
        if (!own) watchdog.activity(id);
        // Its Deck item goes once a turn has started again (the stalled mark clears with it).
        if (p.stalledTurns?.has(id) && p.host.probe(id)?.stalled == null) p.stalledTurns.clear(id);
    });
    const timer = setInterval(() => { try { void watchdog.check(); } catch (error) { p.log(`the stall check failed: ${error instanceof Error ? error.message : String(error)}`); } }, 60_000);
    timer.unref();

    return {
        waiting: (id) => waits.words(id),
        turnEnded: (id, cause) => keepalive.turnEnded(id, cause),
        personTurn: (id) => { keepalive.personTurnStarted(id); watchdog.activity(id); },
        stop: () => { keepalive.stop(); waits.stop(); look?.(); offMail?.(); offActivity(); clearInterval(timer); },
    };
}
