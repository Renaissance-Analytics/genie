import { withSkill } from '../core/agent-skill-switches.js';
import type { RenewTynnKeyAnswer } from '../core/tynn-key-state.js';
import type { SyncAnswer, SyncChoice, SyncedHere, SyncKey, WaitChoice } from '../core/agent-sync-state.js';
import { permissionDecisionFor } from '../core/agent-ops.js';
import { isOsAgent } from '../core/os-agent.js';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ArchiveOutlook } from '../core/agent-archive.js';
import { applyWhen, budgetDecision, deletePlan, KEY_HERE, STORED_HANDOFF, restartPlan, RESUME_AFTER_USER_RESTART, switchDriverDecision, type ApplyWhen, type BudgetDecision, type DeletePlan, type SwitchDecision } from '../core/agent-ops.js';
import { ACCOUNT_BACK, providerLogin } from '../core/provider-login.js';
import { ACP_PROVIDERS, isAcpProvider, type AcpProvider } from '../core/engine.js';
import { buildCarryOver, type CarryOver } from '../core/carry-over.js';
import type { StreamEvent } from '../core/stream-event.js';
import { withMcpServer } from '../core/agent-mcp.js';
import { APP_MCP_WORDS, parseAppMcpEntry, withAppMcp, withoutAppMcp, type AppMcpView, type AppSite } from '../core/app-mcp.js';
import { appWakeCapOf, parseAppWakeCap, type AppWakeCap } from '../core/app-inbox.js';
import type { AgentPermissions, AgentRecord } from '../core/identity.js';
import { repairedNotice, type ClaudeConfigRepair } from '../core/claude-config-repair.js';
import { switchedOffNotice, type CodexPutBack, type CodexSwitchOff } from '../core/codex-not-used.js';
import type { StartRefused } from '../core/start-refused.js';
import type { StartWhy } from '../core/start-why.js';
import { parseIssueWatchSetting, type IssueWatchSetting } from '../core/issue-watch.js';
import type { LiveSession } from '../core/roster.js';
import type { StopVerdict } from '../core/session.js';
import { stoppedFirst } from './agent-start.js';
import type { AgainTry } from './session-host.js';
import { switchTiming, type ModelChoices, type SessionModelState } from '../core/provider-models.js';
import { agentFiles, type Trashed } from './agent-files.js';
import { diagnoseAgent, type Diagnosis } from '../core/workspace-model.js';

/**
 * AGENT OPERATIONS IN THE APP (§6.2) — the main-process half over the pure plans in core/agent-ops.
 *
 * RESTART (`restartAgent(…, 'graceful')`) is THE ONE ACTION every Restart and Start control calls (genie#1238): it works
 * from every state and delivers what the agent is owed; `fresh` clears the thread on purpose. Delete is PREVIEWED
 * with its plan before it acts, and the cross-system opt-in travels in the same call. Switch provider
 * carries the conversation and keeps each provider's own session (Tynn story #380); it is the person's, never refused for
 * the persona, and refused before anything stops only for a provider not installed or not signed in (genie#1569). A budget is set and judged at once — unenforceable when the
 * provider reports no cost, said rather than silently never firing. Diagnose names a cause and the
 * repair that fits; a never-run agent is dormant, not a fault. Every port is injected; main.ts
 * passes the registry, the session host and the filesystem.
 */

