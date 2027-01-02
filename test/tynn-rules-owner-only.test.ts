import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Baton, PairingPins } from '../src/core/remote.js';
import { REMOTE_METHODS, inMemoryPair, parseMessage, type ClientTransport, type PreAuth, type WireMessage } from '../src/core/remote-protocol.js';
import { TYNN_PAGES } from '../src/core/tynn-pages.js';
import { RULES_API } from '../src/core/tynn-rules.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/**
 * THE RULES ARE THE OWNER'S, ON ANY OF THE OWNER'S DEVICES (PM GC-4, Tynn #935; pm-cutover §4.2, §6.3).
 *
 * The Rules page rides the Tynn tab's existing page doors (`workspaces.tynnPage` / `workspaces.tynnPageAction`): it adds
 * no wire method, so the split's protocol is untouched, and those two are the owner's alone (core/owners-tynn.ts).
 * Measured here over the relay, with the host's own gate:
 *  - a Tynn share-link guest of the workspace (control or read-only) asking for the rules, or making any rules write,
 *    is refused BEFORE the host is asked;
 *  - the owner on a paired device, over the same relay, reaches the host with the same calls (the positive control: the
 *    refusal measures the principal, not a call the host could not answer).
 */

const RULE_WRITES = [
    { action: 'rules.repo.edit', id: 'r1', body: { rules: { 'wip.limit': 6 }, expected_revision: 4 } },
    { action: 'rules.agent.edit', id: 'a1', body: { rules: { tier: 'bounded' }, expected_revision: 2 } },
    { action: 'rules.override.select', body: { agent_id: 'a1', repository_id: 'r1', key: 'wip.limit', reason: 'Pairing week', expected_revision: 7 } },
    { action: 'rules.override.clear', id: 'o1', body: { expected_revision: 7 } },
    { action: 'rule_proposal.approve', id: 'q1' },
    { action: 'rule_proposal.reject', id: 'q1', body: { reason: 'Not this week' } },
];

function fakeApi() {
    const calls: Array<{ method: string; args: unknown[] }> = [];
    const api: HostApi = {
        invoke: async (method, args) => {
            calls.push({ method, args });
            if (method === 'snapshot') return { agents: [], workspaces: [{ id: 'tynn', path: '/w/tynn' }] };
            return { ok: true };
        },
        onEvent: () => () => {},
        workspaceOfAgent: () => null,
        workspaceOfTerminal: () => null,
        workspacePaths: () => ({ tynn: '/w/tynn' }),
    };
    return { api, calls };
}

function client(t: ClientTransport) {
    const inbox: WireMessage[] = [];
    const waiters: Array<(m: WireMessage) => void> = [];
    t.onMessage((text) => { const r = parseMessage(text); if (!r.ok) throw new Error(r.reason); const w = waiters.shift(); if (w) w(r.message); else inbox.push(r.message); });
    const next = () => (inbox.length > 0 ? Promise.resolve(inbox.shift()!) : new Promise<WireMessage>((r) => waiters.push(r)));
    let id = 0;
    const call = async (method: string, ...args: unknown[]) => { t.send(JSON.stringify({ kind: 'call', id: ++id, method, args })); return next() as Promise<Extract<WireMessage, { kind: 'result' }>>; };
    return { call, next, send: (frame: unknown) => t.send(JSON.stringify(frame)) };
}

let dir: string;
let devices: DeviceStore;
let api: ReturnType<typeof fakeApi>;
let connectRelay: (who: PreAuth) => ReturnType<typeof client>;

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie2-rules-owner-'));
    api = fakeApi();
    devices = await DeviceStore.open(dir, { now: () => 1_000_000, random: () => 'tok' });
    const connections: Array<(c: ReturnType<typeof inMemoryPair>['server']) => void> = [];
    new RemoteHost({
        now: () => 1_000_000, confirm: allowEveryPairing, api: api.api, hostName: 'alphar', baton: new Baton(),
        pins: new PairingPins({ now: () => 1_000_000 }), devices,
        transport: { onConnection: (cb) => { connections.push(cb); return () => {}; } },
    });
    connectRelay = (who) => { const pair = inMemoryPair(); for (const cb of connections) cb({ ...pair.server, remoteAddress: 'relay:wren', preAuth: who }); return client(pair.client); };
});

