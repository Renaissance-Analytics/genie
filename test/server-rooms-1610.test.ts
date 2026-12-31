import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KeychainRead, KeychainResult, SecretName } from '../src/main/keychain.js';
import { ModelServers, type SavedServer, type ServerFields } from '../src/main/model-servers.js';
import { ModelServersHost } from '../src/main/model-servers-host.js';
import { ownNameOf } from '../src/main/ollama-room.js';
import { ServerRooms } from '../src/main/server-rooms.js';

/* Tynn #1610: the room an agent gets on a server the person added, whichever of the two programs it is. */

const MODEL = 'maker/one:4b', KEY = ['made', 'up', 'for', 'a', 'test', 'only'].join('-'), SET = 65_536;
let folder: string, secrets: Map<string, string>, locked: boolean, servers: ModelServers, fakes: Fake[];
const keychain = {
    get: (name: SecretName): Promise<KeychainRead> => Promise.resolve(locked ? { kind: 'unavailable', reason: 'locked' } : secrets.has(name) ? { kind: 'value', value: secrets.get(name)! } : { kind: 'missing' }),
    set: (name: SecretName, value: string): Promise<KeychainResult> => { secrets.set(name, value); return Promise.resolve({ ok: true }); },
    delete: (name: SecretName): Promise<KeychainResult> => { secrets.delete(name); return Promise.resolve({ ok: true }); },
};

/** Both programs as far as they are asked here. A model answers with the secret word when it was told one. */
class Fake {
    names = new Map<string, { parent: string; context: number }>([[MODEL, { parent: '', context: 4_096 }]]);
    loaded: { id: string; context: number }[] = [];
    asked: { what: string; model: string; auth: string | undefined }[] = [];
    max = 262_144; deaf = false;
    /** These get no answer. */
    hang: RegExp | null = null;
    ttl: number | undefined;
    server!: Server; address = '';
    constructor(private readonly kind: 'ollama' | 'lmstudio') {}
    async start(): Promise<this> {
        this.server = createServer((req, res) => {
            let body = '';
            req.on('data', (c: Buffer) => { body += c.toString(); });
            req.on('end', () => {
                const b = (body === '' ? {} : JSON.parse(body)) as { model?: string; from?: string; parameters?: { num_ctx: number }; context_length?: number; ttl_seconds?: number; input?: unknown };
                const say = (it: unknown, status = 200): void => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(it)); }, call = `${req.method} ${req.url}`;
                this.asked.push({ what: call, model: b.model ?? '', auth: req.headers.authorization });
                if (this.hang?.test(call)) return;
                if (call === 'POST /v1/responses') { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end([{ type: 'response.output_text.delta', delta: this.deaf ? 'I do not know.' : /heron-[0-9]+/.exec(JSON.stringify(b.input))?.[0] ?? '' }, { type: 'response.completed' }].map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')); return; }
                if (this.kind === 'lmstudio') {
                    if (call === 'GET /api/v1/models') say({ models: [{ key: MODEL, type: 'llm', size_bytes: 5_000, max_context_length: this.max, loaded_instances: this.loaded.map((c) => ({ id: c.id, config: { context_length: c.context } })) }] });
                    else if (call === 'POST /api/v1/models/load') { this.ttl = b.ttl_seconds; this.loaded.push({ id: this.loaded.length === 0 ? MODEL : `${MODEL}:${this.loaded.length + 1}`, context: b.context_length! }); say({ status: 'loaded' }); }
                    else say({ error: 'Unexpected endpoint' });
                    return;
                }
                if (call === 'GET /api/tags') say({ models: [...this.names].map(([name, m]) => ({ name, digest: `d-${m.context}`, details: { parent_model: m.parent } })) });
                else if (call === 'GET /api/version') say({ version: '0.40.26' });
                else if (call === 'POST /api/show') say({ capabilities: ['tools'], model_info: { 'general.architecture': 'x', 'x.context_length': this.max } });
                else if (call === 'GET /api/ps') say({ models: this.loaded.map((c) => ({ name: c.id, context_length: c.context })) });
                else if (call === 'POST /api/create') { this.names.set(b.model!, { parent: b.from!, context: b.parameters!.num_ctx }); say({ status: 'success' }); }
                else if (call === 'POST /api/generate') { this.loaded = [{ id: b.model!, context: Math.min(this.names.get(b.model!)!.context, this.max) }]; say({ done: true }); }
                else if (call === 'DELETE /api/delete') say({}, this.names.delete(b.model!) ? 200 : 404);
                else say({}, 404);
            });
        });
        await new Promise<void>((done) => { this.server.listen(0, '127.0.0.1', done); });
        this.address = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
        fakes.push(this);
        return this;
    }
    stop(): Promise<void> { return new Promise((done) => { this.server.closeAllConnections(); this.server.close(() => { done(); }); }); }
    did(what: string): string[] { return this.asked.filter((a) => a.what.includes(what)).map((a) => a.model); }
}

