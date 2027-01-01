import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type OutgoingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LocalServer } from '../core/local-models.js';
import { carryRequest, giveBack, type ToolGroup } from '../core/local-request.js';
import { openLocal } from './local-http.js';

/**
 * BETWEEN CODEX AND A MODEL ON THIS COMPUTER (Tynn #1610): core/local-request.ts says what is changed on the way, and why.
 *
 * One for each run of an agent, on 127.0.0.1 and a port of its own. It takes only what carries the key made for this run, so no
 * other program and no web page can use it, and it sends only to the server it was started for: two addresses of it, nothing
 * from the request's path or headers. It writes nothing down, and its errors say no word of a request. It lives in Genie's own
 * process, so it ends with Genie however Genie ends.
 */
export interface Forwarder {
    /** What Codex is given as the server's address. */
    readonly address: string;
    /** Sent as "Authorization: Bearer <key>". Given to Codex by its environment, never on its command line. */
    readonly key: string;
    /** Ends it, and what is under way. Twice is once. */
    close(): Promise<void>;
}

/** In bytes. A conversation with pictures in it is large; more than this is none. A line holds a whole answer at the most. */
const LIMITS = { request: 256 * 1_048_576, line: 32 * 1_048_576 };
const digest = (text: string): Buffer => createHash('sha256').update(text).digest();

function say(res: ServerResponse, status: number, message: string): void {
    if (res.headersSent) { res.destroy(); return; }
    res.writeHead(status, { 'content-type': 'application/json', connection: 'close' });
    res.end(JSON.stringify({ error: { message, type: 'genie_local' } }));
}

/** The whole of a request. `null`: too large, or not text. */
async function whole(req: IncomingMessage, most: number): Promise<string | null> {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const part of req as AsyncIterable<Buffer>) { size += part.length; if (size <= most) parts.push(part); }
    // Read to its end, though not kept: broken off, Codex would see no answer but a broken connection.
    if (size > most) return null;
    try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(parts)); } catch { return null; }
}

/** The answer, on as it comes. With groups of tools taken apart, a line is held until it is whole. */
function back(answer: IncomingMessage, res: ServerResponse, groups: ReadonlyMap<string, ToolGroup>, longest: number): void {
    // Broken off there is broken off here: Codex must not take half an answer for a whole one.
    answer.on('error', () => { res.destroy(); });
    answer.on('close', () => { if (!answer.complete) res.destroy(); });
    if (groups.size === 0 || !/^text[/]event-stream/i.test(answer.headers['content-type'] ?? '')) { answer.pipe(res); return; }
    let held: Buffer[] = [], size = 0;
    // What the server sends can make this throw (nested without measure), and here nobody else catches it.
    const guarded = (run: () => void): void => { try { run(); } catch { res.destroy(); answer.destroy(); } };
    // Whole lines are whole characters. One without a call goes on as its own bytes.
    const done = (lines: Buffer): Buffer => (lines.includes('"function_call"') ? Buffer.from(lines.toString('utf8').split('\n').map((line) => giveBack(line, groups)).join('\n')) : lines);
    answer.on('data', (part: Buffer) => {
        guarded(() => {
            const end = part.lastIndexOf(10) + 1, rest = part.subarray(end);
            if (end > 0) {
                const lines = done(Buffer.concat([...held, part.subarray(0, end)]));
                held = []; size = 0;
                if (!res.write(lines)) { answer.pause(); res.once('drain', () => { answer.resume(); }); }
            }
            size += rest.length;
            if (size > longest) throw new Error('a line without an end');
            if (rest.length > 0) held.push(rest);
        });
    });
    answer.on('end', () => { guarded(() => { if (answer.complete) res.end(done(Buffer.concat(held))); else res.destroy(); }); });
}

export async function startForwarder({ to, server, serverKey, roots, limits, system = process.platform, log }: { readonly to: string; readonly server: LocalServer; /** The key a person saved for THIS address (main/model-servers.ts). */ readonly serverKey?: string; /** The certificates to trust. Tests name theirs. */ readonly roots?: () => readonly string[]; readonly limits?: Partial<typeof LIMITS>; /** Where the agent's commands run. */ readonly system?: NodeJS.Platform; readonly log?: (line: string) => void }): Promise<Forwarder> {
    const target = new URL(to).origin, key = randomBytes(32).toString('base64url'), right = digest(`Bearer ${key}`), most = { ...LIMITS, ...limits };
    const noted = new Set<string>();

    const take = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
        if (!timingSafeEqual(digest(req.headers.authorization ?? ''), right)) { say(res, 401, 'This address is for one agent of Genie only.'); return; }
        const path = req.method === 'POST' && req.url === '/v1/responses' ? '/v1/responses' : req.method === 'GET' && req.url === '/v1/models' ? '/v1/models' : null;
        if (path === null) { say(res, 404, 'Genie carries nothing else to this server.'); return; }
        let body: Buffer | null = null, groups: ReadonlyMap<string, ToolGroup> = new Map();
        if (path === '/v1/responses') {
            const text = req.headers['content-encoding'] === undefined ? await whole(req, most.request) : null;
            if (text === null) { say(res, 413, 'Genie could not read this request.'); return; }
            const carried = carryRequest(text, server, system);
            if (!carried.ok) { say(res, 422, carried.reason); return; }
            body = Buffer.from(carried.body, 'utf8');
            groups = carried.groups;
            for (const line of [carried.note, carried.late]) if (line !== undefined && !noted.has(line)) { noted.add(line); log?.(line); }
        }
        const headers: OutgoingHttpHeaders = { accept: req.headers.accept ?? '*/*', ...(serverKey === undefined ? {} : { authorization: `Bearer ${serverKey}` }), ...(body === null ? {} : { 'content-type': 'application/json', 'content-length': body.length }) };
        const up = openLocal(target + path, { method: req.method ?? 'POST', headers, ...(roots === undefined ? {} : { roots }) }, (answer) => {
            const status = answer.statusCode ?? 502;
            // Codex would follow it, with the whole conversation.
            if (status >= 300 && status < 400) { answer.resume(); say(res, 502, 'The server sends on to another address. Genie does not follow.'); return; }
            const { 'content-type': type } = answer.headers;
            // Codex may be told only what is a status: anything else would throw, and here nobody else catches it.
            if (!(status >= 200 && status <= 599)) { answer.destroy(); say(res, 502, 'The server gave no answer that can be read.'); return; }
            res.writeHead(status, type === undefined ? {} : { 'content-type': type });
            res.flushHeaders();
            back(answer, res, groups, most.line);
        });
        up.on('error', () => { say(res, 502, 'The server does not answer.'); });
        // A Stop, or Codex gone: the server need not go on.
        res.on('close', () => { up.destroy(); });
        up.end(body ?? undefined);
    };

    const listener = createServer((req, res) => {
        res.on('error', () => undefined);
        take(req, res).catch(() => { say(res, 502, 'Genie could not carry this request.'); });
    });
    // Nothing goes through but the two requests above: no tunnel, no other protocol.
    listener.on('connect', (_req, socket) => { socket.destroy(); });
    listener.on('upgrade', (_req, socket) => { socket.destroy(); });
    await new Promise<void>((done, fail) => { listener.once('error', fail); listener.listen(0, '127.0.0.1', () => { listener.off('error', fail); done(); }); });
    let closing: Promise<void> | null = null;
    return {
        address: `http://127.0.0.1:${(listener.address() as AddressInfo).port}/v1`,
        key,
        close: () => (closing ??= new Promise((done) => { listener.close(() => { done(); }); listener.closeAllConnections(); })),
    };
}
