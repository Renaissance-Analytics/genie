import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createSocket, type AddressInfo, type Server as SocketServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { tryServer, whyNot } from '../src/main/model-server-test.js';

/* Tynn #1610: the button "Test" of a model server. It says what is there, or why nothing is, with the cure. It loads nothing. */

const KEY = ['made', 'up', 'key', 'for', 'a', 'test'].join('-');
let asked: { path: string; auth: string | undefined; body: string }[] = [];
const open: (Server | SocketServer)[] = [];
afterEach(async () => { asked = []; await Promise.all(open.splice(0).map((s) => new Promise((done) => { if ('closeAllConnections' in s) s.closeAllConnections(); s.close(done); }))); });
const listen = async (s: Server | SocketServer): Promise<string> => { open.push(s); await new Promise<void>((done) => { s.listen(0, '127.0.0.1', done); }); return `http://127.0.0.1:${(s.address() as AddressInfo).port}`; };
const serve = (answer: (req: IncomingMessage, res: ServerResponse, body: string) => void): Promise<string> => listen(createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => { body += c.toString(); });
    req.on('end', () => { asked.push({ path: `${req.method} ${req.url}`, auth: req.headers.authorization, body }); answer(req, res, body); });
}));
const json = (res: ServerResponse, body: unknown, status = 200): void => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const ollama = (req: IncomingMessage, res: ServerResponse, body: string): void => {
    if (req.url === '/api/version') json(res, { version: '9.9.1' });
    else if (req.url === '/api/tags') json(res, { models: [{ name: 'small:4b', size: 1, digest: 'a' }, { name: 'embed:1b', size: 1, digest: 'b' }, { name: 'odd:1b', size: 1, digest: 'c' }] });
    else if (req.url === '/api/show') { const m = (JSON.parse(body) as { model: string }).model; if (m === 'odd:1b') json(res, { error: 'no' }, 500); else json(res, { capabilities: m === 'small:4b' ? ['completion', 'tools'] : ['embedding'], model_info: { 'general.architecture': 'small', 'small.context_length': 262_144 } }); } else json(res, {}, 404);
};
const lmStudio = (req: IncomingMessage, res: ServerResponse): void => {
    if (req.url === '/api/v1/models') json(res, { models: [{ type: 'llm', key: 'maker/one', max_context_length: 131_072, loaded_instances: [], capabilities: { trained_for_tool_use: true } }, { type: 'llm', key: 'maker/two', max_context_length: 4_096, loaded_instances: [], capabilities: { trained_for_tool_use: false } }] });
    else json(res, { error: `Unexpected endpoint or method. (${req.method} ${req.url})` });
};
const locked = (then: typeof ollama) => (req: IncomingMessage, res: ServerResponse, body: string): void => { if (req.headers.authorization === `Bearer ${KEY}`) then(req, res, body); else json(res, { error: 'no' }, 401); };
const words = (r: Extract<Awaited<ReturnType<typeof tryServer>>, { ok: false }>): string => [r.what, r.cure, ...(r.steps ?? []).map((s) => `${s.where}: ${s.how}`), r.warning ?? ''].join(' ');
const told = async (address: string, key?: string): Promise<string> => { const r = await tryServer(address, { timeoutMs: 700, ...(key === undefined ? {} : { key }) }); expect(r.ok).toBe(false); return r.ok ? '' : words(r); };

describe('reached', () => {
    it('Ollama: its version, and which of its models can use tools', async () => {
        const at = await serve(ollama);
        expect(await tryServer(at)).toEqual({ ok: true, address: at, server: 'ollama', version: '9.9.1', models: [{ name: 'small:4b', tools: true, maxContext: 262_144 }, { name: 'embed:1b', tools: false, maxContext: 262_144 }, { name: 'odd:1b', tools: null, maxContext: null }] });
    });

    it('LM Studio, which says no version', async () => {
        const at = await serve(lmStudio);
        expect(await tryServer(at)).toEqual({ ok: true, address: at, server: 'lmstudio', version: null, models: [{ name: 'maker/one', tools: true, maxContext: 131_072 }, { name: 'maker/two', tools: false, maxContext: 4_096 }] });
    });

    it('it loads nothing and changes nothing', async () => {
        await tryServer(await serve(ollama)); await tryServer(await serve(lmStudio));
        expect(new Set(asked.map((a) => a.path))).toEqual(new Set(['GET /api/version', 'GET /api/tags', 'GET /api/v1/models', 'POST /api/show']));
    });

    it('its key goes with each question, and no key when there is none', async () => {
        const at = await serve(locked(ollama));
        expect((await tryServer(at, { key: KEY })).ok).toBe(true);
        expect(new Set(asked.map((a) => a.auth))).toEqual(new Set([`Bearer ${KEY}`]));
        asked = []; await tryServer(await serve(ollama));
        expect(new Set(asked.map((a) => a.auth))).toEqual(new Set([undefined]));
    });
});

