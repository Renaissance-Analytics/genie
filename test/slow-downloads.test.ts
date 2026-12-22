import { createServer, connect, type Socket } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { lineFreeAt, startSlowDownloads } from '../scripts/ci/slow-downloads.mjs';
import { repliesIn, startStandinModel } from '../scripts/ci/standin-responses-api.mjs';

/** The published-programs row (Tynn #1153): a slow line that changes no byte, and the model its real Codex agents talk to. */
const open: Array<() => Promise<unknown> | void> = [];
afterEach(async () => { for (const close of open.splice(0).reverse()) await close(); });

/** `bytes` fetched through the proxy from a plain server: what arrived, and the milliseconds it took. */
async function fetched(bytes: number, rate: number): Promise<{ got: number; same: boolean; ms: number; log: ReturnType<Awaited<ReturnType<typeof startSlowDownloads>>['log']> }> {
    const body = Buffer.alloc(bytes, 'genie');
    const origin = createServer((s: Socket) => { s.on('error', () => {}); s.end(body); });
    await new Promise<void>((r) => origin.listen(0, '127.0.0.1', r));
    const slow = await startSlowDownloads();
    open.push(() => new Promise((r) => { origin.close(() => r(undefined)); }), () => slow.close());
    slow.setRate(rate);
    const { port } = origin.address() as { port: number };
    const t = performance.now();
    const chunks: Buffer[] = [];
    await new Promise<void>((done, fail) => {
        const s = connect(slow.port, '127.0.0.1', () => { s.write(`CONNECT 127.0.0.1:${port} HTTP/1.1\r\n\r\n`); });
        s.on('data', (c: Buffer) => chunks.push(c));
        s.on('error', fail);
        s.on('end', () => done());
    });
    const all = Buffer.concat(chunks);
    const arrived = all.subarray(all.indexOf('\r\n\r\n') + 4);
    return { got: arrived.length, same: arrived.equals(body), ms: performance.now() - t, log: slow.log() };
}

describe('the slow line', () => {
    it('is free again after the bytes it carries, one chunk after another', () => {
        expect(lineFreeAt(1_000, 0, 500, 1_000)).toBe(1_500);
        expect(lineFreeAt(1_000, 1_500, 500, 1_000)).toBe(2_000);
        expect(lineFreeAt(1_000, 1_500, 500, 0)).toBe(1_000);
    });
    it('passes every byte unchanged at its rate, and lists what it carried', async () => {
        const r = await fetched(400_000, 400_000);
        expect(r.got).toBe(400_000);
        expect(r.same).toBe(true);
        expect(r.ms).toBeGreaterThan(700);
        expect(r.log).toEqual([expect.objectContaining({ host: '127.0.0.1', bytes: 400_000, slowed: true })]);
    });
});

describe('the stand-in model', () => {
    it('never uses a reply number twice, and a ledger is read for them', async () => {
        const model = await startStandinModel();
        open.push(() => model.close());
        const url = /base_url = "([^"]+)"/.exec(model.provider)![1]!;
        const ask = async () => (await fetch(`${url}/responses`, { method: 'POST', body: '{}' })).text();
        expect(repliesIn(`${await ask()} ${await ask()} standin reply 2.`)).toEqual([1, 2]);
        expect(repliesIn('no reply here')).toEqual([]);
    });
});