export interface AgentOpsPorts {
    registry: {
        find(id: string): AgentRecord | null;
        forget(id: AgentRecord['id']): Promise<boolean>;
        clearThread(id: AgentRecord['id']): Promise<AgentRecord | null>;
        setProvider(id: AgentRecord['id'], provider: AcpProvider, options: { keepModel: boolean; carryOver?: CarryOver | null }): Promise<{ ok: true; record: AgentRecord } | { ok: false; reason: string }>;
        setBudget(id: AgentRecord['id'], usd: number | null): Promise<AgentRecord | null>;
        setAppWakeCap(id: AgentRecord['id'], cap: AppWakeCap): Promise<AgentRecord | null>;
        setMode(id: AgentRecord['id'], mode: AgentRecord['mode']): Promise<AgentRecord | null>;
        setAccessScope(id: AgentRecord['id'], scope: AgentRecord['accessScope']): Promise<AgentRecord | null>;
        setAccessAgents(id: AgentRecord['id'], ids: readonly string[] | null): Promise<AgentRecord | null>;
        setAutoApprove(id: AgentRecord['id'], autoApprove: boolean): Promise<AgentRecord | null>;
        setManageTabs(id: AgentRecord['id'], manageTabs: boolean): Promise<AgentRecord | null>;
        setDrivePages(id: AgentRecord['id'], drivePages: boolean): Promise<AgentRecord | null>;
        setMcpOff(id: AgentRecord['id'], mcpOff: readonly string[], mcpOn?: readonly string[]): Promise<AgentRecord | null>;
        setSkillsOff(id: AgentRecord['id'], skillsOff: readonly string[]): Promise<AgentRecord | null>;
        /** Its app MCP servers (Tynn #1033). */
        setAppMcp(id: AgentRecord['id'], change: (now: AgentRecord) => AgentRecord): Promise<AgentRecord | null>;
        /** What its workspace has off by default. Absent = a registry with no workspace defaults. */
        workspaceMcpOff?(workspaceId: string): readonly string[];
        /** `null` = none of its own. */
        setIssueWatch(id: AgentRecord['id'], setting: IssueWatchSetting | null): Promise<AgentRecord | null>;
        setPermissions(id: AgentRecord['id'], permissions: AgentPermissions): Promise<AgentRecord | null>;
        setModel(id: AgentRecord['id'], model: string | null): Promise<AgentRecord | null>;
    };
    /** The MCP servers its workspace's apps serve (Tynn #1033). Absent = this host runs no sites. */
    readonly appMcp?: { sites(workspaceId: string): readonly AppSite[]; look(record: AgentRecord): Promise<AppMcpView> } | undefined;
    host: {
        start(record: AgentRecord, cwd: string, how?: { readonly why?: StartWhy }): ({ ok: true } | StartRefused) | Promise<{ ok: true } | StartRefused>;
        /** `again`: whoever stops it starts it again, so an update that comes in between brings it back (Tynn #1542). */
        stop(id: AgentRecord['id'], how?: { readonly again: true }): boolean | Promise<boolean>;
        /** Taken right after such a stop; called when that try is over, with a start or without. */
        againTry?(id: AgentRecord['id']): AgainTry;
        /** Whether ending its run now cuts a turn that is to go on. Absent, or not answered: by the probe alone. */
        cutsTurn?(id: AgentRecord['id']): boolean | undefined;
        /**
         * How the last stop ended, once it has (`SessionHost.ended`): a restart starts only after it. REQUIRED: it was
         * optional, main.ts never passed it, and every restart inside Claude's stop grace was refused "still stopping".
         */
        ended(id: AgentRecord['id']): Promise<StopVerdict | null>;
        probe(id: AgentRecord['id']): LiveSession | null;
        /** The running agent's own models (`SessionHost.modelState`): `null` = not running, or its driver cannot say. */
        modelState?(id: AgentRecord['id']): Promise<SessionModelState> | null;
        /** Switch the running agent's model, no restart (`SessionHost.switchModel`): `null` = not running, or it cannot. */
        switchModel?(id: AgentRecord['id'], model: string): Promise<void> | null;
        /** Answer a parked shell question by the new tool setting (`SessionHost.settleParked`): `false` = none parked. */
        settleParked?(id: AgentRecord['id'], decision: 'allow' | 'deny'): boolean | Promise<boolean>;
        /**
         * WHAT A RESTART OWES (`SessionHost.deliverOwed`, genie#1238): every prompt of this agent's record that was never
         * delivered — the resume prompt of an interrupted turn, the person's drafts — handed to the new run, in the order
         * written, each once; `then`, when given, after them (the word to carry on, when the Restart cut a turn). Resolves
         * to how many were handed over. REQUIRED, as `ended` is: a port that forgot it would restart agents and quietly owe
         * them their work again.
         */
        deliverOwed(id: AgentRecord['id'], then?: { text: string; by: string; turn?: true }): Promise<number>;
        /** A deleted or unmounted agent: the host drops what its ledger last showed (`SessionHost.forgetShown`, Tynn #647). */
        forgetShown?(id: AgentRecord['id']): void | Promise<void>;
    };
    /**
     * WHY A START WOULD BE REFUSED (§6.1, main.ts's `startRefusal`): an asleep workspace, the agent cap — what Start
     * always obeyed, now that Start is the restart. `null` = it may start. Asked only for an agent that is not running.
     */
    startRefusal(record: AgentRecord): string | null;
    /** Each provider's model list, asked of its CLI once and kept (core/provider-models.ts `ProviderModelCache`). */
    models?: { get(provider: string, options?: { refresh?: boolean }): Promise<ModelChoices> };
    cwdFor(record: AgentRecord): string;
    workspacePathFor(record: AgentRecord): string | null;
    /**
     * The agent's recorded conversation (Genie's own ledger, core/thread-store.ts), oldest first: what a switch carries to the
     * new provider (Tynn story #380). Absent = nothing is carried.
     */
    history?(record: AgentRecord): Promise<readonly { readonly event: StreamEvent; readonly at: number | null }[]>;
    /** An agent's files, workspace-relative, to the workspace's .trash (agent-trash.ts, Tynn #1275): all of them or none. */
    toTrash(record: AgentRecord, rels: readonly string[]): Promise<Trashed>;
    /** A deleted agent is archived in Tynn for everyone (agent-archive.ts, Tynn #1275). Absent = only here. */
    archive?: {
        outlook(agentId: string): Promise<ArchiveOutlook>;
        /** Written down, before it leaves the list. Throws when it could not be. */
        begin(record: AgentRecord): Promise<{ done(): void; undo(): Promise<void> }>;
    };
    /** Where `path` really is on disk, symlinks followed (`fs.realpath`); `null` when nothing is there. */
    realPath(path: string): Promise<string | null>;
    /** Their Tynn keys on this computer are taken back (Tynn #1016). Throws when that could not be written down. Absent = none here. */
    leaveTynn?(ids: readonly string[]): Promise<LeftTynn | void>;
    /** Has it a Tynn key on this computer? Throws when that cannot be read. Absent = none here. */
    hasTynnKey?(id: string): Promise<boolean>;
    /**
     * Asking a running agent for a handoff before it is unmounted or deleted (Genie 1's AgentDeleteModal): the ask is a
     * prompt; `landedSince` is whether its `imDone` handoff arrived at or after `sinceMs`; the wait is bounded by `waitMs`.
     */
    handoff: {
        ask(id: AgentRecord['id'], text: string): boolean | Promise<boolean>;
        landedSince(id: AgentRecord['id'], sinceMs: number): boolean;
        now(): number;
        sleep(ms: number): Promise<void>;
        waitMs: number;
        pollMs: number;
    };
    /** Systems this agent is registered with beyond Genie (Tynn, …) — listed in the delete plan, kept unless opted in. */
    linkedSystems(record: AgentRecord): string[];
    providerInstalled(provider: string): boolean;
    /** Why a provider that is there does not run, or `null` (the health book). Absent = not measured here. */
    providerProblem?(provider: string): string | null;
    /** Measure it again when the last reading says it cannot run (Tynn #1229): it may have been installed since. */
    providerAgain?(provider: string): Promise<void>;
    signedIn(provider: string): boolean;
    /** A setting read at start changed: when it takes effect (`SettingApplier.requested`). Absent = the next start, said so. */
    applyOnStart?(id: AgentRecord['id']): ApplyWhen;
    /** A new Tynn key for this agent, for this machine's person (Tynn #1289): the click on its page, and nothing else. `revokeUnused`: the button that says it. */
    renewTynnKey?(record: AgentRecord, revokeUnused: boolean): Promise<RenewTynnKeyAnswer>;
    /** The choice between this machine's value of a setting and Tynn's (Tynn #1005, agent-sync-queue.ts). Absent = nothing is sent from here. */
    tynnSync?: {
        resolve(record: AgentRecord, key: SyncKey, choice: SyncChoice, seen: string, apply: (settings: SyncedHere) => Promise<SyncAnswer>): Promise<SyncAnswer>;
        /** The person's word on what somebody else changed (Tynn #1277); `token` names the line they read. */
        decide?(record: AgentRecord, choice: WaitChoice, token: string): Promise<SyncAnswer>;
        startAnew(): Promise<SyncAnswer>;
    };
    /** Write what an agent is for to its workspace's project.json. */
    setPurpose?(record: AgentRecord, purpose: string): Promise<SyncAnswer>;
    /** Claude Code's .claude.json of the account in use (Tynn #1226): the plan, or the repair once `agreed` to. Absent = refused. */
    repairClaudeConfig?(agreed: string | null): Promise<ClaudeConfigRepair>;
    /** One line of Genie's in the agent's chat. Absent = nothing is said there. */
    chatNotice?(id: AgentRecord['id'], words: string, switchedOff?: string): void;
    /** The damaged entry of its workspace's .codex/config.toml (Tynn #1246, codex-config-off.ts). Absent = refused. */
    codexEntries?: {
        switchOff(record: AgentRecord, agreed: string | null): Promise<CodexSwitchOff>;
        putBack(record: AgentRecord, id: string): Promise<CodexPutBack>;
    };
    /** The host's lifecycle log: a changed setting is one line (Tynn #1053). Absent = nothing is logged; it is never why a write fails. */
    log?(line: string): void;
}

type Refusal = { ok: false; reason: string };
const UNKNOWN: Refusal = { ok: false, reason: 'unknown agent' };

