import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * DEPLOYMENT: THE LISTENER FOR THE ANSWER OF A SIGN-IN IN THE PERSON'S BROWSER (Tynn #880), for every provider that signs in this way
 * (RFC 8252). It runs on the computer where the browser is: the host's own, or that of a remote client. So it holds nothing of the host.
 *
 * The provider sends the browser back to an address on this computer. ANY page and ANY program here can call that address, so:
 * - it listens on 127.0.0.1 only, at a port of its own, for one sign-in, and is gone after its one answer, a stop, or the wait;
 * - it cannot tell the right answer from another. It hands each one on (`take`), and the host, which knows the `state`, says yes or no. A no
 *   does not end the wait, or any page could end a sign-in by calling;
 * - only the plain address counts as `Host`, so no name that points to this computer reaches it from a page;
 * - the browser is sent on at once to a page whose address holds nothing, and nothing of what came in is shown, printed or said.
 */
export type LoopbackAnswer = { readonly state: string; readonly code: string } | { readonly state: string; readonly refused: true };
export interface LoopbackAsk {
    /** Yes: this was the one. */
    take(answer: LoopbackAnswer): Promise<boolean>;
    readonly signal: AbortSignal;
    readonly waitMs?: number;
    /** How long the last page may take to be asked for. */
    readonly pageMs?: number;
}
export interface Loopback { readonly redirectUri: string; /** Settles when the address is given back. */ readonly ended: Promise<'taken' | 'stopped' | 'late'> }

/** Long enough to sign in with a second factor; a forgotten one does not stay open. */
const WAIT_MS = 10 * 60_000;
const PAGE_MS = 5_000;
const HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'content-security-policy': "default-src 'none'", connection: 'close' } as const;

/** What the call says, or null when it says nothing whole. */
function answerIn(request: IncomingMessage): LoopbackAnswer | null {
    const query = new URLSearchParams((request.url ?? '').split('?').slice(1).join('?'));
    const [states, codes] = [query.getAll('state'), query.getAll('code')], state = states[0], code = codes[0];
    if (states.length !== 1 || !state) return null;
    if (query.has('error')) return { state, refused: true };
    return codes.length === 1 && code ? { state, code } : null;
}

/** Null: it was stopped before, or this computer gives it no port. */
export function listenForAnswer(ask: LoopbackAsk): Promise<Loopback | null> {
    if (ask.signal.aborted) return Promise.resolve(null);
    return new Promise((listening) => {
        let host = '', shown: string | null = null, over = false, timer: NodeJS.Timeout | undefined;
        let settle!: (how: 'taken' | 'stopped' | 'late') => void;
        const ended = new Promise<'taken' | 'stopped' | 'late'>((done) => { settle = done; });
        const end = (how: 'taken' | 'stopped' | 'late'): void => {
            if (over) return;
            over = true;
            clearTimeout(timer);
            ask.signal.removeEventListener('abort', stopped);
            server.close(() => settle(how));
            // Stopped before it listened: Node never says that it listens then.
            listening(null);
            server.closeAllConnections();
        };
        const stopped = (): void => end(shown === null ? 'stopped' : 'taken');
        const server = createServer((request, response) => {
            const say = (status: number, words: string, more: Record<string, string> = {}): void => { response.writeHead(status, { ...HEADERS, ...more }); response.end(`<!doctype html><title>Genie</title><p>${words}</p>`); };
            const no = (): void => say(400, 'This is not the answer Genie waits for.');
            const path = (request.url ?? '').split('?')[0];
            if (path !== '/callback' && (path !== '/done' || shown === null)) return say(404, 'There is nothing here.');
            if (request.method !== 'GET' || request.headers.host !== host) return no();
            if (path === '/done') {
                response.once('close', () => end('taken'));
                return say(200, shown!);
            }
            const answer = shown === null ? answerIn(request) : null;
            if (answer === null) return no();
            void Promise.resolve().then(() => ask.take(answer)).catch(() => false).then((yes) => {
                if (over) return;
                if (!yes || shown !== null) return no();
                shown = 'code' in answer ? 'You can close this page and go back to Genie.' : 'Nothing was connected. You can close this page and go back to Genie.';
                clearTimeout(timer);
                timer = setTimeout(() => end('taken'), ask.pageMs ?? PAGE_MS);
                say(303, shown, { location: '/done' });
            });
        });
        server.once('error', () => { ask.signal.removeEventListener('abort', stopped); listening(null); });
        ask.signal.addEventListener('abort', stopped, { once: true });
        server.listen(0, '127.0.0.1', () => {
            if (over) return listening(null);
            host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
            timer = setTimeout(() => end('late'), ask.waitMs ?? WAIT_MS);
            listening({ redirectUri: `http://${host}/callback`, ended });
        });
    });
}
