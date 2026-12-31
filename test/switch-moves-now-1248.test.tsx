import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { alertsBetween, type Alert, type AlertSnapshot } from '../src/core/alert-diff.js';
import { accountWords } from '../src/core/dashboard-view.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { agentRowFor, type LiveSession } from '../src/core/roster.js';
import type { DriverEvents, SessionDriver, TurnOutcomeLike } from '../src/core/session.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ChatFlyout } from '../src/renderer/components/ChatFlyout.js';
import { besideTheDisk, readLimitInRealTime } from './helpers/disk-and-clock.js';

/**
 * A SWITCH OF ACCOUNTS MOVES EVERY AGENT, BUSY ONES TOO (Tynn #1248; the owner: "Why does switching accounts not actually switch
 * the account?"). An agent moved only when all its work was over, so one that is always busy stayed on the old account for hours.
 *
 * Now each that works moves at the end of the tool call it is in, and after 30 seconds at the latest (one that does nothing goes with its
 * next work: test/idle-waits-1480.test.ts); one with background agents or shells at work is held by them
 * (Tynn #1542, test/switch-keeps-helpers-1542.test.tsx), and what a move does cut is handed to the new run; and the header and the chat say each step: switching, restarting, running, or why not.
 *
 * The clock is faked for setTimeout only; `clock` counts what it was stepped by. Fixtures name no person.
 */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const PROVIDERS = ['claude', 'codex'] as const;
type Provider = (typeof PROVIDERS)[number];
const REPLIED: TurnOutcomeLike = { stopReason: 'end_turn', isError: false, raw: 'end_turn' };
const STEP_S = 30, EDIT_S = 60, GAP_MS = 1_500;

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
const byLimit = { stopReason: null, isError: true, raw: 'error_during_execution', failure: { kind: 'rate_limit', reason: 'rate_limit' } } as TurnOutcomeLike;

interface Run { agent: string; account: string | undefined; resume: string | null; prompts: unknown[]; events: DriverEvents; killed: boolean; at: number; ready: (ok: boolean) => void; up: (ok: boolean) => void }

/** Ends every host. While the clock is faked it goes on: a write waiting for the thread's lock waits on it, and would wait for ever on a clock put away. */
const endHosts = async (hosts: SessionHost[]): Promise<void> => {
    const ended = (async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } })();
    let on = true;
    void ended.catch(() => undefined).then(() => { on = false; });
    while (on && vi.isFakeTimers()) { await vi.advanceTimersByTimeAsync(50); await new Promise((r) => { setImmediate(r); }); }
    vi.useRealTimers();
    await ended;
};

