import { describeMcpTool, type McpToolRow } from '../core/mcp-tool-summaries.js';
import { readFileSync, writeFileSync } from 'node:fs';
import { writeTextPrivate } from './store.js';
import type { McpServer } from '@particle-academy/prism-acp';
import { withInterruptibleCalls } from './mcp-interrupt.js';
import { livenessOf } from '../core/liveness.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import type { AgentStores } from './agent-stores-host.js';
import { genieToolDeps } from './genie-tool-deps.js';
import { CallerBook, genieMcpServers, sessionCallerOf, withCallerDisagreements } from './mcp-callers.js';
import { allGenieTools } from './mcp-registrations.js';
import type { GenieMcpWait } from '../core/genie-mcp-wait.js';
import { McpListening } from './mcp-listening.js';
import { genieMcpServer, registrable, type GenieMcpServer, type Verification } from './mcp-server.js';
import { hostRegistrations, type ForwardedToolCall } from './mcp-host-tools.js';
import { withActionSignal } from './mcp-signal.js';
import type { McpToolResult } from '@particle-academy/prism-mcp';
import type { Caller } from './mcp-tools.js';
import type { PluginToolsDeps } from './mcp-tools-plugins.js';

/**
 * GENIE'S MCP SERVER, IN GENIE-HOST (the host split, P3.1: plan §11d).
 *
 * The loopback server agents reach Genie through. It keeps its port and token in `mcp-endpoint.json`, so an agent's
 * configuration stays good across window restarts. It owns the CALLER BOOK: a session's Genie entry (url, token, its
 * caller key) is built here. The host answers its own tools from the stores and the sessions it owns; every other tool
 * goes to the window (mcp-host-tools.ts).
 *
 * The view: the workspaces' names, which genie-host finds itself, and whether the person is at the computer, which main's
 * own client says (`window.view`, Tynn #1044). Callers are all the host's own (sessions, flows, Take Overs). The server
 * does NOT wait for it (ADF A3, Tynn #447): it starts
 * when the host does, with the PLUGINS' tools the host's own (main/plugins-host.ts) — offered and run here, so an agent
 * keeps them with no window.
 */

type SettingValue = boolean | string;

export interface WindowView {
    /** The workspaces' names, as genie-host reads them from each workspace's project.json (workspace-names.ts): their address slugs. */
    readonly workspaceNames: Readonly<Record<string, string>>;
    /** The person is at the computer, as main's own client last said it (window.view). No window = nobody is. */
    readonly userActive: boolean;
}

