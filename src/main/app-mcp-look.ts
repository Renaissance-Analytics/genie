import { appMcpAddress, appMcpOf, appMcpPlaces, appMcpReach, type AppMcpAnswer, type AppMcpState, type AppMcpView, type AppProcess, type AppRoute, type AppSite } from '../core/app-mcp.js';
import type { AgentRecord } from '../core/identity.js';

/**
 * WHICH MCP SERVERS THE APPS OF A WORKSPACE SERVE NOW (Tynn #1033): each address is asked the first question of MCP
 * (`initialize`), and only what answers it is offered. Asked when the person opens the list or presses Look again, never on a
 * timer. Only loopback addresses get here (core/app-mcp.ts), and a redirect is not followed off them.
 */

/** A dev server that compiles on its first request is slow once; longer than this is no answer. */
export const ASK_MS = 4_000;
/** An answer to `initialize` is far smaller. */
const MOST = 65_536;

const QUESTION = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'genie', version: '2' } } });

/** Does this text hold MCP's answer? As plain JSON, or as an event of a stream that is still open. */
function isAnswer(text: string): boolean {
    const parts = [text, ...text.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5))];
    return parts.some((part) => {
        try { return typeof (JSON.parse(part) as { result?: { protocolVersion?: unknown } } | null)?.result?.protocolVersion === 'string'; } catch { return false; }
    });
}

export async function askMcp(url: string, ask: typeof fetch = fetch, ms = ASK_MS): Promise<AppMcpAnswer> {
    const ends = new AbortController(), timer = setTimeout(() => ends.abort(), ms);
    try {
        const response = await ask(url, { method: 'POST', redirect: 'manual', signal: ends.signal, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: QUESTION });
        if (response.status === 401 || response.status === 403) return 'locked';
        if (!response.ok || response.body === null) return 'silent';
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let text = '';
        for (;;) {
            const { done, value } = await reader.read();
            text += decoder.decode(value, { stream: !done });
            if (isAnswer(text)) {
                // The session it opened for the question is closed again.
                const session = response.headers.get('mcp-session-id');
                if (session !== null) void ask(url, { method: 'DELETE', redirect: 'manual', signal: AbortSignal.timeout(ms), headers: { 'mcp-session-id': session } }).catch(() => {});
                return 'answers';
            }
            if (done || text.length > MOST) return 'silent';
        }
    } catch {
        return 'silent';
    } finally {
        clearTimeout(timer);
        ends.abort();
    }
}

export interface AppMcpLookPorts {
    sites(workspaceId: string): readonly AppSite[];
    routes(): readonly AppRoute[];
    /** The workspace's background processes that run now. */
    processes(workspaceId: string): readonly AppProcess[];
    /** Those of every other workspace: their ports are theirs. */
    elsewhere?(workspaceId: string): readonly AppProcess[];
    trusted(workspaceId: string): boolean;
    ask?(url: string): Promise<AppMcpAnswer>;
}

export async function lookForAppMcp(record: Pick<AgentRecord, 'workspaceId' | 'appMcp' | 'mcpSeen'>, ports: AppMcpLookPorts): Promise<AppMcpView> {
    const sites = ports.sites(record.workspaceId), routes = ports.routes(), ask = ports.ask ?? askMcp;
    const trusted = ports.trusted(record.workspaceId);
    const state = async (at: ReturnType<typeof appMcpReach>): Promise<AppMcpState> => ('why' in at ? at.why : trusted ? ask(at.url) : 'not-asked');
    // Nothing is asked of the apps of a workspace nobody trusts.
    const places = trusted ? appMcpPlaces(record, sites, routes, ports.processes(record.workspaceId), ports.elsewhere?.(record.workspaceId)) : [];
    const [servers, asked] = await Promise.all([
        Promise.all(appMcpOf(record).map(async (entry) => ({ name: entry.name, address: appMcpAddress(entry, sites), state: await state(appMcpReach(entry, sites, routes)) }))),
        Promise.all(places.map(async ({ ask: url, ...place }) => ({ ...place, state: await ask(url) }))),
    ]);
    const found = asked.flatMap((place) => (place.state === 'silent' ? [] : [{ ...place, state: place.state }]));
    const silent = [...new Set(asked.map((p) => p.label))].filter((label) => !found.some((f) => f.label === label));
    return { trusted, servers, found, silent };
}
