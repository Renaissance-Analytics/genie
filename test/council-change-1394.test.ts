import { mkdirSync, renameSync, rmdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isCouncilChange } from '../src/core/council-deck.js';
import { CouncilError, keyIdOf, PRESETS } from '../src/core/council/index.js';
import type { DeckItem } from '../src/core/deck.js';
import { askedTogether, CouncilChanges, type CouncilChangePorts } from '../src/main/council-changes.js';
import { CouncilNotices } from '../src/main/council-notices.js';
import { CouncilRequests } from '../src/main/council-requests.js';
import { answerDeck, type DeckAnswerAction, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { councilTools } from '../src/main/mcp-tools-council.js';
import { runtimeDir } from '../src/main/paths.js';
import { PERSON, councilPageRig, endCouncilRigs } from './helpers/council-page-rig.js';

/**
 * A MEMBER ASKS TO CHANGE ITS COUNCIL'S MEMBERS, AND THE PERSON APPROVES EXACTLY WHAT THE CARD SAID (Tynn #1394), by the real
 * tool, store and Deck. The council: agent-a must vote on style, agent-b on style and icons, agent-c watches style.
 */
afterEach(endCouncilRigs);
type Answer = Record<string, any>;
/** Its rules without what only consent has. */
const PLAIN = Object.fromEntries(Object.entries(PRESETS.find((p) => p.id === 'consent')!.workflow).filter(([key]) => !key.startsWith('blocking_')));

async function rig(over: Parameters<typeof councilPageRig>[0] = {}) {
    const r = await councilPageRig(over);
    const sent: Parameters<CouncilChangePorts['send']>[0][] = [], logs: string[] = [];
    const now = { send: null as Error | null, before: null as (() => Promise<void>) | null, after: null as Error | null };
    const slugs = new Map([['ws-a', 'ui'], ['ws-b', 'api'], ['ws-c', 'docs'], ['ws-d', 'ops']]);
    const ports: Omit<CouncilChangePorts, 'store' | 'desk'> = {
        home: r.home, owner: () => r.world.owner, agent: (id) => r.world.agents.get(id) ?? null, slugs: () => slugs, env: (workspace) => r.world.env(workspace), stopped: () => r.world.stopped, log: (line) => { logs.push(line); }, now: () => r.world.now,
        find: (named) => { const a = [...r.world.agents.values()].find((x) => x.name === named || x.id === named); if (!a) throw new CouncilError(`There is no agent ${named} here. Nothing was asked`); return { id: a.id, name: a.name }; },
        send: async (mail) => { if (now.send) throw now.send; sent.push(mail); },
    };
    const start = () => {
        const requests: CouncilRequests = new CouncilRequests({ ...ports, waiting: (agent) => changes.waiting(agent), make: async () => { throw new Error('not in this test'); } });
        const changes = new CouncilChanges({ ...ports, store: () => r.councils.existing(), waiting: (agent) => requests.waiting(agent), desk: { change: async (...args) => { await now.before?.(); const done = await r.councils.desk.change(...args); if (now.after) throw now.after; return done; } } });
        r.councils.asks = (me, input) => requests.ask(me, input);
        r.councils.asksChange = (me, input) => changes.ask(me, input);
        const notices = new CouncilNotices({ store: () => r.councils.existing(), owner: () => r.world.owner, agent: (id) => r.world.agents.get(id) ?? null, env: (w) => r.world.env(w), send: async () => {}, remove: async () => {}, log: () => {}, requests: askedTogether(requests, changes) });
        return { changes, notices };
    };
    let genie = start();
    for (const { member } of r.store().members(r.council.id)) r.store().call(member, r.world.agents.get(member)!.name);
    const [tool] = councilTools({ resolveCaller: (key) => { const a = r.world.agents.get(`agent-${key.at(-1)}`); return a ? { agentId: a.id as never, agentName: a.name, workspaceId: a.workspaceId, workspacePath: '/x' } : null; }, councils: r.councils.forAgents });
    const call = async (args: object, who = 'a'): Promise<Answer> => {
        const { text, isError } = await tool!.handler(args as never, { server: 'genie', tool: 'council', headers: { 'genie-session': `key-${who}` } });
        return { ...(JSON.parse(text) as Answer), isError };
    };
    const ask = (change: object = { add: [{ agent: 'name-d' }] }, who = 'a') => call({ action: 'request_change', council: r.council.id, ...change }, who);
    const items = () => genie.notices.items().filter((i) => isCouncilChange(i.id));
    const press = (item: Pick<DeckItem, 'id'>, optionId: string, note = '', over: object = {}) => answerDeck({ kind: 'deck.answer', item, optionId, note } as DeckAnswerAction, { deckItems: () => genie.notices.items(), councilNotices: genie.notices, ...over } as unknown as DeckAnswerPorts);
    const options = (item: DeckItem) => (item.answer.kind === 'inline' ? item.answer.options.map((o) => o.id) : []);
    const line = (item: DeckItem, label: string) => item.lines!.filter((l) => l.label === label).map((l) => l.text);
    const members = () => r.store().members(r.council.id).filter((m) => m.state !== 'removed').map((m) => [m.member, m.weight, m.subjects]);
    return { ...r, sent, logs, now, call, ask, items, press, options, line, members, genie: () => genie, restart: () => { genie = start(); } };
}
type Rig = Awaited<ReturnType<typeof rig>>;
const FIRST = [['agent-a', null, { ui: ['style'] }], ['agent-b', null, { ui: ['style', 'icons'] }], ['agent-c', null, {}]];

describe('asking', () => {
    it('IS ONE CARD that shows the change, before and after; and nothing is changed', async () => {
        const r = await rig();
        const before = r.store().events().length;
        expect(await r.ask({ add: [{ agent: 'name-d' }], why: 'It writes the icons.' })).toMatchObject({ ok: true, asked: 'UI kit', what_now: expect.stringContaining('Nothing is changed yet') });
        const [item, more] = r.items();
        expect(more).toBeUndefined();
        expect(item).toMatchObject({ title: 'name-a asks to change the members of UI kit (1 change)', agentId: 'agent-a', blocking: true, link: 'genie://councils/ui-kit' });
        expect(r.options(item!)).toEqual(['approve', 'decline']);
        expect(r.line(item!, 'Add')).toEqual(['name-d (ops): not a member → member, vote weight 1, must vote on icons, style in ui']);
        expect(r.line(item!, 'Its members after')).toEqual(['name-a (ui, vote weight 1), name-b (api, vote weight 1), name-c (docs, vote weight 1), name-d (ops, vote weight 1)']);
        expect(r.line(item!, 'name-a wrote, why')).toEqual(['It writes the icons.']);
        expect(JSON.stringify(item!.lines)).not.toMatch(/agent-[a-z]/);
        expect(r.store().events()).toHaveLength(before);
        expect(r.members()).toEqual(FIRST);
    });

    it('several changes go on one card, each before and after', async () => {
        const r = await rig();
        await r.ask({ add: [{ agent: 'name-d', weight: 2, subjects: { ui: ['icons'] } }], remove: ['name-c'], change: [{ member: 'name-b', weight: 3, subjects: { ui: ['style'] } }] });
        const [item] = r.items();
        expect(item!.title).toContain('(3 changes)');
        expect(item!.lines!.filter((l) => l.change).map((l) => [l.label, l.text])).toEqual([
            ['Add', 'name-d (ops): not a member → member, vote weight 2, must vote on icons in ui'],
            ['Remove', 'name-c (docs): member, vote weight 1 → not a member'],
            ['Change', 'name-b (api): vote weight 1 → 3; must vote on icons, style in ui → style in ui'],
        ]);
    });

    it.each([
        ['more weight', { change: [{ member: 'name-a', weight: 4 }] }, 'name-a’s own vote weight: 1 → 4'],
        ['less weight, which no rule calls more say', { change: [{ member: 'name-a', weight: 0 }] }, 'name-a’s own vote weight: 1 → 0'],
        ['other subjects', { change: [{ member: 'name-a', subjects: { ui: ['icons', 'style'] } }] }, 'name-a itself must vote on: style in ui → icons, style in ui'],
        ['to leave', { remove: ['name-a'] }, 'name-a wants to leave UI kit.'],
    ])('WHAT THE ASKER WANTS FOR ITSELF is said before anything else: %s', async (_what, change, says) => {
        const r = await rig();
        expect(await r.ask(change)).toMatchObject({ ok: true });
        expect(r.items()[0]!.lines![0]).toEqual({ label: 'For itself', text: says });
    });

    it.each([
        ['one that could approve alone', { ...PLAIN, decision_method: 'majority', majority: { num: 1, den: 2 } }, { change: [{ member: 'name-b', weight: 5 }] }, 'name-b alone could approve a proposal.'],
        ['an objection that stops nothing', { blocking_threshold: 2 }, { change: [{ member: 'name-b', weight: 0 }] }, 'No objection could ever stop a proposal.'],
        ['the others that cannot stop it', { blocking_threshold: { num: 1, den: 2 } }, { change: [{ member: 'name-b', weight: 5 }] }, 'The others together could not stop a proposal without name-b.'],
        ['one that decides alone', {}, { remove: ['name-b'] }, 'name-a would be the only one who must vote, and decide alone.'],
        ['a vote for nothing', {}, { change: [{ member: 'name-b', weight: 0 }] }, 'The vote of name-b would count for nothing.'],
        ['nothing to vote on', {}, { change: [{ member: 'name-b', subjects: { ui: [] } }] }, 'name-b would not have to vote on anything.'],
        ['a quorum out of reach', { quorum: { count: 2 } }, { remove: ['name-b'] }, 'A vote could never reach its quorum.'],
        ['nobody left', {}, { remove: ['name-a', 'name-b', 'name-c'] }, 'UI kit would have no members.'],
    ])('WHAT GIVES SOMEBODY MORE SAY is said before the changes: %s', async (_what, workflow, change, says) => {
        const r = await rig({ workflow: workflow as never });
        expect(await r.ask(change)).toMatchObject({ ok: true });
        const lines = r.items()[0]!.lines!;
        expect(lines.filter((l) => l.label === 'Unusual').map((l) => l.text)).toContain(says);
        expect(lines.findIndex((l) => l.text === says)).toBeLessThan(lines.findIndex((l) => l.change));
    });

    it('the steward that goes is said too; CONTROL: a member more, with the same weight, is nothing unusual', async () => {
        const r = await rig();
        await r.store().setSteward(r.council.id, 'agent-c');
        await r.ask({ remove: ['name-c'] });
        expect(r.line(r.items()[0]!, 'Unusual')).toEqual(['UI kit would have no steward: name-c is it now.']);
        await r.ask({ add: [{ agent: 'name-d' }] }, 'b');
        expect(r.line(r.items()[1]!, 'Unusual')).toEqual([]);
    });

    it.each([
        ['nothing', {}, 'at least one of'], ['an agent that is not here', { add: [{ agent: 'name-z' }] }, 'no agent name-z'], ['a member again', { add: [{ agent: 'name-b' }] }, 'a member of UI kit already'],
        ['a stranger’s removal', { remove: ['name-d'] }, 'not a member'], ['a stranger’s weight', { change: [{ member: 'name-d', weight: 2 }] }, 'not a member'], ['one twice', { remove: ['name-b'], change: [{ member: 'agent-b', weight: 2 }] }, 'named twice'],
        ['what is so already', { change: [{ member: 'name-b', weight: 1 }] }, 'Nothing would change'], ['a weight that cannot be', { change: [{ member: 'name-b', weight: -1 }] }, 'whole number'], ['a subject it does not know', { add: [{ agent: 'name-d', subjects: { ui: ['prices'] } }] }, 'does not know the subject'],
        ['a project it has not', { add: [{ agent: 'name-d', subjects: { shop: ['style'] } }] }, 'takes no proposals for'], ['an owner’s setting', { change: [{ member: 'name-b', steward: true }] }, 'has no `steward`'], ['a sender', { remove: ['name-b'], asker: 'agent-b' }, 'not something `request_change` takes'],
        ['a secret', { remove: ['name-b'], why: `it uses ${['AKIA', 'QWERTYUIOPASDFGH'].join('')}` }, 'Nothing was asked'],
    ])('%s is refused in words, and nobody is asked', async (_what, change, says) => {
        const r = await rig();
        expect(await r.ask(change)).toMatchObject({ isError: true, error: expect.stringContaining(says) });
        expect(r.items()).toEqual([]);
    });

    it('ONLY A MEMBER ASKS: an outsider is told the same as of a council there is not, and one that was removed is an outsider', async () => {
        const r = await rig();
        const other = `cnc_${'0'.repeat(26)}`;
        const said = await r.ask({ remove: ['name-b'] }, 'd'), none = await r.call({ action: 'request_change', council: other, remove: ['name-b'] }, 'd');
        expect(said.isError).toBe(true);
        expect(String(said.error).replace(r.council.id, '*')).toBe(String(none.error).replace(other, '*'));
        await r.councils.desk.remove(r.council.id, 'agent-b');
        expect(await r.ask({ remove: ['name-a'] }, 'b')).toMatchObject({ isError: true });
        expect(r.items()).toEqual([]);
        expect(await r.ask({ remove: ['name-c'] })).toMatchObject({ ok: true });
    });

    it('a charter that asks for a second check of the owner: refused at once, since the person could not approve it', async () => {
        const r = await rig({ charter: { owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'not_required', member_change: 'required' } } });
        const said = await r.ask();
        expect(said).toMatchObject({ isError: true, error: expect.stringMatching(/second check.*on the council’s page/) });
        expect(JSON.stringify(said)).not.toContain('cannot do that yet');
    });

    it('one at a time for each agent, whichever of the two it asked for; it waits through a restart, and is not approved unread', async () => {
        const r = await rig();
        const NEW = { action: 'request', name: 'API design', decides: 'How the API changes', subjects: ['endpoints'], kind: 'api-change', members: ['name-a', 'name-b'], preset: 'majority', start: 'owner_gate' };
        expect(await r.ask()).toMatchObject({ ok: true });
        expect(await r.ask({ remove: ['name-c'] })).toMatchObject({ isError: true, error: expect.stringContaining('already') });
        expect(await r.call(NEW)).toMatchObject({ isError: true, error: expect.stringContaining('already') });
        expect(await r.call(NEW, 'b')).toMatchObject({ ok: true });
        expect(await r.ask({ remove: ['name-c'] }, 'b')).toMatchObject({ isError: true, error: expect.stringContaining('already') });
        const [item] = r.items();
        r.restart();
        expect(r.options(r.items()[0]!)).toEqual(['decline']);
        await r.genie().notices.tick();
        expect(r.items()).toEqual([item]);
    });
});

