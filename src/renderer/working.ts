import { useEffect, useReducer, useState } from 'react';
import { refusalReason } from './site-actions.js';

/** Wraps what the PERSON does first (picking a folder): the wait for the host starts when they have. */
export type Theirs = <T>(choice: Promise<T>) => Promise<T>;

/** How long a button works before it says that no answer came (Tynn #1285). */
export const NO_ANSWER_MS = 30_000;

/**
 * A BUTTON THAT STARTS WORK SAYS SO FROM THE CLICK (Tynn #1238; the owner: "ALL ACTIONS NEED FEEDBACK"). Each piece of work has a
 * key. From the click until its action answers it is `on`: its control draws the work and a spinner, and the same key cannot be
 * started again, however fast the second click comes. An answer that says no, or a call that fails, is kept under the key until
 * the next try, so the control can say why nothing happened.
 */
export class Working {
    /** What runs, by key; `late` once NO_ANSWER_MS went by without an answer. */
    readonly #on = new Map<string, { late: boolean }>();
    readonly #failed = new Map<string, string>();
    readonly #listeners = new Set<() => void>();

    /** Start it; `false` when it is already running. `again`: safe to repeat, so one that got no answer may be started anew. */
    start(key: string, send: () => unknown, again = false): boolean {
        const running = this.#on.get(key);
        if (running && !(again && running.late)) return false;
        const run = { late: false };
        this.#on.set(key, run);
        const waited = setTimeout(() => { run.late = true; this.#emit(); }, NO_ANSWER_MS);
        this.#failed.delete(key);
        this.#emit();
        const end = (reason: string | null) => {
            clearTimeout(waited);
            // One that was started anew meanwhile answers for itself.
            if (this.#on.get(key) !== run) return;
            this.#on.delete(key); if (reason !== null) this.#failed.set(key, reason);
            this.#emit();
        };
        void (async () => send())().then(
            (answer) => { end(answer !== null && typeof answer === 'object' && 'ok' in answer && answer.ok === false ? ('reason' in answer && typeof answer.reason === 'string' ? answer.reason : 'It did not work, and nothing said why.') : null); },
            (error: unknown) => { end(refusalReason(error)); },
        );
        return true;
    }

    on(key: string): boolean { return this.#on.has(key); }
    /** No answer came for NO_ANSWER_MS, and none has since. */
    late(key: string): boolean { return this.#on.get(key)?.late === true; }
    /** The person read why it failed and put it away. */
    clear(key: string): void { if (this.#failed.delete(key)) this.#emit(); }
    failed(key: string): string | null { return this.#failed.get(key) ?? null; }
    subscribe(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    #emit(): void { for (const listener of this.#listeners) listener(); }
}

/** One per surface, so work goes on being shown when the part that started it is closed and opened again. */
export function useWorking(): Working {
    const [working] = useState(() => new Working());
    const [, draw] = useReducer((n: number) => n + 1, 0);
    useEffect(() => working.subscribe(draw), [working]);
    return working;
}
