import { cp, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountRecord } from '../src/core/accounts.js';
import { RESUME_AFTER_USER_RESTART } from '../src/core/agent-ops.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import { AgentSession, type DriverEvents, type SessionDriver } from '../src/core/session.js';
import { ThreadStore } from '../src/core/thread-store.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';

/**
 * THE WORDS THAT MAKE AN AGENT CARRY ON ARE OWED UNTIL IT HAS THEM (Tynn #1248). A move that worked, a move that failed and a Restart end a
 * turn, start the agent again and tell it to go on. Those words went through one read of the agent's record: when that read failed they
 * were dropped, nothing said so, and the agent sat idle until somebody wrote to it.
 */

const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
const acct = (n: string): AccountRecord => ({
    id: `account_${n.repeat(32)}`, provider: 'claude', label: `Account ${n}`, labelEdited: true, home: '/home/.claude', legacy: false,
    identity: { name: null, email: null, plan: null }, createdAt: '2026-11-21T00:00:00Z', configDir: `/genie/accounts/claude/${n}`, method: 'subscription',
});
const A = acct('1'), B = acct('2');
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
const textOf = (content: unknown): string => (Array.isArray(content)
    ? content.map((b) => (typeof b === 'object' && b !== null && typeof (b as { text?: unknown }).text === 'string' ? (b as { text: string }).text : '')).join('')
    : String(content));
const busy = () => Object.assign(new Error('EBUSY: resource busy or locked, open'), { code: 'EBUSY' });
const count = (text: string, words: string) => text.split(words).length - 1;

interface Run { agent: string; account: string | undefined; prompts: string[]; events: DriverEvents }

