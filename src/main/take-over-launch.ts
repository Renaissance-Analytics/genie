import { mkdirSync, mkdtempSync, readdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { McpServer } from '@particle-academy/prism-acp';
import { skillPolicyLaunch } from '../core/agent-skill-switches.js';
import type { AgentRecord } from '../core/identity.js';
import { notFoundWords, startsByName, unsafeBatchArgument } from '../core/program-lookup.js';
import { commandWord, terminalProgram, type NeedsTool, type ProviderProgramPorts } from '../core/provider-program.js';
import { claudeMcpConfig } from '../core/take-over-env.js';
import type { NoTynn } from '../core/take-over-tynn.js';
import type { TakeOverKey } from './agent-tynn-prep.js';
import { CLAUDE_LAUNCH_SETTINGS } from './claude-launch-settings.js';
import { codexGiven } from './codex-server-names.js';
import { SESSION_HEADER } from './mcp-callers.js';
import { pidAlive } from './engine-launch.js';

/**
 * WHAT A TAKE OVER RUNS (Tynn #1230): the provider's own CLI, and what Genie starts it with. `ended` when the TUI is over.
 *
 * CLAUDE CODE GETS THE AGENT'S OWN TYNN, AS ITS SESSION DOES: Genie's whole `tynn` entry with the agent's key, which stands above
 * any entry of that name in the workspace or the person's own settings; and with no key the name is denied, so none of those is
 * used in its place. The key is in a file only this user may read, in a folder of this Take Over's own that goes with it.
 *
 * CODEX takes no server from a file of Genie's, only from its own files and `-c`, so it is told the address there and the NAME of
 * the variable that holds the key, as its sessions are (prism-acp); it is started with that variable. Beside a `tynn` in its files that
 * is not Genie's, Genie's goes by the name its session has it under, and that entry is off (codex-server-names.ts).
 *
 * BOTH GET GENIE'S OWN SERVER THE SAME WAY, not from the workspace's files: a `genie` there may be the person's own, broken or for
 * somewhere else, and is left as it is. Its token is named by the variable every Take Over has (core/take-over-env.ts), never written.
 *
 * A SKILL SWITCHED OFF FOR THE AGENT is off here too, as in its sessions (Tynn #1764).
 */
export type TakeOverLaunch = { readonly ok: true; readonly command: string; /** What Codex reads the key from. */ readonly env?: Readonly<Record<string, string>> | undefined; /** Why it has no Tynn, which its window says. */ readonly noTynn?: NoTynn | undefined; ended(): void } | { readonly ok: false; readonly reason: string; readonly needs?: NeedsTool };

export interface TakeOverLaunchPorts {
    /** What this one window is known by to Genie's server: its connection says it, not an id the model passes on. */
    readonly caller?: string;
    /** Claude Code reads the person's own settings and none of the project's (Tynn #1192). */
    readonly ownSettingsOnly?: boolean;
    /** The CLI's own file, found the way a session finds it, or `undefined`: its bare name. */
    readonly configured: (provider: string) => string | undefined;
    readonly lookup: Pick<ProviderProgramPorts, 'platform' | 'env' | 'isFile' | 'runs' | 'readText'>;
    /** The folder its window opens in: a PATH may name places from there. */
    readonly folder?: (record: AgentRecord) => string | undefined;
    /** The agent's own Tynn server with its key, or why it has none (`null`: its workspace is not linked to Tynn). */
    readonly tynn: (record: AgentRecord) => Promise<TakeOverKey>;
    /** Where Genie's own server listens now, or `null`. */
    readonly genie?: () => string | null;
    /** The config files Codex reads in this agent's workspace. */
    readonly codexFiles?: (record: AgentRecord) => readonly string[];
    /** Folders to make this Take Over's private one in, the first that will do. */
    readonly places: readonly string[];
    /** Only this user may read it. */
    readonly restrict: (folder: string) => Promise<void>;
    readonly log?: (line: string) => void;
}

const FOLDER = /^take-over-(\d+)-/;
const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export async function takeOverLaunch(record: AgentRecord, ports: TakeOverLaunchPorts): Promise<TakeOverLaunch> {
    const program = terminalProgram(record.provider, ports.configured(record.provider), ports.lookup);
    if (program.refused !== undefined) return { ok: false, reason: `Take Over did not open: ${program.refused}.`, ...(program.needs ? { needs: program.needs } : {}) };
    // Windows' own start refuses a name nothing is found for. Elsewhere the terminal would open on a program that is not there, and end.
    const name = program.file.replace(/^"([^"]+)"$/, '$1'), { platform, env, isFile, runs = isFile } = ports.lookup;
    if (platform !== 'win32' && !name.includes('/') && !startsByName(name, { env, folder: ports.folder?.(record) ?? '/', runs })) return { ok: false, reason: `Take Over did not open: ${notFoundWords(name)}` };
    const started = program.words.map(commandWord);
    if (started.includes(null)) return { ok: false, reason: `Take Over cannot start ${program.file}: its path has a space and a quotation mark. Nothing was opened.` };
    if (record.provider !== 'claude' && record.provider !== 'codex') return { ok: true, command: started.join(' '), ended: () => {} };

    let key: TakeOverKey = { server: null, why: 'failed' };
    try { key = await ports.tynn(record); } catch (error) { ports.log?.(`take over: no Tynn key for ${record.name}: ${reasonOf(error)}`); }
    if (record.provider === 'codex') return codexLaunch(started.join(' '), skillPolicyLaunch(record).codex, key, ports.genie?.() ?? null, ports.codexFiles?.(record) ?? [], ports.caller);
    const problems: string[] = [];
    for (const place of ports.places) {
        // Windows runs a batch file through cmd, which reads some characters of a path as part of a command: no quoting stops it.
        if (commandWord(place) === null || unsafeBatchArgument(program.file, [place]) !== null) { problems.push(`${place} has a character that cannot be given to ${program.file}`); continue; }
        try {
            const files = await privateFiles(place, key.server, skillPolicyLaunch(record).claude, ports);
            // Before the files: the last of those takes every word after it.
            const sources = ports.ownSettingsOnly === true ? ['--setting-sources', 'user'] : [];
            return { ok: true, command: [...started, ...sources, ...files.args.map(commandWord)].join(' '), ...(key.why === null ? {} : { noTynn: key.why }), ended: files.remove };
        } catch (error) { problems.push(`${place}: ${reasonOf(error)}`); }
    }
    return { ok: false, reason: `Take Over did not open: Genie found no folder for the private files Claude Code starts with. ${problems.join('; ')}.` };
}

