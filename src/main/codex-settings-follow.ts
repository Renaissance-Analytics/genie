import { join } from 'node:path';
import type { FollowFound, FollowPartId } from '../core/account-settings-follow.js';

export const RULES_FILE = join('rules', 'genie.rules');
/** Stub: nothing follows on Codex. */
export const applyCodexFollow = (_input: { readonly main: string; readonly dir: string; readonly parts: readonly FollowPartId[]; readonly servers?: readonly string[] }): { problems: string[] } => ({ problems: [] });
export const findCodexSettings = (_main: string): FollowFound => ({ counts: {}, hooks: 0, statusLine: false, keyedRules: 0, keyedDeny: 0, keyedAsk: 0, longStops: 0, heldAllow: 0, heldMode: false, keyedHooks: 0 });