describe('the person’s answer', () => {
    it('APPROVE DOES ALL OF IT AT ONCE, and those it concerns are told', async () => {
        const r = await rig();
        await r.ask({ add: [{ agent: 'name-d', weight: 2 }], remove: ['name-c'], change: [{ member: 'name-b', weight: 3 }] });
        await r.press(r.items()[0]!, 'approve', 'Good.');
        expect(r.members()).toEqual([['agent-a', null, { ui: ['style'] }], ['agent-b', 3, { ui: ['style', 'icons'] }], ['agent-d', 2, { ui: ['icons', 'style'] }]]);
        expect(await r.store().verify()).toEqual({ ok: true });
        expect(r.items()).toEqual([]);
        await expect.poll(() => r.sent.map((m) => [m.to, m.body.event])).toEqual([['agent-a', 'council_changed'], ['agent-d', 'council_joined'], ['agent-c', 'council_left']]);
        expect(r.sent.map((m) => m.decides ?? false), 'only who asked may be started by it (Tynn #1868)').toEqual([true, false, false]);
        expect(r.sent[0]!.body).toMatchObject({ owner_says: 'Good.', added: ['name-d'], removed: ['name-c'], changed: ['name-b'] });
        // The new one can vote: its key is there.
        const ref = await r.propose();
        await r.vote('d', ref);
        expect(r.store().ballotsFor(r.council.id, ref, PERSON).ballots.map((b) => b.member)).toEqual(['agent-d']);
        expect(await r.ask({ remove: ['name-d'] })).toMatchObject({ ok: true });
    });

    it('THE LOG SAYS WHO ASKED FOR WHAT, in events an older Genie knows', async () => {
        const r = await rig();
        const before = r.store().events().length;
        await r.ask({ add: [{ agent: 'name-d' }], remove: ['name-c'], change: [{ member: 'name-b', weight: 3 }] });
        await r.press(r.items()[0]!, 'approve');
        expect(r.store().events().slice(before).map((e) => e.type)).toEqual(['member.removed', 'member.updated', 'member.admitted']);
    });

    it('DON’T CHANGE changes nothing, and the asker hears why; nobody else hears of it', async () => {
        const r = await rig();
        await r.ask({ remove: ['name-c'] });
        await r.press(r.items()[0]!, 'decline', 'It stays.');
        expect(r.members()).toEqual(FIRST);
        expect(r.items()).toEqual([]);
        await expect.poll(() => r.sent).toMatchObject([{ to: 'agent-a', level: 'failure', body: { event: 'council_not_changed', owner_says: 'It stays.' } }]);
    });

    it('ALL OR NOTHING: one part that cannot be done leaves the rest undone, no key behind, and the card with why', async () => {
        const r = await rig();
        await r.ask({ add: [{ agent: 'name-d' }], remove: ['name-c'] });
        const [item] = r.items(), keys = r.kept.size;
        r.now.before = async () => { r.world.agents.delete('agent-d'); };
        await expect(r.press(item!, 'approve')).rejects.toThrow();
        expect(r.members()).toEqual(FIRST);
        expect(r.kept.size).toBe(keys);
        expect(r.sent).toEqual([]);
        expect(r.items()).toHaveLength(1);
    });

    it('GENIE STOPPED RIGHT AFTER IT WAS DONE: it is not done twice, and the asker hears that it was', async () => {
        const r = await rig();
        await r.ask();
        const [item] = r.items();
        const request = item!.id.split(':')[1]!;
        // As the write leaves it, with nothing said yet.
        await r.councils.desk.change(r.council.id, { request, by: 'agent-a', add: [{ agent: 'agent-d', subjects: { ui: ['style'] }, asked: {} }], remove: [], change: [] }, () => true);
        r.restart();
        await r.genie().notices.tick();
        expect(r.items()).toEqual([]);
        await expect.poll(() => r.sent.map((m) => m.body.event)).toEqual(['council_changed', 'council_joined']);
    });

    it('WRITTEN, AND THEN SOMETHING FAILED: it is done, the card is gone and the asker hears that it was', async () => {
        const r = await rig();
        await r.ask();
        r.now.after = new Error('the disk is full');
        await r.press(r.items()[0]!, 'approve');
        expect(r.items()).toEqual([]);
        expect(r.members()).toHaveLength(4);
        await expect.poll(() => r.sent.map((m) => m.body.event)).toEqual(['council_changed', 'council_joined']);
    });

    describe('WRITTEN, AND THE ERROR CAME FROM THE WRITE ITSELF', () => {
        /** The next change is kept, and then what listens for it throws. */
        const failsOnce = (r: Rig, meanwhile = () => {}) => { const off = r.councils.onChange(() => { off(); meanwhile(); throw new Error('the disk is full'); }); };
        const keyOf = (r: Rig, id: string) => `council/ballot/${keyIdOf(r.store().members(r.council.id).find((m) => m.member === id)!.admission.ballot_key!)}`;

        it('the new member keeps its key and can vote; the removed one’s key is gone', async () => {
            const r = await rig(), gone = keyOf(r, 'agent-c');
            await r.ask({ add: [{ agent: 'name-d' }], remove: ['name-c'] });
            const [item] = r.items();
            failsOnce(r);
            await r.press(item!, 'approve');
            expect(r.members().map(([id]) => id)).toEqual(['agent-a', 'agent-b', 'agent-d']);
            expect(r.kept.has(keyOf(r, 'agent-d'))).toBe(true);
            expect(r.kept.has(gone)).toBe(false);
            const ref = await r.propose();
            await r.vote('d', ref);
            expect(r.store().ballotsFor(r.council.id, ref, 'agent-d').ballots.map((b) => [b.member, b.verified])).toEqual([['agent-d', true]]);
        });

        it('and so for one the person admits', async () => {
            const r = await rig();
            failsOnce(r);
            await expect(r.councils.desk.admit(r.council.id, { agent: 'agent-d', subjects: { ui: ['style'] } })).rejects.toThrow('the disk is full');
            expect(r.kept.has(keyOf(r, 'agent-d'))).toBe(true);
            await r.vote('d', await r.propose());
        });

        it('when it cannot be told whether it was written, every key stays', async () => {
            const r = await rig(), keys = [...r.kept.keys()].filter((k) => k.startsWith('council/ballot/'));
            const away: { mockRestore(): void }[] = [];
            failsOnce(r, () => { away.push(vi.spyOn(r.store(), 'members').mockImplementation(() => { throw new Error('the file is held'); })); });
            const change = { request: 'r1', by: 'agent-a', add: [{ agent: 'agent-d', asked: {} }], remove: ['agent-c'], change: [] };
            await expect(r.councils.desk.change(r.council.id, change, () => true)).rejects.toThrow('the disk is full');
            for (const spy of away) spy.mockRestore();
            expect(r.kept.has(keyOf(r, 'agent-d'))).toBe(true);
            expect(keys.every((k) => r.kept.has(k))).toBe(true);
        });

        it('CONTROL: one that was not admitted leaves no key', async () => {
            const r = await rig(), keys = r.kept.size;
            await expect(r.councils.desk.admit(r.council.id, { agent: 'agent-a' })).rejects.toThrow('already a member');
            expect(r.kept.size).toBe(keys);
        });
    });

    it('TWO PRESSES do it once', async () => {
        const r = await rig();
        await r.ask();
        const [item] = r.items();
        let go!: () => void;
        r.now.before = () => new Promise((resolve) => { go = resolve; });
        const first = r.press(item!, 'approve');
        await expect.poll(() => typeof go).toBe('function');
        expect(r.options(r.items()[0]!)).toEqual([]);
        await expect(r.press(item!, 'approve')).rejects.toThrow('being done');
        go();
        await first;
        expect(r.members()).toHaveLength(4);
    });

    it('mail that could not go is sent at the next look, once each', async () => {
        const r = await rig();
        await r.ask();
        r.now.send = new Error('the inbox is busy');
        await r.press(r.items()[0]!, 'approve');
        // The look after it, with an inbox that is still busy: both mails have failed by then.
        await r.genie().notices.tick();
        expect(r.sent).toEqual([]);
        r.restart();
        r.now.send = null;
        await r.genie().notices.tick();
        await r.genie().notices.tick();
        expect(r.sent.map((m) => m.to)).toEqual(['agent-a', 'agent-d']);
    });

    it('WHAT WAITS IS NOT LOST when its file cannot be read for a while: nothing is asked meanwhile, and then it is there again', async () => {
        const r = await rig(), file = join(runtimeDir(r.home), 'council-changes.json');
        await r.ask();
        renameSync(file, `${file}.held`);
        // Not missing, and not to be read.
        mkdirSync(file);
        r.restart();
        expect(r.items()).toEqual([]);
        expect(await r.ask({ remove: ['name-c'] }, 'b')).toMatchObject({ isError: true, error: expect.stringContaining('cannot be read right now') });
        rmdirSync(file);
        renameSync(`${file}.held`, file);
        await r.genie().notices.tick();
        expect(r.items().map((i) => i.agentId)).toEqual(['agent-a']);
        expect(await r.ask({ remove: ['name-c'] }, 'b')).toMatchObject({ ok: true });
        r.restart();
        expect(r.items().map((i) => i.agentId)).toEqual(['agent-a', 'agent-b']);
    });

    it('a member that has left Genie can still be removed, by its name', async () => {
        const r = await rig();
        r.world.agents.delete('agent-c');
        expect(await r.ask({ remove: ['name-c'] })).toMatchObject({ ok: true });
        await r.press(r.items()[0]!, 'approve');
        expect(r.members().map(([id]) => id)).toEqual(['agent-a', 'agent-b']);
    });

    it('A SECRET that came into its workspace since: its words are not shown, and it cannot be approved', async () => {
        const r = await rig();
        const value = ['held', 'value', 'q7Zk2mXw9Lr4'].join('-');
        await r.ask({ remove: ['name-c'], why: `It uses ${value} for now` });
        const [before] = r.items();
        r.world.env = async () => [['SERVICE_TOKEN', value]];
        await expect(r.press(before!, 'approve')).rejects.toThrow('cannot be shown');
        const [item] = r.items();
        expect(JSON.stringify(item)).not.toContain(value);
        expect(r.options(item!)).toEqual(['decline']);
        expect(r.members()).toEqual(FIRST);
    });
});

