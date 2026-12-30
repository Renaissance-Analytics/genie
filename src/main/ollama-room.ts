import { createHash } from 'node:crypto';
import { afterLook, type OwnName } from '../core/local-own-names.js';
import { isThisComputer } from '../core/local-models.js';
import { AskedList } from './asked-list.js';
import { askLocal } from './local-http.js';

/**
 * ROOM FOR AN AGENT IN A MODEL OF OLLAMA (Tynn #1610). Ollama loads a model with its own default context, or with what the last
 * program asked for, and cuts what does not fit without a word. An agent needs more, and Codex cannot ask for it. So Genie adds a
 * name of its own that holds the context (measured 2026-12-30: under a second, about 1,300 bytes, no second copy of the weights).
 *
 *  - The person's own model is never changed or removed, and Ollama writes over a name that exists without a word: so the list is
 *    read first, and a name that is there and not Genie's own is left alone.
 *  - A name is written down BEFORE it is made. After a crash Genie knows what may be its own, and the list says whether it is.
 *  - Before each turn it is asked what is really loaded.
 *  - Only on this computer.
 */
export interface KeptName extends OwnName {
    missingSince: number | null;
    readonly context: number;
    /** What Ollama's list said of it when it was made. `null`: it was being made. Another one there is not Genie's. */
    digest: string | null;
    /** The original it was made from. Another one now is another model under the same name. */
    from: string | null;
    /** No agent uses it any more: it goes as soon as it can. */
    unwanted: boolean;
}
export type Room =
    | { readonly ok: true; readonly name: string; readonly context: number }
    /** `gone`: the person's model is not there. `taken`: somebody else's name stands where Genie's would. `small`: loaded with less than an agent needs. */
    | { readonly ok: false; readonly why: 'server' | 'gone' | 'taken' | 'failed' }
    | { readonly ok: false; readonly why: 'small'; readonly have: number; readonly want: number };
export interface OllamaRoomOptions {
    readonly address: string;
    /** `runtime/local-copies.json`. */
    readonly file: string;
    /** The names a turn runs on. A caller adds the name before it calls `beforeTurn`. */
    readonly busy: () => ReadonlySet<string>;
    readonly now?: () => number;
    readonly log?: (line: string) => void;
}

/** Genie's name for a model: whose it is, which model, and the context. The mark keeps two models apart whose names look the same here. */
export function ownNameOf(original: string, context: number): string {
    const plain = original.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 60);
    return `genie.local/agent/${plain}-${createHash('sha256').update(original).digest('hex').slice(0, 8)}:${context}`;
}

interface Listed { readonly digest: string; readonly parent: string }
const text = (from: unknown, name: string): string => { const v = (from as Record<string, unknown> | null | undefined)?.[name]; return typeof v === 'string' ? v : ''; };
const whole = (k: KeptName | null | undefined): boolean => typeof k?.name === 'string' && typeof k.original === 'string' && typeof k.context === 'number';
const no = (why: 'server' | 'gone' | 'taken' | 'failed'): Room => ({ ok: false, why });

export class OllamaRoom {
    readonly #kept: AskedList<KeptName>;
    readonly #now: () => number;
    #last: Promise<unknown> = Promise.resolve();

    constructor(private readonly o: OllamaRoomOptions) {
        if (!isThisComputer(o.address)) throw new Error('Genie makes no names in an Ollama on another computer');
        this.#now = o.now ?? Date.now;
        this.#kept = new AskedList(o.file, 'the names Genie made in Ollama', whole, o.log ?? (() => undefined), this.#now);
    }

