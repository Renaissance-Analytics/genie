import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { KeychainRead, KeychainResult, SecretName } from '../src/main/keychain.js';
import { ModelServers, type SavedServer } from '../src/main/model-servers.js';

/* Tynn #1610: the model servers a person added. The key of one belongs to the address it was typed for, and to no other. */

const KEY = ['made', 'up', 'for', 'a', 'test', 'only'].join('-'), STUDIO = 'http://192.168.1.20:11434', OTHER = 'http://192.168.1.21:11434';
let folder: string, file: string, secrets: Map<string, string>, locked: boolean;
const refuse = { ok: false, reason: 'locked' } as const;
const keychain = {
    get: (name: SecretName): Promise<KeychainRead> => Promise.resolve(locked ? { kind: 'unavailable', reason: 'locked' } : secrets.has(name) ? { kind: 'value', value: secrets.get(name)! } : { kind: 'missing' }),
    set: (name: SecretName, value: string): Promise<KeychainResult> => { if (locked) return Promise.resolve(refuse); secrets.set(name, value); return Promise.resolve({ ok: true }); },
    delete: (name: SecretName): Promise<KeychainResult> => { if (locked) return Promise.resolve(refuse); secrets.delete(name); return Promise.resolve({ ok: true }); },
};
const servers = (backend: 'os' | 'file' = 'os'): ModelServers => new ModelServers({ file, secrets: keychain, backend });
const written = (): string => readdirSync(folder).map((f) => readFileSync(join(folder, f), 'utf8')).join('\n');
const added = async (s: ModelServers, more: Partial<Parameters<ModelServers['add']>[0]> = {}): Promise<SavedServer> => {
    const r = await s.add({ name: 'Studio machine', address: STUDIO, ...more });
    if (!r.ok) throw new Error(r.reason);
    return r.server;
};
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'servers-')); file = join(folder, 'model-servers.json'); secrets = new Map(); locked = false; });
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });

describe('adding one', () => {
    it('is kept with options that work, and is there after a restart', async () => {
        const one = await added(servers());
        expect(one).toEqual({ id: expect.any(String), name: 'Studio machine', address: STUDIO, hasKey: false, context: 65_536, atOnce: 1, stopAfterMs: null, unloadAfterMs: null });
        expect(servers().all).toEqual([one]);
        expect(secrets.size).toBe(0);
    });

    it('its key is in the keychain and in no file', async () => {
        const s = servers(), one = await added(s, { key: ` ${KEY} ` });
        expect(one.hasKey).toBe(true);
        expect([...secrets.values()]).toEqual([KEY]);
        expect(written()).not.toContain(KEY);
        expect(await s.keyFor(one.id)).toEqual({ ok: true, address: STUDIO, key: KEY });
    });

    it.each([
        ['no name', { name: '  ' }, /name/i], ['a name twice', { name: 'studio MACHINE', address: OTHER }, /already/], ['the name of this computer', { name: 'this computer' }, /already/],
        ['an address twice', { name: 'Two' }, /already/], ['this computer itself', { name: 'Two', address: 'http://localhost:11434' }, /This computer/], ['no address', { name: 'Two', address: 'ftp://x' }, /http/],
        ['an address without its port', { name: 'Two', address: '192.168.1.30' }, /port/],
        ['no room', { name: 'Two', address: OTHER, context: 0 }, /room/i], ['half an agent', { name: 'Two', address: OTHER, atOnce: 1.5 }, /at once/i], ['none at once', { name: 'Two', address: OTHER, atOnce: 0 }, /at once/i], ['a key with a line break', { name: 'Two', address: OTHER, key: 'a\nb' }, /one word/],
    ])('refused: %s', async (_what, more, says) => {
        const s = servers(); await added(s);
        const r = await s.add({ ...{ name: 'Studio machine', address: STUDIO }, ...more });
        expect(r.ok === false && r.reason).toMatch(says);
        expect(s.all).toHaveLength(1);
        expect(secrets.size).toBe(0);
    });

    it('a keychain that does not answer, or none: nothing is saved, and the key is not said', async () => {
        locked = true;
        const r = await servers().add({ name: 'Studio machine', address: STUDIO, key: KEY });
        expect(r.ok === false && r.reason).toMatch(/keychain/);
        locked = false;
        const none = await servers('file').add({ name: 'Studio machine', address: STUDIO, key: KEY });
        expect(none.ok === false && none.reason).toMatch(/keychain/);
        expect(JSON.stringify([r, none])).not.toContain(KEY);
        expect(existsSync(file)).toBe(false);
        expect(secrets.size).toBe(0);
    });
});

