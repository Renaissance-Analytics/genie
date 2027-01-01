import { createServer, type Server } from 'node:http';
import { createServer as createTlsServer } from 'node:https';
import type { AddressInfo } from 'node:net';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatMessages } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentId, type AgentRecord } from '../src/core/identity.js';
import type { McpServerReport } from '../src/core/mcp-missing.js';
import { HOLD_MAX_MS, REFUSED_GAP_MS, REFUSED_SPREAD_MS, REFUSED_WAIT_MAX_MS, REFUSED_WAIT_MIN_MS, REFUSED_WAIT_MS, refusedWaitMs, TOOLS_BACK_BOUND_MS, toolsBackWords } from '../src/core/mcp-wait.js';
import type { ProcessInfo, ProcessTree } from '../src/core/process-tree.js';
import type { DriverEvents, SessionDriver, TurnOutcomeLike } from '../src/core/session.js';
import { restoreAfterRelaunch } from '../src/main/relaunch-restore.js';
import { hostHttpsFetch } from '../src/main/host-https-fetch.js';
import { hostMcpRecovery } from '../src/main/host-mcp-recovery.js';
import { ServerWaits, type ServerWaitsPorts, type ToolServer } from '../src/main/mcp-server-waits.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import { SessionHost, type DriverFor } from '../src/main/session-host.js';
import { issueCa, issueLeaf } from '../src/main/x509.js';

/**
 * "TOO MANY REQUESTS" FROM A TOOL SERVER IS WAITED FOR (Tynn #1483). An agent whose server failed at its start was restarted at once, in the
 * middle of its first turn, into the same full minute. Now Genie asks the server how long to wait, all agents refused there wait together and
 * come back one after another, and a restart comes after the turn, or five minutes later between two steps of it.
 */
const URL_A = 'https://tools.example.invalid/mcp', URL_B = 'https://other.example.invalid/mcp';
const server = (key: string, url = URL_A): ToolServer => ({ url, headers: { Authorization: `Bearer ${key}` } });
const failed = (name = 'tynn'): McpServerReport => ({ name, status: 'failed', toolCount: 0 });
const up = (name = 'tynn'): McpServerReport => ({ name, status: 'connected', toolCount: 9 });
const REPLIED: TurnOutcomeLike = { stopReason: 'end_turn', isError: false, raw: 'end_turn' };

/** A clock of its own: timers fire in order as it is moved on, and what they set going runs in between. */
function clockwork() {
    let now = Date.parse('2026-12-28T14:04:30'), n = 0;
    const timers = new Map<number, { at: number; run: () => void }>();
    const settle = async () => { for (let i = 0; i < 25; i += 1) await Promise.resolve(); };
    const later = (run: () => void, ms: number) => { const id = n += 1; timers.set(id, { at: now + ms, run }); return () => { timers.delete(id); }; };
    const go = async (ms: number) => {
        const end = now + ms;
        await settle();
        for (;;) {
            const next = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
            if (!next) break;
            now = Math.max(now, next[1].at);
            timers.delete(next[0]);
            next[1].run();
            await settle();
        }
        now = end;
        await settle();
    };
    return { now: () => now, later, go, settle, timers };
}

interface Said { status: number; header?: string; body?: string }
/** A tool server for the tests: what it says now, and every request with its time and key. */
function toolServer(clock: ReturnType<typeof clockwork>, says: () => Said | Error, answers?: () => Promise<void>) {
    const asked: Array<{ at: number; url: string; key: string | undefined; body: string }> = [];
    const post: ServerWaitsPorts['post'] = async (url, headers, body) => {
        asked.push({ at: clock.now(), url, key: headers['Authorization'], body });
        await answers?.();
        const s = says();
        if (s instanceof Error) throw s;
        return { status: s.status, headers: { get: (name) => (name.toLowerCase() === 'retry-after' ? s.header ?? null : null) }, text: () => Promise.resolve(s.body ?? '') };
    };
    return { asked, post };
}

