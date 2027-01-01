import type { JsonObject, McpToolResult } from '@particle-academy/prism-mcp';
import { mcpRows } from '../core/agent-mcp.js';
import { appMcpAddress, appMcpOf, parseAppMcpEntry, withAppMcp, withoutAppMcp, type AppMcpChange, type AppMcpView, type AppSite } from '../core/app-mcp.js';
import { refusalWords } from '../core/approval-words.js';
import type { AgentRecord } from '../core/identity.js';
import { builtinToolDefinition, declareBuiltinTool, type BuiltinTool } from './builtin-tool.js';
import { callerFrom } from './mcp-callers.js';
import type { Caller, McpCall, Registration } from './mcp-tools.js';

/**
 * `agentMcp`: THE WORKSPACE'S DEFAULT AGENT MANAGES THE MCP SERVERS OF THE OTHER AGENTS THERE (Tynn #1033; the owner,
 * 2026-11-22: "workspace default agents need to be able to edit the mcp config for any of the other agents they spawn").
 *
 * - WHO: the workspace's default agent alone sees it (`visible`) and may call it (the handler checks again), and only on
 *   another agent of its own workspace.
 * - WHAT: `list`; `add` an app's server (core/app-mcp.ts: local only, no keys); `remove` one; switch any of its servers `on`
 *   or `off`. The same changes as in the agent's settings, made by the same operations of the host.
 * - THE PERSON DECIDES what gives an agent more: an add and an on ask them (`agents.mcp`, never auto-approved, as createAgent).
 *   For an agent this one did not create, or of which it is not known, every change asks.
 * - A yes is for what was shown, and for the agent that asked: the change is checked and made on the record as it is then, by an agent
 *   that is still the default one. A yes that comes to nothing says so to both: in the answer, and to the person in that chat.
 * - Every change says why; the host's log keeps who, what and why.
 */

export const AGENT_MCP_ACTION = 'agents.mcp';

export const AGENT_MCP_WORDS = {
    defaultOnly: 'Only this workspace’s default agent manages the MCP servers of its other agents.',
    notItself: 'This is for the other agents of your workspace. The person manages your own MCP servers in your settings.',
    noAgent: (name: string) => `Your workspace has no agent “${name}”. \`agentinbox list\` shows them.`,
    why: 'Say why (`why`): the person reads it, and it is kept with the change.',
    action: 'action is one of list, add, remove, on, off.',
    name: 'Name the server (`name`). `list` shows its servers.',
    unknown: (name: string) => `It has no MCP server “${name}”. \`list\` shows its servers.`,
    applies: (agent: string) => `It applies the next time ${agent} starts a session.`,
    noLonger: (caller: string) => `${caller} is no longer this workspace’s default agent, so nothing was changed.`,
    moved: (name: string) => `The MCP server “${name}” is not at the address that was asked about any more, so nothing was changed.`,
    cameToNothing: (why: string) => `You allowed a change to another agent’s MCP servers, and it came to nothing. ${why}`,
    asks: { mine: 'You created it: an add and an on ask the person, a remove and an off do not.', others: 'You did not create it: every change asks the person.' },
} as const;

type Done = { ok: true } | { ok: false; reason: string };

export interface AgentMcpToolDeps {
    /** A caller's session key (or terminal id) → the caller; `null` for one Genie does not know. */
    readonly resolveCaller: (key: string) => Caller | null;
    readonly roster: () => readonly AgentRecord[];
    readonly defaultAgentOf: (workspaceId: string) => string | null;
    readonly approve: (caller: Caller, action: typeof AGENT_MCP_ACTION, detail: string, call: McpCall | undefined) => Promise<'allowed' | 'denied' | 'expired'>;
    /** The workspace's Genie sites (what an add's `site` names). */
    readonly sites: (workspaceId: string) => readonly AppSite[];
    readonly workspaceMcpOff: (workspaceId: string) => readonly string[];
    /** What the workspace's apps serve now, for this agent (`agents.appMcp`). */
    readonly look: (agentId: string) => Promise<AppMcpView | { ok: false; reason: string }>;
    /** The host's own `agents.setAppMcp`, which checks it again. */
    readonly setAppMcp: (agentId: string, change: AppMcpChange) => Promise<Done>;
    /** The host's own `agents.setMcpServer`. */
    readonly setMcpServer: (agentId: string, name: string, on: boolean) => Promise<Done>;
    readonly log?: (line: string) => void;
    /** Words for the person, in the chat of this agent. */
    readonly tell?: (agentId: string, text: string) => void;
}

