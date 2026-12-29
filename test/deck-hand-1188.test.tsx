import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { activityView } from '../src/core/activity.js';
import type { DeckItem } from '../src/core/deck.js';
import { latestUnseen, type SoundCue } from '../src/core/sound-cues.js';
import { ACTIVITY_LOG_FILE, ActivityLogStore, ActivityRecorder } from '../src/main/activity-log-host.js';
import { TynnApprovals } from '../src/main/tynn-approvals.js';
import { CueSlot } from '../src/renderer/components/SoundCues.js';

/**
 * THE SIDEBAR'S HAND GOES WITH ITS ITEM (Tynn #1188, issue #855): a workspace kept its orange "needs you" hand after the
 * approval was answered in its toast, because only opening the workspace marked the event seen. The real store and the real
 * recorder, fed what genie-host's registry says. Names are fixtures.
 */
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const agents = [{ id: 'a1', name: 'planner', workspaceId: 'shop', state: 'idle', reason: null }];
const item = (id: string, over: Partial<DeckItem> = {}): DeckItem => ({
    id, source: 'agent-question', agentId: 'a1', agentName: 'planner', workspaceId: 'shop', title: `ask ${id}`, blocking: true, priority: 'high', at: 1,
    answer: { kind: 'inline', options: [{ id: 'allow', label: 'Allow', tone: 'ok' }] }, forwardedFrom: null, ...over,
});

let dir: string;
let stores: ActivityLogStore[];
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-1188-')); stores = []; });
afterEach(async () => { for (const s of stores) await s.flushed(); await rm(dir, { recursive: true, force: true }); });

/** One run of genie-host over the same file. `wired`: whether its Deck has all its sources yet; `tynnRead`: whether Tynn's list was read. */
async function host({ at = NOW, wired = true } = {}) {
    let now = at;
    let tynnRead = true;
    const store = await ActivityLogStore.open(join(dir, ACTIVITY_LOG_FILE), { now: () => now });
    stores.push(store);
    let n = 0;
    const recorder = new ActivityRecorder({ store, settings: () => ({}), agent: () => undefined, now: () => now, id: () => `id${at}_${++n}`, later: (run) => run() });
    const wire = () => recorder.deckReadable((id) => !id.startsWith('tynnreq_') || tynnRead);
    if (wired) wire();
    const cues = (person = 'owner'): SoundCue[] => store.cuesFor(person);
    const deck = (...items: DeckItem[]) => { now += 1000; recorder.snapshot({ deckItems: items, agents }); };
    return {
        store, recorder, wire, cues, deck,
        noDeck: () => { now += 1000; recorder.snapshot({ deckItems: null, agents }); },
        tynn: (read: boolean) => { tynnRead = read; },
        /** What the workspace's and the agent's rows draw in the sidebar. */
        hand: (person = 'owner') => [{ workspaceId: 'shop' }, { agentId: 'a1' }].map((where) => /data-sound-cue="([^"]+)"/.exec(renderToStaticMarkup(<CueSlot cue={latestUnseen(cues(person), where)} />))?.[1] ?? null),
    };
}
const both = (kind: string | null) => [kind, kind];

