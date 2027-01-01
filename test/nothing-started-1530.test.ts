import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { processEnded } from '../src/core/agent-view.js';
import { mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { LiveSession } from '../src/core/roster.js';
import { AgentSession, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import { openAgentThread, openDurableStore } from '../src/core/thread-store.js';

/**
 * NOTHING WAS STARTED, SO NOTHING ENDED (Tynn #1530). Where Windows cannot start Claude Code, the driver says so and ends the
 * small helper it starts programs with, which at that moment ends by itself. Whichever came first was told as the end of Claude
 * Code: once "exit code 127", once "ended by SIGTERM", for the same fault.
 */
// The first to open a thread store waits for all that it loads: 5 s on a machine that has just started. Nothing here is about time.
vi.setConfig({ testTimeout: 30_000 });
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const SAID = 'failed to spawn: failed to start the provider (216)';
const ENDS = [[127, null], [null, 'SIGTERM']] as const;

/** `found`: what the check of its program says, asked for as it ends. */
async function told(run: (events: DriverEvents) => void, found: string | null = null) {
    const dir = mkdtempSync(join(tmpdir(), 'genie-nothing-started-')); dirs.push(dir);
    let events: DriverEvents = {};
    const driverFactory: SessionDriverFactory = (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; };
    const agentId = mintAgentId(), store = openDurableStore(dir);
    const session: AgentSession = new AgentSession({ agentId, cwd: dir, store, driverFactory, processTree: noTree, onStartUnexplained: () => { if (found !== null) session.cliRuns('claude-code', found, false); } });
    session.start();
    run(events);
    await session.settled();
    const rows = (await openAgentThread(store, agentId).messages()).map((r) => r.message as { kind: string; message?: string });
    const live = { turnState: session.turnState, failure: { reason: session.failure, exit: session.exit } } as unknown as LiveSession;
    return { stream: rows.filter((m) => m.kind === 'notice').map((m) => m.message), ended: processEnded(live, [], [])?.exit };
}
const neverStarted = (events: DriverEvents) => events.onProtocolError?.(SAID, { recoverable: false, startFailure: { code: 'spawn_failed', noToolRan: true, reportedVersion: null } });

describe('a program that was never started', () => {
    it.each(ENDS)('says why and nothing of an end, whether its helper ended with %s or by %s', async (code, signal) => {
        expect(await told((events) => { neverStarted(events); events.onExit?.(code, signal); })).toEqual({ stream: [`The run failed: ${SAID}.`], ended: null });
    });

    it.each(ENDS)('found not to run by a check: one full stop, and nothing of an end (%s, %s)', async (code, signal) => {
        const words = 'Claude Code is installed but does not run: `claude --version` failed (216).';
        expect(await told((events) => { neverStarted(events); events.onExit?.(code, signal); }, words)).toEqual({ stream: [`The run failed: ${words}`], ended: null });
    });
});

describe('what stays as it was', () => {
    it.each([[127, null, 'exit code 127', 'exit 127'], [null, 'SIGTERM', 'ended by SIGTERM', 'signal SIGTERM']] as const)('CONTROL: one that did start says how it ended (%s, %s)', async (code, signal, inStream, inBlock) => {
        expect(await told((events) => { events.onProtocolError?.('transport closed'); events.onExit?.(code, signal); })).toEqual({ stream: [`The run failed: transport closed (${inStream}).`], ended: inBlock });
    });

    it('CONTROL: words like those, from a driver that does not say that nothing started, keep the end', async () => {
        expect(await told((events) => { events.onProtocolError?.('failed to spawn Codex (Error)'); events.onExit?.(1, null); })).toEqual({ stream: ['The run failed: failed to spawn Codex (Error) (exit code 1).'], ended: 'exit 1' });
    });
});
