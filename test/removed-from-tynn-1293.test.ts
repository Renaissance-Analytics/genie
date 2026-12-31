import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { crashReportHost } from '../src/main/crash-report-host.js';
import { RelayHostService } from '../src/main/relay-host-service.js';
import type { RelaySocket } from '../src/main/relay-wire.js';
import { relayHostPorts, startRelayHost, WorkstationRemovedError, type RelayHostStatus } from '../src/main/tynn-network.js';
import { generateHostKeypair, workstationKeyStore } from '../src/main/workstation-identity.js';
import { readWorkstationRoleOutcome } from '../src/main/workstation-role-reader.js';
import { WorkstationService } from '../src/main/workstation-service.js';
import { fakeKeychain } from './helpers/tynn-storage.js';

/**
 * A MACHINE TAKEN OFF TYNN STAYS OFF (Tynn #1293). Tynn says it in two ways and Genie hears no third: `removed: true` about this
 * sign-in's own machine, and 410 `workstation_removed` (Tynn #1321) to a call this machine makes for itself. It is kept, for that
 * Tynn, until somebody adds the machine again; a new sign-in does not put it back. The machine and its names are made up.
 */
const HOST = 'https://tynn.example', OTHER = 'https://other.example';
const GONE = { error: 'workstation_removed', message: 'This machine was removed from Tynn. Sign in to Tynn on it to add it again.' };
type Said = { status: number; body?: unknown } | 'no-answer';
/** What is NOT a removal, one by one. */
const NOT_REMOVED: readonly [string, Said][] = [
    ['another 410', { status: 410, body: { error: 'link_expired', message: 'Gone.' } }], ['a 410 that says nothing', { status: 410 }], ['a 404', { status: 404, body: { message: 'Not Found' } }],
    ['the word with another status', { status: 409, body: GONE }], ['Tynn is down', { status: 503, body: { message: 'Down.' } }], ['no answer', 'no-answer'], ['signed out', { status: 401 }],
];
const res = (said: Said) => { if (said === 'no-answer') throw new Error('the network is not there'); return { ok: said.status < 300, status: said.status, headers: new Headers(), json: async () => { if (said.body === undefined) throw new Error('not JSON'); return said.body; } }; };

let dir: string, file: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-removed-1293-')); file = join(dir, 'workstation.json'); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

/** genie-host's registration against a Tynn that answers as told. `ticket`: what a call signed with this machine's key is answered. */
function rig(tynn: { me?: Said; ticket?: Said; register?: Said } = {}) {
    const said = { me: { status: 200, body: { workstation: null, removed: false, role: null } } as Said, ticket: { status: 200, body: { ticket: 't', relay_endpoint: 'wss://relay.example' } } as Said,
        register: { status: 201, body: { workstation: { id: 'ws_new' }, enrollment: { workstation_id: 'ws_new', secret: 's3cret' } } } as Said, ...tynn };
    const asked: string[] = [], bodies: Record<string, unknown>[] = [], keychain = fakeKeychain(), store = workstationKeyStore(file, keychain);
    const request = async (path: string, init: { method: string; body?: unknown }) => {
        asked.push(`${init.method} ${path.replace('/api/v1/workstations/', '')}`);
        if (path.endsWith('/me')) return res(said.me);
        if (path.endsWith('/self-register')) { bodies.push(init.body as Record<string, unknown>); return res(said.register); }
        return path.endsWith('/enroll') ? res({ status: 200, body: {} }) : res({ status: 404 });
    };
    const service = () => new WorkstationService({
        store, request: request as never, host: () => HOST, hostname: () => 'studio', machineKey: async () => 'a'.repeat(64),
        removedAtTynn: (host, workstationId, authHeader) => relayHostPorts({ tynnHost: host, workstationId, authHeader: () => authHeader, fetch: (async () => { asked.push('signed'); return res(said.ticket); }) as never })
            .ticket().then(() => false, (error: unknown) => error instanceof WorkstationRemovedError),
    });
    return { said, asked, bodies, store, service, keychain, known: () => store.write(HOST, { workstationId: 'ws_old', privateKeyPem: generateHostKeypair().privateKeyPem }) };
}
const registered = (asked: readonly string[]) => asked.filter((a) => a === 'POST self-register').length;

