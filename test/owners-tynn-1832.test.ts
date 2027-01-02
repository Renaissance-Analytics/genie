import { readdirSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TynnWatchKind, TynnWatchPort } from '../src/core/local-tynn-watch.js';
import { mayUseOwnersTynn, OWNERS_TYNN_METHODS, ownersTynnOnly, tynnUse, withoutTynnCards } from '../src/core/owners-tynn.js';
import { CAP_TYNN_LIVE, capability, remoteOffer } from '../src/core/protocol-version.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { capabilityOf, inMemoryPair, LOCAL_EVENTS, REMOTE_METHODS, TYNN_EVENT, WORKSPACE_SCOPED_METHODS, type PreAuth, type RemoteMethod, type ServerConnection } from '../src/core/remote-protocol.js';
import { tynnApprovalItem, TYNN_NOTICE_DECK_PREFIX } from '../src/core/tynn-approvals.js';
import { activityLogPortOf } from '../src/main/activity-log-host.js';
import { approvalGroupId } from '../src/main/approval-queue.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost, type HostApi } from '../src/main/remote-host.js';
import { connectRemote, type RemoteClient } from '../src/renderer/remote-bridge.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';

/**
 * WHOSE TYNN A COMPUTER USES (Tynn #1832): the computer is signed in to Tynn as its owner. The owner has its Tynn tab from
 * another of their computers too, live, and reads only where they may only look. One rule (core/owners-tynn.ts), asked at
 * every door of the host: the calls, what is followed, the cards and their answers, and the activity.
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

const CARD = tynnApprovalItem({ id: 'r1', by: 'atlas', name: 'scout', role: 'reviewer', lines: [], at: 5 } as unknown as Parameters<typeof tynnApprovalItem>[0], { workspaceId: 'work', agentId: 'a1', exists: false }, null, 0);
const NOTICE = { id: `${TYNN_NOTICE_DECK_PREFIX}scout_1_1`, source: 'agent-question', agentId: null, workspaceId: 'work', title: 'scout was not started' };
const QUESTION = { id: 'q_1', source: 'agent-question', agentId: 'a1', workspaceId: 'work', title: 'Which one?' };
/** What one press makes new keys with, and what registers the computer again: both in Tynn, as its owner. */
const KEYS = { id: 'genie:attach:agent-keys', source: 'genie', agentId: null, workspaceId: null, title: '3 agents need a new Tynn key' };
const MACHINE = { id: 'genie:attach:workstation', source: 'genie', agentId: null, workspaceId: null, title: 'Register this machine with Tynn again' };
const SIGN_IN = { id: 'genie:attach:tynn', source: 'genie', agentId: null, workspaceId: null, title: 'Sign in to Tynn again' };
/** One press signs the work of the computer's owner in Tynn, with this computer's key. */
const SIGN_WORK = { id: approvalGroupId('pod.sign'), source: 'agent-question', agentId: null, workspaceId: null, title: 'Genie asks you to sign the Proof-of-Done for 2 Slices of your Tynn work:' };
const SNAPSHOT = { agents: [{ id: 'a1', workspaceId: 'work' }], workspaces: [{ id: 'work', path: '/w/work' }], deckItems: [CARD, QUESTION, NOTICE, KEYS, MACHINE, SIGN_IN, SIGN_WORK] };
/** What the host holds of Tynn among its features: who is signed in, and a workspace's GitHub with Tynn's feedback beside it. */
const FEATURES = {
    integrations: { tynnSignedIn: true, tynn: { host: 'https://tynn.example.com', user: { name: 'Studio Person', email: 'studio@example.com' }, signInUrl: null, message: null }, github: { status: 'signed-in' } },
    issueWatch: { work: {
        linked: true, line: { tone: 'ok', text: 'Live from Tynn' }, counts: { issues: 1, prs: 0, security: 0, feedback: 1 }, repos: [{ repo: 'acme/site', rows: [{ kind: 'issue', number: 7, title: 'A bug' }] }],
        feedback: [{ kind: 'feedback', number: 31, title: 'What somebody wrote' }], empty: null, watched: null,
        recent: [{ text: 'New Tynn feedback: Tynn #31 “What somebody wrote”', url: null }, { text: 'New issue: acme/site#7 “Tynn #31: a bug”', url: 'https://github.com/acme/site/issues/7' }],
    } },
};

