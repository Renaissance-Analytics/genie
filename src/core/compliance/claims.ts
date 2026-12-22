import type { NotAClaim } from './types.js';

export interface Claim {
    readonly word: string;
    readonly sentence: string;
}

export function claimsIn(_text: string, _notClaims: readonly NotAClaim[] = []): readonly Claim[] {
    return [];
}

export function wrongReason(_exception: NotAClaim): string | null {
    return null;
}
