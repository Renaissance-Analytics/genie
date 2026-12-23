import type { ClaudeConfigRepair } from '../core/claude-config-repair.js';

/** Where a Claude Code launch keeps its .claude.json, and the folders its copies of it can be in. */
export interface ClaudeConfigPlace {
    readonly file: string;
    readonly copies: readonly string[];
}

export function claudeConfigPlace(_dir: string | null, _home: string): ClaudeConfigPlace {
    return { file: '', copies: [] };
}

export async function repairClaudeConfig(_place: ClaudeConfigPlace, _agreed: string | null): Promise<ClaudeConfigRepair> {
    return { ok: false, reason: 'not built' };
}
