import { connect } from 'node:net';
import { Worker } from 'node:worker_threads';
import { ToolDefinition, type JsonObject } from '@particle-academy/prism-mcp-server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Registration } from '../src/main/mcp-tools.js';
import { LONG_HOLD_MS, LoopHold } from '../src/main/loop-hold.js';
import { genieMcpServer, type GenieMcpServer } from '../src/main/mcp-server.js';

/**
 * A TOOL CALL WHOSE CALLER HAS GONE BEFORE IT BEGAN DOES NOT RUN (Tynn #1629). While the host was busy with something long, calls came in
 * and their callers gave up. Once it went on, it read those calls and ran them all, up to twenty minutes late: the word that the caller is
 * gone comes just after the call itself.
 *
 * ONLY AFTER A LONG HOLD is that looked at. Without one every call begins at once, as ever: a caller that has ended its own side and still
 * reads gets the answer it always got, which no wait before the call would leave it.
 */
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
/** A client in a thread of its own, so it goes on while this one is held: it sends its calls, and leaves or stays. */
const CLIENT = `
const { parentPort, workerData: d } = require('node:worker_threads');
const net = require('node:net');
parentPort.on('message', () => {
    let open = d.calls.length;
    for (const c of d.calls) {
        const s = net.connect({ port: d.port, host: '127.0.0.1', allowHalfOpen: true }, () => s.write(c.text, () => setTimeout(() => {
            if (c.leaves === 'closes') s.destroy(); else if (c.leaves === 'resets') s.resetAndDestroy(); else if (c.leaves === 'half') s.end();
            if (--open === 0) setTimeout(() => { Atomics.store(d.flag, 0, 1); Atomics.notify(d.flag, 0); }, 1_000);
        }, 50)));
        let got = '';
        s.on('error', () => {});
        s.on('data', (part) => { got += part; if (got.includes('ran ' + c.name)) parentPort.postMessage(c.name); });
    }
});
parentPort.postMessage('ready');
`;
let server: GenieMcpServer | null = null, worker: Worker | null = null;
afterEach(async () => { await worker?.terminate(); worker = null; await server?.stop(); server = null; });

