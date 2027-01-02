import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { stoppedNotice } from '../src/core/deploy-notices.js';
import { DEPLOY_DECK_PREFIX } from '../src/core/deploy-view.js';
import { ownersAlone } from '../src/core/full-control.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, type PreAuth, type ServerConnection } from '../src/core/remote-protocol.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { connectRemote, type RemoteClient } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/**
 * WHO CHANGES THINGS IN DEPLOYMENT (Tynn #883): the owner of the computer, from another of their computers too. Everybody else
 * reads what they may see. What an agent asks for waits for the owner: nobody else has its card, and an answer of theirs is refused.
 */
const WHO = {
    owner: { label: 'laptop', isOwner: true, station: 'ws_laptop', workspaceId: null, readonly: false },
    ownerReads: { label: 'tablet', isOwner: true, station: 'ws_tablet', workspaceId: null, readonly: true },
    whole: { label: 'wren', isOwner: false, workspaceId: null, readonly: false },
    wholeReads: { label: 'rory', isOwner: false, workspaceId: null, readonly: true },
    one: { label: 'wim', isOwner: false, workspaceId: 'work', readonly: false },
} as const satisfies Record<string, PreAuth>;
type Who = keyof typeof WHO;
const OTHERS = ['whole', 'wholeReads', 'one'] as const;

const answer = { kind: 'inline', options: [{ id: 'approve', label: 'Approve', tone: 'ok' }, { id: 'reject', label: 'Reject', tone: 'bad' }] };
const PLAN = { id: `${DEPLOY_DECK_PREFIX}plan-1`, source: 'agent-question', agentId: 'a1', workspaceId: 'work', title: 'atlas wants to deploy', answer };
const TAKE = { ...PLAN, id: `${DEPLOY_DECK_PREFIX}take_1`, title: 'atlas wants to take over a service' };
const NOTICE = stoppedNotice({ id: 't-1', workspaceId: 'work', name: 'shop', environment: 'production' }, { id: 'd-1', state: 'failed', why: 'The build failed.', steps: [], made: true } as never, 5);
const DESTROY = { ...PLAN, id: `${DEPLOY_DECK_PREFIX}plan-2`, title: 'atlas wants to destroy shop' };
/** Genie's own, which no agent asked for. */
const CLEAN_UP = { ...PLAN, id: `${DEPLOY_DECK_PREFIX}plan-3`, agentId: null, title: 'Genie wants to clean up' };
/** A kind of card that is not there yet: it says itself whose it is. */
const LATER = { ...PLAN, id: 'later_1', title: 'Something new', owners: true };
const QUESTION = { ...PLAN, id: 'q_1', title: 'Which one?' };
const OWNERS = [PLAN, DESTROY, TAKE, CLEAN_UP, NOTICE, LATER];
const SNAPSHOT = { agents: [{ id: 'a1', workspaceId: 'work' }], workspaces: [{ id: 'work', path: '/w/work' }], deckItems: [...OWNERS, QUESTION] };
const CALLS = [['deploy.ask', ['work', { ask: 'services', accountId: 'acc-1' }]], ['deploy.act', ['work', { do: 'reject', planId: 'plan-1' }]]] as const;

let dir: string, devices: DeviceStore, host: RemoteHost, accept: (c: ServerConnection) => void, emit: (channel: string, payload: unknown) => void, calls: string[];
const clients: RemoteClient[] = [];
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise<void>((r) => setImmediate(r)); };
beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-deploy-owner-'));
    devices = await DeviceStore.open(dir, { now: Date.now, random: () => 'tok' });
    calls = [];
    const api: HostApi = {
        invoke: async (method) => { calls.push(method); return method === 'snapshot' ? SNAPSHOT : { ok: true }; },
        onEvent: (listener) => { emit = listener; return () => {}; },
        workspaceOfAgent: (id) => (id === 'a1' ? 'work' : null), workspaceOfTerminal: () => null, workspacePaths: () => ({ work: '/w/work' }),
    };
    host = new RemoteHost({ api, hostName: 'studio', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: { onConnection: (cb) => { accept = cb; return () => {}; } } });
});
afterEach(async () => { for (const c of clients.splice(0)) c.close(); await devices.flushed(); await rm(dir, { recursive: true, force: true }); });

