import { Worker } from 'node:worker_threads';
import { ToolDefinition, type JsonObject } from '@particle-academy/prism-mcp-server';
import { afterEach, describe, expect, it } from 'vitest';
import type { Registration } from '../src/main/mcp-tools.js';
import { genieMcpServer, type GenieMcpServer } from '../src/main/mcp-server.js';

/**
 * A TOOL CALL WHOSE CALLER HAS GONE BEFORE IT BEGAN DOES NOT RUN (Tynn #1629). While the host was busy with something long, calls came in
 * and their callers gave up. Once it went on, it read those calls and ran them all, up to twenty minutes late: the word that the caller is
 * gone comes just after the call itself.
 */
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };
/** A client in a thread of its own, so it goes on while this one is held: it sends its calls, and leaves or stays. */
const CLIENT = `
const { parentPort, workerData: d } = require('node:worker_threads');
const net = require('node:net');
parentPort.on('message', () => {
    let open = d.calls.length;
    for (const c of d.calls) {
        const s = net.connect(d.port, '127.0.0.1', () => s.write(c.text, () => setTimeout(() => {
            if (c.leaves === 'closes') s.destroy(); else if (c.leaves === 'resets') s.resetAndDestroy();
            if (--open === 0) setTimeout(() => { Atomics.store(d.flag, 0, 1); Atomics.notify(d.flag, 0); }, 100);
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

type Leaves = 'closes' | 'resets' | 'stays';
/** The calls arrive while this thread is held; it goes on once each client has left or stays on. */
async function held(calls: ReadonlyArray<{ name: string; leaves: Leaves; tool?: string; args?: JsonObject; headers?: readonly string[] }>, accept: string) {
    const began: string[] = [], log: string[] = [], turns: number[] = [];
    const tool = (name: string): Registration => ({
        definition: new ToolDefinition(name, 'Does something', { type: 'object', properties: { name: { type: 'string' }, handoff: { type: 'string' }, terminalId: { type: 'string', 'x-mcp-header': 'TerminalId' } } }),
        handler: (args: JsonObject, context) => {
            began.push(String(args.name));
            // How soon after its beginning a call hears that its caller is gone.
            let n = 0;
            const turn = (): void => { n += 1; if (context.signal?.aborted) turns.push(n); else if (n < 50) setImmediate(turn); };
            setImmediate(turn);
            return { text: `ran ${String(args.name)}`, isError: false };
        },
    });
    server = genieMcpServer({ registrations: [tool('act'), tool('imDone')], port: 0, log: (line: string) => { log.push(line); } });
    const { url, token } = await server.start(), at = new URL(url), flag = new Int32Array(new SharedArrayBuffer(4));
    const text = ({ name, tool: which = 'act', args = {}, headers = [] }: (typeof calls)[number], id: number): string => {
        const body = JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: which, arguments: { name, ...args }, _meta: META } });
        return `POST ${at.pathname} HTTP/1.1\r\nHost: ${at.host}\r\nAuthorization: Bearer ${token}\r\nContent-Type: application/json\r\n${headers.map((h) => `${h}\r\n`).join('')}Accept: ${accept}\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
    };
    worker = new Worker(CLIENT, { eval: true, workerData: { port: Number(at.port), flag, calls: calls.map((c, i) => ({ ...c, text: text(c, i + 1) })) } });
    const answered: string[] = [];
    await new Promise<void>((ready) => { worker!.on('message', (m: string) => { if (m === 'ready') ready(); else answered.push(m); }); });
    worker.postMessage('go');
    expect(Atomics.wait(flag, 0, 0, 20_000), 'the clients did what they should while this thread was held').not.toBe('timed-out');
    for (let i = 0; i < 40; i += 1) await new Promise((r) => setTimeout(r, 10));
    console.log(`MEASURED ${accept}: began ${began.length} of ${calls.length}; word that the caller is gone after ${turns.join(', ') || 'no'} turns`);
    return { began, answered, log };
}

describe('calls that came in while the host was held', () => {
    for (const accept of ['application/json, text/event-stream', 'application/json']) for (const leaves of ['closes', 'resets'] as const) {
        it(`${accept}: a caller that ${leaves} its connection before the call began: it does not run`, async () => {
            const r = await held([{ name: 'one', leaves }, { name: 'two', leaves }, { name: 'three', leaves }], accept);
            expect(r.began).toEqual([]);
            expect(r.log).toEqual(Array.from({ length: 3 }, () => 'tool call not begun, its caller had gone: act'));
        });
        it(`${accept}: one that stays is answered, beside one that ${leaves}`, async () => {
            const r = await held([{ name: 'gone', leaves }, { name: 'here', leaves: 'stays' }], accept);
            expect(r.began).toEqual(['here']);
            expect(r.answered).toEqual(['here']);
        });
    }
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
