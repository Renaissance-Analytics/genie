import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServerTried } from '../src/main/model-server-test.js';
import { ModelServers, type SavedServer } from '../src/main/model-servers.js';
import { modelServersOwnAnswers, ModelServersHost, serverActOf, serverFieldsOf, type ModelServersHostOptions } from '../src/main/model-servers-host.js';
import type { ServerChecked, ServerRooms } from '../src/main/server-rooms.js';

/* Tynn #1610: what the windows see of the servers a person added, and what each press does. */

const KEY = ['made', 'up', 'for', 'a', 'test', 'only'].join('-'), STUDIO = 'http://192.168.1.20:11434', MODEL = 'maker/one:4b';
const GOOD: ServerTried = { ok: true, address: STUDIO, server: 'ollama', version: '0.40.26', models: [{ name: MODEL, tools: true, maxContext: 262_144 }] };
const READY = { ok: true, server: 'ollama', name: 'n', context: 65_536, asked: 65_536, maxContext: 262_144, instructions: 'arrived' } as ServerChecked;
let folder: string, servers: ModelServers, secrets: Map<string, string>, tried: ReturnType<typeof vi.fn<NonNullable<ModelServersHostOptions['tryOne']>>>, check: ReturnType<typeof vi.fn<ServerRooms['check']>>, told: number, host: ModelServersHost;
const later = <T>() => { let done!: (v: T) => void; const it = new Promise<T>((r) => { done = r; }); return { it, done }; };
beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'servers-host-')); secrets = new Map(); told = 0;
    servers = new ModelServers({ file: join(folder, 'model-servers.json'), backend: 'os', secrets: { get: async (n) => (secrets.has(n) ? { kind: 'value', value: secrets.get(n)! } : { kind: 'missing' }), set: async (n, v) => { secrets.set(n, v); return { ok: true }; }, delete: async (n) => { secrets.delete(n); return { ok: true }; } } });
    tried = vi.fn(async () => GOOD); check = vi.fn(async () => READY);
    host = new ModelServersHost({ servers, rooms: { check, change: (id, f) => servers.change(id, f), remove: async (id, stop) => { stop?.(); const r = await servers.remove(id); return r.ok ? { ok: true, left: 0 } : r; } }, tryOne: tried, now: () => 1_000 });
    host.onChange(() => { told += 1; });
});
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });
const added = async (more: { key?: string } = {}): Promise<SavedServer> => { const r = await host.save({ name: 'Studio machine', address: STUDIO, ...more }); if (!r.ok) throw new Error(r.reason); return r.server; };
const row = () => host.list().servers[0]!;

describe('saving and testing', () => {
    it('a saved one is listed, every window is told, and nothing was asked of it', async () => {
        const one = await added();
        expect(host.list()).toEqual({ servers: [{ server: one, looking: false, tried: null, checking: null, checked: {} }] });
        expect(told).toBeGreaterThan(0);
        expect(tried).not.toHaveBeenCalled();
    });

    it('no key is ever in what a window reads', async () => {
        await added({ key: KEY });
        expect(JSON.stringify(host.list())).not.toContain(KEY);
        expect(row().server.hasKey).toBe(true);
    });

    it('"Test" before saving goes to what was typed, with the key that was typed', async () => {
        expect(await host.tryTyped({ address: STUDIO, key: KEY })).toEqual(GOOD);
        expect(tried).toHaveBeenLastCalledWith(STUDIO, { key: KEY });
    });

    it('"Test" of a saved one takes its saved key, and only to the address it was saved for', async () => {
        const one = await added({ key: KEY });
        await host.tryTyped({ id: one.id, address: STUDIO });
        expect(tried).toHaveBeenLastCalledWith(STUDIO, { key: KEY });
        await host.tryTyped({ id: one.id, address: 'http://192.168.1.21:11434' });
        expect(tried).toHaveBeenLastCalledWith('http://192.168.1.21:11434', {});
        await host.tryTyped({ id: one.id, address: STUDIO, key: '' });
        expect(tried).toHaveBeenLastCalledWith(STUDIO, {});
    });

    it('a look shows at once that it works, and then what is there; what was seen is about one address', async () => {
        const one = await added(), slow = later<ServerTried>(); tried.mockImplementationOnce(() => slow.it);
        expect(await host.act({ kind: 'look', id: one.id })).toEqual({ ok: true });
        expect(row()).toMatchObject({ looking: true, tried: null });
        slow.done(GOOD);
        await vi.waitFor(() => { expect(row()).toMatchObject({ looking: false, tried: GOOD }); });
        await host.save({ address: 'http://192.168.1.21:11434' }, one.id);
        expect(row()).toMatchObject({ tried: null, checked: {} });
    });

    it('a look that ends after the address was changed says nothing about the new one', async () => {
        const one = await added(), slow = later<ServerTried>(); tried.mockImplementationOnce(() => slow.it);
        await host.act({ kind: 'look', id: one.id });
        await host.save({ address: 'http://192.168.1.21:11434' }, one.id);
        slow.done(GOOD); await new Promise((r) => setTimeout(r, 5));
        expect(row()).toMatchObject({ looking: false, tried: null });
    });
});

