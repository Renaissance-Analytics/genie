import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { APART_MS } from '../src/core/local-own-names.js';
import { OllamaRoom, ownNameOf, type KeptName } from '../src/main/ollama-room.js';

/* Tynn #1610: room for an agent in a model of Ollama. The stand-in does what the real one was measured to do on 2026-12-30. */

const PLAIN = 'qwen3.5:4b', WANT = 65_536, OWN = ownNameOf(PLAIN, WANT);
interface Model { digest: string; parent: string; context: number | null }
class Ollama {
    models = new Map<string, Model>([[PLAIN, { digest: 'one', parent: '', context: null }]]);
    loaded = new Map<string, number>();
    calls: string[] = [];
    down = false; most = Infinity; refuse = '';
    /** More than this does not fit its memory. */
    fits = Infinity;
    auth = new Set<string | undefined>();
    /** It says yes to a load, and nothing stays loaded. */
    vanish = false;
    /** Called before each answer: what happens in between. */
    before: (call: string) => void = () => undefined;
    server!: Server; address = '';
    async start(): Promise<void> {
        this.server = createServer((req, res) => {
            let body = ''; req.on('data', (c) => { body += String(c); }); req.on('end', () => {
                const call = `${req.method} ${req.url}`, b = (body === '' ? {} : JSON.parse(body)) as { model?: string; from?: string; parameters?: { num_ctx?: number }; options?: { num_ctx?: number } }, say = (status: number, x: unknown = {}) => { res.writeHead(status); res.end(JSON.stringify(x)); };
                this.before(call); this.auth.add(req.headers.authorization);
                this.calls.push(b.model === undefined ? call : `${call} ${b.model}`);
                if (this.down) { say(503, { error: 'loading' }); return; }
                if (this.refuse !== '' && call.includes(this.refuse)) { say(500, { error: 'no' }); return; }
                if (call === 'GET /api/tags') say(200, { models: [...this.models].map(([name, m]) => ({ name, digest: m.digest, details: { parent_model: m.parent } })) });
                else if (call === 'GET /api/ps') say(200, { models: [...this.loaded].map(([name, context_length]) => ({ name, context_length, size: 9_000, size_vram: 6_000 })) });
                else if (call === 'POST /api/create') { const from = this.models.get(b.from!)!, ctx = b.parameters!.num_ctx!; this.models.set(b.model!, { digest: `${from.digest}+${ctx}`, parent: b.from!, context: ctx }); say(200, { status: 'success' }); }
                else if (call === 'POST /api/generate') { const m = this.models.get(b.model!); if (!m) { say(404); return; }
                    // Two names with the same weights and the same context are loaded once, and only the first of them is listed.
                    const weights = (x: string) => this.models.get(x)?.digest.split('+')[0], context = Math.min(b.options?.num_ctx ?? m.context ?? 4_096, this.most);
                    if (context > this.fits) { say(500, { error: 'model requires more system memory (24.5 GiB) than is available (11.0 GiB)' }); return; }
                    if (this.vanish || [...this.loaded].some(([n, c]) => n !== b.model && c === context && weights(n) === weights(b.model!))) { say(200, { done: true }); return; }
                    this.loaded.set(b.model!, context); say(200, { done: true }); }
                else if (call === 'DELETE /api/delete') { say(this.models.delete(b.model!) ? 200 : 404); }
                else say(404);
            });
        });
        await new Promise<void>((done) => { this.server.listen(0, '127.0.0.1', done); });
        this.address = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    }
    did(what: string): string[] { return this.calls.filter((c) => c.includes(what)); }
}

let ollama: Ollama, folder: string, file: string, busy: Set<string>, time: number;
const room = (): OllamaRoom => new OllamaRoom({ address: ollama.address, file, busy: () => busy, now: () => time });
const written = (): KeptName[] => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as KeptName[] : []);
beforeEach(async () => { ollama = new Ollama(); await ollama.start(); folder = mkdtempSync(join(tmpdir(), 'room-')); file = join(folder, 'local-copies.json'); busy = new Set(); time = 1_000_000; });
afterEach(async () => { await new Promise((done) => { ollama.server.closeAllConnections(); ollama.server.close(done); }); rmSync(folder, { recursive: true, force: true }); });

