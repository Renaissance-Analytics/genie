import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { estimatedBytes, LmStudioRoom, ownCopyOf, type KeptCopy } from '../src/main/lmstudio-room.js';

/* Tynn #1610: room for an agent in a model of LM Studio. The stand-in does what the real one was measured to do on 2026-12-30. */

const MODEL = 'openai/gpt-oss-20b', WANT = 65_536, OWN = ownCopyOf(MODEL, WANT), GIB = 1_024 ** 3;
interface Loaded { id: string; context: number }
let models: Map<string, Loaded[]>, calls: string[], down: number, free: number, needs: string, most: number, loadFails: boolean, missing: boolean, cut: boolean, elsewhere: Loaded[] | null, server: Server, address: string, folder: string, file: string, busy: Set<string>, writtenAtLoad: number[];
const written = (): KeptCopy[] => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as KeptCopy[] : []);
const lms = (args: readonly string[]): Promise<{ code: number | null; out: string; missing?: true }> => {
    if (missing) return Promise.resolve({ code: null, out: '', missing: true });
    calls.push(args.join(' '));
    const after = (flag: string): string | undefined => { const i = args.indexOf(flag); return i < 0 ? undefined : args[i + 1]; }, said = (code: number, out = '') => Promise.resolve({ code, out });
    if (args[0] === 'unload' && elsewhere?.some((c) => c.id === args[1])) { elsewhere = []; return said(0); }
    if (args[0] === 'unload') { for (const list of models.values()) { const i = list.findIndex((c) => c.id === args[1]); if (i >= 0) { list.splice(i, 1); return said(0); } } return said(1); }
    if (args.includes('--estimate-only')) return said(0, needs);
    writtenAtLoad.push(written().length);
    const id = after('--identifier') ?? args[1]!, list = models.get(args[1]!);
    if (loadFails || !list || [...models.values()].flat().some((c) => c.id === id)) return said(1, 'Error');
    if (cut) return Promise.resolve({ code: null, out: '' });
    (elsewhere ?? list).push({ id, context: Math.min(Number(after('--context-length') ?? 8_192), most) });
    return said(0);
};
const room = (): LmStudioRoom => new LmStudioRoom({ address, file, busy: () => busy, lms, free: () => free });
const did = (what: string): string[] => calls.filter((c) => c.startsWith(what) && !c.includes('--estimate-only'));
beforeEach(async () => {
    models = new Map([[MODEL, []], ['qwen/other', [{ id: 'qwen/other', context: 8_192 }]]]); calls = []; down = 0; free = 40 * GIB; needs = 'Estimated Total Memory: 16.39 GiB'; most = Infinity; loadFails = false; missing = false; cut = false; elsewhere = null; busy = new Set(); writtenAtLoad = [];
    server = createServer((req, res) => {
        if (down > 0) { down -= 1; res.destroy(); return; }
        res.end(JSON.stringify(req.url === '/api/v1/models' ? { models: [...models].map(([key, list]) => ({ key, type: 'llm', loaded_instances: list.map((c) => ({ id: c.id, config: { context_length: c.context } })) })) } : { error: 'Unexpected endpoint' }));
    });
    await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
    address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; folder = mkdtempSync(join(tmpdir(), 'copy-')); file = join(folder, 'local-copies-lmstudio.json');
});
afterEach(async () => { await new Promise((done) => { server.closeAllConnections(); server.close(done); }); rmSync(folder, { recursive: true, force: true }); });

