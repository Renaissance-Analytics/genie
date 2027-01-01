import { Agent as HttpAgent, request as httpRequest, type ClientRequest, type IncomingMessage, type OutgoingHttpHeaders } from 'node:http';
import { Agent as HttpsAgent, request as httpsRequest } from 'node:https';
import { rootsOfThisMachine } from './host-https-fetch.js';

/**
 * THE WAY TO A MODEL SERVER ON THE PERSON'S OWN COMPUTER OR NETWORK (Tynn #1610). Not Node's `fetch`: that one trusts only Node's own
 * certificates, and a company's server often has a company's. An address the person typed is their own network's, so it is asked
 * directly and never through a proxy: what is sent holds their work. A redirect is an answer like another, and nobody follows it.
 */
export interface LocalRequest { readonly method?: string; readonly headers?: OutgoingHttpHeaders; readonly roots?: () => readonly string[] }

/** One request on a connection of its own: a kept one that the server closed meanwhile would read as "it does not answer". */
export function openLocal(url: string, { method = 'GET', headers = {}, roots = rootsOfThisMachine }: LocalRequest, answered: (answer: IncomingMessage) => void): ClientRequest {
    const at = new URL(url);
    return at.protocol === 'https:'
        ? httpsRequest(at, { method, headers, agent: new HttpsAgent({ ca: [...roots()], rejectUnauthorized: true }) }, answered)
        : httpRequest(at, { method, headers, agent: new HttpAgent() }, answered);
}

export type LocalAnswer =
    | { readonly kind: 'answer'; readonly status: number; readonly body: Buffer }
    /** `absent`: nobody listens there. `silent`: no whole answer in time. `untrusted`: its certificate. `broken`: anything else, and an answer without an end. */
    /** `how`: the port is shut on a computer that is there, no computer has that name, or there is no way to it. */
    | { readonly kind: 'absent'; readonly how: 'refused' | 'name' | 'way' }
    /** `connected`: somebody took the connection. */
    | { readonly kind: 'silent'; readonly connected: boolean }
    | { readonly kind: 'untrusted' | 'broken' };

const NOBODY = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EHOSTDOWN', 'ETIMEDOUT', 'EADDRNOTAVAIL']);
/** Node gives a certificate's fault as OpenSSL's own word for it. */
const CERTIFICATE = /^(?:CERT_|SELF_SIGNED_|DEPTH_ZERO_|UNABLE_TO_|ERR_TLS_CERT)/;
function why(error: unknown): LocalAnswer {
    // "localhost" is tried on each of its addresses: one error for all, with the others in it.
    const code = String((error as NodeJS.ErrnoException | null)?.code ?? (error as AggregateError | null)?.errors?.[0]?.code ?? '');
    if (NOBODY.has(code)) return { kind: 'absent', how: code === 'ECONNREFUSED' ? 'refused' : code === 'ENOTFOUND' || code === 'EAI_AGAIN' ? 'name' : 'way' };
    return { kind: CERTIFICATE.test(code) ? 'untrusted' : 'broken' };
}

/** Asks and reads the whole answer, bounded in time and size. Never throws. */
export function askLocal(url: string, { body, timeoutMs, maxBytes = 8 * 1_048_576, signal, ...request }: LocalRequest & { readonly body?: string; readonly timeoutMs: number; readonly maxBytes?: number; /** Called off: no answer. */ readonly signal?: AbortSignal }): Promise<LocalAnswer> {
    return new Promise((done) => {
        let asked: ClientRequest | null = null, connected = false;
        const off = (): void => { end({ kind: 'silent', connected }); }, end = (said: LocalAnswer): void => { clearTimeout(limit); signal?.removeEventListener('abort', off); done(said); asked?.destroy(); };
        const limit = setTimeout(off, timeoutMs);
        if (signal?.aborted) { off(); return; }
        signal?.addEventListener('abort', off);
        try {
            asked = openLocal(url, { ...request, headers: { accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }), ...request.headers } }, (answer) => {
                const parts: Buffer[] = [];
                let size = 0;
                answer.on('data', (part: Buffer) => { size += part.length; if (size > maxBytes) end({ kind: 'broken' }); else parts.push(part); });
                answer.on('end', () => { end(answer.complete ? { kind: 'answer', status: answer.statusCode ?? 0, body: Buffer.concat(parts) } : { kind: 'broken' }); });
                answer.on('error', () => { end({ kind: 'broken' }); });
            });
            asked.on('socket', (socket) => { socket.once('connect', () => { connected = true; }); });
            asked.on('error', (error) => { end(why(error)); });
            asked.end(body);
        } catch (error) { end(why(error)); }
    });
}
