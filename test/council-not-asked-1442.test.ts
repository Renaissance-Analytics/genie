import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { PRESETS } from '../src/core/council/index.js';
import { notAskedWords, type Unasked } from '../src/core/council-unasked.js';
import type { DeckItem } from '../src/core/deck.js';
import { CouncilNotices, councilMailer } from '../src/main/council-notices.js';
import type { CouncilOwner, NewWorkflow } from '../src/main/council-store.js';
import { HostCouncils } from '../src/main/host-councils.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { runtimeDir } from '../src/main/paths.js';
import type { KeychainRead, KeychainResult, SecretName } from '../src/main/keychain.js';
import { caller, charter, councilPageRig, endCouncilRigs, PERSON, PROPOSAL } from './helpers/council-page-rig.js';
import { rmHomeSync } from './helpers/mail.js';

/**
 * NOT ASKED YET IS NOT SILENT (Tynn #1442). A member whose agent could not be started, since too many ran, never saw the
 * request, and counted as silent: silence can approve. Now that is a state of its own, its time to answer starts when it was
 * really asked, and what could not be asked by the deadline is the owner's to decide.
 */
const START = Date.parse('2026-12-01T10:00:00Z');
const HOUR = 3_600_000, MINUTE = 60_000;

const running: { stop(): void }[] = [];
const dirs: string[] = [];
afterEach(async () => {
    await endCouncilRigs();
    for (const r of running.splice(0)) r.stop();
    for (const d of dirs.splice(0)) rmHomeSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const preset = (id: 'consent' | 'majority' | 'unanimous'): NewWorkflow => ({ ...PRESETS.find((p) => p.id === id)!.workflow, project: 'ui', kind: 'convention', initiation: 'all_members', escalate_to: { persons: [PERSON], agents: [] } }) as NewWorkflow;

/**
 * Six members who must all vote, over the real store, desk and inbox. `places`: how many agents may run at once. One that is
 * started takes its mail at once, unless it is `deaf`.
 */
async function rig(over: { workflow?: NewWorkflow; policy?: 'escalate' | 'proceed_and_notify'; places?: number } = {}) {
    const home = mkdtempSync(join(tmpdir(), 'genie-council-asked-'));
    dirs.push(home);
    const names = ['a', 'b', 'c', 'd', 'e', 'f'], kept = new Map<string, string>();
    const world = {
        now: START, places: over.places ?? 99, up: new Set(['agent-a']), started: [] as string[], deaf: new Set<string>(), asleep: new Set<string>(), safe: false, logs: [] as string[], /** Ends one that voted, for whoever waits. */ free: null as null | ((id: string) => Promise<boolean>), refuse: new Set<string>(),
        agents: new Map(names.map((n) => [`agent-${n}`, { name: `name-${n}`, workspaceId: `ws-${n}` }])),
    };
    const owner = (): CouncilOwner => ({ kind: 'person', id: PERSON });
    const keychain = {
        get: async (name: SecretName): Promise<KeychainRead> => (kept.has(name) ? { kind: 'value', value: kept.get(name)! } : { kind: 'missing' }),
        set: async (name: SecretName, value: string): Promise<KeychainResult> => { kept.set(name, value); return { ok: true }; },
        delete: async (name: SecretName): Promise<KeychainResult> => { kept.delete(name); return { ok: true }; },
    };
    const inbox = await InboxStore.open(home, () => new Date(world.now).toISOString());
    const why = (id: string): Unasked | null => (world.up.has(id) ? null : world.asleep.has(id) ? 'asleep' : world.safe ? 'safe_mode' : world.up.size >= world.places ? 'places' : null);
    const take = async (id: string): Promise<void> => { if (!world.deaf.has(id)) await inbox.receive({ participant: id as never, limit: 50 }); };
    const start = async (id: string): Promise<boolean> => { if (world.up.has(id) || why(id) !== null || world.refuse.delete(id)) return false; world.up.add(id); world.started.push(id); await take(id); return true; };
    const open = () => {
        const councils = new HostCouncils({ home, keychain, registered: (id) => world.agents.has(id), owner, now: () => world.now, log: (line) => { world.logs.push(line); }, env: async () => [] });
        const send = councilMailer(inbox, (id) => world.agents.get(id)?.workspaceId ?? '', (id) => id);
        const notices = new CouncilNotices({
            store: () => councils.existing(), owner, agent: (id) => world.agents.get(id) ?? null, env: async () => [],
            // As the mail wake does: what lands starts its agent once, if it may, and reaches one that runs.
            send: async (mail) => { const had = inbox.keptAs(mail.key) !== null; await send(mail); if (!had) { if (world.up.has(mail.to)) await take(mail.to); else await start(mail.to); } },
            remove: async () => {}, log: (line) => { world.logs.push(line); },
            now: () => world.now, asking: { receipt: (key) => inbox.keptAs(key), why, start, free: async (id) => (world.free ? world.free(id) : false) },
        });
        councils.looks = (id, ref) => notices.look(id, ref);
        const me = { councils, notices, stop: () => { notices.stop(); councils.close(); } };
        running.push(me);
        return me;
    };
    let genie = open();
    const store = () => genie.councils.store();
    const council = await store().createCouncil({ name: 'UI kit', domain: 'the UI kit', subjects: ['style'], charter: charter({ default_silence_policy: over.policy ?? 'escalate' }) });
    await store().setWorkflow(council.id, over.workflow ?? preset('consent'));
    for (const n of names) await genie.councils.desk.admit(council.id, { agent: `agent-${n}`, subjects: { ui: ['style'] } });
    const as = (n: string) => ({ agent: `agent-${n}`, workspaceId: `ws-${n}` });
    const pass = async (after = 0): Promise<void> => { world.now += after; await genie.notices.tick(); };
    return {
        home, world, inbox, council, store, pass,
        propose: async () => { const { ref } = await genie.councils.forAgents.propose(as('a'), council.id, PROPOSAL as never); await pass(); return ref; },
        vote: async (n: string, ref: string, more: object = {}) => {
            const { number: round, digest } = store().round(council.id, ref)!;
            await genie.councils.forAgents.vote(as(n), ref, { round, digest, verdict: 'approve', ...more } as never);
        },
        state: (ref: string) => store().proposal(council.id, ref)!.state,
        reason: (ref: string) => store().standing(council.id, ref).reason,
        waits: (ref: string) => Object.fromEntries(store().standing(council.id, ref).seats.flatMap((s) => (s.waits ? [[s.member.slice(-1), s.waits]] : []))),
        deadline: (ref: string) => store().round(council.id, ref)!.deadline,
        items: () => genie.notices.items(),
        mail: (event: string) => inbox.snapshot().messages.map((m) => ({ to: m.to as string, body: JSON.parse(m.text) as Record<string, any> })).filter((m) => m.body.event === event),
        restart: () => { genie.stop(); genie = open(); },
        close: (n: string) => { world.up.delete(`agent-${n}`); },
        verify: () => store().verify(),
        /** The councils' own file, read or changed while no Genie has it open. */
        file: <T>(run: (db: DatabaseSync) => T): T => { genie.stop(); const db = new DatabaseSync(join(runtimeDir(home), 'councils.db')); try { return run(db); } finally { db.close(); genie = open(); } },
    };
}
type Kept = { type: string; body: Record<string, any> };
const events = (db: DatabaseSync): Kept[] => (db.prepare('SELECT text FROM events ORDER BY seq').all() as { text: string }[]).map((r) => JSON.parse(r.text) as Kept);
/** Every event Genie 2 beta.70 can read: with any other in the log it stops all councils of the computer. */
const KNOWN_TO_BETA_70 = ['council.created', 'council.steward', 'charter.set', 'workflow.set', 'member.admitted', 'member.updated', 'member.suspended', 'member.restored', 'member.removed', 'proposal.created', 'proposal.awaiting_owner',
    'proposal.withdrawn', 'ruling.recorded', 'proposal.decided', 'owner.noted', 'round.opened', 'round.extended', 'round.closed', 'ballot.recorded'];

const text = (item: DeckItem): string => [item.title, ...(item.lines ?? []).map((l) => `${l.label ?? ''}: ${l.text}`), item.why ?? ''].join('\n');

describe('a member that was never asked', () => {
    it('is not silent: no reminder, no extra time in its name, and the owner decides at the deadline and is told why', async () => {
        const r = await rig({ places: 3 });
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c']) await r.vote(n, ref);
        await r.pass(2 * MINUTE);
        expect(r.waits(ref)).toEqual({ d: 'places', e: 'places', f: 'places' });
        await r.pass(72 * HOUR - 2 * MINUTE - 1000);
        expect(r.state(ref)).toBe('round_open');
        await r.pass(1000);
        expect(r.state(ref)).toBe('escalated');
        expect(r.reason(ref)).toBe('not_asked');
        expect(r.mail('vote_missing')).toEqual([]);
        const said = '3 members could not be asked: too many agents were running.';
        expect(text(r.items()[0]!)).toContain(said);
        expect(text(r.items()[0]!)).not.toMatch(/did not, also not|Silent:/);
        const told = r.mail('escalated').find((m) => m.to === 'agent-a')!;
        expect(told.body.because).toBe('3 members could not be asked: too many agents were running');
        expect(await r.verify()).toEqual({ ok: true });
    });

    it('CANNOT BE PASSED OVER: with "it goes on without that member" the majority that voted does not approve it (CONTROL: with those asked and silent, it does)', async () => {
        for (const places of [4, 99]) {
            const r = await rig({ workflow: preset('majority'), policy: 'proceed_and_notify', places });
            const ref = await r.propose();
            for (const n of ['a', 'b', 'c', 'd']) await r.vote(n, ref);
            await r.pass(2 * MINUTE);
            await r.pass(72 * HOUR);
            expect([places, r.state(ref), r.reason(ref)]).toEqual(places === 4 ? [4, 'escalated', 'not_asked'] : [99, 'approved', 'approved']);
        }
    });

    it('nor under consent with that policy and no quorum', async () => {
        const r = await rig({ policy: 'proceed_and_notify', places: 1 });
        const ref = await r.propose();
        await r.vote('a', ref);
        await r.pass(2 * MINUTE);
        await r.pass(100 * HOUR);
        expect([r.state(ref), r.reason(ref)]).toEqual(['escalated', 'not_asked']);
    });

    it('a Genie that was off over the deadline finds it out before it closes the round', async () => {
        const r = await rig({ policy: 'proceed_and_notify', places: 1 });
        const ref = await r.propose();
        await r.vote('a', ref);
        r.restart();
        await r.pass(100 * HOUR);
        expect([r.state(ref), r.reason(ref)]).toEqual(['escalated', 'not_asked']);
    });

    it('whose session runs and never takes the request is not asked either, and that is said', async () => {
        const r = await rig();
        r.world.deaf.add('agent-f');
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c', 'd', 'e']) await r.vote(n, ref);
        await r.pass(2 * MINUTE);
        await r.pass(72 * HOUR);
        expect(r.reason(ref)).toBe('not_asked');
        expect(text(r.items()[0]!)).toContain('1 member could not be asked: its session did not take the request.');
    });

    it('an objection that stops it is still for whoever started it to answer', async () => {
        const r = await rig({ places: 2, workflow: { ...preset('consent'), rounds: 2, round_hours: [72, 48] } as NewWorkflow });
        const ref = await r.propose();
        await r.vote('b', ref, { verdict: 'object', impacts: [{ target: 'app', severity: 'blocker' }], reason: 'It breaks the diff.' });
        await r.pass(2 * MINUTE);
        await r.pass(72 * HOUR);
        expect([r.state(ref), r.reason(ref)]).toEqual(['awaiting_revision', 'blocking_objections']);
    });

    it('one that votes counts, whatever Genie thought of its mail', async () => {
        const r = await rig({ places: 5 });
        const ref = await r.propose();
        await r.pass(2 * MINUTE);
        expect(r.waits(ref)).toEqual({ f: 'places' });
        for (const n of ['a', 'b', 'c', 'd', 'e', 'f']) await r.vote(n, ref);
        await r.pass(MINUTE);
        expect(r.state(ref)).toBe('approved');
        expect(await r.verify()).toEqual({ ok: true });
    });
});

describe('members who wait for a free place', () => {
    it('are started one after another as places come free, and each once', async () => {
        const r = await rig({ places: 2 });
        const ref = await r.propose();
        expect(r.world.started).toEqual(['agent-b']);
        await r.pass(2 * MINUTE);
        for (let i = 0; i < 20; i += 1) await r.pass(30_000);
        expect(r.world.started).toEqual(['agent-b']);
        r.close('b');
        await r.pass(30_000);
        expect(r.world.started).toEqual(['agent-b', 'agent-c']);
        await r.pass(30_000);
        expect(r.world.started).toEqual(['agent-b', 'agent-c']);
        r.world.places = 4;
        await r.pass(30_000);
        expect(r.world.started).toEqual(['agent-b', 'agent-c', 'agent-d', 'agent-e']);
        await r.pass(30_000);
        expect(r.waits(ref)).toEqual({ f: 'places' });
    });

    it('NO LOOP: one that was started and still did not take it is not started again', async () => {
        const r = await rig({ places: 1 });
        const ref = await r.propose();
        await r.pass(2 * MINUTE);
        r.world.deaf.add('agent-b');
        r.world.places = 2;
        await r.pass(30_000);
        expect(r.world.started).toEqual(['agent-b']);
        r.close('b');
        for (let i = 0; i < 10; i += 1) { await r.pass(30_000); for (const n of ['c', 'd', 'e', 'f']) r.close(n); }
        expect(r.world.started.filter((id) => id === 'agent-b')).toHaveLength(1);
        expect(r.waits(ref)).toMatchObject({ b: 'not_taken' });
    });

    it('get the place of one that was started only for its vote and has voted, until all of them voted', async () => {
        const r = await rig({ places: 2 }), asked: string[] = [], voted = new Set<string>();
        r.world.free = async (id) => { asked.push(id); const done = [...r.world.up].find((u) => u !== 'agent-a' && voted.has(u)); if (!done) return false; r.world.up.delete(done); return true; };
        const ref = await r.propose();
        const vote = async (n: string) => { await r.vote(n, ref); voted.add(`agent-${n}`); };
        await vote('a');
        await r.pass(30_000);
        expect(asked).toEqual([]);
        await r.pass(MINUTE);
        expect(r.world.started).toEqual(['agent-b']);
        for (const n of ['b', 'c', 'd', 'e', 'f']) {
            expect(r.world.started.at(-1)).toBe(`agent-${n}`);
            await vote(n);
            await r.pass(30_000);
        }
        expect(r.world.started).toEqual(['agent-b', 'agent-c', 'agent-d', 'agent-e', 'agent-f']);
        expect(r.state(ref)).toBe('approved');
        expect(await r.verify()).toEqual({ ok: true });
    });

    it('and one whose place was taken in that moment waits for the next, and is not called one that did not take it', async () => {
        const r = await rig({ places: 1 });
        const ref = await r.propose();
        await r.pass(2 * MINUTE);
        // A place comes free, and the start finds it taken again.
        r.world.free = async () => { r.world.places = 2; r.world.refuse.add('agent-b'); r.world.free = null; return true; };
        const take = r.world.refuse.delete.bind(r.world.refuse);
        r.world.refuse.delete = (id) => { const had = take(id); if (had) r.world.places = 1; return had; };
        await r.pass(30_000);
        expect(r.waits(ref)).toMatchObject({ b: 'places' });
        expect(r.world.started).toEqual([]);
        r.world.places = 2;
        await r.pass(30_000);
        expect(r.world.started).toEqual(['agent-b']);
    });

    it('its time to answer starts when it was really asked', async () => {
        const r = await rig({ places: 5 });
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c', 'd', 'e']) await r.vote(n, ref);
        await r.pass(2 * MINUTE);
        expect(r.deadline(ref)).toBe('2026-12-04T10:00:00Z');
        await r.pass(70 * HOUR);
        r.world.places = 6;
        await r.pass(MINUTE);
        await r.pass(MINUTE);
        expect(r.waits(ref)).toEqual({});
        const asked = START + 70 * HOUR + 3 * MINUTE;
        expect(Date.parse(r.deadline(ref))).toBe(asked + 72 * HOUR);
        r.world.now = START + 73 * HOUR;
        await r.pass();
        expect(r.state(ref)).toBe('round_open');
        r.world.now = asked + 71 * HOUR;
        await r.vote('f', ref);
        await r.pass();
        expect(r.state(ref)).toBe('approved');
        expect((await r.store().ruling(r.council.id, ref))!.fault).toBeNull();
        expect(await r.verify()).toEqual({ ok: true });
    });

    it('and once asked it can be silent like any other', async () => {
        const r = await rig({ places: 5 });
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c', 'd', 'e']) await r.vote(n, ref);
        await r.pass(2 * MINUTE);
        r.world.places = 6;
        await r.pass(MINUTE);
        await r.pass(MINUTE);
        await r.pass(73 * HOUR);
        expect(r.mail('vote_missing').map((m) => m.to)).toEqual(['agent-f']);
        await r.pass(25 * HOUR);
        expect([r.state(ref), r.reason(ref)]).toEqual(['escalated', 'silence']);
    });

    it('and is reminded once its own time is up, also where the first end passed long before', async () => {
        const r = await rig({ places: 5 });
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c', 'd', 'e']) await r.vote(n, ref);
        await r.pass(2 * MINUTE);
        await r.pass(70 * HOUR);
        r.world.places = 6;
        await r.pass(MINUTE);
        await r.pass(MINUTE);
        const until = Date.parse(r.deadline(ref));
        r.world.now = START + 73 * HOUR;
        await r.pass();
        expect([r.state(ref), r.mail('vote_missing')]).toEqual(['round_open', []]);
        r.world.now = until + MINUTE;
        await r.pass();
        expect([r.state(ref), r.mail('vote_missing').map((m) => m.to)]).toEqual(['round_open', ['agent-f']]);
        await r.pass(25 * HOUR);
        expect([r.state(ref), r.reason(ref)]).toEqual(['escalated', 'silence']);
    });

    it('one asked late does not hold off for ever those who still cannot be asked', async () => {
        const r = await rig({ places: 4 });
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c', 'd']) await r.vote(n, ref);
        await r.pass(2 * MINUTE);
        await r.pass(70 * HOUR);
        r.world.places = 5;
        await r.pass(MINUTE);
        await r.pass(MINUTE);
        expect(r.waits(ref)).toEqual({ f: 'places' });
        r.world.now = START + 72 * HOUR;
        await r.pass();
        expect([r.state(ref), r.reason(ref)]).toEqual(['escalated', 'not_asked']);
    });

    it('who is asked within a minute changes no deadline and writes nothing more', async () => {
        const r = await rig();
        const ref = await r.propose();
        const before = r.store().told();
        for (let i = 0; i < 6; i += 1) await r.pass(30_000);
        expect(r.store().told()).toBe(before);
        expect(r.deadline(ref)).toBe('2026-12-04T10:00:00Z');
    });
});

describe('what is kept of who was not asked', () => {
    it('AN OLDER GENIE CAN READ IT: no event it does not know, and the round as it was opened', async () => {
        const r = await rig({ places: 4 });
        const ref = await r.propose();
        await r.pass(2 * MINUTE);
        await r.pass(70 * HOUR);
        r.world.places = 5;
        await r.pass(MINUTE);
        await r.pass(MINUTE);
        expect(r.waits(ref)).toEqual({ f: 'places' });
        await r.pass(2 * HOUR);
        expect(r.reason(ref)).toBe('not_asked');
        const { types, round } = r.file((db) => ({ types: events(db).map((e) => e.type), round: db.prepare('SELECT opened_at, closes_at, result FROM rounds').get() as { opened_at: string; closes_at: string; result: string } }));
        expect(types.filter((t) => !KNOWN_TO_BETA_70.includes(t))).toEqual([]);
        expect(Date.parse(round.closes_at) - Date.parse(round.opened_at)).toBe(72 * HOUR);
        // Its page and its mail have words for this one, and none for `not_asked`.
        expect(JSON.parse(round.result)).toMatchObject({ state: 'escalated', reason: 'no_quorum' });
        expect([r.reason(ref), await r.verify()]).toEqual(['not_asked', { ok: true }]);
    });

    it('THE SIGNED END OF THE ROUND says who was not asked and why, who was asked late and until when it could answer, and when it really closed', async () => {
        const r = await rig({ places: 4 });
        const ref = await r.propose();
        await r.pass(2 * MINUTE);
        await r.pass(70 * HOUR);
        r.world.places = 5;
        await r.pass(MINUTE);
        await r.pass(MINUTE);
        await r.pass(2 * HOUR);
        const { body } = r.file((db) => events(db).find((e) => e.type === 'round.closed')!), asked = START + 70 * HOUR + 3 * MINUTE;
        const at = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');
        expect(body.asked).toEqual({
            reason: 'not_asked', ask_by: at(START + 72 * HOUR), closes_at: at(asked + 72 * HOUR), late: [{ member: 'agent-e', at: at(asked), until: at(asked + 72 * HOUR) }], not_asked: [{ member: 'agent-f', because: 'places' }],
        });
        expect(body.result.closed_at).toBe(at(START + 72 * HOUR + 4 * MINUTE));
        expect(r.waits(ref)).toEqual({ f: 'places' });
    });

    it('a round everybody was asked about in time says nothing more than it did (CONTROL)', async () => {
        const r = await rig();
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c', 'd', 'e', 'f']) await r.vote(n, ref);
        await r.pass();
        expect(Object.keys(r.file((db) => events(db).find((e) => e.type === 'round.closed')!).body).sort()).toEqual(['number', 'ref', 'result']);
    });

    it('ended while one that only watches had not voted: its end is signed too, since an older Genie waits for that one', async () => {
        const r = await rig({ workflow: { ...preset('consent'), needs: 'vote', asks: 'subject', others: 'nothing', delivery: 'at_once', closes: 'deadline', tells: 'each_vote' } as NewWorkflow });
        await r.store().updateMember(r.council.id, 'agent-f', { subjects: {}, watches: { ui: ['style'] } });
        const ref = await r.propose();
        await r.pass(MINUTE);
        for (const n of ['a', 'b', 'c', 'd', 'e']) await r.vote(n, ref);
        await r.pass();
        expect(r.state(ref)).toBe('approved');
        const all = r.file((db) => events(db)), closed = all.findIndex((e) => e.type === 'round.closed'), moved = all.slice(0, closed).find((e) => e.type === 'round.extended')!;
        expect(moved.body).toMatchObject({ moved: true, silent: [] });
        expect(Date.parse(moved.body.until) - Date.parse(all[closed]!.body.result.closed_at)).toBe(1000);
        expect(r.mail('vote_missing')).toEqual([]);
    });

    it('a look before the end starts nobody and writes nothing: whoever only votes or reads does not wait for that', async () => {
        const r = await rig({ places: 5 });
        const ref = await r.propose(), started = [...r.world.started];
        r.world.now += 2 * MINUTE;
        r.world.places = 6;
        await r.vote('a', ref);
        expect([r.world.started, r.waits(ref)]).toEqual([started, {}]);
        await r.pass();
        expect(r.world.started).toEqual([...started, 'agent-f']);
    });

    it('LOST after the vote of one asked late, while another has not voted: the time it had is found again and applies', async () => {
        const r = await rig({ places: 5 });
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c', 'd']) await r.vote(n, ref);
        await r.pass(2 * MINUTE);
        await r.pass(70 * HOUR);
        r.world.places = 6;
        await r.pass(MINUTE);
        await r.pass(MINUTE);
        const until = r.deadline(ref);
        await r.vote('f', ref);
        r.file((db) => { db.exec('DELETE FROM asking'); });
        r.world.now = START + 72 * HOUR + MINUTE;
        await r.pass();
        expect([r.state(ref), r.deadline(ref), r.mail('vote_missing')]).toEqual(['round_open', until, []]);
    });

    it('LOST, as after an older Genie: who waits is found again in the inbox, and nobody is taken for silent', async () => {
        const r = await rig({ policy: 'proceed_and_notify', places: 5, workflow: preset('majority') });
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c', 'd']) await r.vote(n, ref);
        await r.pass(2 * MINUTE);
        expect(r.waits(ref)).toEqual({ f: 'places' });
        expect(r.file((db) => db.prepare('DELETE FROM asking').run().changes)).toBe(1);
        expect(r.waits(ref)).toEqual({});
        r.world.now = START + 72 * HOUR;
        // Closed by whoever comes first after its end, here a member that votes too late: Genie looks before it is closed.
        await expect(r.vote('e', ref)).rejects.toThrow('is escalated, so there is nothing to vote on');
        expect([r.state(ref), r.reason(ref), r.waits(ref)]).toEqual(['escalated', 'not_asked', { f: 'places' }]);
        expect(await r.verify()).toEqual({ ok: true });
    });

    it.each(['before the first end', 'after it', 'after its vote'])('LOST %s: the time of one that was asked late is found again too, and its vote in that time counts', async (when) => {
        const r = await rig({ places: 5 }), lose = () => { r.file((db) => { db.exec('DELETE FROM asking'); }); };
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c', 'd', 'e']) await r.vote(n, ref);
        await r.pass(2 * MINUTE);
        await r.pass(70 * HOUR);
        r.world.places = 6;
        await r.pass(MINUTE);
        await r.pass(MINUTE);
        const until = r.deadline(ref);
        expect(until).toBe('2026-12-07T08:03:00Z');
        if (when === 'before the first end') lose();
        r.world.now = START + 72 * HOUR + MINUTE;
        await r.pass();
        expect([r.state(ref), r.deadline(ref)]).toEqual(['round_open', until]);
        if (when === 'after it') lose();
        // The end that really applies is signed as soon as the first one has passed, in an event an older Genie follows too.
        expect(r.file((db) => events(db).filter((e) => e.type === 'round.extended').map((e) => [e.body.until, e.body.silent]))).toEqual([[until, []]]);
        expect(r.mail('vote_missing')).toEqual([]);
        r.world.now = START + 100 * HOUR;
        await r.vote('f', ref);
        if (when === 'after its vote') lose();
        await r.pass();
        expect([r.state(ref), (await r.store().ruling(r.council.id, ref))?.fault]).toEqual(['approved', null]);
        expect(await r.verify()).toEqual({ ok: true });
    });
});

describe('a workspace that sleeps', () => {
    it('is not woken for a vote, is called asleep, and follows what the council says of silence', async () => {
        for (const policy of ['escalate', 'proceed_and_notify'] as const) {
            const r = await rig({ policy });
            r.world.asleep.add('agent-f');
            const ref = await r.propose();
            for (const n of ['a', 'b', 'c', 'd', 'e']) await r.vote(n, ref);
            await r.pass(2 * MINUTE);
            expect(r.waits(ref)).toEqual({ f: 'asleep' });
            await r.pass(72 * HOUR);
            await r.pass(25 * HOUR);
            expect(r.world.started).not.toContain('agent-f');
            expect([policy, r.state(ref), r.reason(ref)]).toEqual(policy === 'escalate' ? [policy, 'escalated', 'silence'] : [policy, 'approved', 'approved']);
            expect((await r.verify())).toEqual({ ok: true });
        }
    });
});

describe('the words', () => {
    it('say how many and why, each reason once', () => {
        expect(notAskedWords(['places'])).toBe('1 member could not be asked: too many agents were running.');
        expect(notAskedWords(['places', 'safe_mode', 'places'])).toBe('2 members could not be asked: too many agents were running. 1 member could not be asked: Genie was in safe mode.');
        expect(notAskedWords([])).toBe('');
    });
});

describe('the page', () => {
    it('says beside each member why it was asked', async () => {
        const r = await councilPageRig(), ref = await r.propose();
        expect((await r.see(ref)).votes.map((v) => [v.member.id, v.because])).toEqual([['agent-a', 'depends on style'], ['agent-b', 'depends on style'], ['agent-c', 'watches style']]);
    });

    it('shows who was not asked yet and why, and after the deadline that they never were', async () => {
        const r = await councilPageRig();
        const ref = await r.propose();
        await r.vote('a', ref);
        await r.store().noteAsking(r.council.id, ref, [{ member: 'agent-b', because: 'places' }]);
        const row = async (n: string) => (await r.see(ref)).votes.find((v) => v.member.id === `agent-${n}`)!;
        expect((await row('b')).waits).toEqual({ label: 'Not asked yet', why: 'Too many agents are running. It is asked when a place is free.' });
        expect((await row('a')).waits).toBeUndefined();
        r.world.now += 72 * HOUR;
        await r.store().settle(r.council.id, ref);
        const v = await r.see(ref);
        expect(v.state).toBe('escalated');
        expect(v.because).toBe('1 member could not be asked: too many agents were running.');
        expect(v.can).toEqual(['approve', 'reject']);
        expect((await row('b')).waits).toEqual({ label: 'Could not be asked', why: 'Too many agents were running.' });
    });

    it('with votes for the owner only, another reader is not told who waits', async () => {
        const r = await councilPageRig({ charter: { ballot_visibility: 'owner_only' } });
        const ref = await r.propose();
        await r.store().noteAsking(r.council.id, ref, [{ member: 'agent-b', because: 'places' }]);
        expect((await r.see(ref)).votes.some((v) => v.waits !== undefined)).toBe(true);
        const seen = await r.see(ref, caller({ isOwner: false, workspaceId: 'ui' }));
        expect(seen.hidden).toBe(true);
        expect(seen.votes.every((v) => v.waits === undefined)).toBe(true);
    });
});
