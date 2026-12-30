export interface LivedInAgent { readonly id: string; readonly name: string; readonly provider: string }
export const SHOP: string;
export const NOTES: string;
export const AGENTS: Readonly<Record<string, LivedInAgent>>;
export const HERON: LivedInAgent;
export const TABS: { readonly tabs: readonly { readonly id: string; readonly name: string; readonly layout: string; readonly cells: readonly ({ readonly kind: string; readonly ref: string | null } | null)[] }[] };