describe('which copy an agent uses', () => {
    it('the one the person loaded, when it has the room: no second one', async () => {
        models.get(MODEL)!.push({ id: MODEL, context: 131_072 });
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: true, name: MODEL, context: 131_072, own: false });
        expect(did('load')).toEqual([]);
        expect(written()).toEqual([]);
    });

    it('otherwise one of its own beside theirs, written down before it is loaded', async () => {
        models.get(MODEL)!.push({ id: MODEL, context: 4_096 });
        const r = room();
        expect(await r.beforeTurn(MODEL, WANT)).toEqual({ ok: true, name: OWN, context: WANT, own: true });
        expect(writtenAtLoad).toEqual([1]);
        expect(models.get(MODEL)).toEqual([{ id: MODEL, context: 4_096 }, { id: OWN, context: WANT }]);
        expect(await r.beforeTurn(MODEL, WANT)).toEqual({ ok: true, name: OWN, context: WANT, own: true });
        expect(did('load')).toHaveLength(1);
        expect(did('unload')).toEqual([]);
    });

    it('gone (its engine died, or somebody unloaded it), or back with too little: it is loaded again before the turn', async () => {
        const r = room(); await r.beforeTurn(MODEL, WANT);
        models.set(MODEL, []);
        expect((await r.beforeTurn(MODEL, WANT)).ok).toBe(true);
        models.set(MODEL, [{ id: OWN, context: 8_192 }]);
        expect(await r.beforeTurn(MODEL, WANT)).toEqual({ ok: true, name: OWN, context: WANT, own: true });
        expect(did('load')).toHaveLength(3);
    });

    it('no room for both: no turn, both numbers, and nothing of the person\'s is touched', async () => {
        models.get(MODEL)!.push({ id: MODEL, context: 8_192 }); free = 17 * GIB;
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'room', have: 8_192, want: WANT, needsBytes: 16.39 * GIB, freeBytes: 17 * GIB });
        needs = 'something else';
        expect(await room().beforeTurn(MODEL, WANT)).toMatchObject({ ok: false, why: 'room', needsBytes: null });
        expect(did('load')).toEqual([]); expect(did('unload')).toEqual([]);
        expect(written()).toEqual([]);
    });

    it('one that cannot be loaded, or comes smaller than asked, starts no turn', async () => {
        loadFails = true;
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'failed' });
        expect(written()).toEqual([]);
        loadFails = false; most = 8_192;
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'failed' });
    });

    it('no program of LM Studio here: said as that, not as too little room, and nothing is touched', async () => {
        models.get(MODEL)!.push({ id: MODEL, context: 8_192 }); missing = true;
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'program', have: 8_192, want: WANT });
        expect(await room().makeRoom(MODEL, WANT)).toEqual({ ok: false, why: 'program', have: 8_192, want: WANT });
        expect(models.get(MODEL)).toHaveLength(1);
        expect(written()).toEqual([]);
    });

    it('a load that was cut off may still arrive: its name stays written down, so the late copy is Genie’s own', async () => {
        cut = true;
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'failed' });
        expect(written().map((k) => k.id)).toEqual([OWN]);
        models.get(MODEL)!.push({ id: OWN, context: WANT });
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: true, name: OWN, context: WANT, own: true });
    });

    it('the address leads to another LM Studio than the program loads into: the copy does not stay there', async () => {
        elsewhere = [];
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'failed' });
        expect(did('load')).toHaveLength(1);
        expect(elsewhere).toEqual([]);
        expect(written()).toEqual([]);
    });

    it('a name like its own that it did not write down is not its own', async () => {
        models.get(MODEL)!.push({ id: OWN, context: WANT });
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'taken' });
        await room().release(OWN);
        expect(did('unload')).toEqual([]);
    });

    it('a cut connection is asked once more; a server that is gone, and a model that is gone, are said', async () => {
        down = 2;
        expect((await room().beforeTurn(MODEL, WANT)).ok).toBe(true);
        expect(await room().beforeTurn('no/such', WANT)).toEqual({ ok: false, why: 'gone' });
        down = 1_000;
        expect(await room().beforeTurn(MODEL, WANT)).toEqual({ ok: false, why: 'server' });
    });

    it('only on this computer, and a name that reads as an option goes to no program', async () => {
        expect(() => new LmStudioRoom({ address: 'http://192.168.1.20:1234', file, busy: () => busy, lms })).toThrow(/another computer/);
        models.set('--all', []);
        expect((await room().beforeTurn('--all', WANT)).ok).toBe(false);
        expect(calls).toEqual([]);
    });
});

describe('"Load it again with more room"', () => {
    it('their copies of this model go, no other model\'s', async () => {
        models.get(MODEL)!.push({ id: MODEL, context: 4_096 }, { id: `${MODEL}:2`, context: 8_192 });
        expect((await room().makeRoom(MODEL, WANT)).ok).toBe(true);
        expect(models.get(MODEL)).toEqual([{ id: OWN, context: WANT }]);
        expect(models.get('qwen/other')).toHaveLength(1);
    });

    it('no room even then: theirs are back as they were', async () => {
        models.get(MODEL)!.push({ id: MODEL, context: 4_096 }); free = GIB;
        expect(await room().makeRoom(MODEL, WANT)).toMatchObject({ ok: false, why: 'room', have: 4_096 });
        expect(models.get(MODEL)).toEqual([{ id: MODEL, context: 4_096 }]);
    });
});

describe('unloading it again', () => {
    it('only what is written down as its own, not during a turn, and also after a restart', async () => {
        models.get(MODEL)!.push({ id: MODEL, context: 4_096 }); await room().beforeTurn(MODEL, WANT);
        busy.add(OWN); expect(await room().release(OWN)).toBe(false);
        expect(models.get(MODEL)).toHaveLength(2);
        busy.clear(); down = 1_000; expect(await room().release(OWN)).toBe(false); down = 0;
        const later = room(); expect(later.kept.map((k) => k.id)).toEqual([OWN]);
        expect(await later.release(OWN)).toBe(true); await later.release(MODEL);
        expect(models.get(MODEL)).toEqual([{ id: MODEL, context: 4_096 }]);
        expect(written()).toEqual([]);
    });

    it('one that is loaded no more, or whose model was removed, is only forgotten', async () => {
        writeFileSync(file, JSON.stringify([{ id: OWN, model: MODEL, context: WANT }, { id: 'genie-agent-x', model: 'no/such', context: WANT }]));
        const r = room(); expect(await r.release(OWN)).toBe(true); expect(await r.release('genie-agent-x')).toBe(true);
        expect(did('unload')).toEqual([]); expect(written()).toEqual([]);
    });
});

it('what LM Studio says it takes', () => {
    expect(estimatedBytes('Estimated GPU Memory:   0 GiB\nEstimated Total Memory: 16.39 GiB\n')).toBe(16.39 * GIB);
    expect(estimatedBytes('Estimated Total Memory: 1,250.5 MB')).toBe(1_250_500_000);
    for (const none of ['', 'Estimated Total Memory: unknown', 'Estimated Total Memory: 0 GiB']) expect(estimatedBytes(none)).toBeNull();
});
