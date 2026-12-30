import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountLine } from '../src/core/account-move.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriver, TurnOutcomeLike } from '../src/core/session.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { besideTheDisk, disk, readLimitInRealTime, slowDisk } from './helpers/disk-and-clock.js';

/**
 * AN AGENT THAT DOES NOTHING IS NOT RESTARTED FOR A SWITCH (Tynn #1480). A switch restarted every agent of the provider: with 25 idle ones and
 * one at work, 26 processes started again within a minute, each connecting anew, for one that needed it. Now the one that works moves within
 * moments, as before (#1248), and the others stay as they are until there is something for them to do: that runs on the new account, on the
 * same conversation, and only then are they told what the move ended.
 *
 * The clock is faked for setTimeout only; `clock` counts what it was stepped by. Fixtures name no person.
 */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const PROVIDERS = ['claude', 'codex'] as const;
type Provider = (typeof PROVIDERS)[number];
const REPLIED: TurnOutcomeLike = { stopReason: 'end_turn', isError: false, raw: 'end_turn' };
/** What a background command may hold the move for (Tynn #1542), and a little more. */
const HELD_MS = 30 * 60_000 + 5_000;
const COOLED_MS = 16_000, LONG_MS = 120_000, GAP_MS = 1_500;

const textOf = (content: unknown): string => (Array.isArray(content)
    ? content.map((b) => (typeof b === 'object' && b !== null && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : '')).join('')
    : typeof content === 'string' ? content : JSON.stringify(content));

const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const call = (id: string, title: string, kind: string, input: Record<string, unknown> = {}) => ({ sessionUpdate: 'tool_call', toolCallId: id, name: title, title, kind, status: 'in_progress', rawInput: input });
const called = (id: string) => ({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: 'done' });
const build = call('build', 'Bash', 'execute', { command: 'npm run build' });
const task = (payload: Record<string, unknown>) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
const SUB = { id: 'a336841d170a4a15b', description: 'Fix the light-theme links' };
const subagent = task({ event: 'started', taskId: SUB.id, toolUseId: 'toolu_sub', taskType: 'local_agent', description: SUB.description, ambient: false });
const shell = [
    { sessionUpdate: 'tool_call', toolCallId: 'toolu_sh', name: 'Bash', title: 'Bash', kind: 'execute', status: 'completed', rawInput: { command: 'npm run watch', run_in_background: true } },
    task({ event: 'started', taskId: 'bsh1', toolUseId: 'toolu_sh', taskType: 'local_bash', description: 'Watch the build', ambient: false }),
];
const spent = { sessionUpdate: 'notice', notice: { level: 'warning', message: 'Rate limit' }, _meta: { 'particle.academy/rate_limit': { status: 'rejected', rateLimitType: 'seven_day', resetsAtMs: Date.now() + 9e8, windows: { seven_day: { utilization: 1, resetsAtMs: Date.now() + 9e8 } }, raw: {} } } };
const WENT_BACK = 'Back on Account 2: its 5-hour limit has reset.';
const signedOut = { stopReason: null, isError: true, raw: 'error_during_execution', failure: { kind: 'auth', reason: 'authentication_failed' } } as TurnOutcomeLike;
const byLimit = { stopReason: null, isError: true, raw: 'error_during_execution', failure: { kind: 'rate_limit', reason: 'rate_limit' } } as TurnOutcomeLike;

interface Run { agent: string; account: string | undefined; resume: string | null; prompts: unknown[]; events: DriverEvents; killed: boolean; commands: string[]; at: number; /** In a turn that takes no second prompt (`oneAtATime`). */ busy: boolean }

/** Ends every host. While the clock is faked it goes on: a write waiting for the thread's lock waits on it, and would wait for ever on a clock put away. */
const endHosts = async (hosts: SessionHost[]): Promise<void> => {
    const ended = (async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } })();
    let on = true;
    void ended.catch(() => undefined).then(() => { on = false; });
    while (on && vi.isFakeTimers()) { await vi.advanceTimersByTimeAsync(50); await new Promise((r) => { setImmediate(r); }); }
    vi.useRealTimers();
    await ended;
};

