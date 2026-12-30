import { createHmac } from 'node:crypto';
import { redactSecrets } from './deploy-audit.js';
import type { CloudProvider } from './deploy-plan.js';
import { ProviderProblem, type Applied, type ApplyPorts, type ConnectHow, type Failure, type HttpAnswer, type HttpRequest, type OpenSignIn, type ProviderAdapter, type ProviderSession, type ProviderStep, type Ran, type ReadByPost, type Reply, type SignInPorts } from './deploy-provider.js';

/**
 * THE ONE WAY TO A CLOUD PROVIDER (Tynn #872): every request of every adapter goes through here.
 *
 * - WHERE TO: https, the default port, a host the adapter names. No redirect is followed: the sign-in never goes where it was not meant for.
 * - WHAT: outside an approved step, GET and HEAD, and of the other methods only what the adapter lists in `reads`, matched on the request
 *   itself. An adapter that tries more is stopped before anything is sent, whatever it believes it is doing.
 * - WITH WHAT: the sign-in is added here. A new one (a refresh token works once) is kept, and read back, before it is used, and one account
 *   opens one at a time.
 * - WHAT COMES OUT: the texts of the sign-in are taken out of a failure's words. One that the provider spells in another way is not known.
 * - A DEPLOY HOOK'S LINK is a credential too. Only the approved step that deploys its target gets to see it, and only the host's own check
 *   lets it out: that link, with the approved commit, once.
 * - A LOG FILE'S ADDRESS is one as well, at a host nobody publishes. It is read only when the provider gave exactly it in this same call.
 */

/** Where an account's sign-in is kept: the OS keychain, or memory while it is being connected. */
export interface KeptSignIn { read(): Promise<Reply<{ readonly kept: string | null }>>; /** `was`: what was renewed. Another one kept meanwhile (the account was connected anew) is not written over. */ write(kept: string, was: string | null): Promise<Reply<object>> }

