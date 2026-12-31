import { createHmac } from 'node:crypto';
import { REDACTED, redactSecrets } from './deploy-audit.js';
import { otherAccountWords, type AccountIdentity } from '../core/deploy-account.js';
import type { ProgramAsk } from './deploy-program.js';
import { ProviderProblem, type Applied, type ApplyPorts, type ConnectHow, type Failure, type HttpAnswer, type HttpRequest, type OpenSignIn, type ProviderAdapter, type ProviderSession, type ProviderStep, type Ran, type ReadByPost, type Reply, type SignInPorts } from './deploy-provider.js';

/**
 * THE ONE WAY TO A CLOUD PROVIDER (Tynn #872): every request of every adapter goes through here.
 *
 * - WHERE TO: https, the default port, a host the adapter names. No redirect is followed: the sign-in never goes where it was not meant for.
 * - WHAT: outside an approved step, GET and HEAD, and of the other methods only what the adapter lists in `reads`, matched on the request
 *   itself. An adapter that tries more is stopped before anything is sent, whatever it believes it is doing.
 * - WITH WHAT: the sign-in is added here. A new one (a refresh token works once) is kept, and read back, before it is used, and one account
 *   opens one at a time. Each new opening is asked who it is before anything else goes out with it: it has to be the account it was
 *   connected as.
 * - WHAT COMES OUT: a failure's words never hold the sign-in, what a request was signed with, or a value the step was given.
 * - A DEPLOY HOOK'S LINK is a credential too. Only the approved step that deploys its target gets to see it, and only the host's own check
 *   lets it out: that link, with the approved commit, once. A request is judged by its address, whatever its method and whatever it is
 *   called.
 */

/** Where an account's sign-in is kept: the OS keychain, or memory while it is being connected. */
export interface KeptSignIn { read(): Promise<Reply<{ readonly kept: string | null }>>; /** `was`: what was renewed. Another one kept meanwhile (the account was connected anew) is not written over. */ write(kept: string, was: string | null): Promise<Reply<object>> }

export interface SessionPorts {
    readonly fetch: typeof fetch;
    readonly now?: () => number;
    /** The provider's own program, as Genie manages it: fixed arguments, no shell. */
    readonly run: (ask: ProgramAsk) => Promise<Reply<Ran>>;
    /** Deletes the folder in which the provider's program kept this sign-in. False: it is still there. */
    readonly leave?: (signIn: string) => Promise<boolean>;
    /** This machine's own key for `mark`; it never leaves the host. */
    readonly markKey: string;
    readonly timeoutMs?: number;
}

/** So much of an answer is read, and no more: an API's answer, not a download. */
const MOST_BYTES = 32 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
/** Opening a sign-in is a renewal or a program or two, and the keychain: more than one request, and not for ever. */
const OPEN_TIMES = 2;
/** A sign-in that is over within this time is opened anew first: it would end on the way. */
const NEARLY_OVER_MS = 60_000;
const SIGN_HEADERS = new Set(['authorization', 'cookie', 'proxy-authorization']);

const NOT_UNDERSTOOD = 'The provider answered in a way Genie does not know. Try again later. If it stays so, update Genie.';
const STOPPED = 'It was stopped before it was sent. There is nothing to do.';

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

/** Whether this request changes nothing. Judged on what would be sent: a name in `read` that does not fit is no reading. */
function isRead(adapter: Pick<ProviderAdapter, 'reads'>, request: HttpRequest): boolean {
    const method = request.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD') return true;
    const read = request.ownRight ? undefined : adapter.reads.find((x) => x.name === request.read);
    return read !== undefined && read.method.toUpperCase() === method && pathFits(new URL(request.url).pathname, read.path) && (read.action === undefined || actionFits(request, read.action));
}

/** Why this request may not go out, or null. Judged on what would be sent, not on what the adapter says of it. */
export function refusalOf(adapter: Pick<ProviderAdapter, 'hosts' | 'reads'>, request: HttpRequest, applying: boolean): string | null {
    let url: URL;
    try { url = new URL(request.url); } catch { return 'it has no address'; }
    if (url.protocol !== 'https:' || url.port !== '' || url.username !== '' || url.password !== '') return 'its address is not plain https';
    if (!adapter.hosts.some((h) => hostFits(url.hostname, h))) return `${url.hostname} is not one of the provider's hosts`;
    if (Object.keys(request.headers ?? {}).some((h) => SIGN_HEADERS.has(h.toLowerCase()))) return 'the sign-in is added by Genie, not by the adapter';
    const method = request.method.toUpperCase();
    if (applying || isRead(adapter, request)) return null;
    if (request.ownRight) return 'a link with its own right may only be used to change something in an approved step';
    return `${method} may change something, and no step was approved`;
}