describe('who may approve', () => {
    const untouched = (r: Rig) => { expect(r.members()).toEqual(FIRST); };

    it.each([
        ['nobody is signed in', { kind: 'none' }], ['somebody the charter does not name is', { kind: 'person', id: 'person-2' }],
    ] as const)('when %s, the card is not there and its id answers nothing', async (_what, owner) => {
        const r = await rig();
        await r.ask();
        const [item] = r.items();
        r.world.owner = owner;
        expect(r.items()).toEqual([]);
        for (const option of ['approve', 'decline']) await expect(r.press(item!, option)).rejects.toThrow('no longer waiting');
        await expect(r.genie().notices.answer(item!.id, 'approve', '')).rejects.toThrow();
        untouched(r);
        // CONTROL: its owner's own press does it.
        r.world.owner = { kind: 'person', id: PERSON };
        await r.press(r.items()[0]!, 'approve');
        expect(r.members()).toHaveLength(4);
    });

    it('while Genie cannot tell who is signed in it is shown, says so, and cannot be approved', async () => {
        const r = await rig();
        await r.ask();
        r.world.owner = { kind: 'unknown' };
        const [item] = r.items();
        expect(item!.why).toContain('cannot confirm');
        await expect(r.press(item!, 'approve')).rejects.toThrow('cannot confirm');
        untouched(r);
    });

    it('a guest without full control: the Deck gives it no way to answer a council, whatever it sends', async () => {
        const r = await rig();
        await r.ask();
        for (const option of ['approve', 'decline']) await expect(r.press(r.items()[0]!, option, '', { guest: true, councilNotices: undefined })).rejects.toThrow('only someone with full control');
        untouched(r);
    });

    it('no agent: the tool has no action that answers one, and the asker cannot either', async () => {
        const r = await rig();
        await r.ask();
        const [item] = r.items();
        for (const action of ['approve', 'answer', 'decide', 'admit', 'add', 'change']) for (const who of ['a', 'b', 'd']) expect(await r.call({ action, ref: item!.id, council: r.council.id }, who)).toMatchObject({ isError: true });
        untouched(r);
        expect(r.items()).toEqual([item]);
    });
});

