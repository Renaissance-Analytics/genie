import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CliReadings, FOLDER_WAIT_MS, FOLDER_WORDS } from '../src/core/cli-readings.js';
import { drainedCliUpdate } from '../src/core/cli-update-drain.js';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import { OS_WORKSPACE } from '../src/core/os-agent.js';
import { ProviderHold } from '../src/core/provider-hold.js';
import { restartAgent } from '../src/main/agent-ops-host.js';
import { agentStart, stoppedFirst } from '../src/main/agent-start.js';

/*
 * AN AGENT STARTED WHILE GENIE LOOKS AT ITS ACCOUNT (Tynn #1378). Nothing starts beside that look, so the start was refused and came by
 * itself a moment later: whoever asked was told that it did not start, an agent cut in the middle of a turn was never told to carry on,
 * and a new conversation was the old one. A start waits for the look instead. The readings, the start, the one Restart and the update's
 * drain are the real ones.
 */
const THREAD = 'thread-1';
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };
afterEach(() => { vi.useRealTimers(); });

function computer(workspaceId = 'ws') {
    const readings = new CliReadings(new ProviderHold(() => {}, () => {}), () => {}, () => { for (const record of blocked.splice(0)) begin({ ...record, threadId: state.record.threadId }); });
    const state = { record: { ...agentRecord({ id: mintAgentId(), workspaceId: workspaceId as never, name: 'atlas', provider: 'claude' }), threadId: THREAD } as AgentRecord, running: true, inTurn: true, dir: '/a' };
    const started: Array<string | null> = [], told: string[] = [], page: string[] = [], blocked: AgentRecord[] = [];
    const begin = (record: AgentRecord) => { state.running = true; state.inTurn = false; started.push(record.threadId ?? null); };
    /** The session host: a start beside a look is refused, and kept until the look has left. */
    const start = (record: AgentRecord) => {
        const why = readings.wait('claude', state.dir);
        if (why !== null) { blocked.push(record); return { ok: false as const, reason: why, held: true as const }; }
        begin(record);
        return { ok: true as const };
    };
    const starts = agentStart({
        start, running: () => state.running, find: () => state.record, beforeStart: async () => {}, stopping: () => false,
        folder: () => (readings.wait('claude', state.dir) === null ? null : readings.clear('claude', state.dir)),
        changed: (id) => { page.push(starts.words?.(id) ?? 'nothing'); },
    } as Parameters<typeof agentStart>[0]);
    const stop = () => { state.running = false; };
    const host = {
        start: starts.start, stop: () => { stop(); return true; }, ended: async () => null, probe: () => (state.running ? { running: true, inTurn: state.inTurn } : null),
        deliverOwed: async (_id: string, then?: { text: string }) => { told.push(then ? 'carry on' : 'nothing more'); return 0; },
    };
    const registry = { find: () => state.record, clearThread: async () => { state.record = { ...state.record, threadId: null }; return state.record; } };
    return {
        readings, state, started, told, page, starts, stop,
        restart: (kind: 'graceful' | 'fresh' = 'graceful') => restartAgent({ registry, host, startRefusal: () => null, cwdFor: () => '/work' } as never, state.record.id, kind, kind === 'fresh' ? 'fresh' : 'restart'),
        /** Genie looks at the account; `end` when it has its answer. */
        look(dir = state.dir) { let end!: () => void; const done = readings.run('claude', () => new Promise<void>((go) => { end = go; }), dir); return async () => { end(); await done; await flush(); }; },
    };
}

