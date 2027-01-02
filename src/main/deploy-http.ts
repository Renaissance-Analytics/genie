import { quote } from '../core/deploy-words.js';
import { ProviderProblem, type Applied, type ApplyPorts, type Failure, type Given, type HttpAnswer, type PlannedStep, type ProviderRef, type ProviderStep, type Reply } from './deploy-provider.js';

/**
 * DEPLOYMENT: WHAT THE TYPED CLIENTS SHARE (Tynn #878): reading an answer strictly, and saying in plain words why there is none.
 *
 * AN ANSWER IS NEVER REPEATED. It can hold env var values and database passwords, and so can the message of a failed `JSON.parse`. A `Stop`
 * names the place that did not fit, never what stood there.
 *
 * What the host's session throws (no answer, not sent) is not caught here: the host words it.
 */

export class Stop extends Error {
    /** `lost`: the provider's answer itself leaves open whether a change was made. */
    constructor(readonly failure: Failure, readonly lost = false) { super(failure.why); }
}
export const stop = (why: Failure['why'], reason: string, more: Partial<Pick<Failure, 'retryAt' | 'needs' | 'requestId'>> = {}): Stop => new Stop({ ok: false, why, reason, ...more });

/** What to do next, for what a provider answers of itself. A reason with a link says so already, and a `refused` is worded where it is made. */
const NEXT: Readonly<Partial<Record<Failure['why'], string>>> = {
    'sign-in-again': 'Connect the account again.', 'no-access': 'Give this sign-in the right there, or connect another one.', 'not-found': 'Look there whether it still exists.',
    'busy': 'Wait until that is done, then try again.', 'too-many': 'Try again in a while.', 'unreachable': 'Try again in a while.', 'not-understood': 'Try again in a while. If it stays so, do it at the provider.',
};
const withNext = (f: Failure, unknown = false): Failure => {
    const next = unknown ? 'Look at the provider whether it was made, before you try again.' : NEXT[f.why];
    return next === undefined || f.reason.includes('https://') ? f : { ...f, reason: `${f.reason} ${next}` };
};

/** A read: a `Stop` is its answer. */
export async function reading<T extends object>(run: () => Promise<T>): Promise<Reply<T>> {
    try {
        return { ok: true, ...(await run()) };
    } catch (error) {
        if (error instanceof Stop) return withNext(error.failure);
        throw error;
    }
}
/** These are a clear no: nothing was made. No answer, trouble at the provider or an answer that is not understood leave it open. */
const NO: ReadonlySet<Failure['why']> = new Set(['sign-in-again', 'no-access', 'not-found', 'too-many', 'busy', 'refused']);
/** One change. `sent` is set right before the change itself goes out; what stops it earlier has made nothing. */
export async function changing(run: (change: { sent: boolean }) => Promise<Applied>): Promise<Applied> {
    const change = { sent: false };
    try {
        return await run(change);
    } catch (error) {
        if (error instanceof Stop) {
            const made = !change.sent || (!error.lost && NO.has(error.failure.why)) ? 'nothing' : 'unknown';
            return { ...withNext(error.failure, made === 'unknown'), made };
        }
        throw error;
    }
}

/** Where a repository is, whatever way its address is written. A sign-in or a port of ssh that stands in it is left out. Null: it is no address of one. */
export function repoAt(url: string): { readonly host: string; readonly path: string } | null {
    const found = /^https:[/][/](?:[^/@]+@)?([^/]+)[/](.+)$/.exec(url) ?? /^ssh:[/][/](?:[^/@]+@)?([^/:]+)(?::[0-9]+)?[/](.+)$/.exec(url) ?? /^[^/@:]+@([^/:]+):[/]?(.+)$/.exec(url);
    const path = found?.[2]!.replace(/[/]$/, '').replace(/[.]git$/, '');
    return found && path ? { host: found[1]!.toLowerCase(), path } : null;
}
/** Its page in plain https: what a provider is sent, and what two addresses are compared by. What Genie asks for the newest commit is `askAt`. */
export function webUrl(url: string): string | null {
    const at = repoAt(url);
    return at && `https://${at.host}/${at.path}`;
}
/** The address as it came, so that Genie asks there with the person's own way in; only a sign-in in an https address is left out. */
export const askAt = (url: string): string => url.replace(/^(https:[/][/])[^/@]+@/, '$1');

export const sameCommit = (a: string, b: string): boolean => a.length >= 7 && b.length >= 7 && (a.startsWith(b) || b.startsWith(a));
/** The branch at the repository, right before a change that builds its newest commit. */
export async function atApproved(ports: ApplyPorts, repo: { readonly url: string; readonly branch: string }, commit: string): Promise<void> {
    const newest = await ports.newestCommit(repo);
    // The words and the kind of a failure at the repository are not the cloud account's.
    if (!newest.ok) throw stop('refused', `Genie could not read the newest commit of the branch ${quote(repo.branch)} at the repository, so nothing was deployed. Check that this computer can reach it, then try again.`);
    if (!sameCommit(newest.commit, commit)) throw stop('refused', `The branch ${quote(repo.branch)} has moved: its newest commit is ${newest.commit.slice(0, 12)} now. Nothing was deployed. This commit needs a new approval.`);
}

/** The fields that a step sends, by their names as they were asked for. One that was left empty is none. */
export const fieldsGiven = (fields: Readonly<Record<string, string>>, names: readonly string[], of: { readonly resource?: string; readonly worker?: string } = {}): Given[] => names.filter((name) => Object.hasOwn(fields, name) && fields[name] !== '').map((field) => ({ of: 'field', field, ...of }));