describe('the words to carry on', { timeout: 60_000 }, () => {
    let dir: string;
    const copies: string[] = [];
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-owed-')); });
    afterEach(async () => {
        vi.restoreAllMocks();
        for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); }
        for (const one of [dir, ...copies.splice(0)]) await rm(one, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    /** The limit on a read of the chat, which is over when the test says so and not before, however slow the machine is. */
    function limit() {
        const waiting = new Set<() => void>(), asked: number[] = [];
        return {
            asked,
            readLater: (ms: number, fire: () => void) => { asked.push(ms); waiting.add(fire); return () => { waiting.delete(fire); }; },
            over: () => { for (const fire of [...waiting]) fire(); },
        };
    }

    /** The next run's look at what the one before left in the background, its first read of the chat. It takes no work until that is over, which the test says. */
    function look() {
        let over!: () => void, held = false;
        const until = new Promise<void>((resolve) => { over = resolve; }), real = ThreadStore.prototype.activeLinesFromEnd;
        vi.spyOn(ThreadStore.prototype, 'activeLinesFromEnd').mockImplementation(function (this: ThreadStore, key) {
            const lines = real.call(this, key);
            if (held) return lines;
            held = true;
            return (async function* () { await until; yield* lines; })();
        });
        return { over };
    }

    function world(options: Pick<ReturnType<typeof limit>, 'readLater'> | Record<string, never> = {}) {
        const state = { active: A, failOn: [] as string[], refuse: false, silent: false, answer: () => {} };
        const runs: Run[] = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = {
            snapshot: () => [...processes],
            killTree: (targets) => { const ids = new Set(targets.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: targets.length, refused: false }; },
        };
        const driverFor: DriverFor = (agent, _cwd, _resume, extras) => ({ events }) => {
            const pid = process.pid + 6_000_000 + runs.length + 1;
            let running = false;
            const silent = state.silent;
            const run: Run = { agent: agent.id, account: extras?.account?.label, prompts: [], events };
            runs.push(run);
            const driver: SessionDriver = {
                start: () => {
                    if (run.account !== undefined && state.failOn.includes(run.account)) throw new Error('its command was not found');
                    running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' });
                },
                prompt: (content) => { if (state.refuse) throw new Error('the CLI took nothing'); run.prompts.push(textOf(content)); },
                cancel: () => Promise.resolve(),
                kill: () => { running = false; processes = processes.filter((p) => p.pid !== pid); },
                get running() { return running; }, get cliSessionId() { return THREAD; },
                ...(silent ? { modelState: () => new Promise<never>((_, no) => { state.answer = () => { no(new Error('it ended')); }; }) } : {}),
            };
            return driver;
        };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0, activeAccount: () => state.active, threadInAccount: () => 'present', ...options });
        hosts.push(host);
        const records = new Map<AgentId, AgentRecord>();
        const start = (name = 'atlas', known?: AgentRecord): AgentId => {
            const record: AgentRecord = known ?? { ...agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name }), threadId: THREAD, permissions: 'ask', lastTurn: 1 };
            records.set(record.id, record);
            expect(host.start(record, dir)).toEqual({ ok: true });
            return record.id;
        };
        const switchTo = (to: AccountRecord) => { state.active = to; host.accountChanged('claude'); host.accountSwitched('claude', { account: to, headroom: null }); };
        const restart = async (id: AgentId, words?: string) => {
            host.stop(id, { graceful: false });
            await host.ended(id);
            const started = host.start(records.get(id)!, dir);
            expect(started).toEqual({ ok: true });
            await host.deliverOwed(id, words === undefined ? undefined : { text: words, by: 'genie' });
        };
        const of = (id: AgentId) => runs.filter((r) => r.agent === id);
        const last = (id: AgentId) => of(id).at(-1)!;
        const told = (id: AgentId) => of(id).flatMap((r) => r.prompts).join('\n');
        const notices = (id: AgentId) => host.ledgerFor(id).flatMap((r) => (r.event.kind === 'notice' ? [r.event.message] : [])).join('\n');
        /** An agent in the middle of a turn, whose words are written before anything else happens. */
        const working = async (): Promise<AgentId> => {
            const id = start();
            host.prompt(id, 'work', 'you');
            last(id).events.onUpdate?.(says('Looking'));
            await host.settled();
            return id;
        };
        return { state, host, records, runs, start, switchTo, restart, of, last, told, notices, working };
    }
    type World = ReturnType<typeof world>;

    /** The three that end a turn and tell the agent to go on, and how many runs there are once the agent is there again. */
    const WAYS = [
        { way: 'a move that failed', words: 'carry on from where you left off', runs: 3, go: async (w: World, _id: AgentId) => { w.state.failOn = [B.label]; w.switchTo(B); } },
        { way: 'a move that worked', words: 'carry on from where you left off', runs: 2, go: async (w: World, _id: AgentId) => { w.switchTo(B); } },
        { way: 'a Restart', words: RESUME_AFTER_USER_RESTART, runs: 2, go: async (w: World, id: AgentId) => { await w.restart(id, RESUME_AFTER_USER_RESTART).catch(() => undefined); } },
    ];
    const noRead = () => vi.spyOn(ThreadStore.prototype, 'activeLinesFromEnd').mockImplementation(() => { throw busy(); });

    describe.each(WAYS)('after $way', ({ words, runs, go }) => {
        it('reach the agent when its chat cannot be read, once', async () => {
            const w = world(), id = await w.working();
            noRead();
            await go(w, id);
            await vi.waitFor(() => { expect(w.of(id)).toHaveLength(runs); expect(w.last(id).prompts.join('\n')).toContain(words); }, { timeout: 20_000 });
            expect(count(w.told(id), words)).toBe(1);
            // What waited in the chat could not be read: the person is told, with what to press.
            await vi.waitFor(() => { expect(w.notices(id)).toMatch(/could not read this chat.*Press Restart/); }, { timeout: 5_000 });
        });

        it('stay owed when the agent does not take them: the chat and the agent say so, and a Restart hands them over, once', async () => {
            const w = world(), id = await w.working();
            w.state.refuse = true;
            await go(w, id);
            await vi.waitFor(() => { expect(w.host.refusals.get(id)).toMatch(/not told to carry on: the CLI took nothing\. Press Restart/); }, { timeout: 20_000 });
            expect(w.notices(id)).toMatch(/not told to carry on: the CLI took nothing\. Press Restart/);
            w.state.refuse = false;
            // A Restart starts on the active account, which the world let fail for the move.
            w.state.failOn = [];
            await w.restart(id);
            await vi.waitFor(() => { expect(w.last(id).prompts.join('\n')).toContain(words); }, { timeout: 10_000 });
            expect(w.host.refusals.has(id)).toBe(false);
            await w.host.settled();
            await w.restart(id);
            await w.host.deliverOwed(id);
            expect(count(w.told(id), words)).toBe(1);
        });

        it('that got through are never sent again, also when what came after them failed', async () => {
            const w = world(), id = await w.working();
            let failed = 0, given = false;
            const real = AgentSession.prototype.deliver;
            vi.spyOn(AgentSession.prototype, 'deliver').mockImplementation(function (this: AgentSession, ...args) { const held = real.apply(this, args); if (args[0].includes(words)) given = true; return held; });
            w.host.subscribe((agent) => { if (failed === 0 && given && agent === id) { failed += 1; throw new Error('a window went away'); } });
            await go(w, id);
            await vi.waitFor(() => { expect(failed).toBe(1); }, { timeout: 20_000 });
            await w.host.moved();
            await w.host.settled();
            w.state.failOn = [];
            await w.restart(id);
            await w.host.deliverOwed(id);
            expect(count(w.told(id), words)).toBe(1);
        });

        it('do not wait for another agent, whose chat is not being written', async () => {
            const w = world(), id = await w.working(), other = w.start('birch');
            let letGo!: () => void;
            const held = new Promise<void>((resolve) => { letGo = resolve; });
            const real = ThreadStore.prototype.appendLog;
            const otherLog = (key: string) => key.includes(other);
            vi.spyOn(ThreadStore.prototype, 'appendLog').mockImplementation(async function (this: ThreadStore, key, entries) { if (otherLog(key)) await held; return real.call(this, key, entries); });
            // One that Genie is writing to, and one whose messages wait to be handed over behind that write.
            w.last(other).events.onUpdate?.(says('Slow'));
            w.host.prompt(other, 'more', 'you');
            const theirs = w.host.deliverOwed(other);
            try {
                await go(w, id);
                await vi.waitFor(() => { expect(w.of(id)).toHaveLength(runs); expect(w.last(id).prompts.join('\n')).toContain(words); }, { timeout: 10_000 });
            } finally { letGo(); }
            await theirs;
        });
    });

    it('after a move that failed the agent is left where it came back, however long its chat takes', async () => {
        const w = world(), id = await w.working();
        let refused = 0;
        const real = ThreadStore.prototype.activeLinesFromEnd;
        // A second at the least: longer than a look at the first run, asked for just before that run ended, waits.
        vi.spyOn(ThreadStore.prototype, 'activeLinesFromEnd').mockImplementation(async function* (this: ThreadStore, key) { refused += 1; await new Promise((r) => { setTimeout(r, 1_000); }); yield* real.call(this, key); });
        w.state.failOn = [B.label];
        w.switchTo(B);
        await vi.waitFor(() => { expect(w.told(id)).toContain('carry on from where you left off'); }, { timeout: 20_000 });
        await w.host.moved();
        expect(refused).toBeGreaterThan(0);
        expect(w.of(id).map((r) => r.account)).toEqual([A.label, B.label, A.label]);
        expect(w.last(id).prompts.join('\n')).toContain('carry on from where you left off');
        // And the person's next switch is still taken.
        w.state.failOn = [];
        w.last(id).events.onUpdate?.(says('Going on'));
        w.switchTo(B);
        await vi.waitFor(() => { expect(w.last(id).account).toBe(B.label); expect(w.last(id).prompts.join('\n')).toContain('carry on from where you left off'); }, { timeout: 20_000 });
    });

    it('that it was not told is off its page once it works again', async () => {
        const w = world(), id = await w.working();
        w.state.refuse = true;
        w.switchTo(B);
        await vi.waitFor(() => { expect(w.host.refusals.get(id)).toMatch(/not told to carry on/); }, { timeout: 20_000 });
        w.state.refuse = false;
        w.host.prompt(id, 'go on', 'you');
        expect(w.last(id).prompts.join('\n')).toContain('go on');
        expect(w.host.refusals.has(id)).toBe(false);
    });

    it('a message that waited goes first, once the chat can be read again', async () => {
        const w = world(), id = await w.working();
        await w.host.recordOwed(id, 'and the tests too', 'you');
        let refused = 0;
        const real = ThreadStore.prototype.activeLinesFromEnd;
        vi.spyOn(ThreadStore.prototype, 'activeLinesFromEnd').mockImplementation(function (this: ThreadStore, key) { if (refused < 2) { refused += 1; throw busy(); } return real.call(this, key); });
        w.switchTo(B);
        await vi.waitFor(() => { expect(w.last(id).prompts.join('\n')).toContain('carry on from where you left off'); }, { timeout: 20_000 });
        expect(refused).toBe(2);
        const told = w.last(id).prompts.join('\n');
        expect(told.indexOf('and the tests too')).toBeGreaterThanOrEqual(0);
        expect(told.indexOf('and the tests too')).toBeLessThan(told.indexOf('carry on from where you left off'));
    });

    it('a move that could not go back either: the words wait for the Restart', async () => {
        const w = world(), id = await w.working();
        w.state.failOn = [A.label, B.label];
        w.switchTo(B);
        await vi.waitFor(() => { expect(w.of(id)).toHaveLength(3); }, { timeout: 20_000 });
        await w.host.moved();
        w.state.failOn = [];
        await w.restart(id);
        expect(count(w.told(id), 'carry on from where you left off')).toBe(1);
        expect(w.last(id).prompts.join('\n')).toContain('carry on from where you left off');
    });

    /** A move that could not go back either, and Genie closed before the Restart. */
    async function closedOwing() {
        const w = world(), id = await w.working();
        w.state.failOn = [A.label, B.label];
        w.switchTo(B);
        await vi.waitFor(() => { expect(w.of(id)).toHaveLength(3); }, { timeout: 20_000 });
        await w.host.moved();
        w.host.stopAll();
        await w.host.drained(0);
        await w.host.settled();
        expect(count(w.told(id), 'carry on from where you left off')).toBe(0);
        return { id, record: w.records.get(id)! };
    }

    it('a move that could not go back either, and Genie closes before the Restart: the next Genie has the words, once', async () => {
        const { id, record } = await closedOwing();
        // Another Genie on the same data: all it knows of the first is what that one wrote down.
        const next = world(), { over } = look();
        next.start('atlas', record);
        await next.host.deliverOwed(id);
        // Handed to the run, which takes no work yet: it has them when the look is over.
        expect(count(next.told(id), 'carry on from where you left off')).toBe(0);
        over();
        await vi.waitFor(() => { expect(count(next.told(id), 'carry on from where you left off')).toBe(1); }, { timeout: 20_000 });
        await next.host.settled();
        await next.restart(id);
        expect(count(next.told(id), 'carry on from where you left off')).toBe(1);
    });

    it('that next Genie closes too, before its run takes work: the one after it has the words, once', async () => {
        const { id, record } = await closedOwing();
        const next = world(), { over } = look();
        next.start('atlas', record);
        await next.host.deliverOwed(id);
        next.host.stopAll();
        over();
        await next.host.drained(0);
        await next.host.settled();
        expect(count(next.told(id), 'carry on from where you left off')).toBe(0);
        const third = world();
        third.start('atlas', record);
        await third.host.deliverOwed(id);
        await vi.waitFor(() => { expect(count(third.told(id), 'carry on from where you left off')).toBe(1); }, { timeout: 20_000 });
        await third.host.settled();
        await third.restart(id);
        expect(count(third.told(id), 'carry on from where you left off')).toBe(1);
    });

    it('that next Genie is gone at once, with nothing said, before its run takes work: the one after it has the words, once', async () => {
        const { id, record } = await closedOwing();
        const next = world(), { over } = look();
        next.start('atlas', record);
        await next.host.deliverOwed(id);
        // What it wrote down so far is all there is of it: the words are with its run, and it never ends that run.
        const chat = async (): Promise<string> => (await Promise.all((await readdir(dir, { recursive: true })).filter((f) => f.endsWith('.jsonl')).map((f) => readFile(join(dir, f), 'utf8')))).join('');
        await vi.waitFor(async () => { expect(await chat()).toContain('"status":"carried"'); }, { timeout: 20_000 });
        expect(count(next.told(id), 'carry on from where you left off')).toBe(0);
        const left = await mkdtemp(join(tmpdir(), 'genie-owed-left-'));
        copies.push(dir);
        await cp(dir, left, { recursive: true });
        dir = left;
        over();
        const third = world();
        third.start('atlas', record);
        await third.host.deliverOwed(id);
        await vi.waitFor(() => { expect(count(third.told(id), 'carry on from where you left off')).toBe(1); }, { timeout: 20_000 });
        await third.host.settled();
        await third.restart(id);
        expect(count(third.told(id), 'carry on from where you left off')).toBe(1);
    });

    describe('what stands before them in the agent\'s line', () => {
        const LINE = [
            { what: 'the person sends a message that waited', ask: (w: World, id: AgentId): Promise<unknown> => w.host.resolvePrompt(id, 'a-message', 'send') },
            { what: 'a flow keeps a message for later', ask: (w: World, id: AgentId): Promise<unknown> => w.host.keepFlowPrompt(id, 'the flow asks', 'nightly') },
        ];
        it.each(LINE)('$what, and the chat never answers: a Restart still tells the agent to carry on', async ({ ask }) => {
            const { readLater, over } = limit();
            const w = world({ readLater }), id = await w.working();
            let asked = 0;
            vi.spyOn(ThreadStore.prototype, 'activeLinesFromEnd').mockImplementation(async function* () { asked += 1; await new Promise<never>(() => undefined); yield []; });
            const before = ask(w, id).then(() => 'answered', () => 'refused');
            await vi.waitFor(() => { expect(asked).toBeGreaterThan(0); }, { timeout: 10_000 });
            void w.restart(id, RESUME_AFTER_USER_RESTART);
            await vi.waitFor(() => { over(); expect(w.of(id)).toHaveLength(2); expect(count(w.last(id).prompts.join('\n'), RESUME_AFTER_USER_RESTART)).toBe(1); }, { timeout: 15_000 });
            expect(await before).toBe('refused');
        });

        it.each(LINE)('$what, and another agent\'s chat is not being written: it is not waited for', async ({ ask }) => {
            const w = world(), id = await w.working(), other = w.start('birch');
            let letGo!: () => void;
            const held = new Promise<void>((resolve) => { letGo = resolve; });
            const real = ThreadStore.prototype.appendLog;
            vi.spyOn(ThreadStore.prototype, 'appendLog').mockImplementation(async function (this: ThreadStore, key, entries) { if (key.includes(other)) await held; return real.call(this, key, entries); });
            w.host.prompt(other, 'more', 'you');
            let answered = false;
            const asked = ask(w, id).then(() => { answered = true; });
            try { await vi.waitFor(() => { expect(answered).toBe(true); }, { timeout: 15_000 }); } finally { letGo(); }
            await asked;
        });
    });

    describe('while they are being handed over', () => {
        /** The second run, on Account 2, there and not told yet: its chat is being read for that until `letGo`. */
        const reading = async (options: Parameters<typeof world>[0] = {}) => {
            const w = world(options), id = await w.working();
            let letGo!: () => void, waiting = false;
            const held = new Promise<void>((resolve) => { letGo = resolve; });
            const real = ThreadStore.prototype.activeLinesFromEnd;
            vi.spyOn(ThreadStore.prototype, 'activeLinesFromEnd').mockImplementation(function (this: ThreadStore, key) {
                // The hand-over's read, not the window's of the same file.
                const handOver = (new Error().stack ?? '').includes('readPromptRows') && w.of(id).length === 2;
                const lines = real.call(this, key);
                return (async function* () { if (handOver) { waiting = true; await held; } yield* lines; })();
            });
            w.switchTo(B);
            await vi.waitFor(() => { expect(w.of(id)).toHaveLength(2); expect(waiting).toBe(true); }, { timeout: 20_000 });
            return { w, id, letGo };
        };
        /** What counts in the end: where the agent is, that a run alive to act on them was told once, and that nothing is owed or said to be. */
        const outcome = async (w: World, id: AgentId, on: AccountRecord) => {
            await w.host.moved();
            await w.host.settled();
            const before = w.of(id).length;
            await w.host.deliverOwed(id);
            expect(w.of(id)).toHaveLength(before);
            expect(w.host.probe(id)?.running).toBe(true);
            expect(w.last(id).account).toBe(on.label);
            expect(times(w.last(id))).toBe(1);
            expect(count(w.told(id), 'carry on from where you left off')).toBe(1);
            expect(w.host.queuedPromptIds(id)).toEqual([]);
            expect(w.host.refusals.has(id)).toBe(false);
        };
        const times = (run: Run | undefined) => count(run?.prompts.join('\n') ?? '', 'carry on from where you left off');

        it('the person switches again: the agent moves there too, and is told there, once', async () => {
            const { w, id, letGo } = await reading();
            w.switchTo(A);
            letGo();
            // The second run is about to end, so the words wait for the third, as anything sent after a switch does.
            await vi.waitFor(() => { expect(times(w.of(id)[2])).toBe(1); }, { timeout: 20_000 });
            await outcome(w, id, A);
            expect(w.notices(id)).not.toMatch(/not told to carry on|could not read/);
        });

        it('the person restarts the agent: the run that is there then gets them, once', async () => {
            const { w, id, letGo } = await reading();
            const restarted = w.restart(id);
            await vi.waitFor(() => { expect(w.of(id)).toHaveLength(3); }, { timeout: 10_000 });
            letGo();
            await restarted;
            await outcome(w, id, B);
            expect(w.notices(id)).not.toMatch(/not told to carry on|could not read/);
        });

        it('a chat that never answers holds neither a Restart nor the words for ever', async () => {
            const { readLater, over, asked } = limit();
            const { w, id } = await reading({ readLater });
            const restarted = w.restart(id);
            await vi.waitFor(() => { expect(w.of(id)).toHaveLength(3); }, { timeout: 10_000 });
            // The read never ends, so until its limit is over nobody has the words.
            expect(count(w.told(id), 'carry on from where you left off')).toBe(0);
            expect(asked).toContain(30_000);
            over();
            await restarted;
            await vi.waitFor(() => { expect(times(w.of(id)[2])).toBe(1); }, { timeout: 10_000 });
            await outcome(w, id, B);
        });

        it('the person restarts it while the CLI has not answered on the new account: it starts, and is told, once', async () => {
            const w = world(), id = await w.working();
            w.state.silent = true;
            w.switchTo(B);
            await vi.waitFor(() => { expect(w.of(id)).toHaveLength(2); }, { timeout: 20_000 });
            w.state.silent = false;
            await w.restart(id);
            expect(w.host.probe(id)?.running).toBe(true);
            await vi.waitFor(() => { expect(times(w.of(id)[2])).toBe(1); }, { timeout: 10_000 });
            w.state.answer();
            await outcome(w, id, B);
            expect(w.notices(id)).not.toMatch(/not told to carry on|could not read/);
        });
    });
});
