import type { IssueWatchSummary } from '../core/issue-watch.js';
import type { DrivablePage, PageAction } from './mcp-tools-pages.js';
import { PLAYWRIGHT_INSTALL_ACTION, type PlaywrightToolPort } from './mcp-tools-playwright.js';
import type { Liveness } from '../core/liveness.js';
import { agentAddress, reachable, resolveAddress } from '../core/inbox.js';
import { CREATE_AGENT_ACTION, type AgentToolsDeps } from './mcp-tools-agents.js';
import { AGENT_MCP_ACTION, type AgentMcpToolDeps } from './mcp-tools-agent-mcp.js';
import { WORKSPACE_TABS_ACTION } from './mcp-tools-workspace-tabs.js';
import { permissionDecisionFor } from '../core/agent-ops.js';
import type { AgentRecord, PlanStepRecord } from '../core/identity.js';
import type { AttentionStore } from './attention-store.js';
import type { HostingServices, OpenInBrowser } from './hosting-actions.js';
import type { HostingApproval, ServiceExec } from './mcp-tools-hosting.js';
import type { ProcessApproval, ProcessesPort } from './mcp-tools-processes.js';
import type { FlowsPort } from './mcp-tools-flows.js';
import type { MailPort } from './mcp-tools-mail.js';
import type { InboxStore } from './inbox-store.js';
import type { IssueWatchRefreshAnswer } from './issue-watch-client.js';
import type { KnowledgeStore } from './knowledge-store.js';
import type { TerminalsPort } from './mcp-tools-more.js';
import type { PluginToolsDeps } from './mcp-tools-plugins.js';
import type { AllToolsDeps } from './mcp-registrations.js';
import type { Caller, GenieToolsDeps, McpCall } from './mcp-tools.js';
import type { SettingsStore } from './settings-store.js';

/**
 * EVERY GENIE TOOL'S DEPENDENCIES, BUILT ONCE (the owner, 2026-10-13: doctor mode drives an agent with Genie's real
 * tools). Normal Genie and doctor mode both call `allGenieTools(genieToolDeps(parts))`: the parts differ — doctor has no
 * window or terminals, and says so — and the wiring between them and the tools does not. Two copies of this
 * mapping would drift, and drift between copies is exactly what refused every Genie session's tool calls that day
 * (five copies of the caller check, mcp-callers `callerFrom`).
 */