async function window(who: Who) {
    const pair = inMemoryPair(), frames: { channel?: string; payload?: unknown }[] = [];
    pair.client.onMessage((text) => { frames.push(JSON.parse(text) as { channel?: string }); });
    accept({ ...pair.server, remoteAddress: 'relay:x', preAuth: WHO[who] });
    const client = connectRemote(pair.client, { kind: 'relay' }, WHO[who].label);
    clients.push(client);
    expect(await client.ready).toEqual({ ok: true });
    if (!WHO[who].readonly) expect(await client.takeBaton()).toMatchObject({ ok: true });
    let id = 90_000;
    const call = (method: string, ...args: unknown[]) => {
        const mine = ++id;
        return new Promise<{ ok: boolean; value?: unknown; reason?: string }>((resolve) => {
            const off = pair.client.onMessage((text) => { const m = JSON.parse(text) as { kind: string; id?: number; ok: boolean }; if (m.kind === 'result' && m.id === mine) { off?.(); resolve(m); } });
            pair.client.send(JSON.stringify({ kind: 'call', id: mine, method, args }));
        });
    };
    return { client, call, heard: () => frames.filter((f) => f.channel === 'snapshot').map((f) => f.payload) };
}
const cards = (snapshot: unknown): string[] => (snapshot as { deckItems: { id: string }[] }).deckItems.map((i) => i.id);

describe('the calls', () => {
    it.each(CALLS)('%s: the owner from another computer, and nobody else', async (method, args) => {
        for (const who of OTHERS) {
            const w = await window(who);
            expect(await w.call(method, ...args), who).toMatchObject({ ok: false });
            if (!WHO[who].readonly) await w.client.releaseBaton();
        }
        expect(calls.filter((m) => m === method)).toEqual([]);
        expect(await (await window('owner')).call(method, ...args)).toMatchObject({ ok: true });
        expect(calls.filter((m) => m === method)).toEqual([method]);
    });

    it('somebody with control of the whole computer is told whose it is', async () => {
        const w = await window('whole');
        for (const [method, args] of CALLS) expect((await w.call(method, ...args)).reason).toBe(ownersAlone('studio'));
    });

    it('the owner who may only look changes nothing either', async () => {
        const reads = await window('ownerReads'), o = await window('owner');
        host.setMode('laptop', 'view');
        for (const w of [reads, o]) for (const [method, args] of CALLS) expect(await w.call(method, ...args)).toMatchObject({ ok: false });
        expect(calls.filter((m) => m.startsWith('deploy.'))).toEqual([]);
    });

    it('everybody reads what they may see', async () => {
        for (const who of Object.keys(WHO) as Who[]) {
            const w = await window(who);
            expect(await w.call('deploy.page', 'work'), who).toMatchObject({ ok: true });
            if (!WHO[who].readonly) await w.client.releaseBaton();
        }
    });
});

describe('the Deck', () => {
    it('only the owner has what waits in Deployment, asked for and pushed', async () => {
        for (const who of Object.keys(WHO) as Who[]) {
            const w = await window(who), theirs = WHO[who].isOwner ? [...OWNERS.map((i) => i.id), QUESTION.id] : [QUESTION.id];
            expect(cards((await w.call('snapshot')).value), who).toEqual(theirs);
            emit('snapshot', SNAPSHOT);
            await settle();
            expect(cards(w.heard().at(-1)), who).toEqual(theirs);
            if (!WHO[who].readonly) await w.client.releaseBaton();
        }
    });

    it('an answer of anybody else is refused before the host is asked; the owner’s goes through', async () => {
        // A window sends its own copy of a card: what the host holds decides whose it is, not what the copy leaves out.
        const sent = OWNERS.map(({ id, title }) => ({ id, source: 'agent-question', title, answer, typed: ['shop'] }));
        const actions = sent.flatMap((item) => [...['approve', 'approve-manage', 'reject'].map((optionId) => ({ kind: 'deck.answer', item, optionId })), { kind: 'deck.answerForm', item, selections: [], notes: [], note: '' }, { kind: 'deck.dismiss', item }]);
        for (const who of OTHERS) {
            const w = await window(who);
            for (const action of actions) expect(await w.call('features.act', action), `${who} ${action.item.id}`).toMatchObject({ ok: false });
            if (!WHO[who].readonly) await w.client.releaseBaton();
        }
        expect(calls).not.toContain('features.act');
        const o = await window('owner');
        for (const action of actions) expect(await o.call('features.act', action)).toMatchObject({ ok: true });
    });

    it('a question of an agent is still anybody’s with control of it', async () => {
        expect(await (await window('whole')).call('features.act', { kind: 'deck.answer', item: QUESTION, optionId: 'approve' })).toMatchObject({ ok: true });
    });
});