/**
 * RESTART — THE ONE ACTION (genie#1238; the owner, 2026-10-26: "We have so many restart buttons across so many views and
 * some of them don't even work at all"). The Agent view's Restart and Start, the Dashboard's, the chat's, the phone's,
 * Try again on a paused account, a sign-in, "Restart with this", a missing MCP server: all of them call this, with
 * `graceful`, and it works from every state —
 *
 * - running (idle or mid-turn): stopped, and started again on its conversation;
 * - Broken (a crash, a failed preparation): started again on its conversation. It used to be REFUSED here ("only a fresh
 *   restart reaches a wedged agent") — and Broken was the only state the header's and the Dashboard's Restart were drawn in;
 * - stopped, or its run ended: started on its conversation; never started: started on its first;
 * - an asleep workspace or a full agent cap refuses a start, by name, as Start always did (`startRefusal`).
 *
 * After a start that went ahead it DELIVERS WHAT IS OWED (`deliverOwed`): the resume prompt Genie wrote for an
 * interrupted turn and the person's undelivered drafts, in order, once (the owner's beta.45 agents: the resume prompt was
 * recorded `undelivered` and never sent). `fresh` is the separate, named operation that drops the conversation.
 */
/** What a restart reads and writes (Tynn #551): genie-host restarts a phone's agent with no window, over these alone. */
export interface AgentRestartPorts {
    readonly registry: Pick<AgentOpsPorts['registry'], 'find' | 'clearThread'>;
    readonly host: Pick<AgentOpsPorts['host'], 'start' | 'stop' | 'ended' | 'probe' | 'deliverOwed' | 'againTry' | 'cutsTurn'>;
    readonly startRefusal: AgentOpsPorts['startRefusal'];
    readonly cwdFor: AgentOpsPorts['cwdFor'];
}

export async function restartAgent(ports: AgentRestartPorts, agentId: string, kind: 'graceful' | 'fresh', why: StartWhy): Promise<{ ok: true; kind: 'graceful' } | { ok: true; kind: 'fresh'; discarded: string | null } | StartRefused> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const plan = restartPlan(kind, { threadId: record.threadId });
    if (!plan.ok) return plan;
    const before = ports.host.probe(record.id);
    // A turn this Restart is about to cut short: the agent is told so once it is back (Genie 1 told every relaunch).
    // A turn by Genie's own record (`inTurn`): `working` without a turn is what a session only STARTING read as (until
    // 2026-11-01), and a Restart pressed then cut nothing (measured: the second of two quick Restarts told the agent its turn was cut).
    // Not one the person was stopping: that is not to be gone on with (Tynn #1745).
    const cutsTurn = before?.running === true && before.inTurn === true && ports.host.cutsTurn?.(record.id) !== false;
    // A running agent is already counted in its workspace's cap and is plainly awake: only a START is asked.
    if (before?.running !== true) {
        const refused = ports.startRefusal(record);
        if (refused !== null) return { ok: false, reason: refused };
    }
    /*
     * STOP, THEN START — IN THAT ORDER (hosting plan 1.3). Both used to run in the same tick, so the new provider started
     * while the old one was still alive: two Claudes on one conversation. The new run starts only once the old one has
     * ended (its grace, its kill, a fresh reading); a stop that left processes running refuses the restart, naming them,
     * BEFORE a fresh restart discards the thread.
     */
    await ports.host.stop(record.id, { again: true });
    const again = ports.host.againTry?.(record.id);
    try {
        const verdict = await ports.host.ended(record.id);
        if (verdict && !verdict.verified && verdict.survivors.length > 0) {
            return { ok: false, reason: `${record.name}'s previous run did not end, so it was not started again: ${verdict.reason}` };
        }
        if (again?.wanted() === false) return { ok: false, reason: stoppedFirst(record.name) };
        if (plan.kind === 'graceful') {
            const started = await ports.host.start(record, ports.cwdFor(record), { why });
            if (!started.ok) return started;
            await ports.host.deliverOwed(record.id, cutsTurn ? { text: RESUME_AFTER_USER_RESTART, by: 'genie', turn: true } : undefined);
            return { ok: true, kind: 'graceful' };
        }
        /*
         * FRESH: THE CONVERSATION IS DROPPED ONLY BY A START THAT WENT AHEAD. The new run starts on the record with no thread;
         * the stored thread is cleared only once that start was taken. A refused start (a missing folder, a hold, leftovers)
         * leaves the conversation exactly as it was — it used to be cleared first, so a refused start lost it and started
         * nothing. Nothing can record the new run's thread before the clear: `onThreadId` fires from a provider update, never
         * inside `start()`, and `clearThread` changes the in-memory record before its first await — no await comes between.
         */
        const started = await ports.host.start({ ...record, threadId: null }, ports.cwdFor(record), { why });
        if (!started.ok) return started;
        const cleared = ports.registry.clearThread(record.id);
        return (await cleared) ? { ok: true, kind: 'fresh', discarded: plan.discards } : UNKNOWN;
    } finally { again?.over(); }
}

/**
 * CLAUDE CODE'S DAMAGED .claude.json (Tynn #1226), asked for from the card of an agent that could not start. The file is the
 * account's, not the agent's. The log has the agent and what was put, never the file's place or content.
 */
export async function repairClaudeConfigFor(ports: Pick<AgentOpsPorts, 'log' | 'repairClaudeConfig' | 'chatNotice'> & { registry: Pick<AgentOpsPorts['registry'], 'find'> }, agentId: string, agreed: string | null): Promise<ClaudeConfigRepair> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    if (record.provider !== 'claude') return { ok: false, reason: `${record.name} does not run on Claude Code.` };
    if (!ports.repairClaudeConfig) return { ok: false, reason: 'This Genie cannot repair it.' };
    const answer = await ports.repairClaudeConfig(agreed);
    if (answer.ok && answer.done && answer.put !== null) {
        ports.log?.(`claude config repaired agent=${record.id} put=${answer.put}`);
        // The card goes as the agent starts: what was done to the person's file stays readable in its chat.
        ports.chatNotice?.(record.id, repairedNotice(answer.put));
    }
    return answer;
}

/** The same of a Codex agent's: the damaged entry of its workspace's .codex/config.toml, off after a yes (Tynn #1246). One line in the chat for each, with its Put it back. */
export async function switchOffCodexEntryFor(ports: Pick<AgentOpsPorts, 'log' | 'codexEntries' | 'chatNotice'> & { registry: Pick<AgentOpsPorts['registry'], 'find'> }, agentId: string, agreed: string | null): Promise<CodexSwitchOff> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    if (record.provider !== 'codex') return { ok: false, reason: `${record.name} does not run on Codex.` };
    if (!ports.codexEntries) return { ok: false, reason: 'This Genie cannot do that.' };
    const answer = await ports.codexEntries.switchOff(record, agreed);
    if (answer.ok && answer.done) {
        for (const entry of answer.off) {
            ports.log?.(`codex entry switched off agent=${record.id} ${entry.setting ? 'setting' : 'server'}=${entry.name}`);
            ports.chatNotice?.(record.id, switchedOffNotice(entry, entry.file), entry.id);
        }
    }
    return answer;
}