describe('an item that leaves the Deck takes its hand with it', () => {
    it.each([
        ['a question', 'q_1', 'question'],
        ['a createAgent approval', 'appr_1_5', 'approval'],
        ['a permission request of the provider', 'approval:a1', 'approval'],
        ['a request to Tynn', 'tynnreq_r1', 'approval'],
    ])('%s: the workspace and the agent show it while it waits and not after; the event stays in the history', async (_what, id, kind) => {
        const h = await host();
        h.deck();
        h.deck(item(id));
        expect(h.hand()).toEqual(both(kind));
        h.deck();
        expect(h.hand()).toEqual(both(null));
        expect(h.hand('guest:pat')).toEqual(both(null));
        expect(h.cues()).toEqual([expect.objectContaining({ deckId: id, kind, seen: true, detail: `ask ${id}` })]);
    });

    it('a new permission request is on the Activity list and has its hand, though an earlier one of that agent was cleared (Tynn #1481)', async () => {
        const h = await host();
        const list = () => activityView(h.cues(), { kind: 'all', workspace: 'all' }, { now: NOW, waiting: null }).items.flatMap((i) => (i.type === 'event' ? [i.newest.detail] : []));
        h.deck();
        h.deck(item('approval:a1', { title: 'Run the tests?' }));
        expect(list()).toEqual(['Run the tests?']);
        expect(await h.store.clear('owner', h.cues().map((c) => c.id))).toEqual({ ok: true });
        expect(list()).toEqual([]);
        // The same request, still waiting, does not come back onto the list.
        h.deck(item('approval:a1', { title: 'Run the tests?' }), item('q_1'));
        expect(list()).toEqual(['ask q_1']);
        h.deck();
        h.deck(item('approval:a1', { title: 'Push the branch?' }));
        expect(list()).toEqual(['Push the branch?', 'ask q_1']);
        expect(h.hand()).toEqual(both('approval'));
    });

    it('a second item of the same agent keeps the hand until it is answered too', async () => {
        const h = await host();
        h.deck();
        h.deck(item('appr_1_5'));
        h.deck(item('appr_1_5'), item('q_2'));
        h.deck(item('appr_1_5'));
        expect(h.hand()).toEqual(both('approval'));
        h.deck();
        expect(h.hand()).toEqual(both(null));
    });

    it('the next permission request of the same agent, which has the same Deck id, is a new event with its own hand', async () => {
        const h = await host();
        h.deck();
        h.deck(item('approval:a1', { title: 'Run the tests?' }));
        h.deck();
        h.deck(item('approval:a1', { title: 'Push the branch?' }));
        expect(h.hand()).toEqual(both('approval'));
        expect(h.cues().map((c) => [c.detail, c.seen])).toEqual([['Push the branch?', false], ['Run the tests?', true]]);
        h.deck();
        expect(h.hand()).toEqual(both(null));
    });

    it('an answer Tynn did not take renames its item: it still waits, and keeps the hand until it is really gone', async () => {
        const h = await host();
        h.deck();
        h.deck(item('tynnreq_r1'));
        h.deck(item('tynnreq_r1_1'));
        expect(h.hand()).toEqual(both('approval'));
        h.deck();
        expect(h.hand()).toEqual(both(null));
    });

    it('an item that comes back (its workspace was hibernated and woken) has its hand back; one the person saw stays seen', async () => {
        const h = await host();
        h.deck();
        h.deck(item('q_1'));
        h.deck();
        h.deck(item('q_1'));
        expect(h.hand()).toEqual(both('question'));
        expect(h.cues()).toHaveLength(1);
        h.store.see('owner', { agentId: 'a1' });
        h.deck();
        h.deck(item('q_1'));
        expect(h.hand()).toEqual(both(null));
    });

    it('an event that is no Deck item is seen by going to it, as before', async () => {
        const h = await host();
        h.deck();
        // It is still broken while the Deck changes: an item coming or leaving says nothing of it (that it goes once the agent is
        // no longer broken: limit-mark-goes-1089.test.tsx).
        const broken = (...deckItems: DeckItem[]) => h.recorder.snapshot({ deckItems, agents: [{ ...agents[0]!, state: 'broken', reason: 'the provider exited' }] });
        broken();
        broken(item('q_1'));
        broken();
        expect(h.hand()).toEqual(both('broken'));
        h.store.see('owner', { route: 'genie://workspace/shop' });
        expect(h.hand()).toEqual(both(null));
    });
});

