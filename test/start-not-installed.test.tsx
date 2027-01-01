import { readFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { headerActions } from '../src/core/agent-view.js';
import { chatContext } from '../src/core/chat-view.js';
import { cliNotInstalled, LAUNCH_FAILED, PREPARATION_FAILED } from '../src/core/claude-start-failure.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { mcpPreparationMessage } from '../src/main/mcp-preparation-error.js';
import { SessionHost } from '../src/main/session-host.js';
import { StartFailureCard } from '../src/renderer/components/StartFailureCard.js';
import type { FeatureData } from '../src/renderer/features.js';
import { fixStart, phoneStartFixes, type PhoneBridge, type StartFixActions } from '../src/renderer/start-fix.js';

/**
 * START PRESSED WITH NO CLI. The person read "The agent could not prepare its private MCP connection" (Windows) or
 * "failed to spawn: failed to start the provider (ENOENT)" (Linux): neither says that Claude Code is not installed, and
 * neither offers to install it. Driven here with the real session host and prism-acp's real drivers, on a machine whose PATH
 * and home have no CLI.
 */
const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const KEPT = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'PNPM_HOME', 'SCOOP', 'GENIE2_CLAUDE_BINARY', 'GENIE2_CODEX_BINARY'] as const;
let dir: string;
let before: Array<readonly [string, string | undefined]>;
const hosts: SessionHost[] = [];
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-start-none-'));
    for (const name of ['bin', 'home', 'work']) await mkdir(join(dir, name));
    before = KEPT.map((name) => [name, process.env[name]] as const);
    for (const name of KEPT) delete process.env[name];
    process.env['PATH'] = join(dir, 'bin');
    for (const name of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA']) process.env[name] = join(dir, 'home');
});
afterEach(async () => {
    for (const host of hosts.splice(0)) { host.stopAll(); await host.settled(); }
    for (const name of KEPT) delete process.env[name];
    for (const [name, value] of before) if (value !== undefined) process.env[name] = value;
    await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
});

/** Start one agent as Genie does, its connections prepared first, and answer what its session says once it has failed. */
async function start(provider: 'claude' | 'codex', prepare: () => Promise<readonly []> = async () => []) {
    const host = new SessionHost({ userData: dir, processTree: noTree, stopGraceMs: 0, prepareMcpServers: prepare });
    hosts.push(host);
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider, name: 'atlas' });
    /** Each reason the person is told while it fails, in order: what an alert says is the first. */
    const told: string[] = [];
    host.subscribe((id) => { const reason = host.probe(id)?.failure?.reason; if (reason !== undefined && told.at(-1) !== reason) told.push(reason); });
    expect(host.start(record, join(dir, 'work'))).toEqual({ ok: true });
    await vi.waitFor(() => { expect(host.probe(record.id)?.failure).toBeTruthy(); }, { timeout: 20_000, interval: 50 });
    // How it ended is told a moment after why; the card is the same then.
    await vi.waitFor(() => { expect(host.probe(record.id)?.running).toBe(false); }, { timeout: 20_000, interval: 50 });
    return { host, record, told };
}
const started = async (...args: Parameters<typeof start>) => { const { host, record } = await start(...args); return host.probe(record.id)!.failure!; };

/** A file where the CLI's own would be. It is only looked for here, never run. */
async function installed(provider: 'claude' | 'codex') {
    const file = join(dir, 'bin', process.platform === 'win32' ? `${provider}.exe` : provider);
    await writeFile(file, '#!/no/such/interpreter\n');
    await chmod(file, 0o755);
}

describe('an agent started where its CLI is not installed', () => {
    for (const [provider, name, tool] of [['claude', 'Claude Code', 'claude-code'], ['codex', 'Codex', 'codex']] as const) {
        it(`${provider}: says ${name} is not installed, with what installs it`, async () => {
            const failure = await started(provider);
            expect(failure.reason).toBe(`${name} is not installed on this computer, so the agent did not start.`);
            expect(failure.start).toEqual({ cause: 'unknown', words: failure.reason, said: [], ended: null, install: tool });
        }, 45_000);
    }

    it('another failure of the preparation keeps its own words, though the CLI is not there either', async () => {
        const { McpPreparationError } = await import('../src/main/mcp-preparation-error.js');
        const failure = await started('claude', async () => { throw new McpPreparationError('inactive'); });
        expect(failure.reason).toContain('This agent’s Tynn key on this computer no longer works.');
        expect(failure.start).toBeUndefined();
    }, 45_000);

    it.skipIf(process.platform === 'win32')('CONTROL: a CLI that is there and cannot be started is never called not installed', async () => {
        const file = join(dir, 'bin', 'claude');
        await writeFile(file, '#!/no/such/interpreter\n');
        await chmod(file, 0o755);
        const failure = await started('claude');
        expect(failure.reason).not.toContain('not installed');
        expect(failure.start?.install).toBeUndefined();
    }, 45_000);
});

