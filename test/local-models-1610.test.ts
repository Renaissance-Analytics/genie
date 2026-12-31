import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { issueCa, issueLeaf } from '../src/main/x509.js';
import { createServer as createSecure } from 'node:https';
import { isThisComputer, lmStudioModels, ollamaModels, readLocalAddress } from '../src/core/local-models.js';
import { findLocalServers, lookForServer } from '../src/main/local-servers.js';

/*
 * Tynn #1610: Genie finds the models that Ollama and LM Studio have, on this computer or at an address a person gives.
 * It only reads: nothing here loads, downloads or changes a model.
 */

const OLLAMA_TAGS = {
    models: [
        { name: 'small:4b', model: 'small:4b', size: 3_400_000_000, digest: 'a'.repeat(64), details: { format: 'gguf' } },
        { name: 'far:cloud', model: 'far:cloud', remote_model: 'far', remote_host: 'https://ollama.example', size: 300, digest: 'b'.repeat(64) },
        { name: 'big:120b-cloud', model: 'big:120b-cloud', size: 300, digest: 'c'.repeat(64) },
    ],
};
const LM_MODELS = {
    models: [
        { type: 'llm', key: 'maker/one-20b', display_name: 'One 20B', size_bytes: 12_000_000_000, max_context_length: 131_072, loaded_instances: [{ id: 'maker/one-20b', config: { context_length: 4096 } }, { id: 'maker/one-20b:2', config: { context_length: 65_536 } }], capabilities: { vision: false, trained_for_tool_use: true } },
        { type: 'embedding', key: 'maker/embed', size_bytes: 80_000_000, max_context_length: 2048, loaded_instances: [] },
        { type: 'llm', key: 'maker/two', size_bytes: 1, max_context_length: null, loaded_instances: [] },
    ],
};

const open: Server[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((s) => new Promise((done) => { s.closeAllConnections(); s.close(done); }))); });
async function serve(answer: (req: IncomingMessage, res: ServerResponse) => void): Promise<string> {
    const s = createServer(answer);
    open.push(s);
    await new Promise<void>((done) => { s.listen(0, '127.0.0.1', done); });
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
}
const json = (res: ServerResponse, body: unknown, status = 200): void => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const ollama = (req: IncomingMessage, res: ServerResponse): void => { if (req.url === '/api/tags') json(res, OLLAMA_TAGS); else json(res, {}, 404); };
/** LM Studio answers an address it does not know with a message, not with "not found". */
const lmStudio = (req: IncomingMessage, res: ServerResponse): void => { if (req.url === '/api/v1/models') json(res, LM_MODELS); else json(res, { error: `Unexpected endpoint or method. (${req.method} ${req.url})` }); };

describe('the models a server says it has', () => {
    it('Ollama: its own, and none that runs somewhere else', () => {
        expect(ollamaModels(OLLAMA_TAGS)).toEqual([
            { name: 'small:4b', sizeBytes: 3_400_000_000, maxContext: null, digest: 'a'.repeat(64), loaded: null },
        ]);
    });

    it('LM Studio: those that write text, with every copy that is loaded and its context', () => {
        expect(lmStudioModels(LM_MODELS)).toEqual([
            { name: 'maker/one-20b', sizeBytes: 12_000_000_000, maxContext: 131_072, digest: null, loaded: [{ id: 'maker/one-20b', context: 4096 }, { id: 'maker/one-20b:2', context: 65_536 }] },
            { name: 'maker/two', sizeBytes: 1, maxContext: null, digest: null, loaded: [] },
        ]);
    });

    it.each([null, 'x', {}, { models: 'x' }, { error: 'Unexpected endpoint' }])('what is no list of models is no answer, and not "no models": %j', (body) => {
        expect(ollamaModels(body)).toBeNull();
        expect(lmStudioModels(body)).toBeNull();
    });

    it('an entry it cannot read is left out, the others stay', () => {
        expect(ollamaModels({ models: [null, { name: 7 }, { name: '' }, { name: 'ok:1b' }] })?.map((m) => m.name)).toEqual(['ok:1b']);
        expect(lmStudioModels({ models: [null, { type: 'llm' }, { type: 'llm', key: 'ok' }] })?.map((m) => m.name)).toEqual(['ok']);
    });
});

