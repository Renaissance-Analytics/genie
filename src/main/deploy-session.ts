import { createHmac } from 'node:crypto';
import { redactSecrets } from './deploy-audit.js';
import type { CloudProvider } from './deploy-plan.js';
import { ProviderProblem, type ConnectHow, type Failure, type HttpAnswer, type HttpRequest, type OpenSignIn, type ProviderAdapter, type ProviderSession, type ReadByPost, type Reply, type SignInPorts } from './deploy-provider.js';

/**
 * THE ONE WAY TO A CLOUD PROVIDER (Tynn #872): every request of every adapter goes through here.
 *
 * - WHERE TO: https, the default port, a host the adapter names. No redirect is followed: the sign-in never goes where it was not meant for.
 * - WHAT: outside an approved step, GET and HEAD, and of the other methods only what the adapter lists in `reads`, matched on the request
 *   itself. An adapter that tries more is stopped before anything is sent, whatever it believes it is doing.
 * - WITH WHAT: the sign-in is added here. A new one (a refresh token works once) is kept, and read back, before it is used, and one account
 *   opens one at a time.
 * - WHAT COMES OUT: a failure's words never hold the sign-in.
 */

/** Where an account's sign-in is kept: the OS keychain, or memory while it is being connected. */
export interface KeptSignIn { read(): Promise<Reply<{ readonly kept: string | null }>>; /** `was`: what was renewed. Another one kept meanwhile (the account was connected anew) is not written over. */ write(kept: string, was: string | null): Promise<Reply<object>> }

export interface SessionPorts {
    readonly fetch: typeof fetch;
    readonly now?: () => number;
    /** The provider's own program, as Genie manages it: fixed arguments, no shell. */
    readonly run: (provider: CloudProvider, args: readonly string[]) => Promise<Reply<{ readonly text: string }>>;
    /** This machine's own key for `mark`; it never leaves the host. */
    readonly markKey: string;
    readonly timeoutMs?: number;
}

/** So much of an answer is read, and no more: an API's answer, not a download. */
const MOST_BYTES = 32 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
/** A sign-in that is over within this time is opened anew first: it would end on the way. */
const NEARLY_OVER_MS = 60_000;
const SIGN_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization']);

const failure = (why: Failure['why'], reason: string): Failure => ({ ok: false, why, reason });
const stop = (why: Failure['why'], reason: string, sent = false): never => { throw new ProviderProblem(failure(why, reason), sent); };

const hostFits = (host: string, pattern: string): boolean => (pattern.startsWith('*.') ? host.endsWith(pattern.slice(1)) && host.length >= pattern.length : host === pattern);
const pathFits = (path: string, pattern: string): boolean => {
    const a = path.split('/'), b = pattern.split('/');
    return a.length === b.length && b.every((part, i) => (part === '*' ? a[i] !== '' : part === a[i]));
};
const headerOf = (request: HttpRequest, name: string): string[] => Object.entries(request.headers ?? {}).filter(([k]) => k.toLowerCase() === name.toLowerCase()).map(([, v]) => v);

function actionFits(request: HttpRequest, action: NonNullable<ReadByPost['action']>): boolean {
    const given = action.in === 'header' ? headerOf(request, action.field) : typeof request.body === 'string' ? new URLSearchParams(request.body).getAll(action.field) : [];
    return given.length === 1 && given[0] === action.value;
}

/** Why this request may not go out, or null. Judged on what would be sent, not on what the adapter says of it. */
export function refusalOf(adapter: Pick<ProviderAdapter, 'hosts' | 'reads'>, request: HttpRequest, applying: boolean): string | null {
    let url: URL;
    try { url = new URL(request.url); } catch { return 'it has no address'; }
    if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return 'its address is not plain https';
    if (!adapter.hosts.some((h) => hostFits(url.hostname, h))) return `${url.hostname} is not one of the provider's hosts`;
    if (Object.keys(request.headers ?? {}).some((h) => SIGN_HEADERS.has(h.toLowerCase()))) return 'the sign-in is added by Genie, not by the adapter';
    const method = request.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD') return null;
    if (applying) return null;
    if (request.ownRight) return 'a link with its own right may only be used to change something in an approved step';
    const read = adapter.reads.find((x) => x.name === request.read);
    const fits = read !== undefined && read.method.toUpperCase() === method && pathFits(url.pathname, read.path) && (read.action === undefined || actionFits(request, read.action));
    return fits ? null : `${method} may change something, and no step was approved`;
}

async function textOf(answer: Response): Promise<string> {
    if (!answer.body) return '';
    const parts: Uint8Array[] = [], reader = answer.body.getReader();
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MOST_BYTES) { void reader.cancel().catch(() => undefined); return stop('not-understood', 'The answer is larger than an answer of its API.', true); }
        parts.push(value);
    }
    return Buffer.concat(parts).toString('utf8');
}

export interface AccountHandle { readonly accountId: string; readonly how: ConnectHow; readonly kept: KeptSignIn }

export class ProviderSessions {
    readonly #ports: SessionPorts;
    readonly #now: () => number;
    readonly #open = new Map<string, OpenSignIn>();
    readonly #opening = new Map<string, Promise<OpenSignIn>>();
    /** Counts what was forgotten: one that was being opened then is not used after. */
    readonly #forgotten = new Map<string, number>();

    constructor(ports: SessionPorts) {
        this.#ports = ports;
        this.#now = ports.now ?? Date.now;
    }

