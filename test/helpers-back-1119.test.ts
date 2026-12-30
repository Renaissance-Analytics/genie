import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BRING_BACK_MS } from '../src/core/bring-back.js';
import { FAILED_AFTER_MS, FINISHED_AFTER_MS } from '../src/core/helpers.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents } from '../src/core/session.js';
import type { StartWhy } from '../src/core/start-why.js';
import { HelperLinks } from '../src/main/helper-links.js';
import { SessionHost } from '../src/main/session-host.js';

/**
 * THE HELPERS THAT COME BACK AFTER A RESTART, in the list above the message box and in the chat (Tynn #1119 and #1426): each is there
 * once, at work again. One that had reported and still waited for its own command is not told as finished while it is being brought back.
 */
const MINUTE = 60_000;
const processTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const task = (payload: Record<string, unknown>) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': payload } });
const helper = (id: string, description: string, parent?: string) => task({ event: 'started', taskId: id, toolUseId: `call-${id}`, taskType: 'local_agent', description, isBackgrounded: true, ...(parent ? { parentTaskId: parent } : {}) });
const command = (id: string, owner: string) => task({ event: 'started', taskId: id, toolUseId: `call-${id}`, taskType: 'local_bash', description: 'Wait for the build', isBackgrounded: true, parentTaskId: owner });
const over = (id: string, status = 'completed') => task({ event: 'ended', taskId: id, status, summary: 'All links work.' });
const begins = { sessionUpdate: 'notice', notice: { level: 'debug', message: 'session started' }, _meta: { 'particle.academy/cli_session_id': 'thread' } };
const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });

