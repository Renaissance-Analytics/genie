import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DefiniteRefusal, peerParticipant } from '../src/core/cross-station.js';
import { deckItemsFrom } from '../src/core/deck-sources.js';
import { agentRecord, mintAgentId, type AgentId } from '../src/core/identity.js';
import { HUMAN } from '../src/core/inbox.js';
import { pairKey } from '../src/core/inbox-threads.js';
import { AppInboxService } from '../src/main/app-inbox-service.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { CrossStationHost, type StationLink } from '../src/main/cross-station-host.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { applyPersonalFeatureAction, personalFeatureSnapshot } from '../src/main/feature-personal.js';
import { GuestMailHost } from '../src/main/guest-mail-host.js';
import { wireHostMailWake } from '../src/main/host-mail-wake.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { genieTools } from '../src/main/mcp-tools.js';
import { closeMail, rmHome } from './helpers/mail.js';

/**
 * WHILE THE MAIL CANNOT BE OPENED (Tynn #1257) the mailbox in memory is empty, and nobody may take that for the truth: no message
 * of another workstation is refused for good, no agent is told that it has no mail, no answer of the person is lost. When it opens,
 * what an empty mailbox held up goes on by itself.
 */
const WHY = 'another program is using the file';
const CANNOT = /mail cannot be opened now: another program is using the file/;
const THERE = '01m88e0vzh4a36rj22h53hfcwr', HERE = '01m88dzykbnbx4kwj2ptpje92z';
const atlas = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'atlas', accessScope: 'self' });
const bolt = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'bolt', accessScope: 'self' });
const roster = [atlas, bolt];
const slugs = new Map([['ws', 'garden']]);
let home: string;
let other: DatabaseSync | null = null;
const tidy: Array<() => void> = [];
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'genie-mail-closed-')); });
afterEach(async () => {
    for (const t of tidy.splice(0)) t();
    try { other?.close(); } catch { /* closed */ }
    other = null;
    await rmHome(home, { recursive: true, force: true });
});

const quick = { openWaits: [], againMs: 3_600_000, say: () => undefined };
/** The mail as `before` leaves it, taken by another program, and Genie started. */
async function closed(before: (store: InboxStore) => Promise<unknown> = async () => undefined): Promise<InboxStore> {
    const store = await InboxStore.open(home, undefined, undefined, quick);
    await before(store);
    closeMail(home);
    other = new DatabaseSync(join(home, 'runtime', 'inbox', 'mail.db'));
    other.exec('PRAGMA locking_mode = EXCLUSIVE');
    other.exec('BEGIN EXCLUSIVE');
    other.exec("INSERT INTO meta VALUES ('held', '1')");
    const now = await InboxStore.open(home, undefined, undefined, quick);
    expect(now.closed()?.why).toContain(WHY);
    return now;
}
async function opens(store: InboxStore): Promise<void> {
    other!.close();
    expect(await store.openNow()).toEqual({ ok: true });
}

describe('mail with another workstation', () => {
    const there = peerParticipant(THERE, 'kai', 'field');
    function station(inbox: InboxStore, link: () => Promise<StationLink> = async () => { throw new Error('off'); }): CrossStationHost {
        const host = new CrossStationHost({
            inbox, roster: () => roster, slugs: () => slugs, sharedIdOf: () => null, asleep: () => new Set(), self: () => HERE, link,
            stations: async () => [{ id: HERE, name: 'desk', mine: true }, { id: THERE, name: 'laptop', mine: true }],
            mode: () => 'queue', stationsTtlMs: 0, personConnected: () => false, log: () => undefined, schedule: () => () => undefined,
        });
        tidy.push(() => { host.stop(); });
        return host;
    }
    const letter = { id: 'msg_there_1', from: { name: 'kai', workspace: 'field', shared: null }, to: 'bolt@garden', text: 'the answer', sentAt: '2026-12-26T12:00:00.000Z' };

    it('a message for an agent that wrote there first is not refused for good: the sender keeps it, and it arrives once the mail opens', async () => {
        const inbox = await closed((s) => s.send({ from: bolt.id, to: there, text: 'a question', outbound: { station: THERE } }));
        const host = station(inbox);
        const refused = await host.handle('xstation.deliver', letter, { station: THERE }).catch((e: unknown) => e);
        expect(refused).toBeInstanceOf(Error);
        expect(refused).not.toBeInstanceOf(DefiniteRefusal);
        expect((refused as Error).message).toMatch(CANNOT);
        await opens(inbox);
        await host.handle('xstation.deliver', letter, { station: THERE });
        expect(inbox.unread(bolt.id).map((m) => m.text)).toEqual(['the answer']);
    });

    it('what waited here for it goes on its way once the mail opens', async () => {
        const inbox = await closed((s) => s.send({ from: bolt.id, to: there, text: 'a question', outbound: { station: THERE } }));
        const calls: string[] = [];
        const host = station(inbox, async () => ({ call: async (method: string) => { calls.push(method); return {}; }, close: () => undefined }));
        host.start();
        await host.idle();
        expect(calls).toEqual([]);
        await opens(inbox);
        await vi.waitFor(() => { expect(calls).toEqual(['xstation.deliver']); }, 5_000);
        await host.idle();
        expect(inbox.outboundFor(THERE)).toEqual([]);
    });

    it('an answer to a guest that was on its way when Genie closed is settled once the mail opens', async () => {
        const inbox = await closed((s) => s.send({ from: bolt.id, to: there, text: 'an answer', outbound: { station: THERE, person: true } }));
        const guests = new GuestMailHost({ inbox, hostName: 'desk', roster: () => roster, slugs: () => slugs, asleep: () => new Set(), log: () => undefined });
        guests.start();
        tidy.push(() => { guests.stop(); });
        await opens(inbox);
        await vi.waitFor(() => { expect(inbox.outboundToPeople()).toEqual([]); }, 5_000);
        expect(inbox.all()[0]?.outbound).toMatchObject({ state: 'refused' });
    });
});