const ARGS: Readonly<Record<string, unknown[]>> = {
    'workspaces.tynnBoard': ['work', {}], 'workspaces.tynnBoardAction': ['work', { action: 'x' }], 'workspaces.tynnPage': ['work', 'home', {}], 'workspaces.tynnPageAction': ['work', { action: 'x' }],
    'workspaces.tynnIssues': ['work', {}], 'workspaces.tynnIssueAction': ['work', { action: 'x' }], 'workspaces.tynnBoardChanges': ['work', {}, 'c', []], 'workspaces.tynnIssueChanges': ['work', {}, 'c', []],
    'workspaces.tynnProjects': [], 'workspaces.tynnOwnerOptions': [], 'workspaces.createTynnProject': [{ name: 'n' }], 'workspaces.previewAddFromTynn': ['p', '/w'], 'workspaces.confirmAddFromTynn': ['/w', 'p'],
    'workspaces.create': ['new', '/w', null, 'p1'], 'workspaces.buildEnvelope': [{ name: 'new', parent: '/w', tynnProjectId: 'p1' }, { kind: 'url', url: 'https://example.com/new.agi.git' }],
    'agents.renewTynnKey': ['a1', false], 'workspaces.restoreAgent': ['work', 'remote-1'], 'agents.settleTynnSync': ['a1', 'mine', 'model', 'opus'], 'workspaces.settleLeaving': ['work', 'left-1', 'keep'],
};
/** On the list by what they ask for, not by their name. */
const BY_WHAT: readonly string[] = ['workspaces.create', 'workspaces.buildEnvelope', 'agents.settleTynnSync'];
const CALLS = Object.keys(ARGS) as RemoteMethod[];

let dir: string, devices: DeviceStore, host: RemoteHost, accept: (c: ServerConnection) => void, emit: (channel: string, payload: unknown) => void;
let hasFeatures = false;
let calls: string[], watched: Map<string, { kind: TynnWatchKind; workspaceId: string }>;
const clients: RemoteClient[] = [];
const settle = async () => { for (let i = 0; i < 8; i += 1) await new Promise<void>((r) => setImmediate(r)); };

beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'genie-owners-tynn-'));
    devices = await DeviceStore.open(dir, { now: Date.now, random: () => 'tok' });
    calls = []; watched = new Map(); hasFeatures = false;
    const tynnWatch: TynnWatchPort = {
        watch: async (kind, viewId, workspaceId) => { watched.set(viewId, { kind, workspaceId }); return true; },
        unwatch: (_kind, viewId) => { watched.delete(viewId); },
        subscribe: () => () => {},
    };
    const api: HostApi = {
        invoke: async (method) => { calls.push(method); return method === 'snapshot' ? SNAPSHOT : method.startsWith('features.') && hasFeatures ? FEATURES : { ok: true }; },
        onEvent: (listener) => { emit = listener; return () => {}; },
        workspaceOfAgent: (id) => (id === 'a1' ? 'work' : null), workspaceOfTerminal: () => null, workspacePaths: () => ({ work: '/w/work' }), tynnWatch,
    };
    host = new RemoteHost({ api, hostName: 'studio', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, transport: { onConnection: (cb) => { accept = cb; return () => {}; } } });
});
afterEach(async () => {
    for (const c of clients.splice(0)) c.close();
    await devices.flushed();
    await rm(dir, { recursive: true, force: true });
});

/** A window of this release on another computer, let in as `who`; `frames` is what reached it by channel. */
async function window(who: Who, drive = true, local = false) {
    const pair = inMemoryPair(), frames: { channel?: string; payload?: unknown }[] = [];
    pair.client.onMessage((text) => { frames.push(JSON.parse(text) as { channel?: string }); });
    accept({ ...pair.server, remoteAddress: 'relay:x', preAuth: local ? { kind: 'local', label: 'here', isOwner: true, workspaceId: null, readonly: false } : WHO[who] });
    const client = connectRemote(pair.client, { kind: local ? 'local' : 'relay' }, WHO[who].label);
    clients.push(client);
    expect(await client.ready).toEqual({ ok: true });
    if (drive && !local && !WHO[who].readonly) expect(await client.takeBaton()).toMatchObject({ ok: true });
    let id = 90_000;
    const call = (method: string, ...args: unknown[]) => {
        const mine = ++id;
        return new Promise<{ ok: boolean; value?: unknown; reason?: string }>((resolve) => {
            const off = pair.client.onMessage((text) => { const m = JSON.parse(text) as { kind: string; id?: number; ok: boolean }; if (m.kind === 'result' && m.id === mine) { off?.(); resolve(m); } });
            pair.client.send(JSON.stringify({ kind: 'call', id: mine, method, args }));
        });
    };
    return { client, call, heard: (channel: string) => frames.filter((f) => f.channel === channel).map((f) => f.payload) };
}

