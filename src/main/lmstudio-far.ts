import type { LocalModel } from '../core/local-models.js';
import { askLocal } from './local-http.js';
import { lookForServer } from './local-servers.js';

/**
 * A MODEL OF AN LM STUDIO ON ANOTHER COMPUTER (Tynn #1610). Measured 2026-12-30: a load over the network takes no name of ours,
 * the same model loaded again is a second copy with its own memory, and the names "model" and "model:2" are given out again.
 *
 *  - Nothing is ever unloaded there: whose copy it is cannot be told. A load can carry how long its copy stays without work
 *    (`ttl_seconds` in the load, measured with llmster 0.1.6-1. LM Studio's own page does not list the word. That version refuses a load with
 *    a word it does not know; an older one was not tried. In a request it does nothing for a copy that is there).
 *  - A copy with enough room is used, whoever loaded it. It is found by its model and its context, each time anew, never by the
 *    name it had before.
 *  - A second copy beside a smaller one only when the person said so.
 */
export type FarCopy =
    | { readonly ok: true; readonly name: string; readonly context: number }
    | { readonly ok: false; readonly why: 'server' | 'gone' | 'failed' }
    /** Only smaller copies are loaded: another one takes the memory again. `sizeBytes`: the model's, on disk. */
    | { readonly ok: false; readonly why: 'second'; readonly have: number | null; readonly want: number; readonly sizeBytes: number | null }
    /**
     * LM Studio refused it for its memory. `fits`: the largest that did load, when it was looked for. `notLooked`: this LM Studio
     * cannot let a copy go by itself, so none was loaded only to look.
     */
    | { readonly ok: false; readonly why: 'room'; readonly want: number; readonly needsBytes: number | null; readonly fits: number | null; readonly notLooked?: true };

/** A large model from a slow disk. */
const LOAD_MS = 20 * 60_000;
/** Looking for the largest that fits: a quarter less each time, and not below what is of no use to anybody. */
const LESS = 0.75, LEAST = 2_048;
/** What was loaded only for that goes by itself. */
const TRIED_MS = 60_000;
const GB = /approximately ([0-9][0-9.,]*) GB of memory/i;
type Loaded = 'loaded' | 'gone' | 'failed' | 'stays' | { readonly needsBytes: number | null };

export class FarLmStudio {
    #last: Promise<unknown> = Promise.resolve();

    /** `key`: the one saved for this very address. */
    constructor(private readonly o: { readonly address: string; readonly key?: string; /** How long a copy loaded here stays without work. `null`: until somebody unloads it. */ readonly unloadAfterMs?: number | null; /** Called off: a load that is under way is let go. */ readonly signal?: AbortSignal; /** The certificates to trust. Tests name theirs. */ readonly roots?: () => readonly string[] }) {}

    /** The name to send to, with what is really loaded under it. Asked before each turn. */
    beforeTurn(model: string, want: number): Promise<FarCopy> { return this.#alone(() => this.#ready(model, want, false)); }

    /** The person pressed "Load and check". `second`: they were told of the memory a second copy takes, and pressed on. */
    check(model: string, want: number, { second }: { readonly second: boolean }): Promise<FarCopy> {
        return this.#alone(async () => {
            const said = await this.#ready(model, want, second);
            if (said.ok || said.why !== 'room') return said;
            for (let less = Math.floor(want * LESS); less >= LEAST; less = Math.floor(less * LESS)) {
                const done = await this.#load(model, less, TRIED_MS, true);
                if (done === 'stays') return { ...said, notLooked: true };
                if (done === 'loaded') return { ...said, fits: less };
                if (typeof done === 'string') return said;
            }
            return said;
        });
    }

    async #ready(model: string, want: number, second: boolean): Promise<FarCopy> {
        const before = await this.#look(model);
        if ('ok' in before) return before;
        const there = this.#enough(before, want);
        if (there) return there;
        const copies = before.loaded ?? [];
        if (copies.length > 0 && !second) return { ok: false, why: 'second', have: Math.max(0, ...copies.map((c) => c.context ?? 0)) || null, want, sizeBytes: before.sizeBytes };
        const done = await this.#load(model, want, this.o.unloadAfterMs ?? null);
        if (typeof done === 'object') return { ok: false, why: 'room', want, needsBytes: done.needsBytes, fits: null };
        if (done === 'gone') return { ok: false, why: 'gone' };
        // The list decides, also after a load whose answer did not come: the name in the answer may be another model's by now.
        const after = await this.#look(model);
        return 'ok' in after ? after : this.#enough(after, want) ?? { ok: false, why: 'failed' };
    }

    #enough(model: LocalModel, want: number): FarCopy | null {
        const copy = model.loaded?.find((c) => (c.context ?? 0) >= want);
        return copy ? { ok: true, name: copy.id, context: copy.context! } : null;
    }

    async #look(model: string): Promise<LocalModel | FarCopy> {
        const read = async (): Promise<readonly LocalModel[] | null> => { const found = await lookForServer(this.o.address, { headers: this.#headers, ...this.#roots }); return found.kind === 'running' && found.server === 'lmstudio' ? found.models : null; };
        // A connection that was cut is not an answer: once more, before it is said.
        const models = await read() ?? await read();
        return models === null ? { ok: false, why: 'server' } : models.find((m) => m.name === model) ?? { ok: false, why: 'gone' };
    }

    async #load(model: string, context: number, staysMs: number | null, onlyToLook = false): Promise<Loaded> {
        const said = await askLocal(`${this.o.address}/api/v1/models/load`, { method: 'POST', timeoutMs: LOAD_MS, ...(this.o.signal === undefined ? {} : { signal: this.o.signal }), headers: this.#headers, ...this.#roots, body: JSON.stringify({ model, context_length: context, ...(staysMs === null ? {} : { ttl_seconds: Math.round(staysMs / 1_000) }) }) });
        if (said.kind !== 'answer') return 'failed';
        if (said.status === 200) return 'loaded';
        if (said.status === 404) return 'gone';
        // An LM Studio that does not know the word yet: loaded without it. Then it stays, so not when it was only to look.
        if (said.status === 400 && staysMs !== null) return onlyToLook ? 'stays' : this.#load(model, context, null);
        const text = said.body.toString('utf8'), needs = Number(GB.exec(text)?.[1]?.replace(/,/g, ''));
        // Its own words for too little memory. Any other failure is no reason to load a smaller one.
        return /insufficient system resources/i.test(text) ? { needsBytes: Number.isFinite(needs) && needs > 0 ? needs * 1_000 ** 3 : null } : 'failed';
    }

    get #roots(): { readonly roots?: () => readonly string[] } { return this.o.roots === undefined ? {} : { roots: this.o.roots }; }
    get #headers(): Readonly<Record<string, string>> { return this.o.key ? { authorization: `Bearer ${this.o.key}` } : {}; }

    /** One at a time: two agents that start together would load it twice. */
    #alone<T>(run: () => Promise<T>): Promise<T> {
        const mine = this.#last.then(run);
        this.#last = mine.catch(() => undefined);
        return mine;
    }
}