describe('this machine\'s record at Tynn', () => {
    it('Tynn says this sign-in\'s machine is removed: kept, and not registered; the next start does not ask', async () => {
        const r = rig({ me: { status: 200, body: { workstation: { id: 'ws_old' }, removed: true, role: 'drone' } } });
        await r.known();
        expect(await r.service().ensure({ host: HOST })).toMatchObject({ ok: false, removed: true });
        expect(registered(r.asked)).toBe(0);
        r.asked.length = 0;
        expect(await r.service().ensure({ host: HOST })).toMatchObject({ ok: false, removed: true });
        expect(r.asked).toEqual([]);
    });
    it('a new sign-in that Tynn ties to nothing: asked once with the machine\'s own key before anything is registered', async () => {
        const r = rig({ ticket: { status: 410, body: GONE } });
        await r.known();
        expect(await r.service().ensure({ host: HOST })).toMatchObject({ ok: false, removed: true });
        expect(r.asked).toEqual(['GET me', 'signed']);
        // With Genie 1's record still to be settled there is no question about this sign-in first.
        const old = rig({ ticket: { status: 410, body: GONE } });
        await old.known();
        expect(await old.service().ensure({ host: HOST, legacy: { workstationId: 'ws_genie1', privateKeyPem: null } })).toMatchObject({ ok: false, removed: true });
        expect(old.asked).toEqual(['signed']);
    });
    it.each(NOT_REMOVED)('%s is not a removal: it is registered as before', async (_name, ticket) => {
        const r = rig({ ticket });
        await r.known();
        expect(await r.service().ensure({ host: HOST })).toMatchObject({ ok: true, workstationId: 'ws_new' });
        expect(r.asked).toEqual(['GET me', 'signed', 'POST self-register', 'POST ws_new/enroll']);
        expect(await r.store.removed!(HOST)).toBe(false);
    });
    it.each<[string, Said]>([['a 404', { status: 404 }], ['a 410', { status: 410, body: GONE }], ['Tynn is down', { status: 503 }], ['no answer', 'no-answer'], ['half an answer', { status: 200, body: 'a page' }],
        ['another machine\'s removal', { status: 200, body: { workstation: { id: 'ws_other' }, removed: true } }], ['not quite true', { status: 200, body: { workstation: { id: 'ws_old' }, removed: 'yes' } }]])('who this sign-in is: %s is not a removal', async (_name, me) => {
        const r = rig({ me });
        await r.known();
        expect(await r.service().ensure({ host: HOST })).toMatchObject({ ok: true });
        expect(await r.store.removed!(HOST)).toBe(false);
    });
    it('a machine that never was on this Tynn is not asked about', async () => {
        const r = rig();
        expect(await r.service().ensure({ host: HOST })).toMatchObject({ ok: true, workstationId: 'ws_new' });
        expect(r.asked).toEqual(['POST self-register', 'POST ws_new/enroll']);
    });
    it('kept for that Tynn alone, and only for the machine it was said of', async () => {
        const r = rig();
        await r.known();
        await r.store.write(OTHER, { workstationId: 'ws_there', privateKeyPem: generateHostKeypair().privateKeyPem });
        const service = r.service();
        await service.markRemoved(HOST, 'ws_older_still');
        expect(await r.store.removed!(HOST)).toBe(false);
        // The record asks for itself too, whoever writes to it.
        await r.store.markRemoved!(HOST, 'ws_older_still');
        expect(await r.store.removed!(HOST)).toBe(false);
        await service.markRemoved(HOST, 'ws_old');
        expect([await r.store.removed!(HOST), await r.store.removed!(OTHER)]).toEqual([true, false]);
        expect(JSON.parse(await readFile(file, 'utf8'))[HOST]).toMatchObject({ workstationId: 'ws_old' });
    });
    it('a record that cannot be read is not written over by a removal', async () => {
        const r = rig();
        await writeFile(file, '{ half');
        await r.service().markRemoved(HOST, 'ws_old');
        expect(await readFile(file, 'utf8')).toBe('{ half');
    });
    it('added again: registered with its old key, which Tynn gives no weight for a removed machine; then it is there for good', async () => {
        const r = rig({ me: { status: 200, body: { workstation: { id: 'ws_old' }, removed: true } }, ticket: { status: 410, body: GONE } });
        await r.known();
        const service = r.service();
        await service.ensure({ host: HOST });
        r.asked.length = 0;
        expect(await service.addAgain(HOST)).toMatchObject({ ok: true, workstationId: 'ws_new' });
        expect(r.asked).toEqual(['POST self-register', 'POST ws_new/enroll']);
        expect(r.bodies[0]).toMatchObject({ machine_key: 'a'.repeat(64), proof: { workstation_id: 'ws_old' } });
        expect([await r.store.removed!(HOST), (await r.service().identity(HOST))?.workstationId]).toEqual([false, 'ws_new']);
    });
    it('added again when it was put back on Tynn meanwhile: it is the same machine', async () => {
        const r = rig({ register: { status: 200, body: { workstation: { id: 'ws_old' }, enrollment: null } } });
        await r.known(); await r.service().markRemoved(HOST, 'ws_old');
        expect(await r.service().addAgain(HOST)).toMatchObject({ ok: true, workstationId: 'ws_old' });
        expect(await r.store.removed!(HOST)).toBe(false);
    });
    it.each<[string, Said]>([['Tynn is down', { status: 503, body: { message: 'Down.' } }], ['no answer', 'no-answer'], ['signed out', { status: 401 }]])('adding it again fails (%s): it is still off Tynn', async (_name, register) => {
        const r = rig({ register });
        await r.known(); await r.service().markRemoved(HOST, 'ws_old');
        expect(await r.service().addAgain(HOST)).toMatchObject({ ok: false, reason: expect.stringMatching(/./) });
        expect(await r.store.removed!(HOST)).toBe(true);
    });
    it('added twice, one after the other: one registration', async () => {
        const r = rig();
        await r.known(); await r.service().markRemoved(HOST, 'ws_old');
        const service = r.service();
        expect((await Promise.all([service.addAgain(HOST), service.addAgain(HOST)])).map((a) => a.ok)).toEqual([true, true]);
        expect(registered(r.asked)).toBe(1);
    });
    it('the key that is gone is not a way around it', async () => {
        const r = rig();
        await r.known(); await r.service().markRemoved(HOST, 'ws_old');
        r.keychain.held.clear();
        expect(await r.service().registerAgain(HOST)).toMatchObject({ ok: false, reason: expect.stringMatching(/removed from Tynn/) });
        expect(registered(r.asked)).toBe(0);
        expect(await r.service().addAgain(HOST)).toMatchObject({ ok: true, workstationId: 'ws_new' });
    });
});

