// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { act, useEffect, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountsSnapshot } from '../src/core/accounts-view.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { ACCOUNTS_EVENT, inMemoryPair, type PreAuth, type ServerConnection, type WireMessage } from '../src/core/remote-protocol.js';
import { accountsOwnAnswers } from '../src/main/accounts-protocol.js';
import { buildHostApi } from '../src/main/host-api.js';
import { hostRemoteApi } from '../src/main/remote-access-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { connectRemote, type RemoteClient } from '../src/renderer/remote-bridge.js';
import { useAccounts, type AccountsSource } from '../src/renderer/use-accounts.js';
import { windowBridge } from '../src/renderer/window-address.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/**
 * ANOTHER MACHINE'S WINDOW HEARS THAT THE ACCOUNTS CHANGED (Tynn #1285), and reads them again: a switch made there shows as under
 * way, and as over, here too. It is told only that they changed, and only while it may read them.
 */
const tick = () => new Promise<void>((done) => setImmediate(done));
const settle = async () => { for (let i = 0; i < 8; i++) await tick(); };
const ACCOUNTS = (id: string): AccountsSnapshot => ({ providers: [], offers: [], atWork: [{ action: 'accounts.switch', of: id }] }) as unknown as AccountsSnapshot;

describe('the host says so', () => {
    let dir: string, devices: DeviceStore, host: RemoteHost, accept: (connection: ServerConnection) => void, reads = 0, current = 'account_a';
    const listeners = new Set<() => void>(), closes: Array<() => void> = [];
    const changed = async () => { for (const l of [...listeners]) l(); await settle(); };
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'accounts-changed-')); let seq = 0; reads = 0; current = 'account_a';
        devices = await DeviceStore.open(dir, { now: Date.now, random: () => `changed-${++seq}` });
        const own = accountsOwnAnswers({ list: () => { reads += 1; return ACCOUNTS(current); }, act: () => ({ ok: true }), dismissOffer: () => true });
        const api = hostRemoteApi({ hostName: 'studio', own, alone: buildHostApi(protocolContractDeps(dir)), accounts: { onChange: (l) => { listeners.add(l); return () => { listeners.delete(l); }; } } });
        host = new RemoteHost({ api, hostName: 'studio', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: { onConnection: (l) => { accept = l; return () => {}; } } });
    });
    afterEach(async () => { for (const close of closes.splice(0)) close(); await settle(); listeners.clear(); await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

    /** A client as it is on the wire: every frame it was sent. */
    const client = async (over: Partial<PreAuth>, hello: object = {}) => {
        const pair = inMemoryPair(), frames: WireMessage[] = [];
        pair.client.onMessage((text) => { frames.push(JSON.parse(text) as WireMessage); });
        const preAuth = { kind: 'relay', label: 'Laptop', isOwner: false, workspaceId: null, readonly: false, ...over } as PreAuth;
        accept({ ...pair.server, preAuth }); closes.push(() => pair.client.close());
        pair.client.send(JSON.stringify({ kind: 'hello', auth: { kind: preAuth.kind === 'local' ? 'local' : 'relay' }, ...hello })); await settle();
        const events = () => frames.filter((f) => f.kind === 'event') as unknown as Array<{ channel: string; payload: unknown }>;
        const may = async () => { const from = frames.length; pair.client.send(JSON.stringify({ kind: 'call', id: 900 + from, method: 'accounts.list', args: [] })); await settle(); return (frames.slice(from).find((f) => f.kind === 'result') as { ok?: boolean } | undefined)?.ok === true; };
        return { told: () => events().filter((e) => e.channel === ACCOUNTS_EVENT), events, may };
    };

    it.each([['the owner’s window on another machine', { isOwner: true }], ['somebody with full control of the whole machine', {}]] as const)('%s is told, each time', async (_who, over) => {
        const c = await client(over);
        expect(await c.may()).toBe(true);
        await changed(); await changed();
        expect(c.told()).toHaveLength(2);
    });

    it('IT IS A COUNTER, and nothing of any account', async () => {
        const c = await client({ isOwner: true });
        await changed(); await changed();
        const said = c.told().map((e) => e.payload as { revision: number });
        expect(said.map((p) => Object.keys(p))).toEqual([['revision'], ['revision']]);
        expect(said.every((p) => Number.isInteger(p.revision))).toBe(true);
        expect(said[1]!.revision).toBeGreaterThan(said[0]!.revision);
    });

    it.each([['a guest of one workspace', { workspaceId: 'work' }], ['a guest who only reads', { readonly: true }]] as const)('%s may not read them and is not told; one who may is, at the same time', async (_who, over) => {
        const c = await client(over), other = await client({ isOwner: true, label: 'Desk' });
        expect(await c.may()).toBe(false);
        await changed();
        expect(other.told()).toHaveLength(1);
        expect(c.told()).toEqual([]);
    });

    it('ASKED AS IT IS SENT: a guest’s window put on View while it is connected hears nothing more, until it has Control again', async () => {
        const c = await client({});
        await changed();
        expect(c.told()).toHaveLength(1);
        host.setMode('Laptop', 'view'); await settle();
        expect(await c.may()).toBe(false);
        await changed(); await changed();
        expect(c.told()).toHaveLength(1);
        host.setMode('Laptop', 'control'); await settle();
        await changed();
        expect(c.told()).toHaveLength(2);
    });

    it('the owner’s own window on another machine, put on View, may still read them, so it is still told', async () => {
        const c = await client({ isOwner: true });
        host.setMode('Laptop', 'view'); await settle();
        expect(await c.may()).toBe(true);
        await changed();
        expect(c.told()).toHaveLength(1);
    });

    it('a device that was taken off the list while it is connected hears nothing more', async () => {
        const pair = inMemoryPair(); accept(pair.server);
        const c = connectRemote(pair.client, { kind: 'pin', code: host.issuePin().code }, 'Laptop', { drive: true }); closes.push(() => c.close());
        expect(await c.ready).toEqual({ ok: true }); await settle();
        expect(c.bridge.onAccountsChanged).toBeTypeOf('function');
        let heard = 0; c.bridge.onAccountsChanged!(() => { heard += 1; });
        await changed();
        expect(heard).toBe(1);
        expect(host.revokeDevice(host.devices()[0]!.id)).toBe(true); await settle();
        await changed();
        expect(heard).toBe(1);
    });

    it.each(['control', 'view'] as const)('the owner’s own phone, on %s, is not told, though it is the owner’s; a window of the owner is, at the same time', async (mode) => {
        const phone = await client({ isOwner: true, label: 'Phone' }, { profile: 'mobile' }), other = await client({ isOwner: true });
        host.setMode('Phone', mode); await settle();
        await changed();
        expect(other.told()).toHaveLength(1);
        expect(phone.told()).toEqual([]);
    });

    it('a phone, which shows no accounts, is not told; this machine’s own window hears what it heard before, and no more', async () => {
        const phone = await client({ isOwner: true, label: 'Phone' }, { profile: 'mobile' }), own = await client({ kind: 'local', label: 'local', isOwner: true } as Partial<PreAuth>), other = await client({ isOwner: true });
        const before = own.events().length;
        await changed();
        expect(other.told()).toHaveLength(1);
        expect(phone.told()).toEqual([]);
        expect(own.events().slice(before)).toEqual([]);
        const pair = inMemoryPair(); accept({ ...pair.server, preAuth: { kind: 'local', label: 'local', isOwner: true, workspaceId: null, readonly: false } });
        const bridge = connectRemote(pair.client, { kind: 'local' }, 'this machine'); closes.push(() => bridge.close()); await bridge.ready;
        expect(bridge.bridge.accounts).toBeDefined();
        expect(bridge.bridge.onAccountsChanged).toBeUndefined();
    });

    it('A LINE THAT WAS LOST AND CAME BACK: the same window shows the account that was switched to meanwhile, with nothing else to make it read', async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        const box = document.createElement('div'), root = createRoot(box), ROOM = {}; let shown: AccountsSnapshot | undefined, connected = false;
        // What App does: each dial is a new client, and a window of another machine whose line is away has no bridge.
        const Window = ({ client }: { client: RemoteClient }) => {
            const [state, setState] = useState(client.state());
            useEffect(() => { const off = client.onState(setState); setState(client.state()); return off; }, [client]);
            connected = state.connected;
            [shown] = useAccounts(windowBridge({ bound: 'studio', connected: state.connected, remote: client.bridge, local: undefined }), ROOM, state.viewOnly === true);
            return null;
        };
        const dial = async () => {
            const pair = inMemoryPair(); accept({ ...pair.server, preAuth: { kind: 'relay', label: 'Laptop', isOwner: true, station: 'ws_laptop', workspaceId: null, readonly: false } });
            const c = connectRemote(pair.client, { kind: 'relay' }, 'Laptop'); closes.push(() => c.close());
            await act(async () => { root.render(<Window client={c} />); await c.ready; await settle(); });
            return pair;
        };
        const line = await dial();
        expect([connected, shown, reads]).toEqual([true, ACCOUNTS('account_a'), 1]);
        await act(async () => { line.server.close(); await settle(); });
        expect(connected).toBe(false);
        current = 'account_b';
        await act(async () => { await changed(); });
        expect([shown, reads]).toEqual([ACCOUNTS('account_a'), 1]);
        await dial();
        expect([connected, shown, reads]).toEqual([true, ACCOUNTS('account_b'), 2]);
        act(() => { root.unmount(); });
    });

    it('genie-host says it wherever it tells its own windows', () => {
        const source = readFileSync(join(__dirname, '..', 'src', 'main', 'genie-host.ts'), 'utf8');
        expect(source).toMatch(/accountsChangedNow = \(\) => \{ engine\.callback\(\{ name: 'toolSignal', signal: \{ kind: 'accounts-changed' \} \}\); for \(const listener of \[\.\.\.accountChanges\]\) listener\(\); \};/);
        expect(source).toMatch(/accounts: \{ onChange: \(listener\) => \{ accountChanges\.add\(listener\);/);
    });
});

describe('the window reads them again', () => {
    let root: Root, box: HTMLDivElement, shown: AccountsSnapshot | undefined, say: () => void, act1: (action: { agentId: null; kind: string }) => void, answers: Array<(s: AccountsSnapshot | null) => void>;
    /** A host that answers when it is let: `answers` holds every read that was asked. */
    const bridgeOf = (own = false): AccountsSource => ({
        accounts: () => new Promise((done) => { answers.push(done); }),
        ...(own ? { onAction: (l: never) => { act1 = l; return () => {}; } } : { onAccountsChanged: (l: () => void) => { say = l; return () => { say = () => {}; }; } }),
    });
    const Probe = ({ bridge, room, watching }: { bridge: AccountsSource; room?: unknown; watching?: unknown }) => { [shown] = useAccounts(bridge, room, watching); return null; };
    const render = (node: ReactNode) => act(async () => { root.render(node); });
    const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    const reply = (n: number, s: AccountsSnapshot | null) => act(async () => { answers[n]!(s); await Promise.resolve(); });
    beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; vi.useFakeTimers(); answers = []; say = () => {}; act1 = () => {}; shown = undefined; box = document.createElement('div'); root = createRoot(box); });
    afterEach(() => { act(() => root.unmount()); vi.useRealTimers(); });

    it('SEVERAL CHANGES CLOSE TOGETHER are one read, after the last of them', async () => {
        await render(<Probe bridge={bridgeOf()} />);
        await reply(0, ACCOUNTS('a'));
        say(); await pass(60); say(); await pass(60); say(); await pass(60);
        expect(answers).toHaveLength(1);
        await pass(200);
        expect(answers).toHaveLength(2);
        await reply(1, ACCOUNTS('b'));
        expect(shown).toEqual(ACCOUNTS('b'));
        await pass(5_000);
        expect(answers).toHaveLength(2);
    });

    it('changes that never stop do not keep the window from reading', async () => {
        await render(<Probe bridge={bridgeOf()} />);
        for (let n = 0; n < 30; n++) { say(); await pass(50); }
        expect(answers.length).toBeGreaterThan(1);
        expect(answers.length).toBeLessThan(5);
    });

    it('A READ THAT IS GOING hides no later change: it is read again, and the older answer does not replace the newer', async () => {
        await render(<Probe bridge={bridgeOf()} />);
        await reply(0, ACCOUNTS('a'));
        say(); await pass(200);
        expect(answers).toHaveLength(2);
        say(); await pass(200);
        expect(answers).toHaveLength(3);
        await reply(2, ACCOUNTS('new'));
        expect(shown).toEqual(ACCOUNTS('new'));
        await reply(1, ACCOUNTS('old'));
        expect(shown).toEqual(ACCOUNTS('new'));
    });

    it('a read that was refused, or came to nothing, leaves what is shown, and what an earlier one still answers is shown', async () => {
        await render(<Probe bridge={bridgeOf()} />);
        say(); await pass(200);
        await reply(1, null);
        await reply(0, ACCOUNTS('a'));
        expect(shown).toEqual(ACCOUNTS('a'));
    });

    it('a window that has Control again reads them, for what it was not told on View', async () => {
        const bridge = bridgeOf();
        await render(<Probe bridge={bridge} watching />);
        await reply(0, null);
        await render(<Probe bridge={bridge} watching={false} />);
        expect(answers).toHaveLength(2);
    });

    it('a window that closed, or went to another machine, reads nothing for a change it heard before', async () => {
        await render(<Probe bridge={bridgeOf()} />);
        say();
        await render(<Probe bridge={bridgeOf()} />);
        expect(answers).toHaveLength(2);
        await pass(5_000);
        expect(answers).toHaveLength(2);
    });

    it('THIS MACHINE’S OWN WINDOW as before: each of its three words is a read at once, any other is none', async () => {
        await render(<Probe bridge={bridgeOf(true)} />);
        for (const kind of ['account-switch', 'accounts-changed', 'account-notice', 'thumbsUp']) act(() => { act1({ agentId: null, kind }); });
        expect(answers).toHaveLength(4);
        await pass(5_000);
        expect(answers).toHaveLength(4);
    });

    it('App reads the accounts through it alone, and again when it may do more than watch', () => {
        const app = readFileSync(join(__dirname, '..', 'src', 'renderer', 'App.tsx'), 'utf8');
        expect(app).toContain('useAccounts(resolvedBridge, rateLimits, remote.state?.viewOnly === true)');
        expect(app).not.toMatch(/setAccountsSnapshot/);
    });
});
