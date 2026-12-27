import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { lockedOutAfter, lockedWords, lockWordOf, type MachineLockView } from '../src/core/machine-lock.js';
import { mobilePhase } from '../src/core/mobile.js';
import { inMemoryPair, parseMessage, type ClientTransport, type PreAuth, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { machineFeatureSnapshot } from '../src/main/feature-machine.js';
import { MachineLock } from '../src/main/machine-lock.js';
import { hostRemoteApi, RemoteAccessHost } from '../src/main/remote-access-host.js';
import { RemoteAccessReplica } from '../src/main/remote-access-replica.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { LockedOutPanel } from '../src/renderer/components/LockedOutPanel.js';
import { MobileLocked } from '../src/renderer/components/MobileShell.js';
import { TynnTooOldContext } from '../src/renderer/components/TynnTooOldNotice.js';
import { EMPTY_FEATURES, type RemoteSection } from '../src/renderer/features.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';

/**
 * A LOCKED COMPUTER LETS NOBODY IN DIRECTLY EITHER (Tynn #1351; the owner: a lock also cuts off devices paired with a PIN, and they
 * work again after the unlock without pairing again). It holds however it was set, over a restart, and while Tynn cannot be reached;
 * no answer from Tynn ever makes one. Tynn's answers have the shape of its ThisWorkstationController; the names are made up.
 */
const HOST = 'https://tynn.example', MANAGE = `${HOST}/workstations/ws_own?tab=access`;
const own = (machine: object = {}) => ({ workstation: { id: 'ws_own', name: 'Studio PC', is_local: true, status: 'active', role: 'pilot', ...machine }, manage_url: MANAGE });
const LOCKED = own({ status: 'locked' });
const VIEW: MachineLockView = { tynn: 'tynn.example', url: MANAGE };
type Said = { status: number; body?: unknown } | Error;
const ok = (body: unknown): Said => ({ status: 200, body });

let home = '';
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'genie-lock-1351-')); });
afterEach(async () => { await rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

/** One genie-host's lock, with a Tynn that answers what the test says, and its timers run by hand. */
async function lockOf(first: Said = ok(own())) {
    const at = { said: first, who: 'user_1' as string | null, reachable: true, cloud: null as boolean | null, asked: 0, hold: null as Promise<void> | null };
    const timers: Array<{ ms: number; fn: () => void }> = [], lines: string[] = [];
    const lock = await MachineLock.open(home, {
        account: () => ({ host: () => HOST, signedIn: () => at.who !== null, who: () => at.who, request: async (path) => {
            expect(path).toBe('/api/v1/this-workstation');
            at.asked += 1;
            const said = at.said;
            await at.hold;
            if (said instanceof Error) throw said;
            return { ok: said.status < 300, status: said.status, json: async () => { if (said.body === undefined) throw new Error('not JSON'); return said.body; } };
        } }),
        reachable: () => at.reachable, cloud: () => at.cloud, random: () => 0.5, log: (line) => { lines.push(line); },
        schedule: (ms, fn) => { const t = { ms, fn }; timers.push(t); return () => { const i = timers.indexOf(t); if (i >= 0) timers.splice(i, 1); }; },
    });
    const run = async () => { const [t] = timers.splice(0); t!.fn(); await lock.check(); await new Promise((r) => setTimeout(r, 0)); };
    const say = async (said: Said) => { at.said = said; await lock.check(); };
    return { lock, at, timers, lines, run, say };
}

describe('what Tynn says of the lock', () => {
    it('only a definite word: locked for somebody\'s own computer, open, or a cloud machine', () => {
        expect(lockWordOf(LOCKED)).toEqual({ word: 'locked', workstationId: 'ws_own' });
        expect(lockWordOf(own())).toEqual({ word: 'open', workstationId: 'ws_own' });
        expect(lockWordOf(own({ is_local: false, status: 'locked' }))).toEqual({ word: 'cloud', workstationId: 'ws_own' });
    });
    it.each<[string, unknown]>([['nothing', null], ['no machine', { workstation: null }], ['a page', '<html>'], ['a machine without an id', own({ id: undefined, status: 'locked' })], ['suspended', own({ status: 'suspended' })], ['a state it does not know', own({ status: 'resting' })], ['no state', own({ status: undefined })]])('%s says nothing', (_name, body) => {
        expect(lockWordOf(body)).toEqual({ word: null });
    });
    it('locked, and not whose machine it is, changes nothing and says why', () => {
        expect(lockWordOf(own({ is_local: undefined, status: 'locked' }))).toEqual({ word: null, why: expect.stringMatching(/not whether it runs in the cloud/) });
        expect(lockWordOf(own({ is_local: 1, status: 'locked' })).word).toBeNull();
    });
});

describe('the lock genie-host keeps', () => {
    it('is set and lifted by Tynn\'s answer, says where it is undone, and the log says each once', async () => {
        const h = await lockOf(), seen: unknown[] = [];
        h.lock.onChange((v) => { seen.push(v); });
        await h.say(ok(LOCKED)); await h.say(ok(LOCKED));
        expect(h.lock.view()).toEqual(VIEW);
        await h.say(ok(own()));
        expect(seen).toEqual([null, VIEW, null]);
        expect(h.lines).toEqual([expect.stringMatching(/this machine is locked/), expect.stringMatching(/not locked any more/)]);
    });
    it.each<[string, Said]>([['no network', new Error('offline')], ['Tynn down', { status: 503 }], ['not found, which is also not allowed', { status: 404 }], ['signed out there', { status: 401 }], ['removed', { status: 410, body: { error: 'workstation_removed' } }], ['too old for Tynn', { status: 426 }], ['not JSON', { status: 200 }], ['suspended', ok(own({ status: 'suspended' }))], ['a state it does not know', ok(own({ status: 'resting' }))], ['locked, and not whose machine', ok(own({ is_local: undefined, status: 'locked' }))]])('%s: makes no lock and lifts none', async (_name, said) => {
        const h = await lockOf();
        await h.say(said);
        expect(h.lock.view()).toBeNull();
        await h.say(ok(LOCKED)); await h.say(said);
        expect(h.lock.view()).toEqual(VIEW);
    });
    it('holds over a restart while Tynn cannot be reached, and is lifted by its next answer', async () => {
        await (await lockOf()).say(ok(LOCKED));
        const h = await lockOf(new Error('offline')), seen: unknown[] = [];
        h.lock.onChange((v) => { seen.push(v); });
        expect(seen).toEqual([VIEW]);
        await h.lock.check();
        expect(h.lock.view()).toEqual(VIEW);
        await h.say(ok(own()));
        expect(h.lock.view()).toBeNull();
        expect((await lockOf(new Error('offline'))).lock.view()).toBeNull();
    });
    it('a sign-out keeps it and says that it takes a sign-in; Tynn is not asked meanwhile', async () => {
        const h = await lockOf(), seen: unknown[] = [];
        await h.say(ok(LOCKED));
        h.lock.onChange((v) => { seen.push(v); });
        const asked = h.at.asked;
        h.at.who = null; await h.say(ok(own()));
        expect(h.at.asked).toBe(asked);
        expect(seen).toEqual([VIEW, { ...VIEW, signedOut: true }]);
    });
    it('another account does not drop it by signing in: the first definite answer for its machine does', async () => {
        const h = await lockOf();
        await h.say(ok(LOCKED));
        h.at.who = 'user_2'; await h.say(new Error('offline'));
        expect(h.lock.view()).toEqual(VIEW);
        await h.say(ok(own({ id: 'ws_other' })));
        expect(h.lock.view()).toBeNull();
    });
    it('removed from Tynn while locked: it holds until this computer is added again, whose answer decides', async () => {
        const h = await lockOf();
        await h.say(ok(LOCKED)); await h.say({ status: 410, body: { error: 'workstation_removed' } });
        expect(h.lock.view()).toEqual(VIEW);
        await h.say(ok(own({ id: 'ws_again' })));
        expect(h.lock.view()).toBeNull();
    });
    it('an answer to a question asked before the sign-in changed is not the new one\'s', async () => {
        const h = await lockOf();
        await h.say(ok(LOCKED));
        let go!: () => void;
        h.at.hold = new Promise((r) => { go = r; }); h.at.said = ok(own());
        const asking = h.lock.check();
        h.at.who = 'user_2'; h.at.hold = null; go(); await asking;
        expect(h.lock.view()).toEqual(VIEW);
    });
    it('locked here: in force at once and kept, and an answer from before it does not lift it', async () => {
        const h = await lockOf();
        let go!: () => void;
        h.at.hold = new Promise((r) => { go = r; });
        const asking = h.lock.check(), locking = h.lock.lockedHere('ws_own');
        expect(h.lock.view()).toEqual({ tynn: 'tynn.example', url: `${HOST}/workstations` });
        await locking; h.at.hold = null; go(); await asking;
        expect(h.lock.view()).not.toBeNull();
        expect((await lockOf()).lock.view()).not.toBeNull();
    });
    it('a cloud machine is never cut off: not by a kept lock, whichever answer says it is one', async () => {
        const h = await lockOf(), seen: unknown[] = [];
        await h.say(ok(LOCKED));
        h.lock.onChange((v) => { seen.push(v); });
        h.at.cloud = true; h.lock.look();
        expect(seen).toEqual([VIEW, null]);
        h.at.cloud = null; await h.say(ok(own({ is_local: false, status: 'locked' })));
        expect(h.lock.view()).toBeNull();
        expect((await lockOf()).lock.view()).toBeNull();
    });
    it('not known whether it is one, with a lock: the lock holds', async () => {
        const h = await lockOf();
        await h.say(ok(LOCKED));
        h.at.cloud = null; h.lock.look();
        expect(h.lock.view()).toEqual(VIEW);
    });
    it.each([['half a file', '{"locked": tr'], ['not a record', '{"locked":"yes"}'], ['an address that is none', '{"locked":true,"host":"x","workstationId":"ws_own"}'], ['nothing in it', 'null']])('%s: open until Tynn answers, the file kept aside, and the log says so', async (_name, text) => {
        await mkdir(join(home, 'runtime'), { recursive: true });
        await writeFile(join(home, 'runtime', 'machine-lock.json'), text);
        const h = await lockOf(new Error('offline'));
        await h.lock.check();
        expect(h.lock.view()).toBeNull();
        expect(h.lines).toEqual([expect.stringMatching(/could not be read.*open until Tynn answers; the file is kept as/)]);
        expect(await readFile(join(home, 'runtime', 'machine-lock.damaged.json'), 'utf8')).toBe(text);
        await h.say(ok(LOCKED));
        expect(h.lock.view()).toEqual(VIEW);
        expect((await lockOf()).lock.view()).toEqual(VIEW);
    });
    it('no file yet is no damage', async () => {
        const h = await lockOf();
        expect([h.lock.view(), h.lines]).toEqual([null, []]);
        await h.say(ok(own()));
        expect(await readdir(join(home, 'runtime'))).toEqual(['machine-lock.json']);
    });
    it('one that cannot be kept is in force all the same, and the log says for how long', async () => {
        await writeFile(join(home, 'runtime'), 'in the way');
        const h = await lockOf();
        await h.say(ok(LOCKED));
        expect(h.lock.view()).toEqual(VIEW);
        expect(h.lines.at(-1)).toMatch(/holds until Genie closes/);
    });
});

describe('when Tynn is asked', () => {
    it('at once, then every 30 s from a moment of its own, only while other machines can reach this one', async () => {
        const h = await lockOf();
        h.lock.start(); await h.lock.check();
        const first = h.at.asked;
        expect(first).toBeGreaterThan(0);
        expect(h.timers.map((t) => t.ms)).toEqual([15_000]);
        await h.run();
        expect(h.timers.map((t) => t.ms)).toEqual([30_000]);
        h.at.reachable = false;
        const asked = h.at.asked, [t] = h.timers.splice(0);
        t!.fn(); await new Promise((r) => setTimeout(r, 0));
        expect([h.at.asked, h.timers.map((x) => x.ms)]).toEqual([asked, [30_000]]);
    });
    it('less often while it does not answer, never less than every 5 minutes, and as before once it does', async () => {
        const h = await lockOf(new Error('offline'));
        h.lock.start(); await h.lock.check();
        const waits: number[] = [];
        for (let i = 0; i < 8; i++) { const [t] = h.timers.splice(0); t!.fn(); await new Promise((r) => setTimeout(r, 0)); waits.push(h.timers[0]!.ms); }
        expect(waits[0]).toBeGreaterThan(30_000);
        expect(waits).toEqual([...waits].sort((a, b) => a - b));
        expect(waits.at(-1)).toBe(300_000);
        h.at.said = ok(own());
        await h.run();
        expect(h.timers.map((t) => t.ms)).toEqual([30_000]);
    });
    it('added again after a time without an answer: from that answer on it is every 30 s again, not at the end of the long wait', async () => {
        const h = await lockOf(new Error('offline'));
        h.lock.start(); await h.lock.check();
        for (let i = 0; i < 6; i++) await h.run();
        expect(h.timers.map((t) => t.ms)).toEqual([300_000]);
        await h.say(ok(own()));
        expect(h.timers.map((t) => t.ms)).toEqual([30_000]);
    });
    it('started again (remote access turned on, another sign-in) it asks at once and keeps one timer', async () => {
        const h = await lockOf();
        h.lock.start(); await h.lock.check();
        const asked = h.at.asked;
        h.lock.start(); await h.lock.check();
        expect(h.at.asked).toBeGreaterThan(asked);
        expect(h.timers).toHaveLength(1);
        h.lock.stop();
        expect(h.timers).toHaveLength(0);
    });
});

// ── THE WAYS IN ──
function client(t: ClientTransport) {
    const inbox: WireMessage[] = [], waiters: Array<(m: WireMessage) => void> = [];
    let closed = false;
    t.onClose(() => { closed = true; });
    t.onMessage((text) => { const r = parseMessage(text); if (!r.ok) throw new Error(r.reason); const w = waiters.shift(); if (w) w(r.message); else inbox.push(r.message); });
    const next = () => (inbox.length > 0 ? Promise.resolve(inbox.shift()!) : new Promise<WireMessage>((r) => waiters.push(r)));
    let id = 0;
    return { next, closed: () => closed, hello: async (auth: unknown, more: object = {}) => { t.send(JSON.stringify({ kind: 'hello', auth, label: 'Sample phone', ...more })); return next(); },
        call: async (method: string, ...args: unknown[]) => { const mine = ++id; t.send(JSON.stringify({ kind: 'call', id: mine, method, args })); for (;;) { const m = await next(); if (m.kind === 'result' && m.id === mine) return m; } } };
}
const settled = () => new Promise<void>((r) => setTimeout(r, 0));
const REFUSED = { kind: 'refused', reason: 'studio is locked. Unlock it on tynn.example.', code: 'locked', unlockAt: MANAGE };

describe('a locked machine', () => {
    let host: RemoteAccessHost, connections: Array<(c: ServerConnection) => void> = [], ended: string[] = [], reached: unknown[][] = [];
    const open = async () => {
        connections = [];
        const api = hostRemoteApi({ hostName: 'studio', own: {}, takeOverEnded: (id) => { ended.push(id); }, alone: () => ({ invoke: async (method, ...args) => (reached.push([method, ...args]), method === 'takeOver' ? { ok: true, terminalId: 'term_1', started: true } : { ok: true }), onEvent: () => () => {}, workspaceOfAgent: () => null }) });
        host = await RemoteAccessHost.open({ home, hostName: 'studio', api, transport: { onConnection: (cb) => { connections.push(cb); return () => {}; } }, now: () => 1_000_000 });
    };
    beforeEach(async () => { ended = []; reached = []; await open(); });
    afterEach(async () => { await host.close(); });
    const dial = (preAuth?: PreAuth) => { const pair = inMemoryPair(), server = preAuth ? { ...pair.server, preAuth } : pair.server; for (const cb of connections) cb(server); return { ...client(pair.client), server }; };
    /** A device that pairs as a person does it: the PIN, then Allow here. */
    const pair = async () => {
        const c = dial(), { code } = host.issuePin();
        expect(await c.hello({ kind: 'pin', code })).toMatchObject({ kind: 'pairing' });
        host.answerPair(host.status().pairRequests[0]!.id, true);
        const welcome = await c.next();
        expect(welcome).toMatchObject({ kind: 'welcome', token: expect.any(String) });
        return { c, token: (welcome as { token: string }).token };
    };
    const lock = () => host.remote.setMachineLock(VIEW), unlock = () => host.remote.setMachineLock(null);

    it('CONTROL: an unlocked one lets a paired device in and pairs another', async () => {
        const { token } = await pair();
        expect(await dial().hello({ kind: 'token', token })).toMatchObject({ kind: 'welcome' });
        await pair();
        expect(host.status().devices).toHaveLength(2);
    });
    it('cuts off a connected device, by PIN and by its saved pairing, and says where it is unlocked', async () => {
        const { c, token } = await pair(), again = dial();
        await again.hello({ kind: 'token', token });
        await again.call('baton.take');
        lock();
        expect(await c.next()).toEqual(REFUSED);
        expect(await again.next()).toEqual(REFUSED);
        await settled();
        expect([c.closed(), again.closed(), host.status().connections]).toEqual([true, true, []]);
        expect(REFUSED.reason).not.toMatch(/not paired/i);
    });
    it('keeps a paired device out, which comes in again after the unlock without pairing again', async () => {
        const { token } = await pair();
        lock();
        for (let i = 0; i < 2; i++) { const c = dial(); expect(await c.hello({ kind: 'token', token })).toEqual(REFUSED); await settled(); expect(c.closed()).toBe(true); }
        expect(host.status().devices).toHaveLength(1);
        unlock();
        const back = await dial().hello({ kind: 'token', token });
        expect(back).toMatchObject({ kind: 'welcome' });
        expect(back).not.toHaveProperty('token');
        expect(host.status().pairRequests).toEqual([]);
    });
    it('from the start of the host, when it was locked before', async () => {
        const { token } = await pair();
        await host.close(); await open();
        const h = await (async () => { const before = await lockOf(); await before.say(ok(LOCKED)); return lockOf(new Error('offline')); })();
        h.lock.onChange((v) => host.remote.setMachineLock(v));
        expect(await dial().hello({ kind: 'token', token })).toEqual(REFUSED);
        await h.say(ok(own()));
        expect(await dial().hello({ kind: 'token', token })).toMatchObject({ kind: 'welcome' });
    });
    it('changes blocked: a phone that is connected and was not told has its change refused, and reads why', async () => {
        const { token } = await pair(), line = inMemoryPair();
        for (const cb of connections) cb(line.server);
        const phone = connectRemote(line.client, { kind: 'token', token }, 'phone', { profile: 'mobile' });
        await phone.ready;
        await phone.takeBaton();
        await phone.bridge.prompt('agent_a', 'before');
        expect(JSON.stringify(reached)).toContain('before');
        host.remote.lock(); await settled();
        expect(phone.state()).toMatchObject({ connected: true, locked: false });
        reached = [];
        expect(await phone.bridge.prompt('agent_a', 'after')).toMatchObject({ ok: false, reason: 'changes from other machines are blocked on this Genie' });
        expect(JSON.stringify(reached)).not.toContain('after');
        phone.close();
    });
    it('a device it does not know still hears that it is not paired', async () => {
        lock();
        expect(await dial().hello({ kind: 'token', token: 'made-up' })).toEqual({ kind: 'refused', reason: 'this device is not paired with studio' });
    });
    it('gives out no PIN, and says nothing of one that is typed: right and wrong read the same', async () => {
        const { code } = host.issuePin();
        lock();
        expect(host.status().pin).toBeNull();
        expect(host.status().pinEnded).toBeNull();
        expect(() => host.issuePin()).toThrow('studio is locked, so no device can pair with it. Unlock it on tynn.example.');
        for (const c of [code, '000000']) expect(await dial().hello({ kind: 'pin', code: c })).toEqual(REFUSED);
        expect(host.status().pairRequests).toEqual([]);
        // The one that was on screen pairs nothing afterwards either.
        unlock();
        expect(await dial().hello({ kind: 'pin', code })).toMatchObject({ kind: 'refused', reason: expect.stringMatching(/no PIN is active/) });
    });
    it('ends a pairing that waits for Allow: it is gone from the screen, and Allow pairs nothing any more', async () => {
        const c = dial(), { code } = host.issuePin();
        await c.hello({ kind: 'pin', code });
        const { id } = host.status().pairRequests[0]!;
        lock();
        expect(await c.next()).toEqual(REFUSED);
        expect(host.status().pairRequests).toEqual([]);
        expect(host.answerPair(id, true)).toMatchObject({ ok: false });
        await settled();
        expect([host.status().devices, c.closed()]).toEqual([[], true]);
    });
    it('Allow pressed in the same moment pairs nothing', async () => {
        const c = dial(), { code } = host.issuePin();
        await c.hello({ kind: 'pin', code });
        host.answerPair(host.status().pairRequests[0]!.id, true);
        lock();
        await settled();
        expect(host.status().devices).toEqual([]);
        expect(await c.next()).toEqual(REFUSED);
    });
    it('ends a device\'s Take Over window, and the sites that ride on its connection', async () => {
        const { c, token } = await pair();
        await c.call('baton.take');
        const { ticket } = ((await c.call('takeOver', 'agent_a')) as { value: { ticket: string } }).value;
        const window = dial();
        expect(await window.hello({ kind: 'token', token }, { companion: ticket })).toMatchObject({ kind: 'welcome' });
        expect(host.remote.siteRefusal(c.server, 'shop.gen')).toBeNull();
        lock();
        // It hears that its window stopped driving as well.
        let heard = await window.next();
        while (heard.kind === 'event') heard = await window.next();
        expect(heard).toEqual(REFUSED);
        await settled();
        expect(ended).toEqual(['term_1']);
        expect(host.remote.siteRefusal(c.server, 'shop.gen')).toMatch(/has not let this connection in/);
    });
    it('this computer\'s own window goes on, and what came through Tynn is Tynn\'s to end', async () => {
        const mine = dial({ kind: 'local', label: 'window', isOwner: true, workspaceId: null, readonly: false }), relay = dial({ label: 'laptop', isOwner: true, workspaceId: null, readonly: false }), waiting = dial({ label: 'guest', isOwner: false, workspaceId: null, readonly: false });
        await mine.hello({ kind: 'local' }); await relay.hello({ kind: 'relay' });
        expect(await waiting.hello({ kind: 'relay' })).toMatchObject({ kind: 'pairing' });
        lock();
        expect(await mine.call('prompt', 'agent_a', 'x')).toMatchObject({ ok: true });
        expect(await relay.call('baton.status')).toMatchObject({ ok: true });
        await settled();
        expect([mine.closed(), relay.closed(), waiting.closed(), host.status().pairRequests.length]).toEqual([false, false, false, 1]);
        const another = dial({ kind: 'local', label: 'window 2', isOwner: true, workspaceId: null, readonly: false });
        expect(await another.hello({ kind: 'local' })).toMatchObject({ kind: 'welcome' });
    });
    it('the windows are told of it, of the unlock, and of what it takes, in what they are given to draw', async () => {
        const replica = new RemoteAccessReplica('studio', async () => host.status());
        const drawn = () => machineFeatureSnapshot({ remote: replica, pairing: replica.pairing, pluginsDir: '', catalogDefinitions: () => [], settings: { snapshot: () => ({}) }, plugins: { list: () => [] }, integrations: () => ({}) } as never, {} as never, {}).remote;
        let told = 0;
        host.onChange(() => { told += 1; });
        await replica.refresh();
        expect(drawn()).not.toHaveProperty('machineLock');
        lock(); await replica.refresh();
        expect(drawn()).toMatchObject({ machineLock: VIEW, locked: false });
        const before = told;
        host.remote.setMachineLock({ ...VIEW, signedOut: true }); await replica.refresh();
        expect(told).toBeGreaterThan(before);
        expect(drawn()).toMatchObject({ machineLock: { ...VIEW, signedOut: true } });
        unlock(); await replica.refresh();
        expect(drawn()).not.toHaveProperty('machineLock');
    });
    it('genie-host: kept before the listener opens, asked again when remote access or the sign-in changes, told by its own lock and by adding again', () => {
        const src = readFileSync(new URL('../src/main/genie-host.ts', import.meta.url), 'utf8');
        expect(src.indexOf('machineLock.onChange((lock) => remoteAccessHost.remote.setMachineLock(lock));')).toBeGreaterThan(src.indexOf('const remoteAccessHost = await RemoteAccessHost.open({'));
        expect(src.indexOf('machineLock.onChange((lock) =>')).toBeLessThan(src.indexOf('const remoteSwitch = remoteAccess({'));
        expect(src).toMatch(/if \(settings\.snapshot\(\)\.remote_access === true\) machineLock\.start\(\);/);
        expect(src).toMatch(/account\.onChange\(\(\) => \{ void relayHostService\.register\(\)\.then\(\(\) => machineLock\.start\(\), \(\) => machineLock\.start\(\)\); machineLock\.look\(\); \}\);/);
        expect(src).toMatch(/if \(added\.ok\) await machineLock\.check\(\);/);
        expect(src).toMatch(/locked: \(id\) => machineLock\.lockedHere\(id\),/);
    });
});

describe('the device that is kept out', () => {
    it('reads the reason, the code and the page, and no page that is not one', () => {
        const read = (over: object) => { const r = parseMessage(JSON.stringify({ kind: 'refused', reason: 'x', ...over })); return r.ok ? r.message : null; };
        expect(read({ code: 'locked', unlockAt: MANAGE })).toEqual({ kind: 'refused', reason: 'x', code: 'locked', unlockAt: MANAGE });
        for (const unlockAt of ['javascript:alert(1)', 'file:///etc/hosts', 'tynn.example', 7]) expect(read({ code: 'locked', unlockAt })).toEqual({ kind: 'refused', reason: 'x', code: 'locked' });
        expect(read({ code: 'something', unlockAt: MANAGE })).toEqual({ kind: 'refused', reason: 'x' });
    });
    it('its window knows that it is locked out, whether it was in or not', async () => {
        for (const wasIn of [true, false]) {
            const pair = inMemoryPair(), remote = connectRemote(pair.client, { kind: 'token', token: 't' }, 'laptop');
            if (wasIn) { pair.server.send(JSON.stringify({ kind: 'welcome', connectionId: 'c1', host: 'studio', isOwner: true, workspaceId: null })); await remote.ready; }
            pair.server.send(JSON.stringify(REFUSED)); await settled();
            pair.server.close(); await settled();
            expect(remote.state()).toMatchObject({ connected: false, lockedOut: { reason: REFUSED.reason, url: MANAGE } });
            if (!wasIn) expect(await remote.ready).toMatchObject({ ok: false, reason: REFUSED.reason });
        }
    });
    it('one that types a PIN reads the words at the form: it is not paired, so nothing says that it stays so', async () => {
        for (const wasIn of [true, false]) {
            const pair = inMemoryPair(), remote = connectRemote(pair.client, { kind: 'pin', code: '123456' }, 'laptop');
            if (wasIn) { pair.server.send(JSON.stringify({ kind: 'welcome', connectionId: 'c1', host: 'studio', isOwner: true, workspaceId: null, token: 't' })); await remote.ready; }
            pair.server.send(JSON.stringify(REFUSED)); await settled();
            expect(remote.state().lockedOut ?? null).toEqual(wasIn ? { reason: REFUSED.reason, url: MANAGE } : null);
            if (!wasIn) expect(await remote.ready).toMatchObject({ ok: false, reason: REFUSED.reason });
        }
    });
    const out = { reason: REFUSED.reason, url: MANAGE }, state = (over: object) => ({ connected: false, lastRefusal: null, ...over });
    it('goes on saying so while it tries again, until it is let in or hears something else', () => {
        expect(lockedOutAfter(null, state({ lockedOut: out, lastRefusal: out.reason }))).toEqual(out);
        expect(lockedOutAfter(out, state({}))).toEqual(out);
        expect(lockedOutAfter(out, state({ connected: true }))).toBeNull();
        expect(lockedOutAfter(out, state({ lastRefusal: 'could not reach studio' }))).toBeNull();
        expect(lockedOutAfter(out, null)).toBeNull();
        expect(lockedOutAfter(null, state({}))).toBeNull();
    });
    it('a phone shows it instead of Reconnecting, and is not asked for a PIN', () => {
        const phone = { connected: false, everConnected: true, hasToken: true, refusal: lockedWords('studio', 'tynn.example') };
        expect(mobilePhase(phone)).toBe('reconnecting');
        expect(mobilePhase({ ...phone, lockedOut: true })).toBe('locked');
        expect(mobilePhase({ ...phone, lockedOut: true, connected: true })).toBe('ready');
        expect(mobilePhase({ ...phone, lockedOut: true, hasToken: false })).toBe('pair');
        const html = renderToStaticMarkup(<MobileLocked lockedOut={out} />);
        expect(html).toMatch(/data-mobile="locked"/);
        expect(html).toContain(out.reason);
        expect(html).toContain(`href="${MANAGE}"`);
        expect(html).toMatch(/This phone stays paired and connects again by itself/);
    });
    it('without a page it says the words, and offers nothing that leads nowhere', () => {
        const html = renderToStaticMarkup(<LockedOutPanel lockedOut={{ ...out, url: null }} device="computer" />);
        expect(html).toContain(out.reason);
        expect(html).not.toContain('unlock-on-tynn');
        expect(html).toMatch(/This computer stays paired/);
    });
    it('both windows show it and try again by themselves; another machine\'s own window also when it never was in', () => {
        const src = readFileSync(new URL('../src/renderer/App.tsx', import.meta.url), 'utf8');
        expect(src.match(/setLockedOut\(\(before\) => lockedOutAfter\(before, state\)\)/g)).toHaveLength(2);
        expect(src).toMatch(/remote\.phase === 'locked' && remote\.lockedOut\) return <MobileLocked/);
        expect(src).toMatch(/\) : remote\.lockedOut \? \(\s+<LockedOutPanel lockedOut=\{remote\.lockedOut\} device="computer" \/>/);
        expect(src).toMatch(/if \(!r\.ok && next\.state\(\)\.lockedOut && bound !== null && ticket === null\) redial\.dropped\(\);/);
    });
});

describe('Remote access on the machine itself', () => {
    const remote = (over: Partial<RemoteSection> = {}): RemoteSection => ({ host: 'studio', url: 'ws://studio.example:7421/genie', unavailable: null, locked: false, pin: null, devices: [], enabled: true, firewall: false, connections: [], ...over });
    const page = (r: RemoteSection, tooOld = false) => renderToStaticMarkup(<TynnTooOldContext.Provider value={{ tooOld: tooOld ? { reason: 'Update Genie' } : null, updates: null, recheck: null } as never}><SettingsSurface data={{ ...EMPTY_FEATURES, settings: { values: {} }, remote: r }} onAction={() => {}} onNavigate={() => {}} section="remote" workspaces={[]} /></TynnTooOldContext.Provider>);
    const notice = (html: string) => /data-machine-locked="([^"]+)"/.exec(html)?.[1] ?? null;

    it('CONTROL: not locked, it offers a PIN and says nothing of a lock', () => {
        const html = page(remote());
        expect([notice(html), html.includes('data-action="pair-device"')]).toEqual([null, true]);
    });
    it('locked: says so where the PIN would be, with the way to the unlock', () => {
        const html = page(remote({ machineLock: VIEW }));
        expect([notice(html), html.includes('data-action="pair-device"')]).toEqual(['locked', false]);
        expect(html).toMatch(/This computer is locked/);
        expect(html).toContain(`href="${MANAGE}"`);
        expect(html).toContain('Unlock on tynn.example');
    });
    it('and nothing there says that it can be reached', () => {
        const tynnWorkstation = { registered: true, host: HOST, workstationId: 'ws_own', role: null, relay: { state: 'reachable', relay: 'wss://relay.example' } } as unknown as NonNullable<RemoteSection['tynnWorkstation']>;
        const open = page(remote({ tynnWorkstation })), locked = page(remote({ tynnWorkstation, machineLock: VIEW }));
        expect(open).toMatch(/Your other machines can reach studio through Tynn[\s\S]*Reachable through the Tynn relay/);
        expect(locked).not.toMatch(/can reach studio through Tynn|Reachable through/);
        expect(locked).toContain('Remote access is on, but nothing can reach studio while it is locked.');
    });
    it.each<[string, RemoteSection, boolean, RegExp, string | null]>([
        ['signed-out', remote({ machineLock: { ...VIEW, signedOut: true } }), false, /Sign in to Tynn to unlock it/, 'machine-lock-sign-in'],
        ['removed', remote({ machineLock: VIEW, tynnWorkstation: { registered: false, removed: true, reason: 'removed' } }), false, /Add it again under Who has access/, 'machine-lock-access'],
        ['too-old', remote({ machineLock: { ...VIEW, signedOut: true } }), true, /Update Genie first/, null],
    ])('%s: says what it takes to get out of the lock from here', (state, section, tooOld, words, action) => {
        const html = page(section, tooOld);
        expect(notice(html)).toBe(state);
        expect(html).toMatch(words);
        expect(html).not.toContain('data-action="machine-unlock"');
        if (action) expect(html).toContain(`data-action="${action}"`);
    });
    it('"lock" is the machine lock alone: blocking changes has its own name, and says that others can still look', () => {
        expect(page(remote())).toMatch(/>Block changes<[\s\S]*Refuses changes from other machines until you allow them again; they can still look\./);
        expect(page(remote({ locked: true }))).toMatch(/>Allow changes<[\s\S]*Changes from other machines are refused until you allow them again; they can still look\./);
    });
});
