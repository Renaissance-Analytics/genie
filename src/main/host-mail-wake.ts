import { appWakeCapOf, restsUntilWork } from '../core/app-inbox.js';
import { agentCapFrom } from '../core/inbox.js';
import { WAITS_AFTER_STOPS } from '../core/provider-stops.js';
import { ReminderBook } from '../core/inbox-reminders.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import { OS_WORKSPACE } from '../core/os-agent.js';
import type { HostRegistry } from './host-registry.js';
import type { InboxStore } from './inbox-store.js';
import { inboxNotices } from './inbox-notices.js';
import { appMailPushPorts, wireInboxPush } from './inbox-push.js';
import { wireIssueWatchPush, type IssueWatchQueue } from './issue-watch-push.js';
import { placesTaken, type AgentStart } from './agent-start.js';
import type { SessionHost } from './session-host.js';
import type { SettingsStore } from './settings-store.js';
import { startForWork } from './start-on-demand.js';
import { STOPPED_BY_PERSON } from './stopped-by-person.js';
import { startRefusal } from './workspace-ops-host.js';
import type { HeldWakes } from './update-hold.js';

/**
 * THE MAIL WAKE, IN GENIE-HOST (the host split, P3.2; the owner, 2026-10-31: "the person must never have to type for an
 * agent to get its notifications"). An agent with unread mail is told — idle at once, mid-turn at its next step — and a
 * stopped one is STARTED for it, under the refusals a person's start has (an asleep workspace, the agent cap), each said
 * by name and starting nothing. It needs nothing of a window: the inbox, the sessions, the roster and the settings are the
 * host's.
 *
 * The start uses the host's own environment and the workspace variables the last window handed over; with no window
 * since the host began, a woken agent has the host's environment only.
 */
/** What the host's wake did for one agent (Tynn #860): started it, found it running, or why it would not. */
export type HostWake = { readonly ok: true; readonly started: boolean } | { readonly ok: false; readonly reason: string; readonly name?: string; /** Only the person starts it again (Tynn #1771): what came waits for that. */ readonly stoppedByPerson?: true };

/** The ports the host's one wake needs. */
export interface HostWakePorts {
    readonly host: Pick<SessionHost, 'probe'> & { start(record: AgentRecord, cwd: string): ReturnType<AgentStart> | ReturnType<SessionHost['start']> };
    readonly registry: Pick<HostRegistry, 'mailParticipantVisible' | 'find' | 'workspace' | 'listAgents' | 'nameOf'>;
    readonly settings: Pick<SettingsStore, 'snapshotFor'>;
    readonly osaDir: string;
    readonly safeMode?: () => boolean;
    /** The person stopped it (Tynn #1771): nothing but the person starts it. */
    readonly stoppedByPerson?: (agentId: string) => boolean;
    /** About to start: it holds a place under the workspace's limit too (Tynn #1277). */
    readonly starting?: (agentId: string) => boolean;
}

/**
 * THE HOST'S ONE WAKE (lifted out of the mail wake for Tynn #860; the owner, 2026-11-18: "a scheduled nudge WAKES its
 * agent through the host's one wake path, the same as mail"). Start a stopped agent for work that has arrived for it, under
 * the refusals a person's start has, each said by name and starting nothing: a hibernating workspace, safe mode (Tynn #386:
 * nothing starts by itself; a running agent is still reached), the workspace's agent cap. Mail, IssueWatch's push and a
 * scheduled nudge all come through here.
 */
export function hostAgentWake(p: HostWakePorts): (agentId: string) => Promise<HostWake> {
    const cwdFor = (record: AgentRecord): string => (record.workspaceId === OS_WORKSPACE ? p.osaDir : p.registry.workspace(record.workspaceId)?.path ?? p.osaDir);
    // The SAME refusal a person's start gets (workspace-ops-host.ts): an asleep workspace, the agent cap.
    const refusal = (record: AgentRecord): string | null => startRefusal({ registry: p.registry }, record, {
        running: placesTaken(p.registry.listAgents(), record, (id) => p.host.probe(id)?.running === true, p.starting ?? (() => false)),
        cap: agentCapFrom(p.settings.snapshotFor(record.workspaceId)),
    });
    return async (agentId) => {
        if (!p.registry.mailParticipantVisible(agentId)) return { ok: false, reason: 'its workspace is hibernating, so nothing is started' };
        const record = p.registry.find(agentId);
        if (!record) return { ok: false, reason: 'no such agent' };
        // Stopped by the person (Tynn #1771): what came for it waits until the person starts it.
        if (p.stoppedByPerson?.(record.id) === true && p.host.probe(record.id as AgentId)?.running !== true) return { ok: false, name: record.name, reason: STOPPED_BY_PERSON, stoppedByPerson: true };
        // Its provider stopped it twice in a row (Tynn #1804): nobody but the person brings it on.
        if (p.host.probe(record.id as AgentId)?.providerStop?.next === 'waits' || record.providerStop?.waits === true) return { ok: false, name: record.name, reason: WAITS_AFTER_STOPS };
        // SAFE MODE (Tynn #386): no stopped agent is started by itself. A running one (the person started it) is reached as ever.
        if (p.safeMode?.() === true && p.host.probe(record.id as AgentId)?.running !== true) {
            return { ok: false, name: record.name, reason: 'Genie is in safe mode, so nothing is started by itself' };
        }
        const started = await startForWork({ probe: (id) => p.host.probe(id), start: (r, cwd) => p.host.start(r, cwd), cwdFor, startRefusal: refusal }, record);
        if (!started.ok) return { ok: false, name: record.name, reason: started.reason };
        if (started.started || p.host.probe(record.id as AgentId)?.running === true) return { ok: true, started: started.started };
        return { ok: false, name: record.name, reason: 'it has a session that is not running' };
    };
}

