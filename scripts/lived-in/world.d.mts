export interface LivedInAgent { readonly id: string; readonly name: string; readonly provider: string }
export const SHOP: string;
export const NOTES: string;
export const AGENTS: Readonly<Record<string, LivedInAgent>>;
export const HERON: LivedInAgent;
export const TABS: { readonly tabs: readonly { readonly id: string; readonly name: string; readonly layout: string; readonly cells: readonly ({ readonly kind: string; readonly ref: string | null } | null)[] }[] };
export const SECOND_ID: string;
/** The home of scripts/lived-in/open.mjs and of the walk; `seedLivedIn` fills it. */
export function seedLivedIn(home: { readonly root: string; readonly home: string; readonly genie: string; readonly env: Record<string, string> }): void;