/** Any agent of the workspace may be the one it is asked on: the file is theirs together. */
export async function putBackCodexEntryFor(ports: Pick<AgentOpsPorts, 'log' | 'codexEntries' | 'chatNotice'> & { registry: Pick<AgentOpsPorts['registry'], 'find'> }, agentId: string, id: string): Promise<CodexPutBack> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    if (!ports.codexEntries) return { ok: false, reason: 'This Genie cannot do that.' };
    const answer = await ports.codexEntries.putBack(record, id);
    if (answer.ok) {
        ports.log?.(`codex entry put back agent=${record.id}`);
        ports.chatNotice?.(record.id, answer.words);
    }
    return answer;
}

async function planFor(ports: AgentOpsPorts, record: AgentRecord, outcome: 'unmount' | 'delete', alsoRemoveFrom: readonly string[], leaveInTynn: boolean): Promise<{ ok: true; plan: DeletePlan } | Refusal> {
    let tynnKey: boolean, outlook: ArchiveOutlook = null;
    // What cannot be read cannot be given back either: said before anything is stopped.
    try { tynnKey = await ports.hasTynnKey?.(record.id) ?? false; } catch (error) { return { ok: false, reason: notLeft(record.name, error) }; }
    // Tynn's word on it is for the question: a delete goes on without it, and what is owed waits.
    if (outcome === 'delete') outlook = await ports.archive?.outlook(record.id).catch(() => 'no-answer' as const) ?? null;
    try {
        return { ok: true, plan: deletePlan({ outcome, agentName: record.name, personaDir: `.agents/${record.name}`, linkedSystems: ports.linkedSystems(record), alsoRemoveFrom, tynnKey, outlook, leaveInTynn }) };
    } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : String(error) };
    }
}

/** `candidate` strictly below `root` — not `root` itself, not beside it, not on another drive. */
function strictlyInside(root: string, candidate: string): boolean {
    const rel = relative(root, candidate);
    return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

/**
 * THE FOLDER A DELETE MAY TAKE AWAY (Genie 1's `resolveAgentDeletion`, main/agents/deletion.ts). It is moved to .trash whole, so
 * the persona folder must be strictly inside the workspace's `.agents/` — by its name (`..`, `.`, an empty name would
 * be the workspace or every agent's files) AND where it really is on disk (a symlinked folder is judged at its
 * target). Anything else is REFUSED before the agent is stopped or forgotten, so a refused delete has changed nothing.
 * Genie 1 quietly kept the files and deleted the record; here the person is told and can unmount instead. A folder
 * already gone is nothing to remove and no reason to refuse. `null` folder = no workspace: nothing on disk to remove.
 */
async function personaFolderToRemove(ports: AgentOpsPorts, record: AgentRecord): Promise<{ ok: true; folder: string | null } | Refusal> {
    const workspace = ports.workspacePathFor(record);
    if (!workspace) return { ok: true, folder: null };
    const agentsDir = join(workspace, '.agents');
    const folder = join(agentsDir, record.name);
    const refuse = (where: string): Refusal => ({ ok: false, reason: `${record.name}'s folder ${where} is not inside ${agentsDir}, so Genie will not delete it — unmount the agent instead, which removes no file` });
    if (!strictlyInside(resolve(agentsDir), resolve(folder))) return refuse(resolve(folder));
    const real = await ports.realPath(folder);
    if (real === null) return { ok: true, folder };
    const realAgentsDir = (await ports.realPath(agentsDir)) ?? resolve(agentsDir);
    if (!strictlyInside(realAgentsDir, real)) return refuse(`(really ${real})`);
    return { ok: true, folder };
}

/** What a delete WOULD do — shown before the person confirms. Touches nothing; a folder delete may not remove is refused here too. */
export async function previewDelete(ports: AgentOpsPorts, agentId: string, outcome: 'unmount' | 'delete', alsoRemoveFrom: readonly string[], leaveInTynn = false): Promise<{ ok: true; plan: DeletePlan } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    if (outcome === 'delete') {
        const folder = await personaFolderToRemove(ports, record);
        if (!folder.ok) return folder;
    }
    return planFor(ports, record, outcome, alsoRemoveFrom, leaveInTynn);
}

/** How the handoff ask went: `landed` in time, `missing` (asked, none in time), `not-running` (nobody to ask), `not-asked`. */
export type HandoffAsk = 'landed' | 'missing' | 'not-running' | 'not-asked';

const HANDOFF_BEFORE = (outcome: 'unmount' | 'delete') =>
    `You are about to be ${outcome === 'delete' ? 'deleted from this workspace' : 'unmounted from Genie'}: call imDone with a handoff now — what you were doing, what is unfinished, what the next run picks up. You will be stopped shortly.`;

/**
 * ASK FOR A HANDOFF FIRST (Genie 1's AgentDeleteModal; the owner, 2026-10-21: "I need to be able to purge an agent from
 * a workspace or detach it"). A running agent is asked to `imDone` with a handoff and given a BOUNDED wait — the
 * hibernate flow's ask (workspace-ops-host) for one agent. It never blocks the delete: no note in time is `missing`.
 */
async function askForHandoff(ports: AgentOpsPorts, record: AgentRecord, outcome: 'unmount' | 'delete'): Promise<HandoffAsk> {
    if (ports.host.probe(record.id)?.running !== true) return 'not-running';
    const since = ports.handoff.now();
    if (!(await ports.handoff.ask(record.id, HANDOFF_BEFORE(outcome)))) return 'missing';
    const deadline = since + ports.handoff.waitMs;
    while (!ports.handoff.landedSince(record.id, since)) {
        if (ports.handoff.now() >= deadline) return 'missing';
        await ports.handoff.sleep(ports.handoff.pollMs);
    }
    return 'landed';
}

/** Agents were taken off this computer: `done` once they are off its list (agent-tynn-prep.ts `leave`, Tynn #1016). */
export interface LeftTynn { done(): void }
export const notLeft = (name: string, error: unknown, keys = 'its Tynn key is'): string => `${name} stays here: Genie could not write down that ${keys} to be taken back. ${error instanceof Error ? error.message : String(error)}`;

/** Why a stopped agent cannot leave yet: something of it still runs. It then stays listed, and keeps its key. */
export async function stillRunning(host: Pick<AgentOpsPorts['host'], 'ended'>, record: Pick<AgentRecord, 'id' | 'name'>): Promise<string | null> {
    const verdict = await host.ended(record.id);
    return verdict && !verdict.verified && verdict.survivors.length > 0 ? `${record.name} did not stop, so it stays here: ${verdict.reason}` : null;
}

/**
 * UNMOUNT AND DELETE. An unmount takes the agent off this computer. A delete moves its files to the workspace's .trash first: when
 * that fails (a file in use on Windows) nothing is deleted or archived, and the person reads why. Then what Tynn is owed is written
 * down, its key here and its archive for everyone (Tynn #1275), and only then it leaves the list.
 * `leaveInTynn`: whoever asks may not use the owner's Tynn (core/owners-tynn.ts), so a delete archives nothing there; an agent that
 * is in Tynn leaves as by an unmount, with its files where they are, and the owner can mount it again.
 */