type Leaves = 'closes' | 'resets' | 'half' | 'stays';
/** The calls arrive while this thread is held; it goes on once each client has left or stays on. */
async function held(calls: ReadonlyArray<{ name: string; leaves: Leaves; tool?: string; args?: JsonObject; headers?: readonly string[] }>, accept: string, longHoldMs = 500, before: readonly number[] = []) {
    const began: string[] = [], log: string[] = [];
    const tool = (name: string): Registration => ({
        definition: new ToolDefinition(name, 'Does something', { type: 'object', properties: { name: { type: 'string' }, handoff: { type: 'string' }, terminalId: { type: 'string', 'x-mcp-header': 'TerminalId' } } }),
        handler: (args: JsonObject) => {
            began.push(String(args.name));
            return { text: `ran ${String(args.name)}`, isError: false };
        },
    });
    server = genieMcpServer({ registrations: [tool('act'), tool('imDone')], port: 0, hold: new LoopHold({ longMs: longHoldMs }), log: (line: string) => { log.push(line); } });
    const { url, token } = await server.start(), at = new URL(url), flag = new Int32Array(new SharedArrayBuffer(4));
    const text = ({ name, tool: which = 'act', args = {}, headers = [] }: (typeof calls)[number], id: number): string => {
        const body = JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: which, arguments: { name, ...args }, _meta: META } });
        return `POST ${at.pathname} HTTP/1.1\r\nHost: ${at.host}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\n${headers.map((h) => `${h}\r\n`).join('')}Accept: ${accept}\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
    };
    worker = new Worker(CLIENT, { eval: true, workerData: { port: Number(at.port), flag, calls: calls.map((c, i) => ({ ...c, text: text(c, i + 1) })) } });
    const answered: string[] = [];
    await new Promise<void>((ready) => { worker!.on('message', (m: string) => { if (m === 'ready') ready(); else answered.push(m); }); });
    // Held before that already, piece after piece: the loop turns between them and has no moment with nothing to do.
    for (const ms of before) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); await new Promise<void>((next) => { setImmediate(next); }); }
    worker.postMessage('go');
    expect(Atomics.wait(flag, 0, 0, 20_000), 'the clients did what they should while this thread was held').not.toBe('timed-out');
    for (let i = 0; i < 40; i += 1) await new Promise((r) => setTimeout(r, 10));
    return { began, answered, log };
}

describe('calls that came in while the host was held', () => {
    for (const accept of ['application/json, text/event-stream', 'application/json']) for (const leaves of ['closes', 'resets'] as const) {
        it(`${accept}: a caller that ${leaves} its connection before the call began: it does not run`, async () => {
            const r = await held([{ name: 'one', leaves }, { name: 'two', leaves }, { name: 'three', leaves }], accept);
            expect(r.began).toEqual([]);
            // Windows drops what was not read yet when a connection is reset: those calls are never seen here.
            const seen = leaves === 'resets' && process.platform === 'win32' ? 0 : 3;
            expect(r.log).toEqual(Array.from({ length: seen }, () => 'tool call not begun, its caller had gone: act'));
        });
        it(`${accept}: one that stays is answered, beside one that ${leaves}`, async () => {
            const r = await held([{ name: 'gone', leaves }, { name: 'here', leaves: 'stays' }], accept);
            expect(r.began).toEqual(['here']);
            expect(r.answered).toEqual(['here']);
        });
    }
});

describe('what is looked at, and what is not', () => {
    const accept = 'application/json, text/event-stream';

    it('a caller that ended only its own side is not told apart from one that has gone: after a long hold its call is not begun', async () => {
        const r = await held([{ name: 'half', leaves: 'half' }, { name: 'here', leaves: 'stays' }], accept);
        expect(r.began).toEqual(['here']);
        expect(r.log).toEqual(['tool call not begun, its caller had gone: act']);
    });

    it('a hold that is not long changes nothing: the calls begin, whoever has gone', async () => {
        const r = await held([{ name: 'one', leaves: 'closes' }, { name: 'half', leaves: 'half' }, { name: 'here', leaves: 'stays' }], accept, 15_000);
        expect([...r.began].sort()).toEqual(['half', 'here', 'one']);
        expect(r.answered.sort()).toEqual(['half', 'here']);
        expect(r.log).toEqual([]);
    });

    it('a hold in pieces, one right after the other, is one hold: none of them is long by itself', async () => {
        // The last one takes a little over a second.
        const calls = [{ name: 'gone', leaves: 'closes' }, { name: 'here', leaves: 'stays' }] as const, r = await held(calls, accept, 2_000, [800, 800]);
        expect(r.began).toEqual(['here']);
        expect(r.log).toEqual(['tool call not begun, its caller had gone: act']);
    });

    /** One call after the other, 15 ms apart, each ending its own side in its own way. This thread is never held. */
    async function apart(ends: ReadonlyArray<'together' | 'after' | 'later'>) {
        const at = new URL(server!.endpoint()!.url), token = server!.endpoint()!.token, answers: string[] = [];
        await Promise.all(ends.map(async (end, i) => {
            await new Promise((r) => setTimeout(r, i * 15));
            const body = JSON.stringify({ jsonrpc: '2.0', id: i + 1, method: 'tools/call', params: { name: 'act', arguments: { name: `${end}-${i}` }, _meta: META } });
            const text = `POST ${at.pathname} HTTP/1.1\r\nHost: ${at.host}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\nAccept: ${accept}\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
            await new Promise<void>((over) => {
                let got = '';
                const s = connect({ port: Number(at.port), host: '127.0.0.1', allowHalfOpen: true }, () => {
                    if (end === 'together') s.end(text); else s.write(text, () => { if (end === 'after') s.end(); else setTimeout(() => s.end(), 5); });
                });
                s.on('data', (part) => { got += String(part); });
                s.on('error', () => over());
                s.on('close', () => { if (got.includes(`ran ${end}-${i}`)) answers.push(`${end}-${i}`); over(); });
            });
        }));
        return answers.sort();
    }
    const KINDS = Array.from({ length: 24 }, (_, i) => (['together', 'after', 'later'] as const)[i % 3]!);
    const NAMES = KINDS.map((k, i) => `${k}-${i}`).sort();

    it('WITHOUT A HOLD every call begins at once and is answered, however its caller ended its own side', async () => {
        const began: string[] = [];
        server = genieMcpServer({ port: 0, hold: new LoopHold({ longMs: 500 }), registrations: [{ definition: new ToolDefinition('act', 'Does something', { type: 'object', properties: { name: { type: 'string' } } }), handler: (args: JsonObject) => { began.push(String(args.name)); return { text: `ran ${String(args.name)}`, isError: false }; } }] });
        await server.start();
        expect(await apart(KINDS)).toEqual(NAMES);
        expect(began.sort()).toEqual(NAMES);
    });

    it('and the same once the calls of a long hold have been read', async () => {
        const r = await held([{ name: 'gone', leaves: 'closes' }], accept);
        expect(r.began).toEqual([]);
        expect(await apart(KINDS)).toEqual(NAMES);
        expect(r.began.sort()).toEqual(NAMES);
    });
});

