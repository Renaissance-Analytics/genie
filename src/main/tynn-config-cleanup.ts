import { join } from 'node:path';
import { ConfigFileError, innerTable, jsonTable, nodeConfigFs, splitBom, tableOf, tomlTable, type ConfigFileProblem } from './agent-config-files.js';
import type { SyncFs } from './config-sync-targets.js';
import { TYNN_TOML_BEGIN, TYNN_TOML_END } from './tynn-agent-token.js';

/**
 * THE OLD SHARED TYNN CREDENTIAL, TAKEN OUT OF A WORKSPACE'S MCP FILES. An older Genie wrote one into each; only that exact
 * entry is removed. EACH FILE STANDS ALONE (Tynn #1230): one with a `tynn` of its own, or that cannot be read, is left as it
 * is and told apart, and stops neither the others nor an agent. What a start makes of it is agent-tynn-prep.ts's.
 */
export const AGENT_MCP_FILES = ['.mcp.json', '.cursor/mcp.json', '.codex/config.toml'] as const;
export type AgentMcpFile = (typeof AGENT_MCP_FILES)[number];
/** `clear`: read, and no `tynn` in it now. */
export type AgentMcpFileState = 'clear' | ConfigFileProblem;
export type AgentMcpFileStates = Readonly<Record<AgentMcpFile, AgentMcpFileState>>;

/** What a file becomes without Genie's old entry, and whether another `tynn` is in it. */
interface Cleaned { readonly after: string; readonly state: 'clear' | 'own-entry' }

function jsonWithoutLegacy(text: string): Cleaned {
    const { bom, body } = splitBom(text);
    const data = jsonTable(body);
    const servers = innerTable(data, 'mcpServers');
    if (!Object.hasOwn(servers, 'tynn')) return { after: text, state: 'clear' };
    // JSON has no ownership markers: only the exact shape Genie wrote is Genie's.
    const entry = tableOf(servers.tynn); const headers = tableOf(entry?.headers);
    if (!entry || !headers || Object.keys(entry).some((k) => !['type', 'url', 'headers'].includes(k))
        || (entry.type !== undefined && entry.type !== 'http') || !['https://tynn.ai/mcp', 'https://tynn.ai/mcp/tynn'].includes(String(entry.url))
        || Object.keys(headers).length !== 1 || typeof headers.Authorization !== 'string' || !/^Bearer\s+\S/.test(headers.Authorization)) return { after: text, state: 'own-entry' };
    const remaining = { ...servers }; delete remaining.tynn;
    return { after: `${bom}${JSON.stringify({ ...data, mcpServers: remaining }, null, 2)}\n`, state: 'clear' };
}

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
function withoutBlock(text: string, begin: string, end: string): string | null {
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

async function cleaned(path: string, fs: SyncFs, clean: (text: string) => Cleaned): Promise<AgentMcpFileState> {
    try {
        const before = await fs.read(path);
        if (before === null) return 'clear';
        const { after, state } = clean(before);
        if (after !== before) {
            // Changed by someone else since: what it holds now is not what was read.
            if (await fs.read(path) !== before) return 'unavailable';
            await fs.write(path, after);
        }
        return state;
    } catch (error) { return error instanceof ConfigFileError ? error.problem : 'unavailable'; }
}

/** Never throws: what stands in the way of one file is that file's state. */
export async function reconcileLegacyTynnConfig(input: { workspacePath: string; fs: SyncFs }): Promise<AgentMcpFileStates> {
    const states: Record<AgentMcpFile, AgentMcpFileState> = { '.mcp.json': 'clear', '.cursor/mcp.json': 'clear', '.codex/config.toml': 'clear' };
    for (const file of AGENT_MCP_FILES) {
        const path = join(input.workspacePath, file).replace(/\\/g, '/');
        states[file] = await cleaned(path, input.fs, file.endsWith('.toml') ? tomlWithoutLegacy : jsonWithoutLegacy);
    }
    return states;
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