describe('a council that changed since', () => {
    it.each([
        ['the agent was let in already', (r: Rig) => r.councils.desk.admit(r.council.id, { agent: 'agent-d', subjects: { ui: ['style'] } }), { add: [{ agent: 'name-d' }] }, 'name-d is a member already'],
        ['the member is gone already', (r: Rig) => r.councils.desk.remove(r.council.id, 'agent-c'), { remove: ['name-c'] }, 'name-c is not a member any more'],
        ['its weight was changed meanwhile', (r: Rig) => r.store().updateMember(r.council.id, 'agent-b', { weight: 7 }), { change: [{ member: 'name-b', weight: 2 }] }, 'name-b has another vote weight'],
        ['the asker is no member any more', (r: Rig) => r.councils.desk.remove(r.council.id, 'agent-a'), { remove: ['name-c'] }, 'name-a is not a member of UI kit any more'],
    ])('OUTGROWN, %s: it cannot be approved, says why, and is put away', async (_what, change, asked, says) => {
        const r = await rig();
        await r.ask(asked);
        const [old] = r.items();
        await change(r);
        const [item] = r.items(), members = r.members();
        expect(r.options(item!)).toEqual(['close']);
        expect(item!.why).toContain(says);
        expect(item!.lines!.some((l) => l.change)).toBe(false);
        for (const id of [old!, item!]) await expect(r.press(id, 'approve')).rejects.toThrow();
        expect(r.members()).toEqual(members);
        await r.press(item!, 'close');
        expect(r.items()).toEqual([]);
        await expect.poll(() => r.sent).toMatchObject([{ to: 'agent-a', level: 'info', body: { event: 'council_change_outgrown', because: expect.stringContaining(says) } }]);
        expect(JSON.stringify(r.sent[0])).not.toContain('decided against your');
    });

    it('ANOTHER MEMBER CHANGED: the card is drawn again, and the old one approves nothing and says why', async () => {
        const r = await rig();
        await r.ask();
        const [old] = r.items();
        await r.store().updateMember(r.council.id, 'agent-b', { weight: 4 });
        const [item] = r.items();
        expect(item!.id).not.toBe(old!.id);
        expect(r.options(item!)).toEqual(['approve', 'decline']);
        expect(r.line(item!, 'Its members after')[0]).toContain('name-b (api, vote weight 4)');
        await expect(r.press(old!, 'approve')).rejects.toThrow('has changed since you read this');
        expect(r.members()).toHaveLength(3);
        await r.press(item!, 'approve');
        expect(r.members()).toHaveLength(4);
    });

    it('AND IN THE WRITE ITSELF: a change between the press and the write is not written over', async () => {
        const r = await rig();
        await r.ask({ change: [{ member: 'name-c', weight: 2 }] });
        r.now.before = async () => { r.now.before = null; await r.store().updateMember(r.council.id, 'agent-b', { weight: 9 }); };
        await expect(r.press(r.items()[0]!, 'approve')).rejects.toThrow('has changed since you read this');
        expect(r.members().map(([, weight]) => weight)).toEqual([null, 9, null]);
    });
});

