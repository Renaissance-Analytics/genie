import type { Question } from '../attention.js';

/** "Which obligations apply" (Tynn #515), pure. A stand-in: it asks nothing and finds nothing yet. */
export const WHICH_APPLY_PROMPT = 'Not written yet.';
export const ON_A_CARD = 4;

export function readReply(reply: string): unknown { return { found: reply }; }

export interface About { readonly id: string; readonly rests_on: readonly string[]; readonly told: string }
export interface ToAsk { readonly id: string; readonly told: string }

export function foundIn(_given: unknown): { readonly about: readonly About[]; readonly unused: number } | null { return { about: [], unused: 0 }; }
export function toAsk(_open: ReadonlySet<string>, _about: readonly About[]): readonly ToAsk[] { return []; }
export function cardOf(_ask: readonly ToAsk[]): readonly Question[] { return []; }
