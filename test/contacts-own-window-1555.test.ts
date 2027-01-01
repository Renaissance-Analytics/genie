import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ContactsApi } from '../src/core/contacts-page.js';
import type { LocalFramePort } from '../src/core/local-frame.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { CONTACTS_METHODS, inMemoryPair, type ServerConnection } from '../src/core/remote-protocol.js';
import { contactsOwnAnswers } from '../src/main/contacts-page.js';
import { buildHostApi } from '../src/main/host-api.js';
import { hostRemoteApi } from '../src/main/remote-access-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { localSession } from '../src/renderer/local-session.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/** GENIE'S OWN WINDOW ASKS THE HOST FOR ITS CONTACTS (Tynn #1555), as it really does: its session over the frame port, not a bridge beside it. */
let dir: string, devices: DeviceStore;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1555-window-')); devices = await DeviceStore.open(dir, { now: Date.now, random: () => 'w1555' }); });
afterEach(async () => { await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

it('every call of the page reaches the host as it was made, and its answer comes back', async () => {
    const TOKEN = 'a1B2'.repeat(16), asked: unknown[][] = [], view = { machine: 'Studio PC', contacts: [], unsaved: [], invitations: [], agents: [], trouble: null };
    const said = (name: string, answer: unknown) => vi.fn(async (...args: unknown[]) => { asked.push([name, ...args]); return answer; });
    const answers = {
        read: view, invite: { ok: true, url: 'https://tynn.example/contacts/invitation#x' }, withdraw: { ok: false, reason: 'It was used already.' }, open: { ok: false, reason: 'It is over.' },
        accept: { ok: true }, decline: { ok: true }, change: { ok: true }, show: { ok: true }, cut: { ok: true, told: false },
    } as const;
    const page = Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, said(name, answer)])) as unknown as ContactsApi;
    let accept!: (connection: ServerConnection) => void;
    new RemoteHost({
        api: hostRemoteApi({ hostName: 'studio', own: contactsOwnAnswers(() => page), alone: buildHostApi(protocolContractDeps(dir)) }), hostName: 'studio', baton: new Baton(), devices,
        pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: { onConnection: (listener) => { accept = listener; return () => {}; } },
    });
    const listeners = new Set<Parameters<LocalFramePort['onFrame']>[0]>(), open = new Map<string, ReturnType<typeof inMemoryPair>['client']>();
    const mine = localSession({
        onFrame: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
        send: (action, handle, text) => {
            if (action === 'frame') { open.get(handle)?.send(text); return; }
            if (action === 'close') { open.get(handle)?.close(); open.delete(handle); return; }
            const pair = inMemoryPair();
            pair.client.onMessage((back) => { for (const l of listeners) l('frame', handle, back); });
            open.set(handle, pair.client);
            accept({ ...pair.server, preAuth: { kind: 'local', label: 'local', isOwner: true, workspaceId: null, readonly: false, window: 'main' } });
        },
    }).contacts;

    const invite = { role: 'client', whole: false, workspaces: [], askEachVisit: false, agents: ['agent_1'] } as const;
    const yes = { link: TOKEN, on: 'yours', whole: true, workspaces: [], askEachVisit: false, agents: [] } as const;
    const got = {
        read: await mine.read(true), invite: await mine.invite(invite), withdraw: await mine.withdraw('rel_9'), open: await mine.open(TOKEN), accept: await mine.accept(yes),
        decline: await mine.decline(TOKEN), change: await mine.change('rel_1', { askEachVisit: true }), show: await mine.show('rel_1', ['agent_1'], ['agent_2']), cut: await mine.cut('rel_1'),
    };
    expect(got).toEqual(answers);
    expect(Object.keys(got).map((name) => `contacts.${name}`).sort()).toEqual([...CONTACTS_METHODS].sort());
    expect(asked).toEqual([
        ['read', true], ['invite', expect.objectContaining({ role: 'client', agents: ['agent_1'] })], ['withdraw', 'rel_9'], ['open', TOKEN], ['accept', expect.objectContaining({ on: 'yours', whole: true })],
        ['decline', TOKEN], ['change', 'rel_1', { askEachVisit: true }], ['show', 'rel_1', ['agent_1'], ['agent_2']], ['cut', 'rel_1'],
    ]);
    const heard = vi.fn(), off = mine.subscribe(heard);
    await vi.waitFor(() => expect(heard).toHaveBeenCalled());
    off();
});