describe('an address a person gives', () => {
    it.each([
        ['http://192.168.1.20:11434', 'http://192.168.1.20:11434'],
        ['192.168.1.20:11434', 'http://192.168.1.20:11434'],
        ['  http://192.168.1.20:1234/v1/ ', 'http://192.168.1.20:1234'],
        ['https://models.example', 'https://models.example'],
        ['http://192.168.1.20:80', 'http://192.168.1.20'],
        ['[::1]:1234', 'http://[::1]:1234'],
    ])('%s', (typed, address) => { expect(readLocalAddress(typed)).toMatchObject({ ok: true, address }); });

    it.each(['', '   ', 'ftp://192.168.1.20', 'file:///etc/passwd', 'http://', 'http://birch:marmalade@192.168.1.20:1234', 'http://192.168.1.20:1234/other', 'http://192.168.1.20:1234/?a=1', 'not an address'])('refused: %j', (typed) => {
        const read = readLocalAddress(typed);
        expect(read.ok).toBe(false);
        // A name and a word typed into the address are not said again.
        if (!read.ok) expect(read.reason).not.toMatch(/birch|marmalade/i);
    });

    it('without a port, both servers\' own ports are tried', () => {
        expect(readLocalAddress('192.168.1.20')).toEqual({ ok: true, address: 'http://192.168.1.20', tries: ['http://192.168.1.20:11434', 'http://192.168.1.20:1234'] });
        expect(readLocalAddress('192.168.1.20:80')).toEqual({ ok: true, address: 'http://192.168.1.20', tries: ['http://192.168.1.20'] });
    });

    it('knows this computer from another one', () => {
        for (const a of ['http://127.0.0.1:1234', 'http://localhost:1234', 'http://[::1]:1234', 'http://127.8.0.1:1']) expect(isThisComputer(a), a).toBe(true);
        for (const a of ['http://192.168.1.20:1234', 'http://127.0.0.1.example:1234', 'http://localhost.example:1']) expect(isThisComputer(a), a).toBe(false);
    });
});

