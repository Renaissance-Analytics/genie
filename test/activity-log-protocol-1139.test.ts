import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Baton, PairingPins } from '../src/core/remote.js';
import { ACTIVITY_LOG_EVENT, capabilityOf, inMemoryPair, LOCAL_EVENTS, REMOTE_METHODS, type PreAuth, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { ACTIVITY_LOG_MAX_ROWS } from '../src/core/activity-log.js';
import type { NewCue, SoundCues } from '../src/core/sound-cues.js';
import { ACTIVITY_LOG_FILE, ACTIVITY_LOG_METHODS, ActivityLogStore, activityLogOwnAnswers, activityLogPortOf } from '../src/main/activity-log-host.js';
import { buildHostApi } from '../src/main/host-api.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { hostRemoteApi } from '../src/main/remote-access-host.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/*
 * TYNN #1139: THE ACTIVITY HISTORY IS THE HOST'S, FOR EVERY WINDOW, THROUGH THE ONE CLIENT↔HOST PATH. Two windows on the
 * same host show the same rows; clearing on one clears on the other; another machine's window of the owner's sees the
 * same; a restarted host still answers the rows and what was seen. No window keeps a list of its own.
 */

const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 6; i++) await tick(); };
const localProof: PreAuth = { kind: 'local', label: 'local', isOwner: true, workspaceId: null, readonly: false };
const NOW = Date.now();
const cue = (id: string, ago: number, over: Partial<NewCue> = {}): NewCue => ({ id, kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', at: NOW - ago, ...over });
const seenOf = (list: SoundCues | null) => (list ?? []).map((c) => [c.id, c.seen]);

let dir: string, devices: DeviceStore;
const closes: Array<() => void> = [];
// Every store a test opened: its writes are let finish before the folder is removed (a write racing the rm is the test's, not the host's).
const opened: ActivityLogStore[] = [];
const openStore = async (file: string): Promise<ActivityLogStore> => { const store = await ActivityLogStore.open(file); opened.push(store); return store; };

function server(store: ActivityLogStore) {
    const api = hostRemoteApi({ hostName: 'activity-host', own: { ...activityLogOwnAnswers(activityLogPortOf(store)) }, alone: buildHostApi(protocolContractDeps(dir)), activityLog: store });
    let accept!: (connection: ServerConnection) => void;
    const host = new RemoteHost({ api, hostName: 'activity-host', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing,
        transport: { onConnection: (listener) => { accept = listener; return () => {}; } } });
    const local = async (label: string) => {
        const pair = inMemoryPair(); accept({ ...pair.server, preAuth: localProof });
        const client = connectRemote(pair.client, { kind: 'local' }, label); closes.push(() => client.close());
        expect(await client.ready).toEqual({ ok: true });
        return client;
    };
    const paired = async () => {
        const pair = inMemoryPair(); accept(pair.server);
        const client = connectRemote(pair.client, { kind: 'pin', code: host.issuePin().code }, 'another machine'); closes.push(() => client.close());
        expect(await client.ready).toEqual({ ok: true });
        return client;
    };
    /** A raw relay connection: a share-link guest of one workspace. */
    const guest = async (workspaceId: string) => {
        const pair = inMemoryPair(), frames: WireMessage[] = [];
        pair.client.onMessage((text) => { frames.push(JSON.parse(text) as WireMessage); });
        accept({ ...pair.server, preAuth: { kind: 'relay', label: 'pat', isOwner: false, workspaceId, readonly: false } }); closes.push(() => pair.client.close());
        let id = 0;
        const send = async (frame: unknown) => { frames.length = 0; pair.client.send(JSON.stringify(frame)); await settle();
            // A clear is answered once it is on disk, which is longer than a few turns.
            const answer = () => frames.filter((f) => f.kind !== 'event').at(-1) as { ok: boolean; value?: unknown } | undefined;
            return vi.waitFor(() => { const said = answer(); if (!said) throw new Error('no answer yet'); return said; }, 5000); };
        await send({ kind: 'hello', auth: { kind: 'relay' } });
        return { call: (method: string, ...args: unknown[]) => send({ kind: 'call', id: ++id, method, args }), events: () => frames.filter((f) => f.kind === 'event') };
    };
    return { host, local, paired, guest };
}

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-1139-wire-')); let seq = 0;
    devices = await DeviceStore.open(dir, { now: Date.now, random: () => `w1139-${++seq}` });
});
afterEach(async () => {
    for (const close of closes.splice(0)) close(); await tick(); await devices.flushed(); for (const store of opened.splice(0)) await store.flushed(); await rm(dir, { recursive: true, force: true });
});