async function textOf(answer: Response): Promise<string> {
    if (!answer.body) return '';
    const parts: Uint8Array[] = [], reader = answer.body.getReader();
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MOST_BYTES) { void reader.cancel().catch(() => undefined); return stop('not-understood', 'The provider sent more than Genie reads. Try again later. If it stays so, update Genie.', true); }
        parts.push(value);
    }
    return Buffer.concat(parts).toString('utf8');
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
    } catch { return stop('not-understood', NOT_UNDERSTOOD, true); }
}

/** Where a link leads, however it is spelled. */
function placeOf(address: string): string | null {
    try { const url = new URL(address); return `${url.origin}${decodeURIComponent(url.pathname).replace(/[/]+/g, '/').replace(/[/]$/, '')}`; } catch { return null; }
}

/** Whether this is the link the provider gave for the step's own target, with the approved commit added and nothing else. */
function hookFits(request: HttpRequest, link: string, commitIn: string, commit: string): boolean {
    if (!request.ownRight || request.body !== undefined || Object.keys(request.headers ?? {}).length > 0 || request.method.toUpperCase() !== 'POST') return false;
    let given: URL, asked: URL;
    try { given = new URL(link); asked = new URL(request.url); } catch { return false; }
    const want = [...given.searchParams, [commitIn, commit]];
    return !given.searchParams.has(commitIn) && asked.origin === given.origin && asked.pathname === given.pathname && asked.hash === '' && JSON.stringify([...asked.searchParams]) === JSON.stringify(want);
}

/** The link, and the parts of it that a provider could quote alone. */
function hookTexts(link: string, id: string | undefined): string[] {
    let url: URL;
    try { url = new URL(link); } catch { return [link]; }
    return [link, `${url.pathname}${url.search}`, ...[...url.pathname.split('/'), ...url.searchParams.values()].filter((part) => part.length >= 16 && part !== id)];
}

/** So that no part of a longer one is left when a shorter one in it was taken out. */
const longestFirst = (texts: readonly string[]): string[] => [...texts].sort((a, b) => b.length - a.length);
const SECRET_HEADER = /auth|cookie|token|secret|signature|key/i;
/** What a request was signed with, whole and in its parts: "Bearer x" and x, a signature and its credential. */
function signTexts(signed: Readonly<Record<string, string>>): string[] {
    return Object.entries(signed).filter(([name]) => SECRET_HEADER.test(name)).flatMap(([, value]) => [value, ...value.split(/[ ,;]+/).flatMap((part) => [part, part.slice(part.indexOf('=') + 1)])]).filter((text) => text.length >= 8);
}

const inWord = (char: string | undefined): boolean => char !== undefined && /[A-Za-z0-9]/.test(char);
/** Where it stands by itself, and not within another word. */
function withoutWord(text: string, word: string): string {
    const parts = text.split(word);
    return parts.slice(1).reduce((out, part, i) => out + (inWord(parts[i]!.at(-1)) || inWord(part[0]) ? word : REDACTED) + part, parts[0]!);
}

/** Without the values, however the provider spells them. A short one (a port, "true") is only taken out where it stands as a word. */
function withoutValues(text: string, given: ReadonlySet<string>): string {
    const long = new Set<string>();
    let out = text;
    for (const value of given) {
        if (value.length < 8) { if (value !== '') out = withoutWord(out, value); continue; }
        const inAddress = new URLSearchParams({ v: value }).toString().slice(2);
        for (const form of [value, JSON.stringify(value).slice(1, -1), inAddress, inAddress.replaceAll('+', '%20'), Buffer.from(value).toString('base64'), ...value.split(/\r?\n/).filter((line) => line.length >= 16)]) long.add(form);
    }
    return String(redactSecrets(out, longestFirst([...long])));
}

