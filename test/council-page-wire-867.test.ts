import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, type PreAuth, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { councilsOwnAnswers } from '../src/main/council-page.js';
import { buildHostApi } from '../src/main/host-api.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { hostRemoteApi } from '../src/main/remote-access-host.js';
import type { LocalFramePort } from '../src/core/local-frame.js';
import { localSession } from '../src/renderer/local-session.js';
import { AgentWindows, connectRemote, type RemoteOptions } from '../src/renderer/remote-bridge.js';
import { councilPageRig, endCouncilRigs } from './helpers/council-page-rig.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/** THE COUNCILS PAGE IS THE HOST'S, FOR EVERY CLIENT (Tynn #867): one answer, one change signal, and who may, decided there. */
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
let dir: string, devices: DeviceStore;
const closes: Array<() => void> = [];
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-867-wire-')); let seq = 0;
    devices = await DeviceStore.open(dir, { now: Date.now, random: () => `w867-${++seq}` });
});
afterEach(async () => { for (const close of closes.splice(0)) close(); await tick(); await endCouncilRigs(); await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

async function served() {
    const rig = await councilPageRig({ workflow: { rounds: 1, round_hours: [72] } });
    const ref = await rig.blocked();
    const api = hostRemoteApi({ hostName: 'council-host', own: councilsOwnAnswers(() => rig.page), alone: buildHostApi(protocolContractDeps(dir)), councils: rig.councils });
    let accept!: (connection: ServerConnection) => void;
    const host = new RemoteHost({ api, hostName: 'council-host', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: { onConnection: (listener) => { accept = listener; return () => {}; } } });
    /** `paired`: a window of the owner's on another machine, which drives from its welcome as App.tsx opens it (Tynn #529). */
    const window = async (paired = false, options: RemoteOptions = paired ? { drive: true } : {}) => {
        const pair = inMemoryPair();
        accept(paired ? pair.server : { ...pair.server, preAuth: { kind: 'local', label: 'local', isOwner: true, workspaceId: null, readonly: false } });
        const client = connectRemote(pair.client, paired ? { kind: 'pin', code: host.issuePin().code } : { kind: 'local' }, 'a window', options); closes.push(() => client.close());
        expect(await client.ready).toEqual({ ok: true });
        await settle();
        return client.bridge.councils!;
    };
    /** Genie's own window as it really is: its session (local-session.ts) over the frame port, not a bridge beside it. */
    const ownWindow = () => {
        const listeners = new Set<Parameters<LocalFramePort['onFrame']>[0]>(), open = new Map<string, ReturnType<typeof inMemoryPair>['client']>();
        const port: LocalFramePort = {
            onFrame: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
            send: (action, handle, text) => {
                if (action === 'frame') { open.get(handle)?.send(text); return; }
                if (action === 'close') { open.get(handle)?.close(); open.delete(handle); return; }
                const pair = inMemoryPair();
                pair.client.onMessage((back) => { for (const l of listeners) l('frame', handle, back); });
                open.set(handle, pair.client);
                accept({ ...pair.server, preAuth: { kind: 'local', label: 'local', isOwner: true, workspaceId: null, readonly: false } });
            },
        };
        return localSession(port).councils;
    };
    const guest = async (over: Partial<PreAuth>) => {
        const pair = inMemoryPair(), frames: WireMessage[] = [];
        pair.client.onMessage((text) => { frames.push(JSON.parse(text) as WireMessage); });
        accept({ ...pair.server, preAuth: { kind: 'relay', label: 'pat', isOwner: false, workspaceId: null, readonly: false, ...over } as PreAuth }); closes.push(() => pair.client.close());
        let id = 0;
        const send = async (frame: unknown) => { const from = frames.length; pair.client.send(JSON.stringify(frame)); await settle(); return frames.slice(from).filter((f) => f.kind !== 'event').at(-1) as { ok: boolean; value?: unknown; reason?: string }; };
        await send({ kind: 'hello', auth: { kind: 'relay' } });
        return { call: (method: string, ...args: unknown[]) => send({ kind: 'call', id: ++id, method, args }), told: () => frames.filter((f) => f.kind === 'event' && (f as { channel?: string }).channel === 'councils').length };
    };
    return { rig, ref, window, ownWindow, guest };
}

describe('the councils on the one protocol', () => {
    it.each([['this machine’s window', false], ['the owner’s window on another machine', true]])('%s reads them, decides, and every other one hears it', async (_who, paired) => {
        const { rig, ref, window } = await served();
        const mine = await window(paired), other = await window(!paired);
        let heard = 0;
        other.subscribe(() => { heard += 1; });
        await settle();
        expect(heard).toBe(1);
        expect((await mine.overview())!.councils).toMatchObject([{ slug: 'ui-kit', proposals: [{ ref, state: 'escalated', yours: true }] }]);
        expect(await mine.proposal('ui-kit', ref)).toMatchObject({ ref, can: ['approve', 'reject'] });
        expect(await mine.proposal('ui-kit', 'ui-kit-9999')).toBeNull();
        const answer = await mine.act(await rig.decision('approve', ref));
        expect(answer.ok ? null : answer.reason).toBeNull();
        expect(answer).toEqual({ ok: true });
        await settle();
        expect(heard).toBeGreaterThan(1);
        expect(await other.proposal('ui-kit', ref)).toMatchObject({ state: 'approved' });
    });

    it('a window on another machine that does not drive is told to take control, and decides nothing', async () => {
        const { rig, ref, window } = await served();
        const mine = await window(true, {});
        expect(await mine.act(await rig.decision('approve', ref))).toEqual({ ok: false, reason: 'nobody is driving council-host; take the baton to make changes' });
        expect(rig.store().proposal(rig.council.id, ref)!.state).toBe('escalated');
    });

    it.each(['this machine’s own window', 'a client on this machine', 'a window on another machine', 'the phone'])('OLDER FINISHED PROPOSALS come when %s asks for them, and are counted until it does', async (who) => {
        const { rig, window, ownWindow } = await served();
        for (let i = 0; i < 21; i++) { const ref = await rig.propose({ title: `Change ${i}` }); await rig.store().decide(rig.council.id, ref, { decision: 'reject', acknowledged: [], reason: 'no' }); }
        const mine = who === 'this machine’s own window' ? ownWindow() : who === 'the phone' ? await window(true, { profile: 'mobile', windows: new AgentWindows() }) : await window(who === 'a window on another machine');
        expect((await mine.overview())!.councils).toMatchObject([{ earlier: 1 }]);
        expect((await mine.overview({ council: 'ui-kit', finished: 40 }))!.councils).toMatchObject([{ earlier: 0 }]);
    });

    it('A GUEST OF THE WHOLE HOST WITH CONTROL decides, once it drives', async () => {
        const { rig, ref, guest } = await served();
        const pat = await guest({});
        const reject = await rig.decision('reject', ref);
        expect(await pat.call('councils.act', reject)).toMatchObject({ ok: false, reason: 'nobody is driving council-host; take the baton to make changes' });
        await pat.call('baton.take');
        expect(await pat.call('councils.act', reject)).toMatchObject({ ok: true, value: { ok: true } });
        expect(rig.store().proposal(rig.council.id, ref)!.state).toBe('rejected');
    });

    it('A GUEST OF THE WHOLE HOST WHO ONLY READS reads them and hears of a change, and decides nothing', async () => {
        const { rig, ref, guest } = await served();
        const pat = await guest({ readonly: true });
        expect((await pat.call('councils.proposal', 'ui-kit', ref)).value).toMatchObject({ ref, can: [], cannot: expect.any(String) });
        const reject = await rig.decision('reject', ref);
        const answer = await pat.call('councils.act', reject);
        expect(answer.ok === false || (answer.value as { ok: boolean }).ok === false).toBe(true);
        expect(rig.store().proposal(rig.council.id, ref)!.state).toBe('escalated');
        expect(await rig.act(reject)).toEqual({ ok: true });
        await settle();
        expect(pat.told()).toBeGreaterThan(0);
    });

    it('A GUEST OF ONE WORKSPACE is not shown them, nor told that they changed', async () => {
        const { rig, ref, guest } = await served();
        const pat = await guest({ workspaceId: 'ws-a' });
        for (const [method, ...args] of [['councils.overview'], ['councils.proposal', 'ui-kit', ref], ['councils.act', { kind: 'check' }]] as const) {
            expect(await pat.call(method, ...args)).toMatchObject({ ok: false, reason: expect.any(String) });
        }
        await rig.act(await rig.decision('reject', ref));
        await settle();
        expect(pat.told()).toBe(0);
    });

    it('a host whose councils are not there yet answers none, and takes no decision', async () => {
        const own = councilsOwnAnswers(() => null);
        expect(await own['councils.overview']!([], { isOwner: true } as never)).toBeNull();
        expect(await own['councils.act']!([{ kind: 'check' }], { isOwner: true } as never)).toMatchObject({ ok: false });
    });
});