describe('the calls this machine signs', () => {
    const ticket = (said: Said) => relayHostPorts({ tynnHost: HOST, workstationId: 'ws_old', authHeader: () => 'Workstation 1:x', fetch: (async () => res(said)) as never }).ticket().then(() => 'a ticket', (error: unknown) => (error instanceof WorkstationRemovedError ? 'removed' : 'refused'));
    it('a removal is that status with that word', async () => { expect(await ticket({ status: 410, body: GONE })).toBe('removed'); });
    it.each(NOT_REMOVED)('%s is a refusal', async (_name, said) => { expect(await ticket(said)).toBe('refused'); });
    const start = (tickets: () => Promise<{ ticket: string; relayEndpoint: string }>, statuses: RelayHostStatus[], onRemoved: () => void) => startRelayHost({
        ports: { ticket: tickets, keys: async () => [], introspect: async () => false }, socket: (() => { throw new Error('no socket is opened here'); }) as never, workstationId: 'ws_old', fingerprint: 'fp', sign: (d) => d,
        signedInHere: () => null, onStatus: (s) => statuses.push(s), onRemoved, ticketRetry: { minMs: 1, maxMs: 1 } });
    it('the link ends and is not tried again; anything else is tried again', async () => {
        const removed = vi.fn(), asked = vi.fn(async () => { throw new WorkstationRemovedError('removed'); }), statuses: RelayHostStatus[] = [];
        const link = start(asked, statuses, removed);
        await vi.waitFor(() => expect(removed).toHaveBeenCalledTimes(1));
        await new Promise((r) => setTimeout(r, 30));
        expect([asked.mock.calls.length, link.status().state]).toEqual([1, 'unavailable']);
        const down = vi.fn(async () => { throw new Error('Down.'); }), again = start(down, [], removed);
        await vi.waitFor(() => expect(down.mock.calls.length).toBeGreaterThan(2));
        again.stop();
        expect(removed).toHaveBeenCalledTimes(1);
    });
    it('a link that was dialled already: refused so when it is dialled again, the link ends and is not tried again', async () => {
        const removed = vi.fn(), statuses: RelayHostStatus[] = [];
        let opened = 0, asked = 0;
        const ticket = async () => { asked += 1; if (asked > 1) throw new WorkstationRemovedError('removed'); return { ticket: 'ticket-1', relayEndpoint: 'wss://relay.example' }; };
        const link = startRelayHost({
            ports: { ticket, keys: async () => [], introspect: async () => false }, workstationId: 'ws_old', fingerprint: 'fp', sign: (d) => d, signedInHere: () => null,
            onStatus: (s) => statuses.push(s), onRemoved: removed, reconnect: { minMs: 1, maxMs: 1 },
            // A relay that hangs up on whoever dials it.
            socket: () => {
                opened += 1;
                const socket: RelaySocket = { readyState: 1, send: () => {}, close: () => {}, onopen: null, onmessage: null, onclose: null, onerror: null };
                setTimeout(() => socket.onclose?.({}), 0);
                return socket;
            },
        });
        await vi.waitFor(() => expect(removed).toHaveBeenCalledTimes(1));
        await new Promise((r) => setTimeout(r, 30));
        expect([asked, opened, link.status()]).toEqual([2, 1, { state: 'unavailable', reason: 'removed', last: true }]);
        link.stop();
        expect(removed).toHaveBeenCalledTimes(1);
    });
    it('a crash report is one of them', async () => {
        const removed = vi.fn();
        let sent = 0;
        const send = async (said: Said) => {
            const host = crashReportHost({
                view: () => null, notice: () => ({ at: 1, hangs: 1, agents: [] }), agents: () => [], workspaceNames: () => [], genieVersion: '2.0.0', os: 'linux', arch: 'x64', tynnHost: HOST,
                identity: async () => ({ workstationId: 'ws_old' }), authHeader: async () => 'Workstation 1:x', fetch: async () => { sent += 1; return res(said); }, onRemoved: removed });
            await host.send(host.draft().text, '').catch(() => null);
        };
        await send({ status: 410, body: { error: 'link_expired' } }); await send({ status: 404 });
        expect(removed).not.toHaveBeenCalled();
        await send({ status: 410, body: GONE });
        expect([removed.mock.calls, sent]).toEqual([[['ws_old']], 3]);
    });
});