export interface HostMcpPorts {
    readonly stores: AgentStores;
    /** The settings: the host's own since P3.2 (dnd, inbox access, workspace tabs are read here, live). */
    readonly settings: Pick<import('./settings-store.js').SettingsStore, 'snapshot' | 'snapshotFor'>;
    readonly records: () => readonly AgentRecord[];
    /**
     * createAgent's create, after the person approved (Tynn #1015): genie-host's own Add agent (`addAgent`: project.json,
     * AGENT.md, its registry — genie-host.ts wires createThroughAddAgent). Absent = this host cannot, and the tool says so.
     */
    readonly createAgent?: import('./mcp-tools-agents.js').AgentToolsDeps['create'];
    /** `agentMcp` (Tynn #1033): this host's sites, and the operations an agent's settings use. Absent = no such tool. */
    readonly agentMcp?: import('./genie-tool-deps.js').GenieToolParts['agentMcp'];
    /** The agent the person already approved in Tynn (Tynn #1180). Absent = the person is asked in the Deck, always. */
    readonly approvedInTynn?: import('./mcp-tools-agents.js').AgentToolsDeps['approvedInTynn'];
    /** Why an agent of this name cannot be asked for while it waits to be archived in Tynn (Tynn #1832), or null. */
    readonly nameWaits?: import('./mcp-tools-agents.js').AgentToolsDeps['nameWaits'];
    /** The host's own registry (P3.2): a workspace's path, its default agent, the address slugs. */
    readonly registry: Pick<import('./host-registry.js').HostRegistry, 'workspace' | 'workspaceSlugs' | 'defaultAgentOf' | 'setNames'> & Partial<Pick<import('./host-registry.js').HostRegistry, 'mailRefusal'>>;
    readonly probe: (agentId: AgentId) => Parameters<typeof livenessOf>[0];
    readonly lastRowAt: (agentId: AgentId) => number | null;
    readonly reportPlan: (agentId: AgentId, steps: readonly { content: string; status: string }[]) => boolean | Promise<boolean>;
    readonly window: { connected(): boolean; call(call: ForwardedToolCall): Promise<McpToolResult> };
    /** The background processes the `processes` tool acts on (P3.3c): the host's book, scheduler and supervisor logs. */
    readonly processes?: import('./mcp-tools-processes.js').ProcessesPort;
    /** The flows the `flows` tool acts on (P3.3d): the host's store and scheduler. */
    readonly flows?: import('./mcp-tools-flows.js').FlowsPort;
    /** Genie's Playwright installer and what is on disk, for the `playwright` tool (Tynn #846). */
    readonly playwright?: import('./mcp-tools-playwright.js').PlaywrightToolPort;
    /** What an agent may do in this host's councils, for the `council` tool (Tynn #865). Absent = no such tool. */
    readonly councils?: import('./council-desk.js').CouncilsForAgents;
    /** What agents pin for the person, for the `pin` tool (Tynn #1611). Absent = no such tool. */
    readonly pins?: import('./mcp-tools-pin.js').PinsForAgents;
    /** This host's compliance answers, for the `compliance` tool (Tynn #512). Absent = no such tool. */
    readonly compliance?: import('./mcp-tools-compliance.js').ComplianceForAgents;
    /** This host's deployments, for the `deploy` tool (Tynn #875). Absent = no such tool. */
    readonly deploy?: import('./mcp-tools-deploy.js').DeployForAgents;
    /** What uses this computer, for the `computerLoad` tool (Tynn #1439). Absent = no such tool. */
    readonly computerLoad?: import('./mcp-tools-computer-load.js').ComputerLoadPort;
    /** An agent opened that terminal (Tynn #1439): what runs in it is the agent's. */
    readonly openedBy?: (terminalId: string, agentId: string) => void;
    /** Genie Mail's inboxes and the shared Mailpit, for the `mail` tool (G6): the host's hosting. */
    readonly mail?: import('./mcp-tools-mail.js').MailPort;
    /**
     * This host's IssueWatch, for `checkIssues` and imDone's count line (Tynn #934 task #1474: issue-watch-tools.ts). Absent =
     * this host runs none, and the tools say so.
     */
    readonly issueWatch?: import('./issue-watch-tools.js').HostIssueWatchTools;
    /** The security alerts this host raised (Tynn #1118): an agent's checkIssues `handled` word goes on its notice. */
    readonly securityNotices?: import('./mcp-tools.js').GenieToolsDeps['securityNotices'];
    /** Mail between the owner's workstations (P9, main/cross-station-host.ts): `agentinbox` list and send. */
    readonly crossStation?: import('./mcp-tools.js').GenieToolsDeps['crossStation'];
    /** A flow calling Genie's tools as a step is a caller too (genie#1204): its own key, its workspace. */
    readonly flowCallers?: { callerFor(key: string): Caller | null };
    /** A Take Over TUI's caller: known here, so it works with no window to tell the host (Tynn #553). */
    readonly takeOverCaller?: (id: string) => Caller | null;
    /**
     * The sites and service engines `sites` and `services` act on (Tynn #444): the host's own hosting (P5a) and its
     * supervisor. Absent = the host's hosting did not start, and the tools say so. Only `sites open` needs the window.
     */
    readonly hosting?: import('./hosting-actions.js').HostingServices;
    /** A workspace's trust verdict as last read (Tynn #753): `sites` and `services` act only in a trusted one. Absent = none is. */
    readonly workspaceTrusted?: (workspaceId: string) => boolean;
    /** The folders of every account of this Genie, for where an attachment is saved (Tynn #1835). */
    readonly agentHomes?: import('./mcp-tools.js').GenieToolsDeps['agentHomes'];
    /** The verdict read now (Tynn #364), for the agents' `playwright install`. Absent = `workspaceTrusted`. */
    readonly workspaceTrustedNow?: (workspaceId: string) => Promise<boolean>;
    /** This host's own browser, for an agent's `sites open` (Tynn #1046 D2): in the background, the workspace pulsed. Absent = none. */
    readonly openInBrowser?: import('./hosting-actions.js').OpenInBrowser;
    /** Host-owned command execution, with the existing approval, confinement and cancellation contract. */
    readonly serviceExec?: import('./mcp-tools-hosting.js').ServiceExec;
    /** The terminals `manageTerminals` acts on (P3.3e): the host's own. Absent = the tool is the window's. */
    readonly terminals?: import('./mcp-tools-more.js').TerminalsPort;
    /** Keeps which of them wait for the person (Tynn #1821). */
    readonly terminalAsks?: Pick<import('./terminal-asks.js').TerminalAsks, 'opened'>;
    /** A shell an agent opens: the workspace's service variables and Genie's endpoint. */
    readonly terminalEnv?: (workspaceId: string) => Readonly<Record<string, string>>;
    /** openFileForUser with no window: shown when the next window connects. */
    readonly openFileLater: (call: ForwardedToolCall) => void;
    /** A tool's moment for the window: a glow, a thumbs-up, an action signal. Dropped with no window. */
    readonly signal: (signal: { kind: 'glow'; terminalId: string } | { kind: 'action'; agentId: string; action: string; tool?: string; reason?: string; context?: string }) => void;
    /** The agent's calls while forwarded to the window (shared with the stores' approval gate, genie#1360). */
    readonly forwardedCalls?: Map<string, import('./mcp-tools.js').McpCall>;
    /** Where the endpoint is remembered (`<genieHome>/mcp-endpoint.json`). */
    readonly endpointFile: string;
    /** The Genie tool calls running for each agent, ended by its Interrupt (Tynn #702). Absent = calls run on regardless. */
    readonly toolCalls?: import('./mcp-interrupt.js').AgentToolCalls;
    /** What this host can have (hostCapabilities, P10.1d): its window tools answer from it. Absent = all, as in the app. */
    readonly capabilities?: import('../core/host-runtime.js').HostCapabilities;
    /** The OSA's home, `<root>/osa` (P7: from the host's root, never homedir()'s `.genie`). */
    readonly osaDir: string;
    readonly log: (line: string) => void;
    /** It serves now, or what is said of it changed (Tynn #1230). */
    readonly changed?: () => void;
    /** Another server than the real one (a test). */
    readonly makeServer?: typeof genieMcpServer;
    /** The plugins' tools, the host's own (ADF A3: main/plugins-host.ts `hostPluginTools`). Absent = this host offers none. */
    readonly plugins?: PluginToolsDeps['plugins'] & { readonly run: PluginToolsDeps['run'] };
}

