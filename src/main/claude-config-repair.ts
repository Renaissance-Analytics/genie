import type { ClaudeConfigRepair } from '../core/claude-config-repair.js';

/** Where a Claude Code launch keeps its .claude.json, and the folders its copies of it can be in. */
export interface ClaudeConfigPlace {
    readonly file: string;
    readonly copies: readonly string[];
}
export const claudeConfigPlace = (_dir: string | null, _home: string): ClaudeConfigPlace => ({ file: '', copies: [] });
export const repairClaudeConfig = async (_place: ClaudeConfigPlace, _agreed: string | null): Promise<ClaudeConfigRepair> => ({ ok: false, reason: 'not built' });