export interface GenieToolParts {
    readonly inbox: InboxStore;
    readonly attention: AttentionStore;
    readonly knowledge: KnowledgeStore;
    readonly settings: Pick<SettingsStore, 'snapshot' | 'snapshotFor'>;
    /** The person's approval of a gated action (a terminal created or written, a gated plugin tool, a service added or removed, a site removed, a background process added or removed). */
    readonly approve: (caller: Caller, action: 'create' | 'write' | 'plugin' | HostingApproval | ProcessApproval | typeof CREATE_AGENT_ACTION | typeof WORKSPACE_TABS_ACTION | PageAction | typeof PLAYWRIGHT_INSTALL_ACTION | typeof AGENT_MCP_ACTION, detail: string, call: McpCall | undefined) => Promise<'allowed' | 'denied' | 'expired'>;
    /** Every agent Genie knows, now. */
    readonly roster: () => readonly AgentRecord[];
    /** Each workspace's address slug (registry.workspaceSlugs): an agent is `name@slug`. */
    readonly workspaceSlugs?: () => ReadonlyMap<string, string>;
    readonly refusalForRecipient?: (address: string) => string | null;
    /** Each agent's liveness for `agentinbox list` (core/liveness.ts). Absent = not reported. */
    readonly liveness?: (agentId: string) => Liveness;
    /** Mail between the owner's workstations (P9, main/cross-station-host.ts). Absent = none (doctor mode, the window). */
    readonly crossStation?: GenieToolsDeps['crossStation'];
    /** A Take Over terminal's id or a session's key → who is calling; anything else is nobody. */
    readonly resolveCaller: (id: string) => Caller | null;
    readonly userActive: () => boolean;
    /** Pulse a terminal's row. Whether anything received the signal. */
    readonly glow: (terminalId: string) => boolean;
    readonly thumbsUp: (caller: Caller, reason: string) => void;
    /** IssueWatch (Tynn #806): what is open on GitHub for a workspace, as last heard from Tynn. Absent = none (doctor mode). */
    readonly issueWatch?: { forWorkspace(workspaceId: string): IssueWatchSummary; refresh?(workspaceId: string): Promise<IssueWatchRefreshAnswer>; recheckSignIn?(): void };
    /** The security alerts this Genie keeps (Tynn #1118): an agent's `checkIssues` handled goes on its alert. Absent = none (the window, doctor mode), and the tool says so. */
    readonly securityNotices?: GenieToolsDeps['securityNotices'];
    /** A workspace's folder (the registry's): where a decided question writes on the ArtBoard (Tynn #835). Absent = where its agent was seen. */
    readonly workspacePath?: (workspaceId: string) => string | null;
    /** The folders of every account of this Genie, for where an attachment is saved (Tynn #1835). Absent = the main accounts'. */
    readonly agentHomes?: GenieToolsDeps['agentHomes'];
    /** openFileForUser (genie#922): the caller's workspace and the path relative to it — main opens Genie's file panel there. */
    readonly openFile: (target: { workspaceId: string; path: string; absolutePath: string; line: number | null }) => Promise<{ ok: true } | { ok: false; reason: string }>;
    /** The `plan` tool: the caller's plan into its own session (`SessionHost.reportPlan`); `false` = no running session. */
    readonly reportPlan?: (agentId: string, steps: readonly PlanStepRecord[]) => boolean | Promise<boolean>;
    /** The `plan` tool's read: the caller's kept plan (the record's `plan`); `null` = none. */
    readonly readPlan?: (agentId: string) => readonly PlanStepRecord[] | null;
    readonly terminals: TerminalsPort;
    /** The env a terminal in a workspace gets — the Terminals tab's own (genie-host.ts `shellEnv`). Absent = none. */
    readonly terminalEnv?: (workspaceId: string) => Readonly<Record<string, string>>;
    /** Keeps whether a terminal waits for the person (Tynn #1821); answers whether a window is open to show it. Absent = nothing keeps it. */
    readonly terminalAsks?: import('./mcp-tools-more.js').MoreToolsDeps['asks'];
    /** The services and sites the agents' `services` / `sites` tools act on. Absent = this Genie has none (doctor mode), and the tools say so. */
    readonly hosting?: HostingServices;
    /** A workspace's trust verdict as last read (Tynn #753): the agents' `sites` / `services` act only in a trusted one. Absent = none is (fail closed). */
    readonly workspaceTrusted?: (workspaceId: string) => boolean;
    /** The verdict read now (Tynn #364), for what acts at once on it (the `playwright` install). Absent = `workspaceTrusted`. */
    readonly workspaceTrustedNow?: (workspaceId: string) => Promise<boolean>;
    /** Genie's browser, for the agents' `sites open` — the pane the Hosting tab's Open uses. Absent = none (doctor mode), and the tool says so. */
    readonly openInBrowser?: OpenInBrowser;
    /** The background processes the agents' `processes` tool acts on — the Processes tab's book and the supervisor's logs. Absent = none (doctor mode), and the tool says so. */
    readonly processes?: ProcessesPort;
    /** The flows the agents' `flows` tool acts on — the Flows tab's store and the scheduler's Run now. Absent = none (doctor mode), and the tool says so. */
    readonly flows?: FlowsPort;
    /** Genie Mail's inboxes and the shared Mailpit the agents' `mail` tool acts on (G6). Absent = none (doctor mode), and the tool says so. */
    readonly mail?: MailPort;
    /** Runs `services exec` commands (main/service-exec.ts). Absent = none (doctor mode), and the tool says so. */
    readonly serviceExec?: ServiceExec;
    readonly plugins: PluginToolsDeps['plugins'] & { readonly run: PluginToolsDeps['run'] };
    /** `agentMcp` (Tynn #1033): the host's own sites and operations. Absent = no such tool (the window, doctor mode). */
    readonly agentMcp?: Pick<AgentMcpToolDeps, 'sites' | 'workspaceMcpOff' | 'look' | 'setAppMcp' | 'setMcpServer' | 'tell'>;
    /** A workspace's default agent and registering a new agent (`createAgent`, the default agent's only). Absent = no such tool (doctor mode). */
    readonly agents?: { defaultAgentOf(workspaceId: string): string | null; create: AgentToolsDeps['create']; approvedInTynn?: AgentToolsDeps['approvedInTynn']; nameWaits?: AgentToolsDeps['nameWaits'] };
    /** `workspaceTabs` (beta.35 item 36): writing a workspace's tabs, and the sites a site panel may show. Absent = no such tool (doctor mode). */
    readonly workspaceTabs?: { write(workspaceId: string, raw: string): void; sites(workspaceId: string): readonly string[] };
    /** `pages` (browser rebuild step 7): every page Genie has open, drivable (page-navigation-electron.ts). Absent = no such tool (doctor mode). */
    readonly pages?: { open(): readonly DrivablePage[] };
    /** `playwright` (Tynn #846): genie-host's installer and what is on disk. Absent = no such tool (the window, doctor mode). */
    readonly playwright?: PlaywrightToolPort;
    /** `council` (Tynn #865): what an agent may do in this host's councils. Absent = no such tool (the window, doctor mode). */
    readonly councils?: import('./council-desk.js').CouncilsForAgents;
    /** `pin` (Tynn #1611): what an agent pins for the person. Absent = no such tool (the window, doctor mode). */
    readonly pins?: import('./mcp-tools-pin.js').PinsForAgents;
    /** `compliance` (Tynn #512): what an agent may ask and answer of its own workspace. Absent = no such tool (the window, doctor mode). */
    readonly compliance?: import('./mcp-tools-compliance.js').ComplianceForAgents;
    /** `deploy` (Tynn #875): what an agent may ask of its workspace's deployments. Absent = no such tool (the window, doctor mode). */
    readonly deploy?: import('./mcp-tools-deploy.js').DeployForAgents;
    /** `computerLoad` (Tynn #1439): what uses this computer. Absent = no such tool (the window, doctor mode). */
    readonly computerLoad?: import('./mcp-tools-computer-load.js').ComputerLoadPort;
    /** An agent opened that terminal (Tynn #1439). */
    readonly openedBy?: (terminalId: string, agentId: string) => void;
    readonly log?: (line: string) => void;
}

