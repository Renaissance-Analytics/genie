import { request as httpRequest } from 'node:http';
import { LoopbackHttpTransport, Server, type ServerTransport } from '@particle-academy/prism-mcp-server';
import { McpPortError, plainListenRefusal } from './mcp-listening.js';
import { maskKeys } from '../core/account-key.js';
import { LoopHold } from './loop-hold.js';
import { SENDS_AND_GOES } from './mcp-callers.js';
import type { Registration, ToolHandler } from './mcp-tools.js';

/**
 * GENIE'S OWN MCP SERVER (§6.9): prism-mcp-server on a loopback HTTP transport — a literal 127.0.0.1 address,
 * POST-only, stateless, a 256-bit bearer minted at listen — serving every Genie tool registration.
 *
 * A LONG CALL IS A STREAM (genie#1360, prism-mcp-server 0.4.0+): a `tools/call` that accepts `text/event-stream` is
 * answered as SSE — opened at once, a heartbeat every 10 s, the result as the last event. Claude Code drops any call
 * whose response says nothing for 60 s (measured: every wait past 60 s failed at 61.9 s on one held JSON body), so a
 * 10-minute `agentinbox receive wait` or a 30-minute approval needs the stream. A JSON-only client (Codex) keeps its
 * one JSON body.
 *
 * A WAITING CALL KEEPS SAYING SO — PRISM DOES IT (prism-mcp-server 0.5.0). Claude Code also aborts a call that "sent no
 * response or progress for 302s" (measured, claude 2.1.314), and heartbeat comments do not count. prism sends a
 * keepalive `notifications/progress` every 30 s on a streamed call that carries a progressToken, repeating the
 * handler's latest message. Genie relies on that and repeats nothing itself: a wait reports what it waits for once
 * (`ToolProgress`). Genie used to wrap every handler in its own 30 s repeat (#1364); a test fails if one comes back.
 *
 * The URL and the token become `GENIE_MCP_URL` / `GENIE_MCP_TOKEN` in every terminal's environment and the endpoint
 * config sync writes into a workspace.
 *
 * "Native transport verified at boot" (§6.4): `verify()` is a REAL `server/discover` through the server's
 * own door — over the loopback it is an HTTP request with the bearer, like a client's first probe; over an
 * in-memory transport it is the transport's own request. The answer is the one revision served, or a reason.
 *
 * IT CAN BE STARTED AGAIN (Tynn #1230, mcp-listening.ts): `start` closes the door it had and opens one anew, with the same
 * token, so a port that would not open or does not answer is followed by another without Genie being restarted.
 */

export interface GenieMcpServerInput {
    readonly registrations: readonly Registration[];
    /** A call that was not begun, by its tool's name (Tynn #1629). */
    readonly log?: ((line: string) => void) | undefined;
    /** Whether the loop is at what came in during a long hold (a test: its own clock, or a shorter hold). */
    readonly hold?: LoopHold | undefined;
    /** An in-memory transport for tests; absent = the real loopback. */
    readonly transport?: ServerTransport | undefined;
    /** How long the self-check waits for an answer (a test). */
    readonly checkTimeoutMs?: number | undefined;
    /** 0 lets the OS pick; the URL carries the port actually bound. */
    readonly port?: number | undefined;
    /**
     * The endpoint remembered across launches (a private file in Genie's home). Reused when present, so the URLs and
     * tokens config sync wrote stay valid; written when a new port or token had to be taken. A port with no token gets a new one.
     * Absent = random each time.
     */
    readonly remember?: { read(): { port: number; token?: string } | null; write(value: { port: number; token: string }): void } | undefined;
}

export type Verification = { ok: true; versions: readonly string[] } | { ok: false; reason: string; /** It only ran out of time: the host may have been too busy to answer itself. */ timedOut?: true };

export interface GenieMcpServer {
    /** Open the door, or (Tynn #1230) close it and open one again: `otherPort` = not the one it had. */
    start(options?: { readonly otherPort?: boolean }): Promise<{ url: string; token: string }>;
    stop(): Promise<void>;
    /** `null` until started and after stopped — config sync and terminals read this, never a stale URL. */
    endpoint(): { url: string; token: string } | null;
    verify(): Promise<Verification>;
    /**
     * Serve these tools from the next request on (ADF A6, Tynn #450): the same door, the same URL and token. A call
     * already running finishes on what it started on.
     */
    setRegistrations(registrations: readonly Registration[]): void;
}