describe('the activity history is on the one protocol', () => {
    it('is in the protocol table: list, see and clear are reads (a person clears their own history, even view-only); the probe is local', () => {
        expect([...ACTIVITY_LOG_METHODS].sort()).toEqual(['activityLog.clear', 'activityLog.list', 'activityLog.probe', 'activityLog.see']);
        for (const m of ACTIVITY_LOG_METHODS) expect(REMOTE_METHODS).toContain(m);
        expect(capabilityOf('activityLog.list')).toBe('read');
        expect(capabilityOf('activityLog.see')).toBe('read');
        expect(capabilityOf('activityLog.clear')).toBe('read');
        expect(capabilityOf('activityLog.probe')).toBe('local');
        expect(LOCAL_EVENTS.activityLog).toBe('local-activity-log');
        expect(ACTIVITY_LOG_EVENT).toBe('activity-log');
    });

    it('TWO WINDOWS ON THE SAME HOST SHOW THE SAME ROWS', async () => {
        const store = await openStore(join(dir, ACTIVITY_LOG_FILE));
        store.add(cue('r1', 3000, { context: 'Rebased on main' }));
        store.add(cue('f1', 2000, { kind: 'flowdone', agentId: null, who: null, what: 'Nightly suite', context: 'Ran' }));
        const source = server(store);
        const one = await source.local('window one'), two = await source.local('window two');
        const a = await one.bridge.activityLog!.list(), b = await two.bridge.activityLog!.list();
        expect(seenOf(a)).toEqual([['f1', false], ['r1', false]]);
        expect(b).toEqual(a);
        expect(a![1]).toMatchObject({ context: 'Rebased on main' });
    });

    it('CLEARED IN ONE WINDOW, GONE IN THE OTHER and on another machine, said to each; what happens next is new in all (Tynn #1481)', async () => {
        const store = await openStore(join(dir, ACTIVITY_LOG_FILE));
        store.add(cue('r1', 3000)); store.add(cue('r2', 2000));
        const source = server(store);
        const one = await source.local('window one'), two = await source.local('window two'), there = await source.paired();
        const clearedOf = async (w: typeof one) => ((await w.bridge.activityLog!.list()) ?? []).filter((c) => c.cleared).map((c) => c.id);
        let heard = 0;
        two.bridge.activityLog!.subscribe(() => { heard += 1; });
        await settle();
        const boundAt = heard;
        expect(await one.bridge.activityLog!.clear(['r1', 'r2'])).toEqual({ ok: true });
        await settle();
        expect(heard).toBeGreaterThan(boundAt);
        for (const w of [one, two, there]) expect(await clearedOf(w)).toEqual(['r2', 'r1']);
        store.add(cue('r3', 1000));
        expect(seenOf(await two.bridge.activityLog!.list())).toEqual([['r3', false], ['r2', true], ['r1', true]]);
        expect(await clearedOf(two)).toEqual(['r2', 'r1']);
    });

    it('A FULL LIST GOES IN ONE PRESS: 500 rows, every id through the connection and checked by the host (Tynn #1481)', async () => {
        const store = await openStore(join(dir, ACTIVITY_LOG_FILE));
        // One more than fits, so the log is at its cap.
        for (let i = 0; i <= ACTIVITY_LOG_MAX_ROWS; i++) store.add(cue(`cue_mfull_4d2_${i}`, (ACTIVITY_LOG_MAX_ROWS - i + 1) * 1000, { context: 'Rebased on main; two conflicts resolved, tests green.' }));
        const window = await server(store).local('the window');
        const shown = (await window.bridge.activityLog!.list())!;
        expect(shown).toHaveLength(500);
        expect(await window.bridge.activityLog!.clear(shown.map((c) => c.id))).toEqual({ ok: true });
        const after = (await window.bridge.activityLog!.list())!;
        expect([after.length, after.filter((c) => c.cleared).length]).toEqual([500, 500]);
        const again = await openStore(join(dir, ACTIVITY_LOG_FILE));
        expect(again.cuesFor('owner').filter((c) => !c.cleared)).toEqual([]);
    });

    it('a guest clears its own list, of its workspace only; the owner\'s is as it was (Tynn #1481)', async () => {
        const store = await openStore(join(dir, ACTIVITY_LOG_FILE));
        store.add(cue('mine', 3000, { workspaceId: 'ledger' })); store.add(cue('theirs', 2000));
        const source = server(store);
        const guest = await source.guest('ledger');
        expect((await guest.call('activityLog.clear', { ids: ['mine', 'theirs'] })).value).toEqual({ ok: true });
        expect((await guest.call('activityLog.list')).value).toMatchObject([{ id: 'mine', cleared: true }]);
        const owner = await source.local('the owner');
        expect(((await owner.bridge.activityLog!.list()) ?? []).map((c) => [c.id, c.seen, c.cleared])).toEqual([['theirs', false, undefined], ['mine', false, undefined]]);
        // Nothing named, or everything: refused in words, never a throw.
        expect((await guest.call('activityLog.clear', { all: true })).value).toMatchObject({ ok: false, reason: expect.stringContaining('Nothing was cleared') });
    });

    it('SEEING ON ONE SEES ON THE OTHER: the host says it changed, and the other window reads the seen row', async () => {
        const store = await openStore(join(dir, ACTIVITY_LOG_FILE));
        store.add(cue('r1', 3000)); store.add(cue('r2', 2000)); store.add(cue('r3', 1000));
        const source = server(store);
        const one = await source.local('window one'), two = await source.local('window two');
        let heard = 0;
        two.bridge.activityLog!.subscribe(() => { heard += 1; });
        await settle();
        const boundAt = heard;
        expect(boundAt).toBeGreaterThanOrEqual(1);
        expect(await one.bridge.activityLog!.see({ ids: ['r2'] })).toBe(true);
        await settle();
        expect(heard).toBeGreaterThan(boundAt);
        expect(seenOf(await two.bridge.activityLog!.list())).toEqual([['r3', false], ['r2', true], ['r1', false]]);
        // All seen on the second, read on the first.
        expect(await two.bridge.activityLog!.see({ all: true })).toBe(true);
        expect(seenOf(await one.bridge.activityLog!.list())).toEqual([['r3', true], ['r2', true], ['r1', true]]);
    });

    it('another machine\'s window of the owner\'s sees the same rows and the same seen state (one person)', async () => {
        const store = await openStore(join(dir, ACTIVITY_LOG_FILE));
        store.add(cue('r1', 2000)); store.add(cue('r2', 1000));
        const source = server(store);
        const here = await source.local('this window');
        expect(await here.bridge.activityLog!.see({ ids: ['r1'] })).toBe(true);
        const there = await source.paired();
        expect(seenOf(await there.bridge.activityLog!.list())).toEqual([['r2', false], ['r1', true]]);
    });

    it('a share-link guest of one workspace gets only its rows, and its seen is its own', async () => {
        const store = await openStore(join(dir, ACTIVITY_LOG_FILE));
        store.add(cue('mine', 3000, { workspaceId: 'ledger' }));
        store.add(cue('theirs', 2000, { workspaceId: 'orbitapi' }));
        store.add(cue('machine', 1000, { workspaceId: null, agentId: null, kind: 'ratelimit', who: null }));
        const source = server(store);
        const guest = await source.guest('ledger');
        const listed = await guest.call('activityLog.list');
        expect(listed.ok).toBe(true);
        expect(seenOf(listed.value as SoundCues)).toEqual([['mine', false]]);
        expect((await guest.call('activityLog.see', { all: true })).value).toBe(true);
        const owner = await source.local('the owner');
        expect(seenOf(await owner.bridge.activityLog!.list())).toEqual([['machine', false], ['theirs', false], ['mine', false]]);
        // A see the host cannot read is refused in its answer, never a throw.
        expect((await guest.call('activityLog.see', { ids: 'mine' })).value).toBe(false);
        // The probe is this machine's own window's, never another's.
        expect((await guest.call('activityLog.probe', { action: { agentId: null, kind: 'ghci' } })).ok).toBe(false);
    });

    it('THE HOST RESTARTS: a new genie-host on the same file answers the same rows and seen state to a new window', async () => {
        const file = join(dir, ACTIVITY_LOG_FILE);
        const first = await openStore(file);
        first.add(cue('r1', 3000, { context: 'First answer' })); first.add(cue('q1', 2000, { kind: 'question', detail: 'Which rounding?' })); first.add(cue('f1', 1000, { kind: 'flowdone', agentId: null, who: null }));
        const before = server(first);
        const window = await before.local('before the restart');
        expect(await window.bridge.activityLog!.see({ ids: ['q1'] })).toBe(true);
        const shown = await window.bridge.activityLog!.list();
        await first.flushed();
        for (const close of closes.splice(0)) close();

        const second = await openStore(file);
        const after = await server(second).local('after the restart');
        expect(await after.bridge.activityLog!.list()).toEqual(shown);
        expect(seenOf(shown)).toEqual([['f1', false], ['q1', true], ['r1', false]]);
    });

    it('an older host that does not know the methods answers the window no history (null), never a hang', async () => {
        const pair = inMemoryPair();
        pair.server.onMessage((text) => {
            const frame = JSON.parse(text) as WireMessage;
            if (frame.kind === 'hello') pair.server.send(JSON.stringify({ kind: 'welcome', connectionId: 'old', host: 'old-host', isOwner: true, workspaceId: null }));
            if (frame.kind === 'call') pair.server.send(JSON.stringify({ kind: 'result', id: frame.id, ok: false, code: 'unsupported', reason: `old-host does not support ${frame.method}` }));
        });
        const client = connectRemote(pair.client, { kind: 'local' }, 'old-host-client'); closes.push(() => client.close());
        expect(await client.ready).toEqual({ ok: true });
        expect(await client.bridge.activityLog!.list()).toBeNull();
        expect(await client.bridge.activityLog!.see({ all: true })).toBe(false);
        // Its Clear is no dead button (Tynn #1481): it says what to do.
        expect(await client.bridge.activityLog!.clear(['r1'])).toEqual({ ok: false, reason: expect.stringContaining('old-host') });
    });
});