describe('a name of Genie\'s own', () => {
    it('says whose it is, for which model, with which context; two models never share one', () => {
        expect(OWN).toMatch(/^genie[.]local[/]agent[/]qwen3[.]5-4b-[0-9a-f]{8}:65536$/);
        expect(ownNameOf('a/b:1', WANT)).not.toBe(ownNameOf('a-b:1', WANT));
        expect(ownNameOf(`hf.co/Some/${'Long'.repeat(60)}:Q4_K_M`, WANT).length).toBeLessThan(110);
    });

    it('is made at the pick, written down before it is made, and the person\'s own model is not touched', async () => {
        const at: number[] = [];
        ollama.before = (call) => { if (call === 'POST /api/create') at.push(written().length); };
        expect(await room().prepare(PLAIN, WANT)).toEqual({ ok: true, name: OWN, context: WANT });
        expect(at).toEqual([1]);
        expect(ollama.models.get(OWN)?.context).toBe(WANT);
        expect(ollama.models.get(PLAIN)).toEqual({ digest: 'one', parent: '', context: null });
        expect(written()).toMatchObject([{ name: OWN, original: PLAIN, digest: 'one+65536', from: 'one' }]);
    });

    it('is not made twice', async () => {
        await room().prepare(PLAIN, WANT); await room().prepare(PLAIN, WANT);
        expect(ollama.did('create')).toHaveLength(1);
    });

    it('is never made over a name that is there already and not its own', async () => {
        ollama.models.set(OWN, { digest: 'theirs', parent: PLAIN, context: 1 });
        expect(await room().prepare(PLAIN, WANT)).toEqual({ ok: false, why: 'taken' });
        expect(ollama.did('create')).toEqual([]);
        expect(written()).toEqual([]);
    });

    it('nor over one that somebody else put in its place later', async () => {
        const r = room(); await r.prepare(PLAIN, WANT);
        ollama.models.set(OWN, { digest: 'theirs', parent: PLAIN, context: 1 });
        expect(await r.beforeTurn(OWN)).toEqual({ ok: false, why: 'taken' });
        await r.release(OWN);
        expect(ollama.models.get(OWN)?.digest).toBe('theirs');
        expect(written()).toEqual([]);
    });

    it('a model that is not there, a server that does not say, and a making that fails', async () => {
        expect(await room().prepare('other:1b', WANT)).toEqual({ ok: false, why: 'gone' });
        ollama.refuse = 'create';
        expect(await room().prepare(PLAIN, WANT)).toEqual({ ok: false, why: 'failed' });
        expect(written()).toEqual([]);
        ollama.down = true;
        expect(await room().prepare(PLAIN, WANT)).toEqual({ ok: false, why: 'server' });
    });

    it('only on this computer', () => { expect(() => new OllamaRoom({ address: 'http://192.168.1.20:11434', file, busy: () => busy })).toThrow(/another computer/); });
});

