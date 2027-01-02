import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { PREPARATION_FAILED } from '../src/core/claude-start-failure.js';
import { agentRecord, mintAgentId, type AgentPermissions } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { SessionDriver } from '../src/core/session.js';
import { McpPreparationError } from '../src/main/mcp-preparation-error.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * WHEN AN AGENT CANNOT START FOR A REASON GENIE DOES NOT KNOW, THE LOG NAMES THE KIND OF ERROR AND WHERE IT AROSE (Tynn #1836). The person
 * reads a fixed sentence, because the error's text can hold a key; before this, nothing was logged either, and only a special test run found
 * the cause. Each way a start can fail is driven here through the real session host.
 */
const KEY = ['sk', 'fake', 'never', 'in', 'a', 'log'].join('-');
const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
interface Fault { readonly step: string; readonly kind: string; readonly where: string }
type Options = Partial<ConstructorParameters<typeof SessionHost>[0]>;
let dir = '';
const hosts: SessionHost[] = [];
// A computer without the provider gives the known reason, "not installed". These are the starts where the program is there.
beforeEach(async () => { vi.stubEnv('GENIE2_CODEX_BINARY', process.execPath); vi.stubEnv('GENIE2_CLAUDE_BINARY', process.execPath); dir = await mkdtemp(join(tmpdir(), 'genie-told-1836-')); });
afterEach(async () => {
    vi.unstubAllEnvs();
    for (const host of hosts.splice(0)) { host.stopAll(); await host.settled(); }
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

const secret = (code?: string): Error => Object.assign(new TypeError(`the address http://me:${KEY}@192.0.2.1 was refused`), code ? { code } : {});
const driver = (over: Partial<SessionDriver> = {}): SessionDriver => ({ start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null, ...over });
const made = (make: () => SessionDriver): DriverFor => () => () => make();
function begin(options: Options, agent: { readonly provider: 'codex' | 'claude'; readonly permissions?: AgentPermissions } = { provider: 'codex' }) {
    const faults: Array<{ id: string; run: number | null; fault: Fault }> = [];
    const host = new SessionHost({ userData: dir, processTree: noTree, stopGraceMs: 0, driverFor: made(() => driver()), ...options,
        lifecycle: { spawned: () => {}, ended: () => {}, straggler: () => {}, startFault: (id: string, run: number | null, fault: Fault) => { faults.push({ id, run, fault }); } } } as ConstructorParameters<typeof SessionHost>[0]);
    hosts.push(host);
    const record = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', name: 'atlas', provider: agent.provider }), permissions: agent.permissions ?? 'all' };
    return { host, record, faults, go: () => host.start(record, dir) };
}
const failed = async (w: ReturnType<typeof begin>): Promise<string> => { await vi.waitFor(() => { expect(w.host.probe(w.record.id)?.failure).toBeTruthy(); }, { timeout: 10_000 }); return w.host.probe(w.record.id)!.failure!.reason; };
const HERE = /start-failure-told-1836\.test\.ts:\d+:\d+$/;

describe('a start that fails for a reason Genie does not know leaves one line', () => {
    const ready = async () => [];
    const WAYS: ReadonlyArray<readonly [string, Options, string]> = [
        ['connections', { prepareMcpServers: async () => { throw secret('ECONNREFUSED'); } }, 'TypeError/ECONNREFUSED'],
        ['driver', { prepareMcpServers: ready, driverFor: made(() => { throw secret(); }) }, 'TypeError'],
        ['launch', { prepareMcpServers: ready, driverFor: made(() => driver({ start: () => { throw secret('EINVAL'); } })) }, 'TypeError/EINVAL'],
        ['handshake', { prepareMcpServers: ready, driverFor: made(() => driver({ ready: Promise.reject(secret()) })) }, 'TypeError'],
    ];
    it.each(WAYS)('at the step "%s"', async (step, options, kind) => {
        const w = begin(options);
        expect(w.go()).toEqual({ ok: true });
        expect(await failed(w)).toBe(PREPARATION_FAILED);
        expect(w.faults).toEqual([{ id: w.record.id, run: expect.any(Number), fault: { step, kind, where: expect.stringMatching(HERE) } }]);
        expect(JSON.stringify(w.faults)).not.toContain(KEY);
    });

    const keyed: AccountRecord = { id: 'account_1', provider: 'claude', legacy: false, labelEdited: true, label: 'Work key', home: '/h', configDir: '/g/a', method: 'key', identity: { name: null, email: null, plan: null }, createdAt: '2026-12-28T00:00:00.000Z' };
    const broken = (): never => { throw secret(); };
    const BEFORE: ReadonlyArray<readonly [string, Options]> = [
        ['trust', { untrustedFilesFor: async () => broken() }],
        ['settings', { administratorsPolicy: async () => broken() }],
        ['plugins', { administratorsPolicy: async () => ({ override: null, shell: null }), pluginGuard: { missing: broken } as unknown as NonNullable<Options['pluginGuard']> }],
        ['key', { activeAccount: () => keyed, accountKey: async () => broken() }],
    ];
    it.each(BEFORE)('at the step "%s" of a Claude agent that asks first', async (step, options) => {
        const w = begin(options, { provider: 'claude', permissions: 'ask' });
        expect(w.go()).toEqual({ ok: true });
        expect(await failed(w)).toBe(PREPARATION_FAILED);
        expect(w.faults.map((f) => f.fault)).toEqual([{ step, kind: 'TypeError', where: expect.stringMatching(HERE) }]);
        expect(JSON.stringify(w.faults)).not.toContain(KEY);
    });

    it('with nothing to prepare, where the program is started at once; and the person reads what to do next', () => {
        const w = begin({ driverFor: made(() => driver({ start: () => { throw Object.assign(new Error('spawn EINVAL'), { code: 'EINVAL' }); } })) });
        expect(w.go()).toEqual({ ok: false, reason: expect.stringMatching(/^Genie could not start codex: spawn EINVAL\..* Start it again; if that fails too, Genie’s log of this time names the step\.$/) });
        expect(w.faults.map((f) => f.fault)).toEqual([{ step: 'launch', kind: 'Error/EINVAL', where: expect.stringMatching(HERE) }]);
    });

    it('before a run had begun', () => {
        const w = begin({ mcpServersFor: () => { throw secret(); } });
        expect(() => w.go()).toThrow(TypeError);
        expect(w.faults).toEqual([{ id: w.record.id, run: null, fault: { step: 'begin', kind: 'TypeError', where: expect.stringMatching(HERE) } }]);
        expect(JSON.stringify(w.faults)).not.toContain(KEY);
    });

    it('where the driver only says a sentence and ends', async () => {
        const w = begin({ driverFor: () => ({ events }) => driver({ start: () => { events.onProtocolError?.('failed to spawn Codex (ProcessTreeError)', { recoverable: false }); events.onExit?.(null, null); } }) });
        w.go();
        await vi.waitFor(() => { expect(w.faults.map((f) => f.fault)).toEqual([{ step: 'launch', kind: 'ProcessTreeError', where: 'the-provider' }]); });
    });

    // What Claude Code's driver says, in its own words and shape: the program ran and ended before its first answer, or never ran.
    it.each([
        ['ran and ended before its first answer', 'handshake', 'exit-code-1', 'Claude exited before permission-hook initialization completed', { code: 'initialize_failed', noToolRan: true }, 1],
        ['was never started', 'launch', 'not-said', 'failed to spawn: failed to start the provider (216)', { code: 'spawn_failed', noToolRan: true, reportedVersion: null }, 127],
    ] as const)('where the program %s', async (_what, step, kind, said, startFailure, code) => {
        const w = begin({ driverFor: () => ({ events }) => driver({ start: () => { events.onProtocolError?.(said, { recoverable: false, startFailure }); events.onExit?.(code, null); } }) }, { provider: 'claude' });
        w.go();
        await vi.waitFor(() => { expect(w.faults.map((f) => f.fault)).toEqual([{ step, kind, where: 'the-provider' }]); });
    });
    it('where Codex ran and its first answer was an error', async () => {
        const w = begin({ driverFor: () => ({ events }) => driver({ start: () => { events.onProtocolError?.('Codex app-server startup failed (RPC code -32600)', { recoverable: false }); events.onExit?.(1, null); } }) });
        w.go();
        await vi.waitFor(() => { expect(w.faults.map((f) => f.fault)).toEqual([{ step: 'handshake', kind: 'exit-code-1', where: 'the-provider' }]); });
    });
});

describe('CONTROL: a start whose reason Genie knows, and one that works, leave none', () => {
    it('a known reason reaches the person in its own words', async () => {
        const w = begin({ prepareMcpServers: async () => { throw new McpPreparationError('offline'); } });
        w.go();
        expect(await failed(w)).toContain('Tynn could not be reached.');
        expect(w.faults).toEqual([]);
    });
    it('a stop while it is prepared is no failure', async () => {
        let end!: (e: Error) => void;
        const w = begin({ prepareMcpServers: () => new Promise((_yes, no) => { end = no; }) });
        w.go(); await vi.waitFor(() => { expect(end).toBeDefined(); });
        w.host.stop(w.record.id, { graceful: false }); end(secret());
        await w.host.ended(w.record.id);
        expect(w.faults).toEqual([]);
    });
    it('a start that works', async () => {
        const w = begin({ prepareMcpServers: async () => [] });
        expect(w.go()).toEqual({ ok: true });
        await vi.waitFor(() => { expect(w.host.probe(w.record.id)?.running).toBe(true); });
        expect(w.faults).toEqual([]);
    });
});

it('genie-host writes it to lifecycle.log, whose last lines a crash record carries', () => {
    const code = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    expect(code).toContain('startFault: (agentId, run, fault) => { lifecycleLog(startFaultLine(agentId, run, fault)); },');
});