const rooms = (system: NodeJS.Platform = 'linux'): ServerRooms => new ServerRooms({ servers, folder: join(folder, 'names'), system });
const saved = async (fake: Fake, more: Partial<ServerFields> = {}): Promise<SavedServer> => { const r = await servers.add({ name: 'Studio machine', address: fake.address, ...more }); if (!r.ok) throw new Error(r.reason); return r.server; };
const never = new AbortController().signal, check = (r: ServerRooms, id: string, second = false) => r.check(id, MODEL, { second, signal: never });
beforeEach(() => { fakes = []; folder = mkdtempSync(join(tmpdir(), 'rooms-')); secrets = new Map(); locked = false; servers = new ModelServers({ file: join(folder, 'model-servers.json'), secrets: keychain, backend: 'os' }); });
afterEach(async () => { await Promise.all(fakes.map((f) => f.stop())); rmSync(folder, { recursive: true, force: true }); });

describe('"Load and check"', () => {
    it('Ollama: loaded with the room that was set, under Genie\'s name for this server, and its instructions arrive', async () => {
        const fake = await new Fake('ollama').start(), one = await saved(fake), name = ownNameOf(MODEL, SET, one.id);
        expect(await check(rooms(), one.id)).toMatchObject({ ok: true, server: 'ollama', name, context: SET, asked: SET, maxContext: 262_144, instructions: 'arrived' });
        expect(new Set(fake.did('responses'))).toEqual(new Set([name]));
    });

    it('LM Studio: the same, under the name it is loaded with', async () => {
        const fake = await new Fake('lmstudio').start(), one = await saved(fake);
        fake.loaded = [{ id: 'theirs', context: 131_072 }];
        expect(await check(rooms(), one.id)).toMatchObject({ ok: true, server: 'lmstudio', name: 'theirs', context: 131_072, asked: SET, maxContext: 262_144, instructions: 'arrived' });
        expect(fake.did('responses')).toEqual(['theirs']);
    });

    it.each(['ollama', 'lmstudio'] as const)('%s: a model that holds less is loaded with what it holds, and both numbers are said', async (kind) => {
        const fake = await new Fake(kind).start(), one = await saved(fake); fake.max = 32_768;
        expect(await check(rooms(), one.id)).toMatchObject({ ok: true, context: 32_768, asked: SET, maxContext: 32_768 });
    });

    it('where the agent works on a system without measured words, the check says what a model may do there', async () => {
        const one = await saved(await new Fake('ollama').start());
        expect(await check(rooms('darwin'), one.id)).toMatchObject({ ok: true, changesUntried: expect.stringContaining('when it did not') as string });
        expect(await check(rooms('linux'), one.id)).not.toHaveProperty('changesUntried');
    });

    it('instructions that do not arrive are said', async () => {
        const fake = await new Fake('ollama').start(), one = await saved(fake); fake.deaf = true;
        expect(await check(rooms(), one.id)).toMatchObject({ ok: true, instructions: 'lost' });
    });

    it('a second copy only when the person pressed on', async () => {
        const fake = await new Fake('lmstudio').start(), one = await saved(fake), r = rooms(); fake.loaded = [{ id: 'small', context: 8_192 }];
        expect(await check(r, one.id)).toMatchObject({ ok: false, why: 'second', have: 8_192, want: SET });
        expect(fake.did('load')).toEqual([]);
        expect(await check(r, one.id, true)).toMatchObject({ ok: true, name: `${MODEL}:2` });
    });

    it('its key goes with every request; one that cannot be read stops it before the first', async () => {
        for (const kind of ['ollama', 'lmstudio'] as const) {
            const fake = await new Fake(kind).start(), one = await saved(fake, { name: kind, key: KEY }), r = rooms();
            expect((await check(r, one.id)).ok).toBe(true);
            expect(new Set(fake.asked.map((a) => a.auth)), kind).toEqual(new Set([`Bearer ${KEY}`]));
            fake.asked = []; locked = true;
            expect(await check(r, one.id)).toMatchObject({ ok: false, why: 'key', reason: expect.stringContaining('keychain') });
            expect(fake.asked).toEqual([]);
            locked = false;
        }
    });

    it('a server that does not answer, and one that was removed', async () => {
        const fake = await new Fake('ollama').start(), one = await saved(fake), r = rooms();
        await fake.stop();
        expect(await check(r, one.id)).toMatchObject({ ok: false, why: 'server', what: expect.stringContaining('nothing answers'), cure: expect.any(String) });
        await r.remove(one.id);
        expect(await check(r, one.id)).toEqual({ ok: false, why: 'removed' });
    });
});