/** Waits for it no longer than the signal lets it. What goes on by itself then holds nobody. */
function until<T>(work: Promise<T>, signal: AbortSignal, reason: string): Promise<T> {
    return new Promise((done, failed) => {
        const cut = (): void => failed(new ProviderProblem(failure('unreachable', reason), false));
        if (signal.aborted) { work.catch(() => undefined); cut(); return; }
        signal.addEventListener('abort', cut, { once: true });
        const over = (): void => signal.removeEventListener('abort', cut);
        work.then((value) => { over(); done(value); }, (error: unknown) => { over(); failed(error); });
    });
}

/**
 * An account for one call. `signIn`: which of its sign-ins this is; connected again, it has another. What was opened with one is not used
 * for the other. `identity`: who it was connected as; null only while it is being connected.
 */
export interface AccountHandle { readonly accountId: string; readonly how: ConnectHow; readonly signIn: string; readonly identity: AccountIdentity | null; readonly kept: KeptSignIn }

/** What one call has met. `own`: the hook's link of the step's target. `links`: every hook's link. `signs`: what was signed with. */
interface Seen { readonly own: Set<string>; readonly links: Set<string>; readonly signs: Set<string>; wrote: boolean }
const nothingSeen = (): Seen => ({ own: new Set(), links: new Set(), signs: new Set(), wrote: false });
interface Opening { readonly opened: Promise<OpenSignIn>; readonly over: AbortController; readonly accountId: string; readonly how: ConnectHow; waiting: number }

export class ProviderSessions {
    readonly #ports: SessionPorts;
    readonly #now: () => number;
    readonly #open = new Map<string, { readonly signIn: string; readonly opened: OpenSignIn }>();
    readonly #opening = new Map<string, Opening>();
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