export async function deleteAgent(ports: AgentOpsPorts, agentId: string, asked: 'unmount' | 'delete', alsoRemoveFrom: readonly string[], options: { handoff?: boolean; leaveInTynn?: boolean } = {}): Promise<{ ok: true; plan: DeletePlan; handoff: HandoffAsk } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const planned = await planFor(ports, record, asked, alsoRemoveFrom, options.leaveInTynn === true);
    if (!planned.ok) return planned;
    const outcome = planned.plan.inTynn ? 'unmount' : asked;
    // Checked BEFORE the stop: a refused delete leaves the agent running and registered, exactly as it was.
    const folder = outcome === 'delete' ? await personaFolderToRemove(ports, record) : ({ ok: true, folder: null } as const);
    if (!folder.ok) return folder;
    const handoff = options.handoff === true ? await askForHandoff(ports, record, outcome) : 'not-asked';
    ports.host.stop(record.id);
    const alive = await stillRunning(ports.host, record);
    if (alive !== null) return { ok: false, reason: alive };
    // A handoff asked for and written is the one thing a delete keeps: Genie 1's "that note survives even though its
    // .agents/ files do not". Without a fresh one, an old note goes with the agent as before.
    const keepNote = handoff === 'landed';
    const trashed: Trashed = outcome === 'delete' && folder.folder !== null
        ? await ports.toTrash(record, agentFiles(record.name).slice(0, keepNote ? 1 : undefined))
        : { ok: true, undo: async () => {} };
    if (!trashed.ok) return { ok: false, reason: `${record.name} is stopped but was not deleted. ${trashed.reason}` };
    /** It stays after all: its files are put back where they were. */
    const stays = async (reason: string): Promise<Refusal> => {
        try { await trashed.undo(); return { ok: false, reason }; }
        catch (error) { return { ok: false, reason: `${reason} Its files are in the workspace’s .trash: ${error instanceof Error ? error.message : String(error)}` }; }
    };
    let archived: { done(): void; undo(): Promise<void> } | undefined;
    try { if (outcome === 'delete' && options.leaveInTynn !== true) archived = await ports.archive?.begin(record); }
    catch (error) { return stays(`${record.name} stays here: Genie could not write down that it is to be archived in Tynn. ${error instanceof Error ? error.message : String(error)}`); }
    // Its Tynn key here is owed before it is off the list (Tynn #1016): a crash between the two loses neither.
    let left: LeftTynn | void;
    try { left = await ports.leaveTynn?.([record.id]); }
    catch (error) { await archived?.undo().catch(() => {}); return stays(notLeft(record.name, error)); }
    try { await ports.registry.forget(record.id); }
    catch (error) {
        // Off the list already, and only something after that failed: it is gone, as asked.
        if (ports.registry.find(record.id)) {
            await archived?.undo().catch(() => {});
            // Its key is owed to Tynn by now and is taken back; an agent on the list gets another one when it starts.
            left?.done();
            const key = left && planned.plan.removes.includes(KEY_HERE) ? ' Its Tynn key here is taken back, and it gets a new one at its next start.' : '';
            return stays(`${record.name} stays here: Genie could not take it off this computer’s list. ${error instanceof Error ? error.message : String(error)}${key}`);
        }
    }
    // Its key first: Tynn then lists none of this computer's among those that still work.
    left?.done(); archived?.done();
    // Nothing of it stands in for its history again (Tynn #647): the host drops what its ledger last showed.
    await ports.host.forgetShown?.(record.id);
    const plan = keepNote && outcome === 'delete'
        ? { ...planned.plan, removes: planned.plan.removes.filter((r) => r !== STORED_HANDOFF), keeps: [...planned.plan.keeps, 'its stored handoff'] }
        : planned.plan;
    return { ok: true, plan, handoff };
}

export async function switchDriver(ports: AgentOpsPorts, agentId: string, to: string): Promise<SwitchDecision> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    if (!isAcpProvider(to)) return { ok: false, reason: `Genie cannot run a "${to}" agent; the providers it knows are ${ACP_PROVIDERS.join(', ')}` };
    // The persona is not read at all: AGENT.md names no provider, and nothing in it refuses a switch (Tynn story #380); its
    // config is project.json's (Tynn #694), and the name the carry-over uses is the agent's own.
    const decision = switchDriverDecision(record.provider, to);
    if (!decision.ok || decision.noop) return decision;
    // Refused BEFORE anything is stopped: a provider that cannot run here would leave the agent on nothing.
    const name = providerLogin(to)?.name ?? to;
    await ports.providerAgain?.(to);
    const problem = ports.providerInstalled(to) ? null : ports.providerProblem?.(to) ?? null;
    if (problem !== null) return { ok: false, reason: `${problem}. So ${record.name} cannot switch to it: repair ${name} in Settings, Toolchain, then switch again.` };
    if (!ports.providerInstalled(to)) return { ok: false, reason: `${name} is not installed on this machine, so ${record.name} cannot switch to it. Install it, then switch again.` };
    if (!ports.signedIn(to)) return { ok: false, reason: `${name} is not signed in on this machine, so ${record.name} cannot switch to it. Log in to ${name}, then switch again.` };
    /*
     * THE AGENT GOES, ITS CONVERSATION WITH IT (Tynn story #380; the owner: "I should be able to switch providers and models
     * without losing context"). A provider's native session is its own — a Claude session id means nothing to Codex — so
     * the registry PARKS the old one (resumed on switching back) and the new provider's first prompt carries the
     * conversation from Genie's ledger: only what happened since the agent last left `to`, when it ran there before. The
     * model carries only when the NEW provider's own list has it; a provider that cannot say gets its default.
     */
    const keepModel = record.model !== undefined && (await providerLists(ports, to, record.model));
    ports.host.stop(record.id);
    // Answered once the old provider has ended: its last rows are in the ledger the carry-over is built from.
    await ports.host.ended(record.id);
    const left = record.leftAt?.[to];
    const since = left !== undefined ? Date.parse(left) : null;
    const rows = ports.history ? await ports.history(record).catch(() => []) : [];
    const carryOver = buildCarryOver({ from: record.provider, to, agentName: record.name, rows, plan: record.plan ?? [], since: since !== null && Number.isFinite(since) ? since : null });
    const switched = await ports.registry.setProvider(record.id, to, { keepModel, carryOver });
    if (!switched.ok) return switched;
    return {
        ...decision,
        carried: carryOver ? { turns: carryOver.turns, of: carryOver.of, plan: carryOver.plan } : null,
        left: record.threadId,
        droppedModel: record.model !== undefined && !keepModel ? record.model : null,
    };
}

/** Whether `provider`'s own model list (asked of its CLI) names `model`. No list, or no way to ask, is `false`. */
async function providerLists(ports: AgentOpsPorts, provider: string, model: string): Promise<boolean> {
    if (!ports.models) return false;
    try {
        const choices = await ports.models.get(provider);
        return choices.ok && choices.models.some((m) => m.modelId === model);
    } catch {
        return false;
    }
}

