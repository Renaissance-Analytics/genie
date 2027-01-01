import { execFileSync } from 'node:child_process';
import { generateKeyPairSync, verify, createPublicKey } from 'node:crypto';
import { chmod, mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AttachHost } from '../src/main/attach-host.js';
import { MACHINE_SCOPE, MachineSignIn, machineTynnCalls, managedIdentityStore, managedMachineFrom, MachineReport, RemoteAccessReport, type ManagedMachine, type SignInAnswer } from '../src/main/managed-machine.js';
import { relayFetchOver } from '../src/main/host-relay-fetch.js';
import { RelayHostService, type RelayHostServicePorts } from '../src/main/relay-host-service.js';
import { TynnAccount, type TynnAccountPorts } from '../src/main/tynn-account.js';
import { WorkstationService } from '../src/main/workstation-service.js';
import { fakeKeychain, fakeTynnStorage, PAIRING_SCOPES, PAIRING_TOKEN, plainCredentialStore } from './helpers/tynn-storage.js';
import { isTynnMetaCall, matchingTynnMeta } from './helpers/tynn-meta.js';

/*
 * A MACHINE NOBODY SITS AT (Tynn #1567): a cloud workstation is given who it is when it is made, by a name and a key file,
 * and signs in to Tynn by itself with that key. It never registers itself, and no code is ever pasted there.
 */

const TYNN = 'https://tynn.example';
const ID = '01kz8m7q2v4x6b8d0f1h3j5n7p';
const TOKEN_2 = `gpk_01ARZ3NDEKTSV4RRFFQ69G5FAW.${'2'.repeat(64)}`;

const dirs: string[] = [];
afterEach(async () => { for (const d of dirs.splice(0)) await rm(d, { recursive: true, force: true }); });

function pem(type: 'ed25519' | 'rsa' = 'ed25519'): string {
    const { privateKey } = type === 'ed25519' ? generateKeyPairSync('ed25519') : generateKeyPairSync('rsa', { modulusLength: 2048 });
    return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
}
async function keyFile(text = pem(), mode = 0o600): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'genie-machine-'));
    dirs.push(dir);
    const file = join(dir, 'machine.pem');
    await writeFile(file, text);
    await chmod(file, mode);
    return file;
}
const linux = { platform: 'linux' as const, tooOpen: async () => false };