describe('"Load and check"', () => {
    it('is answered at once, is seen while it works, and leaves its result with when that was', async () => {
        const one = await added(), slow = later<ServerChecked>(); check.mockImplementationOnce(() => slow.it);
        expect(await host.act({ kind: 'check', id: one.id, model: MODEL, second: false })).toEqual({ ok: true });
        expect(row().checking).toEqual({ model: MODEL, since: 1_000 });
        slow.done(READY);
        await vi.waitFor(() => { expect(row()).toMatchObject({ checking: null, checked: { [MODEL]: { ...READY, at: 1_000 } } }); });
    });

    it('one at a time for a server', async () => {
        const one = await added(), slow = later<ServerChecked>(); check.mockImplementationOnce(() => slow.it);
        await host.act({ kind: 'check', id: one.id, model: MODEL, second: false });
        expect(await host.act({ kind: 'check', id: one.id, model: 'other', second: false })).toMatchObject({ ok: false, reason: expect.stringContaining(MODEL) });
        slow.done(READY);
    });

    it('stopped: no result is kept, and what was there stays', async () => {
        const one = await added(); let signal!: AbortSignal; const slow = later<ServerChecked>();
        await host.act({ kind: 'check', id: one.id, model: MODEL, second: false });
        await vi.waitFor(() => { expect(row().checking).toBeNull(); });
        check.mockImplementationOnce((_id, _model, o) => { signal = o.signal; return slow.it; });
        await host.act({ kind: 'check', id: one.id, model: MODEL, second: true });
        await host.act({ kind: 'stop', id: one.id });
        expect(signal.aborted).toBe(true);
        slow.done({ ok: false, why: 'failed', server: 'ollama' });
        await vi.waitFor(() => { expect(row().checking).toBeNull(); });
        expect(row().checked[MODEL]).toMatchObject({ ok: true });
    });

    it('one that breaks is over, and says so', async () => {
        const one = await added(); check.mockRejectedValueOnce(new Error('disk full'));
        await host.act({ kind: 'check', id: one.id, model: MODEL, second: false });
        await vi.waitFor(() => { expect(row()).toMatchObject({ checking: null, checked: { [MODEL]: { ok: false, why: 'broken' } } }); });
    });

    it('another number for the room: the results of before are about the old one', async () => {
        const one = await added();
        await host.act({ kind: 'check', id: one.id, model: MODEL, second: false });
        await vi.waitFor(() => { expect(row().checked[MODEL]).toBeDefined(); });
        await host.save({ name: 'Another name' }, one.id);
        expect(row().checked[MODEL]).toBeDefined();
        await host.save({ context: 32_768 }, one.id);
        expect(row().checked).toEqual({});
    });
});

describe('removing', () => {
    it('it leaves the list, with what was seen of it, and a check under way is stopped', async () => {
        const one = await added(); let signal!: AbortSignal; const slow = later<ServerChecked>();
        check.mockImplementationOnce((_id, _model, o) => { signal = o.signal; return slow.it; });
        await host.act({ kind: 'check', id: one.id, model: MODEL, second: false });
        const gone = host.act({ kind: 'remove', id: one.id });
        expect(signal.aborted).toBe(true);
        slow.done(READY);
        expect(await gone).toEqual({ ok: true, left: 0 });
        expect(host.list()).toEqual({ servers: [] });
    });
});

describe('what comes over the protocol', () => {
    it('only whole requests are taken; nothing that is not named goes on', () => {
        expect(serverFieldsOf({ name: 'A', address: 'b', key: 'c', context: 5, atOnce: 2, stopAfterMs: null, unloadAfterMs: null, hasKey: true, id: 'x' })).toEqual({ name: 'A', address: 'b', key: 'c', context: 5, atOnce: 2, stopAfterMs: null, unloadAfterMs: null });
        for (const wrong of [null, 'a', [], { name: 5 }, { address: {} }, { key: 1 }, { context: '5' }, { atOnce: null }, { stopAfterMs: 'never' }, { unloadAfterMs: '5' }]) expect(serverFieldsOf(wrong), JSON.stringify(wrong)).toBeNull();
        expect(serverActOf({ kind: 'check', id: 'x', model: MODEL, more: 1 })).toEqual({ kind: 'check', id: 'x', model: MODEL, second: false });
        for (const wrong of [null, {}, { kind: 'check', id: 'x' }, { kind: 'look' }, { kind: 'add', id: 'x' }, { kind: 'remove', id: '' }]) expect(serverActOf(wrong), JSON.stringify(wrong)).toBeNull();
    });

    it('each call reaches its deed; a host without them answers in words', async () => {
        const answers = modelServersOwnAnswers(() => host), none = modelServersOwnAnswers(() => null);
        expect(await answers['modelServers.save']!([{ name: 'Studio machine', address: STUDIO, key: KEY }])).toMatchObject({ ok: true, server: { hasKey: true } });
        expect(await answers['modelServers.save']!([{ address: STUDIO }])).toMatchObject({ ok: false });
        expect(await answers['modelServers.try']!([{ address: STUDIO }])).toEqual(GOOD);
        expect(await answers['modelServers.list']!([])).toMatchObject({ servers: [{ server: { name: 'Studio machine' } }] });
        expect(await answers['modelServers.act']!([{ kind: 'dance' }])).toMatchObject({ ok: false });
        expect(await none['modelServers.list']!([])).toBeNull();
        for (const m of ['modelServers.save', 'modelServers.act', 'modelServers.try'] as const) expect(await none[m]!([{ address: STUDIO, name: 'a' }]), m).toMatchObject({ ok: false });
    });

    it('a failure inside is an answer, without the key', async () => {
        vi.spyOn(servers, 'add').mockRejectedValue(new Error('EIO'));
        const said = await modelServersOwnAnswers(() => host)['modelServers.save']!([{ name: 'A', address: STUDIO, key: KEY }]);
        expect(said).toMatchObject({ ok: false, reason: expect.stringContaining('EIO') });
        expect(JSON.stringify(said)).not.toContain(KEY);
    });
});
