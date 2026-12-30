import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRING_BACK_MS } from '../src/core/bring-back.js';
import { chatMessages } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { RateLimitGate } from '../src/core/rate-limit-gate.js';
import { QUIET_MS, type DriverEvents, type SessionDriver, type SessionDriverFactory, type TurnOutcomeLike } from '../src/core/session.js';
import type { StartWhy } from '../src/core/start-why.js';
import { RESUME_AFTER_CALLED_OFF, RESUME_AFTER_RESTART } from '../src/core/upgrade-drain.js';
import { deferredDriverFactory } from '../src/main/deferred-driver.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * A NEW CLAUDE PROCESS STARTS ITS BACKGROUND WORK AGAIN BEFORE ANYTHING ELSE (Tynn #1119). Helpers, commands and watches live in the
 * process, so every new one (a Restart, a CLI update, Genie quit and started again) begins with none of them, and only an agent that was
 * mid-turn was told. Now Genie asks for them in a turn of its own, ahead of whatever waits, looks at what came back, asks once more for
 * what did not, and says in the chat what did and what did not. It never runs a command itself. Whatever becomes of that turn, what the
 * person sent goes within a minute, and their Stop ends it.
 */
const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const REPLIED: TurnOutcomeLike = { stopReason: 'end_turn', isError: false, raw: 'end_turn' };
const CANCELLED: TurnOutcomeLike = { stopReason: 'cancelled', isError: false, raw: 'cancelled' };
const FAILED = { stopReason: null, isError: true, raw: 'error_during_execution', failure: { kind: 'unknown', reason: 'server_error' } } as TurnOutcomeLike;

const OVERLOADED = { stopReason: null, isError: true, raw: 'error', failure: { reason: 'server_error', kind: 'overloaded', retryable: true, resumable: true } } as TurnOutcomeLike;

const task = (payload: Record<string, unknown>) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
const helper = (id: string, description: string, parent?: string) => task({ event: 'started', taskId: id, toolUseId: `toolu_${id}`, taskType: 'local_agent', description, isBackgrounded: true, ...(parent ? { parentTaskId: parent } : {}) });
const command = (id: string, line: string, description: string) => [
    { sessionUpdate: 'tool_call', toolCallId: `toolu_${id}`, name: 'Bash', title: 'Bash', status: 'pending' },
    { sessionUpdate: 'tool_call_update', toolCallId: `toolu_${id}`, status: 'completed', rawInput: { command: line, run_in_background: true, description }, rawOutput: 'started' },
    task({ event: 'started', taskId: id, toolUseId: `toolu_${id}`, taskType: 'local_bash', description, isBackgrounded: true }),
];
const nested = (id: string, owner: string, description: string) => task({ event: 'started', taskId: id, toolUseId: `toolu_${id}`, taskType: 'local_bash', description, isBackgrounded: true, parentTaskId: owner });
const over = (id: string, status = 'completed') => task({ event: 'ended', taskId: id, status, summary: 'over' });
/** The first frame of each of a Claude process's turns, those it takes by itself included. */
const begins = () => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'session started' }, _meta: { 'particle.academy/cli_session_id': THREAD } });
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });

const H1 = 'a336841d170a4a15b', H2 = 'a1da01a0c0b835d6a';
const WAIT = 'bash wait-for-build.sh';

interface Driver { prompts: string[]; events: DriverEvents; dead: boolean; gone: () => void; frame: number; answer: (yes: boolean) => void; refuses?: boolean }
const textOf = (content: unknown): string => (Array.isArray(content) ? content.map((b: { text?: string }) => b.text ?? '').join('') : String(content));