describe('the person presses Restart while Genie looks at the account', () => {
    it('in the middle of a turn: it starts once the look has left, and is told to carry on', async () => {
        const c = computer(), end = c.look(), pressed = c.restart();
        await flush();
        expect(c.started).toEqual([]);
        await end();
        expect(await pressed).toEqual({ ok: true, kind: 'graceful' });
        expect([c.started, c.told]).toEqual([[THREAD], ['carry on']]);
    });
    it('a new conversation is a new one', async () => {
        const c = computer(), end = c.look(), pressed = c.restart('fresh');
        await flush(); await end();
        expect(await pressed).toEqual({ ok: true, kind: 'fresh', discarded: THREAD });
        expect([c.started, c.state.record.threadId]).toEqual([[null], null]);
    });
    it('with no look under way nothing waits', async () => {
        const c = computer();
        expect(await c.restart()).toEqual({ ok: true, kind: 'graceful' });
        expect([c.started, c.told, c.page]).toEqual([[THREAD], ['carry on'], expect.not.arrayContaining([FOLDER_WORDS])]);
    });
    it('its page says what it waits for', async () => {
        const c = computer(), end = c.look(), pressed = c.restart();
        await flush();
        expect(c.page.at(-1)).toBe(FOLDER_WORDS);
        await end(); await pressed;
    });
    it('stopped meanwhile: it does not start', async () => {
        const c = computer(), end = c.look(), pressed = c.restart();
        await flush();
        expect(c.starts.stop(c.state.record.id)).toBe(true);
        await end();
        expect(await pressed).toEqual({ ok: false, reason: stoppedFirst('atlas') });
        expect(c.started).toEqual([]);
    });
    it('a look that hangs is waited for 15 seconds, and no longer', async () => {
        vi.useFakeTimers();
        const c = computer(); void c.look();
        const pressed = c.restart();
        await vi.advanceTimersByTimeAsync(FOLDER_WAIT_MS - 1);
        expect([FOLDER_WAIT_MS, c.started]).toEqual([15_000, []]);
        await vi.advanceTimersByTimeAsync(1);
        expect(await pressed).toEqual({ ok: true, kind: 'graceful' });
        expect([c.started, c.told]).toEqual([[THREAD], ['carry on']]);
    });
    it('another account became the active one meanwhile: its look is waited for too', async () => {
        const c = computer(), first = c.look('/a'), second = c.look('/b'), pressed = c.restart();
        await flush();
        c.state.dir = '/b';
        await first();
        expect(c.started).toEqual([]);
        await second();
        expect(await pressed).toEqual({ ok: true, kind: 'graceful' });
        expect(c.told).toEqual(['carry on']);
    });
    it('Genie’s own agent waits as well, and starts once when it is asked twice', async () => {
        const c = computer(OS_WORKSPACE), end = c.look();
        c.stop();
        const asked = [c.starts.start(c.state.record, '/home'), c.starts.start(c.state.record, '/home')];
        await flush(); await end();
        expect(await Promise.all(asked)).toEqual([{ ok: true }, { ok: true }]);
        expect(c.started).toEqual([THREAD]);
    });
});

describe('an update of Claude Code ends, and Genie looks at the account at once', () => {
    it('its agents count as started again', async () => {
        const c = computer();
        let end!: () => Promise<void>;
        const updated = drainedCliUpdate('claude', 'Claude Code', {
            agents: () => [{ id: c.state.record.id, name: 'atlas', provider: 'claude', running: true, inTurn: true }],
            waitForSafe: async (ids) => ({ interrupted: ids }), stop: async () => { c.stop(); return { ok: true }; },
            start: async (_id, resume) => { const got = await c.starts.start(c.state.record, '/work'); if (got.ok) c.told.push(resume ? 'carry on' : 'nothing more'); return got; },
            progress: () => {}, log: () => {},
        }, async () => { end = c.look(); return 'done'; }, () => null);
        await flush(); await end();
        expect(await updated).toEqual({ kind: 'ran', outcome: 'done', restarted: ['atlas'], notRestarted: [] });
        expect([c.started, c.told]).toEqual([[THREAD], ['carry on']]);
    });
});

it('genie-host gives every start the folder of the account that is active, and its page the words', () => {
    const host = readFileSync('src/main/genie-host.ts', 'utf8').replace(/\r\n/g, '\n');
    expect(host).toMatch(/folder: \(record\) => \{ const dir = readingFolder\(accounts\.activeFor\(record\.provider\)\); return dir === undefined \|\| cliReadings\.wait\('claude', dir\) === null \? null : cliReadings\.clear\('claude', dir\); \},/);
    expect(host).toContain('words: sessionStarts.words(id)');
});
