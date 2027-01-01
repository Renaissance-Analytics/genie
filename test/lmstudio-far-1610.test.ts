import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FarLmStudio } from '../src/main/lmstudio-far.js';

/* Tynn #1610: a model of an LM Studio on another computer. The stand-in does what the real one was measured to do on 2026-12-30: a load takes no name, a second one makes "model:2", and what does not fit is refused at once with the memory it would need. */

const MODEL = 'maker/one', OTHER = 'maker/two', WANT = 65_536, KEY = ['made', 'up', 'key'].join('-');
interface Loaded { id: string; context: number }
let models: Map<string, Loaded[]>, asked: { what: string; body: Record<string, unknown> | null; auth: string | undefined }[], most: number, wrong: boolean, down: boolean, old: boolean, server: Server, address: string;
const loads = (): unknown[] => asked.filter((a) => a.what === 'POST /api/v1/models/load').map((a) => a.body);
const far = (key?: string): FarLmStudio => new FarLmStudio({ address, ...(key === undefined ? {} : { key }) });
beforeEach(async () => {
    models = new Map([[MODEL, []], [OTHER, []]]); asked = []; most = Infinity; wrong = false; down = false; old = false;
    server = createServer((req, res) => {
        let text = '';
        req.on('data', (c: Buffer) => { text += c.toString(); });
        req.on('end', () => {
            const body = text === '' ? null : JSON.parse(text) as Record<string, unknown>, say = (status: number, it: unknown): void => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(it)); };
            asked.push({ what: `${req.method} ${req.url}`, body, auth: req.headers.authorization });
            if (down) { res.destroy(); return; }
            if (req.url === '/api/v1/models') { say(200, { models: [...models].map(([key, list]) => ({ key, type: 'llm', size_bytes: 5_000, loaded_instances: list.map((c) => ({ id: c.id, config: { context_length: c.context } })) })) }); return; }
            if (req.url !== '/api/v1/models/load') { say(200, { error: 'Unexpected endpoint' }); return; }
            if (old && body && 'ttl_seconds' in body) { say(400, { error: { type: 'invalid_request', message: "Unrecognized key(s) in object: 'ttl_seconds'", code: 'unrecognized_keys' } }); return; }
            const name = String(body?.['model']), list = models.get(name), context = Number(body?.['context_length']);
            if (!list) { say(404, { error: { type: 'model_not_found', message: 'Not found' } }); return; }
            if (wrong) { say(500, { error: { type: 'model_load_failed', message: 'Error: the engine ended' } }); return; }
            if (context > most) { say(500, { error: { type: 'model_load_failed', message: 'Model loading was stopped due to insufficient system resources. Under the current settings, this model requires approximately 24.50 GB of memory, and' } }); return; }
            const id = list.length === 0 ? name : `${name}:${list.length + 1}`;
            list.push({ id, context });
            say(200, { type: 'llm', instance_id: id, status: 'loaded' });
        });
    });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(async () => { expect(asked.filter((a) => a.what.includes('unload')), 'nothing is ever unloaded there').toEqual([]); await new Promise((done) => { server.closeAllConnections(); server.close(done); }); });

describe('before a turn', () => {
    it('a copy with enough room is used, whoever loaded it, and nothing is loaded', async () => {
        models.set(MODEL, [{ id: 'small', context: 8_192 }, { id: 'theirs', context: 131_072 }]);
        expect(await far().beforeTurn(MODEL, WANT)).toEqual({ ok: true, name: 'theirs', context: 131_072 });
        expect(loads()).toEqual([]);
    });

    it('none is there: it is loaded once, with the room an agent gets', async () => {
        expect(await far().beforeTurn(MODEL, WANT)).toEqual({ ok: true, name: MODEL, context: WANT });
        expect(loads()).toEqual([{ model: MODEL, context_length: WANT }]);
        expect(await far().beforeTurn(MODEL, WANT)).toMatchObject({ ok: true, name: MODEL });
        expect(loads()).toHaveLength(1);
    });

    it('two agents at the same time load it once', async () => {
        const one = far();
        await Promise.all([one.beforeTurn(MODEL, WANT), one.beforeTurn(MODEL, WANT)]);
        expect(loads()).toHaveLength(1);
    });

    it('the copy of before was swapped: its name now belongs to another model, and the turn does not go there', async () => {
        const one = far(), was = await one.beforeTurn(MODEL, WANT);
        expect(was).toMatchObject({ ok: true, name: MODEL });
        models.set(MODEL, []); models.set(OTHER, [{ id: MODEL, context: WANT }]);
        const list = models.get(MODEL)!; list.push = (...c: Loaded[]) => Array.prototype.push.apply(list, c.map((x) => ({ ...x, id: `${MODEL}:2` })));
        expect(await one.beforeTurn(MODEL, WANT)).toEqual({ ok: true, name: `${MODEL}:2`, context: WANT });
    });

    it('swapped for a smaller one: no turn, and no second copy without a word', async () => {
        const one = far(); await one.beforeTurn(MODEL, WANT);
        models.set(MODEL, [{ id: MODEL, context: 8_192 }]); asked = [];
        expect(await one.beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'second', have: 8_192, want: WANT, sizeBytes: 5_000 });
        expect(loads()).toEqual([]);
    });

    it('the model is gone, the server is gone, or it does not load: said as that', async () => {
        expect(await far().beforeTurn('maker/none', WANT)).toEqual({ ok: false, why: 'gone' });
        wrong = true; expect(await far().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'failed' });
        down = true; expect(await far().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'server' });
    });

    it('too little memory there: no turn, with what it would need', async () => {
        most = 20_000;
        expect(await far().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'room', want: WANT, needsBytes: 24.5 * 1_000 ** 3, fits: null });
        expect(loads()).toHaveLength(1);
    });

    it('the key goes with each question', async () => {
        await far(KEY).beforeTurn(MODEL, WANT);
        expect(new Set(asked.map((a) => a.auth))).toEqual(new Set([`Bearer ${KEY}`]));
    });
});

