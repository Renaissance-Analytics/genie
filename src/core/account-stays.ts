import type { DeckItem } from './deck.js';

/** Stub (Tynn #1248): what the tests ask for, not built yet. */
export const ACCOUNT_STAYS_DECK_PREFIX = 'genie:account-stays:';

export interface FailedMove {
    readonly provider: string;
    readonly to: { readonly id: string; readonly label: string };
    readonly from: readonly string[];
    readonly said: readonly string[];
    readonly count: number;
    readonly at: number;
}

export class AccountStaysNotices {
    constructor(_read: () => readonly FailedMove[]) { /* not built */ }
    items(): DeckItem[] { return []; }
    dismiss(_id: string): boolean { return false; }
    changed(): void { /* not built */ }
    onChange(_listener: () => void): () => void { return () => {}; }
}
