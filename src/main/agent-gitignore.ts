import { addIgnoreLines, withIgnoreLines, type IgnoreLines } from './gitignore-file.js';

/**
 * THE FILES GENIE WRITES INTO A WORKSPACE THAT MUST NEVER BE COMMITTED. Three carry Genie's MCP bearer token
 * (`.mcp.json`, `.codex/config.toml`, `.cursor/mcp.json`), two are machine-local (`.claude/settings.local.json`, `.env`),
 * three are what a write of a token file leaves when Genie is ended in the middle of it (store.ts writeTextPrivate),
 * and three are regenerated on every sync (`.agents/_genie/`, the `genie*` skills for both harnesses). Each missing line
 * is appended once, under one Genie heading, in the file's own line endings; nothing a person wrote is moved or removed.
 */
export const GENIE_IGNORES: readonly string[] = [
    '.mcp.json',
    '.codex/config.toml',
    '.cursor/mcp.json',
    '.mcp.json.*.tmp',
    '.codex/config.toml.*.tmp',
    '.cursor/mcp.json.*.tmp',
    '.claude/settings.local.json',
    '.env',
    '.agents/_genie/',
    '.agents/skills/genie*/',
    '.claude/skills/genie*/',
];

const HEADING = '# Genie: machine-local agent config (carries Genie\'s MCP token) and regenerated agent files — never commit';

export const OURS: IgnoreLines = { heading: HEADING, lines: GENIE_IGNORES };

/** Adds them to the workspace's `.gitignore`; `touched` hears its path when it was written. Thrown in words when it was left alone. */
export async function writeAgentGitignore({ workspacePath, touched }: { workspacePath: string; touched?: (path: string) => void }): Promise<void> {
    const path = `${workspacePath}/.gitignore`;
    if (await addIgnoreLines(workspacePath, path, OURS)) touched?.(path);
}

/** A new workspace's `.gitignore`, before there is a file: `text` with Genie's lines. */
export const withAgentIgnores = (text: string): string => withIgnoreLines(text, OURS) ?? text;
