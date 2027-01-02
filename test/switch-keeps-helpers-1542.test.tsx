import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { accountLine, holdWords } from '../src/core/account-move.js';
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
 * A SWITCH OF ACCOUNTS CUTS NONE OF AN AGENT'S HELPERS (Tynn #1542; the owner: "why is account switching still killing helpers"). While the
 * account it is on has room it goes on there until they are done, and says what holds it; a command holds it for 30 minutes at the most
 * (test/move-hold-1542.test.ts has the whole rule). Out of room, it moves at once and starts them again by itself.
 *
 * The rig is switch-moves-now-1248.test.tsx's, with the clock faked for the date too. Fixtures name no person.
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

describe('a switch while helpers are at work', { timeout: 60_000 }, () => {
    let dir: string, clock = 0;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1542-')); clock = 0; });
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
        return { A, B, host, runs, start, switchTo, moveTo, of, said, account, thread, chat, watch };
    }

    const fake = () => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }); };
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

    const MIN = 60_000;
    const SUB_OVER = task({ event: 'ended', taskId: SUB.id, toolUseId: 'toolu_sub', status: 'completed', summary: 'Done.' });
    const helper = (id: string) => task({ event: 'started', taskId: id, toolUseId: `toolu_${id}`, taskType: 'local_agent', description: `Work ${id}`, ambient: false });
    const beat = (id: string) => task({ event: 'progress', taskId: id, lastToolName: 'Read' });
    const room = (left: number, status = 'allowed') => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'Rate limit' }, _meta: { 'particle.academy/rate_limit': { status, rateLimitType: 'five_hour', resetsAtMs: Date.now() + 9e6, windows: { five_hour: { utilization: (100 - left) / 100, resetsAtMs: Date.now() + 9e6 } }, raw: {} } } });
    const goes = (w: ReturnType<typeof world>, id: AgentId) => (w.account(id)?.['movesTo'] as { holds?: unknown } | undefined)?.holds;
    /** An agent with work in the background, its own turn over long ago. */
    const with_ = async (w: ReturnType<typeof world>, ...during: Parameters<NonNullable<DriverEvents['onUpdate']>>[0][]): Promise<AgentId> => {
        const id = w.start();
        w.host.prompt(id, 'work', 'you');
        for (const u of during) w.of(id)[0]!.events.onUpdate?.(u);
        w.of(id)[0]!.events.onTurnEnd?.(REPLIED);
        await step(16_000);
        return id;
    };

    /** Claude Code's list of what runs in the background: one the agent waits for in its own turn is not in it. */
    const list = (...tasks: { id: string; type: string }[]) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'tasks' }, _meta: { 'particle.academy/background_tasks': tasks.map(({ id, type }) => ({ taskId: id, taskType: type, description: `Work ${id}` })) } });
    it.each([
        ['waited for', 'nothing else', false, false], ['waited for', 'a command of its own that ends meanwhile', false, true],
        ['in the background', 'nothing else', true, false], ['in the background', 'a command of its own that ends meanwhile', true, true],
    ] as const)('in the middle of the agent’s own turn, with a helper %s and %s: it is not cut, and the agent moves once the helper is done', async (_how, _beside, background, beside) => {
        fake();
        const w = world(), id = w.start(), agent = { id: SUB.id, type: 'local_agent' }, watch = { id: 'bsh1', type: 'local_bash' };
        w.host.prompt(id, 'work', 'you');
        await comes(() => w.runs[0]!.prompts.length > 0);
        const { events } = w.runs[0]!;
        events.onUpdate?.(says('I look into it.'));
        if (beside) { for (const u of shell) events.onUpdate?.(u); events.onUpdate?.(list(watch)); }
        events.onUpdate?.(call('toolu_sub', 'Agent', 'other', { description: SUB.description, run_in_background: background }));
        events.onUpdate?.(task({ event: 'started', taskId: SUB.id, toolUseId: 'toolu_sub', taskType: 'local_agent', description: SUB.description, ambient: false, isBackgrounded: background }));
        if (background) { events.onUpdate?.(list(...(beside ? [watch] : []), agent)); events.onUpdate?.(called('toolu_sub')); events.onUpdate?.(says('It works on that.')); }
        await step(2_000);
        w.switchTo(w.B);
        const held = { helpers: 1, commands: beside ? 1 : 0, until: null };
        expect(goes(w, id)).toEqual(held);
        await step(5_000);
        if (beside) {
            events.onUpdate?.(task({ event: 'ended', taskId: 'bsh1', toolUseId: 'toolu_sh', status: 'completed', summary: 'Done.' }));
            events.onUpdate?.(list(...(background ? [agent] : [])));
        }
        await step(40_000);
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        expect(goes(w, id)).toEqual({ helpers: 1, commands: 0, until: null });
        events.onUpdate?.(SUB_OVER);
        if (background) events.onUpdate?.(list());
        else events.onUpdate?.(called('toolu_sub'));
        events.onUpdate?.(says('The helper is done.'));
        await comes(() => w.of(id).length === 2);
        expect(w.of(id).map((r) => r.account)).toEqual([w.A.label, w.B.label]);
        // It was done: nothing of it is asked for again.
        expect(w.said(w.of(id)[1])).not.toContain(SUB.id);
    });

    it('a helper is not cut: the switch is taken at once, what holds it is said, and the agent moves with its next work once the helper is done', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.switchTo(w.B);
        expect(goes(w, id)).toEqual({ helpers: 1, commands: 0, until: null });
        expect(w.host.stillOn('claude')).toEqual([expect.objectContaining({ count: 1, agentId: id, holds: { helpers: 1, commands: 0, until: null } })]);
        for (let m = 0; m < 3; m += 1) { await step(20 * MIN); w.runs[0]!.events.onUpdate?.(beat(SUB.id)); }
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        w.runs[0]!.events.onUpdate?.(SUB_OVER);
        // Claude opens a turn for the helper's end, and that is work.
        w.runs[0]!.events.onUpdate?.(says('The helper is done.'));
        await step(40_000, () => w.runs.length === 2);
        expect(w.runs[1]).toMatchObject({ account: 'Account 2', resume: THREAD });
        await step(2_000);
        expect(w.host.stillOn('claude')).toEqual([]);
        expect(w.account(id)?.['movesTo']).toBeUndefined();
        expect(w.said(w.runs[1])).not.toContain(SUB.id);
    });

    it('its own turn goes on meanwhile, and what the person sends goes to it there', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.switchTo(w.B);
        w.host.prompt(id, 'what is new?', 'you');
        // At once: it does not wait for a move that may be long in coming.
        expect(w.said(w.runs[0])).toContain('what is new?');
        w.runs[0]!.events.onUpdate?.(build);
        await step(2 * MIN);
        w.runs[0]!.events.onUpdate?.(called('build'));
        w.runs[0]!.events.onTurnEnd?.(REPLIED);
        await step(2 * MIN);
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        expect(w.said(w.runs[0])).toContain('once your helpers and background commands are done');
        expect(w.said(w.runs[0])).toContain('a command holds it for 30 minutes at the most, and helpers you start or continue from now on for 3 hours');
    });

    const runsOn = (model: string) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'init' }, _meta: { 'particle.academy/model': model } });
    /** The week of the account has room, that of one model has not. */
    const opusSpent = () => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'Rate limit' }, _meta: { 'particle.academy/rate_limit': { status: 'allowed', rateLimitType: 'five_hour', resetsAtMs: Date.now() + 9e6, windows: { five_hour: { utilization: 0.3, resetsAtMs: Date.now() + 9e6 }, seven_day_opus: { utilization: 0.99, resetsAtMs: Date.now() + 9e7 } }, raw: {} } } });
    it.each([['claude-sonnet-4-5', false], ['claude-opus-4-1', true]] as const)('the week of Opus is spent, and the agent runs on %s: it moves at once: %s', async (model, moves) => {
        fake();
        const w = world(), id = await with_(w, runsOn(model), subagent, opusSpent());
        w.switchTo(w.B);
        await step(60_000, () => w.runs.length === 2);
        expect(w.runs.map((r) => r.account)).toEqual(moves ? ['Account 1', 'Account 2'] : ['Account 1']);
        if (!moves) expect(goes(w, id)).toEqual({ helpers: 1, commands: 0, until: null });
    });

    it('switched, back, and 40 minutes later switched again: what is at work then holds it anew, with a new latest time', async () => {
        fake();
        const w = world(), id = await with_(w, ...shell);
        w.switchTo(w.B);
        await step(1 * MIN);
        w.switchTo(w.A);
        await step(20 * MIN);
        // Started after the first switch, and before the second.
        w.runs[0]!.events.onUpdate?.(subagent);
        await step(20 * MIN);
        w.switchTo(w.B);
        const until = Date.now() + 30 * MIN;
        expect(goes(w, id)).toEqual({ helpers: 1, commands: 1, until: null });
        await step(2 * MIN);
        w.runs[0]!.events.onUpdate?.(SUB_OVER);
        expect(goes(w, id)).toEqual({ helpers: 0, commands: 1, until });
        await step(20 * MIN);
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
    });

    it('a command holds it for 30 minutes; at work then, it moves and is asked to start the command again', async () => {
        fake();
        const w = world(), id = await with_(w, ...shell);
        w.switchTo(w.B);
        const until = Date.now() + 30 * MIN;
        expect(goes(w, id)).toEqual({ helpers: 0, commands: 1, until });
        w.host.prompt(id, 'go on', 'you');
        await arrives(() => w.said(w.runs[0]), 'go on');
        w.runs[0]!.events.onUpdate?.(says('Working.'));
        await step(until - Date.now() - 1_000);
        expect(w.runs).toHaveLength(1);
        await step(10_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await arrives(() => w.said(w.runs[1]), 'npm run watch');
    });

    it('nothing else at work after the 30 minutes: the command is still not cut, and it moves with its next work', async () => {
        fake();
        const w = world(), id = await with_(w, ...shell);
        w.switchTo(w.B);
        await step(31 * MIN);
        expect([w.runs.length, w.account(id)?.['movesTo']]).toEqual([1, { id: w.B.id, label: 'Account 2', withWork: true }]);
        w.host.prompt(id, 'the next thing', 'you');
        await step(5_000, () => w.runs.length === 2);
        await arrives(() => w.said(w.runs[1]), 'the next thing');
    });

    /** Long waits, where nothing but time goes by. */
    const pass = async (min: number) => { for (let s = 0; s < min * 60; s += 10) { await vi.advanceTimersByTimeAsync(10_000); await new Promise((r) => { setImmediate(r); }); } };

    it('a coordinator that continues its helpers in turn for over an hour: none is cut, and it moves as soon as none is at work', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.switchTo(w.B);
        const latest = Date.now() + 180 * MIN, send = (u: Parameters<NonNullable<DriverEvents['onUpdate']>>[0]) => { w.runs[0]!.events.onUpdate?.(u); };
        const done = (h: string) => task({ event: 'ended', taskId: h, status: 'completed', summary: 'Done.' });
        send(helper('h0')); send(SUB_OVER);
        for (let n = 1; n <= 16; n += 1) { await pass(5); send(helper(`h${n % 3}`)); send(done(`h${(n - 1) % 3}`)); }
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        expect(goes(w, id)).toEqual({ helpers: 1, commands: 0, until: latest });
        send(done('h1'));
        send(says('All of it is done.'));
        await step(40_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await step(2_000);
        expect(w.said(w.runs[1])).not.toContain('Work h');
    });

    it('one started after the switch that goes on past 3 hours: it moves then, and is started again, once', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.switchTo(w.B);
        await pass(1);
        w.runs[0]!.events.onUpdate?.(helper('hlong'));
        w.runs[0]!.events.onUpdate?.(SUB_OVER);
        for (let m = 1; m < 176; m += 25) { await pass(25); w.runs[0]!.events.onUpdate?.(beat('hlong')); }
        expect([w.runs.length, goes(w, id)]).toEqual([1, { helpers: 1, commands: 0, until: expect.any(Number) }]);
        await pass(5);
        await step(3_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await arrives(() => w.said(w.runs[1]), 'hlong');
        expect(w.runs[1]!.prompts).toHaveLength(1);
        expect(w.said(w.runs[1])).not.toContain(SUB.id);
    });

    it('a helper that has stopped and waits on a command of its own: held for 30 minutes, then it is brought back with the command, by itself and once', async () => {
        fake();
        const own = task({ event: 'started', taskId: 'bown', toolUseId: 'toolu_own', taskType: 'local_bash', description: 'Wait for the check', ambient: false, isBackgrounded: true, parentTaskId: SUB.id });
        const w = world(), id = await with_(w, subagent, own, SUB_OVER);
        w.switchTo(w.B);
        expect(goes(w, id)).toMatchObject({ helpers: 0, commands: 1 });
        await step(20 * MIN);
        w.host.prompt(id, 'go on', 'you');
        await arrives(() => w.said(w.runs[0]), 'go on');
        w.runs[0]!.events.onUpdate?.(says('Working.'));
        await step(9 * MIN);
        expect(w.runs).toHaveLength(1);
        await step(2 * MIN, () => w.runs.length === 2);
        await arrives(() => w.said(w.runs[1]), SUB.id);
        expect(w.runs[1]!.prompts).toHaveLength(1);
        expect(w.said(w.runs[1]).split('SendMessage').length).toBeGreaterThan(1);
    });

    it('the old account comes to 3 % left while they work: it moves then, and they are started again with no word from the person', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.runs[0]!.events.onUpdate?.(room(20));
        w.switchTo(w.B);
        w.runs[0]!.events.onUpdate?.(room(4));
        await step(5 * MIN);
        expect(w.runs).toHaveLength(1);
        w.runs[0]!.events.onUpdate?.(room(3));
        await step(3_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await arrives(() => w.said(w.runs[1]), SUB.id);
        expect(w.runs[1]!.prompts).toHaveLength(1);
        expect(w.account(id)?.['movesTo']).toBeUndefined();
    });

    it.each([['3 % left', 3], ['nothing left', 0]])('%s at the switch: it moves at once', async (_what, left) => {
        fake();
        const w = world();
        await with_(w, subagent, room(left));
        w.switchTo(w.B);
        await step(3_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
    });

    it('the old account refuses it while its helper works, with no figure ever read: it moves at once', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.switchTo(w.B);
        await step(MIN);
        expect(w.runs).toHaveLength(1);
        w.host.prompt(id, 'go on', 'you');
        await arrives(() => w.said(w.runs[0]), 'go on');
        w.runs[0]!.events.onTurnEnd?.(byLimit);
        await step(3_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await arrives(() => w.said(w.runs[1]), SUB.id);
    });

    it('another agent on the old account is refused once, with no figure of it: that one moves, and the helpers of this one are not cut', async () => {
        fake();
        const w = world(), id = await with_(w, subagent), other = w.start('boreas');
        w.host.prompt(other, 'work', 'you');
        w.switchTo(w.B);
        w.of(other)[0]!.events.onUpdate?.(build);
        w.of(other)[0]!.events.onTurnEnd?.(byLimit);
        await step(MIN);
        expect(w.of(other).at(-1)?.account).toBe('Account 2');
        expect([w.of(id).length, w.of(id)[0]!.killed]).toEqual([1, false]);
        expect(goes(w, id)).toMatchObject({ helpers: 1 });
    });

    it('the old account is signed out while its helper works: nothing can go on there, so it moves at once', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.switchTo(w.B);
        await step(MIN);
        w.host.prompt(id, 'go on', 'you');
        await arrives(() => w.said(w.runs[0]), 'go on');
        w.runs[0]!.events.onTurnEnd?.({ stopReason: null, isError: true, raw: 'error', failure: { kind: 'auth', reason: 'authentication_failed' } } as TurnOutcomeLike);
        await step(3_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await arrives(() => w.said(w.runs[1]), SUB.id);
    });

    /** What Claude says of a helper whose own request the account refused. */
    const LIMIT = "Agent terminated early due to an API error: You've hit your 5-hour limit · resets 1:23am (UTC) (error type rate_limit, HTTP 429)";
    const failedBy = (summary: string) => task({ event: 'ended', taskId: SUB.id, toolUseId: 'toolu_sub', status: 'failed', summary });

    it('the refusal ends one helper first, and the move cuts the other: both are started again, once, and no failure is told', async () => {
        fake();
        const w = world(), id = await with_(w, subagent, helper('hother'));
        w.switchTo(w.B);
        await step(MIN);
        w.runs[0]!.events.onUpdate?.(failedBy(LIMIT));
        w.runs[0]!.events.onUpdate?.(spent);
        await step(3_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await arrives(() => w.said(w.runs[1]), 'hother');
        expect(w.said(w.runs[1])).toContain(SUB.id);
        for (const u of [subagent, helper('hother')]) w.runs[1]!.events.onUpdate?.(u);
        w.runs[1]!.events.onUpdate?.(says('Both go on.'));
        w.runs[1]!.events.onTurnEnd?.(REPLIED);
        await step(3 * MIN);
        // Asked once to start them again, and then told once to go on with its work (Tynn #1537).
        expect(w.runs[1]!.prompts).toHaveLength(2);
        expect(textOf(w.runs[1]!.prompts[1])).toMatch(/^Go on now with the work you had open before the restart/);
        expect(w.chat(id).join(' ')).toContain('Started again after the restart: 2 helpers.');
        expect(w.chat(id).join(' ')).not.toContain('Helper failed');
    });

    it('the refusal ended its only helper and the agent itself does nothing: it moves at once and starts it again, with no word from the person', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.switchTo(w.B);
        await step(MIN);
        w.runs[0]!.events.onUpdate?.(failedBy(LIMIT));
        w.runs[0]!.events.onUpdate?.(spent);
        await step(5_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await arrives(() => w.said(w.runs[1]), SUB.id);
        expect(w.account(id)?.['movesTo']).toBeUndefined();
    });

    it('Move now: it goes, and starts its helper again', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.switchTo(w.B);
        await step(MIN);
        expect(w.host.moveNow('claude', id)).toBe(1);
        await step(3_000, () => w.runs.length === 2);
        await arrives(() => w.said(w.runs[1]), SUB.id);
    });

    it('switched back before it moved: nothing was cut and nothing is said of a move', async () => {
        fake();
        const w = world(), id = await with_(w, subagent);
        w.switchTo(w.B);
        await step(MIN);
        w.switchTo(w.A);
        await step(40 * MIN);
        expect([w.runs.length, w.runs[0]!.killed, w.account(id)?.['movesTo']]).toEqual([1, false, undefined]);
    });

    it('CONTROL: an agent at work with no helper moves within 30 seconds, as before', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        w.switchTo(w.B);
        await step(STEP_S * 1_000 + 2_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
    });
});

