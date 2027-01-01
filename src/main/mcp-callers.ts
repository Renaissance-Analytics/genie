import { randomBytes } from 'node:crypto';
import type { McpServer } from '@particle-academy/prism-acp';
import type { AgentId, AgentRecord } from '../core/identity.js';
import type { Caller, Registration } from './mcp-tools.js';
import { OS_WORKSPACE } from '../core/os-agent.js';

/**
 * WHO IS CALLING GENIE'S MCP, for an agent SESSION: Genie configures it with a key in its own header (`SESSION_HEADER`). A Take
 * Over window has the id minted for that one window there (Tynn #1230, take-over-launch.ts). Each
 * agent gets its own key here — random, not derived from its id, stable for the run — and the key resolves back to
 * that agent. A key nobody minted resolves to nothing: Genie never guesses who is calling.
 */
export class CallerBook {
    readonly #byAgent = new Map<string, string>();
    readonly #byKey = new Map<string, string>();

    keyFor(agentId: string): string {
        const known = this.#byAgent.get(agentId);
        if (known) return known;
        const key = `session-${randomBytes(16).toString('hex')}`;
        this.#byAgent.set(agentId, key);
        this.#byKey.set(key, agentId);
        return key;
    }

    agentFor(key: string): string | null {
        return this.#byKey.get(key) ?? null;
    }
}

/**
 * The agent a session key belongs to, as a caller of Genie's tools: its workspace's path, or — for genie, the workstation
 * agent, which belongs to no workspace record — its own home. `null` for a key nobody minted or an agent that is gone.
 * Normal Genie and doctor mode both resolve sessions through this one function: the first version lived in main.ts,
 * required a workspace record, and so answered "Genie does not know this session" to every call genie itself made.
 */
export function sessionCallerOf(book: CallerBook, key: string, look: { find(id: AgentId): AgentRecord | null; workspace(id: string): { path: string } | null }, osaDir: string): Caller | null {
    const id = book.agentFor(key);
    const record = id ? look.find(id as AgentId) : null;
    if (!record) return null;
    const path = record.workspaceId === OS_WORKSPACE ? osaDir : look.workspace(record.workspaceId)?.path ?? null;
    return path === null ? null : { agentId: record.id, agentName: record.name, workspaceId: record.workspaceId, workspacePath: path };
}

/**
 * The header that carries a session's key. NOT `Mcp-Param-terminalId`: that is the header the spec's `x-mcp-header`
 * mirror fills from the model's own `terminalId` argument, and Claude wrote an invented id over Genie's key there
 * (measured 2026-10-13: "terminal genie is not one Genie knows"). No tool declares this one as a mirror, so the model
 * cannot write it. prism-mcp-server hands every `Mcp-Param-*` header to a handler unprefixed and lower-cased (README):
 * the handler reads it as `genie-session`.
 */
export const SESSION_HEADER = 'Mcp-Param-Genie-Session';

/**
 * The header Genie's own Stop hook marks its report with: a turn ended in a Take Over window. That is a reply, not a finish, so it is
 * told apart from an `imDone` the agent calls itself. A handler reads it as `genie-turn-end`; no tool declares it, so no model sends it.
 */
export const TURN_END_HEADER = 'Mcp-Param-Genie-Turn-End';

/** Whether this call is the Stop hook's report, with nothing handed over. */
export function isTurnEndReport(args: Readonly<Record<string, unknown>>, headers: Readonly<Record<string, string>>): boolean {
    return headers['genie-turn-end'] === '1' && args['handoff'] === undefined;
}

/**
 * WHO SENDS A CALL ONCE AND NEVER LOOKS AT THE ANSWER (Tynn #1629). Any other call is not begun when its caller has gone before it could
 * be; what these say is as true late as on time, and nobody says it again. All of them, each with its reason. (Sites, processes and scripts
 * write to their own door, main/app-inbox-service.ts, not to this one.)
 */
export const SENDS_AND_GOES: ReadonlyArray<{ readonly who: string; readonly why: string; readonly is: (tool: string, args: Readonly<Record<string, unknown>>, headers: Readonly<Record<string, string>>) => boolean }> = [
    { who: 'the Stop hook of a Take Over window', why: 'a turn has ended, however late that is heard; the CLI may end a hook that takes too long',
        is: (tool, args, headers) => tool === 'imDone' && isTurnEndReport(args, headers) },
    { who: 'the Stop hook as Genie wrote it up to 2.0.0-beta.69', why: 'the same, from a folder whose settings were not written anew yet: it has no header of its own, so it is any `imDone` of a window that hands nothing over',
        is: (tool, args, headers) => tool === 'imDone' && args['handoff'] === undefined && headers['genie-session'] === undefined },
];

/**
 * Genie's server as a session's `mcpServers` entry (prism-acp 0.7.0): HTTP on the loopback, the endpoint's bearer
 * token, and the agent's caller key in `SESSION_HEADER`. No endpoint (the server is not up) = no entry.
 */
export function genieMcpServers(endpoint: { url: string; token: string } | null, callerKey: string): McpServer[] {
    if (!endpoint) return [];
    return [{ type: 'http', name: 'genie', url: endpoint.url, headers: [{ name: 'Authorization', value: `Bearer ${endpoint.token}` }, { name: SESSION_HEADER, value: callerKey }] }];
}

/**
 * Who is calling, for EVERY Genie tool — the one check (five copies had drifted three ways). A session key, when the
 * request carries one, IS the caller and whatever `terminalId` the model sent is ignored; otherwise the `terminalId` a
 * plain terminal passes (prism has already moved a mirrored `Mcp-Param-terminalId` into it). The caller, or the
 * error to answer with.
 */
export function callerFrom<C>(args: Readonly<Record<string, unknown>>, headers: Readonly<Record<string, string>>, resolve: (id: string) => C | null): C | string {
    const session = headers['genie-session'];
    if (typeof session === 'string') {
        return resolve(session) ?? 'Genie does not know this session: it was started by an earlier run of Genie, or its agent is gone. Restart the agent; nothing was done';
    }
    const terminalId = typeof args.terminalId === 'string' ? args.terminalId : headers.terminalid;
    if (!terminalId) return 'Genie could not tell who is calling: a Genie session is known by its session (leave terminalId out); an agent in a plain terminal passes the value of GENIE_TERMINAL_ID';
    return resolve(terminalId) ?? `terminal ${terminalId} is not one Genie knows; nothing was done`;
}

/**
 * THE CONNECTION AND THE ID A CALL PASSES NAME TWO DIFFERENT CALLERS (Tynn #1230): `callerFrom` takes the connection's, and this says
 * so in the log, once for each pair and tool.
 */
export function withCallerDisagreements(registrations: readonly Registration[], resolve: (id: string) => { readonly agentId: string; readonly agentName: string } | null, log: (line: string) => void): Registration[] {
    const said = new Set<string>();
    return registrations.map((r) => ({
        ...r,
        handler: async (args, context) => {
            const session = context.headers?.['genie-session'], passed = args.terminalId;
            if (typeof session === 'string' && typeof passed === 'string' && passed !== session) {
                const caller = resolve(session), other = resolve(passed);
                const line = caller === null || other?.agentId === caller.agentId ? null
                    : `mcp: ${r.definition.name} was called on ${caller.agentName}’s connection with the terminal id of ${other?.agentName ?? 'nobody Genie knows'}; it is taken for ${caller.agentName}`;
                if (line !== null && !said.has(line)) { said.add(line); log(line); }
            }
            return r.handler(args, context);
        },
    }));
}
