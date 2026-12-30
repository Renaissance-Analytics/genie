import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { inMemoryPair, parseMessage, type ClientTransport, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { machineFeatureSnapshot } from '../src/main/feature-machine.js';
import { cloudNeverLocks, hostRemoteApi, RemoteAccessHost, RemoteAccessService } from '../src/main/remote-access-host.js';
import { RemoteAccessReplica } from '../src/main/remote-access-replica.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RelayHostService } from '../src/main/relay-host-service.js';
import { readWorkstationRoleOutcome } from '../src/main/workstation-role-reader.js';
import { ConnectedHereBanner } from '../src/renderer/components/ConnectedHereBanner.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type RemoteSection } from '../src/renderer/features.js';

/**
 * A CLOUD MACHINE NEVER LOCKS (Tynn #1323). It is only ever reached from somewhere else, so Genie's own lock would leave nobody
 * a way to change anything there. Only Tynn's word makes a machine a cloud machine: not known lifts nothing and refuses nothing,
 * and a person's own computer locks as before. The names are made up.
 */
const NEVER = 'studio runs in the cloud and is only reached from somewhere else, so changes to it are never blocked. To keep somebody out, take their access away.';

function client(t: ClientTransport) {
    const inbox: WireMessage[] = [], waiters: Array<(m: WireMessage) => void> = [];
    t.onMessage((text) => { const r = parseMessage(text); if (!r.ok) throw new Error(r.reason); const w = waiters.shift(); if (w) w(r.message); else inbox.push(r.message); });
    const next = () => (inbox.length > 0 ? Promise.resolve(inbox.shift()!) : new Promise<WireMessage>((r) => waiters.push(r)));
    let id = 0;
    return { next, hello: async (auth: unknown) => { t.send(JSON.stringify({ kind: 'hello', auth, label: 'Sample phone' })); return next(); }, call: async (method: string, ...args: unknown[]) => { t.send(JSON.stringify({ kind: 'call', id: ++id, method, args })); return next(); } };
}

let home = '', token = '', connections: Array<(c: ServerConnection) => void> = [], host: RemoteAccessHost;
const now = () => 1_000_000;
beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), 'genie-cloud-1323-'));
    const devices = await DeviceStore.open(home, { now, random: () => 'tok-sample' });
    token = devices.pair('Sample phone').token;
    await devices.flushed();
    connections = [];
    const api = hostRemoteApi({ hostName: 'studio', own: {}, alone: () => ({ invoke: async (method, args) => {
        // As the settings' own lock goes: through the same RemoteAccessHost.
        if (method === 'features.act' && (args[0] as { kind: string }).kind === 'remote.lock') host.lock();
        return { ok: true };
    }, onEvent: () => () => {}, workspaceOfAgent: () => null }) });
    host = await RemoteAccessHost.open({ home, hostName: 'studio', api, transport: { onConnection: (cb) => { connections.push(cb); return () => {}; } }, now });
});
afterEach(async () => { await host.close(); await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const connect = async () => { const pair = inMemoryPair(); for (const cb of connections) cb(pair.server); const c = client(pair.client); await c.hello({ kind: 'token', token }); return c; };

describe('what Tynn says this machine is', () => {
    const read = (body: unknown, status = 200) => readWorkstationRoleOutcome(async () => ({ ok: status < 300, status, json: async () => body }));
    it('its own word alone: is_local false is a cloud machine, true is not', async () => {
        expect(await read({ role: 'drone', workstation: { id: 'ws_1', is_local: false } })).toMatchObject({ role: 'drone', cloud: true });
        expect(await read({ role: 'pilot', workstation: { id: 'ws_1', is_local: true } })).toMatchObject({ cloud: false });
    });
    it.each<[string, unknown, number]>([['an older Tynn, without it', { role: 'pilot', workstation: { id: 'ws_1' } }, 200], ['bound to nothing', { role: null, workstation: null }, 200], ['not quite false', { role: 'pilot', workstation: { id: 'ws_1', is_local: 0 } }, 200],
        ['a refusal', { role: 'drone', workstation: { id: 'ws_1', is_local: false } }, 503]])('%s: not known', async (_name, body, status) => {
        expect(await read(body, status)).not.toHaveProperty('cloud');
    });

    const service = (answers: unknown[], signedIn = () => true) => {
        let changes = 0;
        const s = new RelayHostService({
            account: () => ({ host: () => 'https://tynn.example', status: () => ({ signedIn: signedIn() }), request: async () => { throw new Error('not asked'); } }),
            workstation: { identity: async () => null, ensure: async () => ({ ok: false, reason: 'not here' }), legacyDone: async () => null } as never,
            enabled: () => false, start: () => { throw new Error('no link'); }, onChange: () => {}, onCloud: () => { changes += 1; },
            readRole: async () => { const a = answers.shift(); if (a instanceof Error) throw a; return a as never; },
        });
        return { s, changes: () => changes };
    };
    it('is told on when that changed, and only then', async () => {
        const { s, changes } = service([{ role: 'drone' }, { role: 'drone', cloud: true }, { role: 'drone', cloud: true }, { role: 'pilot', cloud: true }]);
        await s.readRole();
        expect([s.cloud(), changes()]).toEqual([null, 0]);
        await s.readRole();
        expect([s.cloud(), changes()]).toEqual([true, 1]);
        await s.readRole(); await s.readRole();
        expect([s.role(), changes()]).toEqual(['pilot', 1]);
    });
    it('is kept while Tynn does not answer or nobody is signed in, and changed only by its word', async () => {
        let signedIn = true;
        const { s } = service([{ role: 'drone', cloud: true }, new Error('no network'), { role: null }, { role: 'pilot', cloud: false }], () => signedIn);
        await s.readRole(); await s.readRole();
        expect(s.cloud()).toBe(true);
        await s.readRole();
        expect(s.cloud()).toBe(true);
        signedIn = false; await s.readRole(); signedIn = true;
        expect(s.cloud()).toBe(true);
        await s.readRole();
        expect(s.cloud()).toBe(false);
    });
});

describe('blocked changes on a cloud machine', () => {
    const cloud = (is: boolean | null) => { const said: string[] = []; cloudNeverLocks(host, is, (m) => said.push(m)); return said; };

    it('one set before Tynn said so is lifted, the log says it once, and whoever is connected can change things again', async () => {
        const owner = await connect();
        host.lock();
        expect(await owner.call('prompt', 'agent_a', 'x')).toMatchObject({ ok: false, reason: 'Changes from other machines are blocked on this Genie' });
        let told = 0;
        const off = host.onChange(() => { told += 1; });
        expect(cloud(true)).toEqual(['remote: changes are allowed on studio again: Tynn says it is a cloud machine, where they are never blocked']);
        expect(host.status()).toMatchObject({ locked: false, neverLocks: true });
        expect(told).toBeGreaterThan(0);
        expect(cloud(true)).toEqual([]);
        off();
        expect(await owner.call('baton.take')).toMatchObject({ ok: true });
        expect(await owner.call('prompt', 'agent_a', 'x')).toMatchObject({ ok: true });
    });
    it('the windows are told although nothing was locked: they stop offering it', () => {
        let told = 0;
        const off = host.onChange(() => { told += 1; });
        expect(cloud(true)).toEqual([]);
        expect(told).toBe(1);
        cloud(true);
        expect(told).toBe(1);
        off();
    });
    it('every way to lock it is refused, with why', async () => {
        cloud(true);
        const owner = await connect(), service = new RemoteAccessService(host, { switch: {} as never, send: () => {} });
        expect(await owner.call('host.lock')).toMatchObject({ ok: false, reason: NEVER });
        await owner.call('baton.take');
        expect(await owner.call('features.act', { kind: 'remote.lock' })).toMatchObject({ ok: false, reason: NEVER });
        await expect(service.call('w1', 'lock', [])).rejects.toThrow(NEVER);
        expect(host.status().locked).toBe(false);
        // Unlock does no harm, and an older window may still ask for it.
        expect(await owner.call('host.unlock')).toMatchObject({ ok: true });
    });
    it.each<[string, boolean | null]>([['a person\'s own computer', false], ['not known', null]])('%s: the lock stays, and can be set', async (_name, is) => {
        host.lock();
        expect(cloud(is)).toEqual([]);
        expect(host.status().locked).toBe(true);
        expect(host.status()).not.toHaveProperty('neverLocks');
        host.unlock();
        const owner = await connect();
        expect(await owner.call('host.lock')).toMatchObject({ ok: true, value: { locked: true } });
    });
    it('what was a cloud machine and is one no more locks again', () => {
        cloud(true); cloud(false);
        host.lock();
        expect(host.status().locked).toBe(true);
    });
    it('one person\'s connection still ends there', async () => {
        cloud(true);
        const owner = await connect();
        expect(host.status().connections).toHaveLength(1);
        expect(host.revokeDevice(host.status().devices[0]!.id)).toBe(true);
        expect(await owner.next()).toMatchObject({ kind: 'refused', reason: 'this device is not paired with studio any more' });
        expect(host.status().connections).toHaveLength(0);
    });
    it('genie-host asks after every answer of Tynn, and the log is its own', () => {
        const src = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(src).toMatch(/onCloud: \(\) => applyCloud\(\),/);
        expect(src).toMatch(/applyCloud = \(\) => \{ cloudNeverLocks\(remoteAccessHost, managed !== null \|\| relayHostService\.cloud\(\), say\); machineLock\.look\(\); \};\s+applyCloud\(\);/);
        expect(src).toMatch(/return \{ role: outcome\.role, unbound: outcome\.unbound === true, removed: outcome\.removed, cloud: outcome\.cloud \};/);
    });
    it('a window reads it from its genie-host; an older one says nothing of it', async () => {
        const replica = new RemoteAccessReplica('studio', async () => host.status());
        expect(replica.neverLocks()).toBe(false);
        await replica.refresh();
        expect(replica.neverLocks()).toBe(false);
        cloud(true);
        await replica.refresh();
        expect(replica.neverLocks()).toBe(true);
    });
    it('and it is in what a window is given to draw', async () => {
        const replica = new RemoteAccessReplica('studio', async () => host.status());
        const drawn = () => machineFeatureSnapshot({ remote: replica, pairing: replica.pairing, pluginsDir: '', catalogDefinitions: () => [], settings: { snapshot: () => ({}) }, plugins: { list: () => [] }, integrations: () => ({}) } as never, {} as never, {}).remote;
        await replica.refresh();
        expect(drawn()).not.toHaveProperty('neverLocks');
        cloud(true);
        await replica.refresh();
        expect(drawn()).toMatchObject({ locked: false, neverLocks: true });
    });
});

describe('the two places that offer Block changes', () => {
    const remote = (over: Partial<RemoteSection> = {}): RemoteSection => ({ host: 'studio', url: null, unavailable: null, locked: false, pin: null, devices: [], enabled: true, firewall: false,
        connections: [{ id: 'c1', label: 'Sample phone', isOwner: true, workspaceId: null, driving: true }], ...over });
    const page = (r: RemoteSection) => renderToStaticMarkup(<SettingsSurface data={{ ...EMPTY_FEATURES, settings: { values: {} }, remote: r }} onAction={() => {}} onNavigate={() => {}} section="remote" workspaces={[]} />);
    const banner = (r: RemoteSection) => renderToStaticMarkup(<ConnectedHereBanner remote={r} onAction={() => {}} onNavigate={() => {}} />);

    it('a cloud machine: neither does, and the rest of both stays', () => {
        const cloud = remote({ neverLocks: true });
        expect(page(cloud)).not.toMatch(/>Block changes<|Refuses changes|data-remote-lock/);
        expect(page(cloud)).toMatch(/data-connection="c1"/);
        expect(banner(cloud)).not.toContain('connected-here-lock');
        expect(banner(cloud)).toMatch(/data-connected-mode="Sample phone"/);
        expect(banner(cloud)).toContain('connected-here-manage');
    });
    it('a person\'s own computer, and one it is not known of: both do, and Allow changes when they are blocked', () => {
        for (const r of [remote(), remote({ neverLocks: false })]) {
            expect(page(r)).toMatch(/data-remote-lock[\s\S]*>Block changes</);
            expect(banner(r)).toContain('connected-here-lock');
        }
        expect(page(remote({ locked: true }))).toMatch(/>Allow changes</);
        expect(banner(remote({ locked: true }))).toContain('connected-here-unlock');
    });
    it('the settings menu folded to its icons is as wide as its column, so it does not scroll sideways', () => {
        const src = readFileSync(new URL('../src/renderer/components/FeatureSurfaces.tsx', import.meta.url), 'utf8');
        expect(src).toMatch(/<Sidebar embedded navLabel="Settings" keyboardNav collapsed=\{narrow\} className="w-full">/);
    });
});
