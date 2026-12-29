import { hasProjectRules, providerProtocol, sharedProtocol, type ProtocolTool, type WorkTracking } from '../core/genie-protocol.js';
import { join } from 'node:path';
import { jsonPlaces, type JsonPlace } from '../core/json-places.js';
import type { SyncTarget } from '../core/integrations.js';
import { ConfigFileError, innerTable, jsonTable, splitBom, tableOf, tomlTable, type Table } from './agent-config-files.js';
import { TURN_END_HEADER } from './mcp-callers.js';

/**
 * CONFIG SYNC TARGETS (§6.9) — Genie's MCP endpoint written into FOUR independent places in a
 * workspace, so every harness a person opens there finds Genie: Claude Code's `.mcp.json`, Cursor's
 * `.cursor/mcp.json`, Codex's `.codex/config.toml`, and the imDone Stop hook in
 * `.claude/settings.local.json`. Each MERGES into what is there — other servers and a person's own
 * entries stay — each is gated by its own setting (off = write nothing, remove nothing), and the
 * core's `configSync` reports each on its own. A file that is not what it must be is left byte for byte (Tynn #1230).
 * The filesystem is a port.
 */

export interface SyncFs {
    read(path: string): Promise<string | null>;
    write(path: string, text: string): Promise<void>;
    /** Delete a file Genie owns (Genie 1's channel bridge); absent = nothing is deleted. A missing file is not an error. */
    remove?(path: string): Promise<void>;
    /** The file names directly in a folder (none when it is missing); absent = nothing is listed. */
    list?(dir: string): Promise<string[]>;
}

