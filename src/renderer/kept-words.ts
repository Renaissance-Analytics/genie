import { createContext, useContext, useLayoutEffect, useState } from 'react';

/**
 * WHAT IS WRITTEN IN A CARD OF THE COLUMN IS KEPT BY THE WINDOW (Tynn #1744): behind "+N more" its card is not drawn, and it is there when it is
 * opened again. By request, so that nothing written for one is in the next of the same agent. A question's form has its own (kept-answers.ts).
 */
export type KeptWords = Map<string, Map<string, unknown>>;
export interface KeptWordsOf { readonly all: KeptWords; readonly card: string }
export const KeptWordsContext = createContext<KeptWordsOf | null>(null);

/** What is kept of cards that no longer wait is let go. */
export function keepOnly(all: KeptWords, cards: ReadonlySet<string>): void {
    for (const card of [...all.keys()]) if (!cards.has(card)) all.delete(card);
}

/** A state of a card that is kept, where the card is in the column; anywhere else an ordinary one. */
export function useKeptWords<T>(name: string, initial: T): [T, (next: T | ((was: T) => T)) => void] {
    const of = useContext(KeptWordsContext);
    const [value, setValue] = useState<T>(() => { const kept = of?.all.get(of.card); return kept?.has(name) ? kept.get(name) as T : initial; });
    useLayoutEffect(() => {
        if (!of || value === initial) { of?.all.get(of.card)?.delete(name); return; }
        const kept = of.all.get(of.card) ?? new Map<string, unknown>();
        kept.set(name, value);
        of.all.set(of.card, kept);
    });
    return [value, setValue];
}