    /** What was opened for this account is not used again: it was refused, or the account was connected anew or removed. */
    forget(accountId: string): void {
        this.#open.delete(accountId);
        this.#forgotten.set(accountId, (this.#forgotten.get(accountId) ?? 0) + 1);
    }

    /** The digest of an env var's value: the same value under the same name in the same account, and nothing else, gives the same mark. */
    mark(accountId: string, name: string, value: string): string {
        return createHmac('sha256', this.#ports.markKey).update(JSON.stringify([accountId, name, value])).digest('hex');
    }

    /** `applying`: the person approved exactly the step this session is for. */
    session(adapter: ProviderAdapter, account: AccountHandle, options: { readonly applying: boolean; readonly signal?: AbortSignal }): ProviderSession {
        const signal = options.signal ?? new AbortController().signal;
        return {
            accountId: account.accountId, signal, now: this.#now,
            mark: (name, value) => this.mark(account.accountId, name, value),
            http: async (request) => {
                const refusal = refusalOf(adapter, request, options.applying);
                if (refusal !== null) return stop('refused', `Genie did not send this: ${refusal}.`);
                if (request.ownRight) return this.#send(request, {}, signal);
                const signIn = await this.#signedIn(adapter, account);
                return this.#send(request, await signIn.sign(request), signal);
            },
        };
    }

    /**
     * One call of an adapter that changes nothing, its reply made safe to show. A thrown fault of an adapter is `not-understood`: its own
     * words may quote anything, so they are not passed on.
     */
    async call<T extends object>(adapter: ProviderAdapter, account: AccountHandle, ask: (session: ProviderSession) => Promise<Reply<T>>, signal?: AbortSignal): Promise<Reply<T>> {
        let reply: Reply<T>;
        try { reply = await ask(this.session(adapter, account, { applying: false, ...(signal ? { signal } : {}) })); } catch (error) { reply = error instanceof ProviderProblem ? error.failure : failure('not-understood', 'The answer was not understood.'); }
        if (reply.ok) return reply;
        if (reply.why === 'sign-in-again') this.forget(account.accountId);
        return { ...reply, reason: String(redactSecrets(reply.reason, await this.#secrets(account))) };
    }

    /** Every text of the sign-in that could turn up in a reason: the whole, and each text in it. */
    async #secrets(account: AccountHandle): Promise<string[]> {
        const read = await account.kept.read().catch(() => null), kept = read?.ok ? read.kept : null;
        const found = new Set<string>();
        const add = (value: unknown): void => {
            if (typeof value === 'string') { if (value.length >= 8) found.add(value); } else if (value !== null && typeof value === 'object') Object.values(value).forEach(add);
        };
        add(kept);
        if (kept !== null) { try { add(JSON.parse(kept)); } catch { /* one plain key */ } }
        return [...found].sort((a, b) => b.length - a.length);
    }

    async #signedIn(adapter: ProviderAdapter, account: AccountHandle): Promise<OpenSignIn> {
        const id = account.accountId, held = this.#open.get(id);
        if (held && (held.until === null || held.until - this.#now() > NEARLY_OVER_MS)) return held;
        // One at a time: two renewals would spend the same refresh token, and one of them would lose the account.
        const already = this.#opening.get(id);
        if (already) return already;
        const forgotten = this.#forgotten.get(id);
        const opening = this.#openNow(adapter, account).then((opened) => { if (this.#forgotten.get(id) === forgotten) this.#open.set(id, opened); return opened; }).finally(() => { this.#opening.delete(id); });
        this.#opening.set(id, opening);
        return opening;
    }

    async #openNow(adapter: ProviderAdapter, account: AccountHandle): Promise<OpenSignIn> {
        const way = adapter.ways.find((w) => w.how === account.how);
        if (!way) return stop('sign-in-again', 'This account was connected in a way that is not offered any more.');
        const read = await account.kept.read();
        if (!read.ok) throw new ProviderProblem(read, false);
        const ports: SignInPorts = {
            now: this.#now,
            run: (args) => this.#ports.run(adapter.provider, args),
            http: async (request) => {
                // A renewal is a POST by its nature; where it goes is held to the same hosts.
                const refusal = refusalOf(adapter, request, true);
                return refusal === null ? this.#send(request, {}, new AbortController().signal) : stop('refused', `Genie did not send this: ${refusal}.`);
            },
        };
        const opened = await way.open(read.kept, ports);
        if (!opened.ok) throw new ProviderProblem(opened, false);
        if (opened.kept !== null && opened.kept !== read.kept) {
            const kept = await account.kept.write(opened.kept, read.kept);
            if (!kept.ok) throw new ProviderProblem(kept, false);
        }
        return opened;
    }

    async #send(request: HttpRequest, signed: Readonly<Record<string, string>>, signal: AbortSignal): Promise<HttpAnswer> {
        try {
            const answer = await this.#ports.fetch(request.url, {
                method: request.method.toUpperCase(), headers: { ...request.headers, ...signed }, redirect: 'manual',
                ...(request.body === undefined ? {} : { body: request.body as BodyInit }),
                signal: AbortSignal.any([signal, AbortSignal.timeout(this.#ports.timeoutMs ?? TIMEOUT_MS)]),
            });
            if (answer.status >= 300 && answer.status < 400 && answer.status !== 304) return stop('not-understood', 'The provider sent Genie to another address, and Genie did not follow.', true);
            return { status: answer.status, headers: Object.fromEntries(answer.headers), text: await textOf(answer) };
        } catch (error) {
            if (error instanceof ProviderProblem) throw error;
            return stop('unreachable', signal.aborted ? 'It was stopped before the provider answered.' : 'The provider did not answer.', true);
        }
    }
}
