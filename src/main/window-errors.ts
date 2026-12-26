import type { MainErrorBook } from '../core/main-errors.js';

export const ERRORS_SAID_EVERY_MS = 250;

export function sayErrors(_book: MainErrorBook, _say: () => void, _clock?: { readonly now: () => number; readonly schedule: (ms: number, fn: () => void) => () => void }): () => void {
    return () => {};
}