const ok = (payload: Record<string, unknown>): McpToolResult => ({ text: JSON.stringify({ ok: true, ...payload }), isError: false });
const err = (message: string): McpToolResult => ({ text: JSON.stringify({ ok: false, error: message }), isError: true });
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined);
const ACTIONS = ['list', 'add', 'remove', 'on', 'off'] as const;
/** The tool's own arguments; everything else an `add` names is the server, and is checked as one. */
const OWN_ARGS = new Set(['action', 'agent', 'why', 'terminalId']);

export function agentMcpTools(deps: AgentMcpToolDeps): Registration[] {
    const isDefault = (caller: Caller | null): boolean => caller !== null && deps.defaultAgentOf(caller.workspaceId) === caller.agentId;

    const tool: Registration = {
        definition: builtinToolDefinition(AGENT_MCP_TOOL),
        visible: ({ headers }) => {
            const key = headers['mcp-param-genie-session'] ?? headers['genie-session'];
            return typeof key === 'string' && isDefault(deps.resolveCaller(key));
        },
        handler: async (args: JsonObject, context) => {
            const caller = callerFrom(args, context.headers, deps.resolveCaller);
            if (typeof caller === 'string') return err(caller);
            if (!isDefault(caller)) return err(AGENT_MCP_WORDS.defaultOnly);
            const action = ACTIONS.find((a) => a === str(args.action));
            if (action === undefined) return err(AGENT_MCP_WORDS.action);
            const named = str(args.agent) ?? '', ws = caller.workspaceId;
            const target = deps.roster().find((a) => a.workspaceId === ws && (a.name === named || a.id === named));
            if (!target) return err(AGENT_MCP_WORDS.noAgent(named));
            if (target.id === caller.agentId) return err(AGENT_MCP_WORDS.notItself);
            const sites = deps.sites(ws), mine = target.createdBy === caller.agentId;
            const applies = AGENT_MCP_WORDS.applies(target.name);
            const own = appMcpOf(target).map((e) => e.name);
            /** Where one of its apps' servers is, as the person reads it. `null`: it is none of them. */
            const addressOf = (record: AgentRecord | undefined, name: string): string | null => { const e = record && appMcpOf(record).find((one) => one.name === name); return e ? appMcpAddress(e, sites) : null; };
            const rows = mcpRows({ ...target, mcpSeen: [...(target.mcpSeen ?? []), ...own] }, deps.workspaceMcpOff(ws));

            if (action === 'list') {
                const now = await deps.look(target.id);
                return ok({
                    agent: target.name,
                    servers: rows.map((r) => ({ name: r.name, on: r.on, ...(r.required ? { required: true } : {}) })),
                    ...('ok' in now ? { apps: now.reason } : { trusted: now.trusted, apps: now.servers, found: now.found.map(({ add, label, url, state }) => ({ ...add, from: label, address: url, state })) }),
                    asks: mine ? AGENT_MCP_WORDS.asks.mine : AGENT_MCP_WORDS.asks.others,
                    applies,
                });
            }

            const why = str(args.why);
            if (why === undefined) return err(AGENT_MCP_WORDS.why);
            /** Asked where it must be, then made. */
            const change = async (words: { ask: string; what: string; undone: string }, asks: boolean, make: () => Promise<Done>, answer: Record<string, unknown>): Promise<McpToolResult> => {
                if (asks) {
                    const verdict = await deps.approve(caller, AGENT_MCP_ACTION, `${words.ask}. Why: ${why}`, context);
                    if (verdict !== 'allowed') return err(refusalWords(verdict, words.what, words.undone));
                }
                const made = isDefault(caller) ? await make() : { ok: false as const, reason: AGENT_MCP_WORDS.noLonger(caller.agentName) };
                if (!made.ok) { if (asks) deps.tell?.(caller.agentId, AGENT_MCP_WORDS.cameToNothing(made.reason)); return err(made.reason); }
                deps.log?.(`agent mcp changed agent=${target.id} by=${caller.agentId} ${action} ${JSON.stringify(Object.values(answer)[0])}${answer['address'] === undefined ? '' : ` address=${JSON.stringify(answer['address'])}`} why=${JSON.stringify(why)}`);
                return ok({ agent: target.name, ...answer, why, applies });
            };
            const undone = `${target.name}’s MCP servers are as they were`;

            if (action === 'add') {
                const input = Object.fromEntries(Object.entries(args).filter(([key]) => !OWN_ARGS.has(key)));
                const parsed = parseAppMcpEntry(input, sites, target);
                if (!parsed.ok) return err(parsed.reason);
                const { entry } = parsed, next = withAppMcp(target, entry);
                if (!next.ok) return err(next.reason);
                const address = appMcpAddress(entry, sites);
                return change({ ask: `Give ${target.name} the MCP server “${entry.name}” (${address})`, what: 'adding the MCP server', undone }, true, () => deps.setAppMcp(target.id, { add: entry }), { added: entry.name, address });
            }

            const server = str(args.name);
            if (server === undefined) return err(AGENT_MCP_WORDS.name);
            if (action === 'remove') {
                const next = withoutAppMcp(target, server);
                if (!next.ok) return err(next.reason);
                return change({ ask: `Take the MCP server “${server}” away from ${target.name}`, what: 'removing the MCP server', undone }, !mine, () => deps.setAppMcp(target.id, { remove: server }), { removed: server });
            }
            if (!rows.some((r) => r.name === server)) return err(AGENT_MCP_WORDS.unknown(server));
            const on = action === 'on', address = on ? addressOf(target, server) : null;
            return change({ ask: `Switch the MCP server “${server}”${address === null ? '' : ` (${address})`} ${action} for ${target.name}`, what: `switching the MCP server ${action}`, undone }, on || !mine, async () => {
                // The person said yes to the address on the card.
                if (on && addressOf(deps.roster().find((a) => a.id === target.id), server) !== address) return { ok: false, reason: AGENT_MCP_WORDS.moved(server) };
                return deps.setMcpServer(target.id, server, on);
            }, { switched: server, on, ...(address === null ? {} : { address }) });
        },
    };
    return [tool];
}

