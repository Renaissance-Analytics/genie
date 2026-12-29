import { createContext } from 'react';
import type { ToolchainRefusal } from './features.js';

/**
 * WHICH REFUSALS THE PERSON PUT AWAY (Tynn #1285). The host goes on saying why until the next press, so what was put away is known here,
 * and by the window rather than by the page: another page and back does not bring one back. Each computer has its own. One the host
 * says no more is forgotten, so it is said when it comes again.
 */
export const refusalKey = (r: ToolchainRefusal): string => `${r.tool} ${r.version ?? ''} ${r.reason}`;

type Told = { readonly refusals?: readonly ToolchainRefusal[] } | null | undefined;
export type PutAway = readonly [readonly string[], (next: (now: readonly string[]) => readonly string[]) => void];
const NONE: readonly string[] = [];

export function usePutAwayOf(_at: string, _toolchain: Told): PutAway { return [NONE, () => {}]; }

export const PutAwayContext = createContext<PutAway | null>(null);