describe('genie-host', () => {
    function relay(over: { removed?: boolean; role?: unknown; enabled?: boolean } = {}) {
        const s = { removed: over.removed ?? false, scheduled: 0 }, calls: string[] = [];
        const service = new RelayHostService({
            account: () => ({ host: () => HOST, status: () => ({ signedIn: true }), request: async () => res({ status: 200, body: {} }) as never }),
            workstation: {
                identity: async () => ({ workstationId: 'ws_old', fingerprint: 'fp' }), legacyDone: async () => null,
                ensure: async () => { calls.push('ensure'); return s.removed ? { ok: false, removed: true, reason: 'This computer was removed from Tynn' } : { ok: true, status: 'exists', workstationId: 'ws_old' }; },
                markRemoved: async (host, id) => { calls.push(`mark ${host} ${id}`); s.removed = true; },
                addAgain: async () => { calls.push('add'); s.removed = false; return { ok: true, status: 'enrolled', workstationId: 'ws_old' }; },
            },
            enabled: () => over.enabled ?? true, readRole: async () => (over.role ?? 'pilot') as never,
            start: () => { calls.push('start'); return { status: () => ({ state: 'connecting' }), stop: () => { calls.push('stop'); }, revalidate: async () => {} }; },
            onChange: () => {}, schedule: () => { s.scheduled += 1; return () => {}; },
        });
        return { service, calls, s };
    }
    it('narrowed at Tynn: known at once, though Tynn cannot be asked what it is', async () => {
        const r = relay({ role: 'pilot' });
        await r.service.readRole();
        expect(r.service.said()).toBe('pilot');
        r.service.nowRestricted();
        expect([r.service.said(), r.service.role()]).toEqual(['drone', 'drone']);
    });
    it('removed: said so, its link to Tynn ends, and nothing tries to register it by itself', async () => {
        const r = relay();
        await r.service.register();
        await r.service.removed('ws_old');
        expect(r.calls).toEqual(['ensure', 'start', `mark ${HOST} ws_old`, 'ensure', 'stop']);
        expect(r.service.status().workstation).toMatchObject({ registered: false, removed: true });
        expect(r.s.scheduled).toBe(0);
    });
    it('removed while a registration is under way: that one does not put it back', async () => {
        const r = relay(), under = r.service.register();
        await Promise.all([under, r.service.removed('ws_old')]);
        expect(r.service.status()).toMatchObject({ workstation: { registered: false, removed: true }, relay: { state: 'off' } });
    });
    it('added again: registered, and reachable as before', async () => {
        const r = relay({ removed: true });
        await r.service.register();
        expect(await r.service.addAgain()).toEqual({ ok: true });
        expect(r.service.status().workstation).toMatchObject({ registered: true, workstationId: 'ws_old' });
        expect(r.calls.at(-1)).toBe('start');
    });
    it('Tynn says it when the role is read', async () => {
        const said = async (body: unknown) => (await readWorkstationRoleOutcome(async () => res({ status: 200, body }) as never)).removed;
        expect([await said({ workstation: { id: 'ws_old' }, removed: true, role: 'drone' }), await said({ workstation: { id: 'ws_old' }, removed: false, role: 'drone' }), await said({ role: 'drone' })]).toEqual([{ workstationId: 'ws_old' }, undefined, undefined]);
        const r = relay({ role: { role: 'drone', removed: { workstationId: 'ws_old' } } });
        await r.service.register();
        await vi.waitFor(() => expect(r.service.status().workstation).toMatchObject({ removed: true }));
        const other = relay({ role: { role: 'drone', removed: { workstationId: 'ws_other' } } });
        await other.service.register(); await new Promise((d) => setTimeout(d, 5));
        expect(other.service.status().workstation).toMatchObject({ registered: true });
    });
});
