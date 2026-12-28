import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriver, TurnOutcomeLike } from '../src/core/session.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import type { AgentDetail } from '../src/renderer/bridge.js';

/**
 * GENIE GOES BACK TO AN ACCOUNT, AND CUTS NOTHING FOR IT (Tynn #1428): each agent follows once it is quiet, however long that takes, and goes
 * on working where it is until then. A switch somebody makes moves every agent within moments, as before (Tynn #1248).
 *
 * The rig is switch-moves-now-1248.test.tsx's. The clock is faked for setTimeout only. Fixtures name no person.
 */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
type Provider = 'claude' | 'codex';
const REPLIED: TurnOutcomeLike = { stopReason: 'end_turn', isError: false, raw: 'end_turn' };
const GAP_MS = 1_500, COOLED_MS = 16_000, LONG_MS = 2 * 60_000;
const WORDS = 'Back on Account 2: its 5-hour limit has reset.';

type Update = Parameters<NonNullable<DriverEvents['onUpdate']>>[0];
const textOf = (content: unknown): string => (Array.isArray(content)
    ? content.map((b) => (typeof b === 'object' && b !== null && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : '')).join('')
    : typeof content === 'string' ? content : JSON.stringify(content));

const call = (id: string, title: string, kind: string, input: Record<string, unknown> = {}) => ({ sessionUpdate: 'tool_call', toolCallId: id, name: title, title, kind, status: 'in_progress', rawInput: input });
const called = (id: string) => ({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: 'done' });
const build = call('build', 'Bash', 'execute', { command: 'npm run build' });
const task = (payload: Record<string, unknown>): Update => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
const SUB = { id: 'a336841d170a4a15b', description: 'Fix the light-theme links' };
const subagent = task({ event: 'started', taskId: SUB.id, toolUseId: 'toolu_sub', taskType: 'local_agent', description: SUB.description, ambient: false });
const shell: Update[] = [
    { sessionUpdate: 'tool_call', toolCallId: 'toolu_sh', name: 'Bash', title: 'Bash', kind: 'execute', status: 'completed', rawInput: { command: 'npm run watch', run_in_background: true } },
    task({ event: 'started', taskId: 'bsh1', toolUseId: 'toolu_sh', taskType: 'local_bash', description: 'Watch the build', ambient: false }),
];
const refusedUntil = (at: number): Update => ({ sessionUpdate: 'notice', notice: { level: 'warning', message: 'Rate limit' }, _meta: { 'particle.academy/rate_limit': { status: 'rejected', rateLimitType: 'seven_day', resetsAtMs: at, windows: { seven_day: { utilization: 1, resetsAtMs: at } }, raw: {} } } });
const spent = refusedUntil(Date.now() + 9e8);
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

/** The machine's own time, whatever the clock says: what goes through the agent's record on disk takes as long as the disk does. */
const realTimeout = setTimeout;
const disk = (ms = 5) => new Promise((r) => { realTimeout(r, ms); });

