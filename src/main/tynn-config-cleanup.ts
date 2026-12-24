import { join } from 'node:path';
import { ConfigFileError, innerTable, nodeConfigFs, splitBom, tomlTable, type ConfigFileProblem } from './agent-config-files.js';
import type { SyncFs } from './config-sync-targets.js';
import { TYNN_TOML_BEGIN, TYNN_TOML_END } from './tynn-agent-token.js';

/**
 * GENIE'S OWN OLD TYNN ENTRY, TAKEN OUT OF CODEX'S FILE. An older Genie wrote a shared Tynn credential into a workspace's three MCP
 * files. Only what is provably Genie's is removed (Tynn #1230): the block between its marker lines in `.codex/config.toml`. JSON has
 * no such lines, and what Genie wrote there is the same, field for field, as what a person pastes from the Tynn site, so every `tynn`
 * entry in `.mcp.json` and `.cursor/mcp.json` stays. Genie's agents do not use one: Claude Code takes Genie's whole entry of the
 * name, and with no key to hand over the name is denied (session-host.ts mcpPolicyOptions). A file with a `tynn` of its own, or that
 * cannot be read, is left as it is and stops no agent. What a start makes of it is agent-tynn-prep.ts's.
 */
export const AGENT_MCP_FILES = ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml'] as const;
export type AgentMcpFile = (typeof AGENT_MCP_FILES)[number];
export const CODEX_MCP_FILE = '.codex/config.toml' satisfies AgentMcpFile;
/** `clear`: read, and no `tynn` in it now. */
export type AgentMcpFileState = 'clear' | ConfigFileProblem;

/** What a file becomes without Genie's old entry, and whether another `tynn` is in it. */
interface Cleaned { readonly after: string; readonly state: 'clear' | 'own-entry' }

/** Markers inside literal/basic strings are examples or user instructions, never ownership boundaries. */
function outsideString(text: string, end: number): boolean {
    let quote: string | null = null;
    for (let i = 0; i < end; i++) {
        if (quote === null) {
            if (text[i] === '#') { const newline = text.indexOf('\n', i); if (newline < 0 || newline >= end) return false; i = newline; }
            else if (text[i] === '"' || text[i] === "'") {
                const triple = text[i]!.repeat(3);
                if (text.startsWith(triple, i)) { quote = triple; i += 2; } else quote = text[i]!;
            }
        } else if ((quote === '"' || quote === '"""') && text[i] === '\\') i++;
        else if (text.startsWith(quote, i)) { i += quote.length - 1; quote = null; }
    }
    return quote === null;
}

/** The text without Genie's marked blocks; `null` when the markers are not a whole pair of lines, so what they hold is not surely Genie's. */
export function withoutBlock(text: string, begin: string, end: string): string | null {
    while (text.includes(begin) || text.includes(end)) {
        const b = text.indexOf(begin); const e = text.indexOf(end);
        if (b < 0 || e < b || (b > 0 && text[b - 1] !== '\n') || (e > 0 && text[e - 1] !== '\n')) return null;
        if (!outsideString(text, b) || !outsideString(text, e)) return null;
        const nextBegin = text.indexOf(begin, b + begin.length);
        if (nextBegin >= 0 && nextBegin < e) return null;
        // Markers are complete lines; never remove text before a marker or after its final line.
        const beginLine = text.slice(b, text.indexOf('\n', b) < 0 ? text.length : text.indexOf('\n', b)).trimEnd();
        if (beginLine !== begin) return null;
        const after = text.indexOf('\n', e + end.length);
        text = text.slice(0, b) + (after < 0 ? '' : text.slice(after + 1));
    }
    return text;
}

function tomlWithoutLegacy(text: string): Cleaned {
    const first = withoutBlock(text, TYNN_TOML_BEGIN, TYNN_TOML_END);
    const after = (first === null ? null : withoutBlock(first, '# BEGIN GENIE MCP: tynn', '# END GENIE MCP: tynn')) ?? text;
    // Read as TOML, not line by line: a `tynn` can be a table, a dotted key, an inline table or a key written with an escape.
    const servers = innerTable(tomlTable(splitBom(after).body), 'mcp_servers');
    return { after, state: Object.hasOwn(servers, 'tynn') ? 'own-entry' : 'clear' };
}

/** Codex's file without Genie's own marked block, and what is in the way of it. Never throws. */
export async function reconcileLegacyTynnConfig({ workspacePath, fs }: { workspacePath: string; fs: SyncFs }): Promise<AgentMcpFileState> {
    const path = join(workspacePath, CODEX_MCP_FILE).replace(/\\/g, '/');
    try {
        const before = await fs.read(path);
        if (before === null) return 'clear';
        const { after, state } = tomlWithoutLegacy(before);
        if (after !== before) {
            // Changed by someone else since: what it holds now is not what was read.
            if (await fs.read(path) !== before) return 'unavailable';
            await fs.write(path, after);
        }
        return state;
    } catch (error) { return error instanceof ConfigFileError ? error.problem : 'unavailable'; }
}

export const nodeTynnConfigFs = (workspacePath: string): SyncFs => nodeConfigFs(workspacePath);

const WHY: Record<ConfigFileProblem, string> = {
    'own-entry': 'has a tynn entry of its own',
    invalid: 'is not valid TOML',
    link: 'is a link',
    unavailable: 'could not be opened',
};
/** What a Codex agent's chat says while its own file keeps Tynn's tools from it: one sentence, naming the file. */
export const tynnHeldByFileNote = (file: AgentMcpFile, problem: ConfigFileProblem): string =>
    `This agent has no Tynn tools because ${file} ${WHY[problem]}, which Genie left as it is.`;