describe('how long it says to wait', () => {
    const NOW = Date.parse('2026-12-28T14:00:00Z');
    it.each<[string, string | null, string, number]>([
        ['the header, in seconds', '11', '', 11_000],
        ['the header, a date', 'Mon, 28 Dec 2026 14:00:40 GMT', '', 40_000],
        ['the header before the answer', '17', '{"retry_after":30}', 17_000],
        ['the answer', null, '{"error":"rate_limit_exceeded","retry_after":26}', 26_000],
        ['nothing: a minute', null, 'Too many', REFUSED_WAIT_MS],
        ['nonsense: a minute', 'soon', '{"retry_after":"later"}', REFUSED_WAIT_MS],
        ['a date that is over: ten seconds', 'Mon, 28 Dec 2026 13:00:00 GMT', '', REFUSED_WAIT_MIN_MS],
        ['no time at all: ten seconds', '0', '', REFUSED_WAIT_MIN_MS],
        ['a day: an hour at the most', '86400', '', REFUSED_WAIT_MAX_MS],
    ])('%s', (_what, header, body, ms) => { expect(refusedWaitMs(header, body, NOW, 1)).toBe(ms); });

    it('refused again and again: the least it waits doubles from the second time on, up to an hour; what it says counts when it is longer', () => {
        expect([1, 2, 3, 4, 9, 10, 2_000].map((n) => refusedWaitMs('0', '', NOW, n))).toEqual([10_000, 20_000, 40_000, 80_000, 2_560_000, REFUSED_WAIT_MAX_MS, REFUSED_WAIT_MAX_MS]);
        expect([1, 2, 3].map((n) => refusedWaitMs('26', '', NOW, n))).toEqual([26_000, 26_000, 40_000]);
    });
});

