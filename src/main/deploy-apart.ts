import { makePlan, type Plan } from './deploy-plan.js';
import type { ProviderStep, Want } from './deploy-provider.js';
import { allGiven, givenText, holdsSecret } from './deploy-shown.js';
import type { Keychain, SecretName } from './keychain.js';

/**
 * A COMMAND OR A FIELD WITH A KEY IN IT IS KEPT APART (Tynn #875). Keys live in the OS keychain and nowhere else, and the list of plans is a file.
 * So a plan that waits holds a mark in the place of such a text, and the text itself is one entry of the keychain for that plan. The mark is made
 * with this machine's key, so the same text has the same mark and another text another: a plan is approved, and compared, with the marks in it.
 *
 * What the service is set to now may hold one as well. That is only compared, so a mark is all that is kept of it.
 *
 * The entry goes when the plan does, or when nothing more can be asked about it. Without the keychain there is no such plan.
 */
export type Apart = Readonly<Record<string, string>>;
type Parts = { readonly want: Want; readonly plan: Plan<ProviderStep> };

/** A text this short stands in many others: inside another it is not looked for. */
const INSIDE_FROM = 8;
const entry = (itemId: string): SecretName => `deploy/plan/${itemId}`;

/** Each text in it, with the name it stands under. */
const named = (name: string, value: unknown, swap: (name: string, text: string) => string): unknown =>
    typeof value === 'string' ? swap(name, value) : Array.isArray(value) ? value.map((v) => named(name, v, swap)) : value !== null && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, named(k, v, swap)])) : value;
const replaced = (value: unknown, swap: (text: string) => string): unknown => named('', value, (_name, text) => swap(text));
/** Each `from` where it stands, the longest first, for one may lie in another. */
function swapping(pairs: readonly (readonly [string, string])[], from: number): (text: string) => string {
    const sorted = [...pairs].sort(([a], [b]) => b.length - a.length);
    return (text) => sorted.reduce((now, [a, b]) => (now === a ? b : a.length >= from ? now.split(a).join(b) : now), text);
}
/** Only where such a text can stand: what was asked, and what the steps send. A name that is the same word stays a name. */
function swapped<T extends Parts>({ want, plan }: T, swap: (text: string) => string): Parts {
    const spec = want.kind === 'be' ? want.spec : null, fields = (of: Readonly<Record<string, string>>): Readonly<Record<string, string>> => replaced(of, swap) as Record<string, string>;
    return {
        want: spec === null ? want : { kind: 'be', spec: { ...spec, build: spec.build === null ? null : swap(spec.build), start: spec.start === null ? null : swap(spec.start), fields: fields(spec.fields), resources: spec.resources.map((r) => ({ ...r, fields: fields(r.fields) })), ...(spec.workers ? { workers: spec.workers.map((w) => ({ ...w, start: swap(w.start), fields: fields(w.fields) })) } : {}) } },
        plan: makePlan({ ...plan, steps: plan.steps.map((step) => ({ ...step, with: replaced(step.with, swap) as ProviderStep['with'] })) }),
    };
}

/** The commands and fields of it that hold a key. */
export const textsWithKeys = (want: Want): string[] => (want.kind !== 'be' ? [] : allGiven(want.spec).flatMap((given) => {
    const text = givenText(want.spec, given)!;
    return holdsSecret(given.of === 'field' ? given.field : given.of, text) ? [text] : [];
}));

/** As it is kept, and what is kept apart of it, by its mark. */
export function keptApart(parts: Parts, mark: (text: string) => string): Parts & { readonly apart: Apart } {
    const pairs = [...new Set(textsWithKeys(parts.want))].filter((text) => text !== '').map((text) => [text, `kept apart: ${mark(text)}`] as const);
    const live = named('', parts.plan.live, (name, text) => (holdsSecret(name, text) ? `hidden: ${mark(text)}` : text)) as Plan['live'];
    return { ...swapped({ want: parts.want, plan: { ...parts.plan, live } }, swapping(pairs, INSIDE_FROM)), apart: Object.fromEntries(pairs.map(([text, at]) => [at, text])) };
}
/** With the texts in their places again. */
export const whole = (parts: Parts, apart: Apart): Parts => swapped(parts, swapping(Object.entries(apart), 1));

export type ApartRead = { readonly ok: true; readonly apart: Apart } | { readonly ok: false; readonly reason: string };

/** Those entries of the keychain. */
export class ApartTexts {
    readonly #keychain: Pick<Keychain, 'get' | 'set' | 'delete'>;
    readonly #log: (line: string) => void;
    readonly #ids = new Set<string>();

    constructor(keychain: Pick<Keychain, 'get' | 'set' | 'delete'>, log: (line: string) => void) { this.#keychain = keychain; this.#log = log; }

    /** Null, or why it cannot be kept. */
    async put(itemId: string, apart: Apart): Promise<string | null> {
        const why = await this.#keychain.set(entry(itemId), JSON.stringify(apart)).then((r) => (r.ok ? null : r.reason), (error: unknown) => String(error));
        if (why === null) return null;
        this.#log(`deploy: what has a key in it was not kept: ${why}`);
        await this.remove(itemId);
        return 'A command or field here has a key in it. Genie keeps keys only in this computer’s keychain, and that does not take it now. Nothing was done.';
    }

    async get(itemId: string): Promise<ApartRead> {
        const read = await this.#keychain.get(entry(itemId)).catch((error: unknown) => ({ kind: 'unavailable', reason: String(error) }) as const);
        if (read.kind === 'missing') return { ok: false, reason: 'A command or field here has a key in it, and that is not in this computer’s keychain any more. Reject this one and ask for it again.' };
        if (read.kind === 'unavailable') { this.#log(`deploy: what has a key in it was not read: ${read.reason}`); return { ok: false, reason: 'A command or field here has a key in it, and this computer’s keychain does not give it now. Try again.' }; }
        try { return { ok: true, apart: JSON.parse(read.value) as Apart }; } catch { return { ok: false, reason: 'A command or field here has a key in it, and what the keychain has of it cannot be read. Reject this one and ask for it again.' }; }
    }

    /** From here on it is removed when it is in no such list any more. */
    hold(itemId: string): void { this.#ids.add(itemId); }
    /** `needed`: those whose texts may still be asked for. */
    tidy(needed: ReadonlySet<string>): void {
        for (const id of this.#ids) if (!needed.has(id)) { this.#ids.delete(id); void this.remove(id); }
    }
    async remove(itemId: string): Promise<void> {
        const why = await this.#keychain.delete(entry(itemId)).then((r) => (r.ok ? null : r.reason), (error: unknown) => String(error));
        if (why !== null) this.#log(`deploy: a text with a key in it is still in the keychain: ${why}`);
    }
}
