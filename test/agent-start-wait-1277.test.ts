import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, type AgentRecord } from '../src/core/identity.js';
import type { SyncAnswer } from '../src/core/agent-sync-state.js';
import { agentStart } from '../src/main/agent-start.js';
import { agentSyncQueue } from '../src/main/agent-sync-queue.js';
import { START_WAIT_MS } from '../src/main/start-wait.js';
import { agentTynn, type Who } from './support/agent-tynn-stand-in.js';

/*
 * A START NEVER FAILS OR DRAGS BECAUSE OF TYNN (Tynn #1277): slow, away, refusing or signed out, the session starts with what this
 * computer has, after START_WAIT_MS at the longest, for all agents together. What was changed elsewhere arrives later by itself.
 * The start and the list of changes are the real ones; the clock is the test's.
 */
const ME: Who = { person: { id: 'user-7', name: 'Me' }, via: 'web' };
/** How long Genie's own request to Tynn may take (main/tynn-account.ts). */
const REQUEST_MS = 30_000;
let now = 0;
beforeEach(() => { now = 1_800_000_000_000; vi.spyOn(Date, 'now').mockImplementation(() => now); });
afterEach(() => { vi.restoreAllMocks(); });
// Windows makes 15 ms of each setTimeout(0): a test that lets many timers run takes seconds there, though no time passes on its own clock.
const flush = async () => { for (let i = 0; i < 40; i++) await new Promise((done) => setTimeout(done, 0)); };

type Mode = 'answers' | 'never' | 500 | 429 | 403 | 404 | 'nonsense' | { readonly after: number };
async function rig(names: readonly string[], begin: Mode = 'answers') {
    const t = agentTynn(), began = now, timers: Array<{ at: number; fn: () => void; off: boolean }> = [];
    const state = { mode: begin as Mode, ready: Promise.resolve() as Promise<unknown>, asked: 0 };
    const at = (ms: number, fn: () => void) => { const timer = { at: now + ms, fn, off: false }; timers.push(timer); return () => { timer.off = true; }; };
    const real = t.tynn.request;
    const request: typeof real = async (path, init) => {
        state.asked++;
        const mode = state.mode;
        if (mode === 'never') return new Promise((_ok, no) => { at(REQUEST_MS, () => no(new Error('no answer'))); });
        if (typeof mode === 'number') return { ok: false, status: mode, json: async () => ({}) };
        if (mode === 'nonsense') return { ok: true, status: 200, json: async () => ({ hello: 'there' }) };
        if (typeof mode === 'object') await new Promise<void>((done) => { at(mode.after, done); });
        return real(path, init);
    };
    const roster = names.map((name): AgentRecord => ({ ...agentRecord({ id: mintAgentId(), workspaceId: 'ws', name, provider: 'claude', instructions: `.agents/${name}/AGENT.md` }), threadId: `thread-${name}` }));
    const remotes = names.map((name) => t.add(name, { provider: 'claude', instructions: `.agents/${name}/AGENT.md`, permissions: ['all'], mode: 'manual', auto_approve: false, access_scope: 'self' }));
    const put = (id: string, over: object) => { const i = roster.findIndex((a) => a.id === id); roster[i] = { ...roster[i]!, ...over } as AgentRecord; };
    const running = new Set<string>();
    let text: string | null = null, ids = 0;
    const queue = agentSyncQueue({
        file: { read: async () => text, write: async (next) => { text = next; }, setAside: async () => { text = null; } },
        agents: () => roster, registered: (id) => roster.some((a) => a.id === id),
        bindings: async (a) => [{ userId: 'user-7', projectId: t.project, remoteId: `remote-${a.name}` }], purposeOf: async () => null,
        tynn: () => ({ ...t.tynn, request }) as never,
        applyNarrower: async (id, settings) => put(id, settings),
        arrive: { providerHere: () => true, activity: (id) => (running.has(id) ? 'idle' : 'stopped'), ready: () => state.ready, put: async (id, settings): Promise<SyncAnswer> => { put(id, settings); return { ok: true }; } },
        schedule: at, newId: () => `change-${String(++ids).padStart(4, '0')}`,
    });
    const started: Array<{ name: string; at: number; model: string | undefined; threadId: string | null }> = [], page: Array<[string, boolean]> = [];
    const starts = agentStart({
        start: (record) => { running.add(record.id); started.push({ name: record.name, at: now - began, model: record.model, threadId: record.threadId ?? null }); return { ok: true }; },
        running: (id) => running.has(id), find: (id) => roster.find((a) => a.id === id) ?? null, beforeStart: (id) => queue.beforeStart(id), stopping: () => false,
        changed: (id) => page.push([id, starts.starting(id)]),
    });
    const r = {
        t, state, roster, remotes, running, started, page, queue, starts,
        /** Let the clock run, one timer after another. */
        async pass(ms: number) {
            const end = now + ms;
            await flush();
            for (;;) {
                const next = timers.filter((x) => !x.off && x.at <= end).sort((a, b) => a.at - b.at)[0];
                if (!next) break;
                now = Math.max(now, next.at); next.off = true; next.fn();
                await flush();
            }
            now = end;
        },
        all: () => Promise.all(roster.map((a) => starts.start(a, '/work'))),
        async oneByOne() { for (const a of [...roster]) expect(await starts.start(a, '/work')).toEqual({ ok: true }); },
        changedElsewhere(model: string) { for (const remote of remotes) t.elsewhere(remote, { model }, {}, ME); },
    };
    const first = queue.look('start');
    await r.pass(begin === 'never' ? REQUEST_MS : 0);
    await first;
    return r;
}
const NAMES = Array.from({ length: 12 }, (_, i) => `agent-${i}`);
/** Past the time an answer counts as fresh, and past the minute the starts share. */
const LATER = 61_000;