describe('who the machine is, as it was given', () => {
    it('named with a key file: that machine; with neither: an ordinary computer', async () => {
        const text = pem();
        const read = await managedMachineFrom({ GENIE_MACHINE_ID: ID, GENIE_MACHINE_KEY_FILE: await keyFile(text) }, linux);
        expect(read).toEqual({ kind: 'machine', machine: { workstationId: ID, privateKeyPem: text } });
        expect(await managedMachineFrom({}, linux)).toEqual({ kind: 'none' });
    });

    it.each([
        ['an id and no key', { GENIE_MACHINE_ID: ID }, /GENIE_MACHINE_KEY_FILE is not set/],
        ['a key and no id', { GENIE_MACHINE_KEY_FILE: '/x' }, /GENIE_MACHINE_ID is not set/],
        ['both names there and empty, as a compose file with unset values gives them', { GENIE_MACHINE_ID: '', GENIE_MACHINE_KEY_FILE: '' }, /GENIE_MACHINE_ID and GENIE_MACHINE_KEY_FILE are there and empty/],
        ['both names there with only spaces', { GENIE_MACHINE_ID: ' ', GENIE_MACHINE_KEY_FILE: ' ' }, /are there and empty/],
        ['the id there and empty, and no key', { GENIE_MACHINE_ID: '' }, /GENIE_MACHINE_ID is there and empty/],
        ['the key there and empty, and no id', { GENIE_MACHINE_KEY_FILE: '' }, /GENIE_MACHINE_KEY_FILE is there and empty/],
        ['an id that is not one', { GENIE_MACHINE_ID: '../else', GENIE_MACHINE_KEY_FILE: '/x' }, /GENIE_MACHINE_ID is not a workstation id/],
        ['a key file that is not there', { GENIE_MACHINE_ID: ID, GENIE_MACHINE_KEY_FILE: '/nowhere/machine.pem' }, /could not be read \(ENOENT\)/],
    ])('%s: refused in words, never taken for an ordinary computer', async (_name, env, words) => {
        const read = await managedMachineFrom(env, linux);
        expect(read.kind).toBe('refused');
        expect(read.kind === 'refused' && read.reason).toMatch(words);
    });

    it('a file that holds no Ed25519 key is refused, and what is in it is not said', async () => {
        for (const text of ['SECRET-THING', pem('rsa')]) {
            const read = await managedMachineFrom({ GENIE_MACHINE_ID: ID, GENIE_MACHINE_KEY_FILE: await keyFile(text) }, linux);
            expect(read.kind === 'refused' && read.reason).toMatch(/does not hold an Ed25519 private key/);
            expect(JSON.stringify(read)).not.toContain('SECRET-THING');
            expect(JSON.stringify(read)).not.toContain('PRIVATE KEY');
        }
    });

    it.skipIf(process.platform === 'win32')('a key file that others can read is refused', async () => {
        const read = await managedMachineFrom({ GENIE_MACHINE_ID: ID, GENIE_MACHINE_KEY_FILE: await keyFile(pem(), 0o640) });
        expect(read.kind === 'refused' && read.reason).toMatch(/others on this machine can read/);
        expect((await managedMachineFrom({ GENIE_MACHINE_ID: ID, GENIE_MACHINE_KEY_FILE: await keyFile() })).kind).toBe('machine');
    });

    describe.skipIf(process.platform === 'win32')('the key may also come through a pipe', () => {
        const pipe = async (): Promise<string> => {
            const file = `${await keyFile()}.pipe`;
            execFileSync('mkfifo', ['-m', '600', file]);
            return file;
        };
        const start = (file: string) => managedMachineFrom({ GENIE_MACHINE_ID: ID, GENIE_MACHINE_KEY_FILE: file }, { pipeWaitMs: 1000 });
        const reason = async (file: string): Promise<string> => { const r = await start(file); return r.kind === 'refused' ? r.reason : r.kind; };

        it('whole, and also in two parts: that machine', async () => {
            const text = pem(), one = await pipe(), two = await pipe();
            expect((await Promise.all([start(one), writeFile(one, text)]))[0]).toEqual({ kind: 'machine', machine: { workstationId: ID, privateKeyPem: text } });
            const inParts = async (): Promise<void> => { const w = await open(two, 'w'); await w.write(text.slice(0, 40)); await new Promise((r) => setTimeout(r, 200)); await w.write(text.slice(40)); await w.close(); };
            expect((await Promise.all([start(two), inParts()]))[0]).toEqual({ kind: 'machine', machine: { workstationId: ID, privateKeyPem: text } });
        });

        it('one that closes early holds no key', async () => {
            const file = await pipe();
            expect((await Promise.all([reason(file), writeFile(file, pem().slice(0, 60))]))[0]).toMatch(/does not hold an Ed25519 private key/);
        });

        it('one that gives nothing, one nobody closes, and one that was read before: refused in words, after a fixed time', async () => {
            const NO_KEY = /is a pipe that gave no whole key within 1 seconds[.] A pipe gives its key once, so each start of Genie needs a new one[.]$/;
            const empty = await pipe(), held = await pipe(), used = await pipe();
            expect((await Promise.all([reason(empty), writeFile(empty, '')]))[0]).toMatch(NO_KEY);
            const hold = async () => { const w = await open(held, 'w'); await w.write(pem()); return w; };
            const [said, writer] = await Promise.all([reason(held), hold()]);
            await writer.close();
            expect(said).toMatch(NO_KEY);
            expect((await Promise.all([start(used), writeFile(used, pem())]))[0].kind).toBe('machine');
            expect(await reason(used)).toMatch(NO_KEY);
        });

        it('one that never ends is no key, and is not read for ever', async () => {
            const file = await pipe();
            const flood = async (): Promise<void> => { const w = await open(file, 'w'); try { for (;;) await w.write('x'.repeat(4096)); } catch { /* the reader is gone */ } finally { await w.close(); } };
            expect((await Promise.all([reason(file), flood()]))[0]).toMatch(/does not hold an Ed25519 private key/);
        });
    });

    it('a folder is no key file', async () => {
        const read = await managedMachineFrom({ GENIE_MACHINE_ID: ID, GENIE_MACHINE_KEY_FILE: tmpdir() }, linux);
        expect(read.kind === 'refused' && read.reason).toMatch(process.platform === 'win32' ? /not a key file|could not be read/ : /is not a key file/);
    });
});