describe('before each turn', () => {
    it('it is loaded when it is not, and what is really loaded is said', async () => {
        const r = room(); await r.prepare(PLAIN, WANT);
        expect(await r.beforeTurn(OWN)).toEqual({ ok: true, name: OWN, context: WANT });
        expect(await r.beforeTurn(OWN)).toEqual({ ok: true, name: OWN, context: WANT });
        expect(ollama.did('generate')).toHaveLength(1);
    });

    it('loaded smaller by another program: it is loaded again', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); ollama.loaded.set(OWN, 4_096);
        expect(await r.beforeTurn(OWN)).toEqual({ ok: true, name: OWN, context: WANT });
    });

    it('the same model is loaded with the same room under another name: Ollama lists only that one, and the turn goes on', async () => {
        const r = room(); await r.prepare(PLAIN, WANT);
        for (const [name, m] of [['theirs:latest', { digest: 'one+x', parent: PLAIN, context: WANT }], [PLAIN, { digest: 'one', parent: '', context: WANT }]] as const) {
            ollama.models.set(name, { ...m }); ollama.loaded = new Map([[name, WANT]]);
            expect(await r.beforeTurn(OWN), name).toEqual({ ok: true, name: OWN, context: WANT });
            expect([...ollama.loaded.keys()]).toEqual([name]);
        }
    });

    it('another model that is loaded with that room says nothing about this one', async () => {
        const r = room(); await r.prepare(PLAIN, WANT);
        ollama.models.set('other:1b', { digest: 'two', parent: '', context: WANT }); ollama.loaded = new Map([['other:1b', WANT]]); ollama.vanish = true;
        expect(await r.beforeTurn(OWN)).toEqual({ ok: false, why: 'failed' });
    });

    it('it cannot be loaded that large: no turn, and both numbers', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); ollama.most = 32_768;
        expect(await r.beforeTurn(OWN)).toEqual({ ok: false, why: 'small', have: 32_768, want: WANT });
    });

    it('it cannot be loaded at all, or the server is gone', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); ollama.refuse = 'generate';
        expect(await r.beforeTurn(OWN)).toEqual({ ok: false, why: 'failed' });
        ollama.down = true;
        expect(await r.beforeTurn(OWN)).toEqual({ ok: false, why: 'server' });
    });

    it('the original was updated, or somebody removed Genie\'s name: it is made anew', async () => {
        const r = room(); await r.prepare(PLAIN, WANT);
        ollama.models.get(PLAIN)!.digest = 'two';
        expect((await r.beforeTurn(OWN)).ok).toBe(true);
        expect(ollama.models.get(OWN)?.digest).toBe('two+65536');
        ollama.models.delete(OWN);
        expect((await r.beforeTurn(OWN)).ok).toBe(true);
        expect(ollama.did('create')).toHaveLength(3);
    });

    it('the original is gone: it goes on while Genie\'s name holds the weights, and says so after', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); ollama.models.delete(PLAIN);
        expect((await r.beforeTurn(OWN)).ok).toBe(true);
        ollama.models.delete(OWN);
        expect(await r.beforeTurn(OWN)).toEqual({ ok: false, why: 'gone' });
    });
});

describe('taking it away again', () => {
    it('a pick called off leaves nothing', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); await r.release(OWN);
        expect([...ollama.models.keys()]).toEqual([PLAIN]);
        expect(written()).toEqual([]);
    });

    it('not during a turn, and not lost while the server is gone: it goes later, also after a restart', async () => {
        const r = room(); await r.prepare(PLAIN, WANT);
        busy.add(OWN); await r.release(OWN); await r.tidy();
        expect(ollama.models.has(OWN)).toBe(true);
        busy.clear(); ollama.down = true; await r.tidy();
        expect(written()).toHaveLength(1);
        ollama.down = false; await room().tidy();
        expect(ollama.models.has(OWN)).toBe(false);
        expect(written()).toEqual([]);
    });

    it('picked again before it went: it stays', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); busy.add(OWN); await r.release(OWN); busy.clear();
        await r.prepare(PLAIN, WANT); await r.tidy();
        expect(ollama.models.has(OWN)).toBe(true);
    });

    it('Genie was stopped while it made one: it knows it again, and no other', async () => {
        writeFileSync(file, JSON.stringify([{ name: OWN, original: PLAIN, context: WANT, digest: null, from: null, missingSince: null, unwanted: false }]));
        ollama.models.set(OWN, { digest: 'x', parent: PLAIN, context: WANT }); ollama.models.set('genie.local/agent/like:65536', { digest: 'y', parent: PLAIN, context: WANT });
        const r = room(); expect(r.names).toEqual([OWN]); await r.release(OWN);
        expect([...ollama.models.keys()]).toEqual([PLAIN, 'genie.local/agent/like:65536']);
    });

    it('the person removed the original: gone at the second look, two minutes later', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); ollama.models.delete(PLAIN);
        await r.tidy(); time += APART_MS - 1; await r.tidy();
        expect(ollama.models.has(OWN)).toBe(true);
        time += 1; await r.tidy();
        expect(ollama.models.size).toBe(0);
        expect(written()).toEqual([]);
    });

    it('it came back between the look and the deed: Genie\'s name stays', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); ollama.models.delete(PLAIN); await r.tidy(); time += APART_MS;
        let looks = 0;
        ollama.before = (call) => { if (call === 'GET /api/tags' && (looks += 1) === 2) ollama.models.set(PLAIN, { digest: 'one', parent: '', context: null }); };
        await r.tidy();
        expect(looks).toBe(2);
        expect(ollama.did('delete')).toEqual([]);
    });

    it('while Ollama starts and lists nothing, nothing is taken away', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); const all = new Map(ollama.models); ollama.models.clear();
        await r.tidy(); time += APART_MS; await r.tidy(); ollama.models = all; await r.tidy();
        expect(ollama.did('delete')).toEqual([]);
        expect(written()).toHaveLength(1);
    });
});