describe('before a turn', () => {
    it.each(['ollama', 'lmstudio'] as const)('%s: the name to send to, and no question to the model', async (kind) => {
        const fake = await new Fake(kind).start(), one = await saved(fake);
        expect(await rooms().beforeTurn(one.id, MODEL)).toMatchObject({ ok: true, server: kind, context: SET });
        expect(fake.did('responses')).toEqual([]);
    });

    it('another number was typed: a name with it, and the one of before goes once no turn runs on it', async () => {
        const fake = await new Fake('ollama').start(), one = await saved(fake), r = rooms(), old = ownNameOf(MODEL, SET, one.id), now = ownNameOf(MODEL, 32_768, one.id);
        const running = await r.beforeTurn(one.id, MODEL);
        expect((await r.change(one.id, { context: 32_768 })).ok).toBe(true);
        expect(await r.beforeTurn(one.id, MODEL)).toMatchObject({ ok: true, name: now, context: 32_768 });
        expect([...fake.names.keys()]).toEqual([MODEL, old, now]);
        if (running.ok) { running.end(); running.end(); }
        await r.tidy();
        expect([...fake.names.keys()]).toEqual([MODEL, now]);
    });
});

/** A turn that is over. */
const turn = async (r: ServerRooms, id: string): Promise<void> => { const there = await r.beforeTurn(id, MODEL); if (!there.ok) throw new Error('no room'); there.end(); };

describe('changing and removing a server', () => {
    it('Genie\'s names go with it, and nothing of it is left here', async () => {
        const fake = await new Fake('ollama').start(), one = await saved(fake), r = rooms();
        await turn(r, one.id);
        expect(await r.remove(one.id)).toEqual({ ok: true, left: 0 });
        expect([...fake.names.keys()]).toEqual([MODEL]);
        expect(servers.all).toEqual([]);
        expect(readdirSync(join(folder, 'names'))).toEqual([]);
    });

    it('not while a turn runs on it', async () => {
        const fake = await new Fake('ollama').start(), one = await saved(fake), r = rooms(), there = await r.beforeTurn(one.id, MODEL);
        if (!there.ok) throw new Error('no room');
        for (const said of [await r.remove(one.id), await r.change(one.id, { address: 'http://192.168.1.21:11434' })]) expect(said).toMatchObject({ ok: false, reason: expect.stringMatching(/works on/) });
        expect(servers.all).toEqual([one]);
        expect((await r.change(one.id, { name: 'Other name' })).ok).toBe(true);
        there.end();
        expect(await r.remove(one.id)).toEqual({ ok: true, left: 0 });
    });

    it('it is not reached: it is removed all the same, and how many names stay there is said', async () => {
        const fake = await new Fake('ollama').start(), one = await saved(fake), r = rooms();
        await turn(r, one.id); await fake.stop();
        expect(await r.remove(one.id)).toEqual({ ok: true, left: 1 });
        expect(servers.all).toEqual([]);
    });

    it('its key cannot be taken away: the server stays, with its names', async () => {
        const fake = await new Fake('ollama').start(), one = await saved(fake, { key: KEY }), r = rooms();
        await turn(r, one.id); locked = true;
        const refuse = keychain.delete; keychain.delete = () => Promise.resolve({ ok: false, reason: 'locked' });
        try { expect(await r.remove(one.id)).toMatchObject({ ok: false }); } finally { keychain.delete = refuse; }
        expect(servers.all).toEqual([one]);
        expect(fake.names.size).toBe(2);
    });

    it('another address: the names at the one of before go, and the next turn makes one at the new', async () => {
        const a = await new Fake('ollama').start(), b = await new Fake('ollama').start(), one = await saved(a), r = rooms();
        await turn(r, one.id);
        expect((await r.change(one.id, { address: b.address })).ok).toBe(true);
        expect([...a.names.keys()]).toEqual([MODEL]);
        expect(await r.beforeTurn(one.id, MODEL)).toMatchObject({ ok: true });
        expect(b.names.size).toBe(2);
        expect(a.did('generate')).toHaveLength(1);
    });
});

describe('called off while it loads', () => {
    it.each(['ollama', 'lmstudio'] as const)('%s: the load is let go at once, and the model is asked nothing', async (kind) => {
        const fake = await new Fake(kind).start(), one = await saved(fake), off = new AbortController(); fake.hang = /generate|models[/]load/;
        const going = rooms().check(one.id, MODEL, { second: false, signal: off.signal });
        await expect.poll(() => fake.asked.filter((a) => fake.hang!.test(a.what)).length).toBe(1);
        off.abort();
        expect((await going).ok).toBe(false);
        expect(fake.did('responses')).toEqual([]);
    });
});