/**
 * A call and the word that its caller has gone come one after the other: when both lay there while the host was busy, the call is read some
 * turns of the loop before that word (Tynn #1629; measured: 3 at most on Linux and 2 on Windows, however long the hold). So long a call that
 * waited through a long hold (loop-hold.ts) waits before it begins; every other one begins at once. The count is close, not exact, when
 * very many calls come at once. A caller that ended only its own side reads like one that has gone: after such a hold its call is not
 * begun either.
 */
const GONE_TURNS = 4;

const NOT_LISTENING = 'the MCP server is not listening';
/** The self-check answers in milliseconds; a host busy with its start may take seconds. */
const CHECK_TIMEOUT_MS = 10_000;
/** A tool set's Server answers through `handle`; only the one door below ever listens. */
const NEVER_LISTENS: ServerTransport = { listen: async () => { throw new Error('this Server is answered through its door'); }, close: async () => {} };

/** The self-check's limit passed with no answer. */
class OutOfTime extends Error {}

/**
 * The registrations an MCP server takes. prism refuses a tool whose `x-mcp-header` parameters it cannot send (the name of
 * Genie's own `terminalId` header, a name no header may have, a list or an object), and an installed plugin's manifest can
 * say any of these (Tynn #1230). A tool `mayLeaveOut` allows is then left out by name; one of Genie's own is a fault and throws.
 */
export function registrable(registrations: readonly Registration[], mayLeaveOut: (name: string) => boolean, leftOut: (name: string, reason: string) => void): Registration[] {
    const trial = new Server({ server: 'genie', transport: NEVER_LISTENS });
    return registrations.filter((r) => {
        try {
            trial.register(r.definition, r.handler as never);
            return true;
        } catch (error) {
            if (!mayLeaveOut(r.definition.name)) throw error;
            leftOut(r.definition.name, error instanceof Error ? error.message : String(error));
            return false;
        }
    });
}

/** One POST to this server's own door, straight to 127.0.0.1: never through a proxy, and never waited on for ever (Tynn #1230). */
function askLoopback(endpoint: { url: string; token: string }, body: string, timeoutMs: number): Promise<{ status: number; text: string }> {
    return new Promise((resolve, reject) => {
        const limit = AbortSignal.timeout(timeoutMs);
        const failed = (error: Error) => reject(limit.aborted ? new OutOfTime(`no answer in ${timeoutMs / 1000} s`) : error);
        const req = httpRequest(endpoint.url, { method: 'POST', agent: false, signal: limit,
            headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), authorization: `Bearer ${endpoint.token}` } }, (res) => {
            const parts: Buffer[] = [];
            res.on('data', (part: Buffer) => parts.push(part));
            res.once('error', failed);
            res.once('end', () => resolve({ status: res.statusCode ?? 0, text: Buffer.concat(parts).toString('utf8') }));
        });
        req.once('error', failed);
        req.end(body);
    });
}

