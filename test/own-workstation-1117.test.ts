import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { heldCount } from '../src/main/held-count.js';
import { RelayHostService, type RelayHostServicePorts } from '../src/main/relay-host-service.js';
import { readOwnWorkstation, type OwnWorkstation } from '../src/main/own-workstation-reader.js';

/**
 * WHAT TYNN SAYS OF THIS SIGN-IN'S WORKSTATION (Tynn #1117): whether it has one, whether that runs in the cloud, whether it was
 * removed. Each read is in genie-host's log, so that it can be told afterwards whether Tynn answered, and with what.
 */
const answers = (status: number, body: unknown) => async () => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const turns = async (n = 8) => { for (let i = 0; i < n; i += 1) await new Promise((r) => setImmediate(r)); };

describe('the answer, read', () => {
    it.each<[string, unknown, OwnWorkstation]>([
        ['its workstation, a person’s own computer', { workstation: { id: 'ws_me', name: 'aion', is_local: true }, removed: false }, { answered: true, words: 'this workstation', cloud: false }],
        ['its workstation, in the cloud', { workstation: { id: 'ws_me', name: 'aion', is_local: false }, removed: false }, { answered: true, words: 'this workstation', cloud: true }],
        ['its workstation, without saying where it runs', { workstation: { id: 'ws_me' } }, { answered: true, words: 'this workstation' }],
        ['none', { workstation: null, removed: false }, { answered: true, words: 'this sign-in is not bound to a workstation', unbound: true }],
        ['removed', { workstation: { id: 'ws_old' }, removed: true }, { answered: true, words: 'removed', removed: { workstationId: 'ws_old' } }],
    ])('%s', async (_name, body, said) => { expect(await readOwnWorkstation(answers(200, body))).toEqual(said); });

    it('no answer says so, with the status or the reason', async () => {
        expect(await readOwnWorkstation(answers(404, null))).toEqual({ answered: false, words: 'no answer (HTTP 404)' });
        expect(await readOwnWorkstation(answers(200, {}))).toEqual({ answered: false, words: 'no answer (HTTP 200, no workstation in it)' });
        expect(await readOwnWorkstation(async () => { throw new Error('getaddrinfo ENOTFOUND tynn.example'); })).toEqual({ answered: false, words: 'failed: getaddrinfo ENOTFOUND tynn.example' });
    });

    it('genie-host writes each read to its log', () => {
        expect(readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8')).toMatch(/say\(`tynn workstation read: \$\{\w+\.words\}`\)/);
    });
});

/** Shaped like the real account: its credential is a private field and `request` a class method, which loses `this` when it is handed on by itself (beta.61.2). */
class PrivateFieldAccount {
    readonly #credential = 'token';
    host(): string { return 'https://tynn.test'; }
    status(): { signedIn: boolean } { return { signedIn: true }; }
    async request(_path: string, _init: { method: 'GET' | 'POST'; body?: unknown }): Promise<{ ok: boolean; status: number; json(): Promise<unknown> }> {
        if (!this.#credential) throw new Error('no credential');
        return { ok: true, status: 200, json: async () => ({ workstation: { id: 'ws_me', is_local: true }, removed: false }) };
    }
}

const ports = (over: Partial<RelayHostServicePorts>) => ({
    account: () => new PrivateFieldAccount() as never,
    workstation: {
        identity: async () => ({ workstationId: 'ws_me', fingerprint: 'fp' }),
        ensure: async () => ({ ok: true, status: 'exists', workstationId: 'ws_me' }) as never,
        legacyDone: async () => null,
    },
    enabled: () => false,
    readOwn: readOwnWorkstation,
    start: () => { throw new Error('not started here'); },
    onChange: () => {},
    ...over,
}) as unknown as RelayHostServicePorts;

describe('the read, in the service that runs it', () => {
    it('asks the account as an object, so it keeps its credential', async () => {
        const service = new RelayHostService(ports({}));
        await service.readOwn();
        expect([service.answered(), service.cloud()]).toEqual([true, false]);
        // CONTROL: handed on by itself, the same request loses it.
        const detached = new PrivateFieldAccount().request;
        await expect(detached('/api/v1/workstations/me', { method: 'GET' })).rejects.toThrow(/credential/);
    });

    it('a sign-in that is bound to nothing, on a machine that is registered: registered again by itself, and asked again', async () => {
        let bound = false, ensures = 0, fire: (() => void) | null = null;
        const service = new RelayHostService(ports({
            workstation: {
                identity: async () => ({ workstationId: 'ws_me', fingerprint: 'fp' }),
                ensure: async () => { ensures += 1; if (ensures >= 2) bound = true; return { ok: true, status: 'exists', workstationId: 'ws_me' } as never; },
                legacyDone: async () => null,
            },
            readOwn: async () => (bound ? { answered: true, words: 'this workstation' } : { answered: true, words: 'none', unbound: true as const }),
            schedule: (_ms, fn) => { fire = fn; return () => { fire = null; }; },
        }));
        await service.register();
        expect(ensures).toBe(1);
        expect(fire).not.toBeNull();
        (fire as unknown as () => void)();
        await turns();
        expect(ensures).toBe(2);
        // Bound now: nothing is left to ask again.
        expect(fire).toBeNull();
        expect(service.status().workstation).toMatchObject({ registered: true, workstationId: 'ws_me' });
    });
});

describe('how many are not let in yet, read without anybody opening the page', () => {
    const rig = (over: { id?: string | null; cloud?: boolean | null } = {}) => {
        const s = { id: over.id === undefined ? 'ws_me' : over.id, cloud: over.cloud === undefined ? false : over.cloud, now: 1_000_000, reads: 0, answer: true as boolean | Error };
        const look = heldCount({ workstationId: () => s.id, cloud: () => s.cloud, now: () => s.now, read: async () => { s.reads += 1; if (s.answer instanceof Error) throw s.answer; return s.answer; } });
        return { s, look: async (now?: true) => { look(now); await turns(2); } };
    };

    it('once when this machine is registered, and about an hour later again, however often one looks', async () => {
        const { s, look } = rig();
        await look(); await look();
        expect(s.reads).toBe(1);
        s.now += 54 * 60_000; await look();
        expect(s.reads).toBe(1);
        s.now += 60_000; await look();
        expect(s.reads).toBe(2);
    });

    it('at once when Tynn says that who has access changed, and then about an hour later again', async () => {
        const { s, look } = rig();
        await look(); await look(true);
        expect(s.reads).toBe(2);
        s.now += 54 * 60_000; await look();
        expect(s.reads).toBe(2);
        s.now += 60_000; await look();
        expect(s.reads).toBe(3);
        for (const over of [{ id: null }, { cloud: true }]) { const r = rig(over); await r.look(true); expect(r.s.reads).toBe(0); }
    });

    it('genie-host hears that on this workstation’s own channel, and looks again when it is back on it', () => {
        const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(host).toMatch(/onAccess: \(\) => \{ lookWhoIsHeld\(true\); \}/);
        const contacts = readFileSync(new URL('../src/main/host-contacts.ts', import.meta.url), 'utf8');
        expect(contacts).toMatch(/channel\.on\('workstation\.access\.changed', \(\) => \{ ports\.onAccess\?\.\(\); \}\)/);
        expect(contacts).toMatch(/channel\.onLive\(\(\) => \{ void this\.book\.refresh\(\); ports\.onAccess\?\.\(\); \}\)/);
    });

    it('not before it is registered, not for a cloud machine, and not while that is not known', async () => {
        for (const over of [{ id: null }, { cloud: true }, { cloud: null }]) {
            const { s, look } = rig(over);
            await look();
            expect(s.reads, JSON.stringify(over)).toBe(0);
            s.id = 'ws_me'; s.cloud = false;
            await look();
            expect(s.reads).toBe(1);
        }
    });

    it('not answered: asked again the next time one looks; another machine: asked at once', async () => {
        const { s, look } = rig();
        s.answer = false; await look();
        s.answer = new Error('no network'); await look();
        s.answer = true; await look(); await look();
        expect(s.reads).toBe(3);
        s.id = 'ws_other'; await look();
        expect(s.reads).toBe(4);
    });
});