    /** As `forget`, and what is being opened for it is stopped: the account is gone, or has another sign-in now. */
    close(accountId: string): void {
        this.forget(accountId);
        for (const [key, going] of [...this.#opening]) if (going.accountId === accountId) { this.#opening.delete(key); going.over.abort(); }
    }

    /** Deletes what the provider's program kept of this sign-in in Genie's folder. False: it is still there. */
    async leave(signIn: string): Promise<boolean> { return await this.#ports.leave?.(signIn).catch(() => false) ?? false; }

    /** The digest of an env var's value: the same value under the same name in the same account, and nothing else, gives the same mark. */
    mark(accountId: string, name: string, value: string): string {
        return createHmac('sha256', this.#ports.markKey).update(JSON.stringify([accountId, name, value])).digest('hex');
    }

    /** For one call. `step`: the person approved exactly this one; null: nothing may be changed. */
    #session(adapter: ProviderAdapter, account: AccountHandle, step: ProviderStep | null, signal: AbortSignal, seen: Seen): ProviderSession {
        const id = step?.resource.providerId, wanted = step?.with, commit = step?.kind === 'deploy' && wanted !== null && typeof wanted === 'object' && 'commit' in wanted ? wanted.commit : undefined;
        let hookSent = false;
        const isOwn = (request: HttpRequest): boolean => id !== undefined && id !== '' && typeof commit === 'string' && request.method.toUpperCase() === 'GET' && !request.ownRight && new URL(request.url).pathname.split('/').at(-1) === encodeURIComponent(id);
        return {
            accountId: account.accountId, signal, now: this.#now,
            mark: (name, value) => this.mark(account.accountId, name, value),
            http: async (request) => {
                const refusal = refusalOf(adapter, request, step !== null);
                if (refusal !== null) return stop('refused', `Genie did not send this: ${refusal}.`);
                const reads = isRead(adapter, request), at = placeOf(request.url);
                if ((request.ownRight && !reads) || [...seen.links].some((link) => placeOf(link) === at)) {
                    const { hook } = adapter;
                    if (!hook || hookSent || typeof commit !== 'string' || ![...seen.own].some((link) => hookFits(request, link, hook.commitIn, commit))) return stop('refused', 'Genie did not send this: it is not the deploy that was approved.');
                    hookSent = true;
                }
                const signed = request.ownRight ? {} : await until((await this.#signedIn(adapter, account, signal)).sign(request), signal, STOPPED);
                for (const text of signTexts(signed)) seen.signs.add(text);
                if (!reads) seen.wrote = true;
                const answer = await this.#send(request, signed, signal, !reads);
                if (!adapter.hook) return answer;
                const { answer: clean, links } = withoutHook(answer, adapter.hook.field);
                for (const link of links) seen.links.add(link);
                if (!isOwn(request)) return clean;
                // More than one: nobody can tell which is the target's own.
                if (links.length > 1) return clean;
                for (const link of links) seen.own.add(link);
                return answer;
            },
        };
    }

    /**
     * One call of an adapter that changes nothing, its reply made safe to show. A thrown fault of an adapter is `not-understood`: its own
     * words may quote anything, so they are not passed on.
     */
    async call<T extends object>(adapter: ProviderAdapter, account: AccountHandle, ask: (session: ProviderSession) => Promise<Reply<T>>, signal?: AbortSignal): Promise<Reply<T>> {
        const seen = nothingSeen();
        let reply: Reply<T>;
        try { reply = await ask(this.#session(adapter, account, null, signal ?? new AbortController().signal, seen)); } catch (error) { reply = error instanceof ProviderProblem ? error.failure : failure('not-understood', NOT_UNDERSTOOD); }
        if (reply.ok) return reply;
        if (reply.why === 'sign-in-again') this.forget(account.accountId);
        return { ...reply, reason: String(redactSecrets(reply.reason, longestFirst([...seen.links, ...seen.signs, ...await this.#secrets(account)]))) };
    }

    /**
     * One step that the person approved, and the only call that may change anything. The reply is made safe to show and to write down. When
     * the adapter fails on the way and something had been sent, nobody knows what was made, and it says so.
     */
    async apply(adapter: ProviderAdapter, account: AccountHandle, step: ProviderStep, ports: ApplyPorts, signal: AbortSignal): Promise<Applied> {
        const seen = nothingSeen(), given = new Set<string>();
        let done: Applied;
        try { done = await adapter.apply(this.#session(adapter, account, step, signal, seen), step, { ...ports, secret: async (name) => { const value = await ports.secret(name); given.add(value); return value; } }); } catch (error) {
            done = { ...(error instanceof ProviderProblem ? error.failure : failure('not-understood', seen.wrote ? 'The provider answered in a way Genie does not know. Look there whether the change was made, before you try again.' : NOT_UNDERSTOOD)), made: seen.wrote ? 'unknown' : 'nothing' };
        }
        if (!done.ok && done.why === 'sign-in-again') this.forget(account.accountId);
        const hidden = [...[...seen.own].flatMap((link) => hookTexts(link, step.resource.providerId)), ...seen.links, ...seen.signs];
        const safe = redactSecrets(done, longestFirst([...hidden, ...await this.#secrets(account)])) as Applied;
        // The values the step was given are taken out of the words alone: the name of what was made may well be one of them ("orders").
        const words = (text: string): string => withoutValues(text, given), requestId = safe.requestId ? words(safe.requestId) : safe.requestId;
        return safe.ok ? { ...safe, requestId: requestId ?? null, ...(safe.stays ? { stays: safe.stays.map(words) } : {}) } : { ...safe, reason: words(safe.reason), ...(requestId ? { requestId } : {}) };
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
        return [...found];
    }

    async #signedIn(adapter: ProviderAdapter, account: AccountHandle, signal: AbortSignal): Promise<OpenSignIn> {
        const id = account.accountId, held = this.#open.get(id);
        if (held && held.signIn === account.signIn && (held.opened.until === null || held.opened.until - this.#now() > NEARLY_OVER_MS)) return held.opened;
        // One at a time: two renewals would spend the same refresh token, and one of them would lose the account.
        const key = JSON.stringify([id, account.signIn]);
        let going = this.#opening.get(key);
        if (!going) {
            const over = new AbortController(), forgotten = this.#forgotten.get(id), limit = AbortSignal.timeout(OPEN_TIMES * (this.#ports.timeoutMs ?? TIMEOUT_MS));
            const now = this.#openNow(adapter, account, AbortSignal.any([over.signal, limit])).then((opened) => { if (this.#forgotten.get(id) === forgotten) this.#open.set(id, { signIn: account.signIn, opened }); return opened; });
            const opened = until(until(now, limit, 'The sign-in could not be opened in time. Try again.'), over.signal, STOPPED);
            const mine: Opening = { opened, over, accountId: id, how: account.how, waiting: 0 };
            const done = (): void => { if (this.#opening.get(key) === mine) this.#opening.delete(key); };
            opened.then(done, done);
            this.#opening.set(key, mine);
            going = mine;
        }
        going.waiting += 1;
        try { return await until(going.opened, signal, STOPPED); } finally {
            going.waiting -= 1;
            // Nobody waits any more. A program is ended, so that the next one does not wait for it. A renewal goes on to its end: its new
            // sign-in is the only one that works then, and has to be kept.
            if (going.waiting === 0 && going.how === 'tool' && this.#opening.get(key) === going) { this.#opening.delete(key); going.over.abort(); }
        }
    }

    async #openNow(adapter: ProviderAdapter, account: AccountHandle, signal: AbortSignal): Promise<OpenSignIn> {
        const way = adapter.ways.find((w) => w.how === account.how);
        if (!way) return stop('sign-in-again', 'Genie does not offer the way this account was connected any more. Connect it again.');
        const read = await account.kept.read();
        if (!read.ok) throw new ProviderProblem(read, false);
        const place = way.how === 'tool' ? way.place : undefined;
        const ports: SignInPorts = {
            now: this.#now,
            run: async (args, input) => (way.how !== 'tool' ? stop('refused', 'Genie did not run this: the account is not connected through a program.')
                : until(this.#ports.run({ provider: adapter.provider, signIn: account.signIn, args, signal, ...(input === undefined ? {} : { input }), ...(place ? { place } : {}) }), signal, STOPPED)),
            http: async (request) => {
                // A renewal is a POST by its nature; where it goes is held to the same hosts.
                const refusal = refusalOf(adapter, request, true);
                return refusal === null ? this.#send(request, {}, signal, false) : stop('refused', `Genie did not send this: ${refusal}.`);
            },
        };
        const opened = await way.open(read.kept, ports);
        if (!opened.ok) throw new ProviderProblem(opened, false);
        if (opened.kept !== null && opened.kept !== read.kept) {
            const kept = await account.kept.write(opened.kept, read.kept);
            if (!kept.ok) throw new ProviderProblem(kept, false);
        }
        if (account.identity !== null) await this.#isStill(adapter, account, account.identity, opened, signal);
        return opened;
    }

    /** Whoever signed in anew where this sign-in comes from: nothing is read or changed in another account than the one that was connected. */
    async #isStill(adapter: ProviderAdapter, account: AccountHandle, was: AccountIdentity, opened: OpenSignIn, signal: AbortSignal): Promise<void> {
        const signs = new Set<string>();
        const session: ProviderSession = {
            accountId: account.accountId, signal, now: this.#now, mark: (name, value) => this.mark(account.accountId, name, value),
            http: async (request) => {
                const refusal = refusalOf(adapter, request, false);
                if (refusal !== null) return stop('refused', `Genie did not send this: ${refusal}.`);
                const signed = request.ownRight ? {} : await opened.sign(request);
                for (const text of signTexts(signed)) signs.add(text);
                const answer = await this.#send(request, signed, signal, false);
                return adapter.hook ? withoutHook(answer, adapter.hook.field).answer : answer;
            },
        };
        let who: Reply<{ readonly identity: AccountIdentity }>;
        try { who = await adapter.identity(session); } catch (error) { who = error instanceof ProviderProblem ? error.failure : failure('not-understood', NOT_UNDERSTOOD); }
        if (!who.ok) throw new ProviderProblem({ ...who, reason: String(redactSecrets(who.reason, longestFirst([...signs]))) }, false);
        if (who.identity.id !== was.id) stop('sign-in-again', otherAccountWords(who.identity, was));
    }

    async #send(request: HttpRequest, signed: Readonly<Record<string, string>>, signal: AbortSignal, changes: boolean): Promise<HttpAnswer> {
        try {
            const answer = await this.#ports.fetch(request.url, {
                method: request.method.toUpperCase(), headers: { ...request.headers, ...signed }, redirect: 'manual',
                ...(request.body === undefined ? {} : { body: request.body as BodyInit }),
                signal: AbortSignal.any([signal, AbortSignal.timeout(this.#ports.timeoutMs ?? TIMEOUT_MS)]),
            });
            if (answer.status >= 300 && answer.status < 400 && answer.status !== 304) return stop('not-understood', 'The provider sent Genie to another address, and Genie did not follow it. Try again later. If it stays so, update Genie.', true);
            return { status: answer.status, headers: Object.fromEntries(answer.headers), text: await textOf(answer) };
        } catch (error) {
            if (error instanceof ProviderProblem) throw error;
            return stop('unreachable', `${signal.aborted ? 'It was stopped before the provider answered.' : 'The provider did not answer.'} ${changes ? 'Look there whether the change was made, before you try again.' : signal.aborted ? 'There is nothing to do.' : 'Check the internet connection and try again.'}`, true);
        }
    }
}