const machine = (): ManagedMachine => ({ workstationId: ID, privateKeyPem: pem() });

describe('it is that workstation, and registers nothing', () => {
    function service(m: ManagedMachine) {
        const asked: string[] = [];
        return { asked, service: new WorkstationService({
            store: managedIdentityStore(m, TYNN), managed: true, host: () => TYNN, hostname: () => 'box', machineKey: async () => 'k',
            request: async (path) => { asked.push(path); return { ok: true, status: 200, json: async () => ({}) }; },
        }) };
    }
    it('signs with its own key, asks Tynn for no record, and gives no other Tynn that key', async () => {
        const m = machine();
        const r = service(m);
        expect(await r.service.ensure({ host: TYNN })).toEqual({ ok: true, status: 'exists', workstationId: ID });
        const data = Buffer.from('hello');
        expect(verify(null, data, createPublicKey(m.privateKeyPem), await r.service.sign(TYNN, data))).toBe(true);
        expect((await r.service.registerAgain(TYNN)).ok).toBe(false);
        expect((await r.service.ensure({ host: 'https://other.example' })).ok).toBe(false);
        expect(await r.service.identity('https://other.example')).toBeNull();
        expect(r.asked).toEqual([]);
    });
});

function account(options: { machine?: boolean } = {}) {
    const calls: string[] = [];
    const live = new Set<string>();
    const s = { reachable: true, live };
    const ports: TynnAccountPorts = {
        ...fakeTynnStorage(), credentials: plainCredentialStore, host: () => TYNN,
        ...(options.machine === false ? {} : { machine: true }),
        cookies: { set: async () => {}, get: async () => null, clear: async () => {} },
        fetch: async (url, init) => {
            if (!s.reachable) throw new Error('ENOTFOUND');
            const path = url.slice(TYNN.length);
            if (isTynnMetaCall(path, init)) return matchingTynnMeta();
            calls.push(`${init.method} ${path}`);
            const ok = [...live].some((t) => init.headers.Authorization === `Bearer ${t}`);
            const body = ok && path === '/api/v1/me' ? { id: '7', name: 'Ada', email: 'ada@example.com' } : { error: 'not found' };
            return { ok: ok && path === '/api/v1/me', status: ok && path === '/api/v1/me' ? 200 : 404, text: async () => JSON.stringify(body) };
        },
    };
    return { ports, calls, s };
}
const issued = { token: PAIRING_TOKEN, scopes: [MACHINE_SCOPE], userId: '7' };

