import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { cutWork } from '../src/core/cut-work.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { COOLING_MS, type DriverEvents, type SessionDriver, type TurnOutcomeLike } from '../src/core/session.js';
import { toStreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * AN ACCOUNT MOVE KILLS WHAT RUNS IN THE BACKGROUND (Tynn #1119; the owner, 2026-12-16: it hit every workspace). Moving an
 * agent to the active account is a new Claude process on the same thread. The old process takes with it every background
 * subagent (the Agent tool's `run_in_background`), every background shell and every session-only scheduled job (CronCreate)
 * it held. Measured in the owner's ledgers that day: two agents moved by "Restart on <active> now" at 20:44:04 each had a
 * `local_agent` task running; the new process reported it `stopped` ("didn't finish before the previous session ended"),
 * and nobody told the agent unless something else happened to prompt it.
 *
 * Now: a move (which does not wait for them since Tynn #1248) asks the new run, before anything else, to resume each background agent with
 * SendMessage, and then reports which came back (core/bring-back.ts; bring-back-host-1119.test.ts has the other restarts). A scheduled job
 * is not asked for: Claude Code brings its session-only jobs back itself on the same conversation (measured with 2.1.358).
 *
 * Fixtures name no person.
 */

const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const acct = (suffix: string, configDir: string): AccountRecord => ({
    id: `account_${suffix.repeat(32)}`, provider: 'claude', label: `Account ${suffix}`, labelEdited: false, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir, method: 'subscription',
});
const A = acct('1', '/genie/accounts/claude/a');
const B = acct('2', '/genie/accounts/claude/b');
const MIN = 60_000;
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const REPLIED: TurnOutcomeLike = { stopReason: 'end_turn', isError: false, raw: 'end_turn' };

/** Claude's task notices as prism-acp carries them (the shapes recorded in the owner's ledgers, 2026-12-16). */
const task = (payload: Record<string, unknown>) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
const agentStarted = (id: string, toolUseId: string, description: string) =>
    task({ event: 'started', taskId: id, toolUseId, taskType: 'local_agent', description, ambient: false });
const agentEnded = (id: string) => task({ event: 'ended', taskId: id, toolUseId: null, taskType: 'local_agent', description: null, ambient: false, status: 'completed', summary: 'done' });
/** What a resumed Claude says at once of each background agent the process before it lost (measured with 2.1.358): over, never started. */
const agentLost = (id: string, description: string) =>
    task({ event: 'ended', taskId: id, taskType: 'local_agent', status: 'stopped', reason: 'unfinished_at_resume', summary: `Background agent "${description}" didn't finish before the previous session ended` });
/** A tool call as prism-acp sends it: the name first, the input on an update, then the answer. */
const toolCall = (id: string, name: string, input: Record<string, unknown>, output: string) => [
    { sessionUpdate: 'tool_call', toolCallId: id, name, title: name, status: 'pending' },
    { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'in_progress', rawInput: input },
    { sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: output },
];
const CRON_PROMPT = 'Check the queue with q.sh status and resume whoever is waiting.';
const cronCreated = toolCall('toolu_cron1', 'CronCreate', { cron: '*/10 * * * *', prompt: CRON_PROMPT, recurring: true },
    'Scheduled recurring job 7c1d2e3f (*/10 * * * *). Session-only (not written to disk, dies when Claude exits).');
const SUB1 = { id: 'a336841d170a4a15b', description: 'Fix the light-theme links' };
const SUB2 = { id: 'a1da01a0c0b835d6a', description: 'Engine S182 N012' };

/** The list lines of what the new run was told: every line that starts with "- ". */
const listed = (text: string): string[] => text.split('\n').filter((l) => l.startsWith('- '));
const EXPECTED_LIST = [
    `- ${SUB1.id}: ${SUB1.description}`,
    `- ${SUB2.id}: ${SUB2.description}`,
];

interface Driver { prompts: unknown[]; events: DriverEvents; account: AccountRecord | undefined; killed: boolean }
const textOf = (content: unknown): string => (Array.isArray(content)
    ? content.map((b) => (typeof b === 'object' && b !== null && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : '')).join('')
    : typeof content === 'string' ? content : JSON.stringify(content));

/** Claude's rate_limit_event for a SPENT WEEK, as prism-acp carries it. */
const weekSpent = (now: number) => ({
    sessionUpdate: 'notice', notice: { level: 'warning', message: 'Rate limit: seven_day window at 100% used' },
    _meta: { 'particle.academy/rate_limit': { status: 'rejected', rateLimitType: 'seven_day', resetsAtMs: now + 6 * 24 * 60 * MIN, windows: { seven_day: { utilization: 1, resetsAtMs: now + 6 * 24 * 60 * MIN } }, raw: {} } },
});
const endOnLimit = { stopReason: null, isError: true, raw: 'error_during_execution', failure: { kind: 'rate_limit', reason: 'rate_limit' } };

describe('an account move with background agents and a scheduled job (Tynn #1119)', () => {
    let dir: string;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1119-')); });
    afterEach(async () => {
        for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); }
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    function world() {
        let active: AccountRecord = A;
        const drivers: Driver[] = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = {
            snapshot: () => [...processes],
            killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
        };
        const driverFor: DriverFor = (_agent, _cwd, _resume, extras) => ({ events }) => {
            const pid = process.pid + 5_000_000 + drivers.length + 1;
            let running = false;
            const d: Driver = { prompts: [], events, account: extras?.account, killed: false };
            drivers.push(d);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'claude-fixture' }); },
                prompt: (content) => { d.prompts.push(content); },
                cancel: () => Promise.resolve(),
                kill: () => { d.killed = true; running = false; processes = processes.filter((p) => p.pid !== pid); },
                get running() { return running; },
                get cliSessionId() { return THREAD; },
            };
            return driver;
        };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, activeAccount: () => active, threadInAccount: () => 'present' });
        hosts.push(host);
        const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId: THREAD };
        const switchTo = (a: AccountRecord) => { active = a; host.accountChanged('claude'); host.accountSwitched('claude', { account: a, headroom: null }); };
        const said = (n: number): string => (drivers[n]?.prompts ?? []).map(textOf).join('\n');
        return { host, record, drivers, switchTo, said };
    }
    const flush = async () => { for (let i = 0; i < 8; i += 1) await new Promise((r) => setTimeout(r, 0)); };

    /**
     * On A, a turn that started two background agents and one session-only scheduled job, then REPLIED: idle on the main turn.
     * `fake`: the clock is faked from before the turn ends, so the test can step past Cooling (COOLING_MS), after which an
     * agent with no background work would move.
     */
    async function idleWithBackground(fake = false) {
        const w = world();
        expect(w.host.start(w.record, dir)).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        w.host.prompt(w.record.id, 'work', 'you');
        const ev = w.drivers[0]!.events;
        for (const u of cronCreated) ev.onUpdate?.(u);
        ev.onUpdate?.(agentStarted(SUB1.id, 'toolu_sub1', SUB1.description));
        ev.onUpdate?.(agentStarted(SUB2.id, 'toolu_sub2', SUB2.description));
        if (fake) vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        ev.onTurnEnd?.(REPLIED);
        if (fake) await vi.advanceTimersByTimeAsync(10); else await flush();
        return w;
    }
    /** Steps the faked clock until `done`, letting what each timer starts run (the move awaits a stop, then starts). */
    const stepUntil = async (done: () => boolean, maxMs: number) => { for (let t = 0; t < maxMs && !done(); t += 50) await vi.advanceTimersByTimeAsync(50); };

    it('a switch waits for two background agents (Tynn #1542), Cooling over or not; "Move now" does not, and hands both over', async () => {
        try {
            const w = await idleWithBackground(true);
            w.switchTo(B);
            await vi.advanceTimersByTimeAsync(COOLING_MS + 60_000);
            expect(w.drivers).toHaveLength(1);
            expect(w.host.moveNow('claude')).toBe(1);
            await stepUntil(() => w.drivers.length === 2, 5_000);
            expect(w.drivers).toHaveLength(2);
            expect(w.drivers[1]!.account?.id).toBe(B.id);
            // The words go after the record is read from disk (`deliverOwed`): real I/O, so a real clock from here.
            vi.useRealTimers();
            await vi.waitFor(() => expect(w.said(1)).toMatch(/SendMessage/), { timeout: 5_000 });
            expect(listed(w.said(1))).toEqual(EXPECTED_LIST);
        } finally { vi.useRealTimers(); }
    });

    it('background agents that ended before it moved are not named, and a scheduled job alone neither moves it nor asks anything of it (Tynn #1480)', async () => {
        try {
            const w = await idleWithBackground(true);
            w.switchTo(B);
            await vi.advanceTimersByTimeAsync(1_000);
            expect(w.drivers).toHaveLength(1);
            w.drivers[0]!.events.onUpdate?.(agentEnded(SUB1.id));
            w.drivers[0]!.events.onUpdate?.(agentEnded(SUB2.id));
            await stepUntil(() => w.drivers.length === 2, COOLING_MS + 60_000);
            expect(w.drivers).toHaveLength(1);
            w.host.prompt(w.record.id, 'the next thing', 'you');
            await stepUntil(() => w.drivers.length === 2, 5_000);
            expect(w.drivers).toHaveLength(2);
            vi.useRealTimers();
            await vi.waitFor(() => expect(w.said(1)).toContain('the next thing'), { timeout: 5_000 });
            await w.host.deliverOwed(w.record.id);
            expect(w.drivers[1]!.account?.id).toBe(B.id);
            expect(w.drivers[1]!.prompts).toHaveLength(1);
            expect(w.said(1)).not.toContain('SendMessage');
        } finally { vi.useRealTimers(); }
    });

    it('CONTROL: with no background agent the same idle agent stays, Cooling over or not, until it has work (Tynn #1480)', async () => {
        try {
            const w = world();
            w.host.start(w.record, dir);
            await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
            w.host.prompt(w.record.id, 'work', 'you');
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
            w.drivers[0]!.events.onTurnEnd?.(REPLIED);
            w.switchTo(B);
            await stepUntil(() => w.drivers.length === 2, COOLING_MS + 60_000);
            expect(w.drivers).toHaveLength(1);
            w.host.prompt(w.record.id, 'the next thing', 'you');
            await stepUntil(() => w.drivers.length === 2, 5_000);
            expect(w.drivers).toHaveLength(2);
        } finally { vi.useRealTimers(); }
    });

    it('"Restart on <new> now" goes ahead anyway, and the new run gets the EXACT list of both background agents, the job left to Claude Code', async () => {
        const w = await idleWithBackground();
        w.switchTo(B);
        await flush();
        expect(w.host.moveNow('claude')).toBe(1);
        await vi.waitFor(() => expect(w.drivers).toHaveLength(2));
        expect(w.drivers[0]!.killed).toBe(true);
        await vi.waitFor(() => expect(w.said(1)).toMatch(/SendMessage/));
        const told = w.said(1);
        expect(listed(told)).toEqual(EXPECTED_LIST);
        expect(told).toMatch(/SendMessage/);
        expect(told).toMatch(/scheduled jobs come back by themselves/i);
        expect(told).not.toMatch(/CronCreate/);
        expect(told).toMatch(/Account 1/);
        expect(told).toMatch(/Account 2/);
    });

    it.each([['one that runs again', false], ['one that started again and is over', true]] as const)('Genie reports which came back: %s has, one Claude only reports as stopped has not', async (_what, isOver) => {
        const w = await idleWithBackground();
        w.switchTo(B);
        await flush();
        w.host.moveNow('claude');
        await vi.waitFor(() => expect(w.said(1)).toMatch(/SendMessage/));
        const ev = w.drivers[1]!.events;
        for (const lost of [SUB1, SUB2]) ev.onUpdate?.(agentLost(lost.id, lost.description));
        // The agent resumes ONE of them with SendMessage: Claude reports it started again under the same task id.
        ev.onUpdate?.(agentStarted(SUB2.id, 'toolu_resume2', SUB2.description));
        if (isOver) ev.onUpdate?.(agentEnded(SUB2.id));
        ev.onUpdate?.(says('One runs again.'));
        ev.onTurnEnd?.(REPLIED);
        // Asked once more, for the one that is missing.
        await vi.waitFor(() => expect(w.drivers[1]!.prompts).toHaveLength(2));
        expect(listed(textOf(w.drivers[1]!.prompts[1]))).toEqual([EXPECTED_LIST[0]]);
        ev.onUpdate?.(says('It is not needed.'));
        ev.onTurnEnd?.(REPLIED);
        await vi.waitFor(() => {
            const notes = w.host.rowsFor(w.record.id).flatMap((r) => (r.event.kind === 'notice' && r.event.chat === true && /started again/i.test(r.event.message) ? [r.event.message] : []));
            expect(notes).toEqual([`Started again after the restart: 1 of 2 helpers. Not started again: ${SUB1.description} (the agent did not say why). The agent goes on with its work.`]);
        });
    });

    it('held on the old account\'s limit, the move does not wait for background agents (they are refused too) and hands them over', async () => {
        const w = await idleWithBackground();
        w.host.prompt(w.record.id, 'more', 'you');
        await flush();
        w.drivers[0]!.events.onUpdate?.(weekSpent(Date.now()));
        w.drivers[0]!.events.onTurnEnd?.(endOnLimit);
        await flush();
        w.switchTo(B);
        await vi.waitFor(() => expect(w.drivers).toHaveLength(2), { timeout: 2_000 });
        await vi.waitFor(() => expect(w.said(1)).toMatch(/SendMessage/));
        expect(listed(w.said(1))).toEqual(EXPECTED_LIST);
    });

    it('CONTROL: a move that cuts nothing tells the new run nothing about background work', async () => {
        const w = world();
        w.host.start(w.record, dir);
        await vi.waitFor(() => expect(w.drivers).toHaveLength(1));
        w.switchTo(B);
        w.host.prompt(w.record.id, 'the next thing', 'you');
        await vi.waitFor(() => expect(w.said(1)).toBe('the next thing'));
        await flush();
        expect(w.said(1)).not.toMatch(/SendMessage|CronCreate/);
    });
});

