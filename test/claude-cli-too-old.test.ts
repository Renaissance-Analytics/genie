import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeDriver } from '@particle-academy/prism-acp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { CLAUDE_CLI_MINIMUM } from '../src/core/claude-cli-version.js';
import { startFixOf } from '../src/core/claude-start-failure.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { AgentSession, type SessionDriverFactory } from '../src/core/session.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';
import { claudeOptionsFor, driverEvents } from '../src/main/session-host.js';
import { fakeClaude, type FakeClaude } from './helpers/fake-claude-cli.js';

/**
 * AN OLD CLAUDE CODE IS UPDATED WITH ONE CLICK (prism-acp 0.51.0). An agent whose tool setting asks needs Claude Code 2.1.310 or later:
 * the driver reads the version from the `initialize` handshake, ends the session when it is older or missing, and says so in a field of
 * its own. The person reads which version Genie needs and which it found, on the card with the button Update Claude Code (Tynn #1218).
 *
 * Driven end to end: Genie's own Claude options (`claudeOptionsFor`) and event wiring (`driverEvents`), prism-acp's REAL
 * ClaudeDriver, and a stand-in CLI that reports the version under test.
 */
const dirs: string[] = [];
const fakes: FakeClaude[] = [];
afterAll(() => {
    for (const f of fakes) f.cleanup();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

function agentOn(version: string) {
    const dir = mkdtempSync(join(tmpdir(), 'genie-old-cli-'));
    dirs.push(dir);
    const cli = fakeClaude({ version });
    fakes.push(cli);
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' });
    const driverFactory: SessionDriverFactory = (options) =>
        new ClaudeDriver({ ...claudeOptionsFor(record, dir, null), binary: process.execPath, binaryArgs: [cli.script] }, driverEvents(options.events));
    const store = openDurableStore(dir);
    const session = new AgentSession({ agentId: record.id, cwd: dir, store, driverFactory, processTree: noProcessTree });
    return { session, store, id: record.id };
}

describe('a Claude Code older than the minimum', () => {
    it.each(['2.1.200', '2.1.309'])('%s: the agent does not start, and the card says both versions and has the button', async (version) => {
        const { session, store, id } = agentOn(version);
        session.start();
        session.prompt('hello');
        await vi.waitFor(() => { expect(session.exit).not.toBeNull(); }, { timeout: 20_000, interval: 50 });
        await session.settled();

        const WORDS = `Genie needs version ${CLAUDE_CLI_MINIMUM} or later of Claude Code and found ${version}, so the agent did not start.`;
        expect(session.turnState).toBe('failed');
        expect(session.failure).toBe(WORDS);
        expect(session.startFailure).toEqual({ cause: 'too-old', words: WORDS, said: [], ended: null });
        expect(startFixOf(session.startFailure!)).toMatchObject({ fix: 'update', label: 'Update Claude Code' });
        // And the chat: the failed run's error notice carries the same words, and never the driver's.
        const notices = (await openAgentThread(store, id).messages())
            .map((r) => r.message as { kind: string; level?: string; message?: string })
            .filter((m) => m.kind === 'notice' && m.level === 'error').map((n) => n.message).join(' ');
        expect(notices).toContain(WORDS);
        expect(notices).not.toContain('permission prompts');
    }, 30_000);

    it('CONTROL: Claude Code 2.1.310 (the owner’s) runs the turn — no failure, nothing about updating', async () => {
        const { session } = agentOn('2.1.310');
        session.start();
        session.prompt('hello');
        await vi.waitFor(() => { expect(session.lastTurnEnd).toBe('replied'); }, { timeout: 20_000, interval: 50 });
        expect(session.failure).toBeNull();
        expect(session.turnState).not.toBe('failed');
        await session.stop('SIGTERM', { graceMs: 2_000 });
    }, 30_000);
});
