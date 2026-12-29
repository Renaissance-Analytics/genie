import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CouncilDesk } from '../src/main/council-desk.js';
import { Keychain, type KeyringModule } from '../src/main/keychain.js';
import { MailService, type MailServicePorts } from '../src/main/mail-service.js';
import { POD_KEY_SECRET, ProofOfDone } from '../src/main/proof-of-done.js';
import { MADE, caller, councilPageRig, endCouncilRigs } from './helpers/council-page-rig.js';

/**
 * WINDOWS SHOWS A WRITE LATE (Tynn #1446). Measured on a real Windows with the source before this: in 8 of 20 starts with none
 * of Genie's entries in the keychain, a ballot key was written, the library said it was, and the first read said there was none.
 * The next read, 6 to 8 ms later, had it. The council was then made without its members.
 */
const NAME = 'council/ballot/0011223344556677' as const;

/** A keychain where a write is shown only at the `late`-th read after it (Infinity: never), and until then what was there before. */
function lateModule(late: number, over: { readonly store?: Map<string, string>; readonly shows?: string; readonly fails?: Error } = {}) {
    const store = over.store ?? new Map<string, string>(), hidden = new Map<string, { left: number; before: string | null }>();
    const calls: string[] = [];
    let running = 0, most = 0;
    const turn = async <T>(name: string, what: string, work: () => T): Promise<T> => {
        calls.push(`${what} ${name}`);
        most = Math.max(most, ++running);
        try { await new Promise((r) => setTimeout(r, 1)); return work(); } finally { running -= 1; }
    };
    class AsyncEntry {
        constructor(_service: string, readonly name: string) {}
        getPassword(): Promise<string | null> {
            return turn(this.name, 'get', () => {
                const h = hidden.get(this.name);
                if (h && over.fails) throw over.fails;
                if (h && --h.left > 0) return over.shows ?? h.before;
                hidden.delete(this.name);
                return store.get(this.name) ?? null;
            });
        }
        setPassword(value: string): Promise<void> {
            return turn(this.name, 'set', () => { hidden.set(this.name, { left: late, before: store.get(this.name) ?? null }); store.set(this.name, value); });
        }
        deletePassword(): Promise<boolean> { return turn(this.name, 'delete', () => { hidden.delete(this.name); return store.delete(this.name); }); }
    }
    return { module: { AsyncEntry } as unknown as KeyringModule, store, calls, most: () => most };
}
const over = (m: { module: KeyringModule }, waited: number[] = []) => new Keychain(async () => m.module, async (ms) => { waited.push(ms); });

const dirs: string[] = [];
afterEach(async () => { await endCouncilRigs(); for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });

describe('a write is done once it can be read back', () => {
    it.each([2, 3, 6])('shown at read %i: the write waits for it, and the next read has it', async (late) => {
        const k = over(lateModule(late));
        expect(await k.set(NAME, 'the-key')).toEqual({ ok: true });
        expect(await k.get(NAME)).toEqual({ kind: 'value', value: 'the-key' });
    });

    it('one that is there at once costs one read and no wait', async () => {
        const m = lateModule(1), waited: number[] = [];
        expect(await over(m, waited).set(NAME, 'the-key')).toEqual({ ok: true });
        expect(m.calls).toEqual([`set ${NAME}`, `get ${NAME}`]);
        expect(waited).toEqual([]);
    });

    it('a renewed secret is done when the new one is read, not while the old one still is', async () => {
        const k = over(lateModule(3, { store: new Map([[NAME, 'old']]) }));
        expect(await k.set(NAME, 'new')).toEqual({ ok: true });
        expect(await k.get(NAME)).toEqual({ kind: 'value', value: 'new' });
    });

    it('a rotation never says the old one is kept: not to who reads meanwhile, and not when the new one never shows', async () => {
        const k = over(lateModule(4, { store: new Map([[NAME, 'old']]) }));
        const [kept, meanwhile] = await Promise.all([k.set(NAME, 'new'), k.get(NAME)]);
        expect([kept, meanwhile]).toEqual([{ ok: true }, { kind: 'value', value: 'new' }]);
        const never = await over(lateModule(Infinity, { store: new Map([[NAME, 'old']]) })).set(NAME, 'new');
        expect(never).toEqual({ ok: false, reason: 'it was written, but something else is there when it is read back' });
    });

    it.each([
        ['never there', {}, /not there when it is read back/],
        ['something else there', { shows: 'not-this' }, /something else is there when it is read back/],
        ['no answer', { fails: new Error('the store is locked') }, /did not answer when it was read back: the store is locked/],
    ] as const)('%s: refused after a bounded wait, in its own words, without the value', async (_what, shape, words) => {
        const waited: number[] = [];
        const kept = await over(lateModule(Infinity, shape), waited).set(NAME, 'the-key');
        expect(kept.ok).toBe(false);
        const reason = kept.ok ? '' : kept.reason;
        expect(reason).toMatch(words);
        expect(reason).not.toMatch(/the-key|not-this/);
        const all = waited.reduce((a, b) => a + b, 0);
        expect(all).toBeGreaterThanOrEqual(1000);
        expect(all).toBeLessThanOrEqual(3000);
    });
});