export interface HostMcp {
    /**
     * The plugins changed: build the tools again and serve them (ADF A6, Tynn #450). An agent's next `tools/list` shows
     * them, on the same endpoint, with no restart.
     */
    refreshTools(): void;
    /** What the window said. The server is already starting (it does not wait for a window). */
    setView(view: WindowView): Promise<void>;
    /** A session's Genie MCP entry: the endpoint, its token and this agent's caller key. Throws while it does not serve: never a session without it (Tynn #1230). */
    sessionServers(record: AgentRecord): McpServer[];
    endpoint(): { url: string; token: string } | null;
    /** Settled once the first tries are over, whether it serves or not (`wait`). */
    ready(): Promise<void>;
    /** What an agent's start waits for, or `null`: it serves (Tynn #1230). */
    wait(): GenieMcpWait | null;
    /** Try to serve now instead of after the pause: the person's Try again. */
    retry(): void;
    status(): { endpoint: { url: string; token: string } | null; verified: Verification | null; tools: McpToolRow[] };
    /** Every tool as this server serves it (the host's own, and the window's forwarded): what a flow's tool steps call. */
    registrations(): readonly import('./mcp-tools.js').Registration[];
    stop(): Promise<void>;
}

const unavailable = (what: string) => (): never => { throw new Error(`${what} runs in Genie's window; this call was forwarded there`); };
const noCreate = async (): Promise<{ ok: false; reason: string }> => ({ ok: false, reason: 'this Genie host cannot create agents' });