describe('how a server is opened to the network, as its maker says', () => {
    const shut = (port: number): Extract<Awaited<ReturnType<typeof tryServer>>, { ok: false }> => { const r = whyNot(`http://192.168.1.20:${port}`, { kind: 'absent', how: 'refused' }, false); if (r.ok) throw new Error('reached'); return r; };

    it('Ollama: its app on Windows and Mac, its service on Linux, and that it then answers everybody without a key', () => {
        const r = shut(11_434);
        expect(r.steps!.map((s) => s.where)).toEqual(['Windows or Mac', 'Linux']);
        expect(r.steps![0]!.how).toMatch(/Expose Ollama to the network.*Share with other devices/);
        expect(r.steps![1]!.how).toMatch(/systemctl edit ollama[.]service.*Environment="OLLAMA_HOST=0[.]0[.]0[.]0".*systemctl restart ollama/s);
        expect(r.warning).toMatch(/everybody on that network.*without a key/i);
        expect(words(r)).not.toMatch(/LM Studio/);
    });

    it('LM Studio: its own switch, and that a key can be asked for', () => {
        const r = shut(1_234);
        expect(words(r)).toMatch(/Serve on Local Network/);
        expect(r.warning).toMatch(/key/);
        expect(words(r)).not.toMatch(/OLLAMA/);
    });

    it('another port: both, each by its name', () => { expect(shut(8_080).steps!.map((s) => s.where)).toEqual(['Ollama on Windows or Mac', 'Ollama on Linux', 'LM Studio']); });
});

describe('not reached: why, and what to do', () => {
    it('nobody at that port: the computer is there. Both causes are named, for neither can be told from here', async () => {
        const at = await serve(ollama); await new Promise((done) => { open.splice(0)[0]!.close(done); });
        const said = await told(at);
        expect(said).toContain(`port ${new URL(at).port}`);
        expect(said).toMatch(/not running/); expect(said).toMatch(/OLLAMA_HOST/); expect(said).toMatch(/LM Studio/);
    });

    it('no computer of that name', async () => { expect(await told('http://no-such-computer.invalid:11434')).toMatch(/no computer with the name no-such-computer[.]invalid/i); });

    it('it takes the connection and says nothing: busy, and no word of a firewall', async () => {
        const said = await told(await listen(createSocket((s) => { s.on('error', () => undefined); s.resume(); })));
        expect(said).toMatch(/takes the connection.*does not answer.*busy/s);
        expect(said).not.toMatch(/firewall|OLLAMA_HOST/);
    });

    // A firewall that drops what comes ends in no answer too, but nobody took the connection. For real: scripts/model-server-live.ts.
    it('nobody takes the connection: a firewall or a wrong address, and no word of a busy server', () => {
        const r = whyNot('http://192.168.1.20:11434', { kind: 'silent', connected: false }, false), said = r.ok ? '' : words(r);
        expect(said).toMatch(/no connection.*192[.]168[.]1[.]20.*firewall.*11434.*address.*OLLAMA_HOST/s);
        expect(said).not.toMatch(/busy/);
    });

    it('something else answers there', async () => { expect(await told(await serve((_q, res) => { res.end('<html>'); }))).toMatch(/neither Ollama nor LM Studio.*11434.*1234/s); });

    it('https where only http is spoken', async () => { expect(await told((await serve(ollama)).replace('http:', 'https:'))).toMatch(/http:[/][/]/); });

    it('it wants a key, or does not take this one; the key is in no word of it', async () => {
        const at = await serve(locked(ollama));
        expect(await told(at)).toMatch(/wants a key/);
        const said = await told(at, `${KEY}-wrong`);
        expect(said).toMatch(/does not take this key/);
        expect(said).not.toContain(KEY);
    });

    it('it sends on to another address: nobody follows, and the key goes nowhere else', async () => {
        const there = await serve(ollama), at = await serve((req, res) => { res.writeHead(307, { location: `${there}${req.url}` }); res.end(); });
        asked = [];
        expect(await told(at, KEY)).toMatch(/another address/);
        expect(asked.every((a) => a.path.length > 0)).toBe(true);
        expect(asked.length).toBe(1);
    });

    it('what is no address is said before anything is asked', async () => { expect(await told('ftp://x')).toMatch(/http/); expect(asked).toEqual([]); });
});
