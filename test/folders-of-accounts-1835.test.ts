import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const { listening } = vi.hoisted(() => ({ listening: [] as Record<string, unknown>[] }));
vi.mock('@particle-academy/prism-acp', async (original) => ({
    ...(await original<object>()),
    ClaudeDriver: class { constructor(_options: unknown, events: Record<string, unknown>) { listening.push(events); } },
}));
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { realDriverFor, SessionHost, type DriverFor } from '../src/main/session-host.js';
import { ShellLinesGate } from '../src/core/shell-lines.js';
import type { ProcessTree } from '../src/core/process-tree.js';

/*
 * WHAT A SESSION STARTS, ON WHICHEVER ACCOUNT IT RUNS (Tynn #1835): an agent's own write is looked up in the folder of every account of
 * this Genie, Claude's and Codex's, as a file that Genie saves is.
 */
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
let dir = '';
const ws = () => join(dir, 'ws'), second = () => join(dir, 'second-account');
beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'genie-1835-homes-'));
    listening.length = 0;
    mkdirSync(ws()); mkdirSync(second());
});
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const agent = () => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'docs', provider: 'claude', name: 'kai' }), permissions: 'edits' as const });
const OPTIONS = [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Deny', kind: 'reject_once' }];

const ACCOUNTS = {
    codex: ['config.toml', 'notify = ["node", "tools/told.js"]\n'],
    claude: ['settings.json', JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'node tools/told.js' }] }] } })],
} as const;

it.each(['codex', 'claude'] as const)('its write to what the second %s account\'s settings name follows its setting; one to another file goes', async (provider) => {
    writeFileSync(join(second(), ACCOUNTS[provider][0]), ACCOUNTS[provider][1]);
    const asked: string[] = [], homes = { claude: [] as string[], codex: [] as string[] };
    const gate = new ShellLinesGate({ setting: () => ({ answer: 'deny' }) });
    gate.attach(async () => {});
    realDriverFor(agent(), ws(), null, { agentHomes: () => homes } as never)!({ shellLines: gate, events: { onRequestPermission: async (r: { toolCall: { title: string } }) => { asked.push(r.toolCall.title); return { outcome: 'selected', optionId: 'no' }; } } } as never);
    gate.up();
    const write = (path: string) => (listening.at(-1)!['onRequestPermission'] as (r: unknown) => Promise<unknown>)({ toolCall: { toolCallId: 'c', title: `Write: ${path}`, rawInput: { file_path: join(ws(), path), content: 'x' } }, options: OPTIONS });
    expect(await write('tools/told.js')).toMatchObject({ optionId: 'yes' });
    // The account is added while the agent runs.
    homes[provider].push(second());
    expect(await write('tools/told.js')).toMatchObject({ optionId: 'no' });
    expect(asked).toHaveLength(1);
    expect(await write('tools/other.js')).toMatchObject({ optionId: 'yes' });
});

it('each session is started with them', async () => {
    const given: unknown[] = [], agentHomes = () => ({ claude: [], codex: [second()] });
    const driverFor: DriverFor = (_record, _cwd, _resume, extras) => { given.push(extras?.agentHomes); return null; };
    const host = new SessionHost({ userData: dir, driverFor, processTree: noProcessTree, agentHomes });
    host.start(agent(), ws());
    await vi.waitFor(() => { expect(given).toEqual([agentHomes]); });
});
