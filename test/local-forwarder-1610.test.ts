import { spawn } from 'node:child_process';
import { createServer, request as ask, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createSecure } from 'node:https';
import { connect, createServer as createSocket, type AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { carryRequest, giveBack } from '../src/core/local-request.js';
import { issueCa, issueLeaf } from '../src/main/x509.js';
import { instructionsArrive } from '../src/main/instructions-arrive.js';
import { startForwarder, type Forwarder } from '../src/main/local-forwarder.js';

/*
 * Tynn #1610: Codex sends its instructions as several "developer" messages, which some models never get. Between Codex and the
 * server on this computer Genie puts them into one "system" message at the start. All else goes through as it was written.
 */

const say = (role: string, text: string) => ({ type: 'message', role, content: [{ type: 'input_text', text }] });
const system = (text: string): string => JSON.stringify(say('system', text));
const carried = (body: string, server: 'ollama' | 'lmstudio' = 'ollama') => { const r = carryRequest(body, server, 'linux'); if (!r.ok) throw new Error(r.reason); return r; };

describe('the instructions of a request', () => {
    it('every one goes into one message at the start, in order, nothing left out or shortened', () => {
        const long = `${'Be careful. '.repeat(4_000)}"end"\n`;
        const body = JSON.stringify({ model: 'm', input: [say('developer', long), say('developer', 'two'), say('user', 'hello')], stream: true });
        expect(carried(body).body).toBe(`{"model":"m","input":[${system(`${long}\n\ntwo`)},${JSON.stringify(say('user', 'hello'))}],"stream":true}`);
    });

    it('one that comes later is moved up behind the earlier ones; the rest of the conversation keeps its order', () => {
        const input = [say('developer', 'one'), say('user', 'a'), say('assistant', 'b'), say('developer', 'two'), say('user', 'c'), say('system', 'three'), say('user', 'd')];
        const got = JSON.parse(carried(JSON.stringify({ input })).body) as { input: unknown[] };
        expect(got.input).toEqual([say('system', 'one\n\ntwo\n\nthree'), say('user', 'a'), say('assistant', 'b'), say('user', 'c'), say('user', 'd')]);
    });

    it('a note about running commands stays where it stands: what the server has read stays the same, so it reads only what is new', () => {
        const note = '<command_sessions>running 81146</command_sessions>', before = [say('developer', 'one'), say('user', 'a'), { type: 'function_call_output', call_id: 'c1', output: 'x' }];
        const start = JSON.parse(carried(JSON.stringify({ input: before })).body) as { input: unknown[] }, got = JSON.parse(carried(JSON.stringify({ input: [...before, say('developer', note), say('user', 'b')] })).body) as { input: unknown[] };
        expect(got.input).toEqual([...start.input, say('user', note), say('user', 'b')]);
        // An instruction that only speaks of it, or holds more than it, is one like the others.
        for (const other of [`Be careful. ${note}`, `${note}\nBe careful.`, `${note} Be careful. ${note}`, '<command_sessions>running 81146'])
            expect((JSON.parse(carried(JSON.stringify({ input: [...before, say('developer', other)] })).body) as { input: unknown[] }).input[0]).toEqual(say('system', `one\n\n${other}`));
    });

    it('a later instruction Genie does not know goes to the start as ever, and the log says that this is slow; no word of it is in the log', () => {
        const late = (text: string) => carried(JSON.stringify({ input: [say('developer', 'one'), say('user', 'a'), say('developer', text)] }));
        const other = late('<shell_sessions>heron 7</shell_sessions>');
        expect((JSON.parse(other.body) as { input: unknown[] }).input).toEqual([say('system', 'one\n\n<shell_sessions>heron 7</shell_sessions>'), say('user', 'a')]);
        expect(other.late).toContain('reads the whole conversation again');
        expect(other.late).not.toContain('heron');
        expect(late('<command_sessions>running 1</command_sessions>').late).toBeUndefined();
        expect(carried(JSON.stringify({ input: [say('developer', 'one'), say('developer', 'two'), say('user', 'a')] })).late).toBeUndefined();
    });

    it('all else stays as it was written, to the byte: odd spaces, escapes, numbers and tool calls', () => {
        const call = '{ "type":"function_call" , "name":"exec_command","arguments":"{\\"cmd\\":\\"echo \\\\u00e9 \\u00e9 ]}\\"}","call_id":"c1", "n":1.0, "big":12345678901234567890 }';
        const out = '{"type":"function_call_output","call_id":"c1","output":"[{\\"role\\":\\"developer\\"}] \\ud83d\\ude00"}';
        const body = `{ "model" : "m",\n "input" : [ ${JSON.stringify(say('developer', 'one'))} , ${call},\t${out} ], "tools":[ {"type":"function","name":"x","parameters":{"maximum":1e3}} ], "stream":true }`;
        const got = carried(body).body;
        expect(got).toContain(call);
        expect(got).toContain(out);
        expect(got.slice(0, body.indexOf('['))).toBe(body.slice(0, body.indexOf('[')));
        expect(got.endsWith(body.slice(body.indexOf(' "tools"')))).toBe(true);
    });

    it('an instruction is known by its role, also when it does not say that it is a message', () => {
        const got = JSON.parse(carried(JSON.stringify({ input: [{ role: 'user', content: 'a' }, { role: 'developer', content: 'x' }, { role: 'system', content: 'y' }] })).body) as { input: unknown[] };
        expect(got.input).toEqual([say('system', 'x\n\ny'), { role: 'user', content: 'a' }]);
    });

    it('without instructions the request is not touched', () => {
        const body = `{"input": [ ${JSON.stringify(say('user', 'a'))} ]}`;
        expect(carried(body).body).toBe(body);
    });

    it('the field "instructions" is the first of them, and is not said twice', () => {
        const got = JSON.parse(carried(JSON.stringify({ instructions: 'zero', input: [say('developer', 'one')] })).body) as Record<string, unknown>;
        expect(got).toEqual({ instructions: '', input: [say('system', 'zero\n\none')] });
    });

    it.each(['', 'x', '[]', '{}', '{"input":"text"}', '{"input":[],"input":[]}', JSON.stringify({ input: [{ type: 'message', role: 'developer', content: [{ type: 'input_image', image_url: 'SECRET' }] }] })])('what it cannot carry whole is refused, without a word of it: %j', (body) => {
        const got = carryRequest(body, 'ollama', 'linux');
        expect(got.ok).toBe(false);
        if (!got.ok) expect(got.reason).not.toContain('SECRET');
    });
});

const GROUPS = [
    { type: 'function', name: 'exec_command', description: 'runs', parameters: {} },
    { type: 'namespace', name: 'mcp__genie', description: 'What Genie can do.', tools: [{ type: 'function', name: 'agentinbox', description: 'mail', parameters: { type: 'object' } }, { type: 'function', name: 'plan', parameters: {} }] },
];

describe('groups of tools, which LM Studio does not know', () => {
    it('each tool stands by itself, in the same order, and what a group says of itself is kept', () => {
        const got = JSON.parse(carried(JSON.stringify({ input: [say('developer', 'one'), say('user', 'a')], tools: GROUPS }), 'lmstudio').body) as { tools: unknown[]; input: unknown[] };
        expect(got.tools).toEqual([GROUPS[0], { type: 'function', name: 'mcp__genie__agentinbox', description: 'mail', parameters: { type: 'object' } }, { type: 'function', name: 'mcp__genie__plan', parameters: {} }]);
        expect(got.input[0]).toEqual(say('system', 'one\n\nmcp__genie: What Genie can do.'));
    });

    it('a group without a tool is left out, for the server does not know the word; what it says of itself is kept', () => {
        const empty = { type: 'namespace', name: 'mcp__quiet', description: 'Nothing yet.', tools: [] };
        for (const tools of [[empty], [GROUPS[0], empty]]) {
            const got = JSON.parse(carried(JSON.stringify({ input: [say('user', 'a')], tools }), 'lmstudio').body) as { tools: unknown[]; input: unknown[] };
            expect(got.tools).toEqual(tools.filter((t) => t !== empty));
            expect(got.input[0]).toEqual(say('system', 'mcp__quiet: Nothing yet.'));
        }
    });

    it('an earlier call of one is written the same way; Ollama knows groups, so there nothing changes', () => {
        const call = { type: 'function_call', name: 'agentinbox', namespace: 'mcp__genie', arguments: '{"to":"birch"}', call_id: 'c' }, body = JSON.stringify({ input: [call], tools: GROUPS });
        expect((JSON.parse(carried(body, 'lmstudio').body) as { input: unknown[] }).input.at(-1)).toEqual({ type: 'function_call', name: 'mcp__genie__agentinbox', arguments: '{"to":"birch"}', call_id: 'c' });
        expect(carried(body, 'ollama').body).toBe(body);
    });

    it('two tools that would get one name are refused, not mixed up', () => {
        const tools = [{ type: 'namespace', name: 'a', tools: [{ type: 'function', name: 'b__c' }] }, { type: 'namespace', name: 'a__b', tools: [{ type: 'function', name: 'c' }] }];
        expect(carryRequest(JSON.stringify({ input: [], tools }), 'lmstudio', 'linux').ok).toBe(false);
    });

    it('a call that comes back has its group again, and not a byte else is changed', () => {
        const { groups } = carried(JSON.stringify({ input: [], tools: GROUPS }), 'lmstudio');
        const line = 'data: {"type":"response.output_item.done", "item":{"type":"function_call","name":"mcp__genie__agentinbox","arguments":"{\\"text\\":\\"mcp__genie__plan \\\\u00e9\\"}", "n":1.0}}';
        expect(giveBack(line, groups)).toBe(line.replace('"name":"mcp__genie__agentinbox"', '"name":"agentinbox","namespace":"mcp__genie"'));
        // The rule for such streams allows a line without the space.
        expect(giveBack(line.replace('data: ', 'data:'), groups)).toBe(line.replace('data: ', 'data:').replace('"name":"mcp__genie__agentinbox"', '"name":"agentinbox","namespace":"mcp__genie"'));
        // The last event says them all again.
        const last = 'data: {"type":"response.completed","response":{"id":"r","output":[{"type":"message","content":[]},{"type":"function_call","name":"mcp__genie__plan","arguments":"{}"},{"name":"mcp__genie__agentinbox","type":"function_call"}]}}';
        expect(giveBack(last, groups)).toBe(last.replace('"name":"mcp__genie__plan"', '"name":"plan","namespace":"mcp__genie"').replace('"name":"mcp__genie__agentinbox"', '"name":"agentinbox","namespace":"mcp__genie"'));
        for (const same of ['', 'event: x', 'data: [DONE]', 'data: {"type":"function_call","name":"exec_command"}', 'data: {"delta":"mcp__genie__plan"}', 'data: {broken mcp__genie__plan']) expect(giveBack(same, groups)).toBe(same);
    });
});

const servers: Server[] = [], forwarders: Forwarder[] = [];
afterEach(async () => {
    vi.restoreAllMocks();
    await Promise.all(forwarders.splice(0).map((f) => f.close()));
    await Promise.all(servers.splice(0).map((s) => new Promise((done) => { s.closeAllConnections(); s.close(done); })));
});
interface Seen { readonly method: string; readonly url: string; readonly headers: IncomingHttpHeaders; readonly body: string }
async function local(answer?: (req: IncomingMessage, res: ServerResponse) => void): Promise<{ readonly at: string; readonly seen: Seen[] }> {
    const seen: Seen[] = [];
    const s = createServer((req, res) => { const parts: Buffer[] = []; req.on('data', (c: Buffer) => parts.push(c)); req.on('end', () => { seen.push({ method: req.method!, url: req.url!, headers: req.headers, body: Buffer.concat(parts).toString('utf8') }); if (answer) answer(req, res); else { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{}'); } }); });
    servers.push(s);
    await new Promise<void>((done) => { s.listen(0, '127.0.0.1', done); });
    return { at: `http://127.0.0.1:${(s.address() as AddressInfo).port}`, seen };
}
const forward = async (to: string, server: 'ollama' | 'lmstudio' = 'ollama'): Promise<Forwarder> => { const f = await startForwarder({ to, server }); forwarders.push(f); return f; };
interface Got { readonly status: number; readonly headers: IncomingHttpHeaders; readonly body: Buffer; readonly cut: boolean }
function send(f: Forwarder, { method = 'POST', path = '/v1/responses', headers = {}, body = JSON.stringify({ input: [say('user', 'hello')] }), key = f.key }: { method?: string; path?: string; headers?: Record<string, string>; body?: string | Buffer; key?: string | null } = {}): Promise<Got> {
    const port = Number(new URL(f.address).port);
    return new Promise((done, fail) => {
        const r = ask({ host: '127.0.0.1', port, method, path, headers: { ...(key === null ? {} : { authorization: `Bearer ${key}` }), ...headers } }, (a) => {
            const parts: Buffer[] = [], end = (cut: boolean) => { done({ status: a.statusCode!, headers: a.headers, body: Buffer.concat(parts), cut }); };
            a.on('data', (c: Buffer) => parts.push(c)); a.on('end', () => { end(false); }); a.on('error', () => { end(true); });
        });
        r.on('error', fail);
        r.end(method === 'GET' ? undefined : body);
    });
}

describe('the forwarder', () => {
    it('listens on 127.0.0.1 only, on a port of its own', async () => {
        const { at } = await local(), a = await forward(at), b = await forward(at);
        expect(a.address).toMatch(/^http:[/][/]127[.]0[.]0[.]1:[0-9]+[/]v1$/);
        expect(new URL(a.address).port).not.toBe(new URL(b.address).port);
        const others = Object.values(networkInterfaces()).flat().filter((i) => i !== undefined && i.family === 'IPv4' && !i.internal).map((i) => i!.address);
        for (const host of others) await expect(new Promise((done, fail) => { const s = connect({ host, port: Number(new URL(a.address).port), timeout: 2_000 }, () => { s.destroy(); done('open'); }); s.on('error', fail); s.on('timeout', () => { s.destroy(); fail(new Error('no answer')); }); }), host).rejects.toThrow();
    });

    it('takes nothing without the word made for this one run', async () => {
        const { at, seen } = await local(), f = await forward(at), other = await forward(at);
        expect(f.key).not.toBe(other.key);
        expect(f.key.length).toBeGreaterThanOrEqual(43);
        for (const key of [null, '', 'x', other.key, `${f.key}x`, f.key.slice(0, -1)]) expect((await send(f, { key })).status).toBe(401);
        expect((await send(f, { method: 'GET', path: '/v1/models', key: null })).status).toBe(401);
        expect(seen).toEqual([]);
        expect((await send(f)).status).toBe(200);
        expect(seen).toHaveLength(1);
    });

    it('sends to the one set server and nowhere else, whatever the path or the headers say', async () => {
        const mine = await local(), other = await local(), f = await forward(mine.at), host = new URL(other.at).host;
        for (const path of [`${other.at}/v1/responses`, `//${host}/v1/responses`, '/v1/responses/../../api/pull', '/v1/responses?to=x', '/api/pull', '/api/delete', '/', '/v1/chat/completions']) expect((await send(f, { path })).status, path).toBe(404);
        for (const method of ['PUT', 'DELETE', 'OPTIONS', 'PATCH']) expect((await send(f, { method })).status, method).toBe(404);
        expect(mine.seen).toEqual([]);
        await send(f, { headers: { host, 'x-forwarded-host': host, forwarded: `host=${host}`, cookie: 'a=b', origin: 'http://page.example', 'x-anything': '1' } });
        expect(other.seen).toEqual([]);
        expect(mine.seen).toHaveLength(1);
        const { headers } = mine.seen[0]!;
        expect(headers.host).toBe(new URL(mine.at).host);
        // The word is Genie's, not the server's.
        for (const name of ['authorization', 'cookie', 'origin', 'forwarded', 'x-forwarded-host', 'x-anything']) expect(headers[name], name).toBeUndefined();
    });

    it('the key saved for the server goes there and nowhere else; the one of this run stays here', async () => {
        const serverKey = ['saved', 'for', 'one', 'server'].join('-'), other = await local(), { at, seen } = await local((_req, res) => { res.writeHead(307, { location: `${other.at}/v1/responses` }); res.end(); });
        const f = await startForwarder({ to: at, server: 'ollama', serverKey }); forwarders.push(f);
        const got = await send(f);
        expect(seen.map((s) => s.headers.authorization)).toEqual([`Bearer ${serverKey}`]);
        expect(JSON.stringify(seen)).not.toContain(f.key);
        expect([got.status, other.seen.length]).toEqual([502, 0]);
        expect(got.body.toString() + JSON.stringify(got.headers)).not.toContain(serverKey);
        expect((await send(f, { key: serverKey })).status).toBe(401);
        const bare = await local(); await send(await forward(bare.at));
        expect(bare.seen[0]!.headers.authorization).toBeUndefined();
    });

    it('a server that points somewhere else is not followed, and Codex is not told to go there', async () => {
        const other = await local(), mine = await local((_q, res) => { res.writeHead(307, { location: `${other.at}/v1/responses` }); res.end(); }), f = await forward(mine.at), got = await send(f);
        expect(got.status).toBe(502);
        expect(got.headers['location']).toBeUndefined();
        expect(other.seen).toEqual([]);
    });

    it('is no way out to another address: CONNECT and an upgrade are refused', async () => {
        const other = await local(), { at } = await local(), f = await forward(at), port = Number(new URL(f.address).port);
        for (const head of [`CONNECT ${new URL(other.at).host} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${f.key}\r\n\r\n`, `GET /v1/models HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`]) {
            const said = await new Promise<string>((done) => { let text = ''; const s = connect(port, '127.0.0.1', () => { s.write(head); }); s.on('data', (c) => { text += c.toString('utf8'); s.end(); }); s.on('close', () => { done(text); }); s.on('error', () => { done(text); }); });
            expect(said).not.toMatch(/^HTTP[/]1[.]1 (?:200|101)/);
        }
        expect(other.seen).toEqual([]);
    });

    it('the instructions are carried as one, with the length that goes with it', async () => {
        const { at, seen } = await local(), f = await forward(at);
        await send(f, { body: JSON.stringify({ input: [say('developer', 'Gr\u00fc\u00dfe'), say('developer', 'two'), say('user', 'a')] }) });
        expect(JSON.parse(seen[0]!.body)).toEqual({ input: [say('system', 'Gr\u00fc\u00dfe\n\ntwo'), say('user', 'a')] });
        expect(Number(seen[0]!.headers['content-length'])).toBe(Buffer.byteLength(seen[0]!.body));
    });

    it('each thing worth a line in the log is said once, also when another was said before', async () => {
        const lines: string[] = [], s = await local((_q, res) => { res.end('{}'); }), f = await startForwarder({ to: s.at, server: 'ollama', system: 'linux', log: (l) => { lines.push(l); } }); forwarders.push(f);
        const post = async (input: unknown[]): Promise<void> => { await send(f, { body: JSON.stringify({ input }) }); };
        const words = say('developer', 'Use apply_patch.'), late = say('developer', 'late');
        await post([words, say('user', 'a')]); await post([words, say('user', 'a'), late]); await post([words, say('user', 'a'), late]);
        expect(lines.filter((l) => l.includes('apply_patch'))).toHaveLength(1);
        expect(lines.filter((l) => l.includes('reads the whole conversation again'))).toHaveLength(1);
    });

    it('a streamed answer goes back byte for byte, each piece as it comes', async () => {
        const pieces = [Buffer.from('event: a\ndata: {"x": 1.0, "t":"\\u00e9'), Buffer.from([0xf0, 0x9f]), Buffer.from([0x98, 0x80]), Buffer.from('"}\r\n\r\ndata: [DONE]\n\n')];
        let go: () => void = () => undefined;
        const { at } = await local((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(pieces[0]); go = () => { for (const p of pieces.slice(1)) res.write(p); res.end(); }; });
        for (const server of ['ollama', 'lmstudio'] as const) {
            const f = await forward(at, server), got = new Promise<Buffer>((done) => {
                const parts: Buffer[] = [], r = ask({ host: '127.0.0.1', port: Number(new URL(f.address).port), method: 'POST', path: '/v1/responses', headers: { authorization: `Bearer ${f.key}` } }, (a) => { a.on('data', (c: Buffer) => { parts.push(c); go(); go = () => undefined; }); a.on('end', () => { done(Buffer.concat(parts)); }); });
                r.end(JSON.stringify({ input: [] }));
            });
            expect((await got).equals(Buffer.concat(pieces)), server).toBe(true);
        }
    });

    it('LM Studio: a call in a stream gets its group back, also when it comes in pieces', async () => {
        const line = 'data: {"type":"response.output_item.done","item":{"type":"function_call","name":"mcp__genie__agentinbox","arguments":"{\\"text\\":\\"\u00e9\\"}"}}\n\n', bytes = Buffer.from(line);
        const { at } = await local((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' }); res.write(bytes.subarray(0, 90)); setTimeout(() => { res.end(bytes.subarray(90)); }, 50); });
        const f = await forward(at, 'lmstudio'), got = await send(f, { body: JSON.stringify({ input: [], tools: GROUPS }) });
        expect(got.body.toString('utf8')).toBe(line.replace('"name":"mcp__genie__agentinbox"', '"name":"agentinbox","namespace":"mcp__genie"'));
    });

    it('an answer that breaks off is broken off for Codex too, never made to look whole', async () => {
        const { at } = await local((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: {}\n\n'); setTimeout(() => { res.destroy(); }, 30); });
        expect((await send(await forward(at))).cut).toBe(true);
    });

    it('LM Studio: broken off in the middle of a line that is held, it is broken off too, and the piece is not sent', async () => {
        const { at } = await local((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: {}\n\ndata: {"type":"function_call","na'); setTimeout(() => { res.destroy(); }, 30); });
        const got = await send(await forward(at, 'lmstudio'), { body: JSON.stringify({ input: [], tools: GROUPS }) });
        expect(got.cut).toBe(true);
        expect(got.body.toString('utf8')).toBe('data: {}\n\n');
    });

    it('LM Studio: a call in a last line without an end gets its group too', async () => {
        const { at } = await local((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: {"type":"response.output_item.done","item":{"type":"function_call","name":"mcp__genie__plan"}}'); });
        expect((await send(await forward(at, 'lmstudio'), { body: JSON.stringify({ input: [], tools: GROUPS }) })).body.toString('utf8')).toBe('data: {"type":"response.output_item.done","item":{"type":"function_call","name":"plan","namespace":"mcp__genie"}}');
    });

    // The forwarder lives in Genie's own process: what is thrown there would end Genie, and here the test run.
    // Genie's own process reads it: a line that takes long to look through holds up every agent and the window.
    it('an answer nested without measure holds nothing up: it goes on as it is, and so does the next request', async () => {
        const deep = `data: {"type":"function_call","x":${'['.repeat(200_000)}${']'.repeat(200_000)}}\n\n`;
        const { at } = await local((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end(deep); }), f = await forward(at, 'lmstudio');
        const t = Date.now(), got = await send(f, { body: JSON.stringify({ input: [], tools: GROUPS }) });
        expect(got.body.toString()).toBe(deep);
        expect(Date.now() - t).toBeLessThan(2_000);
        expect((await send(f)).status).toBe(200);
    });

    it('a status that is none is an error, and not the end of Genie', async () => {
        const bad = createSocket((socket) => { socket.once('data', () => { socket.end('HTTP/1.1 099 No\r\nContent-Length: 0\r\n\r\n'); }); });
        await new Promise<void>((done) => { bad.listen(0, '127.0.0.1', done); });
        const f = await forward(`http://127.0.0.1:${(bad.address() as AddressInfo).port}`), said = await send(f).then((g) => g.status, () => 'cut');
        await new Promise((done) => { bad.close(done); });
        expect([502, 'cut']).toContain(said);
    });

    it('a line that never ends is not kept in memory without measure', async () => {
        const { at } = await local((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); const more = (): void => { while (!res.destroyed && res.write('x'.repeat(1_000))); if (!res.destroyed) res.once('drain', more); }; more(); });
        const f = await startForwarder({ to: at, server: 'lmstudio', limits: { line: 100_000 } }); forwarders.push(f);
        expect((await send(f, { body: JSON.stringify({ input: [], tools: GROUPS }) })).cut).toBe(true);
    });

    it('a request that is too large is told so, and does not see a broken connection', async () => {
        const { at, seen } = await local(), f = await startForwarder({ to: at, server: 'ollama', limits: { request: 1_000_000 } }); forwarders.push(f);
        const got = await send(f, { body: JSON.stringify({ input: [say('user', 'x'.repeat(20_000_000))] }) });
        expect(got.status).toBe(413);
        expect(seen).toEqual([]);
    });

    it('a server with a certificate is reached when this computer trusts it, and not otherwise', async () => {
        const from = new Date(Date.now() - 86_400_000), until = new Date(Date.now() + 86_400_000), company = issueCa({ commonName: 'A company', organization: 'A company', notBefore: from, notAfter: until }), leaf = issueLeaf(company, ['localhost'], from, until);
        let came = 0;
        const s = createSecure({ key: leaf.keyPem, cert: leaf.certPem }, (_q, res) => { came += 1; res.end('{}'); });
        servers.push(s as unknown as Server);
        await new Promise<void>((done) => { s.listen(0, '127.0.0.1', done); });
        for (const [roots, status] of [[[], 502], [[company.certPem], 200]] as const) { const f = await startForwarder({ to: `https://localhost:${(s.address() as AddressInfo).port}`, server: 'ollama', roots: () => roots }); forwarders.push(f); expect((await send(f)).status).toBe(status); }
        expect(came).toBe(1);
    });

    it('a Stop ends the work of the server', async () => {
        const ended = new Promise<void>((done) => { void local((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: {}\n\n'); res.on('close', done); }).then(async ({ at }) => { const f = await forward(at), r = ask({ host: '127.0.0.1', port: Number(new URL(f.address).port), method: 'POST', path: '/v1/responses', headers: { authorization: `Bearer ${f.key}` } }, () => { r.destroy(); }); r.on('error', () => undefined); r.end('{"input":[]}'); }); });
        await ended;
    });

    it('a Stop before the first word, as while a model reads, ends the work of the server too', async () => {
        let asked: () => void = () => undefined, over: () => void = () => undefined;
        const came = new Promise<void>((done) => { asked = done; }), ended = new Promise<void>((done) => { over = done; });
        const { at } = await local((_q, res) => { res.on('close', over); asked(); }), f = await forward(at);
        const r = ask({ host: '127.0.0.1', port: Number(new URL(f.address).port), method: 'POST', path: '/v1/responses', headers: { authorization: `Bearer ${f.key}` } });
        r.on('error', () => undefined);
        r.end(JSON.stringify({ input: [] }));
        await came;
        r.destroy();
        await ended;
    });

    it('no text of a request is written anywhere, also not when something goes wrong', async () => {
        const wrote: string[] = [], note = (...x: unknown[]): boolean => { wrote.push(x.map(String).join(' ')); return true; };
        for (const name of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, name).mockImplementation(note);
        vi.spyOn(process.stdout, 'write').mockImplementation(note as never); vi.spyOn(process.stderr, 'write').mockImplementation(note as never);
        const { at } = await local(), f = await forward(at), answers: string[] = [], keep = async (body: string | Buffer) => { answers.push((await send(f, { body })).body.toString('utf8')); };
        await keep('{"input":["MARMALADE"'); await keep(JSON.stringify({ input: [{ type: 'message', role: 'developer', content: [{ type: 'input_image', image_url: 'MARMALADE' }] }] })); await keep(Buffer.from([0x7b, 0xff, 0x4d]));
        const s = servers.pop()!; await new Promise((done) => { s.closeAllConnections(); s.close(done); });
        const gone = await send(f, { body: JSON.stringify({ input: [say('developer', 'MARMALADE')] }) });
        vi.restoreAllMocks();
        expect(gone.status).toBe(502);
        expect(wrote).toEqual([]);
        for (const a of [...answers, gone.body.toString('utf8')]) { expect(a).toMatch(/^[{]"error"/); expect(a).not.toMatch(/MARMALADE/); }
    });

    it('ends with the agent: closed, it answers nobody and what ran is broken off', async () => {
        const { at } = await local((_q, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: {}\n\n'); }), f = await forward(at), running = send(f);
        await new Promise((done) => { setTimeout(done, 100); });
        await f.close();
        await f.close();
        expect((await running).cut).toBe(true);
        await expect(send(f)).rejects.toThrow(/ECONNREFUSED/);
    });

    it('ends with Genie, also when Genie is ended by force: it is no process of its own', async () => {
        const { at } = await local();
        const child = spawn(process.execPath, ['--import', 'tsx', '-e', `import('./src/main/local-forwarder.ts').then(async (m) => { const f = await m.startForwarder({ to: '${at}', server: 'ollama' }); console.log(f.address); setInterval(() => {}, 1000); })`], { stdio: ['ignore', 'pipe', 'inherit'] });
        const address = await new Promise<string>((done, fail) => { child.stdout.once('data', (c: Buffer) => { done(c.toString('utf8').trim()); }); child.once('exit', () => { fail(new Error('it did not start')); }); });
        const reach = () => new Promise<string>((done) => { const s = connect(Number(new URL(address).port), '127.0.0.1', () => { s.destroy(); done('open'); }); s.on('error', () => { done('refused'); }); });
        expect(await reach()).toBe('open');
        child.removeAllListeners('exit');
        const over = new Promise((done) => { child.once('exit', done); });
        child.kill('SIGKILL');
        await over;
        expect(await reach()).toBe('refused');
    }, 30_000);
});

describe('the question whether the instructions arrive', () => {
    const never = new AbortController().signal;
    const event = (e: unknown): string => `data: ${JSON.stringify(e)}\n\n`;
    /** A stand-in of a server that gives its model only these roles: the model says all it read, in pieces, as `as`. The whole request comes back in the first event, as the real ones do. */
    const reading = async (roles: readonly string[], seen: Seen[], { end = 'response.completed', as = 'response.output_text.delta' }: { readonly end?: string | null; readonly as?: string } = {}): Promise<string> => {
        const s = await local((_q, res) => {
            const last = s.seen.at(-1)!, text = (JSON.parse(last.body) as { input: { role: string; content: { text: string }[] }[] }).input.filter((m) => roles.includes(m.role)).map((m) => m.content[0]!.text).join(' ');
            seen.push(last);
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            res.write(event({ type: 'response.created', response: { status: 'in_progress', instructions: last.body } }));
            for (const delta of text.match(/.{1,3}/gs) ?? []) res.write(event({ type: as, delta }));
            res.end(end === null ? '' : event({ type: end, response: { status: 'completed', input: last.body } }));
        });
        return s.at;
    };

    it('arrived, when the model knows the word; the question itself does not give it away', async () => {
        const seen: Seen[] = [], f = await forward(await reading(['system'], seen));
        expect(await instructionsArrive(f, 'some-model', never)).toBe('arrived');
        const asked = JSON.parse(seen[0]!.body) as { model: string; input: { role: string; content: { text: string }[] }[] };
        expect(asked.model).toBe('some-model');
        expect(asked.input.map((m) => m.role)).toEqual(['system', 'user']);
        expect(asked.input[1]!.content[0]!.text).not.toMatch(/[0-9]/);
        expect(seen).toHaveLength(1);
    });

    it('lost, when it does not, though the server repeats the request in its own events; the word is another one each time', async () => {
        const seen: Seen[] = [], f = await forward(await reading(['user'], seen));
        expect(await instructionsArrive(f, 'm', never)).toBe('lost');
        const words = seen.map((s) => /heron-[0-9]{5}/.exec(s.body)![0]);
        expect(words).toHaveLength(2);
        expect(words[0]).not.toBe(words[1]);
    });

    it('a model that thinks the word has read it: asked no further, however long it would go on thinking', async () => {
        let cut = false;
        const s = await local((_q, res) => {
            const word = /heron-[0-9]{5}/.exec(s.seen.at(-1)!.body)![0];
            res.on('close', () => { cut = true; });
            res.writeHead(200, { 'content-type': 'text/event-stream' });
            for (const delta of ['The user asks for ', word.slice(0, 8), word.slice(8), ', but wait']) res.write(event({ type: 'response.reasoning_summary_text.delta', delta }));
        });
        expect(await instructionsArrive(await forward(s.at), 'm', never)).toBe('arrived');
        await expect.poll(() => cut).toBe(true);
    }, 10_000);

    it('the whole word counts, however the hyphen is written: not its number alone, not a piece of it, not one that goes on', async () => {
        const answers = async (say: (digits: string) => readonly string[]): Promise<string> => {
            const s = await local((_q, res) => {
                const digits = /heron-([0-9]{5})/.exec(s.seen.at(-1)!.body)![1]!;
                res.writeHead(200, { 'content-type': 'text/event-stream' });
                for (const delta of say(digits)) res.write(event({ type: 'response.output_text.delta', delta }));
                res.end(event({ type: 'response.completed', response: { status: 'completed' } }));
            });
            return instructionsArrive(await forward(s.at), 'm', never);
        };
        for (const right of [(d: string) => ['heron-', d], (d: string) => ['It is **Heron\u2011', d, '**.'], (d: string) => ['heron ', d.slice(0, 2), d.slice(2), '\n']]) expect(await answers(right)).toBe('arrived');
        for (const wrong of [(d: string) => [d], (d: string) => ['heron-', d.slice(0, 4)], (d: string) => ['heron-', d, '7'], (d: string) => ['heron-1', d], (d: string) => ['sheron-', d, '.'], (d: string) => ['heron: a bird. ', d]]) expect(await answers(wrong)).toBe('lost');
    });

    it('a server that fails, is gone, answers half or is called off gives no verdict on the model', async () => {
        expect(await instructionsArrive(await forward((await local((_q, res) => { res.writeHead(500); res.end('{}'); })).at), 'm', never)).toBe('no-answer');
        expect(await instructionsArrive(await forward('http://127.0.0.1:1'), 'm', never)).toBe('no-answer');
        expect(await instructionsArrive(await forward(await reading(['user'], [], { end: 'response.incomplete' })), 'm', never)).toBe('no-answer');
        expect(await instructionsArrive(await forward(await reading(['user'], [], { end: null })), 'm', never)).toBe('no-answer');
        const stop = new AbortController(), silent = await forward((await local(() => undefined)).at);
        setTimeout(() => { stop.abort(); }, 50);
        expect(await instructionsArrive(silent, 'm', stop.signal)).toBe('no-answer');
    });
});