const session = (account: unknown): LiveSession => ({ running: true, turnState: 'working', inTurn: true, startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, plan: null, account }) as unknown as LiveSession;
const OPS = { mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null } as unknown as AgentOpsProps;
const header = (s: LiveSession) => renderToStaticMarkup(<AgentView agent={{ id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }} session={s} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={3} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => 1} workspace={{ id: 'w', name: 'W', path: '/w' }} log={[]} ops={OPS} onMoveNow={() => {}} />);
const chatOf = (s: LiveSession) => {
    const thread = chatThreadFrom({ agent: { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: s, turns: 1, cost: null, refusal: null, rows: [] } as unknown as AgentDetail, 'a1', [], () => 1);
    return { line: thread.account, html: renderToStaticMarkup(<ChatFlyout thread={thread as never} onSend={() => {}} onClose={() => {}} onSwitchNow={() => Promise.resolve({ ok: true })} />) };
};
const ON = { id: 'a', label: 'Account 1' }, TO = { id: 'b', label: 'Account 2' };

describe('the words', () => {
    const noon = new Date(2026, 5, 1, 14, 50).getTime();
    const holds = { helpers: 3, commands: 0, until: null };
    it('name what holds it, a command too, and the latest time where there is one', () => {
        expect(holdWords(holds)).toBe('when its 3 helpers are done');
        expect(holdWords({ helpers: 0, commands: 1, until: noon })).toBe('when its command is done, by 2:50 PM at the latest');
        expect(holdWords({ helpers: 1, commands: 2, until: null })).toBe('when its helper and its 2 commands are done');
        expect(accountLine({ label: 'Account 1', movesTo: 'Account 2', holds })).toMatchObject({ words: 'Switching to Account 2 when its 3 helpers are done', warn: false });
    });
    it('are on the page and in the chat, there with "Move now", and gone once it has moved', () => {
        const held = session({ ...ON, movesTo: { ...TO, holds } }), there = session(TO);
        for (const html of [header(held), chatOf(held).html]) {
            expect(html).toContain('Switching to Account 2 when its 3 helpers are done');
        }
        // On the page it is the first entry of the ⋯ menu (Tynn #1664): test/agent-view-narrow-1297.test.tsx opens and presses it.
        expect(chatOf(held).html).toMatch(/data-action="move-held"[^]*?Move now/);
        expect(accountWords(chatOf(held).line)?.words).toBe('Switching to Account 2 when its 3 helpers are done');
        for (const html of [header(there), chatOf(there).html]) expect(html).not.toMatch(/move-held|Switching to/);
    });
});