describe('the wait for one address', () => {
    const setup = (says: () => Said | Error, random = 0, answers?: () => Promise<void>) => {
        const clock = clockwork(), s = toolServer(clock, says, answers), log: string[] = [];
        return { clock, ...s, log, waits: new ServerWaits({ post: s.post, now: clock.now, later: clock.later, random: () => random, log: (l) => { log.push(l); } }) };
    };

    it('it is asked again after the time it said and a little more, not before', async () => {
        let full = true;
        const w = setup(() => (full ? { status: 429, header: '20' } : { status: 200 }), 0.5), told: number[] = [];
        let done: boolean | null = null;
        const start = w.clock.now();
        void w.waits.ready(server('one'), (until) => { told.push(until - start); }).then((r) => { done = r; });
        await w.clock.go(20_000 + REFUSED_SPREAD_MS / 2 - 1);
        expect([w.asked.length, done]).toEqual([1, null]);
        full = false;
        await w.clock.go(1);
        expect([w.asked.map((a) => a.at - start), done, told]).toEqual([[0, 22_500], true, [22_500]]);
    });

    it('one that says "again at once" for ever is asked less and less, and another answer starts it over', async () => {
        const says: Said[] = [...Array.from({ length: 4 }, () => ({ status: 429, header: '0' })), { status: 200 }, { status: 429, header: '0' }];
        const w = setup(() => says.shift() ?? { status: 200 }), start = w.clock.now();
        const first = w.waits.ready(server('one'), () => undefined);
        await w.clock.go(150_000);
        expect(await first).toBe(true);
        await w.clock.go(50_000);
        void w.waits.ready(server('one'), () => undefined);
        await w.clock.go(20_000);
        expect(w.asked.map((a) => a.at - start)).toEqual([0, 10_000, 30_000, 70_000, 150_000, 200_000, 210_000]);
    });

    it('a place is taken only when all addresses are free, and each address counts once', () => {
        const w = setup(() => ({ status: 200 }));
        expect(w.waits.turn([URL_A, `${URL_A}/second`])).toBe(0);
        expect(w.waits.turn([URL_B, URL_A])).toBe(REFUSED_GAP_MS);
        expect(w.waits.turn([URL_B])).toBe(0);
    });

    it('a server that keeps its answer open costs no time, and the request is ended', async () => {
        const day = 86_400_000, from = new Date(Date.now() - day), to = new Date(Date.now() + 30 * day);
        const ca = issueCa({ commonName: 'Tools Test CA', organization: 'Genie Test', notBefore: from, notAfter: to }), leaf = issueLeaf(ca, ['localhost'], from, to);
        let closed: () => void = () => undefined;
        const ended = new Promise<void>((r) => { closed = r; });
        const tls = createTlsServer({ key: leaf.keyPem, cert: leaf.certPem }, (_req, res) => { res.on('close', closed); res.writeHead(200, { 'Content-Type': 'text/event-stream' }); res.write(': open\n\n'); });
        await new Promise<void>((r) => { tls.listen(0, '127.0.0.1', r); });
        try {
            const call = hostHttpsFetch({ machineRoots: () => [ca.certPem], env: {} });
            const waits = new ServerWaits({ post: (url, headers, body, signal) => call(url, { method: 'POST', headers: { ...headers }, body, credentials: 'omit', redirect: 'error', signal }), now: Date.now, later: () => () => undefined, random: () => 0 });
            const at = Date.now();
            expect(await waits.ready({ url: `https://localhost:${(tls.address() as AddressInfo).port}/mcp`, headers: {} }, () => undefined)).toBe(false);
            await ended;
            expect(Date.now() - at).toBeLessThan(5_000);
        } finally { tls.closeAllConnections(); await new Promise((r) => { tls.close(r); }); }
    });

    it('one request asks for all of them, and none while a wait runs; another address is another matter', async () => {
        let letGo: () => void = () => undefined;
        const w = setup(() => ({ status: 429, header: '30' }), 0, () => new Promise((r) => { letGo = r; }));
        for (const key of ['one', 'two', 'three']) void w.waits.ready(server(key), () => undefined);
        await w.clock.settle();
        expect(w.asked).toHaveLength(1);
        letGo();
        await w.clock.go(10_000);
        void w.waits.ready(server('four'), () => undefined);
        await w.clock.go(10_000);
        expect(w.asked).toHaveLength(1);
        void w.waits.ready(server('five', URL_B), () => undefined);
        await w.clock.settle();
        expect(w.asked.map((a) => a.url)).toEqual([URL_A, URL_B]);
        w.waits.close();
    });

    it.each<[string, Said | Error]>([['an answer', { status: 200 }], ['another refusal', { status: 401 }], ['a fault', { status: 503, header: '30' }], ['no answer', new Error('refused')]])('%s is no such wait', async (_what, says) => {
        const w = setup(() => says);
        expect(await w.waits.ready(server('one'), () => { throw new Error('nobody waits'); })).toBe(false);
        expect(w.clock.timers.size).toBe(0);
    });

    it('its key goes to that server with the question, and not into the log', async () => {
        const w = setup(() => ({ status: 429, header: '5' }));
        void w.waits.ready(server('SECRETKEY'), () => undefined);
        await w.clock.settle();
        expect([w.asked[0]!.url, w.asked[0]!.key, JSON.parse(w.asked[0]!.body).method]).toEqual([URL_A, 'Bearer SECRETKEY', 'initialize']);
        expect(w.log).toHaveLength(1);
        expect(w.log.join()).not.toContain('SECRETKEY');
        w.waits.close();
    });

    it('a real server and its own header', async () => {
        const seen: string[] = [];
        const http: Server = createServer((req, res) => { seen.push(req.method ?? ''); if (seen.length === 1) { res.writeHead(429, { 'Retry-After': '12', 'Content-Type': 'application/json' }); res.end('{"retry_after":9}'); } else { res.writeHead(200); res.end('{}'); } });
        await new Promise<void>((r) => { http.listen(0, '127.0.0.1', r); });
        try {
            // Its clock jumps over the wait.
            let skew = 0;
            const slept: number[] = [];
            const waits = new ServerWaits({ post: (url, headers, body, signal) => fetch(url, { method: 'POST', headers: { ...headers }, body, signal }), now: () => skew, later: (run, ms) => { slept.push(ms); skew += ms; const t = setTimeout(run, 0); return () => clearTimeout(t); }, random: () => 0 });
            expect(await waits.ready({ url: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`, headers: {} }, () => undefined)).toBe(true);
            expect(seen).toEqual(['POST', 'POST']);
            expect(slept).toEqual([12_000]);
        } finally { http.closeAllConnections(); await new Promise((r) => { http.close(r); }); }
    });
});

describe('Genie brings the tools back', () => {
    function world(options: { says?: () => Said | Error; inTurn?: boolean; both?: boolean } = {}) {
        const clock = clockwork(), s = toolServer(clock, options.says ?? (() => ({ status: 200 })));
        const backs: Array<[string, readonly string[], boolean]> = [], notices: Array<[string, string]> = [], restarts: Array<{ id: string; at: number }> = [], between: Array<{ id: string; afterMs: number; may: (yes: boolean) => void }> = [];
        const runs = new Map<string, number>(), start = clock.now();
        const waits = new ServerWaits({ post: s.post, now: clock.now, later: clock.later, random: () => 0 });
        const state = { inTurn: options.inTurn ?? false };
        const recovery = hostMcpRecovery({
            notice: (id, text) => { notices.push([id, text]); }, back: (id, names, told) => { backs.push([id, names, told]); }, noteSeen: () => {}, now: clock.now, later: clock.later, waits,
            restart: async (id) => { restarts.push({ id, at: clock.now() - start }); runs.set(id, (runs.get(id) ?? 1) + 1); },
            serverOf: (id, name) => (name === 'tynn' ? server(id) : options.both ? server(id, `${URL_A}/second`) : null),
            inTurn: () => state.inTurn, runOf: (id) => runs.get(id) ?? 1,
            between: (id, afterMs) => (state.inTurn ? new Promise((may) => { between.push({ id, afterMs, may }); }) : Promise.resolve(true)),
        });
        return { clock, asked: s.asked, notices, backs, restarts, between, runs, state, recovery, start };
    }

    it('too many requests: the chat says until when, once, and it is restarted when the server answers, not before', async () => {
        let full = true;
        const w = world({ says: () => (full ? { status: 429, header: '26' } : { status: 200 }) });
        w.recovery.heard('a', [failed()]);
        await w.clock.go(25_999);
        expect(w.restarts).toEqual([]);
        expect(w.notices).toEqual([['a', 'The tools of tynn are not there yet: too many requests. Genie connects again at Mon, Dec 28, 2:05 PM.']]);
        full = false;
        await w.clock.go(1);
        expect(w.restarts).toEqual([{ id: 'a', at: 26_000 }]);
        expect(w.notices).toHaveLength(1);
    });

    it('a server that answers late, and says it again: said once', async () => {
        const says: Said[] = [{ status: 429, header: '10' }, { status: 429, header: '10' }];
        const w = world({ says: () => says.shift() ?? { status: 200 } });
        w.recovery.heard('a', [failed()]);
        await w.clock.go(30_000);
        expect([w.notices.length, w.asked.length, w.restarts]).toEqual([1, 3, [{ id: 'a', at: 30_000 }]]);
    });

    it('in a turn: the chat says that the turn is not cut for it, and it is asked for the five minutes from when the server was ready', async () => {
        let full = true;
        const w = world({ inTurn: true, says: () => (full ? { status: 429, header: '40' } : { status: 200 }) });
        w.recovery.heard('a', [failed()]);
        await w.clock.go(39_999);
        expect([w.notices, w.between]).toEqual([[['a', 'The tools of tynn are not there yet: too many requests. Genie connects again at Mon, Dec 28, 2:06 PM, after this turn, or in 5 minutes between two steps.']], []]);
        full = false;
        await w.clock.go(1);
        expect(w.between.map((b) => b.afterMs)).toEqual([TOOLS_BACK_BOUND_MS]);
        await w.clock.go(60_000);
        expect(w.restarts).toEqual([]);
        w.between[0]!.may(true);
        await w.clock.settle();
        expect(w.restarts).toEqual([{ id: 'a', at: 100_000 }]);
    });

    it('any other failure waits for the turn too, and says so', async () => {
        const w = world({ inTurn: true });
        w.recovery.heard('a', [{ ...failed(), error: 'timed out' }]);
        await w.clock.settle();
        expect(w.notices).toEqual([['a', 'This session came up without tynn (failed: timed out). Genie restarts it on the same conversation to reconnect, after this turn, or in 5 minutes between two steps (attempt 1 of 2).']]);
        expect([w.restarts, w.between.length]).toEqual([[], 1]);
        w.between[0]!.may(true);
        await w.clock.settle();
        expect(w.restarts).toHaveLength(1);
    });

    it('that the tools are there again is said once, with the names of that case, and not before all of them are', async () => {
        const w = world({ says: () => ({ status: 429, header: '10' }) });
        w.recovery.heard('a', [failed(), failed('genie')]);
        await w.clock.settle();
        w.recovery.heard('a', [up('genie'), failed()]);
        w.recovery.heard('a', [up('genie'), { ...failed(), status: 'pending' }]);
        w.recovery.heard('a', [up('genie')]);
        expect(w.backs).toEqual([]);
        w.recovery.heard('a', [up('genie'), up()]); w.recovery.heard('a', [up('genie'), up()]);
        expect(w.backs).toEqual([['a', ['tynn', 'genie'], true]]);
    });

    it('Genie was started again meanwhile: what the first good report has is noted once, for the chat to read beside its last line', () => {
        const w = world();
        w.recovery.heard('a', [{ ...up(), status: 'pending' }]);
        expect(w.backs).toEqual([]);
        w.recovery.heard('a', [up('genie'), up(), up('other')]); w.recovery.heard('a', [up('genie'), up()]);
        // Of the servers Genie gives it: the chat is never told of another.
        expect(w.backs).toEqual([['a', ['genie', 'tynn'], false]]);
        w.recovery.heard('b', []);
        expect(w.backs).toHaveLength(1);
    });

    it('two servers at one address: it comes back all the same', async () => {
        const w = world({ both: true });
        w.recovery.heard('a', [failed('genie'), failed()]);
        await w.clock.go(1_000);
        expect(w.restarts).toHaveLength(1);
    });

    it("Genie's own server is not asked", async () => {
        const w = world();
        w.recovery.heard('a', [failed('genie')]);
        await w.clock.settle();
        expect([w.asked, w.restarts.length]).toEqual([[], 1]);
    });

    it('a wait is no attempt: refused twice and then failing otherwise, it still has both', async () => {
        const says: Said[] = [{ status: 429, header: '10' }, { status: 200 }, { status: 429, header: '10' }, { status: 200 }, { status: 500 }];
        const w = world({ says: () => says.shift() ?? { status: 500 } });
        for (let i = 0; i < 2; i += 1) { w.recovery.heard('a', [failed()]); await w.clock.go(15_000); }
        expect(w.restarts).toHaveLength(2);
        w.recovery.heard('a', [failed()]);
        await w.clock.settle();
        expect(w.notices.at(-1)![1]).toContain('(attempt 1 of 2)');
        expect(w.restarts).toHaveLength(3);
    });

    it('a server that always says it does not have it restarted for ever', async () => {
        let n = 0;
        const w = world({ says: () => ({ status: (n += 1) % 2 === 1 ? 429 : 200, header: '10' }) });
        for (let i = 0; i < 40; i += 1) { w.recovery.heard('a', [failed()]); await w.clock.go(15 * 60_000); }
        expect(w.restarts).toHaveLength(7);
        expect(w.notices.at(-1)![1]).toContain('Genie has stopped retrying');
    });

    it('many of them come back one after another', async () => {
        let full = true;
        const w = world({ says: () => (full ? { status: 429, header: '20' } : { status: 200 }) });
        const ids = Array.from({ length: 25 }, (_, i) => `agent${i}`);
        for (const id of ids) w.recovery.heard(id, [failed()]);
        await w.clock.go(19_999);
        full = false;
        await w.clock.go(1 + 25 * REFUSED_GAP_MS);
        expect(w.restarts.map((r) => r.id).sort()).toEqual([...ids].sort());
        expect(w.restarts.map((r) => r.at)).toEqual(ids.map((_, i) => 20_000 + i * REFUSED_GAP_MS));
        // Before the wait one asked, and after it one again: it answers for them all.
        expect(w.asked.map((a) => a.at - w.start)).toEqual([0, 20_000]);
    });

    it('the tools are there meanwhile, or another run is: nothing is restarted', async () => {
        let full = true;
        const w = world({ says: () => (full ? { status: 429, header: '20' } : { status: 200 }) });
        for (const id of ['healthy', 'other', 'neither']) w.recovery.heard(id, [failed()]);
        await w.clock.go(5_000);
        w.recovery.heard('healthy', [up()]);
        w.runs.set('other', 2);
        full = false;
        await w.clock.go(60_000);
        expect(w.restarts.map((r) => r.id)).toEqual(['neither']);
    });
});

describe('Genie starts with many agents', () => {
    it('the server is full part-way: those not started yet wait for as long as it says, and then start one after another', async () => {
        const clock = clockwork(), started: Array<{ id: string; at: number }> = [], begin = clock.now();
        let full = false;
        const s = toolServer(clock, () => (full ? { status: 429, header: '30' } : { status: 200 }));
        const waits = new ServerWaits({ post: s.post, now: clock.now, later: clock.later, random: () => 0 });
        const ids = Array.from({ length: 25 }, (_, i) => `agent${i}`);
        await restoreAfterRelaunch({
            safeMode: () => false, pending: async () => ({ running: ids, interrupted: [] }), started: async () => {},
            schedule: (fn, ms) => { clock.later(() => { void fn(); }, ms); },
            start: async (id) => { await waits.hold(id); started.push({ id, at: clock.now() - begin }); },
        });
        await clock.go(9 * 3_000 + 1);
        expect(started.map((x) => x.at)).toEqual(Array.from({ length: 10 }, (_, i) => i * 3_000));
        full = true;
        void waits.ready(server('agent0'), () => undefined);
        await clock.go(29_998);
        expect(started).toHaveLength(10);
        full = false;
        await clock.go(200_000);
        expect(started.map((x) => x.id).sort()).toEqual([...ids].sort());
        const at = started.map((x) => x.at), gaps = at.slice(1).map((t, i) => t - at[i]!);
        expect(at[10]).toBeGreaterThanOrEqual(57_001);
        expect(Math.min(...gaps)).toBeGreaterThanOrEqual(3_000);
        // Never more than twenty in any minute.
        for (const t of at) expect(at.filter((x) => x >= t && x < t + 60_000).length).toBeLessThanOrEqual(21);
    });
});

describe('a server that is full for an hour', () => {
    it('no agent is held for longer than two minutes, then it starts, and the log says so', async () => {
        const clock = clockwork(), log: string[] = [], started: Array<{ id: string; at: number }> = [], begin = clock.now();
        const s = toolServer(clock, () => ({ status: 429, header: '3600' }));
        const waits = new ServerWaits({ post: s.post, now: clock.now, later: clock.later, random: () => 0, log: (l) => { log.push(l); } });
        void waits.ready(server('first'), () => undefined);
        void waits.ready(server('first', URL_B), () => undefined);
        await clock.settle();
        for (const [i, id] of ['atlas', 'vega', 'lyra'].entries()) clock.later(() => { void waits.hold(id).then(() => { started.push({ id, at: clock.now() - begin }); }); }, i * 3_000);
        await clock.go(HOLD_MAX_MS - 1);
        expect(started).toEqual([]);
        await clock.go(10_000);
        expect(started).toEqual([{ id: 'atlas', at: 120_000 }, { id: 'vega', at: 123_000 }, { id: 'lyra', at: 126_000 }]);
        expect(log.filter((l) => l.startsWith('atlas'))).toEqual(['atlas is started now: held for 2 minutes for tools.example.invalid, other.example.invalid']);
        waits.close();
    });
});

describe('the moment it is restarted', { timeout: 30_000 }, () => {
    const THREAD = '8c2b9a52-3c8e-4f7a-9d61-1e0f2a3b4c5d';
    const says = (text: string) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
    const call = (id: string, kind: string) => ({ sessionUpdate: 'tool_call', toolCallId: id, name: 'Bash', title: 'Bash', kind, status: 'in_progress', rawInput: {} });
    const called = (id: string) => ({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', rawOutput: 'done' });
    const helper = (event: string) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message: 'task' }, _meta: { 'particle.academy/task': event === 'started'
        ? { event, taskId: 'a336841d170a4a15b', toolUseId: 'toolu_sub', taskType: 'local_agent', description: 'Fix the links', ambient: false } : { event: 'updated', taskId: 'a336841d170a4a15b', toolUseId: 'toolu_sub', status: 'completed' } } });
    let dir: string;
    const hosts: SessionHost[] = [];
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1483-')); });
    afterEach(async () => {
        vi.useRealTimers();
        for (const h of hosts.splice(0)) { h.stopAll(); await h.drained(0); await h.settled(); }
        await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 });
    });

    function world(provider: 'claude' | 'codex' = 'claude') {
        const runs: Array<{ prompts: string[]; events: DriverEvents }> = [];
        let processes: ProcessInfo[] = [{ pid: process.pid, ppid: 1, started: 1, name: 'genie-test' }];
        const tree: ProcessTree = { snapshot: () => [...processes], killTree: (t) => { const ids = new Set(t.map((p) => p.pid)); processes = processes.filter((p) => !ids.has(p.pid)); return { killed: t.length, refused: false }; } };
        const driverFor: DriverFor = () => ({ events }) => {
            const pid = process.pid + 8_000_000 + runs.length + 1, run = { prompts: [] as string[], events };
            let running = false;
            runs.push(run);
            const driver: SessionDriver = {
                start: () => { running = true; processes.push({ pid, ppid: process.pid, started: 3, name: 'cli-fixture' }); }, prompt: (content) => { run.prompts.push(JSON.stringify(content)); }, cancel: () => Promise.resolve(),
                kill: () => { running = false; processes = processes.filter((p) => p.pid !== pid); }, get running() { return running; }, get cliSessionId() { return THREAD; },
            };
            return driver;
        };
        const host = new SessionHost({ userData: dir, driverFor, processTree: tree, stopGraceMs: 0 });
        hosts.push(host);
        const record: AgentRecord = { ...agentRecord({ id: mintAgentId(), workspaceId: 'w', provider, name: 'atlas' }), threadId: THREAD, permissions: 'ask' };
        const id: AgentId = record.id;
        expect(host.start(record, dir)).toEqual({ ok: true });
        const answers: boolean[] = [];
        const ask = (afterMs = TOOLS_BACK_BOUND_MS) => { void host.whenBetween(id, afterMs).then((may) => { answers.push(may); }); };
        return { host, id, record, runs, answers, ask, on: () => runs.at(-1)!.events };
    }
    const fake = () => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }); };
    const step = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); };

    it('in no turn: at once', async () => {
        const w = world();
        w.ask();
        await vi.waitFor(() => { expect(w.answers).toEqual([true]); });
    });

    it('in a turn: not between its steps, but when it is over', async () => {
        fake();
        const w = world('codex');
        w.host.prompt(w.id, 'work', 'you');
        w.on().onUpdate?.(call('one', 'execute'));
        w.ask();
        await step(60_000);
        w.on().onUpdate?.(called('one'));
        await step(60_000);
        expect(w.answers).toEqual([]);
        w.on().onTurnEnd?.(REPLIED);
        await step(0);
        expect(w.answers).toEqual([true]);
    });

    it('a turn of hours: from five minutes on between two steps, never in a call', async () => {
        fake();
        const w = world();
        w.host.prompt(w.id, 'work', 'you');
        w.on().onUpdate?.(call('one', 'execute'));
        w.ask();
        await step(TOOLS_BACK_BOUND_MS + 600_000);
        expect(w.answers).toEqual([]);
        w.on().onUpdate?.(called('one'));
        await step(1_000);
        expect(w.answers).toEqual([true]);
    });

    it('nor in an edit, nor with a background agent of its own at work', async () => {
        fake();
        const w = world();
        w.host.prompt(w.id, 'work', 'you');
        w.on().onUpdate?.(helper('started'));
        w.on().onUpdate?.(call('edit', 'edit'));
        w.ask();
        await step(TOOLS_BACK_BOUND_MS + 600_000);
        w.on().onUpdate?.(called('edit'));
        await step(60_000);
        expect(w.answers).toEqual([]);
        w.on().onUpdate?.(helper('updated'));
        await step(1_000);
        expect(w.answers).toEqual([true]);
    });

    it('nor with a question open', async () => {
        fake();
        const w = world();
        w.host.prompt(w.id, 'work', 'you');
        w.on().onUpdate?.(says('Looking'));
        void w.on().onRequestPermission?.({ toolCall: { title: 'rm x', kind: 'execute' }, options: [{ optionId: 'yes', name: 'Yes', kind: 'allow_once' }] });
        expect(w.host.probe(w.id)?.pendingApproval).not.toBeNull();
        w.ask();
        await step(TOOLS_BACK_BOUND_MS + 600_000);
        expect(w.answers).toEqual([]);
    });

    it('what the person is told of it stands in the chat, not in the stream alone', async () => {
        const w = world();
        const shown = () => chatMessages({ agent: { ...w.record, fidelity: 'declared' }, session: w.host.probe(w.id), rows: w.host.rowsFor(w.id) }).map((m) => m.text);
        w.host.notice(w.id, 'Only for the stream.');
        for (const text of ['The tools of tynn are not there yet.', 'Still not there.']) w.host.notice(w.id, text, { chat: true, tools: { state: 'missing', names: ['tynn'] } });
        expect(shown()).toEqual(['Still not there.']);
        w.host.notice(w.id, toolsBackWords(['tynn']), { level: 'info', chat: true, tools: { state: 'back', names: ['tynn'] } });
        expect(shown()).toEqual(['The tools of tynn are there again.']);
        const host = await readFile(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        const wired = host.slice(host.indexOf('hostMcpRecovery({')).split('\n').slice(1, 3).join('\n');
        expect(wired).toContain("host.notice(id as AgentId, text, { chat: true, tools: { state: 'missing', names }, ...(times ? { times, whole: true } : {}) })");
        expect(wired).toContain("host.notice(id as AgentId, toolsBackWords(names), { level: told ? 'info' : 'debug', chat: true, tools: { state: 'back', names } })");
    });

    it('one line for one case, and it is true: the last one while they are missing, that they are there again after that', () => {
        const w = world(), run: StreamEvent = { kind: 'run', resumed: true };
        const line = (message: string, ...names: string[]): StreamEvent => ({ kind: 'notice', level: 'warning', message, chat: true, tools: { state: 'missing', names: names.length > 0 ? names : ['tynn'] } });
        const back = (told: boolean, ...names: string[]): StreamEvent => ({ kind: 'notice', level: told ? 'info' : 'debug', message: toolsBackWords(names), chat: true, tools: { state: 'back', names } });
        const you: StreamEvent = { kind: 'message', speaker: 'you', peerName: null, text: 'and now?' }, other: StreamEvent = { kind: 'notice', level: 'info', message: 'Another line.', chat: true };
        const shown = (...events: StreamEvent[]) => chatMessages({ agent: { ...w.record, fidelity: 'declared' }, session: w.host.probe(w.id), rows: events.map((event, i) => ({ id: `r${i}`, event, at: i })) }).map((m) => m.text);
        const again = 'The tools of tynn are there again.';
        expect(shown(line('first'), run, line('second'), other, you, run, line('third'))).toEqual(['Another line.', 'and now?', 'third']);
        expect(shown(line('first'), run, line('second'), run, back(true, 'tynn'), run, line('third'), run, line('fourth'))).toEqual([again, 'fourth']);
        expect(shown(line('first'), back(true, 'tynn'), run, line('second'), back(true, 'tynn'))).toEqual([again, again]);
        // Genie was started again meanwhile: what the good report has is read beside the last line, and only that.
        expect(shown(line('first'), run, back(false, 'genie', 'tynn'))).toEqual([again]);
        expect(shown(line('first'), run, back(false, 'genie'))).toEqual(['first']);
        expect(shown(run, back(false, 'genie', 'tynn'), other)).toEqual(['Another line.']);
        expect(shown(line('first', 'tynn'), run, line('second', 'genie'), run, back(false, 'genie', 'tynn'))).toEqual(['The tools of tynn and genie are there again.']);
        // A case that is over stays over: it is not said again, and its servers are not looked for in the next one.
        expect(shown(line('first'), back(true, 'tynn'), run, back(false, 'genie', 'tynn'))).toEqual([again]);
        expect(shown(line('first', 'tynn'), back(true, 'tynn'), run, line('second', 'genie'), run, back(false, 'genie'))).toEqual([again, 'The tools of genie are there again.']);
        // The line before it is on a page of the chat that is not here.
        expect(shown(back(true, 'tynn'))).toEqual([again]);
    });

    it('after Genie was started again its servers come one after another: the chat says it once all of that case are there, and no row is written twice', () => {
        const pending = (name: string): McpServerReport => ({ name, status: 'pending', toolCount: 0 });
        const after = (missing: readonly string[], ...reports: ReadonlyArray<readonly McpServerReport[]>) => {
            const w = world(), id = w.id, waits = new ServerWaits({ post: async () => { throw new Error('nobody is asked here'); }, now: () => 0, later: () => () => undefined, random: () => 0 });
            const recovery = hostMcpRecovery({
                notice: (_id, text, names) => { w.host.notice(id, text, { chat: true, tools: { state: 'missing', names } }); },
                back: (_id, names, told) => { w.host.notice(id, toolsBackWords(names), { level: told ? 'info' : 'debug', chat: true, tools: { state: 'back', names } }); },
                restart: async () => undefined, noteSeen: () => {}, now: () => 0, later: () => () => undefined, waits,
                serverOf: () => null, inTurn: () => false, runOf: () => 1, between: async () => false,
            });
            w.host.notice(id, 'Not there yet.', { chat: true, tools: { state: 'missing', names: missing } });
            const shown = reports.map((report) => {
                recovery.heard(id, report);
                return chatMessages({ agent: { ...w.record, fidelity: 'declared' }, session: w.host.probe(id), rows: w.host.rowsFor(id) }).map((m) => m.text).join(' | ');
            });
            const rows = w.host.rowsFor(id).filter(({ event: e }) => e.kind === 'notice' && e.tools?.state === 'back').length;
            recovery.dispose(); waits.close();
            return { shown, rows };
        };
        const no = 'Not there yet.', both = [up('genie'), up()], genie = [up('genie'), pending('tynn')], tynn = [pending('genie'), up()];
        const again = 'The tools of tynn are there again.', all = 'The tools of genie and tynn are there again.';
        expect(after(['tynn'], genie, both)).toEqual({ shown: [no, again], rows: 2 });
        // Neither of the first two has all of that case; and whatever comes and goes after it is known already.
        expect(after(['genie', 'tynn'], genie, tynn, both, genie, tynn, both, both)).toEqual({ shown: [no, no, all, all, all, all, all], rows: 3 });
        expect(after(['tynn'], both, genie, both, tynn)).toEqual({ shown: [again, again, again, again], rows: 1 });
    });

    it('its run ends meanwhile: no', async () => {
        const w = world();
        w.host.prompt(w.id, 'work', 'you');
        w.ask();
        w.host.stop(w.id);
        await vi.waitFor(() => { expect(w.answers).toEqual([false]); });
    });
});