export function startHostMcp(ports: HostMcpPorts): HostMcp {
    const book = new CallerBook();
    let view: WindowView | null = null;
    let server: GenieMcpServer | null = null;
    let tools: McpToolRow[] = [];
    /** The endpoint file's private write, while it is landing. It never rejects: a failure is logged. */
    let endpointWrite: Promise<void> = Promise.resolve();
    let servedNow: readonly import('./mcp-tools.js').Registration[] = [];

    const workspace = (id: string) => ports.registry.workspace(id);
    const resolveCaller = (id: string): Caller | null => {
        const records = ports.records();
        const session = sessionCallerOf(book, id, { find: (agentId) => records.find((r) => r.id === agentId) ?? null, workspace }, ports.osaDir);
        return session ?? ports.flowCallers?.callerFor(id) ?? ports.takeOverCaller?.(id) ?? null;
    };
    const settings = ports.settings;

    const build = () => {
        const s = ports.stores;
        const tools0 = allGenieTools(genieToolDeps({
            inbox: s.inbox,
            attention: s.attention,
            knowledge: s.knowledge,
            settings,
            approve: (caller, action, detail, call) => s.approvals.gate(caller, action, detail, call),
            roster: ports.records,
            workspaceSlugs: () => ports.registry.workspaceSlugs(),
            workspacePath: (id) => workspace(id)?.path ?? null,
            refusalForRecipient: (text) => ports.registry.mailRefusal?.(text) ?? null,
            liveness: (id) => livenessOf(ports.probe(id as AgentId), ports.lastRowAt(id as AgentId)),
            resolveCaller,
            userActive: () => ports.window.connected() && view?.userActive === true,
            glow: (terminalId) => { ports.signal({ kind: 'glow', terminalId }); return true; },
            thumbsUp: (caller, reason) => ports.signal({ kind: 'action', agentId: caller.agentId, action: 'thumbsup', reason }),
            reportPlan: (agentId, steps) => ports.reportPlan(agentId as AgentId, steps),
            readPlan: (agentId) => ports.records().find((r) => r.id === agentId)?.plan ?? null,
            // checkIssues and imDone's count line read this host's own IssueWatch (Tynn #934 task #1474).
            ...(ports.issueWatch ? { issueWatch: ports.issueWatch } : {}),
            ...(ports.securityNotices ? { securityNotices: ports.securityNotices } : {}),
            ...(ports.crossStation ? { crossStation: ports.crossStation } : {}),
            // THE WINDOW'S: these tools are forwarded whole (mcp-host-tools.ts); here they only give the tools their shape.
            openFile: unavailable('openFileForUser'),
            terminals: ports.terminals ?? { list: unavailable('manageTerminals'), open: unavailable('manageTerminals'), write: unavailable('manageTerminals'), scrollback: unavailable('manageTerminals'), finished: unavailable('manageTerminals'), scrollbackCap: 1_000_000 },
            ...(ports.terminalEnv ? { terminalEnv: ports.terminalEnv } : {}),
            // A terminal that waits for the person (Tynn #722, #1821): on its agent's row, whether a window is open now or not.
            ...(ports.terminalAsks ? { terminalAsks: (terminal) => { ports.terminalAsks!.opened(terminal); return ports.window.connected(); } } : {}),
            plugins: ports.plugins ?? { tools: () => [], guard: () => null, run: unavailable('a plugin tool') },
            ...(ports.processes ? { processes: ports.processes } : {}),
            ...(ports.flows ? { flows: ports.flows } : {}),
            ...(ports.mail ? { mail: ports.mail } : {}),
            ...(ports.playwright ? { playwright: ports.playwright } : {}),
            ...(ports.councils ? { councils: ports.councils, log: ports.log } : {}),
            ...(ports.pins ? { pins: ports.pins } : {}),
            ...(ports.agentMcp ? { agentMcp: ports.agentMcp, log: ports.log } : {}),
            ...(ports.computerLoad ? { computerLoad: ports.computerLoad } : {}),
            ...(ports.openedBy ? { openedBy: ports.openedBy } : {}),
            ...(ports.compliance ? { compliance: ports.compliance, log: ports.log } : {}),
            ...(ports.deploy ? { deploy: ports.deploy, log: ports.log } : {}),
            ...(ports.hosting ? { hosting: ports.hosting } : {}),
            ...(ports.workspaceTrusted ? { workspaceTrusted: ports.workspaceTrusted } : {}),
            ...(ports.agentHomes ? { agentHomes: ports.agentHomes } : {}),
            ...(ports.workspaceTrustedNow ? { workspaceTrustedNow: ports.workspaceTrustedNow } : {}),
            ...(ports.openInBrowser ? { openInBrowser: ports.openInBrowser } : {}),
            ...(ports.serviceExec ? { serviceExec: ports.serviceExec } : {}),
            // createAgent runs HERE (Tynn #1015): the person approves in the host's queue, the host's Add agent makes it.
            agents: { defaultAgentOf: (ws) => ports.registry.defaultAgentOf(ws), create: ports.createAgent ?? noCreate, ...(ports.nameWaits ? { nameWaits: ports.nameWaits } : {}), ...(ports.approvedInTynn ? { approvedInTynn: ports.approvedInTynn } : {}) },
            workspaceTabs: { write: unavailable('workspaceTabs'), sites: unavailable('workspaceTabs') },
            pages: { open: unavailable('pages') },
        }));
        // The action signal (the Dashboard row's "what it just did") for what runs HERE only: a forwarded call runs in the
        // window, which signals it there — signalled here too, it would show twice. hostRegistrations replaces a window
        // tool's handler and calls a host tool's own for what runs here (every host tool's action, `sites open` too since Tynn #1046 D2).
        const all = withActionSignal(tools0, resolveCaller, (agentId, kind, tool) => ports.signal(kind === 'replied'
            ? { kind: 'action', agentId, action: kind, context: 'In its Take Over window' }
            : { kind: 'action', agentId, action: kind, tool }));
        // The plugins' tools run HERE (ADF A3): the host has their plugins, so nothing of theirs is forwarded to a window.
        const pluginNames = new Set((ports.plugins?.tools() ?? []).map((ref) => `${ref.pluginId}.${ref.tool.name}`));
        const offered = hostRegistrations(all, { native: (name) => pluginNames.has(name), resolveCaller, window: ports.window, openFileLater: ports.openFileLater, ...(ports.capabilities ? { capabilities: ports.capabilities } : {}), ...(ports.forwardedCalls ? { forwardedCalls: ports.forwardedCalls } : {}) });
        // One plugin's tool must not stop every agent (Tynn #1230): what cannot be registered is left out, by name, and the rest is served.
        const reasons = new Map<string, string>();
        const servedAll = registrable(offered, (name) => pluginNames.has(name), (name, reason) => { reasons.set(name, reason); });
        for (const name of pluginNames) {
            if (!servedAll.some((r) => r.definition.name === name)) ports.log(`mcp: the plugin tool ${name} was left out: ${reasons.get(name) ?? 'its plugin does not fit Genie’s catalog'}`);
        }
        // Every call this server answers is the calling agent's to have ended by its Interrupt (Tynn #702), forwarded ones too.
        const known = withCallerDisagreements(servedAll, resolveCaller, ports.log);
        const served = ports.toolCalls ? withInterruptibleCalls(known, resolveCaller, ports.toolCalls) : known;
        tools = served.map((r) => describeMcpTool(r.definition.name, r.definition.description ?? '', r.visible !== undefined));
        servedNow = served;
        return served;
    };

    const open = async (otherPort: boolean): Promise<{ url: string }> => {
        server ??= (ports.makeServer ?? genieMcpServer)({
            registrations: build(),
            log: (line) => ports.log(`mcp: ${line}`),
            remember: {
                read: () => {
                    try {
                        const v = JSON.parse(readFileSync(ports.endpointFile, 'utf8')) as { port?: unknown; key?: unknown };
                        if (typeof v.port !== 'number') return null;
                        // An earlier Genie's says `token`: its port is kept and the key made anew. That Genie finds none in this one's and takes its own.
                        return typeof v.key === 'string' && v.key.length >= 32 ? { port: v.port, token: v.key } : { port: v.port };
                    } catch { return null; }
                },
                // Not waited for here (the server is already serving); stop() waits for it (Tynn #583).
                write: ({ port, token }) => { endpointWrite = endpointWrite.then(() => writeTextPrivate(ports.endpointFile, JSON.stringify({ port, key: token }))).catch((error: unknown) => ports.log(`mcp: could not remember its endpoint: ${error instanceof Error ? error.message : String(error)}`)); },
            },
        });
        return server.start({ otherPort });
    };
    const listening: McpListening = new McpListening({
        open,
        check: () => server!.verify(),
        changed: () => {
            if (listening.serving) ports.log(`mcp: serving ${server!.endpoint()?.url ?? ''} (${tools.length} tools)`);
            ports.changed?.();
        },
        log: ports.log,
    });
    /** What anyone is given: nothing before the server has answered its own question. */
    const endpoint = () => (listening.serving ? server?.endpoint() ?? null : null);

    // No window needed (ADF A3): the server starts with the host.
    const starting = listening.try();
    return {
        setView: async (next) => {
            view = next;
            ports.registry.setNames(new Map(Object.entries(next.workspaceNames ?? {})));
            await starting;
        },
        sessionServers: (record) => {
            const at = endpoint();
            if (at === null) throw new Error('Genie’s own MCP server is not serving yet');
            return genieMcpServers(at, book.keyFor(record.id));
        },
        endpoint,
        ready: async () => { await starting; },
        wait: () => listening.wait(),
        retry: () => { void listening.try(); },
        status: () => ({ endpoint: endpoint(), verified: listening.verified, tools }),
        stop: async () => {
            const ended = listening.stop();
            await server?.stop().catch(() => undefined);
            await ended;
            await endpointWrite;
        },
        refreshTools: () => {
            if (!server) return;
            try {
                server.setRegistrations(build());
                ports.log(`mcp: now serving ${tools.length} tools`);
            } catch (error) {
                // What was offered stays offered: a build that fails must not take every agent's tools away.
                ports.log(`mcp: the tools could not be rebuilt: ${error instanceof Error ? error.message : String(error)}`);
            }
        },
        registrations: () => servedNow,
    };
}
