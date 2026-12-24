import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeDriver } from '@particle-academy/prism-acp';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { alertAgents, alertsBetween, type Alert, type AlertSnapshot } from '../src/core/alert-diff.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { agentRowFor, type LiveSession } from '../src/core/roster.js';
import { AgentSession, START_REASON_MS, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import { openDurableStore } from '../src/core/thread-store.js';
import { claudeOptionsFor, driverEvents, startReasonOf } from '../src/main/session-host.js';

/**
 * THE NOTICE SAYS WHAT THE CARD SAYS (the follow-up of Tynn #1226): "Broken: Claude Code quit as it started." stood at the bottom of the
 * Dashboard while the row, the chat and the card named the reason. The driver reports the end first, and what Claude Code wrote is
 * known a moment later, when its process is gone: the notice waits for that, and no longer than START_REASON_MS.
 */
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const QUIT = 'Claude Code quit as it started.', DRIVER = 'Claude exited before restricted initialization completed';
const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

/** An agent whose every change makes a row, as the host's snapshots do, and the alerts between them. */
function agent(driverOf: (dir: string, record: ReturnType<typeof agentRecord>) => SessionDriverFactory, timers?: Array<{ ms: number; fire: () => void }>) {
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'genie-notice-'))); dirs.push(dir);
    const record = agentRecord({ id: mintAgentId(), workspaceId: 'shop', provider: 'claude', name: 'atlas' });
    const rows: AgentRow[] = [], alerts: Alert[] = [];
    let last: AlertSnapshot = { deckItems: [], agents: [] };
    const look = () => {
        const failure = session.turnState === 'failed' ? { reason: session.failure ?? '', fixes: ['Restart'], exit: session.exit, ...startReasonOf(session) } : null;
        rows.push(agentRowFor(record, { running: session.running, turnState: session.turnState, pendingApproval: null, failure } as unknown as LiveSession, () => 0));
        const next = { deckItems: [], agents: alertAgents(rows.slice(-1)) };
        alerts.push(...alertsBetween(last, next)); last = next;
    };
    const session: AgentSession = new AgentSession({ agentId: record.id, cwd: dir, store: openDurableStore(dir), driverFactory: driverOf(dir, record), processTree: noTree, onStateChange: () => look(),
        ...(timers ? { retryLater: (ms: number, fire: () => void) => { const t = { ms, fire }; timers.push(t); return () => { timers.splice(timers.indexOf(t), 1); }; } } : {}) });
    return { session, rows, alerts };
}
/** Through prism-acp's real driver, with a stand-in Claude Code that writes `lines` and ends. */
const real = (lines: readonly string[]) => agent((dir, record) => {
    const script = join(dir, 'claude.cjs');
    writeFileSync(script, `process.stderr.write(${JSON.stringify(lines.map((l) => `${l}\n`).join(''))}, () => process.exit(1));\n`);
    return (options) => new ClaudeDriver({ ...claudeOptionsFor(record, dir, null), binary: process.execPath, binaryArgs: [script] }, driverEvents(options.events));
});

describe('an agent whose Claude Code quits as it starts', () => {
    it.each([
        ['a reason Genie knows', ['Error: Invalid MCP configuration:', 'mcpServers.genie: Does not adhere to MCP server configuration schema'], 'This Claude Code is too old for an MCP server this agent uses, so it did not start.'],
        ['nothing said', [], 'Claude Code quit as it started and gave no reason.'],
        ['words Genie does not know', ['something else'], QUIT],
    ])('%s: one notice, with the sentence of the card', async (_name, lines, words) => {
        const { session, rows, alerts } = real(lines);
        session.start();
        await vi.waitFor(() => { expect(session.exit).not.toBeNull(); }, { timeout: 20_000, interval: 50 });
        await session.settled();
        expect(rows.some((r) => r.state === 'broken' && r.reason === QUIT && r.reasonComing === true), 'CONTROL: there was a moment before the reason').toBe(true);
        expect(session.startFailure?.words).toBe(words);
        expect(rows.at(-1)).not.toHaveProperty('reasonComing');
        expect(alerts.map((a) => [a.kind, a.detail])).toEqual([['broken', words]]);
    }, 30_000);

    it('its process does not go: the notice comes all the same, with what is known', async () => {
        const timers: Array<{ ms: number; fire: () => void }> = [];
        let events!: DriverEvents;
        const driver = { start: () => {}, stop: () => {}, processId: null, alive: true } as unknown as ReturnType<SessionDriverFactory>;
        const { session, alerts } = agent(() => (options) => { events = options.events; return driver; }, timers);
        session.start();
        events.onProtocolError!(DRIVER);
        expect(alerts).toEqual([]);
        const wait = timers.filter((t) => t.ms === START_REASON_MS);
        expect(wait).toHaveLength(1);
        wait[0]!.fire();
        expect(alerts.map((a) => a.detail)).toEqual([QUIT]);
        // And once it does go, that is no second one.
        events.onExit!(1, null);
        expect(alerts).toHaveLength(1);
        expect(session.failure).toBe('Claude Code quit as it started and gave no reason.');
    });

    it('its process goes: nothing waits any more, so nothing is said or drawn again later', () => {
        const timers: Array<{ ms: number; fire: () => void }> = [];
        let events!: DriverEvents;
        const { session, alerts } = agent(() => (options) => { events = options.events; return { start: () => {}, stop: () => {}, processId: null, alive: true } as unknown as ReturnType<SessionDriverFactory>; }, timers);
        const waits = () => timers.filter((t) => t.ms === START_REASON_MS).length;
        session.start();
        events.onProtocolError!(DRIVER);
        expect([waits(), session.startReasonComing]).toEqual([1, true]);
        events.onExit!(1, null);
        expect([waits(), session.startReasonComing]).toEqual([0, false]);
        expect(alerts.map((a) => a.detail)).toEqual(['Claude Code quit as it started and gave no reason.']);
    });

    it('any other failure is told at once', () => {
        const timers: Array<{ ms: number; fire: () => void }> = [];
        let events!: DriverEvents;
        const { session, alerts } = agent(() => (options) => { events = options.events; return { start: () => {}, stop: () => {}, processId: null, alive: true } as unknown as ReturnType<SessionDriverFactory>; }, timers);
        session.start();
        events.onProtocolError!('the connection was refused');
        expect(alerts.map((a) => a.detail)).toEqual([session.failure]);
        expect(timers.filter((t) => t.ms === START_REASON_MS)).toEqual([]);
    });
});

describe('between two snapshots', () => {
    const row = (over: Partial<AgentRow>) => ({ id: 'agent_a', name: 'atlas', workspaceId: 'shop', state: 'broken', reason: QUIT, ...over }) as AgentRow;
    const at = (...agents: AgentRow[]): AlertSnapshot => ({ deckItems: [], agents: alertAgents(agents) });
    it('a reason still coming is no alert, its sentence is one, and what stays broken is none', () => {
        const before = at(row({ state: 'working', reason: null })), coming = at(row({ reasonComing: true })), known = at(row({ reason: 'It is damaged.' }));
        expect(alertsBetween(before, coming)).toEqual([]);
        expect(alertsBetween(coming, known).map((a) => a.detail)).toEqual(['It is damaged.']);
        expect(alertsBetween(known, known)).toEqual([]);
        // A Genie that does not say so (an older host) is told as before.
        expect(alertsBetween(before, at(row({}))).map((a) => a.detail)).toEqual([QUIT]);
    });
});
