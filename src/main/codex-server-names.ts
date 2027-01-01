import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, win32 } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { BUILT_IN_MCP_SERVERS } from '../core/agent-mcp.js';
import type { McpLeftOut } from '../core/codex-not-used.js';
import { GENIE_MANAGED_MCP, type McpServerReport } from '../core/mcp-missing.js';
import { splitBom, tableOf, tomlTable, type Table } from './agent-config-files.js';
import { TOML_BEGIN, TOML_END } from './config-sync-targets.js';
import { withoutBlock } from './tynn-config-cleanup.js';

/**
 * WHAT GENIE'S SERVERS ARE CALLED FOR A CODEX AGENT (Tynn #1230). Codex merges a server it is handed into the entry of that name in
 * its own files (measured, Codex 0.180.0): Genie's key would go to an address Genie did not write, a command there stops the start,
 * and a switched-off `genie` leaves the agent without Genie. So where one of the files Codex reads has an entry of the name that is
 * not Genie's, Genie's own goes by another name (`tynn-own`), and the file's entry is off for this agent. Every other agent keeps
 * `genie` and `tynn`. `.agents/_genie/genie-codex.md` tells a Codex agent of both names (core/genie-protocol.ts).
 */
export interface CodexGiven {
    readonly servers: readonly McpServer[];
    /** The files' entries of Genie's names, which this agent does not use. */
    readonly off: readonly string[];
    /** Those of the files' servers that are a program, not an address. */
    readonly programs: ReadonlySet<string>;
    /** What each renamed server is, by the name it was given. */
    readonly ours: ReadonlyMap<string, string>;
    /** The servers in the files that Codex will not take, each with its file: for the words of a start that fails. */
    readonly broken: ReadonlyMap<string, string>;
    /** Those of them that Genie leaves out of this start, which then does not fail (Tynn #1246), each with what it stands as while it is off. */
    readonly leftOut: ReadonlyMap<string, 'url' | 'command'>;
    /** The same for the person: said in the chat, and listed in the agent's settings (core/codex-not-used.ts). */
    readonly left: readonly McpLeftOut[];
}

/** The config files Codex reads for a run in `cwd`: the machine's, the person's, then each folder's from the project's root down. */
export function codexConfigFiles(cwd: string, codexHome: string, exists: (path: string) => boolean = existsSync, machine: string | null = process.platform === 'win32' ? win32.join(process.env['ProgramData'] ?? 'C:/ProgramData', 'OpenAI', 'Codex', 'config.toml') : '/etc/codex/config.toml'): string[] {
    const folders = [cwd];
    for (let at = cwd; !exists(join(at, '.git'));) {
        const up = dirname(at);
        // No project root above it: Codex reads the folder's own file only.
        if (up === at) { folders.length = 1; break; }
        folders.push(up); at = up;
    }
    return [...(machine === null ? [] : [machine]), join(codexHome, 'config.toml'), ...folders.reverse().map((folder) => join(folder, '.codex', 'config.toml'))];
}

/** The file an organisation can set over all of those. It holds no entry of its own here, but it can complete one. */
export const codexManagedFile = (codexHome: string, platform: NodeJS.Platform = process.platform): string => (platform === 'win32' ? win32.join(codexHome, 'managed_config.toml') : '/etc/codex/managed_config.toml');

/** A file's text, `null` when there is none. Codex follows a link, so this does. */
function textOf(file: string): string | null {
    try { return readFileSync(file, 'utf8'); } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;
        throw error;
    }
}

const serversIn = (text: string): Table => {
    const found = tomlTable(text)['mcp_servers'];
    if (found === undefined) return {};
    const table = tableOf(found);
    if (table === null) throw new Error('mcp_servers is no table');
    return table;
};
const only = (table: Table | null, keys: readonly string[]): boolean => table !== null && Object.keys(table).every((key) => keys.includes(key));

/** Genie's own `genie` block as it writes it: an address and its key, nothing beside them. */
function withoutGenies(text: string): string {
    const rest = withoutBlock(text, TOML_BEGIN, TOML_END);
    if (rest === null || rest === text) return text;
    const whole = serversIn(text), left = serversIn(rest), entry = tableOf(whole['genie']);
    const headers = entry?.['http_headers'];
    const plain = !Object.hasOwn(left, 'genie') && only(entry, ['url', 'http_headers']) && typeof entry?.['url'] === 'string' && (headers === undefined || only(tableOf(headers), ['Authorization']));
    return plain ? rest : text;
}

/** What only a program has, and only an address: Codex refuses the one beside the other, even in an entry that is off (measured). */
const OF_A_PROGRAM = ['args', 'env', 'env_vars', 'cwd'], OF_AN_ADDRESS = ['http_headers', 'env_http_headers', 'bearer_token_env_var'];

/**
 * WHAT AN ENTRY WITH NO ADDRESS AND NO COMMAND STANDS AS WHILE IT IS OFF (Tynn #1246). Codex does not start with such an entry, and
 * wants a whole one even of one that is off. `null`: it cannot be left out, and the start says what is wrong with it.
 */
function standsAs(name: string, keys: ReadonlySet<string>): 'url' | 'command' | null {
    // A name the driver takes in its list of what is off.
    if (name === '' || name.trim() !== name || /[\x00-\x1f\x7f]/.test(name)) return null;
    if (!OF_A_PROGRAM.some((key) => keys.has(key))) return 'url';
    return OF_AN_ADDRESS.some((key) => keys.has(key)) ? null : 'command';
}

/**
 * `over`: a file set over the others (`codexManagedFile`), read only for whether it completes an entry. `switchedOff`: what is off for
 * this agent. No two that are given have one name, and none has the name of one that is off: the driver refuses a start over either.
 */