export function genieMcpServer(input: GenieMcpServerInput): GenieMcpServer {
    /*
     * ONE DOOR, A REPLACEABLE TOOL SET (ADF A6, Tynn #450). prism's Server registers tools once and has no unregister, so
     * the transport is bound here, once, and answers from whichever Server holds the tools now. A package installed,
     * updated, disabled or removed builds a new one and swaps it in whole: there is no moment with half of each, the URL
     * and token do not move, and a call already running finishes on the Server it started on.
     */
    const hold = input.hold ?? new LoopHold();
    const serving = (registrations: readonly Registration[]): Server => {
        const s = new Server({ server: 'genie', transport: NEVER_LISTENS });
        for (const r of registrations) {
            const visible = r.visible;
            // WHAT AN AGENT HANDS OVER HAS NO API KEY IN IT (Tynn #1452): its mail, its handoff, a note, whatever tool it is, here for all.
            const begin: ToolHandler = (args, context) => r.handler(maskKeys(args), context);
            // NOTHING IS DONE FOR A CALLER THAT HAS GONE (Tynn #1629): it took its call for failed, and may have asked again or done without.
            const handler: ToolHandler = async (args, context) => {
                if (!hold.catchingUp() || SENDS_AND_GOES.some((s) => s.is(r.definition.name, args, context.headers ?? {}))) return begin(args, context);
                const signal = context.signal;
                for (let i = 0; signal && !signal.aborted && i < GONE_TURNS; i += 1) await new Promise<void>((next) => { setImmediate(next); });
                if (!signal?.aborted) return begin(args, context);
                input.log?.(`tool call not begun, its caller had gone: ${r.definition.name}`);
                return { text: 'Not begun: the caller had gone.', isError: true };
            };
            if (visible) s.register(r.definition, handler as never, { visible: (context: { headers: Record<string, string> }) => visible(context) });
            else s.register(r.definition, handler as never);
        }
        return s;
    };
    // `abortOnDisconnect` (genie#1360): a client that goes away fires its call's signal, so the wait behind it — an
    // approval, `services exec`, `agentinbox receive wait` — is withdrawn instead of running on for nobody.
    const door = (options: { port: number; token?: string }): ServerTransport => input.transport ?? new LoopbackHttpTransport({ ...options, abortOnDisconnect: true });
    let current = serving(input.registrations);
    const answer = (request: Parameters<Server['handle']>[0]) => current.handle(request);
    let kept: { port: number; token?: string } | null = input.remember?.read() ?? null;
    let token = kept?.token;
    let transport: ServerTransport | null = null;
    let endpoint: { url: string; token: string } | null = null;
    let stopped = false;

    const discover = async (): Promise<unknown> => {
        if (!endpoint) throw new Error(NOT_LISTENING);
        if (input.transport && 'request' in input.transport && typeof (input.transport as { request?: unknown }).request === 'function') {
            return (input.transport as { request: (r: { method: string }) => Promise<unknown> }).request({ method: 'server/discover' });
        }
        const res = await askLoopback(endpoint, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'server/discover' }), input.checkTimeoutMs ?? CHECK_TIMEOUT_MS);
        if (res.status !== 200) throw new Error(`server/discover answered ${res.status}`);
        const body = JSON.parse(res.text) as { result?: unknown; error?: { message?: string } };
        if (body.error) throw new Error(body.error.message ?? 'server/discover failed');
        return body.result;
    };

    return {
        start: async ({ otherPort = false } = {}) => {
            endpoint = null;
            await transport?.close();
            transport = null;
            // The port it had; else a new one with the SAME token (so only the port in synced files changes); else both new.
            const doors: Array<{ port: number; token?: string }> = input.transport ? [{ port: 0 }] : [
                ...(kept && !otherPort ? [{ port: kept.port, ...(token === undefined ? {} : { token }) }] : []),
                { port: kept || otherPort ? 0 : input.port ?? 0, ...(token === undefined ? {} : { token }) },
                ...(token === undefined ? [] : [{ port: 0 }]),
            ];
            let listening: { url: string; token?: string | null } | null = null;
            let failed: unknown = null;
            for (const options of doors) {
                if (stopped) break;
                try {
                    // A remembered port or token that cannot be one is refused here, and the next door is tried.
                    const next = door(options);
                    listening = await next.listen(answer);
                    transport = next;
                    break;
                } catch (error) { failed = error; }
            }
            if (stopped) { await transport?.close(); throw new Error(NOT_LISTENING); }
            if (listening === null) throw input.transport ? failed : new McpPortError(await plainListenRefusal());
            hold.start();
            endpoint = { url: listening.url, token: listening.token ?? '' };
            token = endpoint.token;
            const bound = Number(new URL(endpoint.url).port);
            if (input.remember && (!kept || kept.port !== bound || kept.token !== token)) { const now = { port: bound, token }; kept = now; input.remember.write(now); }
            return endpoint;
        },
        stop: async () => {
            stopped = true;
            hold.stop();
            endpoint = null;
            await transport?.close();
            await current.close();
        },
        endpoint: () => endpoint,
        setRegistrations: (registrations) => { current = serving(registrations); },
        verify: async () => {
            try {
                const result = (await discover()) as { supportedVersions?: unknown };
                const versions = Array.isArray(result.supportedVersions) ? result.supportedVersions.filter((v): v is string => typeof v === 'string') : [];
                return versions.length > 0 ? { ok: true, versions } : { ok: false, reason: 'server/discover named no protocol version' };
            } catch (error) {
                return { ok: false, reason: error instanceof Error ? error.message : String(error), ...(error instanceof OutOfTime ? { timedOut: true as const } : {}) };
            }
        },
    };
}