describe('once the CLI is there', () => {
    for (const [provider, name] of [['claude', 'Claude Code'], ['codex', 'Codex']] as const) {
        it(`${provider}: the agent no longer says ${name} is not installed, offers Start, and is not started`, async () => {
            const { host, record } = await start(provider);
            // Looked for and still not there: it goes on saying so.
            host.cliMeasured(provider);
            expect(host.probe(record.id)?.failure?.start).toEqual(cliNotInstalled(provider === 'claude' ? 'claude-code' : 'codex'));
            await installed(provider);
            // The other provider's look says nothing of this one.
            host.cliMeasured(provider === 'claude' ? 'codex' : 'claude');
            expect(host.probe(record.id)?.failure).not.toBeNull();
            host.cliMeasured(provider);
            const now = host.probe(record.id)!;
            expect([now.failure, now.turnState, now.running]).toEqual([null, 'stopped', false]);
            expect(headerActions(now, 'declared')).toMatchObject({ start: true, restart: false });
            expect(chatContext({ agent: { id: record.id, name: 'atlas', provider, fidelity: 'declared' }, session: now, rows: [] }).text).not.toMatch(/Broken|not installed/);
        }, 45_000);
    }

    it('CONTROL: a start that failed for another reason keeps its own words', async () => {
        await installed('claude');
        const { McpPreparationError } = await import('../src/main/mcp-preparation-error.js');
        const { host, record } = await start('claude', async () => { throw new McpPreparationError('inactive'); });
        host.cliMeasured('claude');
        expect(host.probe(record.id)?.failure?.reason).toContain('This agent’s Tynn key on this computer no longer works.');
    }, 45_000);

    it('genie-host says so after every measurement of a CLI: a check for updates, an install, the page and a start', () => {
        const src = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(src).toMatch(/new ProviderHealthBook\(async \(provider, own, signal\) => \{[^}]*await cliReadings\.run\(provider, measure, readingFolder\(accounts\.activeFor\(provider\)\)\);[^}]*signal\?\.throwIfAborted\(\);[^}]*hostForNotes\?\.cliMeasured\(provider\);[^}]*return health;/);
    });
});

describe('what an alert says of it', () => {
    it('the first reason told is the card\'s own, never that no reason was given', async () => {
        const { told } = await start('claude');
        expect(told).toEqual(['Claude Code is not installed on this computer, so the agent did not start.']);
    }, 45_000);
});

describe('which failures are looked at', () => {
    it('the ones that say the program could not be started, on either system', () => {
        for (const said of ['failed to spawn: failed to start the provider (ENOENT)', 'failed to spawn Codex (ProcessTreeError)', 'Codex app-server startup failed (Error)', PREPARATION_FAILED]) expect(LAUNCH_FAILED.test(said), said).toBe(true);
        for (const said of ['overloaded', 'Claude Code quit as it started.', 'The turn failed to spawn anything']) expect(LAUNCH_FAILED.test(said), said).toBe(false);
    });

    it('an error of the preparation is still never repeated', () => {
        expect(mcpPreparationMessage(new Error('synthetic-sensitive-error'))).toBe(PREPARATION_FAILED);
    });
});

describe('its card', () => {
    for (const [tool, label] of [['claude-code', 'Install Claude Code'], ['codex', 'Install Codex']] as const) {
        it(`${tool}: one button, "${label}"; none in a window that may not act`, () => {
            const card = renderToStaticMarkup(<StartFailureCard failure={cliNotInstalled(tool)} onFix={async () => ({ ok: true })} />);
            expect(card.match(/<button/g)).toHaveLength(1);
            expect(card).toContain(`data-start-fix="install-${tool}"`);
            expect(card).toContain(label);
            expect(card).toContain('is not installed on this computer');
            expect(renderToStaticMarkup(<StartFailureCard failure={cliNotInstalled(tool)} />)).not.toContain('<button');
        });
    }
});

describe('what its button does', () => {
    const actions = (refusals: readonly object[] = []) => {
        const did: string[] = [];
        const answer = async (word: string) => { did.push(word); return { ok: true as const }; };
        const a: StartFixActions = {
            restart: (id) => answer(`restart ${id}`), fresh: (id) => answer(`fresh ${id}`), signIn: (id) => answer(`sign in ${id}`),
            repair: async () => ({ ok: true, done: true, put: null }), switchOff: async () => ({ ok: true, done: true, off: [] }),
            act: async (action) => { did.push(JSON.stringify(action)); return { toolchain: { refusals } } as unknown as FeatureData; },
        };
        return { did, a };
    };

    for (const tool of ['claude-code', 'codex'] as const) {
        it(`${tool}: installs it as the Toolchain page does, then starts the agent`, async () => {
            const { did, a } = actions();
            expect(await fixStart('a1', `install-${tool}`, a)).toEqual({ ok: true });
            expect(did).toEqual([`{"kind":"toolchain.install","tool":"${tool}","consent":true}`, 'restart a1']);
        });
    }

    it('an install that fails says why, and starts nothing', async () => {
        const { did, a } = actions([{ tool: 'claude-code', reason: 'The download failed.' }]);
        expect(await fixStart('a1', 'install-claude-code', a)).toEqual({ ok: false, reason: 'The download failed.' });
        expect(did).toHaveLength(1);
    });

    it('from a phone: installed on the machine Genie runs on', async () => {
        const did: string[] = [];
        const bridge: PhoneBridge = {
            agents: { restart: async (id, kind) => { did.push(`${kind} ${id}`); return { ok: true }; }, repairClaudeConfig: async () => ({ ok: true, done: true, put: null }), switchOffCodexEntry: async (id) => { did.push(`switch off ${id}`); return { ok: true, done: true, off: [] }; } },
            features: { act: async (action) => { did.push(action.kind); return { toolchain: { refusals: [] } } as unknown as FeatureData; } },
        };
        expect(await fixStart('a1', 'install-codex', phoneStartFixes(bridge, 'studio'))).toEqual({ ok: true });
        expect(did).toEqual(['toolchain.install', 'graceful a1']);
    });
});
