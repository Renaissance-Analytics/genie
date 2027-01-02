import { randomBytes } from 'node:crypto';
import { OS_AGENT_NAME } from './os-agent.js';
import type { AppMcpEntry } from './app-mcp.js';
import { isAcpProvider, type AcpProvider } from './engine.js';
import type { IssueWatchSetting } from './issue-watch.js';
import type { CarryOver } from './carry-over.js';
import type { ProviderStopRecord } from './provider-stops.js';
import type { McpLeftOut } from './codex-not-used.js';

/**
 * ONE ID, MINTED ONCE, USED BY EVERY SUBSYSTEM.
 *
 * Session store, mail, roster, capacity accounting, UI lookup, persistence, file
 * attribution — all of them key off this and nothing derives a second.
 *
 * ## Why this file exists at all
 *
 * The previous build split the identity: one id was written and a different one read. That
 * is the whole reason its Conversation tab was unreachable for four releases. The failure
 * mode is the expensive kind — **nothing throws**. The writer succeeds, the reader succeeds,
 * and the UI renders a correct, empty session forever while every surface downstream gets
 * blamed first.
 *
 * The branded type makes a raw string unusable as an id by accident, so the only way to get
 * one is to mint it or to read one that was minted.
 */
declare const AgentIdBrand: unique symbol;

export type AgentId = string & { readonly [AgentIdBrand]: true };

/**
 * What a CLAUDE agent may do. Read when its session starts; absent = `all`.
 * - `all` — every tool runs without asking (`--permission-mode bypassPermissions`);
 * - `ask` — every tool runs, but a SHELL command (`Bash`) waits for the person's answer in the chat first, and runs
 *   only on an explicit allow once (prism-acp's `permissionPrompts`, raised as `onRequestPermission`);
 * - `edits` — file edits go through; shell commands are refused (`--permission-mode acceptEdits`).
 */
export type AgentPermissions = 'all' | 'edits' | 'ask';

export function mintAgentId(): AgentId {
    return `agent_${randomBytes(16).toString('hex')}` as AgentId;
}

/** Narrow a stored string back to an id. Rejects anything this module did not mint. */
export function asAgentId(value: string): AgentId | null {
    return /^agent_[0-9a-f]{32}$/.test(value) ? (value as AgentId) : null;
}

/**
 * The OS agent's name — the one agent that belongs to no workspace, and the one name that is also an
 * ADDRESS: the rail links `genie://agent/genie` because the OS agent's id is minted on first boot and
 * the rail cannot know it.
 */
export { OS_AGENT_NAME };

/**
 * Narrow a reference from the renderer: a minted id, or exactly the OS agent's name. The registry turns
 * the name into the record; nothing else is accepted (a refusal, never a repair).
 */
export function asAgentRef(value: string): AgentId | typeof OS_AGENT_NAME | null {
    if (value === OS_AGENT_NAME) return OS_AGENT_NAME;
    return asAgentId(value);
}

/**
 * The durable-store key for an agent's thread.
 *
 * **This is the only function that turns an agent into a storage key.** Both the writer and
 * the reader call it; there is no second shape anywhere, and a review that finds one has
 * found the bug described above. It is deliberately trivial — the value is not in what it
 * computes but in there being exactly one of it.
 */
export function threadKeyFor(id: AgentId): string {
    return `genie:agent:${id}:thread`;
}

/**
 * What persists about an agent.
 *
 * **No pty, no shell, no args, no launch line, no command string.** The previous build stored
 * `agent_command`, decided the engine by testing whether that string was a bare provider
 * invocation, and so routed every agent carrying flags — which was all of them — onto a
 * terminal. The absence of that field is load-bearing, and `AGENT_RECORD_FIELDS` plus its
 * test exist to keep it absent.
 *
 * How an agent is launched is a property of its PROVIDER and is resolved at launch time by
 * `prism-acp`. It is not configuration, and it is not this record's business.
 */
