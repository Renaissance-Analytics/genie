import type { JsonObject, McpToolResult } from '@particle-academy/prism-mcp';
import { callerFrom } from './mcp-callers.js';
import type { Caller, McpCall, Registration, ToolContext } from './mcp-tools.js';
import { NO_PAGES_HERE, notAvailableHere, type HostCapabilities } from '../core/host-runtime.js';

/**
 * WHICH OF GENIE'S TOOLS RUN IN GENIE-HOST, AND WHAT THE REST DO (the host split, P3.1: plan §11d).
 *
 * Genie's MCP server lives in genie-host, so an agent keeps its tools when the window closes. The tools whose world is
 * the host's own — the stores agents write to, the sessions, the processes, flows, terminals, sites and services — run
 * here, including the enabled plugins' tools, createAgent (Tynn #1015) and checkIssues (Tynn #934 task #1474). The others (pages, workspace tabs, openFileForUser) still need
 * what only the window has, so their calls are FORWARDED to it whole, with the caller the host resolved; the window runs
 * today's handler. With no window the agent is told at once, in words; a window that closes mid-call answers the same
 * way. `sites open` was a window action until Tynn #1046 D2: it opens in genie-host's own browser now.
 */

/** The tools the host answers itself. Everything else is the window's (forwarded). */
// `processes` since P3.3c (the book, its scheduler and the supervisor are the host's), `flows` since P3.3d,
// `manageTerminals` since P3.3e (the terminals are the host's), `sites` and `services` since Tynn #444 (P5a moved the sites,
// the supervisor and the service engines here; until then every call went to the window, and on beta.60 none arrived).
// `mail` from its start (Genie Mail G6, Tynn #492): the inbox book and the shared Mailpit are the host's.
// `createAgent` since Tynn #1015: the approval queue and the registry are the host's, so it works with no window.
// `checkIssues` since Tynn #934 task #1474: IssueWatch is the host's (P5c), so an agent and a flow's step ask it with no window.
export const HOST_NATIVE_TOOLS: ReadonlySet<string> = new Set(['agentinbox', 'ForceTheQuestion', 'imDone', 'lists', 'plan', 'knowledge', 'thumbsUp', 'processes', 'flows', 'manageTerminals', 'sites', 'services', 'mail', 'playwright', 'createAgent', 'checkIssues', 'council', 'compliance', 'computerLoad', 'pin', 'agentMcp', 'deploy']);

/**
 * The actions of a host tool that still need the WINDOW: forwarded to it like a window tool, the rest answered here. None
 * now: `sites open` runs in genie-host's own browser (Tynn #1046 D2), and service commands run in the host.
 */
export const WINDOW_ACTIONS: Readonly<Record<string, ReadonlySet<string>>> = {};

/** Whether this call runs in the window: every window tool's, and a host tool's window action. */
export function runsInWindow(name: string, args: JsonObject): boolean {
    if (!HOST_NATIVE_TOOLS.has(name)) return true;
    const actions = WINDOW_ACTIONS[name];
    return actions !== undefined && typeof args.action === 'string' && actions.has(args.action);
}

/** What the window is handed: the tool, its arguments and headers as the agent sent them, and who the host says is calling. */
export interface ForwardedToolCall {
    readonly name: string;
    readonly args: JsonObject;
    readonly headers: Readonly<Record<string, string>>;
    readonly caller: Caller | null;
    /** The call's id in the host while it is forwarded: the window's approval asks under it (genie#1360). */
    readonly callId?: string;
}

export interface HostToolsOptions {
    /** Further tools this host runs itself: its plugins' (ADF A3, host-mcp.ts). Absent = only HOST_NATIVE_TOOLS. */
    readonly native?: (name: string) => boolean;
    readonly resolveCaller: (id: string) => Caller | null;
    readonly window: {
        connected(): boolean;
        /** The window runs the tool; rejects when there is none, or when it closes before it answers. */
        call(call: ForwardedToolCall): Promise<McpToolResult>;
    };
    /** openFileForUser with no window: kept, and shown when the next window connects. */
    readonly openFileLater: (call: ForwardedToolCall) => void;
    /** The agent's calls while they are forwarded, by id: an approval the window's tool asks is tied to its call. */
    readonly forwardedCalls?: Map<string, McpCall>;
    /**
     * What this host can have (core/host-runtime.ts hostCapabilities, P10.1d). Absent = a window and a browser, as in the
     * app. With no window every forwarded tool answers "not available on this host"; with no browser, `pages` does.
     */
    readonly capabilities?: Pick<HostCapabilities, 'window' | 'browser'>;
}

/** What a window tool answers when there is no window. The agent reads it; nothing was done. */
export function windowClosedRefusal(name: string): string {
    return `${name} runs in Genie's window, which is closed. Nothing was done. Ask the person to open Genie, then call ${name} again.`;
}

function windowLostRefusal(name: string, why: string): string {
    return `${name}: Genie's window closed before it answered (${why}), so it may or may not have been done — check before calling it again.`;
}

/**
 * Every registration as the host serves it: the host's own tools as they are, every other one forwarded to the window —
 * and a host tool's window actions (`WINDOW_ACTIONS`) forwarded, its other actions run here.
 */
export function hostRegistrations(all: readonly Registration[], options: HostToolsOptions): Registration[] {
    let seq = 0;
    const can = options.capabilities ?? { window: true, browser: true };
    return all.map((r) => {
        const name = r.definition.name;
        // A plugin's tool, when this host has the plugins (ADF A3): its own, like the host-native ones.
        if (options.native?.(name) === true) return r;
        if (HOST_NATIVE_TOOLS.has(name) && WINDOW_ACTIONS[name] === undefined) return r;
        const forward = async (args: JsonObject, context: ToolContext): Promise<McpToolResult> => {
            const resolved = callerFrom(args, context.headers, options.resolveCaller);
            // Never on this host (P10.1d): nothing is forwarded, run or kept, and never "open Genie" — there is none to open.
            if (name === 'pages' && !can.browser) return { text: NO_PAGES_HERE, isError: true };
            if (!can.window) return { text: notAvailableHere(name, 'a Genie window'), isError: true };
            // Nobody Genie knows is refused here, as a host tool refuses it: nothing of theirs is kept or reaches a window.
            if (typeof resolved === 'string') return { text: resolved, isError: true };
            const call: ForwardedToolCall = { name, args, headers: { ...context.headers }, caller: resolved };
            if (!options.window.connected()) {
                if (name === 'openFileForUser') {
                    options.openFileLater(call);
                    return { text: "Genie's window is closed; the file opens when Genie is next opened.", isError: false };
                }
                return { text: windowClosedRefusal(name), isError: true };
            }
            const callId = `fwd-${++seq}`;
            options.forwardedCalls?.set(callId, { signal: context.signal, progress: context.progress });
            try {
                return await options.window.call({ ...call, callId });
            } catch (error) {
                return { text: windowLostRefusal(name, error instanceof Error ? error.message : String(error)), isError: true };
            } finally {
                options.forwardedCalls?.delete(callId);
            }
        };
        const handler = HOST_NATIVE_TOOLS.has(name)
            ? (args: JsonObject, context: ToolContext) => (runsInWindow(name, args) ? forward(args, context) : r.handler(args, context))
            : forward;
        return { ...r, handler };
    });
}
