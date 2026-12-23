/** Stub (Tynn #1236): what the tests ask for, not built yet. */
export const MAX_UNSURE = 'Max or Ultra';
export interface ClaudePlanFacts { readonly subscriptionType?: string | null | undefined; readonly planTier?: string | null | undefined; readonly planDisplayName?: string | null | undefined }
export function planName(value: string | null | undefined): string | null { return value ?? null; }
export function claudePlanName(facts: ClaudePlanFacts): string | null { return facts.subscriptionType ?? null; }