export interface AgentRecord {
    /** A workspace was redocked: its next accepted turn must check staleness and reorient. */
    readonly redockAt?: string;
    readonly id: AgentId;
    readonly workspaceId: string;
    readonly provider: AcpProvider;
    /** The human-facing name. Identity is the NAME, never the provider or a session id. */
    readonly name: string;
    /** Path to the committed persona, e.g. `.agents/atlas/AGENT.md`. */
    readonly instructions: string | null;
    /**
     * The provider-side conversation this agent resumes into.
     *
     * `null` means **it has never run** — which is a different claim from an empty thread,
     * and the UI must be able to tell them apart. Never collapse the two.
     */
    readonly threadId: string | null;
    readonly createdAt: string;
    readonly lastUsedAt: string | null;
    /**
     * Changes how Genie WORDS its notices to this agent — and whether an APP's message STARTS it when it is stopped
     * (genie#1379): an automated one is started (within the app wake cap), a manual one is not. Either mode is TOLD
     * without the person typing once it has a session. Nothing else.
     *
     * **Not a permission boundary.** It restricts nothing, is not a security control, and
     * nothing may be built on it as though it were.
     */
    readonly mode: 'automated' | 'manual';
    /**
     * What a CLAUDE agent may do: `all` tools, `ask` the person before shell commands, or file `edits` only — shell
     * refused (see `AgentPermissions`). Absent = `all`, so every agent registered before this field existed can still
     * run its tools.
     */
    readonly permissions?: AgentPermissions;
    /**
     * AUTONOMOUS (Tynn #801): its gated actions — services, processes, sites, terminals — run without the person's
     * approval, each one recorded — and its provider's own prompts too (Tynn #439): a Claude agent's shell commands, what
     * Codex asks. Not in a workspace that is not trusted, and never an action that always asks (both say why on the card).
     * Absent = asked, as every agent was before this field existed.
     */
    readonly autoApprove?: boolean;
    /**
     * MAY MANAGE WORKSPACE TABS (beta.35 item 36): this agent has the `workspaceTabs` tool. The workspace's default agent
     * has it regardless. Absent = no.
     */
    readonly manageTabs?: boolean;
    /**
     * MAY DRIVE PAGES (browser rebuild step 7; the owner, FTQ q_82269ca5): this agent may read, fill, click and submit
     * Genie site pages. The workspace's default agent may regardless. Submits and destructive clicks always ask the
     * person. Absent = no.
     */
    readonly drivePages?: boolean;
    /**
     * MCP SERVERS SWITCHED OFF FOR THIS AGENT (Tynn #628), by name: handed to its provider as disabled at its next session
     * start. Genie's own are never in it. Absent = none.
     */
    readonly mcpOff?: readonly string[];
    /** Switched ON for this agent although its workspace has them off (the workspace's default, Tynn #628). Absent = none. */
    readonly mcpOn?: readonly string[];
    /** Every MCP server one of its sessions reported, by name: what its Settings can list while it is not running. */
    readonly mcpSeen?: readonly string[];
    /** The MCP servers of its workspace's apps that it is given (Tynn #1033, core/app-mcp.ts). Absent = none. */
    readonly appMcp?: readonly AppMcpEntry[];
    /** The agent that asked for this one (createAgent, Tynn #1033). Absent = the person made it, or it is from before this was kept. */
    readonly createdBy?: string;
    /** The entries of Codex's files its last start went without (Tynn #1246, core/codex-not-used.ts). Absent = none. */
    readonly mcpLeftOut?: readonly McpLeftOut[];
    /**
     * SKILLS SWITCHED OFF FOR THIS AGENT (Tynn #1114), by the name its CLI reports: denied to its provider at its next
     * session start (core/agent-skill-switches.ts skillPolicyOptions). Absent = none.
     */
    readonly skillsOff?: readonly string[];
    /**
     * What this agent hears from IssueWatch (Tynn #806): how and which kinds. Absent = never set, and the default applies
     * (`issueWatchPrefsFor`: the workspace's first agent hears new issues, PRs, security and feedback; the rest nothing).
     */
    readonly issueWatch?: IssueWatchSetting;
    /**
     * The model this agent's provider is started with — a name the provider accepts: Claude's `sonnet` / `opus` /
     * `haiku` or a full model id, Codex's model id. Absent = the provider's own default. Read when its session starts.
     * What the provider actually RUNS is reported separately (`LiveSession.model`) and may differ.
     */
    readonly model?: string;
    /** Who may discover and message this agent. */
    readonly accessScope: 'none' | 'self' | 'specific' | 'all';
    /**
     * CHOSEN AGENTS (Tynn #526): agents, by id, that may message this one whatever `accessScope` says — alone (scope
     * `none`) or on top of this workspace (scope `self`). Absent = the choice is off; `[]` = on, nobody chosen yet.
     * A deleted agent leaves every list; a hibernated one stays (it cannot send while asleep). Optional: older records load.
     */
    readonly accessAgents?: readonly string[];
    /**
     * THIS MACHINE KEEPS ITS OWN (Tynn #1274): the settings Tynn holds a wider value for that the person did not take when
     * they mounted this shared agent. Never sent to Tynn as this machine has them; setting one here takes it off.
     * Absent = none. OPTIONAL and not in AGENT_RECORD_FIELDS: older records load.
     */
    readonly sharedKept?: readonly ('autoApprove' | 'permissions' | 'accessScope')[];
    /**
     * A daily dollar limit (§6.2) that parks the NEXT turn and asks — never kills one in flight.
     * OPTIONAL and not in AGENT_RECORD_FIELDS, so records written before it exist still load.
     * No provider reports a cost over ACP today, so it is shown as unenforceable until one does.
     */
    readonly dailyBudgetUsd?: number | null;
    /**
     * THE APP WAKE CAP (Tynn #1053): how many turns an hour an app's mail may give this agent, or `unlimited`. Absent =
     * never set, and the default applies (core/app-inbox.ts `appWakeCapOf`: 6). OPTIONAL and not in AGENT_RECORD_FIELDS:
     * older records load, unchanged.
     */
    readonly appWakeCap?: number | 'unlimited';
    /**
     * The number of this agent's last turn, written as each turn STARTS (main, SessionHost `onTurnNumbered`), so a session
     * started after a relaunch numbers on at once — the recorded history is read asynchronously, and a prompt that came
     * first was numbered 1 (the owner's rail, 2026-10-16). OPTIONAL and not in AGENT_RECORD_FIELDS: older records load.
     */
    readonly lastTurn?: number;
    /** Genie's own words are in this thread: it began under them, or was handed them. Cleared with the thread. */
    readonly genieWordsInThread?: true;
    /**
     * THE AGENT'S LATEST PLAN, every step (the owner, 2026-10-21: "The plan loaded in genie should survive a restart, how
     * else will agents know what to pick up on."). Written as each plan arrives — Genie's `plan` tool or the provider's
     * own (main, SessionHost `onPlan`) — and seeded into every run, so a relaunch, a restart or a fresh conversation keeps
     * it until the agent reports a new one. Kept HERE rather than read from the thread: the record is in hand when a run
     * starts, while the thread is read asynchronously and only its last HISTORY_LIMIT rows — an older plan row falls out
     * of it. OPTIONAL and not in AGENT_RECORD_FIELDS: older records load.
     */
    readonly plan?: readonly PlanStepRecord[];
    /**
     * EACH PROVIDER'S OWN SESSION (Tynn story #380): the native session the agent left, by provider, resumed when it switches back. `threadId` stays the CURRENT provider's; a record from before this field has none
     * parked, which is what it had. OPTIONAL and not in AGENT_RECORD_FIELDS: older records load.
     */
    readonly threadIds?: Readonly<Record<string, string>>;
    /** When the agent last LEFT each provider (ISO): returning carries only what happened since. OPTIONAL. */
    readonly leftAt?: Readonly<Record<string, string>>;
    /**
     * THE CONVERSATION A SWITCH CARRIES (Tynn story #380, core/carry-over.ts): held here and attached once to the next
     * prompt that goes; cleared when it went. Absent = nothing pending.
     */
    readonly carryOver?: CarryOver;
    /**
     * ITS PROVIDER'S STOPS (Tynn #1804, core/provider-stops.ts): written at each stop, and read at every start, so a restart of Genie
     * neither forgets why the last turn was stopped nor lets an agent that waits for the person go on. OPTIONAL: older records load.
     */
    readonly providerStop?: ProviderStopRecord;
}