describe('changing one', () => {
    it('another address asks for the key again, and the old one goes nowhere', async () => {
        const s = servers(), one = await added(s, { key: KEY });
        expect(await s.change(one.id, { address: OTHER })).toMatchObject({ ok: false, needsKey: true });
        expect(s.all[0]!.address).toBe(STUDIO);
        const other = `${KEY}-2`, changed = await s.change(one.id, { address: OTHER, key: other });
        expect(changed).toMatchObject({ ok: true, server: { address: OTHER, hasKey: true } });
        expect(await s.keyFor(one.id)).toEqual({ ok: true, address: OTHER, key: other });
        expect([...secrets.values()]).toEqual([other]);
    });

    it('another address without a key: the old one is gone from the keychain too', async () => {
        const s = servers(), one = await added(s, { key: KEY });
        expect(await s.change(one.id, { address: OTHER, key: '' })).toMatchObject({ ok: true, server: { hasKey: false } });
        expect(secrets.size).toBe(0);
        expect(await s.keyFor(one.id)).toEqual({ ok: true, address: OTHER, key: null });
    });

    it('a file that says another address than the key was typed for gets no key', async () => {
        const s = servers(), one = await added(s, { key: KEY });
        writeFileSync(file, JSON.stringify([{ ...one, address: OTHER }]));
        const read = await servers().keyFor(one.id);
        expect(read.ok).toBe(false);
        expect(JSON.stringify(read)).not.toContain(KEY);
    });

    it('its name and options, with the key untouched; the same address written another way is the same', async () => {
        const s = servers(), one = await added(s, { key: KEY });
        // The person's numbers: Genie advises beside the field and sets no highest or lowest of its own.
        expect(await s.change(one.id, { name: 'Studio machine', address: STUDIO, context: 9_000, atOnce: 64, stopAfterMs: 60_000 })).toMatchObject({ ok: true, server: { context: 9_000, atOnce: 64, stopAfterMs: 60_000 } });
        expect(await s.change(one.id, { name: 'Attic', address: `${STUDIO}/`, context: 32_768, atOnce: 2, stopAfterMs: 1_800_000 })).toMatchObject({ ok: true, server: { name: 'Attic', address: STUDIO, hasKey: true, context: 32_768, atOnce: 2, stopAfterMs: 1_800_000 } });
        expect(await s.keyFor(one.id)).toMatchObject({ ok: true, key: KEY });
        expect(await s.change('nobody', { name: 'x' })).toMatchObject({ ok: false });
    });

    it('a new key that cannot be kept changes nothing', async () => {
        const s = servers(), one = await added(s, { key: KEY });
        locked = true;
        expect((await s.change(one.id, { address: OTHER, key: `${KEY}-2` })).ok).toBe(false);
        locked = false;
        expect(s.all).toEqual([one]);
        expect(await s.keyFor(one.id)).toMatchObject({ ok: true, address: STUDIO, key: KEY });
    });
});

it('removing one takes its key out of the keychain; a locked keychain is said, and then it stays', async () => {
    const s = servers(), one = await added(s, { key: KEY });
    locked = true;
    expect((await s.remove(one.id)).ok).toBe(false);
    expect(s.all).toHaveLength(1);
    locked = false;
    expect(await s.remove(one.id)).toEqual({ ok: true });
    expect([servers().all, secrets.size]).toEqual([[], 0]);
    expect((await s.keyFor(one.id)).ok).toBe(false);
});

it('two changes at once do not lose one', async () => {
    const s = servers();
    await Promise.all([s.add({ name: 'One', address: STUDIO }), s.add({ name: 'Two', address: OTHER })]);
    expect(servers().all.map((x) => x.name)).toEqual(['One', 'Two']);
    // The keychain takes its time: the second is judged when the first is there.
    const twice = await Promise.all([s.add({ name: 'Three', address: 'http://192.168.1.30:1234', key: KEY }), s.add({ name: 'Three', address: 'http://192.168.1.31:1234', key: KEY })]);
    expect(twice.map((r) => r.ok)).toEqual([true, false]);
});