/** The variable a Codex Take Over has its agent's key in. */
export const CODEX_TYNN_KEY = 'GENIE_TYNN_KEY';
/** These variables are for Codex itself; the agent's key stays with Genie. */
export const codexKeepsTo = (...variables: readonly string[]): string[] =>
    variables.length === 0 ? [] : ['features.shell_snapshot=false', ...variables.map((name) => `shell_environment_policy.set.${name}=`)];
/** A server in its files, off for this start. Codex wants a whole entry even of one that is off; nothing is asked at this address. */
const codexOff = (name: string, program: boolean): string[] => [`mcp_servers.${name}.enabled=false`, program ? `mcp_servers.${name}.command=off` : `mcp_servers.${name}.url=http://127.0.0.1:1`];

function codexLaunch(command: string, skills: readonly string[], key: TakeOverKey, genie: string | null, files: readonly string[], caller: string | undefined): TakeOverLaunch {
    const own: McpServer[] = genie === null ? [] : [{ type: 'http', name: 'genie', url: genie, headers: [] }];
    const given = codexGiven([...own, ...(key.server === null ? [] : [key.server])], files);
    const named = (name: string): McpServer | undefined => given.servers.find((s) => (given.ours.get(s.name) ?? s.name) === name);
    const server = named('tynn'), genies = named('genie');
    // The person's own `genie` goes off only for Genie's to stand in its place.
    const set = [...skills, ...given.off.filter((name) => name === 'tynn' || genies !== undefined).flatMap((name) => codexOff(name, given.programs.has(name)))];
    if (genies !== undefined && genie !== null) set.push(`mcp_servers.${genies.name}.url=${genie}`, `mcp_servers.${genies.name}.bearer_token_env_var=GENIE_MCP_TOKEN`, ...(caller === undefined ? [] : [`mcp_servers.${genies.name}.http_headers.${SESSION_HEADER}=${caller}`]));
    const bearer = server !== undefined && 'url' in server ? server.headers.find((h) => h.name === 'Authorization')?.value.replace(/^Bearer /, '') : undefined;
    if (server !== undefined && 'url' in server && bearer !== undefined) set.push(`mcp_servers.${server.name}.url=${server.url}`, `mcp_servers.${server.name}.bearer_token_env_var=${CODEX_TYNN_KEY}`);
    set.push(...codexKeepsTo(...(genie === null ? [] : ['GENIE_MCP_TOKEN']), ...(bearer === undefined ? [] : [CODEX_TYNN_KEY])));
    return { ok: true, command: [command, ...set.flatMap((value) => ['-c', value])].join(' '), ...(bearer === undefined ? {} : { env: { [CODEX_TYNN_KEY]: bearer } }), ...(key.why === null ? {} : { noTynn: key.why }), ended: () => {} };
}