describe('an agent or an app that asks', () => {
    it('is told that the mail cannot be opened, whatever it asks of its inbox', async () => {
        const inbox = await closed((s) => s.send({ from: atlas.id, to: bolt.id, text: 'read me' }));
        const attention = await AttentionStore.open(home, inbox);
        const away = vi.fn(async () => ({ ok: true as const, messageId: 'msg_away', delivered: true, queued: false }));
        const tool = genieTools({
            inbox, attention, roster: () => roster, workspaceSlugs: () => slugs, userActive: () => true, glow: () => true, thumbsUp: () => undefined,
            resolveCaller: () => ({ agentId: bolt.id, agentName: 'bolt', workspaceId: 'ws', workspacePath: home }), crossStation: { peers: async () => [], send: away },
        }).find((t) => t.definition.name === 'agentinbox')!;
        const ask = (args: Record<string, string>) => tool.handler({ terminalId: 't', ...args }, { server: 'genie', tool: 'agentinbox', headers: {} });
        for (const args of [{ action: 'receive' }, { action: 'receipts' }, { action: 'list' }, { action: 'send', to: 'atlas@garden', text: 'x' }, { action: 'send', to: 'atlas@garden@laptop', text: 'x' }, { action: 'saveAttachment', attachmentId: 'att_1', path: 'a.txt' }]) {
            const said = await ask(args);
            expect([args.action, said.isError, CANNOT.test(said.text)]).toEqual([args.action, true, true]);
        }
        // Nothing left for another workstation either: its answer would come to a mailbox that is not open.
        expect(away).not.toHaveBeenCalled();
        await opens(inbox);
        expect((await ask({ action: 'receive' })).text).toContain('read me');
        await ask({ action: 'send', to: 'atlas@garden@laptop', text: 'x' });
        expect(away).toHaveBeenCalledOnce();
    });

    it('an app is told to come back, never that its message is not known, and nothing of its allowance is spent', async () => {
        const inbox = await closed();
        const service = new AppInboxService({
            keys: { resolve: () => ({ kind: 'site', id: 'site_shop', name: 'shop', workspaceId: 'ws' }), used: async () => undefined } as never,
            inbox, roster: () => roster, slugs: () => slugs, enabled: () => true, siteHosts: () => [],
        });
        const ask = (method: string, path: string, body = '') => service.handle({ method, path, port: 80, headers: { host: '127.0.0.1:80', authorization: 'Bearer t', 'content-type': 'application/json' }, body });
        const body = JSON.stringify({ to: 'bolt@garden', subject: 'An order', body: 'One lamp', level: 'info' });
        for (let i = 0; i < 40; i += 1) {
            const said = await ask('POST', '/v1/inbox', body);
            expect([said.status, CANNOT.test(String(said.body.error)), said.headers?.['retry-after']]).toEqual([503, true, '30']);
        }
        expect((await ask('GET', '/v1/inbox/msg_1')).status).toBe(503);
        await opens(inbox);
        expect((await ask('POST', '/v1/inbox', body)).status).toBe(201);
    });
});

describe('once it opens', () => {
    it('an idle agent with unread mail is told once; a stopped one is not started for old mail', async () => {
        const inbox = await closed(async (s) => { for (const a of roster) await s.send({ from: HUMAN, to: a.id, text: `for ${a.name}` }); });
        const told: string[] = [], started: string[] = [];
        // atlas has a session and does nothing; bolt has none.
        const host = {
            subscribe: () => () => undefined, runOf: (id: string) => (id === atlas.id ? 1 : null), deliverable: (id: string) => (id === atlas.id ? 1 : null),
            turnsEndedThisRun: () => 0, inTurn: () => false, hasQueuedPrompt: () => false, probe: () => null,
            handOff: (id: string, text: string) => { told.push(`${id}|${text}`); return { queued: null }; },
            start: (r: { id: string }) => { started.push(r.id); return { ok: true }; },
        };
        const registry = { listAgents: () => roster, find: (id: string) => roster.find((r) => r.id === id), workspace: () => ({ path: home }), mailParticipantVisible: () => true };
        tidy.push(wireHostMailWake({ inbox, host: host as never, registry: registry as never, settings: { snapshotFor: () => ({}) } as never, osaDir: home, log: () => undefined }));
        expect(told).toEqual([]);
        await opens(inbox);
        await new Promise((r) => { setTimeout(r, 100); });
        expect(told).toHaveLength(1);
        expect(told[0]).toContain(atlas.id);
        expect(told[0]).toContain('for atlas');
        expect(started).toEqual([]);
        // What it was told is read; the other one's still waits.
        await vi.waitFor(() => { expect(inbox.unread(atlas.id)).toEqual([]); }, 5_000);
        expect(inbox.unread(bolt.id as AgentId)).toHaveLength(1);
    });

    it('genie-host sends what an earlier run promised, too', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toContain('own.inbox.onOpen((open) => { phoneRegistry.touch(); if (open) void complianceMail.tellLost(); });');
    });
});