describe('whether the loop is still at what came in during a long hold', () => {
    const loop = (longMs = 1_000) => {
        let now = 0, idle = 0;
        const hold = new LoopHold({ longMs, now: () => now, idle: () => idle });
        hold.start();
        // `held`: from its last sign the loop waits until the next is due, and is held then. `busy`: it had something to do all that time.
        return { hold, held: (ms: number) => { now += 200 + ms; idle += 200; }, busy: (ms: number) => { now += ms; }, waits: (ms: number) => { now += ms; idle += ms; } };
    };
    afterEach(() => { vi.useRealTimers(); });

    it('from the end of a long hold until it waits for something to do, whichever comes first: the timer or a call', () => {
        vi.useFakeTimers();
        for (const timerFirst of [true, false]) {
            const l = loop();
            expect(l.hold.catchingUp()).toBe(false);
            l.held(1_000);
            if (timerFirst) l.hold.beat();
            expect(l.hold.catchingUp()).toBe(true);
            l.waits(0.02);
            expect(l.hold.catchingUp(), 'asking what is there is not waiting').toBe(true);
            l.waits(5);
            expect(l.hold.catchingUp()).toBe(false);
            expect(l.hold.catchingUp()).toBe(false);
            l.hold.stop();
        }
    });

    it('not after a shorter one, and not once it is stopped', () => {
        vi.useFakeTimers();
        const l = loop();
        l.held(999);
        expect(l.hold.catchingUp()).toBe(false);
        l.hold.beat();
        l.held(5_000);
        l.hold.stop();
        expect(l.hold.catchingUp()).toBe(false);
    });

    it('three holds of 10 s right after each other are a long one, from the third on', () => {
        vi.useFakeTimers();
        const l = loop(25_000), seen: boolean[] = [];
        for (let i = 0; i < 3; i += 1) { l.busy(10_000); l.hold.beat(); seen.push(l.hold.catchingUp()); }
        expect(seen).toEqual([false, false, true]);
        l.waits(5);
        expect(l.hold.catchingUp()).toBe(false);
    });

    it('not when it had nothing to do in between: what lay there was read then', () => {
        vi.useFakeTimers();
        const l = loop(25_000);
        for (let i = 0; i < 6; i += 1) { l.busy(10_000); l.hold.beat(); expect(l.hold.catchingUp()).toBe(false); l.waits(5); l.busy(195); l.hold.beat(); }
    });

    it.each([['a sign every 200 ms', 200, 600], ['a sign every 4 s', 4_000, 30]])('a loop that is busy without a pause and goes round all the time serves its calls, so it is not held: %s', (_what, ms, times) => {
        vi.useFakeTimers();
        const l = loop(25_000);
        for (let i = 0; i < times; i += 1) { l.busy(ms); l.hold.beat(); expect(l.hold.catchingUp()).toBe(false); }
        // Nor for ever after one that was long.
        l.held(26_000); l.hold.beat();
        expect(l.hold.catchingUp()).toBe(true);
        for (let i = 0; i < 5; i += 1) { l.busy(ms); l.hold.beat(); }
        expect(l.hold.catchingUp()).toBe(false);
    });

    it('a long hold is as long as the least patient known client waits: Claude Code, for its start', () => {
        expect(LONG_HOLD_MS).toBe(25_000);
    });
});