describe('a helper that comes back', { timeout: 30_000 }, () => {
    let dir: string, now: number, host: SessionHost, events: DriverEvents, prompts: string[];
    let timers: { at: number; run: () => void }[];
    const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'shop', provider: 'claude', name: 'atlas' }), threadId: 'thread' };
    const schedule = (ms: number, run: () => void) => { const t = { at: now + ms, run }; timers.push(t); return () => { timers = timers.filter((x) => x !== t); }; };
    /** Time passes, and every timer due in it fires. */
    const pass = (ms: number) => {
        const until = now + ms;
        for (;;) {
            const next = timers.filter((t) => t.at <= until).sort((a, b) => a.at - b.at)[0];
            if (!next) break;
            timers = timers.filter((x) => x !== next);
            now = Math.max(now, next.at);
            next.run();
        }
        now = until;
    };
    const open = () => new SessionHost({
        userData: dir, processTree, clock: () => now, helperLinks: new HelperLinks(dir, () => {}), rateLimit: { schedule }, readLater: schedule,
        driverFor: () => (options) => {
            const mine: string[] = [];
            events = options.events; prompts = mine;
            return { start: () => {}, prompt: (content) => { mine.push(Array.isArray(content) ? content.map((b: { text?: string }) => b.text ?? '').join('') : String(content)); }, cancel: () => Promise.resolve(), kill: () => {}, cliSessionId: 'thread' };
        },
    });
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie-back-'));
        now = 1_760_000_000_000;
        timers = [];
        host = open();
        expect(host.start(record, dir)).toEqual({ ok: true });
        host.prompt(record.id, 'work', 'you');
    });
    const quit = async () => { host.stopAll(); await host.settled(); };
    afterEach(async () => { await quit(); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

    const say = (...updates: Record<string, unknown>[]) => { for (const u of updates) events.onUpdate?.(u); };
    const endTurn = () => { events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: 'end_turn' }); };
    const list = () => (host.probe(record.id)?.helpers ?? []).map((h) => `${h.on}: ${h.state}${h.ended ? `, ${h.ended}` : ''}`);
    const chat = () => host.rowsFor(record.id).flatMap((r) => (r.event.kind === 'notice' && (r.event.chat === true || r.event.helper) ? [r.event.message] : []));
    const restart = async (why: StartWhy = 'restart') => { host.stop(record.id, { graceful: false }); await host.ended(record.id); expect(host.start(record, dir, { why })).toEqual({ ok: true }); };
    const asked = async (n = 1) => { await vi.waitFor(() => { expect(prompts).toHaveLength(n); }, { timeout: 10_000 }); return prompts[n - 1]!; };
    /** The agent's own turn for it: with nothing of the agent's in it, it is one the process took by itself, and the answer is still to come. */
    const answers = (...updates: Record<string, unknown>[]) => { say(says('On it.'), ...updates); endTurn(); };
    /** It reported, and its own command has run for an hour since. */
    const waitsForItsCommand = () => { say(helper('h1', 'Fix the links'), command('c1', 'h1'), over('h1')); endTurn(); pass(60 * MINUTE); expect(list()).toEqual(['Fix the links: waits, finished']); };

    it('one at work is there once, at work again, and the chat has the one line of what came back', async () => {
        say(helper('h1', 'Fix the links'), helper('h2', 'Read the log')); endTurn();
        pass(60 * MINUTE);
        await restart();
        say(over('h1', 'stopped'), over('h2', 'stopped'));
        expect(await asked()).toContain('h1');
        expect(list()).toEqual([]);
        answers(helper('h1', 'Fix the links'), helper('h2', 'Read the log'));
        expect(list()).toEqual(['Fix the links: working', 'Read the log: working']);
        pass(60 * MINUTE);
        expect(chat()).toEqual(['Started again after the restart: 2 helpers. The agent goes on with its work.']);
        // Its real end is told, once.
        say(over('h1')); pass(FINISHED_AFTER_MS);
        expect(chat()).toEqual(['Started again after the restart: 2 helpers. The agent goes on with its work.', 'Helper finished: Fix the links. All links work.']);
        expect(list()).toEqual(['Read the log: working']);
    });

    it.each([['in the same Genie', false], ['by a Genie started again', true]] as const)('one that had reported and waited for its command is not told as finished while it is brought back, %s', async (_how, quitted) => {
        waitsForItsCommand();
        if (quitted) { await quit(); host = open(); expect(host.start(record, dir, { why: 'boot-restore' })).toEqual({ ok: true }); } else await restart();
        say(over('c1', 'stopped'));
        // A Genie started again is still reading the saved chat now, and the finish is long due.
        pass(1);
        expect(chat()).toEqual([]);
        expect(await asked()).toContain('h1');
        pass(MINUTE / 2);
        expect(chat()).toEqual([]);
        expect(list()).toEqual([]);
        answers(helper('h1', 'Fix the links'), command('c2', 'h1'));
        expect(list()).toEqual(['Fix the links: working']);
        say(over('h1'));
        pass(60 * MINUTE);
        expect(list()).toEqual(['Fix the links: waits, finished']);
        expect(chat()).toEqual(['Started again after the restart: 1 background command. The agent goes on with its work.']);
        say(over('c2')); pass(FINISHED_AFTER_MS);
        expect(chat().slice(1)).toEqual(['Helper finished: Fix the links. All links work.']);
        expect(list()).toEqual([]);
    });

    it('the same for one that waited for a helper of its own: with that one back, it waits again', async () => {
        say(helper('h1', 'Fix the links'), helper('n1', 'Read the log', 'h1'), over('h1')); endTurn();
        pass(60 * MINUTE);
        await restart();
        expect(await asked()).toContain('n1');
        pass(MINUTE / 2);
        expect(chat()).toEqual([]);
        expect(list()).toEqual([]);
        answers(helper('n1', 'Read the log', 'h1'));
        pass(60 * MINUTE);
        expect(list()).toEqual(['Fix the links: waits, finished']);
        expect(chat()).toEqual(['Started again after the restart: 1 helper. The agent goes on with its work.']);
    });

    it('one that does not come back is told as finished after all, ten minutes later and once', async () => {
        waitsForItsCommand();
        await restart();
        await asked();
        say(says('- c1: the build is over')); endTurn();
        expect(chat()).toHaveLength(1);
        expect(list()).toEqual(['Fix the links: stopped, finished']);
        pass(FINISHED_AFTER_MS - 1);
        expect(chat()).toHaveLength(1);
        pass(1);
        expect(chat().slice(1)).toEqual(['Helper finished: Fix the links. All links work.']);
        pass(60 * MINUTE);
        expect(chat()).toHaveLength(2);
        expect(list()).toEqual([]);
    });

    it('an agent that is told with its next message: nothing is told as finished before that', async () => {
        waitsForItsCommand();
        await restart('start');
        await vi.waitFor(() => { expect(host.probe(record.id)?.running).toBe(true); });
        await new Promise((r) => { setTimeout(r, 50); });
        say(begins);
        pass(60 * MINUTE);
        expect(chat()).toEqual([]);
        expect(list()).toEqual([]);
        host.prompt(record.id, 'go on', 'you');
        expect(await asked()).toContain('h1');
        pass(BRING_BACK_MS);
        say(helper('h1', 'Fix the links')); endTurn();
        pass(60 * MINUTE);
        expect(list()).toEqual(['Fix the links: working']);
        expect(chat()).toEqual([]);
    });

    it('one that does not start it again with that message: told as finished ten minutes after it, once', async () => {
        waitsForItsCommand();
        await restart('start');
        await vi.waitFor(() => { expect(host.probe(record.id)?.running).toBe(true); });
        await new Promise((r) => { setTimeout(r, 50); });
        host.prompt(record.id, 'go on', 'you');
        expect(await asked()).toContain('h1');
        endTurn();
        pass(FINISHED_AFTER_MS - 1);
        expect(chat()).toEqual([]);
        pass(1);
        expect(chat()).toEqual(['Helper finished: Fix the links. All links work.']);
        pass(60 * MINUTE);
        expect(chat()).toHaveLength(1);
    });

    it.each(['held', 'withdrawn'] as const)('a word of Genie’s about trust that is %s meanwhile does not take the place of it: the agent is told, and the finish too', async (how) => {
        waitsForItsCommand();
        await restart('start');
        await vi.waitFor(() => { expect(host.probe(record.id)?.running).toBe(true); });
        await new Promise((r) => { setTimeout(r, 50); });
        expect(host.holdForNextWork(record.id, 'This workspace is trusted now.')).toBe(true);
        if (how === 'withdrawn') { expect(host.withdrawHeld(record.id)).toBe(true); expect(host.withdrawHeld(record.id)).toBe(false); }
        host.prompt(record.id, 'go on', 'you');
        const words = await asked();
        expect(words).toContain('h1');
        expect(words.includes('This workspace is trusted now.')).toBe(how === 'held');
        endTurn();
        pass(FINISHED_AFTER_MS);
        expect(chat()).toEqual(['Helper finished: Fix the links. All links work.']);
    });

    it('signed out while it was asked, and at work again in the same process: the finish is told', async () => {
        waitsForItsCommand();
        await restart();
        await asked();
        events.onTurnEnd?.({ stopReason: null, isError: true, raw: 'error_during_execution', failure: { kind: 'auth', reason: 'authentication_failed' } } as Parameters<NonNullable<DriverEvents['onTurnEnd']>>[0]);
        expect(host.probe(record.id)?.signedOut).toBe(true);
        pass(60 * MINUTE);
        expect(chat()).toEqual([]);
        host.prompt(record.id, 'go on', 'you');
        await asked(2);
        say(says('Yes.')); endTurn();
        pass(FINISHED_AFTER_MS);
        expect(chat()).toEqual(['Helper finished: Fix the links. All links work.']);
    });

    it('stopped while it is held, and the next start has nothing to ask for: the finish is told by that run', async () => {
        waitsForItsCommand();
        await restart();
        await asked();
        expect(list()).toEqual([]);
        say(says('- c1: the build is over'));
        await restart();
        await vi.waitFor(() => { expect(host.probe(record.id)?.running).toBe(true); });
        await new Promise((r) => { setTimeout(r, 50); });
        expect(prompts).toEqual([]);
        // This stand-in process does not say that it is up: its first word does.
        say(begins);
        pass(FINISHED_AFTER_MS);
        expect(chat()).toEqual(['Helper finished: Fix the links. All links work.']);
    });

    it('CONTROL: a failure is told as ever, and so is a finish that waited for nothing', async () => {
        say(helper('h1', 'Fix the links'), command('c1', 'h1'), helper('h2', 'Read the log'), over('h1', 'failed'), over('h2')); endTurn();
        await restart();
        await asked();
        pass(FAILED_AFTER_MS);
        expect(chat()).toEqual(['Helper failed: Fix the links. All links work.']);
        pass(FINISHED_AFTER_MS);
        expect(chat().filter((m) => m.startsWith('Helper'))).toEqual(['Helper failed: Fix the links. All links work.', 'Helper finished: Read the log. All links work.']);
    });
});
