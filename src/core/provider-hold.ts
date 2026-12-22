/**
 * PROVIDERS HELD WHILE THEIR CLI MAY BE REPLACED (Tynn #1153; Tynn #1067's rule: a CLI is never replaced while an agent uses
 * it). genie-host serves first and runs the start's CLI updates beside it, so what kept agents off a CLI being replaced can
 * no longer be that nothing was started yet. Each provider is held from before the host serves until it is settled: nothing
 * due, updated, failed, or its installer really ended. Pure.
 */
export class ProviderHold {
    readonly #words = new Map<string, string>();
    readonly #waiting = new Map<string, Array<() => void>>();
    readonly #released: (provider: string) => void;
    readonly #changed: () => void;

    /** `released`: told once per provider let go, before those that wait on it go on. `changed`: who is held, or why, is not what it was. */
    constructor(released: (provider: string) => void, changed: () => void = () => {}) { this.#released = released; this.#changed = changed; }

    /** Held, or held for another reason: `words` is what a person who asks for it reads. */
    hold(provider: string, words: string): void { this.#words.set(provider, words); this.#changed(); }

    /** Why it may not start now, or `null`. */
    words(provider: string): string | null { return this.#words.get(provider) ?? null; }

    release(provider: string): void {
        if (!this.#words.delete(provider)) return;
        this.#released(provider);
        this.#changed();
        const waiting = this.#waiting.get(provider) ?? [];
        this.#waiting.delete(provider);
        for (const go of waiting) go();
    }

    /** Resolves once it is not held (at once when it is not). */
    wait(provider: string): Promise<void> {
        if (!this.#words.has(provider)) return Promise.resolve();
        return new Promise((resolve) => { this.#waiting.set(provider, [...(this.#waiting.get(provider) ?? []), resolve]); });
    }
}

/**
 * A restore's starts are spaced; those that had to wait for their provider would all start the moment it is let go. Each
 * takes its turn, `gapMs` after the one before it. One whose provider is free starts when it asked to.
 */
export function spacedAfterHold(hold: ProviderHold, gapMs: number): (provider: string) => Promise<void> {
    let last: Promise<void> = Promise.resolve();
    return async (provider) => {
        if (hold.words(provider) === null) return;
        await hold.wait(provider);
        const turn = last;
        last = turn.then(() => new Promise((next) => { setTimeout(next, gapMs); }));
        await turn;
    };
}