it('the longest wait is four seconds', () => { expect(START_WAIT_MS).toBe(4_000); });

describe('Tynn never answers', () => {
    it('the session starts after the wait, with what is here, on its own conversation', async () => {
        const r = await rig(['atlas']); r.changedElsewhere('opus'); r.state.mode = 'never';
        await r.pass(LATER);
        const start = r.starts.start(r.roster[0]!, '/work');
        await r.pass(START_WAIT_MS - 1);
        expect(r.started).toEqual([]);
        await r.pass(1);
        expect(await start).toEqual({ ok: true });
        expect(r.started).toEqual([{ name: 'atlas', at: LATER + START_WAIT_MS, model: undefined, threadId: 'thread-atlas' }]);
    });
    it('its page says that it starts, from the first moment to the last', async () => {
        const r = await rig(['atlas']), id = r.roster[0]!.id; r.state.mode = 'never';
        await r.pass(LATER);
        const start = r.starts.start(r.roster[0]!, '/work');
        expect(r.starts.starting(id)).toBe(true);
        expect(r.page).toEqual([[id, true]]);
        await r.pass(START_WAIT_MS); await start;
        expect(r.page).toEqual([[id, true], [id, false]]);
        expect(r.started).toHaveLength(1);
    });
    it('the change arrives later by itself, once Tynn answers', async () => {
        const r = await rig(['atlas']); r.changedElsewhere('opus'); r.state.mode = 'never';
        await r.pass(LATER);
        const start = r.starts.start(r.roster[0]!, '/work');
        await r.pass(START_WAIT_MS); await start;
        r.state.mode = 'answers';
        await r.pass(REQUEST_MS + 30_000);
        expect(r.roster[0]!.model).toBe('opus');
        expect(r.started, 'and nothing was started again for it').toHaveLength(1);
    });
    it('also when only a look of its own was not answered', async () => {
        const r = await rig(['atlas']); r.changedElsewhere('opus');
        r.state.mode = 'never';
        const look = r.queue.look('back');
        await r.pass(REQUEST_MS); await look;
        expect(r.roster[0]!.model).toBeUndefined();
        r.state.mode = 'answers';
        await r.pass(30_000);
        expect(r.roster[0]!.model).toBe('opus');
    });
});

