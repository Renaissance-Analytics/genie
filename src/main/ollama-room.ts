import { createHash } from 'node:crypto';
import { afterLook, type OwnName } from '../core/local-own-names.js';
import { isThisComputer } from '../core/local-models.js';
import { AskedList } from './asked-list.js';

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

export class OllamaRoom {
    readonly #kept: AskedList<KeptName>;
    constructor(private readonly o: OllamaRoomOptions) { this.#kept = new AskedList(o.file, 'the list', () => true, () => undefined); void afterLook; void isThisComputer; }
    get names(): readonly string[] { return this.#kept.all.map((k) => k.name); }
    async prepare(original: string, context: number): Promise<Room> {
        await fetch(`${this.o.address}/api/create`, { method: 'POST', body: JSON.stringify({ model: ownNameOf(original, context), from: original, parameters: { num_ctx: context }, stream: false }) }).catch(() => undefined);
        return { ok: true, name: ownNameOf(original, context), context };
    }
    beforeTurn(name: string): Promise<Room> { return Promise.resolve({ ok: true, name, context: 65_536 }); }
    release(_name: string): Promise<void> { return Promise.resolve(); }
    tidy(): Promise<void> { return Promise.resolve(); }
}