describe('"Load and check"', () => {
    it('only a smaller copy is there: it asks first, and loads a second one when the person pressed', async () => {
        models.set(MODEL, [{ id: MODEL, context: 8_192 }]);
        expect(await far().check(MODEL, WANT, { second: false })).toEqual({ ok: false, why: 'second', have: 8_192, want: WANT, sizeBytes: 5_000 });
        expect(loads()).toEqual([]);
        expect(await far().check(MODEL, WANT, { second: true })).toEqual({ ok: true, name: `${MODEL}:2`, context: WANT });
    });

    it('it does not fit: the largest that does is found, and is really loaded', async () => {
        most = 20_000;
        const said = await far().check(MODEL, WANT, { second: false });
        expect(said).toMatchObject({ ok: false, why: 'room', want: WANT, needsBytes: 24.5 * 1_000 ** 3 });
        const fits = said.ok === false && said.why === 'room' ? said.fits! : 0;
        expect(fits).toBeLessThanOrEqual(most); expect(fits).toBeGreaterThan(most * 0.7);
        expect(models.get(MODEL)).toEqual([{ id: MODEL, context: fits }]);
    });

    it('nothing fits at all: that is said, and it ends', async () => {
        most = 0;
        expect(await far().check(MODEL, WANT, { second: false })).toMatchObject({ ok: false, why: 'room', fits: null });
        expect(loads().length).toBeLessThan(20);
    });
});

describe('how long a copy stays without work', () => {
    const idle = (unloadAfterMs: number | null): FarLmStudio => new FarLmStudio({ address, unloadAfterMs });

    it('the person typed a time: LM Studio is told with the load, in its own seconds; without one nothing is said', async () => {
        await idle(30 * 60_000).beforeTurn(MODEL, WANT); models.set(MODEL, []); await idle(null).beforeTurn(MODEL, WANT);
        expect(loads()).toEqual([{ model: MODEL, context_length: WANT, ttl_seconds: 1_800 }, { model: MODEL, context_length: WANT }]);
    });

    it('an LM Studio that does not know the word loads it all the same', async () => {
        old = true;
        expect(await idle(60_000).beforeTurn(MODEL, WANT)).toMatchObject({ ok: true });
        expect(loads()).toHaveLength(2);
    });

    it('an LM Studio that does not know the word: no copy is loaded only to look, for it would stay; that nobody looked is said', async () => {
        old = true; most = 20_000;
        expect(await idle(null).check(MODEL, WANT, { second: false })).toEqual({ ok: false, why: 'room', want: WANT, needsBytes: 24.5 * 1_000 ** 3, fits: null, notLooked: true });
        expect(models.get(MODEL)).toEqual([]);
    });

    it('what was loaded only to find the largest that fits goes by itself a minute later', async () => {
        most = 20_000;
        await idle(null).check(MODEL, WANT, { second: false });
        const [first, ...tries] = loads() as { ttl_seconds?: number }[];
        expect(first).not.toHaveProperty('ttl_seconds');
        expect(tries.length).toBeGreaterThan(0);
        expect(tries.every((l) => l.ttl_seconds === 60)).toBe(true);
    });
});
