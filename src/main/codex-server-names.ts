import type { McpServer } from '@particle-academy/prism-acp';
import type { McpServerReport } from '../core/mcp-missing.js';

/** What a Codex agent is handed (Tynn #1230). The seam: nothing is renamed yet. */
export interface CodexGiven {
    readonly servers: readonly McpServer[];
    readonly off: readonly string[];
    readonly ours: ReadonlyMap<string, string>;
    readonly broken: ReadonlyMap<string, string>;
}
export function codexConfigFiles(_cwd: string, _codexHome: string, _exists?: (path: string) => boolean, _machine?: string | null): string[] { return []; }
export function codexGiven(handed: readonly McpServer[], _files: readonly string[]): CodexGiven { return { servers: handed, off: [], ours: new Map(), broken: new Map() }; }
export function reportedAsGiven(reports: readonly McpServerReport[], _given: CodexGiven | null): readonly McpServerReport[] { return reports; }
export function codexFileProblem(_problem: string, _broken: ReadonlyMap<string, string>): string | null { return null; }