export function wireHostMailWake(p: {
    readonly inbox: InboxStore;
    readonly host: SessionHost;
    /** Starts a session on what Tynn has for the agent (agent-start.ts, Tynn #1277). Absent = the session host's own start. */
    readonly startSession?: AgentStart;
    /** About to start: it holds a place under the workspace's limit too (Tynn #1277). */
    readonly starting?: (agentId: string) => boolean;
    readonly registry: HostRegistry;
    readonly settings: Pick<SettingsStore, 'snapshotFor'>;
    /** The OS agent's home: where it runs. */
    readonly osaDir: string;
    readonly log: (line: string) => void;
    /**
     * ISSUEWATCH'S QUEUE (P5c): a second source through this same wake — `push` starts a stopped agent, `next-turn` waits
     * for it to run. Absent = mail only.
     */
    readonly issueWatch?: IssueWatchQueue;
    /** SAFE MODE (Tynn #386): while on, no stopped agent is started for its mail or IssueWatch's push; the notice waits. */
    readonly safeMode?: () => boolean;
    /** The person stopped it (Tynn #1771): its mail waits until the person starts it. */
    readonly stoppedByPerson?: (agentId: string) => boolean;
    /** An update waits: nothing is started for mail, and who it came for is started after it (Tynn #1535). */
    readonly held?: HeldWakes;
}): () => void {
    const reminders = new ReminderBook();
    // The host's one wake (hostAgentWake): a refusal is said in the log, and the notice waits.
    const start = p.startSession;
    const hostWake = hostAgentWake(start ? { ...p, host: { probe: (id) => p.host.probe(id), start: (record, cwd) => start(record, cwd) } } : p);
    const wake = async (agentId: string): Promise<boolean> => {
        // One that was stopped because it was ready comes back by itself, and is told then.
        if (p.held && !p.host.endedForShutdown(agentId as AgentId) && p.held.keep(agentId)) return false;
        const woke = await hostWake(agentId);
        if (woke.ok) return true;
        if (woke.reason !== 'no such agent' && woke.reason !== 'it has a session that is not running') p.log(woke.name ? `a notice for ${woke.name} waits: ${woke.reason}` : `a notice waits: ${woke.reason}`);
        return false;
    };
    // Read meanwhile: nothing is left to start it for.
    p.held?.onWake((agentId) => { if (p.inbox.unread(agentId as AgentId).some((m) => !restsUntilWork(m.from)) || p.issueWatch?.waits?.(agentId) === true) void wake(agentId); });
    const offMail = wireInboxPush({
        inbox: p.inbox,
        host: p.host,
        agents: () => p.registry.listAgents().map((a) => a.id),
        reminders: ({ run }) => inboxNotices({
            agents: new Map(p.registry.listAgents().map((a) => [a.id as string, { name: a.name }])),
            unread: (id) => p.inbox.unread(id as AgentId),
            reminders,
            run,
            stoppedMail: (id) => p.host.stoppedMail?.(id as AgentId) ?? [],
        }),
        settled: (agentId, delivered) => reminders.settled(agentId, delivered),
        delivered: (agentId, mail) => {
            void p.inbox.markDelivered(agentId, mail.map((m) => m.id))
                .catch((error: unknown) => p.log(`a delivered mail receipt could not be saved: ${error instanceof Error ? error.message : String(error)}`));
        },
        refused: (agentId, mail, refusal) => {
            void p.inbox.recordDeliveryRefusal(agentId, mail.map((m) => m.id), refusal)
                .catch((error: unknown) => p.log(`a mail refusal receipt could not be saved: ${error instanceof Error ? error.message : String(error)}`));
        },
        wake,
        cumulative: true,
        ...appMailPushPorts({
            modeOf: (agentId) => p.registry.find(agentId)?.mode,
            // Its own app wake cap (Tynn #1053), read from its record each time: a change applies to its next turn.
            capOf: (agentId) => appWakeCapOf(p.registry.find(agentId)),
            now: () => Date.now(),
            schedule: (fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t); },
        }),
    });
    // ISSUEWATCH (P5c): its own queue, told through this same wake — the one start path, its refusals said by name.
    const offIssueWatch = p.issueWatch ? wireIssueWatchPush({ delivery: p.issueWatch, host: p.host, wake }) : () => {};
    return () => { offMail(); offIssueWatch(); };
}
