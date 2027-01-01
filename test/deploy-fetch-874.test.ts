import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { deployFetch } from '../src/main/deploy-fetch.js';
import { deployHost } from '../src/main/deploy-host.js';
import { issueCa, issueLeaf } from '../src/main/x509.js';

/**
 * THE WAY TO A PROVIDER (Tynn #874), over real TLS on the loopback. It is the host's own network (host-https-fetch.ts): the machine's roots
 * and its proxy, which Node's `fetch` does not know. A key goes out on it, so what a provider points at is handed back and never followed.
 */
const DAY = 86_400_000, NOW = Date.now(), from = new Date(NOW - DAY), to = new Date(NOW + 30 * DAY);
const CA = issueCa({ commonName: 'Of this test', organization: 'Of this test', notBefore: from, notAfter: to }), leaf = issueLeaf(CA, ['localhost'], from, to);
const open: Server[] = [];
afterEach(async () => { for (const server of open.splice(0)) { server.closeAllConnections(); await new Promise((done) => server.close(done)); } });
interface Seen { method: string; headers: Record<string, unknown>; body: Buffer }
async function provider(answer: (path: string) => { status: number; headers?: Record<string, string | string[]>; body?: string | Buffer } | null) {
    const seen: Seen[] = [], server = createServer({ key: leaf.keyPem, cert: leaf.certPem }, (req, res) => {
        const parts: Buffer[] = [];
        req.on('data', (part: Buffer) => parts.push(part));
        req.on('end', () => { seen.push({ method: req.method!, headers: req.headers, body: Buffer.concat(parts) }); const say = answer(req.url!); if (say) { res.writeHead(say.status, say.headers ?? {}); res.end(say.body); } });
    });
    open.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return { seen, url: `https://localhost:${(server.address() as AddressInfo).port}` };
}
const send = deployFetch({ machineRoots: () => [CA.certPem], env: {} });

describe('a call to a provider', () => {
    it('CONTROL: a server this machine does not trust is refused, and is sent nothing', async () => {
        const { url, seen } = await provider(() => ({ status: 200 }));
        await expect(deployFetch({ machineRoots: () => [], env: {} })(url, { headers: { authorization: 'Bearer k' } })).rejects.toThrow();
        expect(seen).toEqual([]);
    });

    it('all headers of the answer, and its text as it is', async () => {
        const { url, seen } = await provider(() => ({ status: 422, headers: { 'content-type': 'application/json', 'x-request-id': 'r-1', 'retry-after': '7' }, body: '{"message":"Größe fehlt"}' }));
        const answer = await send(`${url}/v2/apps?page=2`, { method: 'GET', headers: { Authorization: 'Bearer k' } });
        expect([answer.status, Object.fromEntries(answer.headers)]).toEqual([422, expect.objectContaining({ 'content-type': 'application/json', 'x-request-id': 'r-1', 'retry-after': '7' })]);
        expect(await answer.text()).toBe('{"message":"Größe fehlt"}');
        // A provider's own door may turn away a caller that does not say what it is.
        expect(seen[0]!.headers).toMatchObject({ authorization: 'Bearer k', 'user-agent': 'Genie' });
    });

    it('a body goes as it is, text and bytes', async () => {
        const { url, seen } = await provider(() => ({ status: 200, body: Buffer.from([0x1f, 0x8b, 0, 0xff]) })), bytes = new Uint8Array([0, 0xff, 0xfe, 0x80]);
        await send(url, { method: 'POST', body: '{"ü":1}' });
        const answer = await send(url, { method: 'PUT', body: bytes });
        expect(seen.map((one) => [one.method, [...one.body]])).toEqual([['POST', [...Buffer.from('{"ü":1}')]], ['PUT', [...bytes]]]);
        expect([...new Uint8Array(await answer.arrayBuffer())]).toEqual([0x1f, 0x8b, 0, 0xff]);
    });

    it.each([301, 302, 303, 307, 308])('a %i is handed back as it is, and nobody else is called', async (status) => {
        const other = await provider(() => ({ status: 200 })), { url, seen } = await provider(() => ({ status, headers: { location: `${other.url}/take-it` } }));
        const answer = await send(url, { method: 'GET', headers: { authorization: 'Bearer k' }, redirect: 'manual' });
        expect([answer.status, answer.headers.get('location'), await answer.text()]).toEqual([status, `${other.url}/take-it`, '']);
        expect([seen.length, other.seen.length]).toEqual([1, 0]);
    });

    it('one with nothing in it', async () => {
        const { url } = await provider((path) => ({ status: Number(path.slice(1)) }));
        for (const status of [204, 304]) { const answer = await send(`${url}/${status}`, { method: 'GET' }); expect([answer.status, await answer.text()]).toEqual([status, '']); }
    });

    it('stopped while it waits, and while it reads', async () => {
        const { url } = await provider(() => null), stop = new AbortController(), asked = send(url, { method: 'GET', signal: stop.signal });
        setTimeout(() => stop.abort(), 50);
        await expect(asked).rejects.toThrow();
        await expect(send(url, { method: 'GET', signal: stop.signal })).rejects.toThrow();
        const half = new AbortController(), slow = createServer({ key: leaf.keyPem, cert: leaf.certPem }, (_req, res) => { res.writeHead(200); res.write('half'); });
        open.push(slow);
        await new Promise<void>((done) => slow.listen(0, '127.0.0.1', done));
        const answer = await send(`https://localhost:${(slow.address() as AddressInfo).port}`, { method: 'GET', signal: half.signal }), read = answer.text();
        setTimeout(() => half.abort(), 50);
        await expect(read).rejects.toThrow();
    });

    it('only https', async () => { await expect(send('http://localhost:1/', { method: 'GET' })).rejects.toThrow('https only'); });
});

it('the host is handed its way out, and has none of its own', async () => {
    const home = mkdtempSync(join(tmpdir(), 'deploy-fetch-')), asked: string[] = [];
    const host = deployHost({ home, adapters: [], fetch: async (url) => { asked.push(String(url)); return new Response('{}'); }, repos: async () => ({ ok: true, repos: [] }), agentId: () => null, tell: async () => undefined, log: () => undefined, keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }), delete: async () => ({ ok: true }) } });
    expect(host.accounts.list()).toEqual([]);
    expect(asked).toEqual([]);
    host.stop();
    rmSync(home, { recursive: true, force: true });
});
