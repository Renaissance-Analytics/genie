import { createContext, useContext } from 'react';

/** How far the person has read one of the bottom-left cards (read-down.ts). */
export interface CardRead {
    /** Something above its answers has not been in view: they are held. */
    readonly unread: boolean;
    /** What of it that is, in words, and the name in the page of the sentence that says so. */
    readonly missing: string;
    readonly saidBy: string;
    /** On to what was not in view yet: one view further down, or back up to what was jumped over. */
    readonly onward: () => void;
}
export const CardReadContext = createContext<CardRead>({ unread: false, missing: '', saidBy: '', onward: () => {} });

/** What is said of an answer that is held, to a screen reader and on hover: a button that is only off does not say what it waits for. */
export const heldWords = (missing: string): string => `You have not seen ${missing} yet. Press “More to read”.`;
/** For each answer of a card, after what else is said of it. */
export function useHeldWords(): { readonly title?: string; readonly 'aria-describedby'?: string } {
    const { unread, missing, saidBy } = useContext(CardReadContext);
    return unread ? { title: heldWords(missing), 'aria-describedby': saidBy } : {};
}