/** One step of a kept plan: what it is, and the status the agent (or its provider) gave it. */
export interface PlanStepRecord {
    readonly content: string;
    readonly status: string;
    /** What the step waits for, in the agent's own word (Tynn #1377). Absent = nothing. */
    readonly waits?: StepWait | undefined;
}

/** An agent here (`agent` its id, `name` as it was then), or something Genie cannot see (`what`) and until when. */
export interface StepWait {
    readonly agent?: string | undefined;
    readonly name?: string | undefined;
    readonly what?: string | undefined;
    /** ISO, with `what` only. Absent = not said. */
    readonly until?: string | undefined;
    /** When the agent first said so (ISO). */
    readonly since: string;
}

const text = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
/** A plan's step as Genie keeps it: its words, its status and what it waits for, and nothing else a provider put there. `null` = no step. */
export function planStepOf(v: unknown): PlanStepRecord | null {
    const r = (typeof v === 'object' && v !== null ? v : {}) as Record<string, unknown>;
    if (typeof r['content'] !== 'string' || typeof r['status'] !== 'string') return null;
    const step = { content: r['content'], status: r['status'] }, w = (typeof r['waits'] === 'object' && r['waits'] !== null ? r['waits'] : {}) as Record<string, unknown>;
    const agent = text(w['agent']), what = text(w['what']), since = text(w['since']), name = text(w['name']), until = text(w['until']);
    if (since === undefined || (agent === undefined && what === undefined)) return step;
    return { ...step, waits: { ...(agent ? { agent } : {}), ...(name ? { name } : {}), ...(what ? { what } : {}), ...(until && !agent ? { until } : {}), since } };
}
export const planStepsKept = (steps: readonly unknown[]): PlanStepRecord[] => steps.flatMap((s) => planStepOf(s) ?? []);