describe('the Tynn account of a machine that signs in by itself', () => {
    it('takes the sign-in, keeps it over a restart, and is its owner’s', async () => {
        const t = account(); t.s.live.add(PAIRING_TOKEN);
        const a = await TynnAccount.open(t.ports);
        expect(await a.machineSignedIn(issued)).toEqual({ ok: true });
        expect(a.status()).toMatchObject({ signedIn: true, user: { name: 'Ada' } });
        expect(await readFile(t.ports.file, 'utf8')).not.toContain(PAIRING_TOKEN);
        const again = await TynnAccount.open(t.ports);
        expect(again.status().signedIn).toBe(true);
        expect(again.userId()).toBe('7');
    });

    it('takes no sign-in with other rights than the machine’s', async () => {
        const t = account(); t.s.live.add(PAIRING_TOKEN);
        const a = await TynnAccount.open(t.ports);
        for (const scopes of [[], PAIRING_SCOPES, [MACHINE_SCOPE, 'genie:projects']]) expect((await a.machineSignedIn({ ...issued, scopes })).ok).toBe(false);
        expect((await a.machineSignedIn({ ...issued, token: 'nonsense' })).ok).toBe(false);
        expect(a.status().signedIn).toBe(false);
        expect(t.calls).toEqual([]);
    });

    it('a code is not taken there, and signing out is done in Tynn, both said', async () => {
        const t = account(); t.s.live.add(PAIRING_TOKEN);
        const a = await TynnAccount.open(t.ports);
        await a.machineSignedIn(issued);
        expect(await a.signIn('aB3'.repeat(21) + 'x')).toEqual({ ok: false, reason: expect.stringMatching(/signs in to Tynn by itself/) });
        expect(await a.signOut()).toEqual({ ok: true, revoked: false, reason: expect.stringMatching(/its page in Tynn/) });
        expect(a.status().signedIn).toBe(true);
    });

    it('CONTROL: a person’s computer takes no such sign-in, not even one that is on its disk', async () => {
        const t = account(); t.s.live.add(PAIRING_TOKEN);
        await (await TynnAccount.open(t.ports)).machineSignedIn(issued);
        const { machine: _not, ...person } = t.ports;
        const a = await TynnAccount.open(person);
        expect(a.status().signedIn).toBe(false);
        expect((await a.machineSignedIn(issued)).ok).toBe(false);
    });
});

/** Timers that run when told. */
function clock() {
    const waiting: Array<{ ms: number; fn: () => void }> = [];
    const c = {
        at: 0, waits: [] as number[], waiting,
        schedule: (ms: number, fn: () => void) => { const w = { ms, fn }; waiting.push(w); c.waits.push(ms); return () => { const i = waiting.indexOf(w); if (i >= 0) waiting.splice(i, 1); }; },
        fire: async () => { const w = waiting.shift(); if (!w) throw new Error('nothing waits'); c.at += w.ms; w.fn(); await settle(); },
    };
    return c;
}
const settle = async () => { for (let i = 0; i < 20; i += 1) await new Promise((r) => setImmediate(r)); };

function signer(answers: SignInAnswer[]) {
    const c = clock();
    const log: string[] = [];
    let signedIn = false;
    let asked = 0;
    const listeners = new Set<() => void>();
    const set = (on: boolean) => { signedIn = on; for (const l of listeners) l(); };
    const taken: string[] = [];
    const s = new MachineSignIn({
        account: { status: () => ({ signedIn }), onChange: (l) => { listeners.add(l); return () => { listeners.delete(l); }; }, machineSignedIn: async (i) => { taken.push(i.token); set(true); return { ok: true }; } },
        ask: async () => { asked += 1; return answers.length > 1 ? answers.shift()! : answers[0]!; },
        schedule: c.schedule, now: () => c.at, log: (line) => { log.push(line); },
    });
    return { s, c, log, taken, set, asked: () => asked };
}
const YES: SignInAnswer = { kind: 'signed-in', ...issued };
const DOWN: SignInAnswer = { kind: 'no-answer', reason: 'Tynn could not be reached' };
const OUT: SignInAnswer = { kind: 'refused', error: 'signed_out_by_owner', message: 'Its owner signed this workstation out in Tynn.' };