// ---------------------------------------------------------------- compiled declarations (ADF A2, Tynn #446)
// What this tool IS, as data: the catalog registers it (main/genie-catalog.ts); the factory above binds its handler.
export const AGENT_MCP_TOOL: BuiltinTool = declareBuiltinTool(
    'agentMcp',
    'Manage the MCP servers of another agent in your workspace (you are its default agent). `list {agent}` shows its servers, and the MCP servers that the apps of this workspace serve now (its running sites and background processes). `add {agent, site, path?, name?, why}` or `add {agent, url, name?, why}` gives it one: a local address only, and none that needs a key. `remove {agent, name, why}` takes one away; `on`/`off {agent, name, why}` switches any of its servers. The person decides on an add and an on, and on every change to an agent you did not create. Each change applies the next time that agent starts a session.',
    {
        type: 'object',
        properties: {
            action: { type: 'string', enum: [...ACTIONS] },
            agent: { type: 'string', description: 'The agent’s name in your workspace.' },
            site: { type: 'string', description: 'add: one of the workspace’s sites (its name or .gen address); `sites list` shows them.' },
            path: { type: 'string', description: 'add with site: where the app serves MCP, /mcp when left out.' },
            url: { type: 'string', description: 'add: a local address, http://127.0.0.1:<port>/mcp, or https://<name>.gen/<path> of a site here.' },
            name: { type: 'string', description: 'The server’s name. For add it may be left out.' },
            why: { type: 'string', description: 'Why, in a sentence: the person reads it. Needed for every change.' },
        },
        required: ['action', 'agent'],
    },
    'Agent MCP servers'
);
/** This module's tools, in the order its factory returns them. */
export const AGENT_MCP_TOOLS: readonly BuiltinTool[] = [AGENT_MCP_TOOL];