describe('saving while a load holds the server', () => {
    /** A real load that gets no answer, as one that takes twenty minutes. */
    const loading = async (more: Partial<ServerFields> = {}) => {
        const a = await new Fake('ollama').start(), b = await new Fake('ollama').start(), one = await saved(a, more), r = rooms(), host = new ModelServersHost({ servers, rooms: r });
        await turn(r, one.id); a.loaded = []; a.asked = []; a.hang = /generate/;
        return { a, b, one, r, host, load: async (what: () => unknown): Promise<void> => { void what(); await expect.poll(() => a.did('generate').length).toBe(1); } };
    };
    const soon = <T>(it: Promise<T>): Promise<T | 'it waits'> => Promise.race([it, new Promise<'it waits'>((done) => { setTimeout(() => { done('it waits'); }, 2_000); })]);

    it.each([['the room', () => ({ context: 32_768 })], ['the key', () => ({ key: KEY })], ['the address', (b: Fake) => ({ address: b.address })]] as const)('"Load and check" is under way and %s changes: it is saved at once, and the check ends', async (_what, typed) => {
        const { b, one, host, load } = await loading();
        await load(() => host.act({ kind: 'check', id: one.id, model: MODEL, second: false }));
        expect(await soon(host.save(typed(b), one.id))).toMatchObject({ ok: true });
        await expect.poll(() => host.list().servers[0]!.checking).toBeNull();
        expect(host.list().servers[0]!.checked).toEqual({});
    });

    it('its name or the number of agents changes: saved at once, and the check goes on', async () => {
        const { one, host, load } = await loading();
        await load(() => host.act({ kind: 'check', id: one.id, model: MODEL, second: false }));
        expect(await soon(host.save({ name: 'Other name', atOnce: 2, address: one.address }, one.id))).toMatchObject({ ok: true, server: { name: 'Other name', atOnce: 2 } });
        await new Promise((done) => { setTimeout(done, 50); });
        expect(host.list().servers[0]!.checking).toMatchObject({ model: MODEL });
    });

    it('what was typed is refused: the check goes on, and the names there stay', async () => {
        const { a, b, one, host, load } = await loading({ key: KEY });
        await load(() => host.act({ kind: 'check', id: one.id, model: MODEL, second: false }));
        expect(await soon(host.save({ address: b.address }, one.id))).toMatchObject({ ok: false, needsKey: true });
        expect(await soon(host.save({ address: b.address, key: '', context: 0 }, one.id))).toMatchObject({ ok: false, reason: expect.stringContaining('whole number') });
        await new Promise((done) => { setTimeout(done, 50); });
        expect(host.list().servers[0]!.checking).toMatchObject({ model: MODEL });
        expect(a.names.size).toBe(2);
    });

    it('a refused address takes no name away, also when nothing is under way', async () => {
        const a = await new Fake('ollama').start(), b = await new Fake('ollama').start(), one = await saved(a, { key: KEY }), r = rooms();
        await turn(r, one.id);
        expect(await r.change(one.id, { address: b.address })).toMatchObject({ ok: false, needsKey: true });
        expect(a.names.size).toBe(2);
    });

    it('the server is removed: the check ends and it is gone; while the turn of an agent waits behind the check it stays, and the check goes on', async () => {
        const { one, r, host, load } = await loading();
        await load(() => host.act({ kind: 'check', id: one.id, model: MODEL, second: false }));
        const turns = r.beforeTurn(one.id, MODEL);
        expect(await soon(host.act({ kind: 'remove', id: one.id }))).toMatchObject({ ok: false, reason: expect.stringContaining('works on') });
        await new Promise((done) => { setTimeout(done, 50); });
        expect(host.list().servers[0]!.checking).toMatchObject({ model: MODEL });
        await host.act({ kind: 'stop', id: one.id }); fakes[0]!.hang = null;
        const there = await turns; if (!there.ok) throw new Error('no room'); there.end();
        fakes[0]!.loaded = []; fakes[0]!.asked = []; fakes[0]!.hang = /generate/;
        await load(() => host.act({ kind: 'check', id: one.id, model: MODEL, second: false }));
        expect(await soon(host.act({ kind: 'remove', id: one.id }))).toEqual({ ok: true, left: 0 });
        expect(host.list()).toEqual({ servers: [] });
    });

    it('it is the turn of an agent that loads: another address and removing it are refused at once', async () => {
        const { b, one, r, load } = await loading();
        await load(() => r.beforeTurn(one.id, MODEL));
        for (const said of [await soon(r.change(one.id, { address: b.address })), await soon(r.remove(one.id))]) expect(said).toMatchObject({ ok: false, reason: expect.stringContaining('works on') });
        expect(servers.all).toEqual([one]);
    });
});

it('the time a copy stays in LM Studio without work is the one the person typed for that server', async () => {
    const fake = await new Fake('lmstudio').start(), one = await saved(fake, { unloadAfterMs: 600_000 });
    await rooms().beforeTurn(one.id, MODEL);
    expect(fake.ttl).toBe(600);
});