describe('signing in without a person', () => {
    it('asks at its start, and once', async () => {
        const r = signer([YES]);
        r.s.start(); await settle();
        expect(r.taken).toEqual([PAIRING_TOKEN]);
        expect(r.c.waiting).toHaveLength(0);
        expect(r.s.why()).toBeNull();
    });

    it('signed in already (a restart): Tynn is not asked for another', async () => {
        const r = signer([YES]);
        r.set(true); r.s.start(); await settle();
        expect(r.asked()).toBe(0);
    });

    it('no answer: asks again by itself, each pause longer, never giving up; then it is in', async () => {
        const r = signer([DOWN, DOWN, DOWN, DOWN, DOWN, DOWN, YES]);
        r.s.start(); await settle();
        for (let i = 0; i < 6; i += 1) { expect(r.s.why()).toMatch(/could not be reached/); await r.c.fire(); }
        expect(r.c.waits).toEqual([5_000, 15_000, 60_000, 300_000, 300_000, 300_000]);
        expect(r.taken).toEqual([PAIRING_TOKEN]);
    });

    it('signed out by its owner: says so in Tynn’s words, asks once a minute, and is in after their click', async () => {
        const r = signer([OUT, OUT, OUT, YES]);
        r.s.start(); await settle();
        expect(r.s.why()).toBe('Its owner signed this workstation out in Tynn.');
        await r.c.fire(); await r.c.fire(); await r.c.fire();
        expect(r.c.waits).toEqual([60_000, 60_000, 60_000]);
        expect(r.taken).toEqual([PAIRING_TOKEN]);
        // The same words are written once, not each minute.
        expect(r.log.filter((l) => l.includes('signed this workstation out'))).toHaveLength(1);
    });

    it('signed in is never said with a reason why not, also while the sign-in is still being taken', async () => {
        const c = clock();
        let signedIn = false, taken: () => void = () => {};
        const s = new MachineSignIn({
            // As the account does it: it is signed in some moments before its answer is there.
            account: { status: () => ({ signedIn }), onChange: () => () => {}, machineSignedIn: () => { signedIn = true; return new Promise((done) => { taken = () => { done({ ok: true }); }; }); } },
            ask: async () => (c.waits.length === 0 ? DOWN : YES), schedule: c.schedule, now: () => c.at, log: () => {},
        });
        s.start(); await settle();
        expect(s.why()).toMatch(/could not be reached/); // CONTROL
        await c.fire();
        expect(signedIn).toBe(true);
        expect(s.why()).toBeNull();
        taken(); await settle();
        expect(s.why()).toBeNull();
        s.stop();
    });
    it('its sign-in ended while it ran: asks for a new one by itself', async () => {
        const r = signer([YES]);
        r.s.start(); await settle();
        r.c.at += 3_600_000;
        r.set(false); await settle();
        expect(r.asked()).toBe(2);
    });

    it('two machines given one identity do not take the sign-in from each other in a loop: a sign-in that did not last waits', async () => {
        const r = signer([YES]);
        r.s.start(); await settle();
        for (let i = 0; i < 3; i += 1) { r.set(false); await settle(); expect(r.asked()).toBe(i + 1); await r.c.fire(); }
        expect(r.c.waits).toEqual([5_000, 15_000, 60_000]);
    });

    it('stopped: asks no more', async () => {
        const r = signer([DOWN]);
        r.s.start(); await settle(); r.s.stop();
        expect(r.c.waiting).toHaveLength(0);
        r.set(false); await settle();
        expect(r.asked()).toBe(1);
    });
});

function tynn(status: number, body: unknown = null) {
    const sent: Array<{ url: string; method: string; headers: Record<string, string>; body: unknown }> = [];
    const calls = machineTynnCalls({
        tynnHost: `${TYNN}/`, workstationId: ID, authHeader: async () => 'Workstation 1:sig',
        fetch: async (url, init) => {
            sent.push({ url, method: String(init?.method), headers: init?.headers as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null });
            if (status === 0) throw new Error('ECONNREFUSED');
            return new Response(status === 204 ? null : JSON.stringify(body), { status });
        },
    });
    return { sent, calls };
}