describe('the way back', { timeout: 60_000 }, () => {
    let dir: string, clock = 0;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1428-')); clock = 0; });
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
        let changes = 0;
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
            userData: dir, driverFor, processTree: tree, stopGraceMs: 0, onMovesChanged: () => { changes += 1; }, activeAccount: () => active, threadInAccount: () => 'present',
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
        const of = (id: AgentId) => runs.filter((r) => r.agent === id);
        const said = (run: Run | undefined) => (run?.prompts ?? []).map(textOf).join('\n');
        const account = (id: AgentId) => host.probe(id)?.account as Record<string, unknown> | undefined;
        const thread = (id: AgentId) => chatThreadFrom({ agent: { id, name: 'atlas', provider, fidelity: 'declared', cwd: dir }, session: host.probe(id), turns: 1, cost: null, refusal: null, rows: host.ledgerFor(id) } as unknown as AgentDetail, id, [], () => Date.now());
        const chat = (id: AgentId) => thread(id).messages.map((m) => m.text);
        /** What genie-host does when Genie goes back by itself (core/switch-back.ts). */
        const goBack = (to: AccountRecord) => { host.goesBack(provider, { id: to.id, words: WORDS }); switchTo(to); host.saysWentBack(provider, WORDS); };
        return { A, B, host, runs, start, switchTo, goBack, of, said, account, chat, changes: () => changes };
    }

    const fake = () => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); };
    /** Steps the faked clock, letting the file reads and writes each step starts go on. */
    const step = async (ms: number, done: () => boolean = () => false) => {
        for (const end = clock + ms; clock < end && !done();) {
            await vi.advanceTimersByTimeAsync(50); clock += 50;
            await new Promise((r) => { setImmediate(r); });
        }
    };
    /** Something with no time of its own to keep: the clock goes on beside the disk, 20 s at the most, and then only the disk. */
    const comes = async (done: () => boolean) => { for (let i = 0, end = Date.now() + 10_000; !done() && Date.now() < end; i += 1) { if (i < 400) await step(50); await disk(); } };
    const arrives = async (read: () => string, words: string) => { await comes(() => read().includes(words)); expect(read()).toContain(words); };

    const SHELL_OVER = task({ event: 'updated', taskId: 'bsh1', toolUseId: 'toolu_sh', status: 'completed' });
    const SUB_OVER = task({ event: 'updated', taskId: SUB.id, toolUseId: 'toolu_sub', status: 'completed' });
    const row = (w: ReturnType<typeof world>, id: AgentId) => w.host.probe(id)?.activeOut;

    it('in a turn: no call is cut, not after 30 seconds and not after minutes; once the turn is over it follows with its next work', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        w.goBack(w.B);
        await step(LONG_MS);
        expect([w.runs.length, w.runs[0]!.killed]).toEqual([1, false]);
        // Between two calls of the same turn, neither.
        w.runs[0]!.events.onUpdate?.(called('build'));
        await step(LONG_MS);
        expect(w.runs).toHaveLength(1);
        w.runs[0]!.events.onTurnEnd?.(REPLIED);
        await step(COOLED_MS + 2_000);
        // Quiet: it follows with its next work, like any other (Tynn #1480).
        expect(w.runs).toHaveLength(1);
        w.host.prompt(id, 'the next thing', 'you');
        await arrives(() => w.said(w.runs[1]), 'the next thing');
        expect(w.runs.map((r) => [r.account, r.resume])).toEqual([['Account 1', THREAD], ['Account 2', THREAD]]);
        await step(1_000);
        expect(w.said(w.runs[1])).not.toMatch(/stopped part-way|carry on from where you left off/);
    });

    it.each([
        ['a command', shell, SHELL_OVER, 'runs a command'], ['a helper', [subagent], SUB_OVER, 'has a helper working'],
    ] as const)('its turn over and %s still running: it waits for that, says so, and once it ends follows with its next work', async (_what, starts, over, does) => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        for (const u of starts) w.runs[0]!.events.onUpdate?.(u);
        w.runs[0]!.events.onTurnEnd?.(REPLIED);
        w.goBack(w.B);
        await step(LONG_MS);
        expect(w.runs).toHaveLength(1);
        expect(w.host.following('claude')).toEqual([{ name: 'atlas', does }]);
        expect(row(w, id)).toEqual({ words: `${WORDS} This agent follows when it is quiet.`, moveNow: true });
        expect(w.account(id)).toMatchObject({ label: 'Account 1', movesTo: { label: 'Account 2', whenQuiet: true } });
        // What an older window does not know is never in the field it reads (it would say "undefined").
        expect((w.account(id) as { movesTo?: { after?: string } }).movesTo?.after).toBeUndefined();
        expect(w.host.stillOn('claude')).toEqual([{ accountId: w.A.id, label: 'Account 1', count: 1, whenQuiet: true }]);
        const changes = w.changes();
        w.runs[0]!.events.onUpdate?.(over);
        await step(COOLED_MS);
        expect([w.runs.length, w.account(id)?.['movesTo']]).toEqual([1, { id: w.B.id, label: 'Account 2', withWork: true }]);
        w.host.prompt(id, 'the next thing', 'you');
        await comes(() => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await step(1_000);
        expect([w.host.following('claude'), row(w, id)]).toEqual([[], undefined]);
        expect(w.changes()).toBeGreaterThan(changes);
    });

    it('a command the provider never reported on holds it too: it stays, and says what it waits for', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(shell[0]!);
        w.runs[0]!.events.onTurnEnd?.(REPLIED);
        w.goBack(w.B);
        await step(LONG_MS);
        expect([w.runs.length, w.host.following('claude')]).toEqual([1, [{ name: 'atlas', does: 'runs a command' }]]);
    });

    it('what is sent to one that waits is not held back: it goes to the account it is on', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        for (const u of shell) w.runs[0]!.events.onUpdate?.(u);
        w.runs[0]!.events.onTurnEnd?.(REPLIED);
        w.goBack(w.B);
        await step(COOLED_MS);
        w.host.prompt(id, 'and look at this', 'you');
        await arrives(() => w.said(w.runs[0]), 'and look at this');
        expect(w.runs).toHaveLength(1);
    });

    it('an open approval is still there: the process that asked is not ended', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        void w.runs[0]!.events.onRequestPermission?.({ toolCall: { title: 'npm run build' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] } as never);
        w.goBack(w.B);
        await step(LONG_MS);
        expect([w.runs.length, w.host.following('claude')]).toEqual([1, [{ name: 'atlas', does: 'waits for an answer' }]]);
    });

    it('quiet ones are named by nobody and follow with their next work, one after another; a new one starts there', async () => {
        fake();
        const w = world(), ids = [w.start('atlas'), w.start('wren')];
        w.goBack(w.B);
        expect(w.host.following('claude')).toEqual([]);
        await step(COOLED_MS);
        expect(w.runs).toHaveLength(2);
        for (const id of ids) w.host.prompt(id, 'the next thing', 'you');
        await step(2 * GAP_MS + 1_000, () => w.runs.length === 4);
        expect(ids.map((id) => w.of(id).at(-1)?.account)).toEqual(['Account 2', 'Account 2']);
        const kora = w.start('kora');
        expect(w.of(kora)[0]?.account).toBe('Account 2');
    });

    it('one that the limit of the old account holds moves at once: nothing of it works there', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(spent);
        w.runs[0]!.events.onTurnEnd?.(byLimit);
        w.goBack(w.B);
        await step(3_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
    });

    it('Switch now: it moves at once, its call with it, and is told what was cut', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        w.goBack(w.B);
        await step(LONG_MS);
        expect([w.runs.length, w.host.moveNow('claude')]).toEqual([1, 1]);
        await step(2_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
        await arrives(() => w.said(w.runs[1]), 'npm run build');
    });

    it('its chat says that Genie went back and why, once', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        w.goBack(w.B);
        await step(500);
        expect(w.chat(id).filter((t) => t?.includes(WORDS))).toEqual([`${WORDS} This agent follows when it is quiet.`]);
        w.runs[0]!.events.onUpdate?.(called('build'));
        w.runs[0]!.events.onTurnEnd?.(REPLIED);
        await step(COOLED_MS + 2_000);
        w.host.prompt(id, 'the next thing', 'you');
        await arrives(() => w.said(w.runs[1]), 'the next thing');
        expect(w.chat(id).filter((t) => t?.includes(WORDS))).toHaveLength(1);
    });

    it('somebody switches while an agent still follows: from then on it moves within 30 seconds', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        w.goBack(w.B);
        await step(LONG_MS);
        expect(w.runs).toHaveLength(1);
        w.host.goesBack('claude', null);
        w.switchTo(w.B);
        await step(32_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 2');
    });

    it('back on an account whose limit has just reset: nobody is held there for that limit any more', async () => {
        fake();
        const w = world();
        w.switchTo(w.B);
        const id = w.start();
        w.host.prompt(id, 'work', 'you');
        // Account 2 refuses until a moment ago: Genie would wait two minutes more before it asks again.
        w.runs[0]!.events.onUpdate?.(refusedUntil(Date.now()));
        w.runs[0]!.events.onTurnEnd?.(byLimit);
        expect(w.host.probe(id)?.limit).toMatchObject({ state: 'paused' });
        w.switchTo(w.A);
        await step(32_000, () => w.runs.length === 2);
        expect(w.runs[1]?.account).toBe('Account 1');
        // The refusal cut its turn: Genie tells it so there. Only when that turn is over too is it quiet.
        await arrives(() => w.said(w.runs[1]), 'Your turn was cut mid-way');
        w.runs[1]!.events.onTurnEnd?.(REPLIED);
        w.goBack(w.B);
        await step(COOLED_MS + 2_000);
        w.host.prompt(id, 'one more', 'you');
        await arrives(() => w.said(w.runs[2]), 'one more');
        expect(w.runs[2]?.account).toBe('Account 2');
        w.runs[2]!.events.onTurnEnd?.(REPLIED);
        await step(1_000);
        expect(w.host.probe(id)?.limit).toEqual({ state: 'open' });
        expect(w.chat(id).join(' ')).not.toContain('Held:');
        w.host.prompt(id, 'and look at this', 'you');
        await arrives(() => w.said(w.runs[2]), 'and look at this');
    });

    it('"Switch back" is in the chat of every agent on the active account while it is offered', () => {
        const w = world(), id = w.start(), view = { words: 'Account 2’s 5-hour limit has reset.', switchTo: { id: w.B.id, label: 'Account 2' }, back: true as const };
        w.host.setBackOffer('claude', view);
        expect(row(w, id)).toEqual(view);
        w.host.setBackOffer('claude', null);
        expect(row(w, id)).toBeUndefined();
    });

    it('stopped while it still had to follow: it is named no longer, and that is told', async () => {
        fake();
        const w = world(), id = w.start();
        w.host.prompt(id, 'work', 'you');
        w.runs[0]!.events.onUpdate?.(build);
        w.goBack(w.B);
        await step(1_000);
        expect(w.host.following('claude')).toHaveLength(1);
        const changes = w.changes();
        w.host.stop(id);
        expect([w.host.following('claude'), w.changes()]).toEqual([[], changes + 1]);
    });
});