/** Folders with something in them that was in use when their Take Over ended: tried again beside the host's other work, for at most 1.5 s. */
const inUse = new Set<Promise<void>>();
/** Settles once each of those has gone, or has been said not to have: the next start clears it then. */
export const takeOverFilesGone = async (): Promise<void> => { await Promise.all(inUse); };

/** The settings, and the key when there is one, in a new folder that is only this user's before anything is in it. */
async function privateFiles(place: string, tynn: McpServer | null, skills: object, ports: TakeOverLaunchPorts): Promise<{ readonly args: readonly string[]; remove(): void }> {
    mkdirSync(place, { recursive: true });
    const folder = mkdtempSync(join(place, `take-over-${process.pid}-`));
    const written: string[] = [];
    let there = true;
    const remove = (): void => {
        if (!there) return;
        there = false;
        // At once, before whoever ends it goes on, and each tried once: the host's only loop never waits for a file that is in use.
        for (const file of written) try { rmSync(file, { force: true }); } catch { /* below */ }
        try { rmdirSync(folder); return; } catch { /* below */ }
        const later: Promise<void> = rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
            .catch((error: unknown) => { ports.log?.(`take over: ${folder} was not removed: ${reasonOf(error)}`); })
            .finally(() => { inUse.delete(later); });
        inUse.add(later);
    };
    try {
        await ports.restrict(folder);
        const write = (name: string, value: object): string => { const file = join(folder, name); written.push(file); writeFileSync(file, JSON.stringify(value), { flag: 'wx', mode: 0o600 }); return file; };
        const server = tynn !== null && 'url' in tynn ? { type: tynn.type, url: tynn.url, headers: Object.fromEntries(tynn.headers.map((h) => [h.name, h.value])) } : null;
        const args = ['--settings', write('settings.json', { ...CLAUDE_LAUNCH_SETTINGS, ...skills, ...(server === null ? { deniedMcpServers: [{ serverName: 'tynn' }] } : {}) })];
        const genie = ports.genie?.() ?? null;
        const servers = { ...(genie === null ? {} : claudeMcpConfig({ mcpUrl: genie, headers: ports.caller === undefined ? {} : { [SESSION_HEADER]: ports.caller } }).mcpServers), ...(server === null ? {} : { tynn: server }) };
        // Last: it takes every word after it.
        if (Object.keys(servers).length > 0) args.push('--mcp-config', write('mcp.json', { mcpServers: servers }));
        return { args, remove };
    } catch (error) { remove(); throw error; }
}

/**
 * The folders of Take Overs whose Genie is gone. This process has opened none yet, so one with its own number is an older one's: which
 * they are is read before this returns, and they go beside the start, which does not wait for them.
 */
export function clearTakeOverLeftovers(places: readonly string[], running: (pid: number) => boolean = (pid) => pid !== process.pid && pidAlive(pid)): Promise<unknown> {
    const going: Array<Promise<void>> = [];
    for (const place of places) {
        let names: string[] = [];
        try { names = readdirSync(place); } catch { /* not made yet */ }
        for (const name of names) {
            const pid = FOLDER.exec(name)?.[1];
            if (pid === undefined || running(Number(pid))) continue;
            going.push(rm(join(place, name), { recursive: true, force: true }).catch(() => { /* another user's: not ours to remove */ }));
        }
    }
    return Promise.all(going);
}
