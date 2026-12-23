export interface CodexRules { readonly text: string; readonly count: number; readonly keyedRules: number; readonly keyedDeny: number; readonly keyedAsk: number; readonly unread: number; readonly heldAllow: number }
/** Stub: no rule follows. */
export const codexRulesOf = (_files: ReadonlyArray<string | null>): CodexRules => ({ text: '', count: 0, keyedRules: 0, keyedDeny: 0, keyedAsk: 0, unread: 0, heldAllow: 0 });