/** What each step says of itself, for the host: the values it will ask for, all of which must be there before the first step; and of a deletion whether data goes with it. Only a domain holds none. */
export function planned(step: Omit<ProviderStep, 'asks' | 'data'>, asks: readonly string[]): PlannedStep {
    const { kind } = step, said = { ...step, asks: [...asks].sort() };
    return kind === 'destroy' ? { ...said, kind, data: step.resource.kind !== 'domain' } : { ...said, kind };
}

/** Where to look for what a change makes. `all`: what is there of its kind, by its name, its mark or its commit; read before and after. */
export interface Look { readonly provider: string; readonly pageUrl: string; readonly state: 'done' | 'begun'; /** It is made some time after the answer: that it is not there says nothing. */ readonly late?: boolean; all(): Promise<readonly ProviderRef[]> }
/**
 * AFTER A CHANGE WITHOUT A CLEAR ANSWER, GENIE LOOKS WHETHER IT WAS MADE, and never sends it again. What was there before is not counted, so
 * nothing older is taken for it. One new: it was made. None: it can still come, so nobody knows, and nothing is tidied up
 * on that alone. More: the person ends what is too much. When it cannot look, before or after, nobody knows either.
 */
export async function orLooked(look: Look, send: () => Promise<Applied>): Promise<Applied> {
    const before = await look.all().then((all) => new Set(all.map((r) => r.id)), () => null);
    try {
        return await send();
    } catch (error) {
        const lost = error instanceof ProviderProblem ? error.sent : error instanceof Stop && (error.lost || !NO.has(error.failure.why));
        if (!lost || before === null) throw error;
        const { failure } = error as ProviderProblem | Stop;
        let found: readonly ProviderRef[];
        try { found = (await look.all()).filter((r) => !before.has(r.id)); } catch { throw error; }
        if (found.length === 1) return { ok: true, state: look.state, made: found[0]!, requestId: failure.requestId ?? null };
        if (found.length === 0 && look.late) throw error;
        if (found.length === 0) return { ...failure, reason: `${failure.reason} Genie looked, and it is not there now. Look at ${look.pageUrl} before you try again.`, made: 'unknown' };
        return { ...failure, reason: `${failure.reason} Genie looked, and ${look.provider} has ${found.length} of it now: ${found.map((r) => (r.name === r.id ? r.id : `${quote(r.name)} (${r.id})`)).join(', ')}. Keep one and end the others at ${look.pageUrl}`, made: 'unknown' };
    }
}

type Dict = { readonly [key: string]: unknown };
const isDict = (v: unknown): v is Dict => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One place in an answer. Reading what is not there, or is of another kind, stops as `not-understood`. */
export class Part {
    constructor(readonly provider: string, private readonly value: unknown, private readonly where: string) {}
    #misfit(): never { throw stop('not-understood', `${this.provider} answered in a way its API description does not know (at ${this.where}).`); }
    at(...path: string[]): Part {
        let part: Part = this;
        for (const key of path) part = new Part(this.provider, isDict(part.value) ? part.value[key] : part.#misfit(), `${part.where}.${key}`);
        return part;
    }
    get missing(): boolean { return this.value === undefined || this.value === null; }
    /** Not said at all. `null` is said: a provider writes "none" so. */
    get unsaid(): boolean { return this.value === undefined; }
    text(): string { return typeof this.value === 'string' ? this.value : this.#misfit(); }
    textOrNull(): string | null { return this.missing ? null : this.text(); }
    whole(): number { return Number.isSafeInteger(this.value) ? (this.value as number) : this.#misfit(); }
    truth(): boolean { return typeof this.value === 'boolean' ? this.value : this.#misfit(); }
    list(): Part[] { return Array.isArray(this.value) ? this.value.map((v, i) => new Part(this.provider, v, `${this.where}[${i}]`)) : this.#misfit(); }
    get many(): boolean { return Array.isArray(this.value); }
    texts(): string[] { return this.list().map((p) => p.text()); }
    /** Settings as words, to compare with what a person picked. What is no plain value is left out. */
    words(): Record<string, string> {
        if (!isDict(this.value)) return this.#misfit();
        return Object.fromEntries(Object.entries(this.value).flatMap(([k, v]): [string, string][] => (typeof v === 'boolean' ? [[k, v ? 'yes' : 'no']] : typeof v === 'string' || typeof v === 'number' ? [[k, String(v)]] : [])).sort(([a], [b]) => (a < b ? -1 : 1)));
    }
    /** A choice's value: providers mix numbers and texts. */
    word(): string { return typeof this.value === 'number' && Number.isFinite(this.value) ? String(this.value) : this.text(); }
}

export function parsed(provider: string, answer: HttpAnswer): Part {
    let value: unknown;
    try { value = JSON.parse(answer.text); } catch { throw stop('not-understood', `${provider} gave an answer that is not JSON.`); }
    return new Part(provider, value, 'answer');
}

/** For `notRead`: one part that the sign-in was refused, beside others that were read. Any other error ends the reading. */
export const partNotRead = (what: string, error: Stop): string => `${what} could not be read: ${error.failure.reason}`;

export function header(answer: HttpAnswer, name: string): string | null {
    const found = Object.entries(answer.headers).find(([key]) => key.toLowerCase() === name.toLowerCase());
    return found === undefined || found[1] === '' ? null : found[1];
}

/** When the provider wants the next try: `Retry-After` (seconds or a date), else the Unix time in the header it names. */
export function retryAt(answer: HttpAnswer, now: number, resetHeader?: string): number | undefined {
    const after = header(answer, 'retry-after');
    if (after !== null) {
        const at = /^\d+$/.test(after) ? now + Number(after) * 1000 : Date.parse(after);
        if (Number.isFinite(at)) return at;
    }
    const reset = resetHeader === undefined ? null : header(answer, resetHeader);
    return reset !== null && /^\d+$/.test(reset) ? Number(reset) * 1000 : undefined;
}