describe('an agent that does nothing when the account is switched', { timeout: 60_000 }, () => {
    let dir: string, clock = 0;
    const hosts: SessionHost[] = [], slowed: { end(): void }[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1480-')); clock = 0; });
    afterEach(async () => {
        for (const s of slowed.splice(0)) s.end();
        await endHosts(hosts);
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    function world(options: { provider?: Provider; failOn?: string | ((account: string | undefined, run: number) => boolean); keepsRunning?: boolean; oneAtATime?: boolean; chat?: (configDir: string | null) => 'present' | 'absent' | 'indeterminate'; reads?: (account: string) => boolean } = {}) {
        const provider = options.provider ?? 'claude';
        const acct = (n: string): AccountRecord => ({
            id: `account_${n.repeat(32)}`, provider, label: `Account ${n}`, labelEdited: true, home: `/home/.${provider}`, legacy: false,
            identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir: `/genie/accounts/${provider}/${n}`, method: 'subscription',
        });
        const A = acct('1'), B = acct('2');
        let active = A;
        const runs: Run[] = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = {
            snapshot: () => [...processes],
            killTree: (targets) => {
                if (options.keepsRunning) return { killed: 0, refused: false };
                const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false };
            },
        };
        const driverFor: DriverFor = (agent, _cwd, resume, extras) => ({ events }) => {
            const pid = process.pid + 6_000_000 + runs.length + 1;
            let running = false;
            const run: Run = { agent: agent.id, account: extras?.account?.label, resume, prompts: [], events, killed: false, commands: [], at: clock, busy: false };
            runs.push(run);
            const driver: SessionDriver = {
                start: () => {
                    if (typeof options.failOn === 'function' ? options.failOn(run.account, runs.length) : options.failOn === run.account) throw new Error('its command was not found');
                    running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' });
                },
                prompt: (content) => { if (run.busy) throw new Error('a turn is running'); run.busy = options.oneAtATime === true; run.prompts.push(content); }, cancel: () => Promise.resolve(),
                // Its exit is told right after, as a real one's is: the next run's rows wait for it (Tynn #1575).
                kill: () => { run.killed = true; if (!options.keepsRunning && running) { running = false; processes = processes.filter((p) => p.pid !== pid); setImmediate(() => { events.onExit?.(null, 'SIGTERM'); }); } },
                get running() { return running; }, get cliSessionId() { return THREAD; },
                ...(provider === 'codex' ? { runCommand: (name: string) => { run.commands.push(name); return Promise.resolve(); } } : {}),
            };
            return driver;
        };
        const host: SessionHost = new SessionHost({
            userData: dir, driverFor, processTree: tree, stopGraceMs: 0, readLater: readLimitInRealTime, activeAccount: () => active, threadInAccount: (_thread, configDir) => options.chat?.(configDir) ?? 'present',
            launchWaits: (account) => (options.reads?.(account.label) === true ? 'Genie is reading its usage' : null),
            folderFree: async (account) => { while (options.reads?.(account.label) === true) await disk(); },
        });
        hosts.push(host);
        const start = (name = 'atlas'): AgentId => {
            const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider, name }), threadId: THREAD, permissions: 'ask' };
            expect(host.start(record, dir)).toEqual({ ok: true });
            return record.id;
        };
        // What genie-host does on a switch.
        const switchTo = (to: AccountRecord) => { active = to; host.accountChanged(provider); host.accountSwitched(provider, { account: to, headroom: null }); };
        const of = (id: AgentId) => runs.filter((r) => r.agent === id);
        const said = (run: Run | undefined) => (run?.prompts ?? []).map(textOf).join('\n');
        const account = (id: AgentId) => host.probe(id)?.account as Record<string, unknown> | undefined;
        const thread = (id: AgentId) => chatThreadFrom({ agent: { id, name: 'atlas', provider, fidelity: 'declared', cwd: dir }, session: host.probe(id), turns: 1, cost: null, refusal: null, rows: host.ledgerFor(id) } as unknown as AgentDetail, id, [], () => Date.now());
        const chat = (id: AgentId) => thread(id).messages.map((m) => m.text);
        /** What genie-host does when Genie goes back by itself (core/switch-back.ts). */
        const goBack = (to: AccountRecord) => { host.goesBack(provider, { id: to.id, words: WENT_BACK }); switchTo(to); host.saysWentBack(provider, WENT_BACK); };
        return { A, B, host, runs, start, switchTo, goBack, of, said, account, chat };
    }

    const fake = (...also: 'Date'[]) => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', ...also] }); };
    /** Steps the faked clock, letting the file reads and writes each step starts go on. */
    const step = async (ms: number, done: () => boolean = () => false) => {
        for (const end = clock + ms; clock < end && !done();) {
            await vi.advanceTimersByTimeAsync(50); clock += 50;
            await new Promise((r) => { setImmediate(r); });
        }
    };
    /** Something with no time of its own to keep. */
    const comes = (done: () => boolean) => besideTheDisk(step, done);
    const arrives = async (read: () => string, words: string) => { await comes(() => read().includes(words)); expect(read()).toContain(words); };

    type World = ReturnType<typeof world>;
    /** One turn, over long enough ago that nothing of it is still to come. */
    const worked = async (w: World, id: AgentId, ...during: Parameters<NonNullable<DriverEvents['onUpdate']>>[0][]) => {
        w.host.prompt(id, 'work', 'you');
        const run = w.of(id).at(-1)!;
        for (const u of during) run.events.onUpdate?.(u);
        run.events.onTurnEnd?.(REPLIED);
        await step(COOLED_MS);
    };
    const times = (text: string, words: string) => text.split(words).length - 1;
    const waits = (w: World, id: AgentId) => {
        // `withWork` is a field of its own: in `after` an older window would show it as "undefined".
        expect(w.account(id)).toEqual({ id: w.A.id, label: 'Account 1', movesTo: { id: w.B.id, label: 'Account 2', withWork: true } });
    };

    it.each([['', 0], [', on a disk that takes its time', 10]])('twenty-five that do nothing and one at work: only that one restarts; work for all of them at once then starts them one after another%s', async (_disk, slower) => {
        fake();
        const slow = slower > 0 ? slowDisk(slower) : null;
        if (slow) slowed.push(slow);
        const w = world(), idle = Array.from({ length: 25 }, (_, i) => w.start(`agent${i}`)), busy = w.start('busy');
        w.host.prompt(busy, 'work', 'you');
        w.of(busy)[0]!.events.onUpdate?.(build);
        w.switchTo(w.B);
        await step(500);
        const still = w.host.stillOn('claude');
        expect(still).toHaveLength(2);
        expect(still).toEqual(expect.arrayContaining([{ accountId: w.A.id, label: 'Account 1', count: 25, withWork: true }, { accountId: w.A.id, label: 'Account 1', count: 1 }]));
        w.of(busy)[0]!.events.onUpdate?.(called('build'));
        await arrives(() => w.said(w.of(busy)[1]), 'carry on from where you left off');
        await step(LONG_MS);
        expect(w.of(busy).map((r) => [r.account, r.resume])).toEqual([['Account 1', THREAD], ['Account 2', THREAD]]);
        // No process, no turn, nothing ended: as they were.
        expect(w.runs).toHaveLength(27);
        for (const id of idle) expect([w.of(id).length, w.of(id)[0]!.killed, w.of(id)[0]!.prompts]).toEqual([1, false, []]);
        for (const id of idle) waits(w, id);
        expect(w.host.stillOn('claude')).toEqual([{ accountId: w.A.id, label: 'Account 1', count: 25, withWork: true }]);

        for (const id of idle) w.host.prompt(id, `for ${id}`, 'you');
        await step(25 * GAP_MS + 5_000, () => w.runs.length === 52);
        // Each in its turn: how long all of them take is the disk's affair, that one gets nothing is not.
        for (const id of idle) await arrives(() => w.said(w.of(id)[1]), `for ${id}`);
        if (slow) expect(slow.calls()).toBeGreaterThan(1_000);
        for (const id of idle) expect([w.of(id).map((r) => r.account), times(w.said(w.of(id)[0]), `for ${id}`), times(w.said(w.of(id)[1]), `for ${id}`)]).toEqual([['Account 1', 'Account 2'], 0, 1]);
        const at = idle.map((id) => w.of(id)[1]!.at).sort((a, b) => a - b), gaps = at.slice(1).map((t, i) => t - at[i]!);
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(GAP_MS - 100);
        expect(w.host.stillOn('claude')).toEqual([]);
    });

    describe.each(PROVIDERS)('%s', (provider) => {
        it.each<[string, (w: World, id: AgentId) => boolean | Promise<boolean>]>([
            ['a message of the person', async (w, id) => (await w.host.promptWith(id, 'the next thing', [], 'you')).ok],
            ["another agent's mail", (w, id) => w.host.deliver(id, 'the next thing', 'vega')],
            ['a step of a flow', (w, id) => w.host.deliverFlowPrompt(id, 'the next thing', 'genie', null) !== null],
            ['a job Genie runs at a time', (w, id) => w.host.prompt(id, 'the next thing', 'genie')],
        ])('%s runs on the new account, on the same conversation, once', async (_what, give) => {
            fake();
            const w = world({ provider }), id = w.start();
            await worked(w, id);
            w.switchTo(w.B);
            await step(LONG_MS);
            expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
            waits(w, id);
            expect(await give(w, id)).toBe(true);
            await arrives(() => w.said(w.runs[1]), 'the next thing');
            await step(5_000);
            expect(w.runs.map((r) => [r.account, r.resume])).toEqual([['Account 1', THREAD], ['Account 2', THREAD]]);
            expect([times(w.said(w.runs[0]), 'the next thing'), times(w.said(w.runs[1]), 'the next thing'), w.runs[1]!.prompts.length]).toEqual([0, 1, 1]);
            expect(w.account(id)).toEqual({ id: w.B.id, label: 'Account 2' });
        });

        it('switched back before it had work: it never moves, and its message goes to the process it has', async () => {
            fake();
            const w = world({ provider }), id = w.start();
            await worked(w, id);
            w.switchTo(w.B);
            await step(5_000);
            w.switchTo(w.A);
            await step(5_000);
            expect(w.account(id)).toEqual({ id: w.A.id, label: 'Account 1' });
            w.host.prompt(id, 'the next thing', 'you');
            await arrives(() => w.said(w.runs[0]), 'the next thing');
            await step(LONG_MS);
            expect(w.runs).toHaveLength(1);
        });
    });

    it('its background command holds it for 30 minutes (Tynn #1542) and is kept until it moves, and what the move ended is told with the work, in the same turn', async () => {
        fake('Date');
        const w = world(), id = w.start();
        await worked(w, id, ...shell);
        w.switchTo(w.B);
        await step(HELD_MS);
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        waits(w, id);
        w.host.prompt(id, 'the next thing', 'you');
        await arrives(() => w.said(w.runs[1]), 'the next thing');
        await step(COOLED_MS);
        expect(w.runs[1]!.prompts).toHaveLength(1);
        expect(w.said(w.runs[1])).toContain('npm run watch');
        expect(times(w.said(w.runs[0]), 'the next thing')).toBe(0);
    });

    it('its chat is not on the other account: it starts a new one there, and what cannot go on is told with the work, in the same turn', async () => {
        fake('Date');
        // Only there: an agent whose chat is nowhere waits at its own start for what Genie recorded of it.
        const w = world({ chat: (configDir) => (configDir?.endsWith('/2') === true ? 'absent' : 'present') }), id = w.start();
        await worked(w, id, ...shell);
        w.switchTo(w.B);
        await step(HELD_MS);
        expect(w.runs).toHaveLength(1);
        w.host.prompt(id, 'the next thing', 'you');
        await arrives(() => w.said(w.runs[1]), 'the next thing');
        await step(COOLED_MS);
        expect([w.runs[1]!.account, w.runs[1]!.resume, w.runs[1]!.prompts.length]).toEqual(['Account 2', null, 1]);
        expect(times(w.said(w.runs[1]), 'None of it can be resumed from this conversation.')).toBe(1);
    });

    it('its own background agent at work is work, and holds it (Tynn #1542): moved now, it is told of it with no word from the person', async () => {
        fake();
        const w = world(), id = w.start();
        await worked(w, id, subagent);
        w.switchTo(w.B);
        await step(3_000);
        expect(w.runs).toHaveLength(1);
        w.host.moveNow('claude');
        await step(3_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await arrives(() => w.said(w.runs[1]), SUB.id);
    });

    it('a job or a command of its own opens a turn: that turn moves after its first step, and carries on', async () => {
        fake('Date');
        const w = world(), id = w.start();
        await worked(w, id, ...shell);
        w.switchTo(w.B);
        await step(HELD_MS);
        expect(w.runs).toHaveLength(1);
        w.runs[0]!.events.onUpdate?.(build);
        await step(2_000);
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        w.runs[0]!.events.onUpdate?.(called('build'));
        await step(2_000, () => w.runs.length === 2);
        expect(w.runs.map((r) => [r.account, r.resume])).toEqual([['Account 1', THREAD], ['Account 2', THREAD]]);
        await arrives(() => w.said(w.runs[1]), 'npm run watch');
        for (let i = 0; i < 3 && !w.said(w.runs[1]).includes('carry on from where you left off'); i += 1) {
            w.runs[1]!.events.onUpdate?.(says('Done.'));
            w.runs[1]!.events.onTurnEnd?.(REPLIED);
            await comes(() => w.said(w.runs[1]).includes('carry on from where you left off') || w.runs[1]!.prompts.length > i + 1);
        }
        expect(times(w.said(w.runs[1]), 'carry on from where you left off')).toBe(1);
    });

    describe('the old account is signed out', () => {
        it('a turn it opened itself fails for want of a sign-in: that is work left to do, and it goes on on the new account', async () => {
            fake();
            const w = world(), id = w.start();
            await worked(w, id);
            w.switchTo(w.B);
            await step(5_000);
            w.runs[0]!.events.onUpdate?.(says('The job is due.'));
            w.runs[0]!.events.onTurnEnd?.(signedOut);
            await comes(() => w.runs.length === 2);
            expect(w.runs[1]?.account).toBe('Account 2');
            await arrives(() => w.said(w.runs[1]), 'carry on from where you left off');
            await step(LONG_MS);
            expect(w.runs).toHaveLength(2);
        });

        it('CONTROL: signed out with no switch: it stays where it is', async () => {
            fake();
            const w = world(), id = w.start();
            await worked(w, id);
            w.runs[0]!.events.onUpdate?.(says('The job is due.'));
            w.runs[0]!.events.onTurnEnd?.(signedOut);
            await step(LONG_MS);
            expect(w.runs).toHaveLength(1);
        });
    });

    describe('the old account is at its limit', () => {
        it('held with nothing to do: it stays, and its next message is what moves it', async () => {
            fake();
            const w = world(), id = w.start();
            await worked(w, id);
            w.runs[0]!.events.onUpdate?.(spent);
            await step(500);
            expect(w.host.probe(id)?.limit).toMatchObject({ state: 'paused' });
            w.switchTo(w.B);
            await step(LONG_MS);
            expect(w.runs).toHaveLength(1);
            waits(w, id);
            w.host.prompt(id, 'the next thing', 'you');
            await arrives(() => w.said(w.runs[1]), 'the next thing');
            expect([w.runs[1]!.account, w.runs[1]!.prompts.length]).toEqual(['Account 2', 1]);
        });

        it('a message waits for the limit: it moves at once', async () => {
            fake();
            const w = world(), id = w.start();
            await worked(w, id);
            w.runs[0]!.events.onUpdate?.(spent);
            await step(500);
            w.host.prompt(id, 'the next thing', 'you');
            await step(500);
            expect(times(w.said(w.runs[0]), 'the next thing')).toBe(0);
            w.switchTo(w.B);
            await step(2_000, () => w.runs.length === 2);
            await arrives(() => w.said(w.runs[1]), 'the next thing');
        });

        it('the limit cut its turn: it moves at once and carries on', async () => {
            fake();
            const w = world(), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(spent);
            w.runs[0]!.events.onTurnEnd?.(byLimit);
            await step(500);
            w.switchTo(w.B);
            await step(2_000, () => w.runs.length === 2);
            await arrives(() => w.said(w.runs[1]), 'carry on from where you left off');
        });
    });

    it('stopped by the person: the switch leaves mail waiting; their own next message moves it and goes there', async () => {
        fake();
        const w = world(), id = w.start();
        await worked(w, id);
        // CONTROL: what the inbox push asks before it hands over any mail says yes for one that is only idle.
        expect(w.host.deliverable(id)).not.toBeNull();
        w.host.prompt(id, 'more work', 'you');
        w.host.cancel(id);
        w.runs[0]!.events.onTurnEnd?.({ stopReason: 'cancelled', isError: false, raw: 'cancelled' });
        w.switchTo(w.B);
        await step(COOLED_MS);
        expect(w.host.deliverable(id)).toBeNull();
        await step(LONG_MS);
        expect([w.runs.length, w.host.deliverable(id)]).toEqual([1, null]);
        waits(w, id);
        w.host.promptWith(id, 'go on', [], 'you');
        await arrives(() => w.said(w.runs[1]), 'go on');
        expect([w.runs[1]!.account, times(w.said(w.runs[0]), 'go on')]).toEqual(['Account 2', 0]);
    });

    it('moved by the person at once while Genie reads the usage there: it moves as soon as that is over', async () => {
        fake();
        let reads = true;
        const w = world({ reads: (account) => reads && account === 'Account 2' }), id = w.start();
        await worked(w, id);
        w.switchTo(w.B);
        await step(1_000);
        expect(w.host.moveNow('claude')).toBe(1);
        await step(2_000);
        expect(w.runs).toHaveLength(1);
        reads = false;
        w.host.launchUnblocked();
        await comes(() => w.runs.length === 2);
        expect([w.runs[1]?.account, w.runs[1]?.prompts]).toEqual(['Account 2', []]);
    });

    it('it cannot move: with its work it is told that it stays and why, and not that it moves', async () => {
        fake();
        const w = world({ chat: () => 'indeterminate' }), id = w.start();
        await worked(w, id);
        w.switchTo(w.B);
        await step(5_000);
        w.host.prompt(id, 'the next thing', 'you');
        await arrives(() => w.said(w.runs[0]), 'the next thing');
        expect(w.runs).toHaveLength(1);
        expect(w.said(w.runs[0])).toContain('this agent stays on Account 1: Genie could not look for its chat on this computer.');
        expect(w.said(w.runs[0])).not.toContain('Genie moves you');
    });

    it('it could not start there; switched away and there again, it moves with its next work', async () => {
        fake();
        let shut = true;
        const w = world({ failOn: (account) => shut && account === 'Account 2' }), id = w.start();
        await worked(w, id);
        w.switchTo(w.B);
        await step(1_000);
        w.host.prompt(id, 'the next thing', 'you');
        await comes(() => w.runs.length === 3 && w.said(w.runs[2]).includes('the next thing'));
        w.runs[2]!.events.onTurnEnd?.(REPLIED);
        await step(COOLED_MS);
        expect(w.host.stillOn('claude')).toMatchObject([{ count: 1, stays: expect.stringContaining('could not start on Account 2') }]);
        shut = false;
        w.switchTo(w.A);
        await step(1_000);
        w.switchTo(w.B);
        await step(1_000);
        waits(w, id);
        w.host.prompt(id, 'and one more', 'you');
        await arrives(() => w.said(w.runs[3]), 'and one more');
        expect(w.runs.map((r) => r.account)).toEqual(['Account 1', 'Account 2', 'Account 1', 'Account 2']);
        expect(w.said(w.runs[2])).not.toContain('and one more');
    });

    describe('Stop with messages waiting, and then the switch', () => {
        const stop = (w: World, id: AgentId) => {
            expect(w.host.workWaiting(id)).toBe(true);
            w.host.cancel(id);
            w.runs[0]!.busy = false;
            w.runs[0]!.events.onTurnEnd?.({ stopReason: 'cancelled', isError: false, raw: 'cancelled' });
        };

        it('messages of others: Stop leaves none of them waiting, so the switch starts nothing and sends nothing', async () => {
            fake();
            const w = world({ provider: 'codex', oneAtATime: true }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.host.deliver(id, 'news from vega', 'vega');
            w.host.deliverFlowPrompt(id, 'the step of a flow', 'genie', null);
            stop(w, id);
            expect([w.host.stoppedByYou(id), w.host.workWaiting(id)]).toEqual([true, false]);
            w.switchTo(w.B);
            await step(LONG_MS);
            expect([w.runs.length, w.runs[0]!.prompts.length, w.host.stoppedByYou(id)]).toEqual([1, 1, true]);
            waits(w, id);
        });

        it("the person's own two: the first goes at the Stop itself, before any switch, so the agent is not stopped when it comes; the second goes once, on the new account", async () => {
            fake();
            const w = world({ provider: 'codex', oneAtATime: true }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.host.promptWith(id, 'the first of two', [], 'you');
            w.host.promptWith(id, 'the second of two', [], 'you');
            stop(w, id);
            expect([w.runs.length, times(w.said(w.runs[0]), 'the first of two'), times(w.said(w.runs[0]), 'the second of two')]).toEqual([1, 1, 0]);
            expect([w.host.stoppedByYou(id), w.host.workWaiting(id), w.host.inTurn(id)]).toEqual([false, true, true]);
            w.runs[0]!.events.onUpdate?.(says('On it.'));
            w.switchTo(w.B);
            // The turn it is given there first ends, and then the next message goes.
            await comes(() => w.runs[1]?.busy === true);
            for (let i = 0; i < 3 && !w.said(w.runs[1]).includes('the second of two'); i += 1) { w.runs[1]!.busy = false; w.runs[1]!.events.onTurnEnd?.(REPLIED); await step(1_000); }
            expect([w.runs.length, times(w.said(w.runs[0]), 'the second of two'), times(w.said(w.runs[1]), 'the second of two')]).toEqual([2, 0, 1]);
        });
    });

    it('Codex: /compact is work too: it moves first and runs it there once, and does not say that it is busy', async () => {
        fake();
        const w = world({ provider: 'codex' }), id = w.start();
        w.runs[0]!.events.onUpdate?.({ sessionUpdate: 'available_commands_update', availableCommands: [{ name: 'compact', description: '' }] });
        await worked(w, id);
        w.switchTo(w.B);
        await step(5_000);
        expect(w.host.promptWith(id, '/compact', [], 'you')).toEqual({ ok: true });
        await comes(() => w.runs[1]?.commands.length === 1);
        await step(5_000);
        expect(w.runs.map((r) => [r.account, r.commands])).toEqual([['Account 1', []], ['Account 2', ['compact']]]);
        expect(w.runs[1]!.prompts).toEqual([]);
        // It is done: the next move does not bring it along.
        w.runs[1]!.events.onTurnEnd?.(REPLIED);
        await step(COOLED_MS);
        w.switchTo(w.A);
        await step(5_000);
        w.host.prompt(id, 'the next thing', 'you');
        await arrives(() => w.said(w.runs[2]), 'the next thing');
        await step(5_000);
        expect(w.runs.map((r) => [r.account, r.commands])).toEqual([['Account 1', []], ['Account 2', ['compact']], ['Account 1', []]]);
        // Nor does one that comes with nothing to do, where a command would run at once.
        w.runs[2]!.events.onTurnEnd?.(REPLIED);
        await step(COOLED_MS);
        w.switchTo(w.B);
        await step(5_000);
        expect(w.host.moveNow('codex')).toBe(1);
        await comes(() => w.runs.length === 4);
        await step(5_000);
        expect(w.runs.slice(2).map((r) => [r.account, r.commands])).toEqual([['Account 1', []], ['Account 2', []]]);
    });

    it('the way back: its turn is not cut, and once that is over it waits for work like any other', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        w.goBack(w.B);
        await step(LONG_MS);
        expect(w.runs).toHaveLength(1);
        expect(w.account(id)).toMatchObject({ movesTo: { whenQuiet: true } });
        w.runs[0]!.events.onUpdate?.(called('build'));
        w.runs[0]!.events.onTurnEnd?.(REPLIED);
        await step(LONG_MS);
        expect(w.runs).toHaveLength(1);
        waits(w, id);
        expect(w.host.following('claude')).toEqual([]);
        w.host.prompt(id, 'the next thing', 'you');
        await arrives(() => w.said(w.runs[1]), 'the next thing');
        expect(w.runs[1]!.account).toBe('Account 2');
    });

    it('the way back, nothing at work: its chat says it follows with its next work', async () => {
        fake();
        const w = world(), id = w.start();
        await worked(w, id);
        w.goBack(w.B);
        await step(500);
        expect(w.chat(id).filter((t) => t.includes(WENT_BACK))).toEqual([`${WENT_BACK} This agent follows with its next work.`]);
    });

    it('moved by the person at once: it moves, and no turn is opened there', async () => {
        fake();
        const w = world(), id = w.start();
        await worked(w, id, ...shell);
        w.switchTo(w.B);
        await step(5_000);
        expect(w.host.moveNow('claude')).toBe(1);
        await comes(() => w.runs.length === 2);
        await step(COOLED_MS);
        expect([w.runs[1]!.account, w.runs[1]!.prompts]).toEqual(['Account 2', []]);
    });

    describe('its account is to be removed', () => {
        type Left = Awaited<ReturnType<SessionHost['leaveFolder']>>;
        const leave = async (w: World): Promise<Left | undefined> => {
            const done: Left[] = [];
            void w.host.leaveFolder(w.A.configDir!).then((r) => { done.push(r); });
            // Ended by the time the disk was given, not by the number of looks: 60 of them are over in a third of a second (Tynn #1605).
            const over = () => done.length > 0;
            await besideTheDisk((ms) => step(40 * ms, over), over);
            return done[0];
        };

        it('those that do nothing move first, one after another, and are given nothing to do there', async () => {
            fake();
            const w = world(), ids = [w.start('atlas'), w.start('vega'), w.start('lyra')];
            for (const id of ids) await worked(w, id);
            w.switchTo(w.B);
            await step(5_000);
            expect(w.host.runningIn(w.A.configDir!)).toBe(3);
            expect(await leave(w)).toEqual({ working: 0, stuck: [] });
            expect(w.host.runningIn(w.A.configDir!)).toBe(0);
            for (const id of ids) expect([w.of(id).map((r) => [r.account, r.resume]), w.of(id)[1]!.prompts]).toEqual([[['Account 1', THREAD], ['Account 2', THREAD]], []]);
        });

        it('Genie reads the usage of the other account just then: that is waited for, and they move', async () => {
            fake();
            let reads = true;
            const w = world({ reads: (account) => reads && account === 'Account 2' }), id = w.start('atlas');
            await worked(w, id);
            w.switchTo(w.B);
            await step(1_000);
            void disk(100).then(() => { reads = false; });
            expect(await leave(w)).toEqual({ working: 0, stuck: [] });
            expect(w.of(id).map((r) => r.account)).toEqual(['Account 1', 'Account 2']);
        });

        it('while one works there nobody is moved for it, and the count is of those that work', async () => {
            fake();
            const w = world(), idle = w.start('atlas'), busy = w.start('vega');
            await worked(w, idle);
            w.host.prompt(busy, 'work', 'you');
            w.of(busy)[0]!.events.onUpdate?.(call('edit', 'Edit notes.md', 'edit', { file_path: 'notes.md' }));
            w.switchTo(w.B);
            await step(1_000);
            expect(await leave(w)).toEqual({ working: 1, stuck: [] });
            expect([w.of(idle).length, w.of(busy).length]).toEqual([1, 1]);
        });

        it('one that does not start on the other account is back in its own, and is named with why', async () => {
            fake();
            const w = world({ failOn: 'Account 2' }), id = w.start('atlas');
            await worked(w, id);
            w.switchTo(w.B);
            await step(1_000);
            expect(await leave(w)).toEqual({ working: 0, stuck: [{ name: 'atlas', why: 'it could not start on Account 2: Genie could not start claude: its command was not found' }] });
            expect(w.of(id).map((r) => r.account)).toEqual(['Account 1', 'Account 2', 'Account 1']);
            expect(w.host.runningIn(w.A.configDir!)).toBe(1);
        });

        it('one whose old process does not end is named too', async () => {
            fake();
            const w = world({ keepsRunning: true }), id = w.start('atlas');
            await worked(w, id);
            w.switchTo(w.B);
            await step(1_000);
            expect(await leave(w)).toEqual({ working: 0, stuck: [{ name: 'atlas', why: 'its old process did not end' }] });
            expect(w.host.runningIn(w.A.configDir!)).toBe(1);
        });
    });
});

describe('the words', () => {
    it('it switches with its next work, and nothing about that is wrong', () => {
        const line = accountLine({ label: 'Account 1', movesTo: 'Account 2', withWork: true });
        expect([line.words, line.warn]).toEqual(['Switching to Account 2 with its next work', false]);
        expect(line.title).toContain('stays on Account 1 until there is something for it to do');
    });
});