describe('a switch of accounts', { timeout: 60_000 }, () => {
    let dir: string, clock = 0;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1248-')); clock = 0; });
    afterEach(async () => {
        await endHosts(hosts);
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    function world(options: { provider?: Provider; failOn?: string | ((account: string | undefined, run: number) => boolean); deferred?: boolean; initializes?: boolean; keepsRunning?: boolean; blocked?: () => string | null } = {}) {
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
            let running = false, settle!: (ok: boolean) => void;
            const ready = new Promise<void>((ok, no) => { settle = (up) => { if (up) ok(); else no(new Error('it did not come up')); }; });
            ready.catch(() => undefined);
            // Claude's driver is ready before Claude is up: its answer to `initialize` is what its models come from.
            let answer!: (ok: boolean) => void;
            const models = new Promise<never>((ok, no) => { answer = (up) => { if (up) ok({ models: [], current: null } as never); else no(new Error('it exited before answering')); }; });
            models.catch(() => undefined);
            const run: Run = { agent: agent.id, account: extras?.account?.label, resume, prompts: [], events, killed: false, at: clock, ready: settle, up: answer };
            runs.push(run);
            const driver: SessionDriver = {
                start: () => {
                    if (typeof options.failOn === 'function' ? options.failOn(run.account, runs.length) : options.failOn === run.account) throw new Error('its command was not found');
                    running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' });
                },
                prompt: (content) => { run.prompts.push(content); }, cancel: () => Promise.resolve(),
                kill: () => { run.killed = true; if (!options.keepsRunning) { running = false; processes = processes.filter((p) => p.pid !== pid); } },
                get running() { return running; }, get cliSessionId() { return THREAD; },
                ...(options.deferred && run.account === B.label ? { ready } : {}),
                ...(options.initializes && run.account === B.label ? { modelState: () => models } : {}),
            };
            return driver;
        };
        const host: SessionHost = new SessionHost({
            userData: dir, driverFor, processTree: tree, stopGraceMs: 0, readLater: readLimitInRealTime, activeAccount: () => active, threadInAccount: () => 'present',
            ...(options.blocked ? { launchBlocked: options.blocked } : {}),
        });
        hosts.push(host);
        const start = (name = 'atlas'): AgentId => {
            const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider, name }), threadId: THREAD, permissions: 'ask' };
            expect(host.start(record, dir)).toEqual({ ok: true });
            return record.id;
        };
        // What genie-host does on a switch.
        const switchTo = (to: AccountRecord) => { active = to; host.accountChanged(provider); host.accountSwitched(provider, { account: to, headroom: null }); };
        /** The same, and nobody waits for work: the person moves them now. */
        const moveTo = (to: AccountRecord) => { switchTo(to); host.moveNow(provider); };
        const of = (id: AgentId) => runs.filter((r) => r.agent === id);
        const said = (run: Run | undefined) => (run?.prompts ?? []).map(textOf).join('\n');
        const account = (id: AgentId) => host.probe(id)?.account as Record<string, unknown> | undefined;
        const thread = (id: AgentId) => chatThreadFrom({ agent: { id, name: 'atlas', provider, fidelity: 'declared', cwd: dir }, session: host.probe(id), turns: 1, cost: null, refusal: null, rows: host.ledgerFor(id) } as unknown as AgentDetail, id, [], () => Date.now());
        const chat = (id: AgentId) => thread(id).messages.map((m) => m.text);
        /** What the chat's end says the agent is doing. */
        const last = (id: AgentId) => thread(id).activity?.words ?? '';
        /** What every window is shown of these agents at each change, as the alerts and the red marks read it. */
        const watch = (...ids: AgentId[]) => {
            const seen = { states: [] as string[], reasons: [] as (string | null)[], alerts: [] as Alert[], refused: 0 };
            let before: AlertSnapshot | null = null;
            const look = () => {
                const agents = ids.map((id) => agentRowFor({ ...agentRecord({ id, workspaceId: 'workspace', provider, name: 'atlas' }), permissions: 'ask' }, host.probe(id), () => Date.now()));
                const now = { deckItems: [], agents } as unknown as AlertSnapshot;
                seen.alerts.push(...alertsBetween(before, now));
                before = now;
                for (const a of agents) { seen.states.push(a.state); seen.reasons.push(a.reason); }
                seen.refused += ids.filter((id) => host.refusals.has(id)).length;
            };
            host.subscribe(look);
            look();
            return { seen, look };
        };
        return { A, B, host, runs, start, switchTo, moveTo, of, said, account, thread, chat, last, watch };
    }

    const fake = () => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); };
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

    describe.each(PROVIDERS)('%s', (provider) => {
        it('in a call: nothing is cut while it runs, the agent moves as it ends, and carries on with no message from the person', async () => {
            fake();
            const w = world({ provider }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(build);
            w.switchTo(w.B);
            await step(20_000);
            expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
            w.runs[0]!.events.onUpdate?.(called('build'));
            await step(1_000, () => w.runs.length === 2);
            expect(w.runs.map((r) => [r.account, r.resume])).toEqual([['Account 1', THREAD], ['Account 2', THREAD]]);
            await arrives(() => w.said(w.runs[1]), 'carry on from where you left off');
            expect(w.said(w.runs[1])).toContain(provider === 'codex' ? 'the active Codex account changed' : 'the active Claude account changed');
            // The call had ended: nothing is said of it.
            expect(w.said(w.runs[1])).not.toContain('npm run build');
        });

        it('a call that runs for longer is ended after 30 seconds, and the new run is told which and that it was cut', async () => {
            fake();
            const w = world({ provider }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(build);
            w.switchTo(w.B);
            await step(STEP_S * 1_000 - 1_000);
            expect(w.runs).toHaveLength(1);
            await step(2_000, () => w.runs.length === 2);
            expect(w.runs[1]?.account).toBe('Account 2');
            await arrives(() => w.said(w.runs[1]), 'npm run build');
            expect(w.said(w.runs[1])).toMatch(/stopped part-way.*check what it left/i);
        });

        it('a file edit is not cut at 30 seconds: it is waited for', async () => {
            fake();
            const w = world({ provider }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(call('edit', 'Edit notes.md', 'edit', { file_path: 'notes.md' }));
            w.switchTo(w.B);
            await step(STEP_S * 1_000 + 10_000);
            expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
            w.runs[0]!.events.onUpdate?.(called('edit'));
            await step(1_000, () => w.runs.length === 2);
            expect(w.runs).toHaveLength(2);
        });

        it('an edit that never ends holds the agent no longer than a minute more', async () => {
            fake();
            const w = world({ provider }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(call('edit', 'Edit notes.md', 'edit', { file_path: 'notes.md' }));
            w.switchTo(w.B);
            await step((STEP_S + EDIT_S) * 1_000 - 1_000);
            expect(w.runs).toHaveLength(1);
            await step(2_000, () => w.runs.length === 2);
            expect(w.runs).toHaveLength(2);
        });

        it('a waiting approval is still there: the answer reaches the process that asked, and the agent moves after that call', async () => {
            fake();
            const w = world({ provider }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(build);
            let answer: unknown = null;
            void w.runs[0]!.events.onRequestPermission?.({ toolCall: { title: 'npm run build' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] }).then((o) => { answer = o; });
            w.switchTo(w.B);
            await step((STEP_S + EDIT_S) * 1_000 + 30_000);
            expect([w.runs.length, w.runs[0]!.killed, w.host.probe(id)?.pendingApproval !== null]).toEqual([1, false, true]);
            expect(w.account(id)).toMatchObject({ label: 'Account 1', movesTo: { label: 'Account 2', after: 'answer' } });
            expect(w.host.answerApproval(id, 'allow')).toEqual({ ok: true });
            await step(5_000);
            // The answered call gets its own time: it is not cut because the person took long.
            expect([w.runs.length, JSON.stringify(answer)]).toEqual([1, expect.stringContaining('allow')]);
            w.runs[0]!.events.onUpdate?.(called('build'));
            await step(1_000, () => w.runs.length === 2);
            expect(w.runs[1]?.account).toBe('Account 2');
        });

        it('what the person sends while it switches goes to the new account, once', async () => {
            fake();
            const w = world({ provider }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(build);
            w.switchTo(w.B);
            expect(w.host.promptWith(id, 'and look at this', [], 'you')).toEqual({ ok: true });
            await step(500);
            w.runs[0]!.events.onUpdate?.(called('build'));
            await step(1_000, () => w.runs.length === 2);
            await arrives(() => w.said(w.runs[1]), 'and look at this');
            expect([w.said(w.runs[0]).includes('and look at this'), w.said(w.runs[1]).split('and look at this').length]).toEqual([false, 2]);
        });

        it('switched back before it moved: it stays where it is, and what waited goes on there', async () => {
            fake();
            const w = world({ provider }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(build);
            w.switchTo(w.B);
            w.host.promptWith(id, 'and look at this', [], 'you');
            await step(500);
            w.switchTo(w.A);
            await step(500);
            w.runs[0]!.events.onUpdate?.(called('build'));
            w.runs[0]!.events.onTurnEnd?.(REPLIED);
            await arrives(() => w.said(w.runs[0]), 'and look at this');
            await step(STEP_S * 1_000 + 5_000);
            expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        });
    });

    it('one mid-turn is on the new account within 30 seconds; one with a background agent and one with a background shell are held by them (Tynn #1542), and "Move now" moves both, on their conversations, told what was stopped', async () => {
        fake();
        const w = world(), ids = [w.start('atlas'), w.start('wren'), w.start('kora')];
        for (const id of ids) w.host.prompt(id, 'work', 'you');
        w.of(ids[0]!)[0]!.events.onUpdate?.(build);
        w.of(ids[1]!)[0]!.events.onUpdate?.(subagent);
        for (const u of shell) w.of(ids[2]!)[0]!.events.onUpdate?.(u);
        w.of(ids[1]!)[0]!.events.onTurnEnd?.(REPLIED);
        w.switchTo(w.B);
        await step(STEP_S * 1_000 + ids.length * GAP_MS);
        expect(ids.map((id) => w.of(id).length)).toEqual([2, 1, 1]);
        expect(w.host.moveNow('claude')).toBe(2);
        const all = () => ids.every((id) => w.of(id).length === 2);
        await step(ids.length * GAP_MS + 1_000, all);
        expect(ids.map((id) => w.of(id).map((r) => [r.account, r.resume]))).toEqual(ids.map(() => [['Account 1', THREAD], ['Account 2', THREAD]]));
        await arrives(() => w.said(w.of(ids[0]!)[1]), 'carry on from where you left off');
        await arrives(() => w.said(w.of(ids[1]!)[1]), `${SUB.id}: ${SUB.description}`);
        expect(w.said(w.of(ids[1]!)[1])).toContain('SendMessage');
        await arrives(() => w.said(w.of(ids[2]!)[1]), 'npm run watch');
        expect(w.said(w.of(ids[2]!)[1])).toMatch(/Start each one again/);
        expect(w.host.stillOn('claude')).toEqual([]);
    });

    it('twenty agents at work, switched at once, do not start in the same second, and all move', async () => {
        fake();
        const w = world(), ids = Array.from({ length: 20 }, (_, i) => w.start(`agent${i}`));
        for (const id of ids) { w.host.prompt(id, 'work', 'you'); w.of(id)[0]!.events.onUpdate?.(says('Looking')); }
        w.switchTo(w.B);
        await step(20 * GAP_MS + 2_000, () => w.runs.length === 40);
        const at = ids.map((id) => w.of(id)[1]?.at ?? -1).sort((a, b) => a - b);
        expect(at[0]).toBeGreaterThanOrEqual(0);
        const gaps = at.slice(1).map((t, i) => t - at[i]!);
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(GAP_MS - 100);
        expect(Math.max(...gaps)).toBeLessThanOrEqual(GAP_MS + 200);
    });

    it('a message Claude was given mid-turn is not in Genie’s words to the new run: it comes by itself, or stays in the chat when nothing says whether it was read (Tynn #1214)', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        w.host.prompt(id, 'use the blue one', 'you');
        expect(w.said(w.runs[0])).toContain('use the blue one');
        w.switchTo(w.B);
        w.runs[0]!.events.onUpdate?.(called('build'));
        await step(1_000, () => w.runs.length === 2);
        await arrives(() => w.said(w.runs[1]), 'carry on from where you left off');
        // This world has no file of the conversation to look in.
        expect(w.said(w.runs[1])).not.toContain('use the blue one');
        expect(w.host.ledgerFor(id).flatMap((r) => (r.event.kind === 'prompt_delivery' ? [r.event.status] : []))).toContain('unconfirmed');
    });

    it('the turn that opened just before the switch is not cut before the agent has begun it', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.switchTo(w.B);
        await step(5_000);
        expect(w.runs).toHaveLength(1);
        w.runs[0]!.events.onUpdate?.(says('Looking'));
        await step(1_000, () => w.runs.length === 2);
        expect(w.runs).toHaveLength(2);
    });

    it('cut by the old account\'s limit with nothing waiting: it carries on on the new one', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        for (const u of shell) w.runs[0]!.events.onUpdate?.(u);
        w.runs[0]!.events.onUpdate?.(spent);
        w.runs[0]!.events.onTurnEnd?.(byLimit);
        await step(200);
        expect(w.host.probe(id)?.limit).toMatchObject({ state: 'paused' });
        w.switchTo(w.B);
        await step(1_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        // What ran in the background is asked for first, in a turn of its own, and once more when nothing of it came (Tynn #1119).
        await arrives(() => w.said(w.runs[1]), 'npm run watch');
        expect(w.said(w.runs[1])).not.toContain('carry on from where you left off');
        w.runs[1]!.events.onUpdate?.(says('Yes.'));
        w.runs[1]!.events.onTurnEnd?.(REPLIED);
        await arrives(() => w.said(w.runs[1]), 'Genie sees no sign that these were started again');
        w.runs[1]!.events.onUpdate?.(says('Yes.'));
        w.runs[1]!.events.onTurnEnd?.(REPLIED);
        await arrives(() => w.said(w.runs[1]), 'carry on from where you left off');
    });

    it('stopped by the person: it moves, and is not set to work; it is told what was stopped with its next message', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(subagent);
        w.host.cancel(id);
        w.runs[0]!.events.onTurnEnd?.({ stopReason: 'cancelled', isError: false, raw: 'cancelled' });
        w.moveTo(w.B);
        await step(STEP_S * 1_000 + 2_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await step(3_000);
        expect(w.runs[1]!.prompts).toEqual([]);
        w.host.promptWith(id, 'go on', [], 'you');
        await arrives(() => w.said(w.runs[1]), 'go on');
        expect(w.said(w.runs[1])).toContain(SUB.id);
    });

    it('its last turn failed: the failure stays on screen, and it says it switches with its next message', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onTurnEnd?.({ stopReason: 'end_turn', isError: true, raw: 'broke' });
        w.switchTo(w.B);
        await step(STEP_S * 1_000 + 2_000);
        expect(w.runs).toHaveLength(1);
        expect(w.account(id)).toMatchObject({ movesTo: { label: 'Account 2', after: 'message' } });
        expect(w.host.stillOn('claude')).toEqual([expect.objectContaining({ count: 1, after: 'message' })]);
    });

    it('while someone signs in to the new account: it says so, and its call is not cut for it afterwards', async () => {
        fake();
        let signingIn: string | null = 'signing in';
        const w = world({ blocked: () => signingIn }), id = ((): AgentId => { signingIn = null; const made = w.start(); signingIn = 'signing in'; return made; })();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        w.switchTo(w.B);
        await step(STEP_S * 1_000 + 5_000);
        expect(w.account(id)).toMatchObject({ movesTo: { after: 'account' } });
        signingIn = null;
        w.host.launchUnblocked();
        await step(5_000);
        expect(w.runs).toHaveLength(1);
        await step(STEP_S * 1_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
    });

    describe('each step is said, in the header and in the chat', () => {
        it('switching, restarting, running', async () => {
            fake();
            const w = world({ deferred: true }), id = w.start(), read: (LiveSession | null)[] = [];
            // What a window reads each time it is told that something changed.
            w.host.subscribe((changed) => { if (changed === id) read.push(w.host.probe(id)); });
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(build);
            w.switchTo(w.B);
            await step(500);
            expect(w.account(id)).toEqual({ id: w.A.id, label: 'Account 1', movesTo: { id: w.B.id, label: 'Account 2' } });
            w.runs[0]!.events.onUpdate?.(called('build'));
            await step(1_000, () => w.runs.length === 2);
            // Between the two processes there is no session to read; the windows still see where it is going.
            expect(read).toContainEqual(expect.objectContaining({ running: false, starting: true, account: { id: w.B.id, label: 'Account 2', restarting: true } }));
            expect(read).not.toContain(null);
            await step(200);
            expect(w.account(id)).toEqual({ id: w.B.id, label: 'Account 2', restarting: true });
            // While it goes on the chat's end says it, once (Tynn #1549); the line in the chat is the record of it.
            await arrives(() => w.last(id), 'Switching to Account 2');
            // Recorded already, and read back from the disk: only the chat leaves it out for now.
            await arrives(() => JSON.stringify(w.host.ledgerFor(id)), 'Restarting on Account 2.');
            expect(w.chat(id).join('\n')).not.toContain('Restarting on Account 2');
            expect(w.chat(id).join('\n')).not.toContain('Running on Account 2');
            w.runs[1]!.ready(true);
            await arrives(() => w.chat(id).join('\n'), 'Running on Account 2 now.');
            expect(w.account(id)).toEqual({ id: w.B.id, label: 'Account 2' });
            // Once each, in that order.
            const steps = w.chat(id).filter((t) => /on Account 2/.test(t));
            expect(steps).toEqual(['Restarting on Account 2.', 'Running on Account 2 now.']);
        });

        it.each([['refused at once', false], ['ended while starting', true]] as const)('%s on the new account: it is back on the old one, and the chat and the header say why', async (_how, deferred) => {
            fake();
            const w = world(deferred ? { deferred } : { failOn: 'Account 2' }), id = w.start();
            w.moveTo(w.B);
            await step(1_000, () => w.runs.length === 2);
            if (deferred) {
                w.runs[1]!.events.onProtocolError?.('its command was not found', { recoverable: false });
                w.runs[1]!.ready(false);
            }
            await comes(() => w.runs.length === 3);
            expect(w.runs[2]?.account).toBe('Account 1');
            await arrives(() => w.chat(id).join('\n'), 'its command was not found');
            expect(w.chat(id).join('\n')).toMatch(/could not start on Account 2/);
            expect(JSON.stringify(w.account(id)?.['stays'])).toContain('its command was not found');
            expect(w.chat(id).join('\n')).not.toContain('Running on Account 2');
        });

        it('Claude quits before it has answered on the new account: never called running there, back on the old one, and why', async () => {
            fake();
            const w = world({ deferred: true, initializes: true }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(says('Looking'));
            w.switchTo(w.B);
            await comes(() => w.runs.length === 2);
            w.runs[1]!.ready(true);
            await step(3_000);
            // Its driver is ready; Claude itself has not answered yet.
            expect(w.account(id)).toEqual({ id: w.B.id, label: 'Account 2', restarting: true });
            expect(w.chat(id).join('\n')).not.toContain('Running on Account 2');
            w.runs[1]!.events.onStderr?.('This account may not be used here');
            w.runs[1]!.events.onProtocolError?.('Claude exited before permission-hook initialization completed', { recoverable: false });
            w.runs[1]!.up(false);
            await step(100);
            w.runs[1]!.events.onExit?.(1, null);
            await comes(() => w.runs.length === 3);
            expect(w.runs.map((r) => [r.account, r.resume]).slice(2)).toEqual([['Account 1', THREAD]]);
            await arrives(() => w.chat(id).join('\n'), 'could not start on Account 2: This account may not be used here');
            expect(JSON.stringify(w.account(id)?.['stays'])).toContain('This account may not be used here');
            expect(w.chat(id).join('\n')).not.toContain('Running on Account 2');
            // What the move cut goes on there.
            await arrives(() => w.said(w.runs[2]), 'carry on from where you left off');
        });

        it('CONTROL: Claude answers on the new account: then it is running there, and is told what the move cut', async () => {
            fake();
            const w = world({ deferred: true, initializes: true }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(says('Looking'));
            w.switchTo(w.B);
            await comes(() => w.runs.length === 2);
            w.runs[1]!.ready(true);
            await step(3_000);
            w.runs[1]!.up(true);
            await arrives(() => w.chat(id).join('\n'), 'Running on Account 2 now.');
            await arrives(() => w.said(w.runs[1]), 'carry on from where you left off');
            expect([w.runs.length, w.account(id)]).toEqual([2, { id: w.B.id, label: 'Account 2' }]);
        });

        it('a message typed before Claude has answered is held, and goes to the account it came back to when Claude quits', async () => {
            fake();
            const w = world({ deferred: true, initializes: true }), id = w.start();
            w.moveTo(w.B);
            await comes(() => w.runs.length === 2);
            w.runs[1]!.ready(true);
            await step(1_000);
            w.host.prompt(id, 'typed while it waits', 'you');
            await step(2_000);
            // It waits in the chat: the process that may quit is not given it.
            expect(w.chat(id).join('\n')).toContain('typed while it waits');
            expect(w.said(w.runs[1])).not.toContain('typed while it waits');
            w.runs[1]!.events.onProtocolError?.('Claude exited before permission-hook initialization completed', { recoverable: false });
            w.runs[1]!.up(false);
            w.runs[1]!.events.onExit?.(1, null);
            await comes(() => w.runs.length === 3);
            await arrives(() => w.said(w.runs[2]), 'typed while it waits');
            await step(2_000);
            expect(w.said(w.runs[2]).split('typed while it waits')).toHaveLength(2);
        });

        it('a message typed before Claude has answered reaches it once, as soon as it has', async () => {
            fake();
            const w = world({ deferred: true, initializes: true }), id = w.start();
            w.moveTo(w.B);
            await comes(() => w.runs.length === 2);
            w.runs[1]!.ready(true);
            await step(1_000);
            w.host.prompt(id, 'typed while it waits', 'you');
            await step(2_000);
            expect(w.said(w.runs[1])).not.toContain('typed while it waits');
            w.runs[1]!.up(true);
            await arrives(() => w.said(w.runs[1]), 'typed while it waits');
            await step(2_000);
            expect([w.runs.length, w.said(w.runs[1]).split('typed while it waits').length]).toEqual([2, 2]);
        });

        it('it runs and never answers: waited for 30 seconds, and then it is given what waits', async () => {
            fake();
            const w = world({ deferred: true, initializes: true }), id = w.start();
            w.moveTo(w.B);
            await comes(() => w.runs.length === 2);
            w.runs[1]!.ready(true);
            await step(1_000);
            w.host.prompt(id, 'typed while it waits', 'you');
            await step(25_000);
            expect(w.account(id)).toEqual({ id: w.B.id, label: 'Account 2', restarting: true });
            await step(6_000);
            await arrives(() => w.said(w.runs[1]), 'typed while it waits');
            expect(w.account(id)).toEqual({ id: w.B.id, label: 'Account 2' });
        });

        it('it failed and its process does not end: it goes back all the same', async () => {
            fake();
            const w = world({ deferred: true, initializes: true }), id = w.start();
            w.moveTo(w.B);
            await comes(() => w.runs.length === 2);
            w.runs[1]!.ready(true);
            await step(1_000);
            w.runs[1]!.events.onProtocolError?.('This account may not be used here', { recoverable: false });
            w.runs[1]!.up(false);
            await step(6_000);
            await comes(() => w.runs.length === 3);
            expect(w.runs.map((r) => r.account)).toEqual(['Account 1', 'Account 2', 'Account 1']);
            expect(w.chat(id).join('\n')).not.toContain('Running on Account 2');
        });

        it('switched back while it waits: it moves back once Claude has answered, and the message goes there', async () => {
            fake();
            const w = world({ deferred: true, initializes: true }), id = w.start();
            w.moveTo(w.B);
            await comes(() => w.runs.length === 2);
            w.runs[1]!.ready(true);
            await step(1_000);
            w.host.prompt(id, 'typed while it waits', 'you');
            w.switchTo(w.A);
            await step(1_000);
            w.runs[1]!.up(true);
            await comes(() => w.runs.length === 3);
            expect(w.runs.map((r) => r.account)).toEqual(['Account 1', 'Account 2', 'Account 1']);
            await arrives(() => w.said(w.runs[2]), 'typed while it waits');
            expect(w.said(w.runs[1])).not.toContain('typed while it waits');
        });

        it.each([['refused at once', 'spawn'], ['ended while starting', 'start'], ['quit before it answered', 'answer']] as const)('%s, and it went back: at no moment is it Broken, nothing is alerted, and the host says one agent stayed', async (_how, at) => {
            fake();
            const w = world(at === 'spawn' ? { failOn: 'Account 2' } : { deferred: true, initializes: at === 'answer' }), id = w.start();
            const { seen, look } = w.watch(id);
            w.moveTo(w.B);
            await comes(() => w.runs.length >= 2);
            if (at !== 'spawn') {
                const run = w.runs[1]!;
                if (at === 'answer') { run.ready(true); await step(1_000); }
                run.events.onStderr?.('This account may not be used here');
                run.events.onProtocolError?.('Claude exited before it answered', { recoverable: false });
                look();
                run.events.onExit?.(1, null);
                look();
                if (at === 'answer') run.up(false); else run.ready(false);
            }
            await comes(() => w.runs.length === 3);
            await arrives(() => w.chat(id).join('\n'), 'could not start on Account 2');
            look();
            expect(w.runs.map((r) => r.account)).toEqual(['Account 1', 'Account 2', 'Account 1']);
            expect(seen.states).not.toContain('broken');
            expect(seen.states).not.toContain('stopped');
            expect([seen.alerts, seen.refused]).toEqual([[], 0]);
            expect(w.host.failedMoves()).toMatchObject([{ provider: 'claude', to: { id: w.B.id, label: 'Account 2' }, from: ['Account 1'], count: 1 }]);
        });

        it('three agents went back: one entry for the switch, with how many and why; the next switch clears it', async () => {
            fake();
            const w = world({ failOn: 'Account 2' }), ids = [w.start('atlas'), w.start('vega'), w.start('lyra')];
            const { seen } = w.watch(...ids);
            w.moveTo(w.B);
            await comes(() => w.host.failedMoves()[0]?.count === 3);
            const [one, ...more] = w.host.failedMoves();
            expect([one!.count, one!.from, one!.said.length, more]).toEqual([3, ['Account 1'], 1, []]);
            expect(one!.said[0]).toContain('its command was not found');
            expect(seen.alerts).toEqual([]);
            w.switchTo(w.A);
            await step(500);
            expect(w.host.failedMoves()).toEqual([]);
            await step(500);
            w.moveTo(w.B);
            await comes(() => w.host.failedMoves()[0]?.count === 3);
            expect(w.host.failedMoves()[0]!.at).toBeGreaterThan(one!.at);
        });

        it('CONTROL: it cannot start where it came from either: that one is Broken, once, with why, and is no agent that stays', async () => {
            fake();
            const w = world({ failOn: (_account, run) => run > 1 }), id = w.start();
            const { seen, look } = w.watch(id);
            w.moveTo(w.B);
            await comes(() => w.runs.length === 3);
            await comes(() => { look(); return seen.states.at(-1) === 'broken'; });
            expect(seen.states.at(-1)).toBe('broken');
            expect(seen.reasons.at(-1)).toContain('its command was not found');
            expect(seen.alerts.map((a) => [a.kind, a.agentId])).toEqual([['broken', id]]);
            expect(w.host.failedMoves()).toEqual([]);
            // Started again by the person, nothing is left of it.
            expect(w.host.probe(id)?.running).toBe(false);
        });

        it('CONTROL: an agent that breaks with no move under way is Broken as before', async () => {
            fake();
            const w = world(), id = w.start();
            const { seen, look } = w.watch(id);
            w.runs[0]!.events.onProtocolError?.('it broke', { recoverable: false });
            w.runs[0]!.events.onExit?.(1, null);
            look();
            expect(seen.states.at(-1)).toBe('broken');
            expect(seen.alerts.map((a) => a.kind)).toEqual(['broken']);
        });

        it('a turn cut for a move that failed carries on where it came back', async () => {
            fake();
            const w = world({ failOn: 'Account 2' }), id = w.start();
            w.host.prompt(id, 'work', 'you');
            w.runs[0]!.events.onUpdate?.(says('Looking'));
            w.switchTo(w.B);
            await comes(() => w.runs.length === 3);
            await arrives(() => w.said(w.runs[2]), 'carry on from where you left off');
            expect(w.said(w.runs[2])).toMatch(/could not .*Account 2/);
        });

        it('its old process could not be ended: the person is told, and no second one is started', async () => {
            fake();
            const w = world({ keepsRunning: true }), id = w.start();
            w.moveTo(w.B);
            await step(60_000, () => w.host.refusals.has(id));
            expect(w.host.refusals.get(id)).toMatch(/still running/);
            expect(w.runs).toHaveLength(1);
        });

        it('an agent that stays says so in its chat, not only in its stream', async () => {
            fake();
            const w = world({ failOn: 'Account 2' }), id = w.start();
            w.moveTo(w.B);
            await arrives(() => w.chat(id).join('\n'), 'keeps running on Account 1');
        });
    });
});

const session = (account: unknown): LiveSession => ({ running: true, turnState: 'working', inTurn: true, startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null, account }) as unknown as LiveSession;
const OPS = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null } as unknown as AgentOpsProps;
const header = (s: LiveSession) => renderToStaticMarkup(<AgentView agent={{ id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }} session={s} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => 1} workspace={{ id: 'w', name: 'W', path: '/w' }} log={[]} ops={OPS} onMoveNow={() => {}} />);
const chatOf = (s: LiveSession) => {
    const thread = chatThreadFrom({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: s, turns: 1, cost: null, refusal: null, rows: [] } as unknown as AgentDetail, 'a1', [], () => 1);
    return { line: thread.account, html: renderToStaticMarkup(<ChatFlyout thread={thread as never} onSend={() => {}} onClose={() => {}} />) };
};
const ON = { id: 'a', label: 'Account 1' }, TO = { id: 'b', label: 'Account 2' };

describe('the words', () => {
    it.each([
        ['switching', { ...ON, movesTo: TO }, 'Switching to Account 2'],
        ['after an answer', { ...ON, movesTo: { ...TO, after: 'answer' } }, 'Switching to Account 2 after you answer'],
        ['with the next message', { ...ON, movesTo: { ...TO, after: 'message' } }, 'Switching to Account 2 with your next message'],
        ['once the account is ready', { ...ON, movesTo: { ...TO, after: 'account' } }, 'Switching to Account 2 once it is ready'],
        ['restarting', { ...TO, restarting: true }, 'Restarting on Account 2'],
        ['there', TO, 'On Account 2'],
    ] as const)('%s: the header, the chat and the Dashboard say it, with no "until idle" and no second button', (_state, account, words) => {
        const s = session(account), html = header(s), chat = chatOf(s);
        expect(/data-agent-runs-on[^>]*>([^<]*)</.exec(html)?.[1]).toBe(words);
        expect(/data-chat-account[^>]*>([^<]*)</.exec(chat.html)?.[1]?.toLowerCase()).toBe(`· ${words.toLowerCase()}`);
        expect(accountWords(chat.line)?.words).toBe(words);
        for (const text of [html, chat.html]) {
            expect(text).not.toMatch(/until idle|next idle|current work is idle/);
            expect(text).not.toContain('data-action="move-now"');
        }
    });
});
