import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseCommandLine } from '@particle-academy/fancy-term-host';
import { ToolDefinition, type JsonObject } from '@particle-academy/prism-mcp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { callerFrom, withCallerDisagreements } from '../src/main/mcp-callers.js';
import type { Registration } from '../src/main/mcp-tools.js';
import { TakeOverHost } from '../src/main/take-over-host.js';
import { takeOverLaunch, type TakeOverLaunch } from '../src/main/take-over-launch.js';
import { TakeOverService } from '../src/main/take-over-service.js';

/**
 * GENIE KNOWS A TAKE OVER BY ITS CONNECTION (Tynn #1230), as it knows a session: the entry of Genie's server made for that one window
 * names it. The id a call passes counts only where there is no such entry: a CLI the person started.
 */
const URL = 'http://127.0.0.1:12345/mcp', ID = 'takeover_one-window';
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'take-over-caller-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const record = (provider: 'claude' | 'codex', name = 'atlas') => agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider, name });

async function opened(provider: 'claude' | 'codex', genie: string | null = URL): Promise<{ args: readonly string[]; set: string[] }> {
    const got = await takeOverLaunch(record(provider), { caller: ID, configured: () => undefined, lookup: { platform: 'linux', env: { PATH: '/usr/bin' }, isFile: (p) => p === `/usr/bin/${provider}`, readText: () => '' },
        tynn: async () => ({ server: null, why: null }), genie: () => genie, codexFiles: () => [], places: [dir], restrict: async () => {} });
    if (!got.ok) throw new Error(got.reason);
    const { args } = parseCommandLine(got.command);
    return { args, set: args.filter((_a, i) => args[i - 1] === '-c') };
}

describe('the entry made for one window names it', () => {
    it('Claude Code: in the private file it is started with', async () => {
        const { args } = await opened('claude');
        const { mcpServers } = JSON.parse(readFileSync(args[args.indexOf('--mcp-config') + 1]!, 'utf8')) as { mcpServers: Record<string, { headers: Record<string, string> }> };
        expect(mcpServers['genie']?.headers).toEqual({ Authorization: 'Bearer ${GENIE_MCP_TOKEN}', 'Mcp-Param-Genie-Session': ID });
    });

    it('Codex: among the settings of this start', async () => {
        expect((await opened('codex')).set).toContain(`mcp_servers.genie.http_headers.Mcp-Param-Genie-Session=${ID}`);
    });

    it('CONTROL: with no server of Genie’s there is no entry to name it in', async () => {
        expect((await opened('codex', null)).set).toEqual([]);
    });

    it('it is the id Genie keeps for that window and its terminal has, a new one at each start', async () => {
        const seen: string[] = [], envs: Array<Readonly<Record<string, string>> | undefined> = [], agent = record('claude');
        let exit: (id: string, code: number) => void = () => {};
        const host = new TakeOverHost({ openWindow: () => {}, mcp: () => ({ mcpUrl: URL, token: 'synthetic-genie' }), terminals: {
            open: (o) => { envs.push(o.env); return { id: `term_${envs.length}`, pid: 1, shell: 'claude', scrollback: '' }; }, close: () => true, onData: () => () => {}, onExit: (on) => { exit = on; return () => {}; } } });
        const launchFor = async (_record: unknown, caller: string): Promise<TakeOverLaunch> => { seen.push(caller); return { ok: true, command: 'claude', ended: () => {} }; };
        const service = new TakeOverService({ host, find: () => agent, workspacePath: () => dir, launchFor, untrustedNow: () => false, onChange: () => {} });
        expect(await service.start(agent.id)).toMatchObject({ ok: true });
        exit('term_1', 0);
        expect(await service.start(agent.id)).toMatchObject({ ok: true });
        expect(envs.map((env) => env?.['GENIE_TERMINAL_ID'])).toEqual(seen);
        expect(new Set(seen).size).toBe(2);
        expect(seen.map((id) => host.callerFor(id)?.agentName ?? null), 'the first ended with its TUI').toEqual([null, 'atlas']);
    });

    it('genie-host hands it on', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/launchFor: \(record, caller, ownSettingsOnly\) => takeOverLaunch\(record, \{\s*caller,/);
    });
});

describe('the connection and the id a call passes', () => {
    const NAMES: Record<string, { agentId: string; agentName: string }> = { [ID]: { agentId: 'a', agentName: 'atlas' }, takeover_other: { agentId: 'b', agentName: 'beacon' }, 'session-atlas': { agentId: 'a', agentName: 'atlas' } };
    const resolve = (id: string) => NAMES[id] ?? null;
    async function called(terminalId: string | undefined, connection: string | undefined, times = 1) {
        const lines: string[] = [], taken: unknown[] = [];
        const tool: Registration = { definition: new ToolDefinition('lists', 'x', { type: 'object', properties: {} } as JsonObject, 'lists'), handler: async (args, context) => { const c = callerFrom(args, context.headers ?? {}, resolve); taken.push(typeof c === 'string' ? c : c.agentName); return { text: '', isError: false }; } };
        const [wrapped] = withCallerDisagreements([tool], resolve, (line) => { lines.push(line); });
        for (let i = 0; i < times; i += 1) await wrapped!.handler(terminalId === undefined ? {} : { terminalId }, { server: 'genie', tool: 'lists', headers: connection === undefined ? {} : { 'genie-session': connection } });
        return { lines, taken };
    }

    for (const connection of [ID, 'session-atlas']) it(`they disagree: the connection wins, and the log says so once (${connection})`, async () => {
        const { lines, taken } = await called('takeover_other', connection, 3);
        expect(taken).toEqual(['atlas', 'atlas', 'atlas']);
        expect(lines).toEqual(['mcp: lists was called on atlas’s connection with the terminal id of beacon; it is taken for atlas']);
    });

    it('an id Genie does not know is said too, and never written out', async () => {
        const { lines, taken } = await called('something-made-up', ID);
        expect(taken).toEqual(['atlas']);
        expect(lines).toEqual(['mcp: lists was called on atlas’s connection with the terminal id of nobody Genie knows; it is taken for atlas']);
    });

    it('CONTROL: the same agent by both, or no id at all: nothing to say', async () => {
        expect((await called(ID, 'session-atlas')).lines).toEqual([]);
        expect((await called(undefined, ID)).lines).toEqual([]);
    });

    it('CONTROL: a CLI the person started has only the id', async () => {
        expect(await called('takeover_other', undefined)).toEqual({ lines: [], taken: ['beacon'] });
    });

    it('genie-host’s server says it for every tool it answers', () => {
        expect(readFileSync('src/main/host-mcp.ts', 'utf8')).toMatch(/withCallerDisagreements\(servedAll, resolveCaller, ports\.log\)/);
    });
});