/** Genie 1's channel server entry: Genie 2 runs no channel bridge, so the entry would point a harness at nothing. */
const V1_CHANNEL_KEY = 'genie-agentinbox-channel';
/** Genie 1's Codex blocks — its own `genie` server table (a second one beside Genie 2's is invalid TOML) and its SessionStart hook. */
const V1_CODEX_BLOCKS = [/# BEGIN GENIE MCP: genie\r?\n[\s\S]*?# END GENIE MCP: genie[^\n]*\n?/g, /# BEGIN GENIE CODEX SESSION HOOK[^\n]*\n[\s\S]*?# END GENIE CODEX SESSION HOOK[^\n]*\n?/g];

export interface SyncFlags {
    readonly mcp_sync_claude: boolean;
    readonly mcp_sync_cursor: boolean;
    readonly mcp_sync_codex: boolean;
    readonly mcp_sync_hooks: boolean;
}

type Payload = Readonly<Record<string, string>>;

/** The four files, in the workspace. */
const FILES = { claude: '.mcp.json', cursor: '.cursor/mcp.json', codex: '.codex/config.toml', hooks: '.claude/settings.local.json' } as const;
const PROTOCOL = { dir: '.agents/_genie', shared: 'shared.md', of: /^genie-([a-z0-9-]+)\.md$/ } as const;

const SERVER_KEY = 'genie';
export const TOML_BEGIN = '# >>> genie — managed by Genie; edits between the markers are replaced on sync';
export const TOML_END = '# <<< genie';

function serverEntry(payload: Payload): Record<string, unknown> {
    return { type: 'http', url: payload.GENIE_MCP_URL, ...(payload.GENIE_MCP_TOKEN ? { headers: { Authorization: `Bearer ${payload.GENIE_MCP_TOKEN}` } } : {}) };
}

async function rewriteJson(fs: SyncFs, path: string, change: (current: Table) => Table): Promise<void> {
    const { bom, body } = splitBom((await fs.read(path)) ?? '{}');
    await fs.write(path, `${bom}${JSON.stringify(change(jsonTable(body)), null, 2)}\n`);
}

/** Genie's block put into Codex's file, only if the whole is still TOML: beside another `genie` table it would not be. */
function codexConfig(current: string, block: string): string {
    const { bom, body } = splitBom(current);
    const next = putTomlBlock(body, TOML_BEGIN, TOML_END, block);
    try { tomlTable(next); }
    catch {
        const has = Object.hasOwn(innerTable(tomlTable(body), 'mcp_servers'), SERVER_KEY);
        throw new ConfigFileError(has ? 'own-entry' : 'invalid');
    }
    return `${bom}${next}`;
}

/** An entry under Genie's name that cannot be Genie's: it starts a program, or it has no address on this machine nor the name of Genie's own variable for it, one of which each of Genie's has. */
function anothersEntry(entry: unknown): boolean {
    const table = tableOf(entry);
    if (table === null) return entry !== undefined;
    if (table['command'] !== undefined) return true;
    const url = table['url'];
    if (url === '${GENIE_MCP_URL}') return false;
    return typeof url !== 'string' || !URL.canParse(url) || !['127.0.0.1', '[::1]', 'localhost'].includes(new URL(url).hostname);
}

function mergeMcpServers(current: Record<string, unknown>, payload: Payload): Record<string, unknown> {
    const servers = { ...innerTable(current, 'mcpServers') };
    if (anothersEntry(servers[SERVER_KEY])) throw new ConfigFileError('own-entry');
    // UPGRADE: Genie 1's channel entry goes; every other server a person or tool wrote stays.
    delete servers[V1_CHANNEL_KEY];
    return { ...current, mcpServers: { ...servers, [SERVER_KEY]: serverEntry(payload) } };
}

/** Replace the marked block (or append it); `block` null leaves the text as it is. */
function putTomlBlock(current: string, begin: string, end: string, block: string): string {
    const b = current.indexOf(begin);
    const e = current.indexOf(end);
    return b >= 0 && e > b ? current.slice(0, b) + block + current.slice(e + end.length) : `${current}${current.length === 0 || current.endsWith('\n') ? '' : '\n'}${block}\n`;
}

/**
 * Tells Genie that a turn ended in the window it runs in (`TURN_END_HEADER`: a reply, not a finish), and does nothing outside one.
 * The window's own values come from its environment, so the text is the same for every window. `sh` has `printf` built in; Windows' is PowerShell, which every Windows has.
 */
const HOOK_IN_SH = (url: string): string => `[ -z "$GENIE_TERMINAL_ID" ] || printf 'header = "Authorization: Bearer %s"\nheader = "Mcp-Param-TerminalId: %s"\n' "$GENIE_MCP_TOKEN" "$GENIE_TERMINAL_ID"`
    + ` | curl -s -K - --noproxy '*' -X POST -H "Content-Type: application/json" -H "${TURN_END_HEADER}: 1" --data '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"imDone","arguments":{}}}' ${url} > /dev/null`;
const HOOK_IN_POWERSHELL = (url: string): string => `if ($env:GENIE_TERMINAL_ID) { $ProgressPreference = 'SilentlyContinue'; try { Invoke-RestMethod -Method Post -Uri '${url}' -ContentType 'application/json' -Headers @{ 'Authorization' = 'Bearer ' + $env:GENIE_MCP_TOKEN; 'Mcp-Param-TerminalId' = $env:GENIE_TERMINAL_ID; '${TURN_END_HEADER}' = '1' }`
    + ` -Body (@{ jsonrpc = '2.0'; id = 1; method = 'tools/call'; params = @{ name = 'imDone'; arguments = @{} } } | ConvertTo-Json -Depth 4) | Out-Null } catch { } }`;

function stopHook(payload: Payload, platform: NodeJS.Platform): Record<string, unknown> {
    const url = payload.GENIE_MCP_URL ?? '';
    return { matcher: '', hooks: [platform === 'win32' ? { type: 'command', shell: 'powershell', command: HOOK_IN_POWERSHELL(url) } : { type: 'command', command: HOOK_IN_SH(url) }] };
}

/** The hook as Genie wrote it up to 2.0.0-beta.69: `null` when the command is not that one, else the address it names. */
function earlierHookUrl(command: string): string | null {
    const body = '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"imDone","arguments":{"terminalId":"$GENIE_TERMINAL_ID"}}}';
    const start = 'curl -s -X POST';
    const middle = ` -H "Content-Type: application/json" -H "Mcp-Param-TerminalId: $GENIE_TERMINAL_ID" --data '${body}' `;
    const end = ' > /dev/null';
    if (!command.startsWith(start) || !command.endsWith(end)) return null;
    const at = command.indexOf(middle);
    if (at < 0 || !/^( -H "Authorization: Bearer [A-Za-z0-9._~+/=-]+")?$/.test(command.slice(start.length, at))) return null;
    return command.slice(at + middle.length, command.length - end.length);
}

/** Genie's Stop hook command and nothing else: one of its exact forms, an address on this machine, and no other words. A folder's hook that merely mentions imDone is not it. */
export function isExactlyGenieStopHook(command: string): boolean {
    const between = [HOOK_IN_SH, HOOK_IN_POWERSHELL].map((form) => form('<url>').split('<url>') as [string, string])
        .filter(([before, after]) => command.startsWith(before) && command.endsWith(after)).map(([before, after]) => command.slice(before.length, command.length - after.length));
    return [...between, earlierHookUrl(command)].some((url) => url !== null && /^http:\/\/127\.0\.0\.1:\d+\/[A-Za-z0-9._~/-]*$/.test(url));
}

/** One command of a Stop entry that is Genie's own, of any age. */
function isGenieStopHook(hook: unknown): boolean {
    // Genie's own: it calls imDone AND names Genie's endpoint or terminal header. Genie 1 escaped the JSON in its command
    // (backslash-escaped quotes), so matching the unescaped text alone missed it and a second hook was added.
    const c = tableOf(hook)?.['command'];
    return typeof c === 'string' && c.includes('imDone') && (c.includes('GENIE_MCP_URL') || c.includes('Mcp-Param-TerminalId') || c.includes('"name":"imDone"'));
}

/** The Stop entries without Genie's own command: one a person put beside it stays, in its entry. */
function withoutGenieStopHook(entries: readonly unknown[], isGenies: (hook: unknown) => boolean = isGenieStopHook): unknown[] {
    return entries.flatMap((entry) => {
        const inner = tableOf(entry)?.['hooks'];
        if (!Array.isArray(inner) || !inner.some(isGenies)) return [entry];
        const theirs = inner.filter((hook) => !isGenies(hook));
        return theirs.length === 0 ? [] : [{ ...tableOf(entry), hooks: theirs }];
    });
}

/** `.claude/settings.local.json` without the hook an earlier Genie wrote there, or `null`: it is not in it. Everything else stays. */
export function withoutEarlierStopHook(text: string): string | null {
    const { bom, body } = splitBom(text);
    if (!body.includes('GENIE_TERMINAL_ID')) return null;
    const all = jsonTable(body);
    const { Stop: before, ...others } = innerTable(all, 'hooks');
    if (!Array.isArray(before)) return null;
    const isEarlier = (hook: unknown) => { const command = tableOf(hook)?.['command']; return typeof command === 'string' && earlierHookUrl(command) !== null; };
    if (!before.some((entry) => { const inner = tableOf(entry)?.['hooks']; return Array.isArray(inner) && inner.some(isEarlier); })) return null;
    const stop = withoutGenieStopHook(before, isEarlier);
    const hooks = { ...others, ...(stop.length > 0 ? { Stop: stop } : {}) };
    // `undefined` is left out of the text.
    return `${bom}${JSON.stringify({ ...all, hooks: Object.keys(hooks).length > 0 ? hooks : undefined }, null, 2)}\n`;
}

/** From where to where Genie's own entries stand in one of the four files (`file` in small letters); none in any other, nor in one that cannot be read. */
export function genieEntriesIn(file: string, text: string): readonly (readonly [from: number, to: number])[] {
    const { bom, body } = splitBom(text), span = ({ from, to }: JsonPlace): readonly [number, number] => [bom.length + from, bom.length + to];
    if (file === FILES.codex) {
        const from = text.indexOf(TOML_BEGIN), to = text.indexOf(TOML_END);
        return from >= 0 && to > from ? [[from, to + TOML_END.length]] : [];
    }
    try {
        if (file === FILES.claude || file === FILES.cursor) {
            const own = innerTable(jsonTable(body), 'mcpServers')[SERVER_KEY];
            return own === undefined || anothersEntry(own) ? [] : [span(jsonPlaces(body).within.get('mcpServers')!.within.get(SERVER_KEY)!)];
        }
        if (file !== FILES.hooks) return [];
        const groups = innerTable(jsonTable(body), 'hooks').Stop, at = jsonPlaces(body).within.get('hooks')?.within.get('Stop');
        return (Array.isArray(groups) ? groups as unknown[] : []).flatMap((group, i) => {
            const hooks = tableOf(group)?.['hooks'];
            if (!Array.isArray(hooks) || !hooks.some(isGenieStopHook)) return [];
            const place = at!.within.get(String(i))!;
            // A hook the person put beside Genie's is theirs.
            const own = hooks.flatMap((hook, n) => (isGenieStopHook(hook) ? [place.within.get('hooks')!.within.get(String(n))!] : []));
            return own.length === hooks.length ? [span(place)] : own.map(span);
        });
    } catch (error) { if (error instanceof ConfigFileError) return []; throw error; }
}

export function configSyncTargets(input: { workspacePath: string; fs: SyncFs; flags: SyncFlags; /** Whose shell runs the Stop hook. Absent = this machine's. */ platform?: NodeJS.Platform }): SyncTarget[] {
    const { fs, flags, platform = process.platform } = input;
    const path = (...parts: string[]) => join(input.workspacePath, ...parts).replace(/\\/g, '/');
    const jsonTarget = (id: string, label: string, file: string, on: boolean): SyncTarget => ({
        id,
        label,
        write: async (payload) => {
            if (!on) return;
            await rewriteJson(fs, file, (current) => mergeMcpServers(current, payload));
        },
    });
    return [
        {
            ...jsonTarget('claude', 'Claude Code (.mcp.json)', path(FILES.claude), flags.mcp_sync_claude),
            write: async (payload) => {
                if (!flags.mcp_sync_claude) return;
                await jsonTarget('claude', '', path(FILES.claude), true).write(payload);
                // UPGRADE: Genie 1's channel bridge script — Genie-owned, under `.agents/_genie/` — goes with its entry.
                await fs.remove?.(path('.agents', '_genie', 'agentinbox-claude-channel.cjs'));
            },
        },
        jsonTarget('cursor', 'Cursor (.cursor/mcp.json)', path(FILES.cursor), flags.mcp_sync_cursor),
        {
            id: 'codex',
            label: 'Codex (.codex/config.toml)',
            write: async (payload) => {
                if (!flags.mcp_sync_codex) return;
                const file = path(FILES.codex);
                // UPGRADE: Genie 1's own genie table and SessionStart hook go; a person's lines and other blocks stay.
                const current = V1_CODEX_BLOCKS.reduce((text, block) => text.replace(block, ''), (await fs.read(file)) ?? '');
                const block = `${TOML_BEGIN}\n[mcp_servers.${SERVER_KEY}]\nurl = ${JSON.stringify(payload.GENIE_MCP_URL)}\n${payload.GENIE_MCP_TOKEN ? `http_headers = { Authorization = ${JSON.stringify(`Bearer ${payload.GENIE_MCP_TOKEN}`)} }\n` : ''}${TOML_END}`;
                await fs.write(file, codexConfig(current, block));
            },
        },
        {
            id: 'hooks',
            label: 'Claude Code Stop hook (.claude/settings.local.json)',
            write: async (payload) => {
                if (!flags.mcp_sync_hooks) return;
                const file = path(FILES.hooks);
                await rewriteJson(fs, file, (current) => {
                    const hooks = innerTable(current, 'hooks');
                    const before = hooks.Stop ?? [];
                    if (!Array.isArray(before)) throw new ConfigFileError('invalid');
                    return { ...current, hooks: { ...hooks, Stop: [...withoutGenieStopHook(before), stopHook(payload, platform)] } };
                });
            },
        },
    ];
}

/** Whether {@link writeAgentProtocol} writes this file of the workspace. */
export function isProtocolFile(path: string): boolean {
    const name = path.startsWith(`${PROTOCOL.dir}/`) ? path.slice(PROTOCOL.dir.length + 1) : '';
    return name === PROTOCOL.shared || PROTOCOL.of.test(name);
}

/**
 * THE PROTOCOL, true for Genie 2 (core/genie-protocol.ts), written beside config sync — its own job, not a fifth
 * config-sync target (§6.9 keeps those four): shared.md, the claude and codex files, and every other
 * `genie-<provider>.md` Genie 1 left, rewritten for a terminal. Nothing else under `.agents/` is touched.
 */
export async function writeAgentProtocol(input: { workspacePath: string; fs: SyncFs; enabled: boolean; tools: readonly ProtocolTool[]; /** Where the work is planned: Tynn when Genie is signed in to it, else the plan-file fallback (the default). */ tracking?: WorkTracking; /** The files Genie's entry could not be written into. */ notWritten?: readonly { readonly file: string; readonly why: string }[] }): Promise<void> {
    if (!input.enabled) return;
    // Written only when it differs, so a sync that changed nothing reports nothing (Settings' agent-files line).
    const put = async (path: string, text: string) => { if ((await input.fs.read(path)) !== text) await input.fs.write(path, text); };
    const dir = join(input.workspacePath, PROTOCOL.dir).replace(/\\/g, '/');
    // No rules in the workspace yet (a fresh one): the protocol carries a first-run orientation (Tynn #736, #737).
    const firstRun = !hasProjectRules(await input.fs.read(join(input.workspacePath, 'RULES.md').replace(/\\/g, '/')));
    await put(`${dir}/${PROTOCOL.shared}`, sharedProtocol(input.tools, input.tracking ?? 'files', firstRun, input.notWritten));
    const providers = new Set(['claude', 'codex']);
    for (const name of (await input.fs.list?.(dir)) ?? []) {
        const m = PROTOCOL.of.exec(name);
        if (m) providers.add(m[1]!);
    }
    for (const p of providers) await put(`${dir}/genie-${p}.md`, providerProtocol(p));
}