describe('a new process and the background work of the one before (Tynn #1119)', { timeout: 30_000 }, () => {
    let dir: string;
    const hosts: SessionHost[] = [];
    /** The agent has a question of its own open for the person. */
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1119b-')); });
    const end = async () => { for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); } };
    afterEach(async () => { await end(); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

    const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' }), threadId: THREAD };
    /** `answers`: the provider can be asked whether it is there, and the test says when it answers; otherwise it cannot be asked. `prepared`: that, and every process after the first begins as a real agent does, its provider there a moment after the start. `held`: the same, and the test says when it is there, or that it will not be. */
    function world(answers: boolean | 'prepared' | 'held' = false) {
        const gates: ((there: boolean) => void)[] = [];
        const drivers: Driver[] = [];
        const timers: { ms: number; fire: () => void }[] = [], retries: { ms: number; fire: () => void }[] = [], resets: { ms: number; fire: () => void }[] = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = {
            snapshot: () => [...processes],
            killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
        };
        const made: SessionDriverFactory = ({ events }) => {
            const pid = process.pid + 5_000_000 + drivers.length + 1;
            let running = false;
            let answer!: (yes: boolean) => void;
            const answered = new Promise<boolean>((r) => { answer = r; });
            const d: Driver = { prompts: [], events, dead: false, frame: 1, answer, gone: () => { running = false; processes = processes.filter((p) => p.pid !== pid); events.onExit?.(1, null); } };
            drivers.push(d);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'claude-fixture' }); },
                prompt: (content) => { if (d.refuses) throw new Error('it takes nothing now'); d.prompts.push(textOf(content)); },
                cancel: () => Promise.resolve(),
                kill: () => {
                    // Claude Code ends what it had running as it is told to go, and says so.
                    if (!d.dead) for (const id of [H1, H2, 'bwait']) events.onUpdate?.(over(id, 'stopped'));
                    d.dead = true; running = false; processes = processes.filter((p) => p.pid !== pid);
                },
                get running() { return running; },
                get cliSessionId() { return THREAD; },
                get lastFrameAt() { return d.frame; },
                ...(answers ? { ping: () => answered } : {}),
            };
            return driver;
        };
        const prepare = () => (answers === 'held' ? new Promise<SessionDriverFactory>((yes, no) => { gates.push((there) => { if (there) yes(made); else no(new Error('no connection')); }); }) : Promise.resolve(made));
        const driverFor: DriverFor = () => ((answers === 'prepared' || answers === 'held') && drivers.length > 0 ? deferredDriverFactory(prepare) : made);
        const readLater = (ms: number, fire: () => void) => { const t = { ms, fire }; timers.push(t); return () => { const at = timers.indexOf(t); if (at >= 0) timers.splice(at, 1); }; };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, readLater,
            retryLater: (ms, fire) => { const t = { ms, fire }; retries.push(t); return () => { const at = retries.indexOf(t); if (at >= 0) retries.splice(at, 1); }; },
            rateLimit: { gate: new RateLimitGate({ marginMs: 0 }), schedule: (ms, fire) => { const t = { ms, fire }; resets.push(t); return () => { const at = resets.indexOf(t); if (at >= 0) resets.splice(at, 1); }; } } });
        hosts.push(host);
        const last = () => drivers.at(-1)!;
        return {
            host, drivers, last, gates,
            /** The provider is asked again after an overload. */
            retry: () => { retries.splice(0).at(-1)!.fire(); },
            /** The person's Resume, before the limit resets by itself. */
            limitOver: () => { host.resumeLimit('claude'); },
            say: (...updates: Record<string, unknown>[]) => { for (const u of updates) last().events.onUpdate?.(u); },
            endTurn: (how: TurnOutcomeLike = REPLIED) => { last().events.onTurnEnd?.(how); },
            crash: () => { last().dead = true; last().gone(); },
            /** A process of the agent's, begun now. */
            child: () => { processes.push({ pid: process.pid + 6_000_000, ppid: process.pid + 5_000_000 + drivers.length, started: Date.now(), name: 'bash' }); },
            minute: () => { for (const t of timers.filter((x) => x.ms === BRING_BACK_MS)) { timers.splice(timers.indexOf(t), 1); t.fire(); } },
            quiet: () => { for (const t of timers.filter((x) => x.ms === QUIET_MS)) { timers.splice(timers.indexOf(t), 1); t.fire(); } },
            waitsForQuiet: () => timers.some((t) => t.ms === QUIET_MS),
            chat: () => host.rowsFor(record.id).flatMap((r) => (r.event.kind === 'notice' && r.event.chat === true ? [r.event.message] : [])),
            restart: async (why: StartWhy = 'restart') => { host.stop(record.id, { graceful: false }); await host.ended(record.id); expect(host.start(record, dir, { why })).toEqual({ ok: true }); },
        };
    }
    type World = ReturnType<typeof world>;
    /** Idle after its own turn, with two helpers (one of them with a wait of its own) and a command of its own running. */
    function busy(answers: boolean | 'prepared' | 'held' = false): World {
        const w = world(answers);
        expect(w.host.start(record, dir)).toEqual({ ok: true });
        w.host.prompt(record.id, 'work', 'you');
        w.say(helper(H1, 'Fix the links'), nested('bnest', H1, 'wait for the build of the links'), helper(H2, 'Read the log'), ...command('bwait', WAIT, 'Wait for the build'));
        w.endTurn();
        return w;
    }
    const asked = async (w: World, n = 1): Promise<string> => { await vi.waitFor(() => expect(w.last().prompts).toHaveLength(n), { timeout: 10_000 }); return w.last().prompts[n - 1]!; };
    const all = (w: World) => w.say(helper(H1, 'Fix the links'), helper(H2, 'Read the log'), ...command('bwait2', WAIT, 'Wait for the build'));

    const waiting = (w: World, text: string) => chatMessages({ agent: { ...record, fidelity: 'declared' }, session: w.host.probe(record.id), rows: w.host.rowsFor(record.id) }).find((m) => m.text === text);

    it.each(['restart', 'settings', 'cli-update', 'workspace-move', 'provider-reload', 'keepalive', 'signed-in'] as const)('%s: an idle agent is asked for all of it, with nobody sending anything', async (why) => {
        const w = busy();
        await w.restart(why);
        const words = await asked(w);
        for (const s of [H1, H2, 'wait for the build of the links', WAIT]) expect(words).toContain(s);
    });

    /**
     * Measured with Claude Code 2.1.358: a resumed process first reports what the one before left unfinished, in turns of its own with nothing
     * in them, and a prompt it was handed before that is taken to have ended with the first of them. The agent was asked twice, and the chat
     * said that nothing had come back while all of it had.
     */
    it.each([['there at once', true], ['there a moment later, as every real one is', 'prepared']] as const)('it is asked only once the new process answers and has said what the old one left; its provider %s', async (_what, answers) => {
        const w = busy(answers);
        await w.restart();
        await vi.waitFor(() => expect(w.drivers).toHaveLength(2));
        w.host.prompt(record.id, 'what is new?', 'you');
        await w.host.settled();
        expect(w.last().prompts).toEqual([]);
        expect(waiting(w, 'what is new?')).toMatchObject({ queued: true, queuedForBackground: true });
        w.last().answer(true);
        await vi.waitFor(() => expect(w.waitsForQuiet()).toBe(true));
        // Still at it: it is given its time again.
        w.last().frame += 1;
        w.quiet();
        await vi.waitFor(() => expect(w.waitsForQuiet()).toBe(true));
        expect(w.last().prompts).toEqual([]);
        w.quiet();
        expect(await asked(w)).toContain(H1);
        all(w); w.say(nested('bnest2', H1, 'again')); w.endTurn();
        expect(await asked(w, 2)).toMatch(/^Go on now [^]*\n\nwhat is new[?]$/);
        expect(w.chat()).toEqual(['Started again after the restart: 2 helpers, 2 background commands. The agent goes on with its work.']);
    });

    it('what the old process left is reported long before the turns that come of it: it is not asked until the first of those has begun', async () => {
        const w = busy('prepared');
        await w.restart();
        await vi.waitFor(() => expect(w.drivers).toHaveLength(2));
        w.last().answer(true);
        w.say(over(H1, 'stopped'), over('bwait', 'stopped'));
        for (let i = 0; i < 10; i += 1) { await vi.waitFor(() => expect(w.waitsForQuiet()).toBe(true)); w.quiet(); await w.host.settled(); }
        expect(w.last().prompts).toEqual([]);
        w.say(begins());
        await vi.waitFor(() => { w.quiet(); expect(w.last().prompts).toHaveLength(1); }, { timeout: 10_000 });
        expect(w.last().prompts[0]).toContain(H1);
    });

    it('two starts in a row: the second process is waited for as the first was', async () => {
        const w = busy(true);
        for (let start = 1; start <= 2; start += 1) {
            await w.restart(start === 1 ? 'restart' : 'account-back');
            expect(w.drivers).toHaveLength(start + 1);
            w.last().answer(true);
            w.say(over(H1, 'stopped'), over('bwait', 'stopped'));
            for (let i = 0; i < 10; i += 1) { await vi.waitFor(() => expect(w.waitsForQuiet()).toBe(true)); w.quiet(); await w.host.settled(); }
            expect(w.last().prompts, `start ${start}`).toEqual([]);
            w.say(begins());
            await vi.waitFor(() => { w.quiet(); expect(w.last().prompts).toHaveLength(1); }, { timeout: 10_000 });
            expect(w.last().prompts[0], `start ${start}`).toContain(H1);
        }
    });

    it('one whose turns never come is asked anyway', async () => {
        const w = busy(true);
        await w.restart();
        w.last().answer(true);
        w.say(over(H1, 'stopped'));
        await vi.waitFor(() => { w.quiet(); expect(w.last().prompts).toHaveLength(1); }, { timeout: 10_000, interval: 5 });
        expect(w.last().prompts[0]).toContain(H1);
    });

    it('a turn that ends with nothing in it is not the answer: nothing is said or asked again, and the message still waits', async () => {
        const w = busy();
        await w.restart();
        await asked(w);
        w.host.prompt(record.id, 'what is new?', 'you');
        w.endTurn();
        await w.host.settled();
        expect(w.last().prompts).toHaveLength(1);
        expect(w.chat()).toEqual([]);
        expect(waiting(w, 'what is new?')).toMatchObject({ queued: true, queuedForBackground: true });
        all(w); w.say(nested('bnest2', H1, 'again'), says('Both run again.'));
        w.endTurn();
        expect(await asked(w, 2)).toMatch(/^Go on now [^]*\n\nwhat is new[?]$/);
        expect(w.chat()).toEqual(['Started again after the restart: 2 helpers, 2 background commands. The agent goes on with its work.']);
    });

    it('a process that does not answer is asked anyway, and so is one that never goes quiet', async () => {
        const silent = busy(true);
        await silent.restart();
        silent.last().answer(false);
        expect(await asked(silent)).toContain(H1);
        const loud = busy(true);
        await loud.restart();
        loud.last().answer(true);
        await vi.waitFor(() => { loud.last().frame += 1; loud.quiet(); expect(loud.last().prompts).toHaveLength(1); }, { timeout: 10_000, interval: 5 });
        expect(loud.last().prompts[0]).toContain(H1);
    });

    it('a provider that is not there for a long time: the message is shown as waiting for the start, as ever, and nothing is said of the background work until it was asked for', async () => {
        const w = busy('held');
        await w.restart();
        w.host.prompt(record.id, 'what is new?', 'you');
        await vi.waitFor(() => expect(w.gates).toHaveLength(1));
        await w.host.settled();
        w.minute(); w.quiet();
        expect(waiting(w, 'what is new?')).toMatchObject({ queued: true, queuedForStart: true });
        expect(w.drivers).toHaveLength(1);
        expect(w.chat()).toEqual([]);
        // There after all: asked first, the line, then the message.
        w.gates[0]!(true);
        await vi.waitFor(() => expect(w.drivers).toHaveLength(2));
        w.last().answer(false);
        expect(await asked(w)).toContain(H1);
        expect(w.chat()).toEqual([]);
        all(w); w.say(nested('bnest2', H1, 'again')); w.endTurn();
        expect(await asked(w, 2)).toMatch(/^Go on now [^]*\n\nwhat is new[?]$/);
        w.endTurn();
        expect(w.chat()).toEqual(['Started again after the restart: 2 helpers, 2 background commands. The agent goes on with its work.']);
    });

    it('a provider that never gets there: the message is not delivered and says so, no line comes, and the next restart asks for all of it', async () => {
        const w = busy('held');
        await w.restart();
        w.host.prompt(record.id, 'what is new?', 'you');
        await vi.waitFor(() => expect(w.gates).toHaveLength(1));
        w.gates[0]!(false);
        await vi.waitFor(() => expect(waiting(w, 'what is new?')).toMatchObject({ delivered: false, queued: false }));
        expect(w.host.probe(record.id)?.turnState).toBe('failed');
        await w.host.settled();
        w.minute(); w.quiet();
        expect(w.chat()).toEqual([]);
        await w.restart();
        await vi.waitFor(() => expect(w.gates).toHaveLength(2));
        w.gates[1]!(true);
        await vi.waitFor(() => expect(w.drivers).toHaveLength(2));
        w.last().answer(false);
        const words = await asked(w);
        for (const s of [H1, H2, WAIT, 'wait for the build of the links']) expect(words).toContain(s);
    });

    it('a plain start: the message waits for the same, and has the words above it', async () => {
        const w = busy(true);
        await w.restart('start');
        w.host.prompt(record.id, 'what is new?', 'you');
        await w.host.settled();
        expect(w.last().prompts).toEqual([]);
        w.last().answer(true);
        await vi.waitFor(() => expect(w.waitsForQuiet()).toBe(true));
        w.quiet();
        const words = await asked(w);
        expect(words).toContain(H1);
        expect(words).toContain('what is new?');
    });

    it('restarted again while it waits for that: the one after is asked for all of it, once', async () => {
        const w = busy(true);
        await w.restart();
        const first = w.last();
        await w.restart('cli-update');
        first.answer(true);
        w.last().answer(true);
        await vi.waitFor(() => { w.quiet(); expect(w.last().prompts).toHaveLength(1); }, { timeout: 10_000 });
        for (const s of [H1, H2, WAIT, 'wait for the build of the links']) expect(w.last().prompts[0]).toContain(s);
        expect(first.prompts).toEqual([]);
    });

    it('CONTROL: a restart that cut nothing asks nothing and holds nothing', async () => {
        const w = busy();
        w.say(over(H1), over(H2), over('bwait'), over('bnest'));
        await w.restart();
        w.host.prompt(record.id, 'hello', 'you');
        expect(w.last().prompts).toEqual(['hello']);
    });

    it('the person\'s message waits with its reason, goes right after, and the chat has one line of what came back', async () => {
        const w = busy();
        await w.restart();
        w.host.prompt(record.id, 'what is new?', 'you');
        await asked(w);
        expect(w.last().prompts.join()).not.toContain('what is new?');
        expect(w.host.probe(record.id)?.bringsBack).toBe(true);
        expect(waiting(w, 'what is new?')).toMatchObject({ queued: true, queuedForBackground: true });
        all(w); w.say(nested('bnest2', H1, 'Restart the wait'));
        w.endTurn();
        expect(await asked(w, 2)).toMatch(/^Go on now [^]*\n\nwhat is new[?]$/);
        expect(w.host.probe(record.id)?.bringsBack).toBeUndefined();
        expect(w.chat()).toEqual(['Started again after the restart: 2 helpers, 2 background commands. The agent goes on with its work.']);
        // The line belongs to that turn: it is there before the message's own begins.
        const events = w.host.rowsFor(record.id).map((r) => r.event);
        expect(events.findIndex((e) => e.kind === 'notice' && e.chat === true)).toBeLessThan(events.findLastIndex((e) => e.kind === 'turn'));
    });

    /** What the person reads, but for the first turn's. */
    const read = (w: World) => chatMessages({ agent: { ...record, fidelity: 'declared' }, session: w.host.probe(record.id), rows: w.host.rowsFor(record.id) }).filter((m) => m.text !== 'work');

    it('in the chat it is one line, with the whole request and the answer to it inside; the person\'s question and its answer stand together', async () => {
        const w = busy();
        await w.restart();
        w.host.prompt(record.id, 'what is new?', 'you');
        const words = await asked(w);
        all(w); w.say(nested('bnest2', H1, 'again'), says(`I resumed ${H1} and ${H2}.`));
        w.endTurn();
        await asked(w, 2);
        w.say(says('Nothing is new.'));
        w.endTurn();
        const seen = read(w);
        expect(seen.map((m) => [m.who, m.text])).toEqual([
            ['you', 'what is new?'],
            ['system', 'Genie asked atlas to start its background work again'],
            ['system', 'Started again after the restart: 2 helpers, 2 background commands. The agent goes on with its work.'],
            ['agent', 'Nothing is new.'],
        ]);
        expect(seen[1]!.carried).toContain(words);
        expect(seen[1]!.carried).toContain(`atlas:\nI resumed ${H1} and ${H2}.`);
        // The Stream keeps every row as it is.
        expect(w.host.rowsFor(record.id).flatMap((r) => (r.event.kind === 'message' ? [r.event.text] : []))).toEqual(expect.arrayContaining([words, `I resumed ${H1} and ${H2}.`]));
    });

    it('asked once more, its line says so; what the agent answers the person in that same turn stays in the chat', async () => {
        const w = busy();
        await w.restart();
        await asked(w);
        w.host.prompt(record.id, 'what is new?', 'you');
        w.say(says('On it.'));
        w.endTurn();
        await asked(w, 2);
        w.say(says('Still on it.'));
        w.minute();
        expect(w.last().prompts[2]).toBe('what is new?');
        w.say({ sessionUpdate: 'tool_call', toolCallId: 'toolu_look', name: 'Read', title: 'Read', status: 'completed' }, says('Nothing is new.'));
        w.endTurn();
        await vi.waitFor(() => expect(w.chat()).toHaveLength(1));
        const seen = read(w);
        expect(seen.filter((m) => m.carried !== undefined).map((m) => m.text)).toEqual(['Genie asked atlas to start its background work again', 'Genie asked atlas once more to start its background work again', w.chat()[0]]);
        expect(seen.filter((m) => m.who === 'agent').map((m) => m.text)).toEqual(['Nothing is new.']);
    });

    it('a filler answer is asked once more, for what is missing only, and then the reason is said', async () => {
        const w = busy();
        await w.restart();
        await asked(w);
        w.host.prompt(record.id, 'what is new?', 'you');
        w.say(helper(H1, 'Fix the links'), nested('bnest2', H1, 'again'), says('On it.'));
        w.endTurn();
        const second = await asked(w, 2);
        expect(second.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2).split(':')[0])).toEqual([H2, 'bwait']);
        w.say(helper(H2, 'Read the log'), says('- bwait: the build is over'));
        w.endTurn();
        expect(await asked(w, 3)).toMatch(/^Go on now [^]*\n\nwhat is new[?]$/);
        expect(w.chat()).toEqual(['Started again after the restart: 2 helpers, 1 of 2 background commands. Not started again: Wait for the build (the build is over). The agent goes on with its work.']);
    });

    it('asked twice and still nothing: said so, and never a third time', async () => {
        const w = busy();
        await w.restart();
        await asked(w); w.say(says('On it.')); w.endTurn();
        await asked(w, 2); w.say(says('Yes.')); w.endTurn();
        expect(await asked(w, 3)).toMatch(/^Go on now /);
        w.endTurn();
        await vi.waitFor(() => expect(w.chat()).toHaveLength(1));
        expect(w.chat()[0]).toContain('Fix the links (the agent did not say why)');
        expect(w.chat()[0]).toContain('wait for the build of the links (its helper did not come back)');
        expect(w.last().prompts).toHaveLength(3);
    });

    it('a helper\'s own command is waited for a moment, then named; the person\'s message is not held for it', async () => {
        const w = busy();
        await w.restart();
        await asked(w);
        w.host.prompt(record.id, 'what is new?', 'you');
        all(w); w.endTurn();
        expect(await asked(w, 2)).toMatch(/^Go on now [^]*\n\nwhat is new[?]$/);
        expect(w.chat()).toEqual([]);
        w.minute();
        expect(w.chat()).toEqual(['Started again after the restart: 2 helpers, 1 of 2 background commands. Not started again: wait for the build of the links (its helper has not started it yet). The agent goes on with its work.']);
    });

    it('a turn that hangs: a minute later the message goes into it anyway, and there is no second ask', async () => {
        const w = busy();
        await w.restart();
        await asked(w);
        w.host.prompt(record.id, 'what is new?', 'you');
        expect(w.last().prompts).toHaveLength(1);
        w.minute();
        expect(w.last().prompts[1]).toBe('what is new?');
        w.say(says('Nothing.'));
        w.endTurn();
        await vi.waitFor(() => expect(w.chat()).toHaveLength(1));
        expect(w.last().prompts[2]).toMatch(/^Go on now /);
        expect(w.last().prompts).toHaveLength(3);
    });

    it('a turn that fails: the message goes anyway, once', async () => {
        const w = busy();
        await w.restart();
        await asked(w);
        w.host.prompt(record.id, 'what is new?', 'you');
        w.endTurn(FAILED);
        // Above it the line that the turn after a failed one opens with (Tynn #859).
        expect(await asked(w, 2)).toMatch(/^\[Genie\] Your previous turn was stopped by the provider[^]*\n---\n\nwhat is new[?]$/);
        expect(w.chat().join()).toContain('the turn failed');
        await w.host.settled();
        expect(w.last().prompts).toHaveLength(2);
    });

    it('Stop ends it at once: not asked again, said, and the person\'s message goes', async () => {
        const w = busy();
        await w.restart();
        await asked(w);
        w.host.prompt(record.id, 'what is new?', 'you');
        expect(w.host.cancel(record.id)).toEqual({ ok: true });
        w.endTurn(CANCELLED);
        expect(await asked(w, 2)).toBe('what is new?');
        expect(w.chat().join()).toContain('the turn was stopped');
    });

    it('mail and Genie\'s own words wait behind it too, in order', async () => {
        const w = busy();
        w.host.prompt(record.id, 'go on', 'you');
        await w.restart();
        await w.host.deliverOwed(record.id, { text: 'Your turn was cut. Carry on.', by: 'genie' });
        w.host.handOff(record.id, 'you have mail', 'genie');
        const first = await asked(w);
        expect(first).toContain(H1);
        expect(w.last().prompts).toHaveLength(1);
        all(w); w.endTurn();
        await vi.waitFor(() => expect(w.last().prompts.slice(1).join('|')).toMatch(/Your turn was cut[^]*you have mail/));
    });

    it('restarted again before it was asked, or before it did it: the next process is asked for all that is still open', async () => {
        const w = busy();
        await w.restart();
        await asked(w);
        w.say(helper(H1, 'Fix the links'));
        await w.restart('cli-update');
        const words = await asked(w);
        for (const s of [H1, H2, WAIT, 'wait for the build of the links']) expect(words).toContain(s);
    });

    it('what the agent gave a reason for is not asked for again by the next restart', async () => {
        const w = busy();
        await w.restart();
        await asked(w);
        all(w); w.say(nested('bnest2', H1, 'again')); w.endTurn();
        await vi.waitFor(() => expect(w.chat()).toHaveLength(1));
        w.say(over(H1), over('bnest2'), over('bwait2'));
        await w.restart();
        const words = await asked(w);
        expect(words).toContain(H2);
        expect(words).not.toContain(H1);
        expect(words).not.toContain(WAIT);
    });

    it('an agent the person had stopped is told with its next message, and not set to work', async () => {
        const w = busy();
        w.host.prompt(record.id, 'go on', 'you');
        w.host.cancel(record.id);
        w.endTurn(CANCELLED);
        await w.restart();
        await new Promise((r) => { setTimeout(r, 50); });
        expect(w.last().prompts).toEqual([]);
        w.host.prompt(record.id, 'now go on', 'you');
        expect(w.last().prompts[0]).toContain(H1);
        expect(w.last().prompts[0]).toContain('now go on');
    });

    it('an agent the person had stopped, and then Genie was quit: told with its next message too, and not set to work', async () => {
        const before = busy();
        before.host.prompt(record.id, 'go on', 'you');
        before.host.cancel(record.id);
        before.endTurn(CANCELLED);
        await end();
        const w = world();
        expect(w.host.start(record, dir, { why: 'boot-restore' })).toEqual({ ok: true });
        w.host.prompt(record.id, 'now go on', 'you');
        const words = await asked(w);
        expect(words).toContain(H1);
        expect(words).toContain('now go on');
        expect(w.last().prompts).toHaveLength(1);
    });

    it.each([['stopped by the person', false], ['gone by itself', true]] as const)('a plain start, its process %s: told with the next message, which does not wait', async (_what, crashed) => {
        const w = busy();
        if (crashed) w.crash();
        await w.restart('start');
        await vi.waitFor(() => expect(w.host.probe(record.id)?.running).toBe(true));
        await new Promise((r) => { setTimeout(r, 50); });
        expect(w.last().prompts).toEqual([]);
        w.host.prompt(record.id, 'what is new?', 'you');
        expect(w.last().prompts).toHaveLength(1);
        expect(w.last().prompts[0]).toContain(H1);
        expect(w.last().prompts[0]).toContain('what is new?');
        expect(w.host.probe(record.id)?.bringsBack).toBeUndefined();
    });

    it('a new conversation is not asked for helpers it never had: the chat names what is lost', async () => {
        const w = busy();
        w.host.stop(record.id, { graceful: false }); await w.host.ended(record.id);
        expect(w.host.start({ ...record, threadId: null }, dir, { why: 'fresh' })).toEqual({ ok: true });
        await vi.waitFor(() => expect(w.chat().join()).toContain('Fix the links'));
        w.host.prompt(record.id, 'hello', 'you');
        expect(w.last().prompts).toEqual(['hello']);
    });

    it('Genie quit and started again: read from the saved chat, though Claude reported it all as stopped on the way out', async () => {
        const before = busy();
        await end();
        expect(before.last().dead).toBe(true);
        const w = world();
        expect(w.host.start(record, dir, { why: 'boot-restore' })).toEqual({ ok: true });
        w.host.prompt(record.id, 'what is new?', 'you');
        const words = await asked(w);
        for (const s of [H1, H2, 'wait for the build of the links', WAIT]) expect(words).toContain(s);
        all(w); w.say(nested('bnest2', H1, 'again')); w.endTurn();
        expect(await asked(w, 2)).toMatch(/^Go on now [^]*\n\nwhat is new[?]$/);
        // Done with: the start after this one is asked for what runs now, not for what ran then.
        w.say(over(H1), over(H2), over('bwait2'), over('bnest2'));
        await end();
        const again = world();
        again.host.start(record, dir, { why: 'boot-restore' });
        again.host.prompt(record.id, 'still there?', 'you');
        expect(await asked(again)).toBe('still there?');
    });

    it('what was not started again, and said so, is over with: the next start of Genie does not ask for it', async () => {
        const before = busy();
        await before.restart();
        await asked(before);
        before.say(helper(H1, 'Fix the links'), nested('bnest2', H1, 'again'), says(`- ${H2}: it was done\n- bwait: the build is over`));
        before.endTurn();
        await vi.waitFor(() => expect(before.chat()).toHaveLength(1));
        before.say(over(H1), over('bnest2'));
        await end();
        const w = world();
        w.host.start(record, dir, { why: 'boot-restore' });
        w.host.prompt(record.id, 'still there?', 'you');
        expect(await asked(w)).toBe('still there?');
    });

    it.each(['a restart', 'a crash of Genie'] as const)('%s after it was started again, its text not known: asked for once, not the old one beside it (Tynn #1627)', async (what) => {
        let w = busy();
        await w.restart();
        await asked(w);
        w.say(helper(H1, 'Fix the links'), helper(H2, 'Read the log'), task({ event: 'started', taskId: 'bwait2', toolUseId: 'toolu_bwait2', taskType: 'local_bash', description: 'Wait for the build', isBackgrounded: true }));
        if (what === 'a restart') await w.restart();
        else { await w.host.settled(); w = world(); w.host.start(record, dir, { why: 'boot-restore' }); }
        const words = (await asked(w)).split('\n').filter((l) => l.startsWith('- bwait'));
        expect(words).toEqual(['- bwait2: Wait for the build']);
    });

    it.each(['a restart', 'a crash of Genie'] as const)('a helper that its account’s limit ended, started again, and ended by the limit once more, then %s: asked for once, and not to wait for the reset (Tynn #1542, #1627)', async (what) => {
        const limited = task({ event: 'ended', taskId: H1, status: 'failed', summary: "Agent terminated early due to an API error: You've hit your 5-hour limit · resets 1:23am (UTC) (error type rate_limit, HTTP 429)" });
        const lines = (words: string) => words.split('\n').filter((l) => l.startsWith(`- ${H1}`) || l.startsWith(`- ${H2}`)).sort();
        const wanted = [`- ${H1}: Fix the links (its account had reached its limit; do not wait for the reset, resume it now)`, `- ${H2}: Read the log`].sort();
        let w = busy();
        w.say(limited);
        await w.restart();
        expect(lines(await asked(w))).toEqual(wanted);
        w.say(helper(H1, 'Fix the links'), helper(H2, 'Read the log'), limited);
        if (what === 'a restart') await w.restart();
        else { await w.host.settled(); w = world(); w.host.start(record, dir, { why: 'boot-restore' }); }
        expect(lines(await asked(w))).toEqual(wanted);
        // CONTROL: started again and not refused, it is asked for as any other.
        w.say(helper(H1, 'Fix the links'), helper(H2, 'Read the log'));
        await w.restart();
        expect(lines(await asked(w))).toEqual([`- ${H1}: Fix the links`, `- ${H2}: Read the log`].sort());
    });

    it('Genie ended without a word (a crash): what the saved rows say was running is asked for', async () => {
        const crashed = busy();
        await crashed.host.settled();
        const w = world();
        w.host.start(record, dir, { why: 'boot-restore' });
        const words = await asked(w);
        for (const s of [H1, H2, 'wait for the build of the links', WAIT]) expect(words).toContain(s);
    });

    /**
     * IT GOES ON WITH ITS WORK (Tynn #1537; the owner, 2026-12-29: "this should never happen"). An agent whose turn was over and that only
     * waited for its background work was asked to start that again and nothing else. It answered that what it waited for was gone, and
     * stood still with work open: nothing came after. Only one cut in the middle of a turn was told to continue.
     */
    describe('and then it goes on with its work (Tynn #1537)', () => {
        const GO_ON = /Go on now with the work you had open before the restart/;
        const GOES_ON = 'The agent goes on with its work.';
        const told = (w: World) => w.last().prompts.filter((p) => GO_ON.test(p)).length;
        /** What the agent answers when all it waited for is gone. */
        const gone = [H1, H2, 'bwait', 'bnest'].map((id) => `- ${id}: what it waited for is gone`).join('\n');
        const later = async () => { await new Promise((r) => { setTimeout(r, 50); }); };

        it.each(['boot-restore', 'restart', 'cli-update'] as const)('%s: its wait is gone, so it starts nothing again: told to go on, once, with nobody writing to it', async (why) => {
            let w = busy();
            if (why === 'boot-restore') { await end(); w = world(); expect(w.host.start(record, dir, { why })).toEqual({ ok: true }); }
            else await w.restart(why);
            expect(await asked(w)).not.toMatch(GO_ON);
            w.say(says(gone));
            w.endTurn();
            expect(await asked(w, 2)).toMatch(GO_ON);
            expect(w.chat()).toHaveLength(1);
            expect(w.chat()[0]).toContain('Wait for the build (what it waited for is gone)');
            expect(w.chat()[0]!.endsWith(GOES_ON)).toBe(true);
            w.say(says('I pushed it again.'));
            w.endTurn();
            await later();
            expect(w.last().prompts).toHaveLength(2);
        });

        it('those words are for the agent: the chat has them inside the line that says it goes on, and its answer below', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.say(says(gone));
            w.endTurn();
            await asked(w, 2);
            w.say(says('I pushed it again.'));
            w.endTurn();
            const seen = read(w);
            expect(seen.map((m) => [m.who, m.text])).toEqual([
                ['system', 'Genie asked atlas to start its background work again'], ['system', w.chat()[0]], ['agent', 'I pushed it again.'],
            ]);
            expect(seen[1]!.carried).toMatch(GO_ON);
        });

        it('told before that line is there: a line of its own until then, and never two', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            all(w); w.endTurn();
            await asked(w, 2);
            const system = () => read(w).filter((m) => m.who !== 'agent').slice(1);
            expect(system().map((m) => [m.who, m.text])).toEqual([['system', 'Genie told atlas to go on with its work']]);
            expect(system()[0]!.carried).toMatch(GO_ON);
            w.minute();
            await vi.waitFor(() => expect(w.chat()).toHaveLength(1));
            expect(system().map((m) => m.text)).toEqual(w.chat());
            expect(system()[0]!.carried).toMatch(GO_ON);
        });

        it('all of it runs again: told once too', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            all(w); w.say(nested('bnest2', H1, 'again')); w.endTurn();
            expect(await asked(w, 2)).toMatch(GO_ON);
            w.endTurn();
            await later();
            expect(w.last().prompts).toHaveLength(2);
            expect(w.chat()).toEqual([`Started again after the restart: 2 helpers, 2 background commands. ${GOES_ON}`]);
        });

        it.each(['as Genie starts it', 'as a restart does'] as const)('one cut in the middle of a turn is told that, %s, and nothing more', async (how) => {
            const w = busy();
            await w.restart();
            if (how === 'as Genie starts it') expect(w.host.prompt(record.id, RESUME_AFTER_RESTART, 'genie')).toBe(true);
            else await w.host.deliverOwed(record.id, { text: RESUME_AFTER_RESTART, by: 'genie', turn: true });
            await asked(w);
            w.say(says(gone));
            w.endTurn();
            expect(await asked(w, 2)).toContain(RESUME_AFTER_RESTART);
            w.endTurn();
            await later();
            expect(w.last().prompts).toHaveLength(2);
            expect(told(w)).toBe(0);
            expect(w.chat()[0]!.endsWith(GOES_ON)).toBe(true);
        });

        /** Genie was to stop and did not (Tynn #1535): who was stopped for it comes back in the same Genie, as genie-host does it. */
        async function calledOff(w: World, interrupted: boolean) {
            w.host.holdForShutdown();
            w.host.endForShutdown(record.id);
            await w.host.ended(record.id);
            expect(w.host.prompt(record.id, 'what is new?', 'you')).toBe(true);
            w.host.releaseAfterShutdown();
            expect(w.host.start(record, dir, { why: 'called-off' })).toEqual({ ok: true });
            await w.host.deliverKept(record.id, interrupted ? { text: RESUME_AFTER_CALLED_OFF, by: 'genie', turn: true } : undefined);
            const request = await asked(w);
            for (const id of [H1, H2]) expect(request).toContain(id);
            // Genie never stopped, so it was not started again either.
            expect(request).toContain('Genie stopped you for a restart that was called off, and started you again in a new Claude process.');
            for (const text of ['what is new?', RESUME_AFTER_CALLED_OFF, 'Genie was started again']) expect(request).not.toContain(text);
            w.say(says(gone));
            w.endTurn();
            await vi.waitFor(() => expect(w.last().prompts.join('|')).toContain('what is new?'), { timeout: 10_000 });
            for (let i = 0; i < 3; i += 1) { w.endTurn(); await later(); }
            return w.last().prompts.join('|');
        }
        const times = (all: string, text: string) => all.split(text).length - 1;

        it('stopped in its turn for a restart that was called off: told that, once, and not also to go on; what a person wrote meanwhile goes once', async () => {
            const w = busy();
            w.host.prompt(record.id, 'the next thing', 'you');
            w.say(says('I begin.'));
            const all = await calledOff(w, true);
            expect([times(all, RESUME_AFTER_CALLED_OFF), times(all, 'what is new?'), told(w)]).toEqual([1, 1, 0]);
        });

        it('stopped for it while only its helpers worked: told to go on, once, and nothing of a turn that was cut', async () => {
            const w = busy();
            const all = await calledOff(w, false);
            expect([times(all, RESUME_AFTER_CALLED_OFF), times(all, 'what is new?'), told(w)]).toEqual([0, 1, 1]);
        });

        it('the same when that went into the first turn, because it took more than a minute', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.host.prompt(record.id, RESUME_AFTER_RESTART, 'genie');
            w.minute();
            expect(w.last().prompts).toHaveLength(2);
            w.say(says(gone));
            w.endTurn();
            await vi.waitFor(() => expect(w.chat()).toHaveLength(1));
            await later();
            expect(told(w)).toBe(0);
        });

        it('a first turn of more than a minute, with nobody writing: told when it is over', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.minute();
            w.say(says(gone));
            w.endTurn();
            expect(await asked(w, 2)).toMatch(GO_ON);
        });

        it.each([['the person', 'you', {}], ['a mail', 'genie', { retold: true }]] as const)('what waits from %s goes in the same turn, below it', async (_who, by, context) => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.host.handOff(record.id, 'what is new?', by, context);
            w.say(says(gone));
            w.endTurn();
            const next = await asked(w, 2);
            expect(next).toMatch(GO_ON);
            expect(next.endsWith('\n\nwhat is new?')).toBe(true);
            w.endTurn();
            await later();
            expect(w.last().prompts).toHaveLength(2);
        });

        it('the first turn fails: it is told after the next turn that works, and not before', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.endTurn(FAILED);
            await vi.waitFor(() => expect(w.chat()).toHaveLength(1));
            await later();
            expect(w.last().prompts).toHaveLength(1);
            expect(w.chat()[0]).not.toContain(GOES_ON);
            w.host.prompt(record.id, 'still there?', 'you');
            w.endTurn(FAILED);
            await later();
            expect(told(w)).toBe(0);
            w.host.prompt(record.id, 'and now?', 'you');
            w.say(says('Yes.'));
            w.endTurn();
            expect(await asked(w, 4)).toMatch(/^Go on now /);
            // The line of the turn that failed said nothing of it.
            expect(read(w).at(-1)).toMatchObject({ who: 'system', text: 'Genie told atlas to go on with its work', carried: expect.stringMatching(GO_ON) });
            w.endTurn();
            await later();
            expect(w.last().prompts).toHaveLength(4);
        });

        it('the first turn fails, and the person stops the next one: not told', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.endTurn(FAILED);
            w.host.prompt(record.id, 'still there?', 'you');
            expect(w.host.cancel(record.id)).toEqual({ ok: true });
            w.endTurn(CANCELLED);
            w.host.prompt(record.id, 'what is new?', 'you');
            w.say(says('Nothing.'));
            w.endTurn();
            await later();
            expect(told(w)).toBe(0);
        });

        it('the provider is overloaded in the first turn: that goes again by itself, is answered once, and then it is told', async () => {
            const w = busy();
            await w.restart();
            const words = await asked(w);
            w.endTurn(OVERLOADED);
            await later();
            expect(w.last().prompts).toHaveLength(1);
            w.retry();
            expect(await asked(w, 2)).toBe(words);
            w.say(says(gone));
            w.endTurn();
            expect(await asked(w, 3)).toMatch(/^Go on now /);
            w.endTurn();
            await later();
            expect(w.last().prompts).toHaveLength(3);
            expect(w.chat()).toHaveLength(1);
            expect(w.chat()[0]!.endsWith(GOES_ON)).toBe(true);
        });

        it('the limit is reached in the first turn: asked again after it, and then told', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            const resetsAtMs = Date.now() + 3_600_000;
            w.say({ sessionUpdate: 'notice', notice: { level: 'info', message: 'You have hit your limit' }, _meta: { 'particle.academy/rate_limit': { status: 'rejected', rateLimitType: 'five_hour', resetsAtMs, windows: { five_hour: { utilization: 1, resetsAtMs } }, raw: {} } } });
            w.endTurn({ stopReason: null, isError: true, raw: 'error_during_execution', failure: { kind: 'rate_limit', reason: 'rate_limit' } } as TurnOutcomeLike);
            await later();
            expect(w.last().prompts).toHaveLength(1);
            w.limitOver();
            expect(await asked(w, 2)).toContain(WAIT);
            w.say(says(gone));
            w.endTurn();
            expect(await asked(w, 3)).toMatch(GO_ON);
            w.endTurn();
            await later();
            expect(told(w)).toBe(1);
            expect(w.last().prompts).toHaveLength(3);
        });

        /** What Genie says of the turn it is in gives the agent no work: ended there, it stood still, and the chat said that it goes on (the review of #1537). */
        const endedLine = (w: World) => w.host.rowsFor(record.id).flatMap((r) => (r.event.kind === 'notice' && /^(You stopped|Genie.s no-output timeout ended) Bash/.test(r.event.message) ? [r.event.message] : []));
        const LATER = 'Its turn goes on, and the agent is told as soon as it can take a message.', NOW = 'The agent was told and its turn goes on.';
        const hangs = (w: World) => {
            w.say({ sessionUpdate: 'tool_call', toolCallId: 'hangs', name: 'Bash', title: 'Bash', status: 'pending' }, { sessionUpdate: 'tool_call_update', toolCallId: 'hangs', status: 'in_progress', rawInput: { command: 'bash look.sh' } });
            w.child();
        };

        it.each(['you', 'timeout'] as const)('a call of the first turn is ended (%s): it is told of that and to go on, in one message, as what waits is', async (cause) => {
            const w = busy();
            await w.restart();
            await asked(w);
            hangs(w);
            expect(await w.host.stopToolCall(record.id, 'hangs', cause)).toEqual({ ok: true, ended: 1 });
            expect(w.last().prompts).toHaveLength(1);
            // The line says what is true now: it has not been told yet.
            expect(endedLine(w)).toEqual([expect.stringContaining(LATER)]);
            expect(endedLine(w)[0]).not.toContain('was told');
            w.say(says(gone));
            w.endTurn();
            const next = await asked(w, 2);
            expect(next).toMatch(GO_ON);
            expect(next).toContain('Genie ended your tool call');
            w.endTurn();
            await later();
            expect(w.last().prompts).toHaveLength(2);
            expect(w.chat()).toHaveLength(1);
            expect(w.chat()[0]!.endsWith(GOES_ON)).toBe(true);
        });

        it('a call of a first turn of more than a minute is ended: told of that in the turn, and to go on once it is over', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.minute();
            hangs(w);
            expect(await w.host.stopToolCall(record.id, 'hangs', 'timeout')).toEqual({ ok: true, ended: 1 });
            expect(await asked(w, 2)).toMatch(/^Genie ended your tool call/);
            expect(endedLine(w)).toEqual([expect.stringContaining(NOW)]);
            w.say(says(gone));
            w.endTurn();
            expect(await asked(w, 3)).toMatch(GO_ON);
            w.endTurn();
            await later();
            expect(told(w)).toBe(1);
            expect(w.chat()).toHaveLength(1);
            expect(w.chat()[0]!.endsWith(GOES_ON)).toBe(true);
        });

        it('a call is ended and the provider takes nothing in the middle of a turn: the line does not say that the agent was told', async () => {
            const w = busy();
            w.host.prompt(record.id, 'more work', 'you');
            hangs(w);
            w.last().refuses = true;
            expect(await w.host.stopToolCall(record.id, 'hangs', 'you')).toEqual({ ok: true, ended: 1 });
            expect(endedLine(w)).toEqual([expect.stringContaining(LATER)]);
        });

        it('asked in the first turn why it is silent: still told to go on, once', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.host.prompt(record.id, 'Your turn has been silent.', 'genie', { aside: true });
            w.say(says(gone));
            w.endTurn();
            const next = await asked(w, 2);
            expect(next).toMatch(GO_ON);
            expect(next.endsWith('Your turn has been silent.')).toBe(true);
            w.endTurn();
            await later();
            expect(told(w)).toBe(1);
        });

        it('the provider does not take it: the chat does not say that it goes on, but that it was not told', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.say(says(gone));
            w.last().refuses = true;
            w.endTurn();
            await vi.waitFor(() => expect(w.chat()).toHaveLength(2));
            expect(told(w)).toBe(0);
            expect(w.chat().filter((line) => line.includes(GOES_ON))).toEqual([]);
            expect(w.chat().filter((line) => line.includes('it takes nothing now'))).toHaveLength(1);
            expect(w.chat().filter((line) => line.includes('Wait for the build (what it waited for is gone)'))).toHaveLength(1);
        });

        it('CONTROL: one that had nothing in the background is told nothing', async () => {
            const w = busy();
            w.say(over(H1), over(H2), over('bwait'), over('bnest'));
            await w.restart();
            await later();
            expect(w.last().prompts).toEqual([]);
        });

        it('the person stopped it: not told, and not said', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            expect(w.host.cancel(record.id)).toEqual({ ok: true });
            w.endTurn(CANCELLED);
            await vi.waitFor(() => expect(w.chat()).toHaveLength(1));
            await later();
            expect(w.last().prompts).toHaveLength(1);
            expect(w.chat()[0]).not.toContain(GOES_ON);
        });

        it('it has a question open with the person: told once all the same, to go on with what does not depend on the answer, and not to ask it again', async () => {
            const w = busy();
            await w.restart();
            await asked(w);
            w.say(says(gone));
            w.endTurn();
            const next = await asked(w, 2);
            expect(next).toMatch(GO_ON);
            expect(next).toMatch(/A question you have open with the person stays open: do not ask it again, and go on with what does not depend on the answer/);
            w.say(says('Done.'));
            w.endTurn();
            await later();
            expect(told(w)).toBe(1);
            await vi.waitFor(() => expect(w.chat()).toHaveLength(1));
            expect(w.chat()[0]).toContain(GOES_ON);
        });
    });

    const HELPERS = ['a1', 'a2', 'a3'].map((x) => `${x}0000000000000ff`);
    /** Three helpers and ten commands, as one switch cut them on 2026-12-28. */
    function thirteen(): World {
        const w = world();
        w.host.start(record, dir);
        w.host.prompt(record.id, 'work', 'you');
        w.say(...HELPERS.map((h, i) => helper(h, `helper ${i + 1}`)));
        for (let i = 0; i < 10; i += 1) w.say(...command(`b${i}`, `bash chain.sh ${i}`, `chain ${i}`));
        w.endTurn();
        return w;
    }
    /** Which of the thirteen the words ask for, each as often as they do. */
    const asksFor = (words: string): string[] => words.split('\n').flatMap((l) => { const m = /^- (a[123])0+ff: |^- \S+: .*command: bash chain[.]sh ([0-9])$/.exec(l); return m ? [m[1] ?? m[2]!] : []; }).sort();
    const ALL = [...'0123456789', 'a1', 'a2', 'a3'];

    it('three helpers and ten commands: each runs again or is named with its reason', async () => {
        const w = thirteen();
        await w.restart('account-back');
        expect(asksFor(await asked(w))).toEqual(ALL);
        w.say(...HELPERS.map((h, i) => helper(h, `helper ${i + 1}`)));
        for (let i = 0; i < 8; i += 1) w.say(...command(`c${i}`, `bash chain.sh ${i}`, `again ${i}`));
        w.say(says('- b8: its run is over\n- b9: the same as b7'));
        w.endTurn();
        await vi.waitFor(() => expect(w.chat()).toEqual(['Started again after the restart: 3 helpers, 8 of 10 background commands. Not started again: chain 8 (its run is over); chain 9 (the same as b7). The agent goes on with its work.']));
        expect(w.last().prompts).toHaveLength(2);
    });

    it.each([['here', false], ['with Genie itself', true]] as const)('the same, restarted again (%s) half-way through the first turn: every one is asked for once more, none twice, none lost', async (_what, whole) => {
        let w = thirteen();
        await w.restart('account-back');
        await asked(w);
        // Two helpers and four commands run again, and one of those is over already, when the next process comes.
        w.say(helper(HELPERS[0]!, 'helper 1'), helper(HELPERS[1]!, 'helper 2'));
        for (let i = 0; i < 4; i += 1) w.say(...command(`c${i}`, `bash chain.sh ${i}`, `again ${i}`));
        w.say(over('c3'));
        if (whole) { await end(); w = world(); expect(w.host.start(record, dir, { why: 'boot-restore' })).toEqual({ ok: true }); }
        else await w.restart('cli-update');
        expect(asksFor(await asked(w))).toEqual(ALL.filter((x) => x !== '3'));
        // And a third time, before anything of it was done.
        await w.restart();
        expect(asksFor(await asked(w))).toEqual(ALL.filter((x) => x !== '3'));
    });
});
