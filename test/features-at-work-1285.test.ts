import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkBook, type AtWork } from '../src/core/at-work.js';
import { marketplacePress, pressOfFeature, pressOfSetting } from '../src/core/feature-press.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, type CallContext, type ServerConnection } from '../src/core/remote-protocol.js';
import { WORK_SHOWN_AFTER_MS } from '../src/main/features-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import type { FeatureAction, FeatureData } from '../src/renderer/features.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { CALLER_A, CALLER_B, deferred, workspaceCallerFixture, type WorkspaceCallerFixture } from './helpers/features-host-workspace-caller.js';

/** WHAT THE HOST DOES WITH A FEATURE ACTION, FOR EVERY WINDOW (Tynn #1285): said while it lasts, to those who may see it. */
let f: WorkspaceCallerFixture;
const closers: Array<() => void> = [];
beforeEach(async () => { f = await workspaceCallerFixture(); });
afterEach(async () => { for (const close of closers.splice(0)) close(); await f?.settle(); vi.restoreAllMocks(); await f?.close(); });

const SAVE: FeatureAction = { kind: 'settings.set', key: 'publisher_checks_off', value: true };
const SAVING = pressOfSetting('publisher_checks_off');
/** The next write of a setting waits, or fails, when told. */
function hold(fail = false) {
    const entered = deferred(), finish = deferred(), original = f.settings.set.bind(f.settings);
    vi.spyOn(f.settings, 'set').mockImplementationOnce(async (key, value) => { entered.resolve(); await finish.promise; if (fail) throw new Error('the disk is full'); return original(key, value); });
    return { entered: entered.promise, release: () => finish.resolve() };
}
const longer = () => new Promise((done) => { setTimeout(done, WORK_SHOWN_AFTER_MS + 50); });
const ofB = async () => (await f.snapshot(CALLER_B)).atWork;

describe('an action that lasts', () => {
    it('is listed for every window until it is answered, and pushed both times', async () => {
        const pushed: FeatureData[] = []; closers.push(f.service.onChange((data) => { pushed.push(data); }));
        const held = hold(), done = f.act(SAVE); await held.entered; await longer();
        expect([await ofB(), (await f.snapshot(CALLER_A)).atWork]).toEqual([[SAVING], [SAVING]]);
        await vi.waitFor(() => { expect(pushed.at(-1)?.atWork).toEqual([SAVING]); });
        held.release();
        expect((await done).atWork).toEqual([]);
        expect(await ofB()).toEqual([]);
        await vi.waitFor(() => { expect(pushed.at(-1)?.atWork).toEqual([]); });
    });
    it('is over with a refusal too', async () => {
        const held = hold(true), done = f.act(SAVE).then(() => 'done', (error: Error) => error.message); await held.entered; await longer();
        expect(await ofB()).toEqual([SAVING]);
        held.release();
        expect([await done, await ofB()]).toEqual(['the disk is full', []]);
    });
    it('says nothing of what was saved', async () => {
        const held = hold(), done = f.act({ kind: 'settings.set', key: 'publisher_checks_off', value: 'SECRET value' }).catch(() => undefined); await held.entered; await longer();
        const said = await ofB(); held.release(); await done;
        expect(said).toHaveLength(1);
        expect(JSON.stringify(said)).not.toMatch(/SECRET|publisher/);
    });
    it('something that is no feature action is listed the same way: a package of the Marketplace', async () => {
        const gate = deferred(), work = marketplacePress('org.example.plugin'), done = f.service.during(work, () => gate.promise.then(() => 'installed')); await longer();
        expect(await ofB()).toEqual([work]);
        gate.resolve();
        expect([await done, await ofB()]).toEqual(['installed', []]);
    });
});

describe('an action that is over at once', () => {
    it('is never listed, and pushes no more than before', async () => {
        const pushed: FeatureData[] = []; closers.push(f.service.onChange((data) => { pushed.push(data); }));
        await f.act({ kind: 'knowledge.openAdd', workspaceId: 'work' }); await f.act({ kind: 'remote.unlock' }).catch(() => undefined); await longer();
        const quiet = pushed.length;
        for (let i = 0; i < 5; i += 1) await f.act({ kind: 'settings.reset', key: 'publisher_checks_off' });
        await longer();
        expect(pushed.every((data) => (data.atWork ?? []).length === 0)).toBe(true);
        expect(pushed.length - quiet).toBeLessThanOrEqual(5);
    });
    it('a burst that is shown at the same moment is told once to begin and once to end', async () => {
        vi.useFakeTimers();
        try {
            const told = vi.fn(), book = new WorkBook(told, undefined, 250), ends: Array<() => void> = [];
            const work = (of: string): AtWork => ({ action: 'feature.act', of });
            const runs = ['a', 'a', 'a'].map((of) => book.during(work(of), () => new Promise<void>((ok) => { ends.push(ok); })));
            vi.advanceTimersByTime(249);
            expect([book.list(), told.mock.calls.length]).toEqual([[], 0]);
            vi.advanceTimersByTime(1);
            expect([book.list(), told.mock.calls.length]).toEqual([[work('a')], 1]);
            for (const end of ends) end(); await Promise.all(runs);
            expect([book.list(), told.mock.calls.length, vi.getTimerCount()]).toEqual([[], 2, 0]);
        } finally { vi.useRealTimers(); }
    });
    it('one that takes minutes keeps its place for longer than the others', () => {
        vi.useFakeTimers();
        try {
            const book = new WorkBook(() => {}), forever = () => new Promise<void>(() => {});
            void book.during({ action: 'feature.act', of: 'short' }, forever); void book.during({ action: 'feature.once', of: 'long' }, forever, 60 * 60_000);
            vi.advanceTimersByTime(30 * 60_000);
            expect(book.list().map((w) => w.of)).toEqual(['long']);
        } finally { vi.useRealTimers(); }
    });
});

