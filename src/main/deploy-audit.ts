import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { KEY_SHAPES, PRIVATE_KEY } from '../core/deploy-keys.js';
import { canonicalJson, sha256Hex } from './deploy-plan.js';

/**
 * DEPLOYMENT: THE AUDIT LOG (Tynn #871; spec .ai/plans/specs/deployment.md §4.7).
 *
 * Append-only JSONL in host state (`deploy-audit.jsonl`): one record per plan, approval, rejection, apply step, provider
 * error and credential event. Each line carries `prev` (the previous line's hash) and `hash` (over `prev` and the line's
 * own content), so editing or deleting any past line is found by `verify()`, which names the first line that fails.
 *
 * SECRETS ARE TAKEN OUT BEFORE A LINE IS WRITTEN: those Genie knows, and those whose shape or name says so. `redactSecrets` removes:
 * - every token Genie holds for a cloud account, wherever it appears (`knownSecrets`), whatever its shape;
 * - the value behind a name that says it is secret, in any text: in an address, JSON or a header line, whatever the value looks like;
 * - what has the form of a key: the one list of core/deploy-keys.ts, and `Bearer …`;
 * - the value of any secret-named field (token, secret, password, api key, authorization, value);
 * - the values of env vars (the names stay: "set DB_PASSWORD" is the record, its value is not).
 */

export type AuditActor = { readonly kind: 'person' } | { readonly kind: 'agent'; readonly name: string; readonly workspace: string } | { readonly kind: 'genie' };

export interface AuditRecord {
    readonly actor: AuditActor;
    readonly action: string;
    readonly result: string;
    readonly accountId?: string;
    readonly target?: string;
    /** The workspace it was done in, and what the place was called then: a place that is gone is still named (Tynn #883). */
    readonly workspaceId?: string;
    readonly name?: string;
    readonly planHash?: string;
    readonly approvalId?: string;
    readonly requestId?: string;
    readonly estimate?: unknown;
}

export type AuditVerdict = { readonly ok: true; readonly records: number } | { readonly ok: false; readonly line: number; readonly reason: string };

export const REDACTED = '[redacted]';
const GENESIS = '0'.repeat(64);

const KEY_FORMATS: readonly RegExp[] = [...KEY_SHAPES.map(([, shape]) => shape), /\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi];
const SECRET_FIELD = /^(?:token|access_?token|refresh_?token|secret|client_?secret|password|passphrase|api_?key|access_?key|secret_?access_?key|private_?key|authorization|value)$/i;
const ENV_FIELD = /^(?:env|env_?vars|environment_?variables|variables|secrets)$/i;

/** How a name says that what stands behind it is secret. A plain "key" says it only before an "=": "key: value" is also how anything is listed. */
const NAME = String.raw`(?:(?:token|passw(?:or)?d|passphrase|pwd|secret|secret_?key|credentials?|signature|(?<![A-Za-z0-9])sig|api_?key|access_?key|private_?key|[_-]key)(?:[_-][A-Za-z0-9_-]{0,40})?)(?![A-Za-z0-9])`;
const PLAIN_KEY = String.raw`(?<![A-Za-z0-9_-])key(?![A-Za-z0-9_-])`;
const AFTER = String.raw`(?:\\?["'])?[ \t]{0,8}`, REST = String.raw`[^\s&,;"'\\<>]`;
/** Not what is cleaned already, nor what is no secret: yes, no and nothing, and where a list or an object of its own begins. */
const NO_VALUE = String.raw`(?!\[redacted\]|[{[](?:[\s"'\\{}[\]]|$)|(?:true|false|null|undefined)(?![A-Za-z0-9]))`;
const IN_QUOTES = String.raw`(?<quote>\\?["'])(?!\[redacted\])(?:(?!\k<quote>)(?:\\.|[^\r\n\\])){1,4096}(?=\k<quote>)`;
const behind = (name: string, sign: string, value: string, quoted = `${IN_QUOTES}|`): RegExp => new RegExp(String.raw`(?<before>${name}${AFTER}(?:${sign})[ \t]{0,8})(?:${quoted}(?:\\?["'])?${NO_VALUE}${value})`, 'gi');
const NAMED: readonly RegExp[] = [
    behind('authorization', '=>|=|:', String.raw`(?:[A-Za-z0-9-]{1,40}[ \t]+)?(?!\[redacted\])${REST}+`),
    behind(NAME, '=>|={1,3}|:', `${REST}+`),
    behind(PLAIN_KEY, '=>|={1,3}', `${REST}+`),
    behind(PLAIN_KEY, ':', String.raw`(?:(?=[^\s"']{0,64}[0-9])${REST}{12,}|${REST}{24,})`, ''),
];
/** The password in an address: `postgres://app:here@host`. */
const IN_ADDRESS = /(:[/][/][^\s/:@"']{0,256}:)(?!\[redacted\])[^\s/@"']{1,1024}@/g;

function redactText(text: string, known: readonly string[]): string {
    let out = text;
    for (const secret of known) if (secret.length > 0) out = out.split(secret).join(REDACTED);
    for (const pattern of KEY_FORMATS) out = out.replace(pattern, REDACTED);
    out = out.replace(IN_ADDRESS, `$1${REDACTED}@`);
    for (const pattern of NAMED) out = out.replace(pattern, (...all) => { const { before, quote } = all.at(-1) as { before: string; quote?: string }; return `${before}${quote ?? ''}${REDACTED}`; });
    return out;
}

/** Each text of an answer cleaned, the names of its fields too. Its fields stay: what one is called says nothing here (a choice has a `value`). */
export function withoutSecretTexts<T>(value: T, known: readonly string[]): T {
    const clean = (now: unknown): unknown => (typeof now === 'string' ? redactText(now, known) : Array.isArray(now) ? now.map(clean)
        : now !== null && typeof now === 'object' ? Object.fromEntries(Object.entries(now).map(([name, one]) => [redactText(name, known), clean(one)])) : now);
    return clean(value) as T;
}

/** A line that is nothing but the inside of a key, with or without the time before it; what ends one, for a page may begin in the middle of it. */
const KEY_LINE = /^(?:[0-9T:.Z+-]{10,40} )?(?:[A-Za-z0-9+/=]{60,}|-----END [A-Z0-9 ]{0,40}PRIVATE KEY(?: BLOCK)?-----)\r?$/;
/** The lines of a log without the private keys that stand over several of them: cleaned one by one, only the first line of each would be found. As many come back as were given. */
export function withoutKeyBlocks(lines: readonly string[]): string[] {
    const now = lines.join('\n').replace(PRIVATE_KEY, (all) => all.split('\n').map(() => REDACTED).join('\n')).split('\n')
        .map((line, i, all) => (KEY_LINE.test(line) || (/^(?:[0-9T:.Z+-]{10,40} )?[A-Za-z0-9+/=]+\r?$/.test(line) && /^(?:[0-9T:.Z+-]{10,40} )?-----END [A-Z0-9 ]{0,40}PRIVATE KEY/.test(all[i + 1] ?? '')) ? REDACTED : line));
    let at = 0;
    return lines.map((line) => now.slice(at, at += line.split('\n').length).join('\n'));
}

/** The value with every secret removed (a new value; the input is not changed). */
export function redactSecrets(value: unknown, known: readonly string[]): unknown {
    if (typeof value === 'string') return redactText(value, known);
    if (Array.isArray(value)) return value.map((item) => redactSecrets(item, known));
    if (value !== null && typeof value === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, item] of Object.entries(value)) {
            if (SECRET_FIELD.test(key)) out[key] = REDACTED;
            else if (ENV_FIELD.test(key) && item !== null && typeof item === 'object' && !Array.isArray(item)) {
                out[key] = Object.fromEntries(Object.keys(item).map((name) => [redactText(name, known), REDACTED]));
            } else out[key] = redactSecrets(item, known);
        }
        return out;
    }
    return value;
}

