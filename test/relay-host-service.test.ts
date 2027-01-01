import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { genieCatalog, RELAY_HOST_ELEMENT } from '../src/main/genie-catalog.js';
import { RelayHostService, type RelayHostServicePorts } from '../src/main/relay-host-service.js';
import { startRelayHost, type RelayHostStatus } from '../src/main/tynn-network.js';
import { TynnUnreached } from '../src/main/tynn-unreached.js';
import type { OwnWorkstation } from '../src/main/own-workstation-reader.js';

/*
 * THIS MACHINE ON THE TYNN RELAY, AS A HOST, IS GENIE-HOST'S (Tynn #410, host split P5d.3). Its registration with Tynn and the
 * relay link run with every window closed. A window reads them; it hands over Genie 1's record,
 * which only a window can open, so Tynn can settle that once.
 */

const TYNN = 'https://tynn.test';
const ANSWERED: OwnWorkstation = { answered: true, words: 'this workstation' }, SILENT: OwnWorkstation = { answered: false, words: 'no answer (HTTP 503)' };
const LEGACY = { workstationId: 'ws_genie1', privateKeyPem: 'PEM' };

function rig(over: Partial<RelayHostServicePorts> = {}, state: { signedIn?: boolean; enabled?: boolean; own?: OwnWorkstation } = {}) {
    const s = { signedIn: state.signedIn ?? true, enabled: state.enabled ?? true, own: state.own ?? ANSWERED };
    const calls: string[] = [];
    const ensured: unknown[] = [];
    const starts: Array<{ host: string; workstationId: string; fingerprint: string; onStatus: (status: RelayHostStatus) => void }> = [];
    let changes = 0;
    const handle = { status: () => ({ state: 'connecting' }) as RelayHostStatus, stop: () => { calls.push('stop'); }, revalidate: async () => { calls.push('revalidate'); }, judge: () => { calls.push('judge'); } };
    const ports: RelayHostServicePorts = {
        account: () => ({ host: () => TYNN, status: () => ({ signedIn: s.signedIn }), request: async () => ({ ok: true, status: 200, json: async () => ({}) }) as never }),
        workstation: {
            identity: async () => ({ workstationId: 'ws_me', fingerprint: 'fp' }),
            ensure: async (options) => { ensured.push(options); return { ok: true, workstationId: 'ws_me' } as never; },
            legacyDone: async () => null,
        },
        enabled: () => s.enabled,
        readOwn: async () => s.own,
        start: (input) => { starts.push(input); calls.push(`start ${input.workstationId}`); return handle; },
        onChange: () => { changes += 1; },
        ...over,
    };
    return { service: new RelayHostService(ports), s, calls, ensured, starts, changes: () => changes };
}