describe('an Ollama on another computer, that the person added', () => {
    const far = (mark = 'this machine', key?: string): OllamaRoom => new OllamaRoom({ address: ollama.address, file: join(folder, `${mark}.json`), busy: () => busy, now: () => time, elsewhere: { mark, ...(key === undefined ? {} : { key }) } });

    it('is taken only as such', () => {
        const at = { address: 'http://192.168.1.20:11434', file, busy: () => busy };
        expect(() => new OllamaRoom(at)).toThrow(/another computer/);
        expect(() => new OllamaRoom({ ...at, elsewhere: { mark: 'this machine' } })).not.toThrow();
    });

    it('each computer has a name of its own there, that does not say which computer it is, and takes away only its own', async () => {
        const mine = far('mine'), other = far('other'), a = await mine.prepare(PLAIN, WANT), b = await other.prepare(PLAIN, WANT);
        if (!a.ok || !b.ok) throw new Error('no name');
        expect(new Set([a.name, b.name, OWN]).size).toBe(3);
        expect(a.name).toBe(ownNameOf(PLAIN, WANT, 'mine'));
        expect(a.name).not.toContain('mine');
        await mine.release(a.name);
        expect([...ollama.models.keys()]).toEqual([PLAIN, b.name]);
    });

    it('its key goes with every request', async () => {
        const key = ['made', 'up', 'key'].join('-'), r = far('mine', key), a = await r.prepare(PLAIN, WANT);
        if (!a.ok) throw new Error('no name');
        await r.beforeTurn(a.name); await r.release(a.name);
        expect([...ollama.auth]).toEqual([`Bearer ${key}`]);
    });
});

describe('"Load and check"', () => {
    it('it is loaded, with what it takes and how much of that is on the graphics card', async () => {
        expect(await room().check(PLAIN, WANT)).toEqual({ ok: true, name: OWN, context: WANT, sizeBytes: 9_000, cardBytes: 6_000, others: [] });
    });

    it('too little memory there: both figures, and the largest that did load', async () => {
        ollama.fits = 40_000;
        expect(await room().check(PLAIN, WANT)).toEqual({ ok: false, why: 'room', want: WANT, needsBytes: 24.5 * 1_024 ** 3, freeBytes: 11 * 1_024 ** 3, fits: 36_864, others: [] });
        // Looking for it makes no name.
        expect(ollama.did('create')).toHaveLength(1);
    });

    it('not even a small one fits: no number, and it ends', async () => {
        ollama.fits = 0;
        expect(await room().check(PLAIN, WANT)).toMatchObject({ ok: false, why: 'room', fits: null });
        expect(ollama.did('generate').length).toBeLessThan(20);
    });

    it('before a turn too little memory is said too, and nothing smaller is looked for', async () => {
        const r = room(); await r.prepare(PLAIN, WANT); ollama.fits = 40_000;
        expect(await r.beforeTurn(OWN)).toMatchObject({ ok: false, why: 'room', want: WANT, fits: null });
        expect(ollama.did('generate')).toHaveLength(1);
    });

    it('a failure of another kind is no reason to try smaller ones', async () => {
        ollama.refuse = 'generate';
        expect(await room().check(PLAIN, WANT)).toMatchObject({ ok: false, why: 'failed' });
        expect(ollama.did('generate')).toHaveLength(1);
    });

    it('what other Genies use this model with is said, smallest first and each once; its own names and other models are not', async () => {
        for (const [name, parent] of [[ownNameOf(PLAIN, 131_072, 'b'), PLAIN], [ownNameOf(PLAIN, 32_768, 'c'), PLAIN], [ownNameOf(PLAIN, 32_768, 'd'), PLAIN], [ownNameOf('other:1b', 9_999, 'b'), 'other:1b'], ['theirs:latest', PLAIN]] as const) ollama.models.set(name, { digest: `one+${name}`, parent, context: 1 });
        expect(await room().check(PLAIN, WANT)).toMatchObject({ ok: true, others: [32_768, 131_072] });
    });
});