export function codexGiven(handed: readonly McpServer[], files: readonly string[], read: (file: string) => string | null = textOf, over: string | null = null, switchedOff: readonly string[] = []): CodexGiven {
    const taken = new Set<string>();
    const entries = new Map<string, { file: string; keys: Set<string>; said: string[] }>(), noTable = new Set<string>();
    let unread = false;
    for (const file of files) {
        try {
            const text = read(file);
            if (text === null) continue;
            const { body } = splitBom(text);
            for (const name of Object.keys(serversIn(withoutGenies(body)))) taken.add(name);
            for (const [name, value] of Object.entries(serversIn(body))) {
                const entry = entries.get(name) ?? { file, keys: new Set<string>(), said: [] };
                entry.file = file;
                entry.said.push(JSON.stringify(value, (_key, part: unknown) => (typeof part === 'bigint' ? String(part) : part)));
                if (tableOf(value) === null) noTable.add(name);
                for (const key of Object.keys(tableOf(value) ?? {})) entry.keys.add(key);
                entries.set(name, entry);
            }
        } catch { unread = true; }
    }
    let unsure = unread;
    try {
        const text = over === null ? null : read(over);
        for (const [name, value] of Object.entries(text === null ? {} : serversIn(splitBom(text).body))) for (const key of Object.keys(tableOf(value) ?? {})) entries.get(name)?.keys.add(key);
    } catch { unsure = true; }
    const broken = new Map([...entries].filter(([, { keys }]) => !keys.has('url') && !keys.has('command')).map(([name, { file }]) => [name, file] as const));
    // A file nobody here can read may complete any of them: then none is left out.
    const leftOut = new Map(unsure ? [] : [...broken.keys()].flatMap((name) => { const as = noTable.has(name) ? null : standsAs(name, entries.get(name)!.keys); return as === null ? [] : [[name, as] as const]; }));
    const servers: McpServer[] = [], ours = new Map<string, string>(), off = GENIE_MANAGED_MCP.filter((name) => taken.has(name));
    const used = new Set(switchedOff), give = (server: McpServer): void => { used.add(server.name); servers.push(server); };
    for (const server of handed) {
        // A file nobody here can read may hold any name.
        if (!taken.has(server.name) && !unread && !used.has(server.name)) { give(server); continue; }
        // One Genie only provides (Tynn #1017): the file's own of that name serves, unless it is left out. An app's of the workspace
        // (Tynn #1033) is another server than the file's: it goes beside it.
        if (!GENIE_MANAGED_MCP.includes(server.name) && !leftOut.has(server.name) && ((!taken.has(server.name) && !used.has(server.name)) || BUILT_IN_MCP_SERVERS.some((b) => b.name === server.name))) { if (!taken.has(server.name)) give(server); continue; }
        let name = `${server.name}-own`;
        for (let n = 2; taken.has(name) || used.has(name); n += 1) name = `${server.name}-own-${n}`;
        give({ ...server, name }); ours.set(name, server.name);
    }
    const programs = new Set([...entries].filter(([, { keys }]) => keys.has('command')).map(([name]) => name));
    const left = [...leftOut.keys()].map((name) => ({ name, file: broken.get(name)!, mark: createHash('sha256').update(entries.get(name)!.said.join('\n')).digest('hex').slice(0, 12) }));
    return { servers, off, programs, ours, broken, leftOut, left };
}

/**
 * The entries left out, as Codex is told at its launch. It looks at them again when the conversation starts: there they are in the
 * driver's own list of what is off (`mcpHeldOff`); with one of the two alone it does not start (measured, 0.163.0 and 0.180.0).
 * As one table: Codex splits a `-c` key at every dot, a name's own included. Nothing is asked at this address, and nothing is run.
 */
export function codexLeftOutArgs(leftOut: ReadonlyMap<string, 'url' | 'command'>): readonly string[] {
    if (leftOut.size === 0) return [];
    return ['-c', `mcp_servers={${[...leftOut].map(([name, as]) => `${JSON.stringify(name)}={${as}="${as === 'url' ? 'http://127.0.0.1:1' : 'off'}",enabled=false}`).join(',')}}`];
}

/** What a session reports, by the names Genie knows its servers by; the files' own entries of those names are not Genie's. */
export function reportedAsGiven(reports: readonly McpServerReport[], given: Pick<CodexGiven, 'ours' | 'off' | 'leftOut'> | null): readonly McpServerReport[] {
    if (given === null || (given.ours.size === 0 && given.off.length === 0 && given.leftOut.size === 0)) return reports;
    return reports.filter((r) => !given.off.includes(r.name) && !given.leftOut.has(r.name)).map((r) => ({ ...r, name: given.ours.get(r.name) ?? r.name }));
}

const NOT_TOML = /Error parsing (?:[a-z]+ )*config file (.+?[.]toml): TOML parse error at line (\d+), column (\d+)/s;
/** Codex refused one of its files because it is not valid TOML. */
export const codexFileInvalid = (problem: string): boolean => NOT_TOML.test(problem);

/**
 * WHY CODEX DID NOT START, when it is one of its own files: which file, and what Codex has against it. Never the line Codex quotes,
 * which can hold a key. `null`: it is something else.
 */
export function codexFileProblem(problem: string, broken: ReadonlyMap<string, string>): string | null {
    const unreadable = NOT_TOML.exec(problem);
    if (unreadable) return `Codex did not start: ${unreadable[1]!} is not valid TOML at line ${unreadable[2]!}, column ${unreadable[3]!}.`;
    const server = /invalid transport in `mcp_servers[.]([^`]+)`/.exec(problem)?.[1];
    if (server === undefined) return null;
    return `Codex did not start: the ${server} server in ${broken.get(server) ?? 'one of its files'} has no address and no command.`;
}
