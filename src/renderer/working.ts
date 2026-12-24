import { useEffect, useReducer, useState } from 'react';
import { refusalReason } from './site-actions.js';

/**
 * A BUTTON THAT STARTS WORK SAYS SO FROM THE CLICK (Tynn #1238; the owner: "ALL ACTIONS NEED FEEDBACK"). Each piece of work has a
 * key. From the click until its action answers it is `on`: its control draws the work and a spinner, and the same key cannot be
 * started again, however fast the second click comes. An answer that says no, or a call that fails, is kept under the key until
 * the next try, so the control can say why nothing happened.
 */
export class Working {
    readonly #on = new Set<string>();
    readonly #failed = new Map<string, string>();
    readonly #listeners = new Set<() => void>();

    /** Start it; `false` when it is already running. */
    start(key: string, send: () => unknown): boolean {
        if (this.#on.has(key)) return false;
        this.#on.add(key);
        this.#failed.delete(key);
        this.#emit();
        const end = (reason: string | null) => { this.#on.delete(key); if (reason !== null) this.#failed.set(key, reason); this.#emit(); };
        void (async () => send())().then(
            (answer) => { end(answer !== null && typeof answer === 'object' && 'ok' in answer && answer.ok === false ? ('reason' in answer && typeof answer.reason === 'string' ? answer.reason : 'It did not work, and nothing said why.') : null); },
            (error: unknown) => { end(refusalReason(error)); },
        );
        return true;
    }

    on(key: string): boolean { return this.#on.has(key); }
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