/**
 * Whether a stored thread id is one Genie is willing to hand to a provider.
 *
 * ## This value is UNTRUSTED, and it does not look it
 *
 * The id originates with the provider: the CLI emits it, prism-acp passes it through as
 * `_meta["particle.academy/cli_session_id"]` with `typeof === "string"` as the only check,
 * Genie persists it, and on reattach it goes back as `resumeSessionId` — which prism-acp puts
 * **straight into argv** (`--resume <id>`). On Windows it spawns with `shell: true`, because
 * npm installs CLIs as `.cmd` shims and Node refuses to spawn one otherwise (the
 * CVE-2024-27980 fix), and **cmd.exe interprets `&`, `|` and `&&` inside arguments** — the
 * prism maintainer measured `a&echo PWNED` executing.
 *
 * So the chain is: provider output → a meta field → a JSON file → a command line. By the time
 * it reaches `spawn` it is three hops from looking like provider output, and **being stored is
 * what makes it read as configuration instead of as input.** Data does not stop being
 * attacker-influenced because it has been written down.
 *
 * ## An ALLOWLIST
 *
 * Not a list of metacharacters to reject. Quoting rules differ per shell and per OS, and a
 * blocklist is a bet that nobody will ever find a character you forgot. Everything a real
 * provider actually reports fits inside this: a UUID, `stub_thread_0001`, `sess-ABC.123:7` —
 * all measured, not imagined. A guard that rejects a real session id breaks every resume,
 * which is why the accepting test uses ids taken off the wire.
 *
 * prism-acp owns the quoting and is fixing it. This stays after that lands: a value we hand to
 * another process is ours to keep well-formed, and defence in depth is the only kind that
 * survives somebody else's refactor.
 */