describe('the rule, in one place', () => {
    it.each([
        ['the owner with Control', WHO.owner, 'act'],
        ['the owner on View', { ...WHO.owner, viewOnly: true }, 'look'],
        ['the owner, read-only', WHO.ownerReads, 'look'],
        ['somebody the whole computer is shared with', WHO.whole, 'none'],
        ['the same on View', { ...WHO.whole, viewOnly: true }, 'none'],
        ['the same, read-only', WHO.wholeReads, 'none'],
        ['somebody one workspace is shared with', WHO.one, 'none'],
    ] as const)('%s: %s', (_who, who, use) => { expect(tynnUse(who)).toBe(use); });

    it('every call that reads or changes Tynn as the owner is on the list, and a new one named for Tynn cannot be left off', () => {
        expect([...OWNERS_TYNN_METHODS].sort()).toEqual(CALLS.filter((m) => !BY_WHAT.includes(m)).sort());
        // `tynnNetwork.*` is who gets in and has its own rule; settling an agent's settings goes by the choice.
        const named = REMOTE_METHODS.filter((m) => /tynn/i.test(m) && !m.startsWith('tynnNetwork.') && m !== 'agents.settleTynnSync' && m !== 'tynn.recheck');
        expect([...OWNERS_TYNN_METHODS].sort()).toEqual([...named, 'workspaces.restoreAgent', 'workspaces.settleLeaving'].sort());
    });

    it('so is every call that carries a Tynn project, whatever it is called', () => {
        const read = (...at: string[]) => readFileSync(join(__dirname, '..', 'src', ...at), 'utf8');
        // What a window can send, as its bridge declares it: a call with the project among what it is given, or in something it is given.
        const holds = readdirSync(join(__dirname, '..', 'src', 'core')).filter((f) => f.endsWith('.ts'))
            .flatMap((f) => [...read('core', f).matchAll(/^export interface (\w+)[^{\n]*\{\r?\n([^]*?)^\}/gm)].filter((m) => /^ {4}readonly tynnProjectId\b/m.test(m[2]!)).map((m) => m[1]!));
        expect(holds).toContain('EnvelopePlan');
        const carries = new RegExp(String.raw`\btynnProjectId\b|:\s*(?:${holds.join('|')})\b`);
        const found = [...read('renderer', 'bridge.ts').matchAll(/^ {8}(\w+)\??\(([^()]*)\):/gm)].filter((m) => carries.test(m[2]!)).map((m) => `workspaces.${m[1]}`);
        expect(found, 'CONTROL: it finds the two there are').toEqual(expect.arrayContaining(['workspaces.create', 'workspaces.buildEnvelope']));
        for (const m of found) { expect(CALLS, m).toContain(m); expect(mayUseOwnersTynn(WHO.whole, m as RemoteMethod, ARGS[m]!), m).toBe(false); }
        // And a call nobody has thought of yet, wherever among its arguments the project is.
        for (const m of REMOTE_METHODS) for (const args of [[{ tynnProjectId: 'p1' }], ['x', { tynnProjectId: 'p1' }]]) expect(mayUseOwnersTynn(WHO.whole, m, args), m).toBe(false);
    });

    it('a plan for a workspace asks for it only when it names a Tynn project', () => {
        const plan = { name: 'new', parent: '/w' };
        for (const link of [{}, { tynnProjectId: '' }, { tynnProjectId: null }]) expect(mayUseOwnersTynn(WHO.whole, 'workspaces.buildEnvelope', [{ ...plan, ...link }, { kind: 'none' }])).toBe(true);
        expect(mayUseOwnersTynn(WHO.owner, 'workspaces.buildEnvelope', [{ ...plan, tynnProjectId: 'p1' }, { kind: 'none' }])).toBe(true);
    });

    it('the one answer that can be changed is all or nothing: to look alone is no answer for somebody else', () => {
        expect(readFileSync(join(__dirname, '..', 'src', 'core', 'owners-tynn.ts'), 'utf8')).toMatch(/^const SHARED_WITH_FULL_CONTROL: 'act' \| 'none' = /m);
    });

    it('a new workspace asks for it only when it is linked to a Tynn project', () => {
        expect(mayUseOwnersTynn(WHO.whole, 'workspaces.create', ['n', '/w', null, 'p1'])).toBe(false);
        for (const link of ['', undefined]) expect(mayUseOwnersTynn(WHO.whole, 'workspaces.create', ['n', '/w', null, link])).toBe(true);
        expect(mayUseOwnersTynn(WHO.owner, 'workspaces.create', ['n', '/w', null, 'p1'])).toBe(true);
    });

    it('an agent’s settings: to choose between this computer and Tynn is the owner’s; a yes or no to what came from elsewhere stays on this computer', () => {
        for (const choice of ['mine', 'tynn', 'anew', undefined]) expect(mayUseOwnersTynn(WHO.whole, 'agents.settleTynnSync', ['a1', choice, 'model', 'opus']), String(choice)).toBe(false);
        for (const choice of ['allow', 'keep']) expect(mayUseOwnersTynn(WHO.whole, 'agents.settleTynnSync', ['a1', choice, null, 'seen']), choice).toBe(true);
    });

    it('a deleted agent: to archive it in Tynn is the owner’s, and so is to stop that', () => {
        for (const choice of ['archive', 'keep', 'dismiss']) {
            expect(mayUseOwnersTynn(WHO.whole, 'workspaces.settleLeaving', ['work', 'left-1', choice]), choice).toBe(false);
            expect(mayUseOwnersTynn(WHO.owner, 'workspaces.settleLeaving', ['work', 'left-1', choice]), choice).toBe(true);
        }
    });

    it('IssueWatch: which repositories Tynn watches is the owner’s, and so is to have Tynn read them again', () => {
        const set = { kind: 'issueWatch.setRepo', workspaceId: 'work', owner: 'o', repo: 'r', enabled: true };
        expect(mayUseOwnersTynn(WHO.whole, 'features.act', [set])).toBe(false);
        expect(mayUseOwnersTynn(WHO.owner, 'features.act', [set])).toBe(true);
        expect(mayUseOwnersTynn(WHO.whole, 'features.act', [{ kind: 'issueWatch.refresh', workspaceId: 'work' }])).toBe(false);
        expect(mayUseOwnersTynn(WHO.owner, 'features.act', [{ kind: 'issueWatch.refresh', workspaceId: 'work' }])).toBe(true);
    });

    it('signing this computer in to Tynn, and out of it, is the owner’s', () => {
        for (const action of [{ kind: 'integrations.tynnSignIn' }, { kind: 'integrations.tynnCode', code: 'c' }, { kind: 'integrations.tynnSignOut' }]) {
            expect(mayUseOwnersTynn(WHO.whole, 'features.act', [action]), action.kind).toBe(false);
            expect(mayUseOwnersTynn(WHO.owner, 'features.act', [action]), action.kind).toBe(true);
        }
        expect(mayUseOwnersTynn(WHO.whole, 'features.act', [{ kind: 'integrations.githubRefresh' }])).toBe(true);
    });

    it('who may look reads and changes nothing', () => {
        for (const m of CALLS) expect(mayUseOwnersTynn(WHO.ownerReads, m, ARGS[m]!), m).toBe(capabilityOf(m) === 'read');
    });
});

describe('the host’s calls', () => {
    it.each(CALLS)('%s: the owner from another computer; nobody else, in a sentence, before the host is asked', async (method) => {
        for (const who of OTHERS) {
            const w = await window(who), r = await w.call(method, ...ARGS[method]!);
            expect(r, who).toMatchObject({ ok: false });
            if (!(WHO[who].readonly && capabilityOf(method) !== 'read')) expect(r.reason, who).toBe(ownersTynnOnly('studio'));
            if (!WHO[who].readonly) await w.client.releaseBaton();
        }
        expect(calls.filter((m) => m === method)).toEqual([]);
        const o = await window('owner');
        expect(await o.call(method, ...ARGS[method]!)).toMatchObject({ ok: true });
        expect(calls.filter((m) => m === method)).toEqual([method]);
    });

    it('the owner who may only look, by View and by a block, reads all of it and changes none', async () => {
        const o = await window('owner');
        for (const [stop, go] of [[() => host.setMode('laptop', 'view'), () => host.setMode('laptop', 'control')], [() => host.lock(), () => host.unlock()]] as const) {
            stop();
            for (const m of CALLS) expect(await o.call(m, ...ARGS[m]!), m).toMatchObject({ ok: capabilityOf(m) === 'read' });
            go();
        }
    });

    it('what changed since a cursor is a read, of a workspace', () => {
        for (const m of ['workspaces.tynnBoardChanges', 'workspaces.tynnIssueChanges'] as const) { expect(capabilityOf(m)).toBe('read'); expect(WORKSPACE_SCOPED_METHODS).toContain(m); }
    });
});

describe('following it live from another computer', () => {
    const signal = (kind: TynnWatchKind, workspaceId: string, n: number) => emit(LOCAL_EVENTS.tynn, { kind, workspaceId, signal: { ring: n } });
    it.each(['board', 'issues', 'features'] as const)('%s: the owner hears the workspace they follow and nothing else, until they stop', async (kind) => {
        const o = await window('owner'), other = await window('ownerReads'), here = await window('owner', false, true), heard: unknown[] = [];
        const watch = ({ board: 'tynnBoardWatch', issues: 'tynnIssuesWatch', features: 'tynnFeaturesWatch' } as const)[kind];
        const stop = o.client.bridge.workspaces[watch]!('work', (s) => heard.push(s));
        await settle();
        expect([...watched.values()]).toEqual([{ kind, workspaceId: 'work' }]);
        signal(kind, 'work', 1); signal(kind, 'elsewhere', 2); signal(kind === 'board' ? 'issues' : 'board', 'work', 3);
        await settle();
        expect(heard).toEqual([{ ring: 1 }]);
        // What the host SENT, not only what the window made of it: the window leaves out what it does not follow as well.
        expect(o.heard(TYNN_EVENT)).toHaveLength(1);
        for (const w of [other, here]) for (const channel of [TYNN_EVENT, LOCAL_EVENTS.tynn]) expect(w.heard(channel)).toEqual([]);
        stop();
        await settle();
        expect(watched.size).toBe(0);
    });

    it('a window that goes takes what it follows with it', async () => {
        const o = await window('owner');
        o.client.bridge.workspaces.tynnBoardWatch!('work', () => {});
        await settle();
        expect(watched.size).toBe(1);
        o.client.close();
        await settle();
        expect(watched.size).toBe(0);
    });

    it('nobody else follows anything', async () => {
        for (const who of OTHERS) { const w = await window(who, false); expect(await w.call('tynn.watch', 'board', 'work'), who).toMatchObject({ ok: false, reason: ownersTynnOnly('studio') }); }
        expect(watched.size).toBe(0);
    });

    it('the host says that it can; a window of a host that does not say it is given nothing to follow', async () => {
        expect(remoteOffer('host').capabilities).toContain(capability(CAP_TYNN_LIVE, 1));
        expect(remoteOffer('client').capabilities).toContain(capability(CAP_TYNN_LIVE, 1));
        const o = await window('owner');
        expect(o.client.state().protocol?.capabilities).toContain(capability(CAP_TYNN_LIVE, 1));
    });
});

describe('what an agent asked Tynn for, in the Deck', () => {
    const ids = (snapshot: unknown) => ((snapshot as { deckItems: { id: string }[] }).deckItems).map((i) => i.id);
    it.each(OTHERS)('%s is sent the questions of the agents and no card or notice of Tynn’s, read and pushed', async (who) => {
        const w = await window(who, false);
        expect(ids((await w.call('snapshot')).value)).toEqual(['q_1']);
        emit('snapshot', SNAPSHOT);
        await settle();
        expect(w.heard('snapshot').map(ids)).toEqual([['q_1']]);
    });
    it.each(['owner', 'ownerReads'] as const)('CONTROL: %s is sent all of them', async (who) => {
        const w = await window(who, false);
        expect(ids((await w.call('snapshot')).value)).toEqual([CARD.id, 'q_1', NOTICE.id, KEYS.id, MACHINE.id, SIGN_IN.id, SIGN_WORK.id]);
        emit('snapshot', SNAPSHOT);
        await settle();
        expect(w.heard('snapshot').map(ids)).toEqual([[CARD.id, 'q_1', NOTICE.id, KEYS.id, MACHINE.id, SIGN_IN.id, SIGN_WORK.id]]);
    });
    it.each(['deck.answer', 'deck.answerForm', 'deck.dismiss'])('%s of one is refused at the door to all but the owner', async (kind) => {
        for (const item of [CARD, NOTICE, KEYS, MACHINE, SIGN_IN, SIGN_WORK]) for (const who of ['whole', 'one'] as const) {
            const w = await window(who);
            expect(await w.call('features.act', { kind, item: { id: item.id }, optionId: 'approve' }), who).toMatchObject({ ok: false, reason: ownersTynnOnly('studio') });
            await w.client.releaseBaton();
        }
        expect(calls).not.toContain('features.act');
        const o = await window('owner');
        expect(await o.call('features.act', { kind, item: { id: CARD.id }, optionId: 'approve' })).toMatchObject({ ok: true });
    });
    it('a Deck that is not read yet stays so', () => {
        expect(withoutTynnCards({ deckItems: null })).toEqual({ deckItems: null });
        expect(withoutTynnCards(null)).toBeNull();
    });
    it('their rows in the activity are the owner’s too', () => {
        const rows = [`deck:${CARD.id}`, `deck:${SIGN_WORK.id}`, 'deck:q_1'].map((id) => ({ id, kind: 'question', workspaceId: 'work', agentId: 'a1', who: 'atlas', detail: id, at: 1, seen: false }));
        const port = activityLogPortOf({ cuesFor: () => rows as never, see: () => true, clear: async () => ({ ok: true }) });
        const as = (who: Who) => port.list({ ...WHO[who], connectionId: 'c', origin: 'relay', profile: 'desktop' })!.map((r) => r.id);
        for (const who of OTHERS) expect(as(who), who).toEqual(['deck:q_1']);
        expect(as('owner')).toEqual(rows.map((r) => r.id));
    });
});

describe('what the host’s features say of its owner’s Tynn', () => {
    type Said = typeof FEATURES;
    it.each(['whole', 'wholeReads'] as const)('%s: that the computer is signed in and not who, and its GitHub without Tynn’s feedback; read, pushed and answered', async (who) => {
        hasFeatures = true;
        const w = await window(who);
        const all = [(await w.call('features.snapshot')).value as Said];
        emit('features', FEATURES);
        await settle();
        all.push(...w.heard('features') as Said[]);
        if (!WHO[who].readonly) all.push((await w.call('features.act', { kind: 'integrations.githubRefresh' })).value as Said);
        expect(all).toHaveLength(WHO[who].readonly ? 2 : 3);
        for (const said of all) {
            expect(JSON.stringify(said)).not.toMatch(/Studio Person|studio@example|What somebody wrote/);
            expect(said.integrations).toMatchObject({ tynnSignedIn: true, tynn: { host: 'https://tynn.example.com', user: null }, github: { status: 'signed-in' } });
            expect(said.issueWatch.work).toMatchObject({ linked: true, counts: { issues: 1, feedback: 0 }, feedback: [], repos: FEATURES.issueWatch.work.repos });
            expect(said.issueWatch.work.recent.map((r) => r.text)).toEqual(['New issue: acme/site#7 “Tynn #31: a bug”']);
        }
    });
    it('CONTROL: its owner has all of it from another computer, and to look as well', async () => {
        hasFeatures = true;
        for (const who of ['owner', 'ownerReads'] as const) expect((await (await window(who)).call('features.snapshot')).value, who).toMatchObject(FEATURES);
    });
    it('a workspace with feedback alone says that nothing is open', async () => {
        hasFeatures = true;
        const was = FEATURES.issueWatch.work.repos;
        FEATURES.issueWatch.work.repos = [];
        try { expect(((await (await window('whole')).call('features.snapshot')).value as Said).issueWatch.work.empty).toBe('Nothing open on the watched repos.'); } finally { FEATURES.issueWatch.work.repos = was; }
    });
});

describe('the window’s calls', () => {
    it('each goes to the host as it is; one the host refuses comes back as an answer with why', async () => {
        const o = await window('owner'), ws = o.client.bridge.workspaces;
        expect(await ws.tynnBoard!('work', {} as never)).toEqual({ ok: true });
        expect(await ws.tynnIssues!('work', {} as never)).toEqual({ ok: true });
        host.setMode('laptop', 'view');
        for (const r of [await ws.tynnBoardAction!('work', { action: 'x' } as never), await ws.tynnPageAction!('work', { action: 'x' } as never), await ws.tynnIssueAction!('work', { action: 'x' } as never)])
            expect(r).toEqual({ ok: false, state: 'error', reason: expect.stringMatching(/studio/) });
        expect(vi.isMockFunction(ws.tynnBoard)).toBe(false);
    });
});