afterEach(async () => {
    await devices.flushed();
    await rm(dir, { recursive: true, force: true });
});

const GUEST: PreAuth = { label: 'wren', isOwner: false, workspaceId: 'tynn', readonly: false };
const WHOLE_GUEST: PreAuth = { label: 'wren', isOwner: false, workspaceId: null, readonly: false };
const READONLY_GUEST: PreAuth = { label: 'wren', isOwner: false, workspaceId: 'tynn', readonly: true };
const OWNER: PreAuth = { label: 'owner-laptop', isOwner: true, station: 'ws_laptop', workspaceId: null, readonly: false };

async function admitted(who: PreAuth) {
    const c = connectRelay(who);
    c.send({ kind: 'hello', auth: { kind: 'relay' }, label: who.label });
    let welcome = await c.next();
    while (welcome.kind === 'pairing') welcome = await c.next();
    expect(welcome).toMatchObject({ kind: 'welcome', isOwner: who.isOwner });
    if (!who.readonly) expect(await c.call('baton.take')).toMatchObject({ ok: true });
    return c;
}
const asked = (method: string) => api.calls.filter((x) => x.method === method).length;

describe('the Rules add no wire method: the page and its writes ride the tab\'s page doors', () => {
    it('rules is a page of the tab, and every rules action is one of its page actions', () => {
        expect(TYNN_PAGES).toContain('rules');
        expect(RULE_WRITES.map((w) => w.action).every((a) => Object.hasOwn(RULES_API, a))).toBe(true);
    });

    // Tynn's rules and rule proposals. A council's proposal (Tynn #867) is another thing: the owner's agents' own, read from
    // this host and never from Tynn. That one method is named; any other, a second one of the councils too, is refused.
    const OF_A_COUNCIL = 'councils.proposal';
    const aboutRules = (methods: readonly string[]) => methods.filter((m) => /rule|proposal/i.test(m) && m !== OF_A_COUNCIL);

    it('no wire method is about Tynn’s rules or their proposals; the page doors are on the wire', () => {
        expect(aboutRules(REMOTE_METHODS)).toEqual([]);
        expect(REMOTE_METHODS).toContain(OF_A_COUNCIL);
        const others = ['rules.list', 'tynn.proposal', 'workspaces.ruleProposals', 'councils.proposals', 'councils.rules'];
        expect(aboutRules([...others, OF_A_COUNCIL])).toEqual(others);
        expect(REMOTE_METHODS).toEqual(expect.arrayContaining(['workspaces.tynnPage', 'workspaces.tynnPageAction']));
    });
});

describe('a share-link guest is refused the Rules before the host is asked; the owner\'s paired device reaches it', () => {
    for (const who of [GUEST, WHOLE_GUEST, READONLY_GUEST]) {
        const kind = who.readonly ? 'a read-only guest' : who.workspaceId === null ? 'a control guest of the whole computer' : 'a control guest';
        it(`${kind}: reading the rules is refused`, async () => {
            const c = await admitted(who);
            const r = await c.call('workspaces.tynnPage', 'tynn', 'rules', {});
            expect(r).toMatchObject({ kind: 'result', ok: false });
            expect(asked('workspaces.tynnPage')).toBe(0);
        });
        it(`${kind}: every rules write is refused`, async () => {
            const c = await admitted(who);
            for (const input of RULE_WRITES) {
                const r = await c.call('workspaces.tynnPageAction', 'tynn', input);
                expect(r, input.action).toMatchObject({ kind: 'result', ok: false });
            }
            expect(asked('workspaces.tynnPageAction')).toBe(0);
        });
    }

    it('the owner over the same relay reads the rules and makes every rules write (CONTROL)', async () => {
        const c = await admitted(OWNER);
        expect(await c.call('workspaces.tynnPage', 'tynn', 'rules', {})).toMatchObject({ kind: 'result', ok: true });
        for (const input of RULE_WRITES) expect(await c.call('workspaces.tynnPageAction', 'tynn', input), input.action).toMatchObject({ kind: 'result', ok: true });
        expect(asked('workspaces.tynnPage')).toBe(1);
        expect(asked('workspaces.tynnPageAction')).toBe(RULE_WRITES.length);
        expect(api.calls.find((x) => x.method === 'workspaces.tynnPage')?.args).toEqual(['tynn', 'rules', {}]);
    });
});