export async function setBudget(ports: AgentOpsPorts, agentId: string, dailyLimitUsd: number | null): Promise<{ ok: true; record: AgentRecord; decision: BudgetDecision } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const updated = await ports.registry.setBudget(record.id, dailyLimitUsd);
    if (!updated) return UNKNOWN;
    const session = ports.host.probe(record.id);
    // No provider reports a cost over ACP today, so a dollar budget is UNENFORCEABLE — said, not silent.
    const decision = budgetDecision({ dailyLimitUsd, spentTodayUsd: 0, turnInFlight: session?.turnState === 'working', costReported: false, agentName: record.name });
    return { ok: true, record: updated, decision };
}

/**
 * THE APP WAKE CAP (Tynn #1053): how many turns an hour an app's mail may give this agent, or no limit. Checked before
 * it is kept — a whole number of 1 or more, or the word `unlimited` — and refused in words otherwise. Every change is one
 * lifecycle line: the agent's id, the old value and the new one, never anything of its mail. A value equal to the one in
 * force changes nothing, so an agent nobody set stays without the field. Applies to its next turn; nothing restarts.
 */
export async function setAppWakeCap(ports: AgentOpsPorts, agentId: string, value: unknown): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const parsed = parseAppWakeCap(value);
    if (!parsed.ok) return parsed;
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const before = appWakeCapOf(record);
    if (before === parsed.cap) return { ok: true, record };
    const updated = await ports.registry.setAppWakeCap(record.id, parsed.cap);
    if (!updated) return UNKNOWN;
    ports.log?.(`agent setting agent=${record.id} appWakeCap old=${before} new=${parsed.cap}`);
    return { ok: true, record: updated };
}

/** Mode is wording for the agent, not a permission boundary (§6.2). */
export async function setMode(ports: AgentOpsPorts, agentId: string, mode: AgentRecord['mode']): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const updated = await ports.registry.setMode(record.id, mode);
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

/**
 * What a CLAUDE agent may do: all tools, ask the person before shell commands, or edits only (shell refused).
 * Codex asks in the chat for each approval, so it has no such setting.
 *
 * LIVE, NOTHING RESTARTS (genie#1188): each shell call's question is answered from the setting at that moment
 * (session-host `claudeOptionsFor`), so saving it is enough. A shell command already parked on the person is answered
 * by the new setting at once — all tools → allowed, edits only → refused; ask leaves it waiting for the person.
 */
export async function setPermissions(ports: AgentOpsPorts, agentId: string, permissions: AgentPermissions): Promise<{ ok: true; record: AgentRecord; apply: ApplyWhen } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    if (record.provider !== 'claude') return { ok: false, reason: `${record.name} runs on ${record.provider}; Codex asks in the chat for each approval, so it has no tool setting` };
    // Read before it is saved: saving it is what ends the run.
    const running = ports.host?.probe?.(record.id), restarts = permissions !== 'all' && running?.running === true && running.asksNothing === true;
    const updated = await ports.registry.setPermissions(record.id, permissions);
    if (!updated) return UNKNOWN;
    const decision = permissionDecisionFor(permissions);
    if (decision !== 'ask') ports.host?.settleParked?.(record.id, decision);
    return { ok: true, record: updated, apply: { when: 'live', ...(restarts ? { restarts: true as const } : {}) } };
}

/**
 * The model an agent's provider starts with — any provider; `null` clears it (back to the provider's default). Which
 * names a provider accepts is the provider's call: Genie refuses only what cannot be a model name — empty, or a
 * leading `-` that would read as a flag on the command line.
 *
 * A RUNNING agent is switched where it runs (prism-acp 0.22 `setModel`): no restart, same conversation — Claude's CLI
 * at once, Codex from its next turn. Back to the default switches it to the entry the provider marks default. A
 * provider that refuses the model is said in its words and the choice is NOT kept: the next start would only be refused
 * again. Where nothing can switch live (not running, a driver without setModel) the choice is kept and applies the old
 * way (`applyOnStart`: a restart on the same conversation when that costs nothing, else the next start).
 */
export async function setModel(ports: AgentOpsPorts, agentId: string, model: string | null): Promise<{ ok: true; record: AgentRecord; apply: ApplyWhen } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const name = model === null ? null : model.trim();
    if (name !== null && name.length === 0) return { ok: false, reason: 'a model needs a name — choose the default to clear it' };
    if (name !== null && name.startsWith('-')) return { ok: false, reason: `"${name}" is not a model name — it would read as a command-line flag` };
    const target = name ?? (await defaultModelOf(ports, record));
    const switching = target === null ? null : ports.host.switchModel?.(record.id, target) ?? null;
    if (switching) {
        try {
            await switching;
        } catch (error) {
            return { ok: false, reason: `${record.name}'s provider would not switch to "${target}": ${error instanceof Error ? error.message : String(error)}` };
        }
        const switched = await ports.registry.setModel(record.id, name);
        return switched ? { ok: true, record: switched, apply: { when: 'switched', timing: switchTiming(record.provider) } } : UNKNOWN;
    }
    const updated = await ports.registry.setModel(record.id, name);
    return updated ? { ok: true, record: updated, apply: ports.applyOnStart?.(record.id) ?? { when: 'next-start' } } : UNKNOWN;
}

/** The running session's DEFAULT entry, for "back to the default" on a live switch; `null` when it cannot say. */
async function defaultModelOf(ports: AgentOpsPorts, record: AgentRecord): Promise<string | null> {
    const live = ports.host.modelState?.(record.id) ?? null;
    if (!live) return null;
    try {
        return (await live).availableModels.find((m) => m.isDefault === true)?.modelId ?? null;
    } catch {
        return null;
    }
}

/**
 * THE MODELS AN AGENT CAN BE GIVEN — the provider's own list (the owner, 2026-10-21: "make sure that the model selection
 * for agents is using actual available options from the providers"). A running agent's session answers for itself
 * (`modelState`: no extra process, and `current` is the model it runs on); otherwise, or when it cannot say, the
 * provider's CLI is asked once and kept (`refresh` asks again).
 */
export async function listModels(ports: AgentOpsPorts, agentId: string, refresh = false): Promise<ModelChoices | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    // THE PROVIDER'S LIST, RUNNING OR NOT (Tynn #608; the owner: the list would not refresh while the agent ran). A running
    // session's own state is fixed at its start, so it says only which model is in use, and is the list only when the
    // provider cannot be asked now, with why.
    const live = ports.host.modelState?.(record.id) ?? null;
    const session = live ? await live.then((s) => s, () => null) : null;
    const asked = ports.models ? await ports.models.get(record.provider, { refresh }) : null;
    if (asked?.ok) return session ? { ...asked, inUse: session.currentModelId } : asked;
    if (session && session.availableModels.length > 0) {
        const why = asked && !asked.ok ? asked.reason : 'this Genie cannot ask a provider for its models';
        return { ok: true, provider: record.provider, source: 'session', models: session.availableModels, current: session.currentModelId, note: `Couldn’t ask ${record.provider} for its models now (${why}): this is the list the running session started with.` };
    }
    return asked ?? { ok: false, provider: record.provider, reason: 'this Genie cannot ask a provider for its models' };
}

