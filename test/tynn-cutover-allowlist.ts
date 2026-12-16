import type { Allow } from './helpers/tynn-cutover-guard.js';

/**
 * WHERE THE CUTOVER GUARD LETS A RETIRED WORD OR PATH STAND (PM GC-5, Tynn #1101; coordinator ruling 2026-12-16).
 * Each entry names exact tokens, the files they may appear in, and one line on why it is not the old model.
 */
export const CUTOVER_ALLOW: readonly Allow[] = [];