describe('a stop or a cancel', () => {
    it('goes past what the same window asked before; anything else still waits its turn', async () => {
        const held = hold(), first = f.act(SAVE); await held.entered;
        const order: string[] = [];
        const next = f.act({ kind: 'settings.reset', key: 'publisher_checks_off' }).then(() => { order.push('next'); });
        await f.act({ kind: 'services.stop', serviceId: 'none' }).catch(() => undefined); order.push('stop');
        expect(order).toEqual(['stop']);
        held.release(); await Promise.all([first, next]);
        expect(order).toEqual(['stop', 'next']);
    });
    it('and takes nothing back of what this window shows meanwhile', async () => {
        await f.act({ kind: 'knowledge.search', query: 'kept' });
        // The cancel begins with what was shown before, and ends when something newer is.
        const entered = deferred(), finish = deferred();
        vi.spyOn(f.machine.effects.keyring!, 'cancel').mockImplementationOnce(() => { entered.resolve(); return finish.promise; });
        const cancel = f.act({ kind: 'keyring.cancel' }); await entered.promise;
        await f.act({ kind: 'knowledge.search', query: 'newer' });
        finish.resolve(); await cancel;
        expect((await f.snapshot(CALLER_A)).knowledge.query).toBe('newer');
    });
});

describe('who sees it', () => {
    type Who = { readonly isOwner: boolean; readonly workspaceId: string | null; readonly readonly: boolean };
    /** The host's own door, and one connection of this kind to it. */
    async function through(who: Who) {
        let accept!: (connection: ServerConnection) => void;
        const devices = await DeviceStore.open(f.dir, { now: Date.now, random: () => 'fixture-device' });
        new RemoteHost({ hostName: 'fixture-host', devices, baton: new Baton(), pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, api: f.api,
            transport: { onConnection: (listener) => { accept = listener; return () => {}; } } });
        const pair = inMemoryPair(), frames: string[] = []; pair.client.onMessage((text) => { frames.push(text); });
        accept({ ...pair.server, preAuth: { label: 'fixture', ...who } });
        const client = connectRemote(pair.client, { kind: 'relay' }, 'fixture'); closers.push(() => client.close());
        expect(await client.ready).toEqual({ ok: true });
        return { client, frames };
    }
    const whileSaving = async (who: Who) => {
        const { client, frames } = await through(who);
        const held = hold(), done = f.act(SAVE); await held.entered; await longer();
        const read = await client.bridge.features.snapshot().then((data) => data.atWork, () => 'refused' as const);
        await f.settle(); held.release(); await done;
        return { read, heard: frames.join('').includes(SAVING.of) };
    };
    it('the owner on another machine does', async () => {
        expect(await whileSaving({ isOwner: true, workspaceId: null, readonly: false })).toEqual({ read: [SAVING], heard: true });
    });
    it('a guest with full control of the whole machine does', async () => {
        expect(await whileSaving({ isOwner: false, workspaceId: null, readonly: false })).toEqual({ read: [SAVING], heard: true });
    });
    it('one who may only look does not', async () => {
        expect(await whileSaving({ isOwner: false, workspaceId: null, readonly: true })).toEqual({ read: undefined, heard: false });
    });
    it('a guest of one workspace does not', async () => {
        const seen = await whileSaving({ isOwner: false, workspaceId: 'work', readonly: false });
        expect(seen.heard).toBe(false);
        expect(seen.read === 'refused' || seen.read === undefined).toBe(true);
    });
    it('one the person set to watch only does not', async () => {
        const watch: CallContext = { ...CALLER_B, origin: 'device', isOwner: false, viewOnly: true };
        const held = hold(), done = f.act(SAVE); await held.entered; await longer();
        const seen = (await f.snapshot(watch)).atWork; held.release(); await done;
        expect(seen).toBeUndefined();
    });
});

it('a window of an older Genie: what it reads is as it was, beside the list it does not know', async () => {
    const { atWork, seq: _seq, ...rest } = await f.snapshot();
    expect(atWork).toEqual([]);
    for (const part of ['knowledge', 'flows', 'hosting', 'services', 'toolchain', 'inbox', 'settings', 'browser', 'remote', 'integrations', 'plugins']) expect(rest).toHaveProperty(part);
    expect(pressOfFeature(SAVE)).toEqual(SAVING);
});
