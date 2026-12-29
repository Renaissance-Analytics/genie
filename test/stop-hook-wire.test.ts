import { execFile } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { SETTINGS } from '../src/core/settings.js';
import { genieToolDeps } from '../src/main/genie-tool-deps.js';
import { allGenieTools } from '../src/main/mcp-registrations.js';
import { genieMcpServer, type GenieMcpServer } from '../src/main/mcp-server.js';
import { withActionSignal } from '../src/main/mcp-signal.js';
import type { Caller } from '../src/main/mcp-tools.js';
import { configSyncTargets } from '../src/main/config-sync-targets.js';

/**
 * THE imDone STOP HOOK, RUN EXACTLY AS CONFIG SYNC WRITES IT, IS ANSWERED BY GENIE'S SERVER (genie#869). The hook is a
 * one-shot request with no `initialize` first (a stateless request), its output thrown away, so if the server refuses it
 * nobody ever knows. This runs the hook in the shell Claude Code runs it in, against the real server: it must arrive, as a reply.
 */

const term: Caller = { agentId: 'claude:builder' as Caller['agentId'], agentName: 'builder', workspaceId: 'ws_1', workspacePath: '/w' };
const never = (() => { throw new Error('not exercised'); }) as never;
const WINDOW = 'takeover_7';
let server: GenieMcpServer | null = null;
const dirs: string[] = [];
afterEach(async () => { await server?.stop(); server = null; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

interface Hook { type: string; command: string; shell?: string }
/** The hook as it stands in .claude/settings.local.json. */
async function written(url: string, token: string, platform: NodeJS.Platform): Promise<Hook> {
    const files = new Map<string, string>();
    const fs = { read: async (p: string) => files.get(p) ?? null, write: async (p: string, t: string) => { files.set(p, t); } };
    const hooks = configSyncTargets({ workspacePath: '/w', fs, platform, flags: { mcp_sync_claude: false, mcp_sync_cursor: false, mcp_sync_codex: false, mcp_sync_hooks: true } }).find((t) => t.id === 'hooks')!;
    await hooks.write({ GENIE_MCP_URL: url, GENIE_MCP_TOKEN: token });
    return (JSON.parse([...files.values()][0]!) as { hooks: { Stop: Array<{ hooks: Hook[] }> } }).hooks.Stop[0]!.hooks[0]!;
}

/** As Claude Code runs it: `sh -c`, or PowerShell where the hook says so. */
const run = (hook: Hook, env: Record<string, string>) => {
    const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GENIE_')));
    const [file, args] = hook.shell === 'powershell' ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', hook.command]] as const : ['sh', ['-c', hook.command]] as const;
    return promisify(execFile)(file, args, { env: { ...base, ...env }, encoding: 'utf8' });
};

/** `done`: what Genie is told of the agent, and each finish it writes down. */
async function serve(done: string[]): Promise<{ url: string; token: string }> {
    const resolveCaller = (id: string) => (id === WINDOW ? term : null);
    server = genieMcpServer({
        port: 0,
        registrations: withActionSignal(allGenieTools(genieToolDeps({
            inbox: never, knowledge: never, settings: never, approve: never, roster: () => [],
            attention: { imDone: async (input: { agentId: string }) => { done.push(`${input.agentId} finished`); return { ok: true, handoff: { saved: false, reason: 'none given' }, checklist: [] }; } } as never,
            resolveCaller,
            userActive: () => true, glow: () => false, thumbsUp: never, openFile: never, terminals: never,
            plugins: { tools: () => [], guard: () => null, run: never },
        })), resolveCaller, (agentId, kind) => { done.push(`${agentId} ${kind}`); }),
    });
    return server.start();
}

describe('the generated Stop hook', () => {
    it('tells Genie of one reply for the window it runs in, and says nothing', async () => {
        const done: string[] = [], { url, token } = await serve(done);
        const said = await run(await written(url, token, process.platform), { GENIE_MCP_URL: url, GENIE_MCP_TOKEN: token, GENIE_TERMINAL_ID: WINDOW });
        expect(done).toEqual(['claude:builder replied']);
        expect({ out: said.stdout, err: said.stderr }).toEqual({ out: '', err: '' });
    }, 60_000);

    it('asks nothing and says nothing where there is no window of Genie’s', async () => {
        const done: string[] = [], { url, token } = await serve(done);
        const said = await run(await written(url, token, process.platform), {});
        expect(done).toEqual([]);
        expect({ out: said.stdout, err: said.stderr }).toEqual({ out: '', err: '' });
    }, 60_000);

    it.each(['linux', 'darwin', 'win32'] as const)('is the same text for every window and every start: %s', async (platform) => {
        const hook = await written('http://127.0.0.1:4100/mcp', 'tok-0123456789', platform);
        expect(hook.command).not.toContain('tok-0123456789');
        expect(hook.command).toContain('GENIE_MCP_TOKEN');
        expect(hook.command).toContain('GENIE_TERMINAL_ID');
        expect(hook.shell).toBe(platform === 'win32' ? 'powershell' : undefined);
    });

    it.skipIf(process.platform === 'win32')('gives the program it starts its two values on its input', async () => {
        const bin = mkdtempSync(join(tmpdir(), 'genie2-stop-hook-')), said = join(bin, 'said.txt');
        dirs.push(bin);
        writeFileSync(join(bin, 'curl'), '#!/bin/sh\n{ echo "ARGS $*"; echo INPUT; cat; } > "$SAID"\n'); chmodSync(join(bin, 'curl'), 0o755);
        await run(await written('http://127.0.0.1:4100/mcp', 'tok-0123456789', process.platform), { PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}`, SAID: said, GENIE_MCP_TOKEN: 'tok-0123456789', GENIE_TERMINAL_ID: WINDOW });
        const [args, input] = readFileSync(said, 'utf8').split('INPUT\n');
        expect(args).toContain('http://127.0.0.1:4100/mcp');
        expect(args).not.toContain('tok-0123456789');
        expect(args).not.toContain(WINDOW);
        expect(input).toContain('tok-0123456789');
        expect(input).toContain(WINDOW);
    });

    it('is called what it is in Settings: a turn’s end told to Genie, no handoff', () => {
        const row = SETTINGS.find((s) => s.key === 'mcp_sync_hooks');
        expect(`${row?.label} ${row?.description}`).toMatch(/ends a turn/);
        expect(`${row?.label} ${row?.description}`).not.toMatch(/handoff|imDone|Seed/);
    });
});