/**
 * APPLYING A START-TIME SETTING TO A RUNNING AGENT (`applyWhen` in core/agent-ops). `requested` restarts at once when
 * that costs nothing, and otherwise remembers the agent; `changed` — called on every change to the agent's session —
 * restarts it the first time it is free. One restart per request, however many changes follow: the pending entry is
 * dropped BEFORE the restart, so the restart's own events find nothing to do.
 *
 * The restart is graceful (the same conversation); an agent that has never been prompted has no conversation to lose,
 * so a plain stop and start is the same thing.
 */
export class SettingApplier {
    readonly #ports: AgentOpsPorts;
    readonly #shellsRunning: (id: AgentRecord['id']) => number;
    readonly #pending = new Set<AgentRecord['id']>();

    constructor(ports: AgentOpsPorts, shellsRunning: (id: AgentRecord['id']) => number) {
        this.#ports = ports;
        this.#shellsRunning = shellsRunning;
    }

    requested(id: AgentRecord['id']): ApplyWhen {
        const decision = this.#decide(id);
        if (decision.when === 'now') {
            this.#pending.delete(id);
            void this.#restart(id);
        } else if (decision.when === 'next-start') {
            this.#pending.delete(id);
        } else {
            this.#pending.add(id);
        }
        return decision;
    }

    changed(id: AgentRecord['id']): void {
        if (!this.#pending.has(id)) return;
        const decision = this.#decide(id);
        if (decision.when === 'next-start') { this.#pending.delete(id); return; }
        if (decision.when !== 'now') return;
        this.#pending.delete(id);
        void this.#restart(id);
    }

    /** Waiting to apply — for the view to say so. */
    pending(id: AgentRecord['id']): boolean {
        return this.#pending.has(id);
    }

    #decide(id: AgentRecord['id']): ApplyWhen {
        return applyWhen(this.#ports.host.probe(id), this.#shellsRunning(id));
    }

    async #restart(id: AgentRecord['id']): Promise<void> {
        const record = this.#ports.registry.find(id);
        if (!record) return;
        await restartAgent(this.#ports, record.id, record.threadId === null ? 'fresh' : 'graceful', 'settings');
    }
}

/** The agent's own half of who may message it (§6.4). */
/** Autonomous or asked (Tynn #801): applies to its NEXT gated action — nothing restarts. */
export async function setAutoApprove(ports: AgentOpsPorts, agentId: string, autoApprove: boolean): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const updated = await ports.registry.setAutoApprove(record.id, autoApprove);
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

/** May manage the workspace's tabs (beta.35 item 36): the tool is in or out of its next tools/list — nothing restarts. */
export async function setManageTabs(ports: AgentOpsPorts, agentId: string, manageTabs: boolean): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const updated = await ports.registry.setManageTabs(record.id, manageTabs);
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

/**
 * ONE MCP SERVER ON OR OFF FOR ONE AGENT (Tynn #628). Kept on its record; its provider is told at the agent's next session
 * start (session-host.ts mcpPolicyOptions), so nothing restarts here. Genie's own server is refused in words.
 */
export async function setMcpServer(ports: AgentOpsPorts, agentId: string, name: unknown, on: unknown): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    // Against its workspace's default: a choice equal to it is not kept, so the agent inherits (core/agent-mcp.ts).
    const changed = withMcpServer(record, name, on, ports.registry.workspaceMcpOff?.(record.workspaceId) ?? []);
    if (!changed.ok) return changed;
    const updated = await ports.registry.setMcpOff(record.id, changed.record.mcpOff ?? [], changed.record.mcpOn ?? []);
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

const NO_APPS = 'This Genie runs no sites, so there is no app to take an MCP server from.';

/** What the apps of its workspace serve now, and how the ones it has are (Tynn #1033). */
export async function lookAppMcp(ports: AgentOpsPorts, agentId: string): Promise<AppMcpView | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    return ports.appMcp ? ports.appMcp.look(record) : { ok: false, reason: NO_APPS };
}

/**
 * ONE APP'S MCP SERVER GIVEN TO ONE AGENT OR TAKEN AWAY (Tynn #1033; core/app-mcp.ts): the person's own change in its settings, and
 * the default agent's once it may (`agentMcp`). Checked here against the record as it is now, whoever asked. Its next session is
 * handed it; nothing restarts here.
 */
export async function setAppMcp(ports: AgentOpsPorts, agentId: string, change: unknown): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    if (!ports.appMcp) return { ok: false, reason: NO_APPS };
    const asked = (change !== null && typeof change === 'object' ? change : {}) as Record<string, unknown>;
    let make: (now: AgentRecord) => { ok: true; record: AgentRecord } | Refusal;
    if ('add' in asked) {
        const sites = ports.appMcp.sites(record.workspaceId);
        // Read again on the record as it is then: a name that Genie chose is free there too.
        make = (now) => { const parsed = parseAppMcpEntry(asked['add'], sites, now); return parsed.ok ? withAppMcp(now, parsed.entry) : parsed; };
    } else if ('remove' in asked) make = (now) => withoutAppMcp(now, asked['remove']);
    else return { ok: false, reason: APP_MCP_WORDS.change };
    const next = make(record);
    if (!next.ok) return next;
    const updated = await ports.registry.setAppMcp(record.id, (now) => { const made = make(now); return made.ok ? made.record : now; });
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

/**
 * ONE SKILL ON OR OFF FOR ONE AGENT (Tynn #1114). Kept on its record; its provider is told at the agent's next session
 * start (session-host.ts realDriverFor, core/agent-skill-switches.ts skillPolicyOptions), so nothing restarts here.
 */
export async function setSkill(ports: AgentOpsPorts, agentId: string, name: unknown, on: unknown): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const changed = withSkill({}, name, on);
    if (!changed.ok) return changed;
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const next = withSkill(record, name, on);
    if (!next.ok) return next;
    const updated = await ports.registry.setSkillsOff(record.id, next.record.skillsOff);
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

/** May drive pages (browser rebuild step 7): the page tool is in or out of its next tools/list — nothing restarts. */
export async function setDrivePages(ports: AgentOpsPorts, agentId: string, drivePages: boolean): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const updated = await ports.registry.setDrivePages(record.id, drivePages);
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

/**
 * What the agent hears from IssueWatch (Tynn #806): checked before it is kept — a delivery Genie knows and kinds it
 * knows — and refused with the reason otherwise. Applies to the next thing IssueWatch has to say; nothing restarts.
 */
export async function setIssueWatch(ports: AgentOpsPorts, agentId: string, raw: unknown): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const setting = parseIssueWatchSetting(raw);
    if (typeof setting === 'string') return { ok: false, reason: setting };
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const updated = await ports.registry.setIssueWatch(record.id, setting);
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

/** "Make a new key" on the agent's page (Tynn #1289). */
export async function renewTynnKey(ports: AgentOpsPorts, agentId: string, revokeUnused = false): Promise<RenewTynnKeyAnswer> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    if (!ports.renewTynnKey) return { ok: false, reason: 'This Genie makes no Tynn keys for its agents.' };
    const answer = await ports.renewTynnKey(record, revokeUnused);
    // The asker may be on another machine: only this crosses, never the key.
    return answer.ok ? { ok: true, made: answer.made } : { ok: false, reason: answer.reason, ...(answer.state ? { state: answer.state } : {}) };
}