describe('looking for a server', () => {
    it('finds Ollama and its models; what is loaded its list does not say', async () => {
        const at = await serve(ollama);
        expect(await lookForServer(at)).toMatchObject({ kind: 'running', server: 'ollama', address: at, models: [{ name: 'small:4b', loaded: null }] });
    });

    it('finds LM Studio, which answers Ollama\'s addresses with a message', async () => {
        const at = await serve(lmStudio);
        expect(await lookForServer(at)).toMatchObject({ kind: 'running', server: 'lmstudio', address: at, models: [{ name: 'maker/one-20b' }, { name: 'maker/two' }] });
    });

    it('nobody listens there', async () => {
        const at = await serve(lmStudio), s = open.pop()!;
        await new Promise((done) => { s.close(done); });
        expect(await lookForServer(at)).toEqual({ kind: 'absent', address: at });
    });

    it('somebody listens and says nothing: silent, and not "not installed"', async () => {
        const at = await serve(() => { /* no answer */ });
        expect(await lookForServer(at, { timeoutMs: 200 })).toEqual({ kind: 'silent', address: at });
    });

    it('a server that begins an answer and never ends it is silent too', async () => {
        const at = await serve((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{'); });
        expect(await lookForServer(at, { timeoutMs: 200 })).toEqual({ kind: 'silent', address: at });
    });

    it('another program is none of the two', async () => {
        const at = await serve((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html></html>'); });
        expect(await lookForServer(at)).toEqual({ kind: 'other', address: at });
    });

    it('a server that wants a key says so', async () => {
        const at = await serve((_req, res) => { json(res, { error: 'no' }, 401); });
        expect(await lookForServer(at)).toEqual({ kind: 'locked', address: at });
    });

    it('is not sent on to another address', async () => {
        let reached = 0;
        const other = await serve((req, res) => { reached += 1; ollama(req, res); });
        // With a list beside it: it is still no answer of a server.
        const at = await serve((req, res) => { res.setHeader('location', `${other}${req.url}`); json(res, { models: [] }, 302); });
        expect(await lookForServer(at)).toEqual({ kind: 'other', address: at });
        expect(reached).toBe(0);
    });

    it('an answer without an end is not kept in memory', async () => {
        const at = await serve((_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); const more = (): void => { while (!res.destroyed && res.write('x'.repeat(65_536))); }; res.on('drain', more); more(); });
        expect(await lookForServer(at, { maxBytes: 200_000 })).toEqual({ kind: 'other', address: at });
    });

    it('asks for the list of models and for nothing else, and says nothing about this computer', async () => {
        const seen: string[] = [], said = new Set<string>();
        const note = (answer: typeof ollama) => (req: IncomingMessage, res: ServerResponse): void => { seen.push(`${req.method} ${req.url}`); for (const name of Object.keys(req.headers)) said.add(name); answer(req, res); };
        await lookForServer(await serve(note(ollama)));
        expect(seen.splice(0)).toEqual(['GET /api/tags']);
        await lookForServer(await serve(note(lmStudio)));
        expect(seen).toEqual(['GET /api/tags', 'GET /api/v1/models']);
        for (const name of ['authorization', 'cookie', 'referer', 'origin']) expect(said).not.toContain(name);
    });

    it('nothing is asked by loading the code: only a call asks', async () => {
        // Node says here each request that any code of this process starts.
        let asked = 0;
        const count = (): void => { asked += 1; };
        subscribe('http.client.request.start', count);
        try {
            vi.resetModules();
            const again = await import('../src/main/local-servers.js');
            expect(asked).toBe(0);
            await again.lookForServer(await serve(ollama));
            expect(asked).toBe(1);
        } finally { unsubscribe('http.client.request.start', count); }
    });

    it('looks for both on this computer at once, each at its own port', async () => {
        const a = await serve(ollama), b = await serve(lmStudio);
        const found = await findLocalServers({ ports: { ollama: a, lmstudio: b } });
        expect(found.map((f) => [f.server, f.found.kind])).toEqual([['ollama', 'running'], ['lmstudio', 'running']]);
    });

    it('a program of another kind at a server\'s port is not that server', async () => {
        const b = await serve(lmStudio);
        const found = await findLocalServers({ ports: { ollama: b, lmstudio: b } });
        expect(found.map((f) => f.found.kind)).toEqual(['other', 'running']);
    });
});

describe('a server with a certificate (https)', () => {
    const from = new Date(Date.now() - 86_400_000), until = new Date(Date.now() + 86_400_000), company = issueCa({ commonName: 'A company', organization: 'A company', notBefore: from, notAfter: until });
    async function secure(): Promise<string> {
        const leaf = issueLeaf(company, ['localhost'], from, until), s = createSecure({ key: leaf.keyPem, cert: leaf.certPem }, (req, res) => { ollama(req, res); });
        open.push(s as unknown as (typeof open)[number]);
        await new Promise<void>((done) => { s.listen(0, '127.0.0.1', done); });
        return `https://localhost:${(s.address() as AddressInfo).port}`;
    }

    it('is found when this computer trusts it, as a company\'s own often is', async () => {
        expect(await lookForServer(await secure(), { roots: () => [company.certPem] })).toMatchObject({ kind: 'running', server: 'ollama' });
    });

    it('is not asked when this computer does not, and that is said: not "nobody is there"', async () => {
        const at = await secure();
        expect(await lookForServer(at, { roots: () => [] })).toEqual({ kind: 'untrusted', address: at });
    });
});