export interface SessionPorts {
    readonly fetch: typeof fetch;
    readonly now?: () => number;
    /** The provider's own program, as Genie manages it: fixed arguments, no shell. */
    readonly run: (provider: CloudProvider, args: readonly string[], input?: string) => Promise<Reply<Ran>>;
    /** This machine's own key for `mark`; it never leaves the host. */
    readonly markKey: string;
    readonly timeoutMs?: number;
    /** Reads a log file at a public address, without a sign-in. */
    readonly logFile?: (address: string, signal: AbortSignal) => Promise<{ readonly text: string; readonly cut: boolean } | null>;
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
/** `signingIn`: the way that opens, makes or ends a sign-in has it in hand, and may send it itself. */
export function refusalOf(adapter: Pick<ProviderAdapter, 'hosts' | 'reads'>, request: HttpRequest, applying: boolean, signingIn = false): string | null {
    let url: URL;
    try { url = new URL(request.url); } catch { return 'it has no address'; }
    if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return 'its address is not plain https';
    if (!adapter.hosts.some((h) => hostFits(url.hostname, h))) return `${url.hostname} is not one of the provider's hosts`;
    if (!signingIn && Object.keys(request.headers ?? {}).some((h) => SIGN_HEADERS.has(h.toLowerCase()))) return 'the sign-in is added by Genie, not by the adapter';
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

/** Whether this text stands as a whole in an answer. */
function isIn(answer: string, text: string): boolean {
    const has = (value: unknown): boolean => value === text || (value !== null && typeof value === 'object' && Object.values(value).some(has));
    try { return has(JSON.parse(answer)); } catch { return false; }
}

/** What one call has seen. `links`: what is a credential and may not be shown. `branchAt`: the newest commit of the approved branch, once it was asked. */
interface Seen { readonly links: Set<string>; wrote: boolean; branchAt: string | null }

/** The repository and branch of an approved step that builds the newest commit, at a provider that takes none. */
/** What is secret in a kept sign-in: the whole key, or what a name says is one. Its scopes, its ids and its times stand in many a file. */
function signInTexts(kept: string): string[] {
    let all: unknown;
    try { all = JSON.parse(kept); } catch { all = kept; }
    if (all === null || typeof all !== 'object') return kept.length >= 12 ? [kept] : [];
    const found = new Set<string>();
    const look = (value: unknown, name: string): void => {
        if (typeof value === 'string') { if (value.length >= 12 && /token|secret|key|password|access|refresh/i.test(name) && !/type|scope|url|expires|_?ids?$|_at$/i.test(name)) found.add(value); }
        else if (value !== null && typeof value === 'object') for (const [key, item] of Object.entries(value)) look(item, Array.isArray(value) ? name : key);
    };
    look(all, '');
    return [...found];
}

function branchOf(step: ProviderStep | null): { readonly url: string; readonly branch: string } | null | 'not-understood' {
    const wanted = step?.with;
    if (wanted === null || typeof wanted !== 'object' || !('repo' in wanted)) return null;
    const repo = wanted.repo as { url?: unknown; branch?: unknown } | null;
    return typeof repo?.url === 'string' && typeof repo.branch === 'string' && repo.branch !== '' ? { url: repo.url, branch: repo.branch } : 'not-understood';
}

/** The answer without the hook's link, and the links that were in it. What is not JSON holds no field. */
function withoutHook(answer: HttpAnswer, field: string): { readonly answer: HttpAnswer; readonly links: readonly string[] } {
    if (!answer.text.includes(field)) return { answer, links: [] };
    const links: string[] = [];
    try {
        const text = JSON.stringify(JSON.parse(answer.text, (key, value: unknown) => {
            if (key !== field) return value;
            if (typeof value === 'string' && value !== '') links.push(value);
            return null;
        }));
        return { answer: { ...answer, text }, links };
    } catch { return stop('not-understood', 'The answer was not understood.', true); }
}

/** Whether this is the link the provider gave for the step's own target, with the approved commit added and nothing else. */
function hookFits(request: HttpRequest, link: string, commitIn: string, commit: string): boolean {
    if (request.body !== undefined || Object.keys(request.headers ?? {}).length > 0 || request.method.toUpperCase() !== 'POST') return false;
    let given: URL, asked: URL;
    try { given = new URL(link); asked = new URL(request.url); } catch { return false; }
    const want = [...given.searchParams, [commitIn, commit]];
    return !given.searchParams.has(commitIn) && asked.origin === given.origin && asked.pathname === given.pathname && asked.hash === '' && JSON.stringify([...asked.searchParams]) === JSON.stringify(want);
}

/** All of them, the longest first. */
const hiddenOf = (seen: Seen, id: string | undefined): string[] => [...seen.links].flatMap((link) => linkTexts(link, id)).sort((a, b) => b.length - a.length);

/** The link, and the parts of it that a provider could quote alone. */
function linkTexts(link: string, id: string | undefined): string[] {
    let url: URL;
    try { url = new URL(link); } catch { return [link]; }
    return [link, `${url.pathname}${url.search}`, ...[...url.pathname.split('/'), ...url.searchParams.values()].filter((part) => part.length >= 16 && part !== id)];
}

/** By the provider's own program. When it says no, the request had left: of a change nobody knows whether it was made. */
async function through(send: NonNullable<OpenSignIn['send']>, request: HttpRequest): Promise<HttpAnswer> {
    const reply = await send(request);
    if (!reply.ok) throw new ProviderProblem(reply, true);
    return reply.answer;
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

    get now(): () => number { return this.#now; }

    /** The way to the provider for signing in itself: nothing is added. It is a POST by its nature; where it goes is held to the same hosts. */
    withoutSignIn(adapter: ProviderAdapter, signal: AbortSignal): SignInPorts['http'] {
        return async (request) => {
            const refusal = refusalOf(adapter, request, true, true);
            return refusal === null ? this.#send(request, {}, signal) : stop('refused', `Genie did not send this: ${refusal}.`);
        };
    }

    /** What was opened for this account is not used again: it was refused, or the account was connected anew or removed. */
    forget(accountId: string): void {
        this.#open.delete(accountId);
        this.#forgotten.set(accountId, (this.#forgotten.get(accountId) ?? 0) + 1);
    }

    /** Finds the account's own sign-in in a text. It says where, and the sign-in itself stays here. */
    async ownTexts(account: AccountHandle): Promise<(text: string) => readonly number[]> {
        const read = await account.kept.read().catch(() => null), kept = read?.ok ? read.kept : null, own = kept === null ? [] : signInTexts(kept);
        return (text) => own.flatMap((secret) => {
            const at: number[] = [];
            for (let i = text.indexOf(secret); i !== -1; i = text.indexOf(secret, i + secret.length)) at.push(i);
            return at;
        });
    }

    /** The text without the account's own sign-in, and without what is shaped like one. */
    async without(account: AccountHandle, text: string): Promise<string> {
        const read = await account.kept.read().catch(() => null);
        return String(redactSecrets(text, read?.ok && read.kept !== null ? signInTexts(read.kept) : []));
    }

    /** The digest of an env var's value: the same value under the same name in the same account, and nothing else, gives the same mark. */
    mark(accountId: string, name: string, value: string): string {
        return createHmac('sha256', this.#ports.markKey).update(JSON.stringify([accountId, name, value])).digest('hex');
    }

    /** For one call. `step`: the person approved exactly this one; null: nothing may be changed. */
    #session(adapter: ProviderAdapter, account: AccountHandle, step: ProviderStep | null, signal: AbortSignal, seen: Seen): ProviderSession {
        const id = step?.resource.providerId, wanted = step?.with, commit = wanted !== null && typeof wanted === 'object' && 'commit' in wanted ? wanted.commit : undefined, isDeploy = step?.kind === 'deploy';
        const answers: string[] = [];
        let hookSent = false;
        const isOwn = (request: HttpRequest): boolean => isDeploy && id !== undefined && id !== '' && typeof commit === 'string' && request.method.toUpperCase() === 'GET' && !request.ownRight && new URL(request.url).pathname.split('/').at(-1) === encodeURIComponent(id);
        return {
            accountId: account.accountId, signal, now: this.#now,
            mark: (name, value) => this.mark(account.accountId, name, value),
            granted: async () => (await this.#signedIn(adapter, account)).granted ?? null,
            logFile: async (address) => {
                if (step !== null || !answers.some((text) => isIn(text, address))) return stop('refused', 'Genie did not read this: the provider did not give this address.');
                seen.links.add(address);
                return await this.#ports.logFile?.(address, signal).catch(() => null) ?? null;
            },
            http: async (request) => {
                const refusal = refusalOf(adapter, request, step !== null);
                if (refusal !== null) return stop('refused', `Genie did not send this: ${refusal}.`);
                const reads = ['GET', 'HEAD'].includes(request.method.toUpperCase());
                if (request.ownRight && !reads) {
                    const { hook } = adapter;
                    if (!hook || !isDeploy || hookSent || typeof commit !== 'string' || ![...seen.links].some((link) => hookFits(request, link, hook.commitIn, commit))) return stop('refused', 'Genie did not send this: it is not the deploy that was approved.');
                    hookSent = true;
                }
                if (!reads && request.read === undefined && branchOf(step) !== null && (typeof commit !== 'string' || seen.branchAt !== commit)) return stop('refused', 'Nothing was deployed: the branch is not at the commit that was approved.');
                const opened = request.ownRight ? null : await this.#signedIn(adapter, account), send = opened?.send, signed = opened === null || send ? {} : await opened.sign(request);
                if (!reads && request.read === undefined) seen.wrote = true;
                const answer = send ? await through(send, request) : await this.#send(request, signed, signal);
                if (step === null) answers.push(answer.text);
                if (!adapter.hook) return answer;
                const { answer: clean, links } = withoutHook(answer, adapter.hook.field);
                if (!isOwn(request)) return clean;
                // More than one: nobody can tell which is the target's own.
                if (links.length > 1) return clean;
                for (const link of links) seen.links.add(link);
                return answer;
            },
        };
    }

    /**
     * One call of an adapter that changes nothing, its reply made safe to show. A thrown fault of an adapter is `not-understood`: its own
     * words may quote anything, so they are not passed on.
     */
    async call<T extends object>(adapter: ProviderAdapter, account: AccountHandle, ask: (session: ProviderSession) => Promise<Reply<T>>, signal?: AbortSignal): Promise<Reply<T>> {
        const seen: Seen = { links: new Set(), wrote: false, branchAt: null };
        let reply: Reply<T>;
        try { reply = await ask(this.#session(adapter, account, null, signal ?? new AbortController().signal, seen)); } catch (error) { reply = error instanceof ProviderProblem ? error.failure : failure('not-understood', 'The answer was not understood.'); }
        if (reply.ok) return reply;
        if (reply.why === 'sign-in-again') this.forget(account.accountId);
        return { ...reply, reason: String(redactSecrets(reply.reason, [...hiddenOf(seen, undefined), ...await this.#secrets(account)])) };
    }

    /**
     * One step that the person approved, and the only call that may change anything. The reply is made safe to show and to write down. When
     * the adapter fails on the way and something had been sent, nobody knows what was made, and it says so.
     */
    async apply(adapter: ProviderAdapter, account: AccountHandle, step: ProviderStep, ports: ApplyPorts, signal: AbortSignal): Promise<Applied> {
        const seen: Seen = { links: new Set<string>(), wrote: false, branchAt: null }, branch = branchOf(step);
        const newestCommit: ApplyPorts['newestCommit'] = async (repo) => {
            if (branch === null || branch === 'not-understood' || repo.url !== branch.url || repo.branch !== branch.branch) return failure('refused', 'This is not the branch that was approved.');
            seen.branchAt = null;
            const now = await ports.newestCommit(branch);
            if (now.ok) seen.branchAt = now.commit;
            return !now.ok && now.why === 'sign-in-again' ? failure('refused', 'Genie could not read the branch at the repository.') : now;
        };
        let done: Applied;
        try { done = await adapter.apply(this.#session(adapter, account, step, signal, seen), step, { ...ports, newestCommit }); } catch (error) {
            done = { ...(error instanceof ProviderProblem ? error.failure : failure('not-understood', 'The answer was not understood.')), made: seen.wrote ? 'unknown' : 'nothing' };
        }
        if (!done.ok && done.why === 'sign-in-again') this.forget(account.accountId);
        return redactSecrets(done, [...hiddenOf(seen, step.resource.providerId), ...await this.#secrets(account)]) as Applied;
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
            run: (args, input) => this.#ports.run(adapter.provider, args, input),
            http: this.withoutSignIn(adapter, new AbortController().signal),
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