/**
 * THE AGENTS GENIE'S TOOLS KNOW (Tynn story #385): every agent the registry holds — the OS agent (genie@system) included.
 * A tool finds its CALLER here (agentinbox: `roster().find(r => r.id === caller.agentId)`). The window built it from the
 * snapshot's workspaces, which never include Genie's own workspace, so the OS agent could not find itself and every peer
 * read unreachable from it. genie-host's roster is its registry's whole list too (host-mcp.ts `records`).
 */
export function toolRoster(registry: { listAgents(): readonly AgentRecord[] }): readonly AgentRecord[] {
    return registry.listAgents();
}

/** The agent a plan's step waits for (Tynn #1377): found and permitted as mail to it is, or why not, in words. */
export const findAgentFor = (p: Pick<GenieToolParts, 'roster' | 'workspaceSlugs' | 'refusalForRecipient' | 'inbox'>) => (name: string, callerId: string): { id: string; name: string } | string => {
    const roster = p.roster(), target = resolveAddress(name, roster, p.workspaceSlugs?.()), me = roster.find((r) => r.id === callerId);
    if (target.kind === 'ambiguous') return `${name} names more than one agent — use one of: ${target.forms.join(', ')}`;
    const record = target.kind === 'one' ? roster.find((r) => r.id === target.id) : undefined;
    if (!record) return p.refusalForRecipient?.(name) ?? `nobody at ${name}`;
    if (!me || !reachable(me, record, { wroteTo: (writer, reader) => p.inbox.hasWritten(writer, reader) })) return `${name} is not reachable from here`;
    return { id: record.id, name: record.name };
};