    /** Every name written down. At the start a caller releases those no agent uses. */
    get names(): readonly string[] { return this.#kept.all.map((k) => k.name); }

    /** The person picked this model. */
    prepare(original: string, context: number): Promise<Room> {
        return this.#alone(async () => {
            const list = await this.#list(), name = ownNameOf(original, context);
            if (list === null) return no('server');
            if (!list.has(original)) return no('gone');
            const made = await this.#made(name, original, context, list);
            return made ?? { ok: true, name, context };
        });
    }

    /** What is really loaded, before each turn. It is loaded when it is not, and made again when it is gone or the model was updated. */
    beforeTurn(name: string): Promise<Room> {
        return this.#alone(async () => {
            const kept = this.#one(name), list = await this.#list();
            if (list === null) return no('server');
            if (!kept) return no('failed');
            // The original gone and Genie's name still there: it holds the weights, so the agent goes on until the name is taken away.
            if (list.has(kept.original)) { const failed = await this.#made(name, kept.original, kept.context, list); if (failed) return failed; }
            else if (!this.#ours(kept, list)) return no('gone');
            let have = await this.#loaded(name);
            if (have === null || have < kept.context) {
                // Without a text: this only loads it.
                if ((await this.#ask('POST', '/api/generate', { model: name, stream: false }, 600_000))?.status !== 200) return no('failed');
                // Two names with the same weights and the same context are loaded once, and listed under the first one's name (measured).
                have = await this.#loaded(name) ?? await this.#sharing(kept, list);
            }
            if (have === null) return no('failed');
            return have < kept.context ? { ok: false, why: 'small', have, want: kept.context } : { ok: true, name, context: have };
        });
    }

    /** A pick called off, or the last agent on it went to another model. */
    release(name: string): Promise<void> {
        return this.#alone(async () => {
            const kept = this.#one(name);
            if (!kept) return;
            kept.unwanted = true;
            await this.#kept.save();
            const list = await this.#list();
            if (list !== null) await this.#away(kept, list);
        });
    }

    /** Now and then: names no agent uses, and those whose original the person removed (core/local-own-names.ts says when). */
    tidy(): Promise<void> {
        return this.#alone(async () => {
            const list = await this.#list(), all = [...this.#kept.all], seen = afterLook(all, list === null || list.size === 0 ? null : [...list.keys()], this.o.busy(), this.#now());
            let changed = false;
            all.forEach((k, i) => { const since = seen.own[i]!.missingSince; if (k.missingSince !== since) { k.missingSince = since; changed = true; } });
            if (changed) await this.#kept.save();
            if (list === null) return;
            for (const k of all) if (k.unwanted) await this.#away(k, list);
                else if (seen.remove.includes(k.name)) {
                    // Looked at once more right before: it may have come back.
                    const again = await this.#list();
                    if (again !== null && !again.has(k.original)) await this.#away(k, again);
                }
        });
    }

    #one(name: string): KeptName | undefined { return this.#kept.all.find((k) => k.name === name); }

    /** Genie's own: made as it was written down, or being made from that original when Genie was stopped. */
    #ours(kept: KeptName, list: ReadonlyMap<string, Listed>): boolean {
        const there = list.get(kept.name);
        return there !== undefined && (kept.digest === null ? there.parent === kept.original : there.digest === kept.digest);
    }

    /** There, Genie's own, and made from the original as it is now. `null`: it is. */
    async #made(name: string, original: string, context: number, list: ReadonlyMap<string, Listed>): Promise<Room | null> {
        const from = list.get(original)!.digest;
        let kept = this.#one(name);
        if (list.has(name) && !(kept && this.#ours(kept, list))) return no('taken');
        const fresh = kept === undefined;
        if (!kept) { kept = { name, original, context, digest: null, from: null, missingSince: null, unwanted: false }; await this.#kept.add(kept); }
        if (kept.unwanted) { kept.unwanted = false; await this.#kept.save(); }
        if (list.has(name) && kept.digest !== null && kept.from === from) return null;
        kept.digest = null;
        await this.#kept.save();
        const answer = await this.#ask('POST', '/api/create', { model: name, from: original, parameters: { num_ctx: context }, stream: false }, 60_000);
        const after = await this.#list(), there = after?.get(name);
        if (answer?.status !== 200 || !there) {
            // Nothing was made: nothing stays written down. When the list cannot be read it stays, to be looked at later.
            if (fresh && after && !there) await this.#kept.remove(kept);
            return no(after === null ? 'server' : 'failed');
        }
        kept.digest = there.digest;
        kept.from = from;
        await this.#kept.save();
        return null;
    }

    /** Takes one of Genie's names away. Never while a turn runs on it, never one that is another's by now. */
    async #away(kept: KeptName, list: ReadonlyMap<string, Listed>): Promise<void> {
        if (this.o.busy().has(kept.name)) return;
        if (this.#ours(kept, list) && (await this.#ask('DELETE', '/api/delete', { model: kept.name }, 60_000))?.status !== 200) return;
        await this.#kept.remove(kept);
    }

    /** Ollama's list. `null`: it was not read. */
    async #list(): Promise<ReadonlyMap<string, Listed> | null> {
        const answer = await this.#ask('GET', '/api/tags', null, 5_000), models = (answer?.body as { readonly models?: unknown } | null | undefined)?.models;
        if (answer?.status !== 200 || !Array.isArray(models)) return null;
        return new Map((models as readonly { readonly details?: unknown }[]).filter((m) => text(m, 'name') !== '').map((m) => [text(m, 'name'), { digest: text(m, 'digest'), parent: text(m?.details, 'parent_model') }]));
    }

    /** The context it is loaded with. `null`: it is not loaded, or Ollama does not say. */
    async #loaded(name: string): Promise<number | null> { return (await this.#running()).find((m) => m.name === name)?.context ?? null; }

    async #running(): Promise<ReadonlyArray<{ readonly name: string; readonly context: number | null }>> {
        const models = ((await this.#ask('GET', '/api/ps', null, 5_000))?.body as { readonly models?: unknown } | null | undefined)?.models;
        return (Array.isArray(models) ? models as readonly { readonly context_length?: unknown }[] : []).map((m) => ({ name: text(m, 'name'), context: typeof m?.context_length === 'number' ? m.context_length : null }));
    }

    /** The same model, loaded under another name with the room an agent needs. `null`: there is none. */
    async #sharing(kept: KeptName, list: ReadonlyMap<string, Listed>): Promise<number | null> {
        const same = (await this.#running()).filter((m) => m.name === kept.original || list.get(m.name)?.parent === kept.original);
        return same.find((m) => m.context !== null && m.context >= kept.context)?.context ?? null;
    }

    async #ask(method: string, path: string, body: unknown, timeoutMs: number): Promise<{ readonly status: number; readonly body: unknown } | null> {
        const said = await askLocal(this.o.address + path, { method, timeoutMs, ...(body === null ? {} : { body: JSON.stringify(body) }) });
        if (said.kind !== 'answer') return null;
        // DELETE says nothing.
        try { return { status: said.status, body: JSON.parse(said.body.toString('utf8')) }; } catch { return { status: said.status, body: null }; }
    }

    /** One at a time: a look between another's look and its deed would judge what is no longer so. */
    #alone<T>(run: () => Promise<T>): Promise<T> {
        const mine = this.#last.then(run);
        this.#last = mine.catch(() => undefined);
        return mine;
    }
}