describe('what the machine asks Tynn with its key', () => {
    it('a sign-in: its proof, the dated API, no body; the answer as Tynn gave it', async () => {
        const t = tynn(201, { token: PAIRING_TOKEN, scopes: [MACHINE_SCOPE], workstation_id: ID, user: { id: '7', name: 'Ada' } });
        expect(await t.calls.signIn()).toEqual(YES);
        expect(t.sent[0]).toMatchObject({ url: `${TYNN}/api/v1/workstations/${ID}/tynn-sign-in`, method: 'POST', body: null });
        expect(t.sent[0]!.headers).toMatchObject({ authorization: 'Workstation 1:sig', 'Tynn-Version': expect.any(String) });
    });
    it('409 is Tynn’s refusal in its words; a 404, a fault, silence and another machine’s answer are no answer', async () => {
        expect(await tynn(409, { error: 'signed_out_by_owner', message: 'Its owner signed this workstation out in Tynn.' }).calls.signIn()).toEqual(OUT);
        expect(await tynn(410, { error: 'gone' }).calls.signIn()).toEqual({ kind: 'refused', error: 'workstation_removed', message: 'This workstation was removed in Tynn.' });
        expect(await tynn(404).calls.signIn()).toMatchObject({ kind: 'no-answer', reason: expect.stringMatching(/did not take this workstation’s key/) });
        expect(await tynn(500).calls.signIn()).toMatchObject({ kind: 'no-answer' });
        expect(await tynn(0).calls.signIn()).toMatchObject({ kind: 'no-answer', reason: expect.stringMatching(/could not be reached/) });
        expect(await tynn(201, { token: TOKEN_2, scopes: [MACHINE_SCOPE], workstation_id: 'another', user: { id: '7' } }).calls.signIn()).toMatchObject({ kind: 'no-answer' });
    });
    it('says whether remote access is on', async () => {
        const t = tynn(204);
        expect(await t.calls.remoteAccess(true)).toBe(true);
        expect(t.sent[0]).toMatchObject({ url: `${TYNN}/api/v1/workstations/${ID}/remote-access`, method: 'PUT', body: { on: true } });
        expect(await tynn(404).calls.remoteAccess(true)).toBe(false);
        expect(await tynn(0).calls.remoteAccess(true)).toBe(false);
    });
    it('says when it was cut off (Tynn #1650); a Tynn that does not answer to it is not asked again and again', async () => {
        const t = tynn(204), ends = { order: 9, safeMode: true, ends: [5, 8] };
        expect(await t.calls.suddenEnds(ends)).toBe(true);
        expect(t.sent[0]).toMatchObject({ url: `${TYNN}/api/v1/workstations/${ID}/sudden-ends`, method: 'PUT', body: { order: 9, safe_mode: true, ends: [5, 8] } });
        expect(await tynn(404).calls.suddenEnds(ends)).toBe(true);
        for (const status of [0, 422, 429, 503]) expect(await tynn(status).calls.suddenEnds(ends)).toBe(false);
    });
    it('and it gets there over the fetch genie-host gives it', async () => {
        const sent: string[] = [];
        const send = async (url: string, init: { method: string; body?: string }) => { sent.push(`${init.method} ${new URL(url).pathname.split('/').at(-1)} ${init.body ?? ''}`); return { ok: true, status: 204, headers: { get: () => null }, text: async () => '' }; };
        const calls = machineTynnCalls({ tynnHost: TYNN, workstationId: ID, authHeader: () => 'Workstation 1:sig', fetch: relayFetchOver(send as never) });
        expect(await calls.remoteAccess(true)).toBe(true);
        expect(sent).toEqual(['PUT remote-access {"on":true}']);
    });
    it('not taken: says so in the log, with why', async () => {
        const log: string[] = [];
        const over = (fetch: () => Promise<Response>) => machineTynnCalls({ tynnHost: TYNN, workstationId: ID, authHeader: () => 'x', fetch, log: (line) => { log.push(line); } });
        await over(async () => { throw new Error('offline'); }).remoteAccess(true);
        await over(async () => new Response('{}', { status: 503 })).remoteAccess(true);
        expect(log).toEqual([expect.stringMatching(/remote access.*offline/), expect.stringMatching(/remote access.*HTTP 503/)]);
    });
});