const RESUMABLE_THREAD_ID = /^[A-Za-z0-9._:-]{1,200}$/;

export function threadIdIsResumable(value: string): boolean {
    return RESUMABLE_THREAD_ID.test(value);
}

/** The record's own field list, so a test can assert the shape rather than trusting prose. */
export const AGENT_RECORD_FIELDS = [
    'id', 'workspaceId', 'provider', 'name', 'instructions',
    'threadId', 'createdAt', 'lastUsedAt', 'mode', 'accessScope',
] as const satisfies readonly (keyof AgentRecord)[];

export interface NewAgent {
    id: AgentId;
    workspaceId: string;
    provider: AcpProvider;
    name: string;
    instructions?: string | null;
    /** Defaults to `manual` — see the field doc. */
    mode?: AgentRecord['mode'];
    accessScope?: AgentRecord['accessScope'];
    now?: () => string;
}

export function agentRecord(input: NewAgent): AgentRecord {
    const now = input.now ?? (() => new Date().toISOString());
    return {
        id: input.id,
        workspaceId: input.workspaceId,
        provider: input.provider,
        name: input.name,
        instructions: input.instructions ?? null,
        threadId: null,
        createdAt: now(),
        lastUsedAt: null,
        mode: input.mode ?? 'manual',
        accessScope: input.accessScope ?? 'self',
    };
}

const ACCOUNT_SLOT = /^account_(legacy_(claude|codex)|[0-9a-f]{32})$/;

/**
 * An agent's native threads are PER PROVIDER. Older records parked them under `provider:account` (Tynn #475, before the
 * one-active-account model); they fold back to the provider. A provider's legacy-account slot wins over a managed
 * account's, and a slot already keyed by the provider wins over both.
 */
function providerSlots(value: Readonly<Record<string, string>> | undefined): Readonly<Record<string, string>> | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('Invalid thread slots');
    const ranked: Array<{ provider: string; text: string; rank: number }> = [];
    let namespaced = false;
    for (const [key, text] of Object.entries(value)) {
        if (typeof text !== 'string') throw new Error('Invalid thread slot');
        const [provider, account, extra] = key.split(':');
        if (!isAcpProvider(provider) || extra !== undefined || (account !== undefined && !ACCOUNT_SLOT.test(account))) throw new Error('Invalid thread slot namespace');
        if (account !== undefined) namespaced = true;
        ranked.push({ provider, text, rank: account === undefined ? 2 : account.startsWith('account_legacy_') ? 1 : 0 });
    }
    if (!namespaced) return value;
    const slots: Record<string, string> = {};
    for (const { provider, text } of ranked.sort((a, b) => a.rank - b.rank)) slots[provider] = text;
    return slots;
}

/** The read boundary: an agent carries no account (the provider's ACTIVE account is the host's), and its threads are the provider's. */
export function withoutAgentAccount(record: AgentRecord): AgentRecord {
    if (!isAcpProvider(record.provider)) throw new Error('Invalid account provider');
    const { accountId: _account, ...rest } = record as AgentRecord & { accountId?: unknown };
    const threadIds = providerSlots(record.threadIds);
    const leftAt = providerSlots(record.leftAt);
    if (!('accountId' in record) && record.threadIds === threadIds && record.leftAt === leftAt) return record;
    return { ...rest, ...(threadIds !== undefined ? { threadIds } : {}), ...(leftAt !== undefined ? { leftAt } : {}) };
}