describe('Tynn refuses, or answers what is no answer', () => {
    it.each<Mode>([500, 429, 403, 404, 'nonsense'])('%s: the session starts at once, with what is here', async (mode) => {
        const r = await rig(['atlas']); r.changedElsewhere('opus'); r.state.mode = mode;
        await r.pass(LATER);
        const start = r.starts.start(r.roster[0]!, '/work');
        await r.pass(0);
        expect(await start).toEqual({ ok: true });
        expect(r.started).toEqual([{ name: 'atlas', at: LATER, model: undefined, threadId: 'thread-atlas' }]);
    });
});

describe('signed out', () => {
    it('the session starts at once, and Tynn is not asked', async () => {
        const r = await rig(['atlas']); r.t.state.signedIn = false;
        await r.pass(LATER);
        const asked = r.state.asked, start = r.starts.start(r.roster[0]!, '/work');
        await r.pass(0);
        expect(await start).toEqual({ ok: true });
        expect(r.started.map((s) => s.at)).toEqual([LATER]);
        expect(r.state.asked).toBe(asked);
    });
    it('Genie does not know yet whether somebody is: no longer than the wait', async () => {
        const r = await rig(['atlas']); r.state.ready = new Promise(() => {});
        await r.pass(LATER);
        const start = r.starts.start(r.roster[0]!, '/work');
        await r.pass(START_WAIT_MS); await start;
        expect(r.started.map((s) => s.at)).toEqual([LATER + START_WAIT_MS]);
    });
});

describe('several agents restart at once', { timeout: 30_000 }, () => {
    it('Tynn never answers: all of them start after one wait', async () => {
        const r = await rig(NAMES); r.state.mode = 'never';
        await r.pass(LATER);
        const starts = r.all();
        await r.pass(START_WAIT_MS); await starts;
        expect(r.started.map((s) => s.at)).toEqual(NAMES.map(() => LATER + START_WAIT_MS));
    });
    it('one after another, as after a restart of Genie: one wait for all of them, not one each', async () => {
        const r = await rig(NAMES); r.state.mode = 'never';
        await r.pass(LATER);
        const starts = r.oneByOne();
        await r.pass(START_WAIT_MS); await flush();
        expect(r.started).toHaveLength(NAMES.length);
        await starts;
        expect(Math.max(...r.started.map((s) => s.at))).toBe(LATER + START_WAIT_MS);
    });
    it('one after another with a Tynn that is slow: together no longer than the one wait, and each has its change', async () => {
        const r = await rig(NAMES); r.changedElsewhere('opus'); r.state.mode = { after: 100 };
        await r.pass(LATER);
        const starts = r.oneByOne();
        await r.pass(START_WAIT_MS); await flush(); await starts;
        expect(Math.max(...r.started.map((s) => s.at))).toBeLessThanOrEqual(LATER + START_WAIT_MS);
        expect(r.started.map((s) => s.model)).toEqual(NAMES.map(() => 'opus'));
        expect(r.started[0]!.at, 'the first does not wait for the others’ changes').toBeLessThanOrEqual(LATER + 300);
    });
    it('Tynn is asked once and not once for each, so a click of the person does not stand behind them', async () => {
        const r = await rig(NAMES); r.state.mode = 'never';
        await r.pass(LATER);
        const asked = r.state.asked, starts = r.all();
        await r.pass(START_WAIT_MS); await starts;
        const click = r.queue.decide(r.roster[0]!, 'allow', 'an-older-line');
        await r.pass(REQUEST_MS - START_WAIT_MS);
        expect(r.state.asked - asked).toBe(1);
        expect(await click).toMatchObject({ ok: false });
    });
});

it('genie-host says it beside the agent’s row while Tynn is asked', () => {
    const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    expect(host).toMatch(/setComing\(\(id\) => \(sessionStarts\.starting\(id\) \? \{ phase: 'starting' as const, words: sessionStarts[.]words[(]id[)] [?][?] '', now: true as const \} : null\)/);
    expect(host).toMatch(/changed: \(id\) => phoneRegistryNow\?\.touchAgent\(id\)/);
});