describe('an item that still waits keeps its hand', () => {
    it('EMPTY WHILE DISCONNECTED: no Deck to read is not a Deck with nothing in it', async () => {
        const h = await host();
        h.deck();
        h.deck(item('q_1'));
        h.noDeck();
        expect(h.hand()).toEqual(both('question'));
        h.deck(item('q_1'));
        expect(h.hand()).toEqual(both('question'));
    });

    it('A RESTARTED HOST: its first Decks, before their sources are there, clear nothing; the whole Deck then says what left', async () => {
        const first = await host();
        first.deck();
        first.deck(item('q_1'), item('appr_1_5', { agentId: null, workspaceId: 'ledger' }));
        await first.store.flushed();

        const second = await host({ at: NOW + 60_000, wired: false });
        second.deck();
        expect(second.hand()).toEqual(both('question'));
        expect(latestUnseen(second.cues(), { workspaceId: 'ledger' })?.kind).toBe('approval');
        second.wire();
        second.deck(item('q_1'));
        expect(second.hand()).toEqual(both('question'));
        // The approval's caller went with the old host: it is not on the Deck any more.
        expect(latestUnseen(second.cues(), { workspaceId: 'ledger' })).toBeNull();
        await second.store.flushed();

        // What left stays left over the next restart.
        const third = await host({ at: NOW + 120_000, wired: false });
        expect(third.cues().map((c) => [c.deckId, c.seen]).sort()).toEqual([['appr_1_5', true], ['q_1', false]]);
    });

    it.each([['set back an hour', -3_600_000], ['at the same moment', 1000]])('A CLOCK %s before the restart: what left meanwhile still loses its hand', async (_what, by) => {
        const first = await host();
        first.deck();
        first.deck(item('q_1'), item('council_ui/1/start'));
        await first.store.flushed();
        const row = first.cues()[0]!;
        const second = await host({ at: by === 1000 ? row.at : NOW + by });
        second.deck(item('q_1'));
        expect(second.cues().map((c) => [c.deckId, c.seen]).sort()).toEqual([['council_ui/1/start', true], ['q_1', false]]);
    });

    it('A REQUEST TO TYNN waits through a restart and a lost sign-in: only a list Tynn really answered takes its hand', async () => {
        const first = await host();
        first.deck();
        first.deck(item('tynnreq_r1'));
        first.tynn(false);
        first.deck();
        expect(first.hand()).toEqual(both('approval'));
        await first.store.flushed();
        const second = await host({ at: NOW + 60_000 });
        second.tynn(false);
        second.deck();
        expect(second.hand()).toEqual(both('approval'));
        second.tynn(true);
        second.deck();
        expect(second.hand()).toEqual(both(null));
    });

    it('compliance files that waited end with their host: the next one\'s Deck takes their hand', async () => {
        const first = await host();
        first.deck();
        first.store.add({ id: 'deck:genie:compliance:shop:1', kind: 'genieneeds', workspaceId: 'shop', agentId: 'a1', who: null, detail: 'x', at: NOW, deckId: 'genie:compliance:shop:1' });
        expect(first.hand()).toEqual(both('genieneeds'));
        await first.store.flushed();
        const second = await host({ at: NOW + 60_000 });
        second.deck();
        expect(second.hand()).toEqual(both(null));
    });

    it('a notice of Genie\'s own from before the restart is left alone until this host has had it on its Deck', async () => {
        const notice = item('genie:cli-update:x', { source: 'genie', agentId: null, workspaceId: 'shop' });
        const first = await host();
        first.deck();
        first.store.add({ id: 'deck:genie:cli-update:x', kind: 'genieneeds', workspaceId: 'shop', agentId: 'a1', who: null, detail: 'x', at: NOW, deckId: 'genie:cli-update:x' });
        await first.store.flushed();
        const second = await host({ at: NOW + 60_000 });
        second.deck();
        expect(second.hand()).toEqual(both('genieneeds'));
        second.deck(notice);
        second.deck();
        expect(second.hand()).toEqual(both(null));
    });
});

describe('whether Tynn\'s list has been read (what the recorder asks)', () => {
    it('is true after an answered list and through an outage; false signed out, refused, or with another sign-in; and it says when it turns', async () => {
        const s = { credential: 'c1' as string | null, status: 200 };
        const approvals = new TynnApprovals({
            tynn: { signedIn: () => s.credential !== null, credentialId: () => s.credential, person: () => null, request: async () => ({ ok: s.status < 300, status: s.status, json: async () => ({ approvals: [] }) }) },
            workspaceOf: () => 'shop', agentNamed: () => null, create: async () => ({ ok: false, reason: '' }), start: async () => ({ ok: true }), running: () => false, kept: { load: () => [], save: async () => {} }, held: () => false, log: () => {}, now: () => 1,
        });
        let turned = 0;
        const read = async (over: Partial<typeof s>) => { Object.assign(s, over); await approvals.tick(); return approvals.isRead(); };
        expect(approvals.isRead()).toBe(false);
        expect(await read({ credential: null })).toBe(false);
        approvals.onChange(() => { turned += 1; });
        // Nothing waits, and that is news: what waited before the restart is known to be gone.
        expect(await read({ credential: 'c1' })).toBe(true);
        expect(turned).toBe(1);
        expect(await read({ status: 503 })).toBe(true);
        expect(await read({ credential: 'c2' })).toBe(false);
        expect(await read({ status: 200 })).toBe(true);
        expect(await read({ status: 404 })).toBe(false);
        expect(await read({ credential: null })).toBe(false);
    });
});