describe('Tynn knows whether remote access is on at this machine', () => {
    function report(take = true) {
        const c = clock(); const said: string[] = [];
        const s = { id: ID as string | null, on: false, take };
        return { c, said, s, r: new RemoteAccessReport({ workstationId: () => s.id, on: () => s.on, say: async (id, on) => {
            said.push(`${id} ${on}`);
            // Said without end: held here, so that the test's own words say so and not the machine's memory.
            return said.length > 20 ? new Promise<boolean>(() => {}) : s.take;
        }, schedule: c.schedule }) };
    }
    it('said once it is registered, and at each change only', async () => {
        const t = report(); t.s.id = null;
        t.r.check(); await settle(); expect(t.said).toEqual([]);
        t.s.id = ID; t.r.check(); t.r.check(); await settle(); t.r.check(); await settle();
        t.s.on = true; t.r.check(); await settle(); t.r.check(); await settle();
        expect(t.said).toEqual([`${ID} false`, `${ID} true`]);
    });
    it('not taken: said again by itself, each pause longer, with what is true by then', async () => {
        const t = report(false);
        t.r.check(); await settle(); await t.c.fire(); t.s.on = true; t.s.take = true; await t.c.fire();
        expect(t.said).toEqual([`${ID} false`, `${ID} false`, `${ID} true`]);
        expect(t.c.waits).toEqual([15_000, 60_000]);
    });
    it('changed while it waits to say it again: said at once, and the pauses begin anew; the same keeps waiting', async () => {
        const t = report(false);
        t.r.check(); await settle(); await t.c.fire();
        t.r.check(); await settle();
        expect(t.said).toEqual([`${ID} false`, `${ID} false`]);
        t.s.on = true; t.r.check(); await settle();
        expect(t.said.at(-1)).toBe(`${ID} true`);
        expect(t.c.waits).toEqual([15_000, 60_000, 15_000]);
        // The wait for the old one is over: one is left, and it says what is true.
        t.s.take = true; await t.c.fire();
        expect(t.said).toEqual([`${ID} false`, `${ID} false`, `${ID} true`, `${ID} true`]);
        expect(t.c.waiting).toEqual([]);
    });
    it('changed and changed back while Tynn does not answer: said again, for the first may have arrived', async () => {
        const t = report();
        t.r.check(); await settle();
        t.s.take = false; t.s.on = true; t.r.check(); await settle();
        t.s.take = true; t.s.on = false; t.r.check(); await settle();
        expect(t.said).toEqual([`${ID} false`, `${ID} true`, `${ID} false`]);
    });
    it('changed while a try that fails is under way: the change does not wait for the next one', async () => {
        const t = report(false);
        t.r.check(); t.s.on = true; t.r.check(); await settle();
        expect(t.said).toEqual([`${ID} false`, `${ID} true`]);
        expect(t.c.waits).toEqual([15_000, 15_000]);
    });
    it('changed while it was being said: the change is said too', async () => {
        const t = report();
        t.r.check(); t.s.on = true; t.r.check(); await settle();
        expect(t.said.at(-1)).toBe(`${ID} true`);
    });
});