describe('what the person writes', () => {
    const questions = [{ header: 'Engine', question: 'Which engine?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }];
    async function asked() {
        const inbox = await closed();
        const attention = await AttentionStore.open(home, inbox);
        const { questionId } = await attention.ask({ agentId: bolt.id, workspaceId: 'ws', agentName: 'bolt', questions }, { userActive: true });
        return { inbox, attention, questionId, left: vi.fn() };
    }

    it('an answer is refused with why, and the question stays as it was; sent again once the mail is open, it arrives', async () => {
        const { inbox, attention, questionId, left } = await asked();
        attention.onLeave(left);
        const ports = { deckItems: () => deckItemsFrom({ questions: attention.pending(), userList: [], unreadDms: [], agents: {} }), attention, inbox, approvals: { resolve: () => true } } as unknown as DeckAnswerPorts;
        const answer = () => answerDeck({ kind: 'deck.answerForm', item: { id: questionId }, selections: [['SQLite']], notes: ['small and local'], note: '' } as never, ports);
        await expect(answer()).rejects.toThrow(CANNOT);
        await expect(answer()).rejects.toThrow('Your answer was not sent. The question stays, with what you wrote.');
        expect(attention.pending().map((q) => q.id)).toEqual([questionId]);
        expect(attention.asked(questionId)).toBeNull();
        expect(left).not.toHaveBeenCalled();
        await opens(inbox);
        await answer();
        expect(attention.pending()).toEqual([]);
        expect(inbox.unread(bolt.id)[0]?.text).toContain('Note: small and local');
    });

    it('neither is it put aside, one or many, nor an item of the list ticked, without its agent hearing of it', async () => {
        const { inbox, attention, questionId } = await asked();
        const added = await attention.lists.add({ list: 'user', workspaceId: 'ws', agentId: bolt.id, text: 'water the plants' });
        const item = attention.lists.show({ list: 'user', workspaceId: 'ws', agentId: bolt.id })[0]!;
        expect(added).toBeTruthy();
        for (const did of [() => attention.dismiss(questionId, ['later']), () => attention.dismissMany([questionId]), () => attention.dismissOlderThan(-60_000), () => attention.lists.done({ workspaceId: 'ws', id: item.id, by: HUMAN })]) {
            await expect(did()).rejects.toThrow(CANNOT);
        }
        expect(attention.pending()).toHaveLength(1);
        expect(attention.lists.show({ list: 'user', workspaceId: 'ws', agentId: bolt.id })[0]?.done).toBe(false);
        await opens(inbox);
        await attention.dismiss(questionId, ['later']);
        expect(inbox.unread(bolt.id)[0]?.text).toContain('later');
    });

    it('the Inbox says why it is empty, and a thread, a search or a message is refused with it', async () => {
        const inbox = await closed((s) => s.send({ from: bolt.id, to: HUMAN, text: 'the report' }));
        const services = {
            inbox, knowledge: { summaries: async () => ({ hits: [] }) }, flows: { list: () => [] }, settings: { snapshot: () => ({}) }, agentAddresses: () => [],
            mailRefusal: () => null, resolveAddress: () => ({ kind: 'one', id: bolt.id }), attention: { asked: () => null },
        } as never;
        expect((await personalFeatureSnapshot(services, {} as never)).inbox?.closed).toContain(WHY);
        const key = pairKey(bolt.id, HUMAN);
        for (const action of [{ kind: 'inbox.thread', key, limit: 50 }, { kind: 'inbox.search', key, query: 'report' }, { kind: 'inbox.markAllRead' }, { kind: 'inbox.send', to: 'bolt@garden', text: 'hello' }]) {
            await expect(applyPersonalFeatureAction(services, action as never, {} as never, {} as never, {} as never, 'host' as never)).rejects.toThrow(CANNOT);
        }
        await opens(inbox);
        expect((await personalFeatureSnapshot(services, {} as never)).inbox?.closed).toBeUndefined();
        expect(existsSync(join(home, 'runtime', 'inbox', 'mail.db'))).toBe(true);
    });
});