const lineHash = (prev: string, body: unknown): string => sha256Hex(`${prev}\n${canonicalJson(body)}`);

export class DeployAudit {
    readonly #file: string;
    readonly #knownSecrets: () => readonly string[];
    readonly #now: () => number;
    #prev: string | null = null;
    #tail: Promise<unknown> = Promise.resolve();

    constructor(file: string, options: { readonly knownSecrets: () => readonly string[]; readonly now?: () => number }) {
        this.#file = file;
        this.#knownSecrets = options.knownSecrets;
        this.#now = options.now ?? Date.now;
    }

    /** Appends one record. Appends are written one at a time, in call order, so the chain never forks. */
    append(record: AuditRecord): Promise<void> {
        const run = this.#tail.then(() => this.#write(record));
        this.#tail = run.catch(() => undefined);
        return run;
    }

    async #write(record: AuditRecord): Promise<void> {
        this.#prev ??= await this.#lastHash();
        const body = redactSecrets({ at: new Date(this.#now()).toISOString(), ...record }, this.#knownSecrets()) as Record<string, unknown>;
        const prev = this.#prev;
        const hash = lineHash(prev, body);
        await mkdir(dirname(this.#file), { recursive: true });
        await appendFile(this.#file, `${JSON.stringify({ ...body, prev, hash })}\n`, { mode: 0o600 });
        this.#prev = hash;
    }

    async #lines(): Promise<string[]> {
        let text: string;
        try {
            text = await readFile(this.#file, 'utf8');
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
            throw error;
        }
        return text.split('\n').filter((line) => line.trim().length > 0);
    }

    /** Every line as it stands, for the person's own copy. Null: it cannot be read, or a line of it is none of Genie's. */
    async read(): Promise<(AuditRecord & { readonly at: string })[] | null> {
        try { await this.#tail; return (await this.#lines()).map((line) => JSON.parse(line) as AuditRecord & { readonly at: string }); } catch { return null; }
    }

    async #lastHash(): Promise<string> {
        const lastLine = (await this.#lines()).at(-1);
        if (lastLine === undefined) return GENESIS;
        const last = JSON.parse(lastLine) as { hash?: unknown };
        if (typeof last.hash !== 'string') throw new Error('The deploy audit log\'s last line has no hash; it was changed outside Genie.');
        return last.hash;
    }

    /** Walks the chain from the first line; names the first line that was edited, removed after, or is not a record. */
    async verify(): Promise<AuditVerdict> {
        const lines = await this.#lines();
        let prev = GENESIS;
        for (const [i, line] of lines.entries()) {
            let parsed: Record<string, unknown>;
            try {
                parsed = JSON.parse(line) as Record<string, unknown>;
            } catch {
                return { ok: false, line: i + 1, reason: 'not a JSON record' };
            }
            const { prev: claimedPrev, hash, ...body } = parsed;
            if (claimedPrev !== prev) return { ok: false, line: i + 1, reason: 'the chain is broken here: a line before it was removed or changed' };
            if (hash !== lineHash(prev, body)) return { ok: false, line: i + 1, reason: 'this line was edited after it was written' };
            prev = hash as string;
        }
        return { ok: true, records: lines.length };
    }
}
