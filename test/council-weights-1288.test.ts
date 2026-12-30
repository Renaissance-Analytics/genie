import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { alertsBetween } from '../src/core/alert-diff.js';
import { firstCouncilDeckId } from '../src/core/council-deck.js';
import { CouncilError } from '../src/core/council/index.js';
import type { DeckItem } from '../src/core/deck.js';
import { sentKey } from '../src/core/sent-answers.js';
import { askedTogether, CouncilChanges, type CouncilChangePorts } from '../src/main/council-changes.js';
import { makeCouncil } from '../src/main/council-maker.js';
import { CouncilNotices } from '../src/main/council-notices.js';
import { CouncilRequests } from '../src/main/council-requests.js';
import { answerDeck, type DeckAnswerAction, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { councilTools } from '../src/main/mcp-tools-council.js';
import { caller, councilPageRig, endCouncilRigs } from './helpers/council-page-rig.js';

/** THE PERSON CHANGES THE VOTE WEIGHTS ON THE CARD, THEN APPROVES (Tynn #1288): by the real tool, store, page and Deck. */
afterEach(endCouncilRigs);
type Answer = Record<string, any>;
const NEW = { action: 'request', name: 'API design', decides: 'How the public API changes', subjects: ['endpoints'], kind: 'api-change', members: ['name-a', 'name-b', 'name-c'], preset: 'majority', start: 'owner_gate' };

async function rig(over: Parameters<typeof councilPageRig>[0] = {}) {
    const r = await councilPageRig(over);
    const sent: Parameters<CouncilChangePorts['send']>[0][] = [];
    const now = { before: null as (() => Promise<void>) | null };
    const slugs = new Map([['ws-a', 'ui'], ['ws-b', 'api'], ['ws-c', 'docs'], ['ws-d', 'ops']]);
    const name = (id: string) => r.world.agents.get(id)?.name ?? id;
    const ports: Omit<CouncilChangePorts, 'store' | 'desk'> = {
        home: r.home, owner: () => r.world.owner, agent: (id) => r.world.agents.get(id) ?? null, slugs: () => slugs, env: (w) => r.world.env(w), stopped: () => r.world.stopped, log: () => {}, now: () => r.world.now,
        find: (named) => { const a = [...r.world.agents.values()].find((x) => x.name === named || x.id === named); if (!a) throw new CouncilError(`There is no agent ${named} here. Nothing was asked`); return { id: a.id, name: a.name }; },
        send: async (mail) => { sent.push(mail); },
    };
    const start = () => {
        const requests = new CouncilRequests({ ...ports, uses: async () => new Map(), make: async (plan) => { await now.before?.(); return makeCouncil(r.councils.store(), r.councils.desk, plan, name); } });
        const changes = new CouncilChanges({ ...ports, store: () => r.councils.existing(), desk: { change: async (...args) => { await now.before?.(); return r.councils.desk.change(...args); } } });
        r.councils.asks = (me, input) => requests.ask(me, input);
        r.councils.asksChange = (me, input) => changes.ask(me, input);
        const notices = new CouncilNotices({ store: () => r.councils.existing(), owner: () => r.world.owner, agent: (id) => r.world.agents.get(id) ?? null, env: (w) => r.world.env(w), send: async () => {}, remove: async () => {}, log: () => {}, requests: askedTogether(requests, changes) });
        r.world.weigh = (...args) => notices.weigh(...args);
        return notices;
    };
    let notices = start();
    const [tool] = councilTools({ resolveCaller: (key) => { const a = r.world.agents.get(`agent-${key.at(-1)}`); return a ? { agentId: a.id as never, agentName: a.name, workspaceId: a.workspaceId, workspacePath: '/x' } : null; }, councils: r.councils.forAgents });
    const call = async (args: object, who = 'a'): Promise<Answer> => JSON.parse((await tool!.handler(args as never, { server: 'genie', tool: 'council', headers: { 'genie-session': `key-${who}` } })).text) as Answer;
    const item = (): DeckItem => { const all = notices.items(); if (all.length !== 1) throw new Error(`${all.length} cards wait`); return all[0]!; };
    const askNew = async (more: object = {}) => { expect(await call({ ...NEW, ...more })).toMatchObject({ ok: true }); return item(); };
    const askChange = async (more: object) => { expect(await call({ action: 'request_change', council: r.council.id, ...more })).toMatchObject({ ok: true }); return item(); };
    const weigh = (n: string, was: number, weight: number, of = item(), who = caller()) => r.act({ kind: 'weigh-request', item: of.id, member: `agent-${n}`, was, weight }, who);
    const press = (of: Pick<DeckItem, 'id'>, optionId: string) => answerDeck({ kind: 'deck.answer', item: of, optionId, note: '' } as DeckAnswerAction, { deckItems: () => notices.items(), councilNotices: notices } as unknown as DeckAnswerPorts);
    const options = () => { const { answer } = item(); return answer.kind === 'inline' ? answer.options.map((o) => o.id) : []; };
    const line = (label: string) => item().lines!.filter((l) => l.label === label).map((l) => l.text);
    const weights = () => item().weights?.map((w) => [w.name, w.weight, w.asked]);
    const membersOf = (council: string) => r.store().members(council).filter((m) => m.state !== 'removed').map((m) => [m.member, m.weight]);
    /** What the log holds of its members, as it is written. */
    const events = (council: string): Answer[] => {
        const db = new DatabaseSync(join(r.home, 'runtime', 'councils.db'), { readOnly: true });
        try { return db.prepare('SELECT text FROM events ORDER BY seq').all().map((row) => JSON.parse(String(row.text)) as Answer).filter((e) => e.council === council && e.type.startsWith('member.')).map((e) => ({ type: e.type, ...e.body })); } finally { db.close(); }
    };
    return { ...r, sent, now, call, item, askNew, askChange, weigh, press, options, line, weights, membersOf, events, notices: () => notices, restart: async () => { notices = start(); await notices.tick(); } };
}

describe('the card', () => {
    it('A NEW COUNCIL: each member with its vote weight, also when it is 1', async () => {
        const r = await rig({ empty: true });
        await r.askNew({ weights: { 'name-a': 3 } });
        expect(r.weights()).toEqual([['name-a', 3, 3], ['name-b', 1, 1], ['name-c', 1, 1]]);
        expect(r.item().weights![1]).toMatchObject({ id: 'agent-b', workspace: 'api' });
        // Said once: in the fields, or on the line where a window has none.
        expect(r.item().lines!.filter((l) => l.weights).map((l) => l.label)).toEqual(['Its members']);
    });

    it('A CHANGE: each who would be a member, those it does not touch too, and not one that leaves', async () => {
        const r = await rig();
        await r.askChange({ add: [{ agent: 'name-d', weight: 2 }], remove: ['name-c'], change: [{ member: 'name-a', weight: 5 }] });
        expect(r.weights()).toEqual([['name-a', 5, 5], ['name-b', 1, 1], ['name-d', 2, 2]]);
        expect(r.item().lines!.filter((l) => l.weights).map((l) => l.label)).toEqual(['Its members after']);
    });

    it('CONTROL: one that can only be put away has none to change', async () => {
        const r = await rig();
        await r.askChange({ add: [{ agent: 'name-d' }] });
        await r.councils.desk.admit(r.council.id, { agent: 'agent-d', subjects: { ui: ['style'] } });
        expect(r.options()).toEqual(['close']);
        expect(r.item().weights).toBeUndefined();
        expect(await r.weigh('a', 1, 2)).toMatchObject({ ok: false });
    });
});

describe('another weight', () => {
    it('MAKES ANOTHER THING TO APPROVE: new warnings, what was changed is said, and the card as it was approves nothing', async () => {
        const r = await rig({ empty: true });
        const first = await r.askNew({ weights: { 'name-a': 3 } });
        expect(r.line('Unusual')).toEqual(expect.arrayContaining(['name-a alone could approve a proposal.']));
        expect(await r.weigh('a', 3, 1)).toEqual({ ok: true });
        expect(r.weights()).toEqual([['name-a', 1, 3], ['name-b', 1, 1], ['name-c', 1, 1]]);
        expect(r.line('Unusual')).not.toEqual(expect.arrayContaining(['name-a alone could approve a proposal.']));
        expect(r.line('You changed')).toEqual(['name-a’s vote weight: 1, asked for 3']);
        expect(await r.weigh('b', 1, 9)).toEqual({ ok: true });
        expect(r.item().id).not.toBe(first.id);
        await expect(r.press(first, 'approve')).rejects.toThrow('has changed since you read');
        // Also where the answer is taken, for one that was still there when it was pressed.
        await expect(r.notices().answer(first.id, 'approve', '')).rejects.toThrow('has changed since you read');
        expect(r.councils.existing()).toBeNull();
        // Back to what was asked: that is the first card again.
        await r.weigh('a', 1, 3);
        await r.weigh('b', 9, 1);
        expect(r.line('You changed')).toEqual([]);
        expect(r.item().id).toBe(first.id);
    });

    it('IT IS NOT NEWS: the person did it, so nothing sounds, and it is the same card to what was pressed and to the Activity', async () => {
        const r = await rig({ empty: true });
        const first = await r.askNew();
        await r.weigh('b', 1, 2);
        const second = r.item(), of = (i: DeckItem) => ({ deckItems: [i], agents: [] });
        expect(second.id).not.toBe(first.id);
        expect(alertsBetween(of(first), of(second))).toEqual([]);
        expect(alertsBetween({ deckItems: [], agents: [] }, of(first))).toHaveLength(1);
        expect(sentKey(second)).toBe(sentKey(first));
        expect(firstCouncilDeckId(second.id)).toBe(firstCouncilDeckId(first.id));
    });

    it.each([['less than nothing', -1], ['half a vote', 1.5], ['too much', 1_000_001]])('%s is refused, and nothing is changed', async (_what, weight) => {
        const r = await rig({ empty: true });
        const { id } = await r.askNew();
        expect(await r.weigh('b', 1, weight)).toMatchObject({ ok: false });
        expect(r.item().id).toBe(id);
    });

    it('changed in another window meanwhile: refused with the number there is now', async () => {
        const r = await rig({ empty: true });
        await r.askNew();
        await r.weigh('b', 1, 4);
        expect(await r.weigh('b', 1, 7)).toEqual({ ok: false, reason: 'name-b’s vote weight has changed since you read it: it is 4 now. Nothing was changed.' });
        expect(r.weights()![1]).toEqual(['name-b', 4, 1]);
    });

    it('one that is no member is refused, and a card that is not there any more', async () => {
        const r = await rig({ empty: true });
        const asked = await r.askNew();
        expect(await r.weigh('d', 1, 2)).toMatchObject({ ok: false });
        await r.press(asked, 'decline');
        expect(await r.weigh('b', 1, 2, asked)).toMatchObject({ ok: false, reason: expect.stringContaining('no longer waiting') });
    });

    it('it is kept through a restart', async () => {
        const r = await rig();
        await r.askChange({ add: [{ agent: 'name-d' }] });
        await r.weigh('d', 1, 3);
        const { id } = r.item();
        await r.restart();
        expect(r.item().id).toBe(id);
        expect(r.weights()!.at(-1)).toEqual(['name-d', 3, 1]);
    });
});

describe('who may', () => {
    it.each([['one that may only read', { isOwner: false, readonly: true }], ['a guest of one workspace', { isOwner: false, workspaceId: 'ws-a' }]])('%s: no', async (_what, who) => {
        const r = await rig();
        const { id } = await r.askChange({ add: [{ agent: 'name-d' }] });
        expect(await r.weigh('d', 1, 5, r.item(), caller(who))).toMatchObject({ ok: false });
        expect(r.item().id).toBe(id);
    });

    it('a person the charter does not name: no, and not told that there is one', async () => {
        const r = await rig();
        const asked = await r.askChange({ add: [{ agent: 'name-d' }] });
        r.world.owner = { kind: 'person', id: 'person-2' };
        expect(await r.weigh('d', 1, 5, asked)).toMatchObject({ ok: false, reason: expect.stringContaining('no longer waiting') });
        r.world.owner = { kind: 'person', id: 'person-1' };
        expect(r.item().id).toBe(asked.id);
    });
});

describe('approved', () => {
    it('A NEW COUNCIL STARTS WITH EXACTLY THE WEIGHTS ON SCREEN; the agent is told which ones changed; the record has both', async () => {
        const r = await rig({ empty: true });
        await r.askNew({ weights: { 'name-a': 3 } });
        await r.weigh('a', 3, 1);
        await r.weigh('b', 1, 2);
        const shown = r.item().weights!.map((w) => [w.id, w.weight]);
        await r.press(r.item(), 'approve');
        const id = r.store().councils()[0]!.id;
        expect(r.membersOf(id).map(([m, w]) => [m, w ?? 1])).toEqual(shown);
        await expect.poll(() => r.sent.length).toBe(1);
        expect(r.sent[0]!.body).toMatchObject({ event: 'council_made', weights_changed: [{ member: 'name-a', asked: 3, approved: 1 }, { member: 'name-b', asked: 1, approved: 2 }], what_now: expect.stringContaining('other vote weights') });
        expect(r.events(id).map((e) => [e.admission.member, e.weight, e.asked])).toEqual([
            ['agent-a', 1, { by: 'agent-a', weight: 3 }], ['agent-b', 2, { by: 'agent-a', weight: 1 }], ['agent-c', null, { by: 'agent-a', weight: 1 }],
        ]);
    });

    it('CONTROL: nothing changed, nothing said of it', async () => {
        const r = await rig({ empty: true });
        await r.press(await r.askNew(), 'approve');
        await expect.poll(() => r.sent.length).toBe(1);
        expect(r.sent[0]!.body).not.toHaveProperty('weights_changed');
        expect(r.sent[0]!.body.what_now).toContain('as you asked');
    });

    it('A CHANGE is done with the weights on screen, also of a member the agent did not name; and the record has both', async () => {
        const r = await rig();
        await r.askChange({ add: [{ agent: 'name-d', weight: 4 }], change: [{ member: 'name-a', weight: 5 }] });
        await r.weigh('d', 4, 2);
        await r.weigh('a', 5, 1);
        await r.weigh('b', 1, 3);
        expect(r.line('For itself')).toEqual([]);
        expect(r.line('Change')).toEqual(['name-b (api): vote weight 1 → 3']);
        await r.press(r.item(), 'approve');
        expect(r.membersOf(r.council.id).map(([m, w]) => [m, w ?? 1])).toEqual([['agent-a', 1], ['agent-b', 3], ['agent-c', 1], ['agent-d', 2]]);
        await expect.poll(() => r.sent.find((m) => m.body.event === 'council_changed')?.body).toMatchObject({ weights_changed: [{ member: 'name-a', asked: 5, approved: 1 }, { member: 'name-b', asked: 1, approved: 3 }, { member: 'name-d', asked: 4, approved: 2 }] });
        const done = r.events(r.council.id).filter((e) => e.request !== undefined);
        expect(done.map((e) => [e.member ?? e.admission.member, e.weight ?? 1, e.asked])).toEqual(expect.arrayContaining([
            ['agent-a', 1, { by: 'agent-a', weight: 5 }], ['agent-b', 3, { by: 'agent-a' }], ['agent-d', 2, expect.objectContaining({ by: 'agent-a', weight: 4 })],
        ]));
        expect(done).toHaveLength(3);
    });

    it('GENIE STOPPED RIGHT AFTER IT WAS WRITTEN: the agent is told all the same which weights are others than it asked for', async () => {
        const r = await rig();
        const asked = await r.askChange({ add: [{ agent: 'name-d', weight: 4 }] });
        await r.weigh('a', 1, 6);
        await r.weigh('b', 1, 3);
        await r.weigh('d', 4, 2);
        // As the write leaves it, with nothing said yet; and one of them is another again by the time Genie is back.
        await r.councils.desk.change(r.council.id, {
            request: asked.id.split(':')[1]!, by: 'agent-a', remove: [], add: [{ agent: 'agent-d', weight: 2, subjects: { ui: ['style'] }, asked: { weight: 4 } }],
            change: [{ member: 'agent-a', weight: 6, asked: {} }, { member: 'agent-b', weight: 3, asked: {} }],
        }, () => true);
        await r.store().updateMember(r.council.id, 'agent-a', { weight: 9 }, 6);
        await r.restart();
        await expect.poll(() => r.sent.find((m) => m.body.event === 'council_changed')?.body).toMatchObject({ what_now: expect.stringContaining('other vote weights') });
        expect(r.sent.find((m) => m.body.event === 'council_changed')!.body.weights_changed).toEqual([{ member: 'name-b', asked: 1, approved: 3 }, { member: 'name-d', asked: 4, approved: 2 }]);
    });

    it('CONTROL: stopped there with no weight changed, nothing is said of it', async () => {
        const r = await rig();
        const asked = await r.askChange({ add: [{ agent: 'name-d', weight: 4 }] });
        await r.councils.desk.change(r.council.id, { request: asked.id.split(':')[1]!, by: 'agent-a', remove: [], add: [{ agent: 'agent-d', weight: 4, asked: { weight: 4 } }], change: [] }, () => true);
        await r.restart();
        await expect.poll(() => r.sent.some((m) => m.body.event === 'council_changed')).toBe(true);
        expect(r.sent.find((m) => m.body.event === 'council_changed')!.body).not.toHaveProperty('weights_changed');
    });

    it('all of it set back to how it is: nothing to approve, and that is said', async () => {
        const r = await rig();
        await r.askChange({ change: [{ member: 'name-b', weight: 5 }] });
        await r.weigh('b', 5, 1);
        expect(r.options()).toEqual(['decline']);
        expect(r.item().why).toContain('nothing would change');
        await r.weigh('b', 1, 2);
        expect(r.options()).toEqual(['approve', 'decline']);
    });

    it('A WEIGHT THAT CHANGES WHILE APPROVE IS ON ITS WAY is not what was approved', async () => {
        const r = await rig();
        const asked = await r.askChange({ add: [{ agent: 'name-d' }] });
        r.now.before = async () => { r.now.before = null; expect(await r.weigh('d', 1, 9, asked)).toMatchObject({ ok: false }); };
        await r.press(asked, 'approve');
        expect(r.membersOf(r.council.id).at(-1)).toEqual(['agent-d', null]);
    });

    it('the member it was set for has another weight since: the person’s number falls away, and the request still stands', async () => {
        const r = await rig();
        await r.askChange({ add: [{ agent: 'name-d' }] });
        await r.weigh('b', 1, 3);
        await r.store().updateMember(r.council.id, 'agent-b', { weight: 7 }, 1);
        expect(r.weights()).toEqual([['name-a', 1, 1], ['name-b', 7, 7], ['name-c', 1, 1], ['name-d', 1, 1]]);
        expect(r.options()).toEqual(['approve', 'decline']);
        expect(r.line('You changed')).toEqual([]);
    });
});