describe('the relay host, in genie-host, with no window', () => {
    it('signed in with remote access on: registers, asks Tynn what it is, and starts the relay link on that identity', async () => {
        const r = rig();
        await r.service.register();
        expect(r.ensured).toEqual([{ host: TYNN, legacy: null }]);
        expect(r.calls).toEqual(['start ws_me']);
        expect(r.starts[0]).toMatchObject({ host: TYNN, workstationId: 'ws_me', fingerprint: 'fp' });
        expect(r.service.status()).toMatchObject({ workstation: { registered: true, host: TYNN, workstationId: 'ws_me' } });
        expect(r.service.answered()).toBe(true);
    });

    it('follows remote access: off, no link; on, the link; off again, stopped (control: starts once, however often applied)', async () => {
        const r = rig({}, { enabled: false });
        await r.service.register();
        expect(r.calls).toEqual([]);
        r.s.enabled = true;
        await r.service.apply();
        await r.service.apply();
        expect(r.calls).toEqual(['start ws_me']);
        r.s.enabled = false;
        await r.service.apply();
        expect(r.calls).toEqual(['start ws_me', 'stop']);
    });

    it('Tynn answers before this machine can let anybody in: registered at once, and the link starts when it can, once', async () => {
        let stands!: () => void;
        const r = rig({ ready: new Promise<void>((resolve) => { stands = resolve; }) });
        await r.service.register();
        await r.service.apply();
        expect(r.service.status()).toMatchObject({ workstation: { registered: true }, relay: { state: 'off' } });
        expect(r.calls).toEqual([]);
        stands();
        await vi.waitFor(() => expect(r.calls).toEqual(['start ws_me']));
        await r.service.register();
        expect(r.calls).toEqual(['start ws_me']);
    });

    it('asked meanwhile from every side (the sign-in changed, its workstation read, the switch, a revoke): one link, once it can', async () => {
        let stands!: () => void;
        const r = rig({ ready: new Promise<void>((resolve) => { stands = resolve; }) });
        await Promise.all([r.service.register(), r.service.register(), r.service.readOwn(), r.service.apply(), r.service.call('start', []), r.service.call('revalidate', [])]);
        expect(r.calls).toEqual([]);
        stands();
        await Promise.all([r.service.register(), r.service.apply(), r.service.call('start', [])]);
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(r.calls).toEqual(['start ws_me']);
    });

    it.each([['remote access is switched off', 'enabled'], ['this machine is signed out', 'signedIn']] as const)('a link that cannot be started is started again by itself, and no more once %s', async (_when, what) => {
        let tries = 0;
        const r = rig({ start: ({ workstationId, fingerprint, onStatus }) => startRelayHost({
            signedInHere: () => 'user_1', workstationId, fingerprint, onStatus, sign: (d) => d,
            ports: { ticket: async () => ({ ticket: 't1', relayEndpoint: 'wss://relay.example.com' }), keys: async () => [], introspect: async () => false },
            socket: () => { throw new Error('not dialled'); },
            attach: () => { tries += 1; throw new Error('nothing here to attach it to'); },
            ticketRetry: { minMs: 10, maxMs: 10 },
        }) });
        await r.service.register();
        await vi.waitFor(() => expect(tries, 'CONTROL: it is started again').toBeGreaterThan(2));
        expect(r.service.status().relay).toEqual({ state: 'unavailable', reason: 'nothing here to attach it to' });
        r.s[what] = false;
        await (what === 'enabled' ? r.service.apply() : r.service.register());
        const then = tries;
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect([tries, r.service.status().relay]).toEqual([then, { state: 'off' }]);
    });

    it('it can let people in before Tynn answers: the registration starts the link; with remote access off nothing does', async () => {
        const r = rig({ ready: Promise.resolve() });
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(r.calls).toEqual([]);
        await r.service.register();
        expect(r.calls).toEqual(['start ws_me']);
        let stands!: () => void;
        const off = rig({ ready: new Promise<void>((resolve) => { stands = resolve; }) }, { enabled: false });
        await off.service.register();
        stands();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(off.calls).toEqual([]);
    });

    const workstationWith = (identity: RelayHostServicePorts['workstation']['identity']): Partial<RelayHostServicePorts> => ({ workstation: { identity, ensure: async () => ({ ok: true, workstationId: 'ws_me' }) as never, legacyDone: async () => null } });

    it.each([['cannot be read', async (): Promise<null> => { throw new Error('the keychain is locked'); }, / \(the keychain is locked\)/, /It tries again by itself\.$/], ['is not there', async (): Promise<null> => null, /^[^(]*$/, /Restart Genie, and it registers this machine again\.$/]] as const)('this machine’s key %s: said so, not "off", and tried again by itself, later each time, until it is', async (_what, fails, why, helps) => {
        const waits: number[] = [], due: Array<() => void> = [];
        let works = false;
        const r = rig({ ...workstationWith(async () => (works ? { workstationId: 'ws_me', fingerprint: 'fp' } : fails())), schedule: (ms, fn) => { waits.push(ms); due.push(fn); return () => {}; } });
        await r.service.register();
        expect(r.calls).toEqual([]);
        const said = r.service.status().relay;
        expect(said).toMatchObject({ state: 'unavailable', reason: expect.stringMatching(/^Genie (could not read this machine’s key|has no key for this machine)/) });
        expect((said as { reason: string }).reason).toMatch(why);
        expect((said as { reason: string }).reason).toMatch(helps);
        await r.service.apply();
        expect(waits, 'asked again meanwhile: one try waits').toHaveLength(1);
        due.shift()!();
        await vi.waitFor(() => expect(waits).toHaveLength(2));
        expect(waits[1]!).toBeGreaterThan(waits[0]!);
        works = true;
        due.shift()!();
        await vi.waitFor(() => expect(r.calls).toEqual(['start ws_me']));
        expect(waits).toHaveLength(2);
    });

    it('remote access is switched off while the next try waits: it starts nothing', async () => {
        const due: Array<() => void> = [];
        let works = false, calledOff = 0;
        const r = rig({ ...workstationWith(async () => (works ? { workstationId: 'ws_me', fingerprint: 'fp' } : null)), schedule: (_ms, fn) => { due.push(fn); return () => { calledOff += 1; }; } });
        await r.service.register();
        expect([due.length, calledOff]).toEqual([1, 0]);
        r.s.enabled = false;
        await r.service.apply();
        expect(calledOff, 'the try that waits is called off').toBe(1);
        works = true;
        due.shift()!();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect([r.calls, r.service.status().relay, due.length]).toEqual([[], { state: 'off' }, 0]);
    });

    it('off and on again while this machine’s key is still being read: one link, the newest', async () => {
        const reads: Array<(value: { workstationId: string; fingerprint: string }) => void> = [];
        const r = rig(workstationWith(() => new Promise((resolve) => { reads.push(resolve); })));
        const first = r.service.register();
        await vi.waitFor(() => expect(reads).toHaveLength(1));
        expect(r.service.status().relay, 'on its way, and not "off"').toEqual({ state: 'connecting' });
        r.s.enabled = false;
        await r.service.apply();
        r.s.enabled = true;
        const second = r.service.apply();
        await vi.waitFor(() => expect(reads).toHaveLength(2));
        reads[1]!({ workstationId: 'ws_me', fingerprint: 'new' });
        reads[0]!({ workstationId: 'ws_me', fingerprint: 'old' });
        await Promise.all([first, second]);
        expect(r.starts.map((s) => s.fingerprint)).toEqual(['new']);
        r.s.enabled = false;
        await r.service.apply();
        expect(r.calls).toEqual(['start ws_me', 'stop']);
    });

    it('genie-host says that it can only after its remote access, its lock and its shared sites stand', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        const at = (text: string) => { const i = host.indexOf(text); expect(i, text).toBeGreaterThan(0); return i; };
        const stands = at('letsPeopleIn();');
        expect(host, 'and the link waits for it').toMatch(/new RelayHostService\(\{\s*ready: new Promise<void>\(\(resolve\) => \{ letsPeopleIn = resolve; \}\),/);
        for (const before of ['const remoteAccessHost = await RemoteAccessHost.open(', 'remoteAccessHost.remote.setLockAsk(', 'remoteAccessHost.remote.setMachineLock(', 'remoteAccessHost.remote.setSharedSites(']) expect(at(before), before).toBeLessThan(stands);
    });

    it('signed out: not registered, no link; signed in with no answer from Tynn: registered, and known not to be answered', async () => {
        const out = rig({}, { signedIn: false });
        await out.service.register();
        expect(out.service.status()).toMatchObject({ workstation: { registered: false, reason: 'sign in to Tynn to register this machine' } });
        expect(out.calls).toEqual([]);
        const silent = rig({}, { own: SILENT });
        await silent.service.register();
        expect([silent.service.status().workstation?.registered, silent.service.answered()]).toEqual([true, false]);
    });

    it('one registration at a time; a refused one is said and starts nothing', async () => {
        const r = rig();
        await Promise.all([r.service.register(), r.service.register()]);
        expect(r.ensured).toHaveLength(1);
        const refused = rig({ workstation: { identity: async () => null, legacyDone: async () => null, ensure: async () => ({ ok: false, reason: 'Tynn said no' }) as never } });
        await refused.service.register();
        expect(refused.service.status().workstation).toMatchObject({ registered: false, reason: 'Tynn said no' });
        expect(refused.calls).toEqual([]);
        expect(refused.service.status().workstation).not.toHaveProperty('unreached');
        const unreached = rig({ workstation: { identity: async () => null, legacyDone: async () => null, ensure: async () => { throw new TynnUnreached('through the proxy old.example:3128 (WHY)', 'old.example:3128'); } } });
        await unreached.service.register();
        expect(unreached.service.status().workstation, 'said apart from a refusal, so that a page can word it').toMatchObject({ registered: false, unreached: { proxy: 'old.example:3128' } });
    });

    it('Genie 1\'s record, handed over by a window: settled once, even when it arrives during the boot\'s own registration', async () => {
        const r = rig();
        const booting = r.service.register();
        const handed = r.service.register(LEGACY);
        await Promise.all([booting, handed]);
        expect(r.ensured).toEqual([{ host: TYNN, legacy: null }, { host: TYNN, legacy: LEGACY }]);
        const settled = rig({ workstation: { identity: async () => ({ workstationId: 'ws_me', fingerprint: 'fp' }), legacyDone: async () => 'ws_genie1', ensure: vi.fn(async () => ({ ok: true, workstationId: 'ws_me' }) as never) } });
        await settled.service.register(LEGACY);
        expect(settled.service.status().workstation).toMatchObject({ registered: true });
    });

    it('Genie 1’s record is kept until a registration WITH it succeeds: one that fails tries it again (the security review of #2120)', async () => {
        let fail = true;
        const ensured: unknown[] = [];
        const r = rig({ workstation: { identity: async () => ({ workstationId: 'ws_me', fingerprint: 'fp' }), legacyDone: async () => null, ensure: async (options) => { ensured.push(options); return (fail ? { ok: false, reason: 'Tynn did not answer' } : { ok: true, workstationId: 'ws_me' }) as never; } } });
        await r.service.register(LEGACY);
        fail = false;
        await r.service.register();
        await r.service.register();
        expect(ensured).toEqual([{ host: TYNN, legacy: LEGACY }, { host: TYNN, legacy: LEGACY }, { host: TYNN, legacy: null }]);
    });

    it('tells its windows when anything changes, the link\'s status included; a revoke re-checks the live sessions', async () => {
        const r = rig();
        await r.service.register();
        const before = r.changes();
        r.starts[0]!.onStatus({ state: 'connecting' } as RelayHostStatus);
        expect(r.changes()).toBeGreaterThan(before);
        expect(r.service.status().relay).toEqual({ state: 'connecting' });
        await r.service.call('revalidate', []);
        expect(r.calls).toContain('revalidate');
        r.service.judge();
        expect(r.calls).toContain('judge');
    });
});

describe('genie.relay-host in the catalog', () => {
    it('is a host-service on both sides; its window side follows the host summary (Tynn #961: no engine route of its own)', () => {
        expect(genieCatalog().list('host-service').find((d) => d.id === 'genie.relay-host')).toMatchObject({
            reach: { side: 'both', requiresWindow: false, remote: 'local', link: { calls: ['summary.watch'], events: ['local-summary'] } },
            payload: { start: 'relayHost.start', stop: 'relayHost.stop', health: 'relayHost.health', settingsSection: 'workstation' },
        });
        expect(RELAY_HOST_ELEMENT.id).toBe('genie.relay-host');
    });

    it('the handlers its payload names are answered by the host side', async () => {
        const r = rig({}, { enabled: true });
        await r.service.register();
        await r.service.call('stop', []);
        expect(r.calls).toEqual(['start ws_me', 'stop']);
        expect(await r.service.call('health', [])).toEqual({ registered: true, relay: 'off' });
        await r.service.call('start', []);
        expect(r.calls).toEqual(['start ws_me', 'stop', 'start ws_me']);
    });
});

describe('with genie-host linked, the window runs no relay host (source guards)', () => {
    const main = readFileSync(new URL('../src/main/main.ts', import.meta.url), 'utf8');
    const host = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
    it('genie-host registers itself, with Genie 1’s record the window hands it; genie-host attaches to its own remote host', () => {
        // The window unseals Genie 1's record and hands it over (keychain.adoptLegacy, Tynn #959 2g-3b); it registers nothing.
        expect(main).not.toMatch(/linkedRelayHost|\.relayHost\(\)/);
        expect(host).toMatch(/relayHostService\.register\(genie1Identity\)/);
        expect(main).not.toMatch(/linkedRemote\.bridge/);
        expect(host).toMatch(/attach: \(transport\) => remoteHub\.add\(transport\)/);
        expect(host).not.toMatch(/RelayBridgeHost/);
    });
});

describe('a question to Tynn that failed', () => {
    it('leaves the machine registered, and is asked again', async () => {
        const r = rig({ readOwn: async () => { throw new Error('Tynn could not be reached'); } });
        await expect(r.service.register()).resolves.toBeUndefined();
        expect(r.service.status().workstation).toMatchObject({ registered: true, workstationId: 'ws_me' });
        expect(r.service.answered()).toBe(false);
    });
});

describe('how many people are not let in yet (Tynn #1117)', () => {
    it('is in what the windows are shown of this machine, and only while there are some', async () => {
        const r = rig();
        await r.service.register();
        expect(r.service.status().workstation).not.toHaveProperty('notLetIn');
        const before = r.changes();
        r.service.notLetIn('ws_me', 2);
        expect([r.service.status().workstation, r.changes() - before]).toMatchObject([{ notLetIn: 2 }, 1]);
        // The same count tells nobody again.
        r.service.notLetIn('ws_me', 2);
        expect(r.changes() - before).toBe(1);
        r.service.notLetIn('ws_me', 0);
        expect(r.service.status().workstation).not.toHaveProperty('notLetIn');
    });

    it('is not said of another machine, nor of one that is not registered', async () => {
        const r = rig();
        await r.service.register();
        r.service.notLetIn('ws_before', 3);
        expect(r.service.status().workstation).not.toHaveProperty('notLetIn');
        const out = rig({}, { signedIn: false });
        await out.service.register();
        out.service.notLetIn('ws_me', 3);
        expect(out.service.status().workstation).not.toHaveProperty('notLetIn');
    });
});