describe('cutWork: what a run would lose if its process ended now', () => {
    const rows = (updates: Record<string, unknown>[], at = Date.UTC(2026, 11, 16, 12)): TimedEvent[] =>
        updates.flatMap((u, i) => { const e = toStreamEvent(u); return e ? [{ id: `r${i}`, event: e, at }] : []; });

    it('lists running background agents and session-only jobs; not ended agents, ambient tasks, deleted or durable jobs', () => {
        const cut = cutWork(rows([
            ...cronCreated,
            ...toolCall('toolu_cron2', 'CronCreate', { cron: '0 * * * *', prompt: 'deleted later', recurring: true }, 'Scheduled recurring job 11112222 (0 * * * *). Session-only (not written to disk, dies when Claude exits).'),
            ...toolCall('toolu_del', 'CronDelete', { id: '11112222' }, 'Cancelled job 11112222.'),
            ...toolCall('toolu_cron3', 'CronCreate', { cron: '0 9 * * *', prompt: 'kept on disk', recurring: true, durable: true }, 'Scheduled recurring job 33334444 (0 9 * * *). Persisted to .claude/scheduled_tasks.json.'),
            agentStarted(SUB1.id, 'toolu_sub1', SUB1.description),
            agentStarted('a000000000000done', 'toolu_sub3', 'Finished one'),
            agentEnded('a000000000000done'),
            task({ event: 'started', taskId: 'amb1', toolUseId: null, taskType: 'local_agent', description: 'Claude Code housekeeping', ambient: true }),
        ]), Date.UTC(2026, 11, 16, 12));
        expect(cut.subagents).toEqual([{ id: SUB1.id, description: SUB1.description }]);
        expect(cut.jobs).toEqual([{ id: '7c1d2e3f', cron: '*/10 * * * *', recurring: true, prompt: CRON_PROMPT }]);
    });

    it('a one-shot job that has already fired is gone; one still ahead is listed', () => {
        const created = new Date(2026, 11, 16, 12, 0).getTime();
        const cut = cutWork(rows([
            ...toolCall('toolu_past', 'CronCreate', { cron: '30 12 16 12 *', prompt: 'fired already', recurring: false }, 'Scheduled one-shot task aaaa1111 (30 12 16 12 *). Session-only (not written to disk, dies when Claude exits). It will fire once then auto-delete.'),
            ...toolCall('toolu_next', 'CronCreate', { cron: '0 18 16 12 *', prompt: 'still ahead', recurring: false }, 'Scheduled one-shot task bbbb2222 (0 18 16 12 *). Session-only (not written to disk, dies when Claude exits). It will fire once then auto-delete.'),
        ], created), new Date(2026, 11, 16, 13, 0).getTime());
        expect(cut.jobs).toEqual([{ id: 'bbbb2222', cron: '0 18 16 12 *', recurring: false, prompt: 'still ahead' }]);
    });

    it('a subagent\'s own calls are not the agent\'s jobs', () => {
        const sub = toolCall('toolu_subcron', 'CronCreate', { cron: '*/5 * * * *', prompt: 'a subagent\'s', recurring: true }, 'Scheduled recurring job 55556666 (*/5 * * * *). Session-only (not written to disk, dies when Claude exits).')
            .map((u) => ({ ...u, _meta: { 'particle.academy/parent_tool_call_id': 'toolu_sub1' } }));
        expect(cutWork(rows(sub), Date.UTC(2026, 11, 16, 12)).jobs).toEqual([]);
    });
});
