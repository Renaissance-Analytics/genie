import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeDriver } from '@particle-academy/prism-acp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { AgentSession, type PermissionRequestLike, type SessionDriverFactory } from '../src/core/session.js';
import { openDurableStore } from '../src/core/thread-store.js';
import { claudeOptionsFor, driverEvents } from '../src/main/session-host.js';
import { fakeClaude, type FakeClaude } from './helpers/fake-claude-cli.js';

/**
 * CLAUDE CODE ASKS THE RUNNING GENIE ABOUT A CALL (genie#1235): the question and its answer travel on the CLI's own input and output,
 * and no second Genie is launched.
 *
 * MEASURED with prism-acp's real driver and a stand-in Claude Code that asks as Claude Code does. Its answer must be Genie's own
 * per-call decision.
 */
const dirs: string[] = [];
const fakes: FakeClaude[] = [];
afterAll(() => {
    for (const f of fakes) f.cleanup();
    for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

/** One Claude agent, as Genie starts it; runs one turn with one Bash call. */
async function oneTurn(decision: 'allow' | 'deny') {
    const dir = mkdtempSync(join(tmpdir(), 'genie-hook-'));
    dirs.push(dir);
    const cli = fakeClaude({ version: '2.1.310', call: true });
    fakes.push(cli);
    const asked: PermissionRequestLike[] = [];
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' });
    const driverFactory: SessionDriverFactory = (options) =>
        new ClaudeDriver({ ...claudeOptionsFor(record, dir, null), binary: process.execPath, binaryArgs: [cli.script] }, driverEvents(options.events));
    const session = new AgentSession({
        agentId: record.id, cwd: dir, store: openDurableStore(dir), driverFactory, processTree: noProcessTree,
        permissionDecision: (request) => { asked.push(request); return decision; },
    });
    session.start();
    session.prompt('run echo hi');
    await vi.waitFor(() => { expect(session.lastTurnEnd).not.toBeNull(); }, { timeout: 25_000, interval: 50 });
    await session.stop('SIGTERM', { graceMs: 2_000 });
    return { cli, asked };
}

describe('Claude Code asks the running Genie about a call', () => {
    it('the tools Genie has it ask about', () => {
        const record = agentRecord({ id: mintAgentId(), workspaceId: 'w', provider: 'claude', name: 'moic' });
        expect(claudeOptionsFor(record, '/w', null).permissionPrompts).toEqual({ tools: ['Bash', 'PowerShell', 'Monitor', 'Skill', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'ScheduleWakeup', 'CronCreate'] });
    });

    it('Genie’s running session is asked, and its ALLOW lets the call run', async () => {
        const { cli, asked } = await oneTurn('allow');
        expect(asked).toHaveLength(1);
        expect(JSON.stringify(asked[0])).toContain('echo hi');
        expect(cli.answers()).toEqual({ callback: 'ask', second: 'allow' });
        // Control: these are the arguments of the launch.
        expect(cli.args()).toContain('--permission-prompt-tool');
        expect(cli.args().join(' ')).not.toMatch(/PreToolUse|approve|"hooks"/);
        expect(cli.args()).not.toContain(process.execPath);
    }, 40_000);

    it('Genie’s DENY blocks the call', async () => {
        const { cli, asked } = await oneTurn('deny');
        expect(asked).toHaveLength(1);
        expect(cli.answers()).toEqual({ callback: 'deny', second: null });
    }, 40_000);
});

describe('Electron honours ELECTRON_RUN_AS_NODE in Genie’s build', () => {
    it('the RunAsNode fuse is not turned off (that would make Genie.exe ignore it and start Genie again)', () => {
        const builder = readFileSync(new URL('../electron-builder.yml', import.meta.url), 'utf8');
        const pkg = readFileSync(new URL('../package.json', import.meta.url), 'utf8');
        // POSITIVE CONTROL for the read: the files are the real ones.
        expect(builder).toMatch(/appId:/);
        expect(pkg).toMatch(/"name": "genie"/);
        expect(builder).not.toMatch(/runAsNode\s*:\s*false/i);
        expect(pkg).not.toMatch(/runAsNode"?\s*:\s*false/i);
        expect(builder).not.toMatch(/RunAsNode\]?\s*:\s*false/);
    });
});