describe('it can be reached whether or not it is signed in', () => {
    function rig(managed: boolean) {
        const starts: string[] = [];
        const ports: RelayHostServicePorts = {
            account: () => ({ host: () => TYNN, status: () => ({ signedIn: false }), request: async () => { throw new Error('signed out'); } }) as never,
            workstation: { identity: async () => ({ workstationId: ID, fingerprint: 'fp' }), ensure: async () => ({ ok: true, status: 'exists', workstationId: ID }), legacyDone: async () => null },
            enabled: () => true, readOwn: async () => ({ answered: false, words: 'no answer (HTTP 503)' }),
            start: (i) => { starts.push(i.workstationId); return { status: () => ({ state: 'connecting' }), stop: () => { starts.push('stop'); }, revalidate: async () => {}, judge: () => {} }; },
            onChange: () => {}, ...(managed ? { managed: true } : {}),
        };
        return { starts, service: new RelayHostService(ports) };
    }
    it('signed out of Tynn, a machine with its own key still answers its owner; a person’s computer does not', async () => {
        const cloud = rig(true); await cloud.service.register(); await cloud.service.register();
        expect(cloud.starts).toEqual([ID]);
        expect(cloud.service.status().workstation).toMatchObject({ registered: true, workstationId: ID });
        const person = rig(false); await person.service.register();
        expect(person.starts).toEqual([]);
    });
});

/*
 * WHAT IT WAS GIVEN IS NOT MISSING. Its key is in a file and its sign-in is asked for by itself, so an empty keychain is no reason to ask
 * its owner to register it again or to paste a code (seen in the picture of its own window, 2026-12-30).
 */
describe('what the host asks its person to put back', () => {
    const asked = async (managed: boolean) => {
        const dir = await mkdtemp(join(tmpdir(), 'genie-attach-')); dirs.push(dir);
        const host = await AttachHost.open({ file: join(dir, 'attach-report.json'), attach: { kind: 'another-machine', notRemoved: [] }, secrets: fakeKeychain(), mailInboxIds: async () => [] });
        const no = async () => {};
        await host.wire({
            managed, tynn: () => ({ onRecord: true, signedIn: false }), githubLogin: () => 'sample-person', agentKeys: async () => [], workstation: async () => ({ id: ID, secret: `workstation/${TYNN}` }),
            deviceUrls: () => [], sites: () => 0, engines: () => 0, tynnWorkstationsUrl: `${TYNN}/account/workstations`,
            act: { tynnSignIn: no, githubSignIn: no, agentKey: async () => ({ ok: false, reason: 'no' }), workstationRegister: async () => ({ ok: false, reason: 'no' }) },
        });
        return host.view().map((i) => i.title);
    };
    it('a cloud workstation: neither to register it nor to sign it in to Tynn; the rest as anywhere', async () => {
        const person = await asked(false), cloud = await asked(true);
        expect(person, 'CONTROL').toEqual(expect.arrayContaining(['Register this machine with Tynn again', 'Sign in to Tynn again', 'Sign in to GitHub again']));
        expect(cloud).toEqual(person.filter((t) => !/Tynn again$/.test(t)));
        expect(cloud).toContain('Sign in to GitHub again');
    });
});

describe('genie-host is wired to it', () => {
    it('takes the identity before it binds, and gives it to the account, the registration, the relay and the lock', async () => {
        const host = await readFile('src/main/genie-host.ts', 'utf8');
        const at = (text: string) => { const i = host.indexOf(text); expect(i, text).toBeGreaterThan(0); return i; };
        expect(at('managedMachineFrom(process.env')).toBeLessThan(at('await listenOnce(server, endpoint)'));
        at('delete process.env[name]');
        at("...(managed ? { machine: true as const } : {})");
        at('managedIdentityStore(managed, TYNN_HOST)');
        at('enabled: () => remoteOn()');
        at('new MachineSignIn({');
        at('new RemoteAccessReport({');
        expect(host.slice(at('attachHost.wire({'), at('attachHost.wire({') + 200)).toContain('managed: managed !== null,');
        at('cloud: () => managed !== null || relayHostService.cloud()');
    });
});