/** Parts {@link genieToolDeps} does not know. A call that hands one does not compile: TypeScript lets it by in a `...(x ? { part: x } : {})`, and it was dropped without a word (Tynn #1590). */
type Dropped<P> = Exclude<keyof P, keyof GenieToolParts>;

export function genieToolDeps<P extends GenieToolParts>(parts: P, ..._dropped: [Dropped<P>] extends [never] ? [] : [dropped: Dropped<P>]): AllToolsDeps;
export function genieToolDeps(p: GenieToolParts): AllToolsDeps {
    const values = () => p.settings.snapshot();
    return {
        genie: {
            inbox: p.inbox,
            attention: p.attention,
            roster: p.roster,
            ...(p.workspaceSlugs ? { workspaceSlugs: p.workspaceSlugs } : {}),
            ...(p.refusalForRecipient ? { refusalForRecipient: p.refusalForRecipient } : {}),
            ...(p.liveness ? { liveness: p.liveness } : {}),
            ...(p.crossStation ? { crossStation: p.crossStation } : {}),
            resolveCaller: p.resolveCaller,
            userActive: p.userActive,
            glow: p.glow,
            thumbsUp: p.thumbsUp,
            dnd: () => ({ on: values().do_not_disturb === true, reply: String(values().dnd_reply ?? '') }),
            ...(p.issueWatch ? { issueWatch: p.issueWatch } : {}),
            ...(p.securityNotices ? { securityNotices: p.securityNotices } : {}),
            ...(p.workspacePath ? { workspacePath: p.workspacePath } : {}),
            // Its tool setting as it is now, as for the files it writes itself (tool-setting.ts).
            writesUnasked: (id) => {
                const r = p.roster().find((one) => one.id === id);
                return r !== undefined && permissionDecisionFor(r.permissions, { untrusted: p.workspaceTrusted?.(r.workspaceId) !== true, autonomous: r.autoApprove === true }) === 'allow';
            },
            ...(p.agentHomes ? { agentHomes: p.agentHomes } : {}),
        },
        more: {
            knowledge: p.knowledge,
            terminals: p.terminals,
            ...(p.openedBy ? { openedBy: p.openedBy } : {}),
            approve: (caller, action, detail, call) => p.approve(caller, action, detail, call),
            resolveCaller: p.resolveCaller,
            ...(p.terminalEnv ? { envFor: p.terminalEnv } : {}),
            ...(p.terminalAsks ? { asks: p.terminalAsks } : {}),
            quiet: () => values().do_not_disturb === true,
        },
        hosting: {
            resolveCaller: p.resolveCaller,
            approve: (caller, action, detail, call) => p.approve(caller, action, detail, call),
            services: p.hosting ?? null,
            trusted: p.workspaceTrusted ?? (() => false),
            ...(p.openInBrowser ? { openInBrowser: p.openInBrowser } : {}),
            ...(p.serviceExec ? { exec: p.serviceExec } : {}),
        },
        processes: {
            resolveCaller: p.resolveCaller,
            approve: (caller, action, detail, call) => p.approve(caller, action, detail, call),
            processes: p.processes ?? null,
        },
        flows: { resolveCaller: p.resolveCaller, flows: p.flows ?? null },
        mail: { resolveCaller: p.resolveCaller, mail: p.mail ?? null },
        attention: { resolveCaller: p.resolveCaller, openFile: p.openFile, ...(p.reportPlan ? { reportPlan: p.reportPlan } : {}), ...(p.readPlan ? { readPlan: p.readPlan } : {}), findAgent: findAgentFor(p) },
        plugins: {
            plugins: { tools: () => p.plugins.tools(), guard: (id) => p.plugins.guard(id) },
            run: p.plugins.run,
            approve: (caller, action, detail, call) => p.approve(caller, action, detail, call),
            resolveCaller: p.resolveCaller,
        },
        ...(p.agents ? {
            agents: {
                resolveCaller: p.resolveCaller,
                roster: p.roster,
                approve: (caller: Caller, action: typeof CREATE_AGENT_ACTION, detail: string, call: McpCall | undefined) => p.approve(caller, action, detail, call),
                create: p.agents.create,
                ...(p.agents.nameWaits ? { nameWaits: p.agents.nameWaits } : {}),
                ...(p.agents.approvedInTynn ? { approvedInTynn: p.agents.approvedInTynn } : {}),
                addressOf: (record: AgentRecord) => agentAddress(record, p.workspaceSlugs?.() ?? new Map()),
            },
        } : {}),
        ...(p.agents && p.workspaceTabs ? {
            workspaceTabs: {
                resolveCaller: p.resolveCaller,
                defaultAgentOf: (ws: string) => p.agents!.defaultAgentOf(ws),
                roster: p.roster,
                readTabs: (ws: string) => { const raw = p.settings.snapshotFor(ws)['workspace_tabs']; return typeof raw === 'string' ? raw : '{"tabs":[]}'; },
                writeTabs: (ws: string, raw: string) => p.workspaceTabs!.write(ws, raw),
                sites: (ws: string) => p.workspaceTabs!.sites(ws),
                approve: (caller: Caller, action: typeof WORKSPACE_TABS_ACTION, detail: string, call: McpCall | undefined) => p.approve(caller, action, detail, call),
            },
        } : {}),
        // Agents drive the workspace's open site pages (browser rebuild step 7): its default agent, or one allowed to.
        ...(p.agents && p.workspaceTabs && p.pages ? {
            pages: {
                resolveCaller: p.resolveCaller,
                defaultAgentOf: (ws: string) => p.agents!.defaultAgentOf(ws),
                roster: p.roster,
                sites: (ws: string) => p.workspaceTabs!.sites(ws),
                pages: () => p.pages!.open(),
                approve: (caller: Caller, action: PageAction, detail: string, call: McpCall | undefined) => p.approve(caller, action, detail, call),
            },
        } : {}),
        ...(p.agents && p.agentMcp ? {
            agentMcp: {
                resolveCaller: p.resolveCaller,
                roster: p.roster,
                defaultAgentOf: (ws: string) => p.agents!.defaultAgentOf(ws),
                approve: (caller: Caller, action: typeof AGENT_MCP_ACTION, detail: string, call: McpCall | undefined) => p.approve(caller, action, detail, call),
                ...(p.log ? { log: p.log } : {}),
                ...p.agentMcp,
            },
        } : {}),
        ...(p.pins ? { pin: { resolveCaller: p.resolveCaller, pins: p.pins } } : {}),
        ...(p.councils ? { council: { resolveCaller: p.resolveCaller, councils: p.councils, ...(p.log ? { log: p.log } : {}) } } : {}),
        ...(p.computerLoad ? { computerLoad: { resolveCaller: p.resolveCaller, load: p.computerLoad } } : {}),
        ...(p.deploy ? { deploy: { resolveCaller: p.resolveCaller, deploy: p.deploy, ...(p.log ? { log: p.log } : {}) } } : {}),
        ...(p.compliance ? { compliance: { resolveCaller: p.resolveCaller, compliance: p.compliance, ...(p.log ? { log: p.log } : {}) } } : {}),
        ...(p.playwright ? {
            playwright: {
                resolveCaller: p.resolveCaller,
                port: p.playwright,
                trusted: p.workspaceTrustedNow ?? p.workspaceTrusted ?? (() => false),
                approve: (caller: Caller, action: typeof PLAYWRIGHT_INSTALL_ACTION, detail: string, call: McpCall | undefined) => p.approve(caller, action, detail, call),
            },
        } : {}),
    };
}