describe('"missing" is said only when it is so', () => {
    it('what this process wrote is looked for again before it is called missing', async () => {
        const m = lateModule(1), k = over(m);
        await k.set(NAME, 'the-key');
        // Another call at the same moment hides it for some reads again.
        const real = m.store.get(NAME)!;
        let reads = 0;
        m.store.get = (name: string) => (++reads < 4 ? undefined : name === NAME ? real : undefined);
        expect(await k.get(NAME)).toEqual({ kind: 'value', value: 'the-key' });
    });

    it('another one is asked for a second time, because a new one may be made in its place', async () => {
        const m = lateModule(1, { store: new Map([['pod/host-key', 'kept']]) }), real = m.store.get.bind(m.store);
        let reads = 0;
        m.store.get = (name: string) => (++reads < 2 ? undefined : real(name));
        expect(await over(m).get('pod/host-key')).toEqual({ kind: 'value', value: 'kept' });
    });

    it('one that is not there is missing, after a short bounded wait; one this process deleted too', async () => {
        const m = lateModule(1), waited: number[] = [], k = over(m, waited);
        expect(await k.get(NAME)).toEqual({ kind: 'missing' });
        expect(waited.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(50);
        await k.set(NAME, 'the-key');
        await k.delete(NAME);
        waited.length = 0;
        expect(await k.get(NAME)).toEqual({ kind: 'missing' });
        expect(waited.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(50);
    });

    it('one taken out of the keychain by somebody else is missing in the end', async () => {
        const m = lateModule(1), k = over(m);
        await k.set(NAME, 'the-key');
        m.store.clear();
        expect(await k.get(NAME)).toEqual({ kind: 'missing' });
    });

    it('a keychain that stops answering in between is unavailable, never missing', async () => {
        let n = 0;
        const k = new Keychain(async () => ({ AsyncEntry: class { async getPassword() { if (++n > 1) throw new Error('locked'); return null; } } }) as unknown as KeyringModule, async () => {});
        expect(await k.get(NAME)).toEqual({ kind: 'unavailable', reason: 'locked' });
    });

    it('the probe asks once: its entry is never there', async () => {
        const m = lateModule(1);
        await over(m).probe();
        expect(m.calls).toEqual(['get genie/probe']);
    });

    it('a read asked while the same entry is written waits for the write', async () => {
        const k = over(lateModule(4));
        const [, read] = await Promise.all([k.set(NAME, 'the-key'), k.get(NAME)]);
        expect(read).toEqual({ kind: 'value', value: 'the-key' });
    });

    it('two writes of one entry at once: both done, and the last one is what it holds', async () => {
        const k = over(lateModule(3));
        expect(await Promise.all([k.set(NAME, 'one'), k.set(NAME, 'two')])).toEqual([{ ok: true }, { ok: true }]);
        expect(await k.get(NAME)).toEqual({ kind: 'value', value: 'two' });
    });
});

describe('who makes a new one when there is none', () => {
    it('the signing key of this machine: a first read that says none does not replace the one it has', async () => {
        const store = new Map<string, string>(), registered: unknown[] = [];
        const start = (m: { module: KeyringModule }) => new ProofOfDone({
            keychain: over(m), approve: async () => 'expired', workspaces: () => [], git: async () => ({ ok: false, stdout: '' }), retry: { load: async () => [], save: async () => {} }, label: () => 'this computer', log: () => {},
            tynn: { signedIn: () => true, userId: () => 'u1', request: async (_path, init) => { if (init.method === 'POST') registered.push(init.body); return { ok: true, status: 200, json: async () => ({ data: [] }) }; } },
        });
        await start(lateModule(3, { store })).tick();
        const kept = store.get(POD_KEY_SECRET);
        expect(kept).toBeTruthy();
        const m = lateModule(1, { store }), real = store.get.bind(store);
        let reads = 0;
        store.get = (name: string) => (++reads < 2 ? undefined : real(name));
        await start(m).tick();
        expect(real(POD_KEY_SECRET)).toBe(kept);
        expect(registered).toHaveLength(2);
        expect(registered[1]).toEqual(registered[0]);
    });

    it('a mail inbox: a keychain that does not answer changes no password, and it is said; one that has none gets a new one', async () => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-mail-1446-'));
        dirs.push(dir);
        const held = new Map<string, string>(), said: string[] = [];
        let answers = true, n = 0;
        const ports: MailServicePorts = {
            storeFile: join(dir, 'mail-inboxes.json'), authDir: join(dir, 'auth'), hash: async (p) => `hash(${p})`, randomPassword: () => `Password-${++n}`,
            secrets: { get: async (name) => { if (!answers) throw new Error('locked'); return held.get(name) ?? null; }, set: async (name, value) => { held.set(name, value); return true; } },
            attachedWorkspaces: () => ['ws-a'], wired: () => true, wire: async () => {}, restart: async () => {}, envChanged: () => {}, say: (line) => { said.push(line); },
        };
        await (await MailService.open(ports)).sync();
        expect([...held.values()]).toEqual(['Password-1']);
        answers = false;
        const locked = await MailService.open(ports);
        await locked.sync();
        await locked.sync();
        expect([[...held.values()], n, locked.credentialsFor('ws-a')]).toEqual([['Password-1'], 1, null]);
        expect(said.filter((line) => /keychain did not answer/.test(line))).toHaveLength(1);
        answers = true;
        await locked.sync();
        expect(locked.credentialsFor('ws-a')?.password).toBe('Password-1');
        held.clear();
        const lost = await MailService.open(ports);
        await lost.sync();
        expect(lost.credentialsFor('ws-a')?.password).toBe('Password-2');
    });
});

describe('a council is never made without its members', () => {
    const create = { kind: 'create', council: MADE } as const;

    it('when the keychain does not keep a member’s key, nothing is made, and the answer says so and why', async () => {
        let ballots = 0;
        const r = await councilPageRig({ empty: true, keeps: (name) => !name.startsWith('council/ballot/') || ++ballots !== 2 });
        const answer = await r.page.act(caller(), create);
        expect(answer).toMatchObject({ ok: false, reason: expect.stringMatching(/keychain did not keep .*nothing was made.*not there when it is read back[.] Press the same button again[.]$/i) });
        expect(answer).not.toHaveProperty('council');
        expect(r.store().councils()).toEqual([]);
        expect([...r.kept.keys()].filter((name) => name.startsWith('council/ballot/')), 'no key is left over').toEqual([]);
        // The same press again makes it, whole.
        expect(await r.page.act(caller(), create)).toMatchObject({ ok: true });
        const [council] = r.store().councils();
        expect(r.store().members(council!.id).map((m) => m.member)).toEqual(['agent-a', 'agent-b']);
        expect([...r.kept.keys()].filter((name) => name.startsWith('council/ballot/'))).toHaveLength(2);
    });

    // What the person can do is said, and doing it works (Tynn #1529).
    it('a member that is added later: its key is not kept, the answer says what to press, and that press admits it', async () => {
        const kept = new Map<string, string>(), admitted: string[] = [];
        let keeps = false;
        const desk = new CouncilDesk({
            keychain: {
                set: async (name: string, value: string) => { if (!keeps) return { ok: false, reason: 'The keychain is locked.' }; kept.set(name, value); return { ok: true }; },
                get: async (name: string) => (kept.has(name) ? { kind: 'value', value: kept.get(name)! } : { kind: 'missing' }),
                delete: async (name: string) => { kept.delete(name); return { ok: true }; },
            },
            store: () => ({ admit: async (_council: string, member: { ballot_key: string }) => { admitted.push(member.ballot_key); return member; }, members: () => admitted.map((key) => ({ state: 'active', admission: { ballot_key: key } })) }),
        } as unknown as ConstructorParameters<typeof CouncilDesk>[0]);
        const add = () => desk.admit('council', { agent: 'agent-c', subjects: {} });
        await expect(add()).rejects.toThrow('This computer’s keychain did not keep the member’s ballot key, so it was not admitted: The keychain is locked. Press the same button again.');
        expect([admitted, [...kept.keys()]]).toEqual([[], []]);
        keeps = true;
        await add();
        expect([admitted.length, kept.size]).toEqual([1, 1]);
    });

    it('and no key is left when the council itself is not made', async () => {
        const r = await councilPageRig({ empty: true, keeps: (name) => !name.startsWith('council/key/') });
        expect(await r.page.act(caller(), create)).toMatchObject({ ok: false });
        expect([...r.kept.keys()]).toEqual([]);
    });

    // The council's own key and the mark of where its log ends are kept only for the first council of all (Tynn #1529).
    it.each([['key', 'The keychain is locked.', 'The keychain is locked'], ['head', false, 'it was written, but it is not there when it is read back']] as const)('when the keychain does not keep the first council’s %s, the answer says what to press, and that press makes it', async (what, no, why) => {
        let keeps = false;
        const r = await councilPageRig({ empty: true, keeps: (name) => keeps || !name.startsWith(`council/${what}/`) || no });
        expect(await r.page.act(caller(), create)).toEqual({ ok: false, reason: `This computer’s keychain did not keep the council key, so no council was changed: ${why}. Press the same button again.` });
        expect(r.store().councils()).toEqual([]);
        keeps = true;
        expect(await r.page.act(caller(), create)).toMatchObject({ ok: true });
        const [council, ...others] = r.store().councils();
        expect(others).toEqual([]);
        expect(r.store().members(council!.id).map((m) => m.member)).toEqual(['agent-a', 'agent-b']);
    });
});