describe('a caller that is still there gets its tool run, whatever the clock says', () => {
    /** The clock is a hand's; as this host sees it, it never had a moment with nothing to do. */
    async function clocked() {
        let ahead = 0;
        const began: string[] = [], log: string[] = [], hold = new LoopHold({ now: () => performance.now() + ahead, idle: () => 0 });
        server = genieMcpServer({ port: 0, hold, log: (line) => { log.push(line); }, registrations: [{ definition: new ToolDefinition('act', 'Does something', { type: 'object', properties: { name: { type: 'string' } } }), handler: (args: JsonObject) => { began.push(String(args.name)); return { text: `ran ${String(args.name)}`, isError: false }; } }] });
        const { url, token } = await server.start();
        const call = async (name: string): Promise<boolean> => {
            const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'act', arguments: { name }, _meta: META } }) });
            return (await r.text()).includes(`ran ${name}`);
        };
        return { began, log, hold, call, passes: (ms: number) => { ahead += ms; } };
    }

    it('the computer slept for eight hours and woke: its callers slept too', async () => {
        const c = await clocked();
        c.passes(8 * 60 * 60_000);
        expect(c.hold.catchingUp(), 'CONTROL: it reads like a long hold').toBe(true);
        expect(await Promise.all(['one', 'two', 'three'].map(c.call))).toEqual([true, true, true]);
        expect(c.began.sort()).toEqual(['one', 'three', 'two']);
        expect(c.log).toEqual([]);
    });

    it('the host is busy for minutes, held again and again', async () => {
        const c = await clocked(), names = Array.from({ length: 20 }, (_, i) => `call ${i}`), held: boolean[] = [];
        for (const name of names) {
            c.passes(30_000);
            held.push(c.hold.catchingUp());
            expect(await c.call(name)).toBe(true);
        }
        expect(held.every(Boolean), 'CONTROL: each of them waited through a long hold').toBe(true);
        expect(c.began).toEqual(names);
        expect(c.log).toEqual([]);
    });

    it('a sleep while it waited for something to do is no hold at all', () => {
        vi.useFakeTimers();
        let now = 0, idle = 0;
        const hold = new LoopHold({ now: () => now, idle: () => idle });
        hold.start();
        now += 8 * 60 * 60_000; idle += 8 * 60 * 60_000 - 3;
        expect(hold.catchingUp()).toBe(false);
        hold.beat();
        expect(hold.catchingUp()).toBe(false);
        hold.stop();
        vi.useRealTimers();
    });
});

describe('who sends once and never looks at the answer', () => {
    it('the word that a turn has ended is taken, though its sender has gone; other calls beside it are not begun', async () => {
        const window = 'Mcp-Param-TerminalId: term_1', ended = 'Mcp-Param-Genie-Turn-End: 1';
        const r = await held([
            { name: 'hook', leaves: 'closes', tool: 'imDone', headers: [window, ended] },
            { name: 'earlier hook', leaves: 'closes', tool: 'imDone', headers: [window] },
            { name: 'handoff', leaves: 'closes', tool: 'imDone', args: { handoff: 'what is left' }, headers: [window] },
            { name: 'session', leaves: 'closes', tool: 'imDone', headers: ['Mcp-Param-Genie-Session: key'] },
            { name: 'other tool', leaves: 'closes', headers: [window, ended] },
        ], '*/*');
        expect([...r.began].sort()).toEqual(['earlier hook', 'hook']);
        expect(r.log).toHaveLength(3);
    });
});
