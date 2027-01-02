import { plainName } from './git-folder.js';

/**
 * WHERE SOMETHING IS STARTED OR CONFIGURED FROM, BY NAME (Tynn #1145): pure, renderer-safe, and the one list of these names.
 * "Move a file" puts no file there, anywhere in the workspace, on every machine and in any spelling, as with Git's folder
 * (git-folder.ts). An agent's own writes are looked up by the same places (main/command-files.ts). What only
 * the disk can tell (a link, a file those settings name) is main/placed-file.ts's check.
 */
/** Claude Code's lists of servers, and its own record: one of them in whatever folder it is. */
export const CLAUDE_FILES: readonly string[] = ['.mcp.json', '.lsp.json', '.claude.json'];
export const CLAUDE_PLUGIN = '.claude-plugin';
const FOLDERS = ['.claude', CLAUDE_PLUGIN, '.codex', '.codex-plugin'];
/** One name inside one folder: Codex's skills, what Genie tells each agent, and Cursor's servers. */
const INSIDE: readonly (readonly [folder: string, name: string])[] = [['.agents', 'skills'], ['.agents', '_genie'], ['.cursor', 'mcp.json']];

/** Those of them that are not Claude Code's, as paths in a folder (main/started-files.ts). */
export const ALSO_STARTED: readonly string[] = ['.codex', ...INSIDE.map((two) => two.join('/'))];

export const AGENT_SETTINGS_WORDS = 'an agent starts or follows what is there by itself, without asking';

const isOne = (name: string): boolean => FOLDERS.includes(name) || /^(?:claude|codex)~\d+$/.test(name);

/** The path's parts as they end up: no `.`, and a `..` takes the one before it. */
function partsOf(path: string): string[] {
    const parts: string[] = [];
    for (const part of path.split(/[\\/]/)) { if (part === '..') parts.pop(); else if (part !== '' && part !== '.') parts.push(part); }
    return parts;
}

/** The last part of a path, as it ends up. */
export const lastPart = (path: string): string => partsOf(path).at(-1) ?? '';

/** One of them that main/command-files.ts does not look for by name itself: of a path's parts, in small letters. */
export const namesAlsoStarted = (parts: readonly string[]): boolean => parts.some((name, i) => name === '.codex' || name === '.codex-plugin' || INSIDE.some(([folder, inside]) => name === folder && parts[i + 1] === inside));

/** Whether a path in a workspace, as written, is one of those places or something in one. A folder's short name on Windows counts too. */
export function namesStartedPlace(path: string): boolean {
    const parts = partsOf(path).map(plainName);
    return CLAUDE_FILES.includes(parts.at(-1) ?? '') || namesAlsoStarted(parts) || parts.some(isOne);
}