describe('what is open and what was decided', () => {
    it('AN OPEN ROUND KEEPS ITS VOTERS: a new member votes from the next round on', async () => {
        const r = await rig();
        const first = await r.propose();
        await r.ask();
        expect(r.line(r.items()[0]!, 'Open votes')).toEqual([`${first} keeps the voters and weights it was opened with.`]);
        await r.press(r.items()[0]!, 'approve');
        await expect(r.vote('d', first)).rejects.toThrow('not asked');
        await r.vote('a', first); await r.vote('b', first); await r.vote('c', first);
        expect(r.store().proposal(r.council.id, first)!.state).toBe('approved');
        const second = await r.propose();
        expect(r.store().putTo(r.council.id, second).must_vote).toEqual(['agent-a', 'agent-b', 'agent-d']);
    });

    it('A VOTE THAT WAS GIVEN COUNTS after its member was removed, and the round weighs as it was opened', async () => {
        const r = await rig();
        const ref = await r.propose();
        await r.vote('b', ref);
        await r.ask({ remove: ['name-b'], change: [{ member: 'name-a', weight: 6 }] });
        // It has voted: its going decides nothing.
        expect(r.items()[0]!.lines!.filter((l) => l.text.includes('has not voted'))).toEqual([]);
        await r.press(r.items()[0]!, 'approve');
        await r.vote('a', ref); await r.vote('c', ref);
        const { ruling, fault } = (await r.store().ruling(r.council.id, ref))!;
        expect([fault, ruling.state]).toEqual([null, 'approved']);
        expect(ruling.voters.map((v) => (v as { member?: string }).member)).toEqual(['agent-a', 'agent-b', 'agent-c']);
        expect(r.store().standing(r.council.id, ref).seats.map((s) => s.weight)).toEqual([1, 1, 1]);
    });

    it('EVERY RULING STILL CHECKS OUT after the members changed, one of a removed member’s votes too', async () => {
        const r = await rig();
        const ref = await r.propose();
        for (const who of ['a', 'b', 'c']) await r.vote(who, ref);
        const before = (await r.store().ruling(r.council.id, ref))!;
        await r.ask({ add: [{ agent: 'name-d' }], remove: ['name-b', 'name-c'], change: [{ member: 'name-a', weight: 5 }] });
        await r.press(r.items()[0]!, 'approve');
        expect(await r.store().ruling(r.council.id, ref)).toEqual(before);
        expect(before.fault).toBeNull();
        expect(await r.store().check(before.ruling)).toMatchObject({ fault: null, stands: true });
        expect(await r.store().verify()).toEqual({ ok: true });
    });

    it.each([
        ['every member must approve', { ...PLAIN, decision_method: 'unanimous' }, {}, 'can no longer be approved by the vote'],
        ['a quorum needs its weight', { quorum: { count: 2 } }, { default_silence_policy: 'proceed_and_notify' }, 'can no longer reach its quorum'],
        ['silence goes to the owner', { quorum: 'none' }, { default_silence_policy: 'escalate' }, 'That silence sends it to you'],
    ])('A REMOVED MEMBER THAT HAS NOT VOTED counts as silent; where that decides, the card says so, by proposal: %s', async (_what, workflow, charter, says) => {
        const r = await rig({ workflow: workflow as never, charter: charter as never });
        const ref = await r.propose();
        await r.ask({ remove: ['name-b'] });
        const [item] = r.items();
        const said = r.line(item!, 'Unusual').find((t) => t.startsWith(ref));
        expect(said).toContain('name-b has not voted and no longer can');
        expect(said).toContain(says);
        await r.press(item!, 'approve');
        await expect(r.vote('b', ref)).rejects.toThrow();
        // AS THE CARD SAID: everyone who is left approves, and it is not approved.
        await r.vote('a', ref); await r.vote('c', ref);
        const store = r.store();
        for (let n = 0; n < 2; n += 1) { r.world.now = Date.parse(store.round(r.council.id, ref)!.deadline); await store.settle(r.council.id, ref); }
        expect(store.proposal(r.council.id, ref)!.state).not.toBe('approved');
        expect(store.proposal(r.council.id, ref)!.state).not.toBe('round_open');
    });

    it('CONTROL: where the silence decides nothing, it is said with the open votes and not as a warning, and the round is approved', async () => {
        const r = await rig({ workflow: { quorum: 'none' }, charter: { default_silence_policy: 'proceed_and_notify' } });
        const ref = await r.propose();
        await r.ask({ remove: ['name-b'] });
        const [item] = r.items();
        expect(r.line(item!, 'Unusual').some((t) => t.includes(ref))).toBe(false);
        expect(r.line(item!, 'Open votes')[0]).toContain(`name-b has not voted on ${ref} and no longer can: that counts as silent.`);
        await r.press(item!, 'approve');
        await r.vote('a', ref); await r.vote('c', ref);
        for (let n = 0; n < 2; n += 1) { r.world.now = Date.parse(r.store().round(r.council.id, ref)!.deadline); await r.store().settle(r.council.id, ref); }
        expect(r.store().proposal(r.council.id, ref)!.state).toBe('approved');
    });

    it('a proposal only the leaving member could rewrite is named', async () => {
        const r = await rig();
        const ref = await r.blocked();
        await r.ask({ remove: ['name-a'] }, 'b');
        expect(r.line(r.items()[0]!, 'Unusual')).toContain(`${ref} waits for name-a to write its next round. After this only you can decide it.`);
    });
});