/**
 * TWO PEOPLE CHOSE DIFFERENTLY, AND THE PERSON SAYS WHICH (Tynn #1005): the buttons on the agent's page. What is taken from Tynn
 * goes through the same doors as the agent's own settings, so a provider that is not set up here refuses with its reason.
 * `anew`: Genie's list could not be read, and is begun again.
 */
export async function settleTynnSync(ports: AgentOpsPorts, agentId: string, choice: SyncChoice | WaitChoice | 'anew', key: SyncKey | null, seen: string): Promise<SyncAnswer> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    if (!ports.tynnSync) return { ok: false, reason: 'This Genie sends no agent settings to Tynn.' };
    if (choice === 'anew') return ports.tynnSync.startAnew();
    if (choice === 'allow' || choice === 'keep') return ports.tynnSync.decide?.(record, choice, seen) ?? { ok: false, reason: 'This Genie takes no agent settings from Tynn.' };
    if (key === null) return { ok: false, reason: 'Say which setting.' };
    return ports.tynnSync.resolve(record, key, choice, seen, (settings) => putSettings(ports, record.id, settings));
}

/** Settings put on an agent one after another; the first that is refused ends it, with its reason. */
export async function putSettings(ports: AgentOpsPorts, agentId: AgentRecord['id'], put: SyncedHere): Promise<SyncAnswer> {
    const steps: Array<() => Promise<{ ok: boolean; reason?: string }>> = [];
    const kept = async (written: Promise<AgentRecord | null>) => ((await written) ? { ok: true } : UNKNOWN);
    if (put.provider !== undefined) steps.push(() => switchDriver(ports, agentId, put.provider!));
    if (put.model !== undefined) steps.push(() => setModel(ports, agentId, put.model!));
    if (put.permissions !== undefined) steps.push(() => setPermissions(ports, agentId, put.permissions!));
    if (put.mode !== undefined) steps.push(async () => (put.mode === 'automated' || put.mode === 'manual' ? setMode(ports, agentId, put.mode) : { ok: false, reason: 'This Genie does not know that mode.' }));
    if (put.autoApprove !== undefined) steps.push(() => setAutoApprove(ports, agentId, put.autoApprove!));
    if (put.accessScope !== undefined) steps.push(() => setAccessScope(ports, agentId, put.accessScope!));
    if (put.skillsOff !== undefined) steps.push(() => kept(ports.registry.setSkillsOff(agentId, put.skillsOff!)));
    // One this machine has switched on against its workspace is off now, as Tynn has it.
    if (put.mcpOff !== undefined) steps.push(() => kept(ports.registry.setMcpOff(agentId, put.mcpOff!, (ports.registry.find(agentId)?.mcpOn ?? []).filter((name) => !put.mcpOff!.includes(name)))));
    if (put.issueWatch !== undefined) steps.push(() => (put.issueWatch === null ? kept(ports.registry.setIssueWatch(agentId, null)) : setIssueWatch(ports, agentId, put.issueWatch)));
    if (put.purpose !== undefined) steps.push(async () => { const record = ports.registry.find(agentId); return record && ports.setPurpose ? ports.setPurpose(record, put.purpose!) : UNKNOWN; });
    if (steps.length === 0) return { ok: false, reason: 'This Genie does not know that value.' };
    for (const step of steps) {
        const done = await step();
        if (!done.ok) return { ok: false, reason: done.reason ?? 'It was not changed.' };
    }
    return { ok: true };
}

export async function setAccessScope(ports: AgentOpsPorts, agentId: string, scope: AgentRecord['accessScope']): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    const updated = await ports.registry.setAccessScope(record.id, scope);
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

/** Chosen agents who may message this one (Tynn #526); `null` = none chosen, the choice off. */
export async function setAccessAgents(ports: AgentOpsPorts, agentId: string, ids: readonly string[] | null): Promise<{ ok: true; record: AgentRecord } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    let list: string[] | null = null;
    if (ids !== null) {
        list = [];
        for (const id of ids) {
            if (list.includes(id)) continue;
            if (id === record.id) return { ok: false, reason: `${record.name} always reaches itself; it is not one of its chosen agents` };
            const chosen = ports.registry.find(id);
            // One already on the list stays though it cannot be found now: a hibernated agent keeps its place.
            if (!chosen) {
                if (record.accessAgents?.includes(id)) { list.push(id); continue; }
                return { ok: false, reason: `no agent ${id} on this workstation` };
            }
            // genie@system reaches every agent already: nothing to choose.
            if (isOsAgent(chosen)) continue;
            list.push(id);
        }
    }
    const updated = await ports.registry.setAccessAgents(record.id, list);
    return updated ? { ok: true, record: updated } : UNKNOWN;
}

export async function diagnose(ports: AgentOpsPorts, agentId: string): Promise<{ ok: true; diagnosis: Diagnosis } | Refusal> {
    const record = ports.registry.find(agentId);
    if (!record) return UNKNOWN;
    await ports.providerAgain?.(record.provider);
    const probe = ports.host.probe(record.id);
    const session: Parameters<typeof diagnoseAgent>[0]['session'] =
        probe === null ? null
        : probe.failure !== null || probe.turnState === 'failed' ? { state: 'crashed', exitCode: null }
        : probe.turnState === 'unknown' ? { state: 'starting', sinceMs: probe.startedAt === null ? 0 : Date.now() - probe.startedAt }
        : { state: 'running' };
    return {
        ok: true,
        diagnosis: diagnoseAgent({
            threadId: record.threadId,
            lastUsedAt: record.lastUsedAt,
            session,
            providerInstalled: ports.providerInstalled(record.provider),
            providerProblem: ports.providerProblem?.(record.provider),
            signedIn: ports.signedIn(record.provider),
            provider: record.provider,
        }),
    };
}

/**
 * TRY AGAIN, for a login whose account the provider paused (core/account-pause.ts): every agent it stopped comes back, and
 * each one that does is told its account is back. One code for window main and genie-host (Tynn #898 step 2d-4a).
 */
export async function retryPausedAgents(ports: { paused(provider: string): readonly string[]; restart(agentId: string, why: 'account-back'): Promise<{ ok: boolean }>; prompt(agentId: string, text: string): void; touch(): void }, provider: string): Promise<void> {
    await Promise.all(ports.paused(provider).map(async (id) => {
        try {
            if ((await ports.restart(id, 'account-back')).ok) ports.prompt(id, ACCOUNT_BACK);
        } finally { ports.touch(); }
    }));
}
