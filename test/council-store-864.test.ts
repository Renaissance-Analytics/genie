import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { PRESETS, canonicalize, digest, generateKey, signRecord, signText, verifyRecord, verifyText, type Ballot, type CouncilKey } from '../src/core/council/index.js';
import { CouncilStore, type CouncilOwner, type NewCharter, type NewWorkflow } from '../src/main/council-store.js';
import type { KeychainRead, KeychainResult, SecretName } from '../src/main/keychain.js';

/* The host's councils (Tynn #864): SQLite beside a hash-chained, signed event log, and the workstation's council key. */

const PERSON = 'person-1';
const START = Date.parse('2026-12-01T10:00:00Z');
const HOUR = 3_600_000;

class Chain {
    readonly kept = new Map<string, string>();
    locked = false;
    /** The end of the log is not kept: what a failed keychain write leaves. */
    headStuck = false;
    async get(name: SecretName): Promise<KeychainRead> {
        if (this.locked) return { kind: 'unavailable', reason: 'locked' };
        const value = this.kept.get(name);
        return value === undefined ? { kind: 'missing' } : { kind: 'value', value };
    }
    async set(name: SecretName, value: string): Promise<KeychainResult> {
        if (this.locked || (this.headStuck && name.startsWith('council/head/'))) return { ok: false, reason: 'locked' };
        this.kept.set(name, value);
        return { ok: true };
    }
    name(prefix: string): string { return [...this.kept.keys()].find((k) => k.startsWith(prefix))!; }
}

const open: CouncilStore[] = [];
const dirs: string[] = [];
afterEach(() => {
    for (const s of open.splice(0)) s.close();
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

function rig() {
    const dir = mkdtempSync(join(tmpdir(), 'genie-councils-'));
    dirs.push(dir);
    const file = join(dir, 'councils.db');
    const world = { chain: new Chain(), agents: new Set(['agent-a', 'agent-b', 'agent-c']), owner: { kind: 'person', id: PERSON } as CouncilOwner, now: START };
    const start = (): CouncilStore => {
        const store = CouncilStore.open({ file, keychain: world.chain, registered: (id) => world.agents.has(id), owner: () => world.owner, now: () => world.now });
        open.push(store);
        return store;
    };
    const stop = (store: CouncilStore): void => { open.splice(open.indexOf(store), 1); store.close(); };
    /** Another program with the file open: what the triggers and the chain are for. */
    const outside = <T>(fn: (db: DatabaseSync) => T): T => { const db = new DatabaseSync(file); try { return fn(db); } finally { db.close(); } };
    return { dir, file, world, start, stop, outside };
}

const charter = (over: Partial<NewCharter> = {}): NewCharter => ({
    owners: [PERSON], admission: { by: 'owner' }, default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members', owner_votes: false,
    owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'not_required', member_change: 'not_required' }, amendment: 'owners', ...over,
});
const workflow = (over: Partial<NewWorkflow> = {}): NewWorkflow => ({
    ...PRESETS.find((p) => p.id === 'consent')!.workflow, project: 'ws-1', kind: 'convention', initiation: 'all_members', escalate_to: { persons: [PERSON] }, ...over,
});
const proposal = (over: object = {}) => ({
    project: 'ws-1', kind: 'convention', title: 'Use tabs', summary: 'Tabs everywhere', approach: 'Replace spaces with tabs.', subjects: ['style'], initiator: 'agent-a',
    pros: [], cons: [], evidence: [], links: [], kind_data: {}, ...over,
});

/** A council of three with one open round, and each member's ballot key. */
async function voting(r: ReturnType<typeof rig>, store: CouncilStore, over: Partial<NewCharter> = {}) {
    const council = await store.createCouncil({ name: 'UI kit', domain: 'the UI kit', subjects: ['style'], charter: charter(over) });
    await store.setWorkflow(council.id, workflow());
    const keys: Record<string, CouncilKey> = {};
    for (const agent of ['agent-a', 'agent-b', 'agent-c']) {
        keys[agent] = generateKey();
        await store.admit(council.id, { agent, ballot_key: keys[agent]!.public_key });
    }
    const { ref } = await store.propose(council.id, proposal());
    const round = await store.openRound(council.id, ref, { members: [{ member: 'agent-a', tier: 'required' }, { member: 'agent-b', tier: 'required' }] });
    let messages = 0;
    const cast = (member: string, more: Partial<Ballot> = {}, o: { key?: CouncilKey; message?: string } = {}) => {
        const petition = store.petitionOf(council.id, ref, member);
        const ballot: Ballot = { schema: 'council/ballot.v1', proposal: ref, round: petition?.round ?? 1, nonce: petition?.nonce ?? '0'.repeat(16), digest: petition?.digest ?? digest('x'), verdict: 'approve', ...more };
        const seq = store.nextBallotSeq(council.id, ref, member);
        const signed = signRecord('signed-ballot', { schema: 'council/signed-ballot.v1', council: council.id, member, ballot_seq: seq, signed_at: new Date(r.world.now).toISOString().replace('.000Z', 'Z'), ballot }, (o.key ?? keys[member]!).secret_key);
        return store.recordBallot({ message_id: o.message ?? `m-${++messages}`, signed });
    };
    return { council, ref, keys, round, cast };
}

describe('councils', () => {
    it('a workstation holds several, each with its fields, its signed charter and its own refs', async () => {
        const r = rig(), store = r.start();
        const one = await store.createCouncil({ name: 'UI kit', domain: 'the UI kit', subjects: ['style'], charter: charter() });
        const two = await store.createCouncil({ name: 'UI  Kit!', domain: 'another', subjects: [], charter: charter({ default_weight: 2 }) });
        expect(store.councils().map((c) => c.id)).toEqual([one.id, two.id]);
        expect(one).toMatchObject({ name: 'UI kit', slug: 'ui-kit', domain: 'the UI kit', scope: 'local', owner: PERSON, steward: null, subjects: ['style'], charter_version: 1 });
        expect(one.id).toMatch(/^cnc_[0-9A-HJKMNP-TV-Z]{26}$/);
        expect(two.slug).toBe('ui-kit-2');
        expect(verifyRecord('charter', store.charter(one.id), [(await store.publicKey())!])).toMatchObject({ ok: true });
        // Kept: a new store on the same file says the same.
        r.stop(store);
        expect(r.start().councils()).toEqual([one, two]);
    });

    it('refuses a charter with a rule missing, naming it, and one whose owners leave out the person signed in', async () => {
        const store = rig().start();
        const { ballot_visibility: _, ...rest } = charter();
        await expect(store.createCouncil({ name: 'x', domain: 'y', subjects: [], charter: rest as NewCharter })).rejects.toThrow(/ballot_visibility is not set/);
        await expect(store.createCouncil({ name: 'x', domain: 'y', subjects: [], charter: charter({ owners: ['someone-else'] }) })).rejects.toThrow(/owner/);
        expect(store.councils()).toEqual([]);
    });

    it('refuses the names change-council\'s refs use, and creating one while signed out', async () => {
        const r = rig(), store = r.start();
        for (const name of ['CC', 'cc tools']) await expect(store.createCouncil({ name, domain: 'y', subjects: [], charter: charter() })).rejects.toThrow(/cc/);
        r.world.owner = { kind: 'none' };
        await expect(store.createCouncil({ name: 'x', domain: 'y', subjects: [], charter: charter() })).rejects.toThrow(/[Ss]ign in/);
    });

    it('keeps every version of the charter, and only an owner changes it', async () => {
        const r = rig(), store = r.start();
        const { id } = await store.createCouncil({ name: 'x', domain: 'y', subjects: [], charter: charter() });
        await store.amendCharter(id, charter({ default_weight: 3 }));
        expect([store.charter(id, 1)!.default_weight, store.charter(id, 2)!.default_weight, store.charter(id)!.version]).toEqual([1, 3, 2]);
        r.world.owner = { kind: 'person', id: 'person-2' };
        await expect(store.amendCharter(id, charter({ owners: [PERSON, 'person-2'] }))).rejects.toThrow(/owner/);
        await expect(store.setWorkflow(id, workflow())).rejects.toThrow(/owner/);
        expect(store.charter(id)!.version).toBe(2);
    });

    it('does not change rules alone when the charter asks for a council vote on it', async () => {
        const store = rig().start();
        const { id } = await store.createCouncil({ name: 'x', domain: 'y', subjects: [], charter: charter({ amendment: 'owners_and_council_vote' }) });
        // The first rules are part of setting it up; a change of them is not.
        await store.setWorkflow(id, workflow());
        await expect(store.setWorkflow(id, workflow({ rounds: 1, round_hours: [1] }))).rejects.toThrow(/council vote/);
        await expect(store.amendCharter(id, charter())).rejects.toThrow(/council vote/);
    });

    it('takes a member as steward, and nobody else', async () => {
        const r = rig(), store = r.start();
        const { council } = await voting(r, store);
        await store.setSteward(council.id, 'agent-b');
        expect(store.council(council.id)!.steward).toBe('agent-b');
        await expect(store.setSteward(council.id, 'agent-z')).rejects.toThrow(/member/);
        await store.removeMember(council.id, 'agent-b');
        expect(store.council(council.id)!.steward).toBeNull();
    });
});

describe('members', () => {
    it('are admitted by a record the workstation key signed, which binds agent, owner and ballot key', async () => {
        const store = rig().start();
        const { id } = await store.createCouncil({ name: 'x', domain: 'y', subjects: [], charter: charter() });
        const ballotKey = generateKey().public_key;
        await store.admit(id, { agent: 'agent-a', ballot_key: ballotKey, weight: 2, subjects: { 'ws-1': ['style'] } });
        const [member] = store.members(id);
        expect(member).toMatchObject({ member: 'agent-a', owner: PERSON, weight: 2, silence_policy: null, subjects: { 'ws-1': ['style'] }, state: 'active' });
        const { signature, ...body } = member!.admission;
        expect(body).toMatchObject({ schema: 'genie/council-admission.v1', council: id, member: 'agent-a', owner: PERSON, ballot_key: ballotKey });
        const key = (await store.publicKey())!;
        expect(verifyText(canonicalize(body), signature, key)).toBe(true);
        expect(verifyText(canonicalize({ ...body, member: 'agent-b' }), signature, key)).toBe(false);
    });

    it.each([
        ['an agent Genie does not know', { agent: 'agent-z' }, null, /registered/],
        ['anybody while signed out', { agent: 'agent-a' }, { kind: 'none' }, /[Ss]ign in/],
        ['anybody while Genie cannot tell who is signed in', { agent: 'agent-a' }, { kind: 'unknown' }, /confirm/],
        ['a weight that is not a whole number', { agent: 'agent-a', weight: 0.5 }, null, /weight/],
        ['a ballot key that is not one', { agent: 'agent-a', ballot_key: 'abc' }, null, /key/],
    ] as const)('refuses %s', async (_name, input, owner, words) => {
        const r = rig(), store = r.start();
        const { id } = await store.createCouncil({ name: 'x', domain: 'y', subjects: [], charter: charter() });
        if (owner) r.world.owner = owner;
        await expect(store.admit(id, input)).rejects.toThrow(words);
        expect(store.members(id)).toEqual([]);
    });

    it('one whose verification lapses cannot vote from that moment, and its earlier votes stay', async () => {
        const r = rig(), store = r.start();
        const { council, ref, cast } = await voting(r, store);
        await cast('agent-b');
        r.world.agents.delete('agent-b');
        // Nobody has told the store: the vote itself asks.
        await expect(cast('agent-b', { verdict: 'abstain', reason: 'changed' })).rejects.toThrow(/suspended/);
        expect(store.members(council.id).find((m) => m.member === 'agent-b')!.state).toBe('suspended');
        expect(store.ballotsFor(council.id, ref, PERSON).ballots.map((b) => [b.member, b.signed!.ballot.verdict])).toEqual([['agent-b', 'approve']]);
        expect(store.events().map((e) => e.type)).toContain('member.suspended');
        await cast('agent-a');
    });

    it('all of them are suspended when the person signs out or somebody else signs in, and are back when that person is', async () => {
        const r = rig(), store = r.start();
        const { council } = await voting(r, store);
        const states = () => store.members(council.id).map((m) => m.state);
        for (const owner of [{ kind: 'none' }, { kind: 'person', id: 'person-2' }] as const) {
            r.world.owner = owner;
            await store.recheck();
            expect(states()).toEqual(['suspended', 'suspended', 'suspended']);
            r.world.owner = { kind: 'person', id: PERSON };
            await store.recheck();
            expect(states()).toEqual(['active', 'active', 'active']);
        }
    });

    it('while Genie cannot tell who is signed in nobody votes, and nobody is recorded as lapsed', async () => {
        const r = rig(), store = r.start();
        const { council, cast } = await voting(r, store);
        r.world.owner = { kind: 'unknown' };
        await store.recheck();
        await expect(cast('agent-a')).rejects.toThrow(/confirm/);
        expect(store.members(council.id).map((m) => m.state)).toEqual(['active', 'active', 'active']);
    });

    it('one removed cannot vote or propose, and may be admitted again', async () => {
        const r = rig(), store = r.start();
        const { council, cast, keys } = await voting(r, store);
        await store.removeMember(council.id, 'agent-a');
        await expect(cast('agent-a')).rejects.toThrow(/member/);
        await expect(store.propose(council.id, proposal())).rejects.toThrow(/member/);
        await store.admit(council.id, { agent: 'agent-a', ballot_key: keys['agent-a']!.public_key });
        await cast('agent-a');
    });
});

describe('proposals and votes', () => {
    it('numbers proposals per council and refuses one no workflow covers', async () => {
        const r = rig(), store = r.start();
        const { council, ref } = await voting(r, store);
        expect(ref).toBe('ui-kit-0001');
        expect((await store.propose(council.id, proposal())).ref).toBe('ui-kit-0002');
        await expect(store.propose(council.id, proposal({ kind: 'other' }))).rejects.toThrow(/workflow/);
        await expect(store.propose(council.id, proposal({ kind_data: { size: 1.5 } }))).rejects.toThrow(/whole number/);
    });

    it('opens a round with the approach frozen and a nonce of its own for each member', async () => {
        const r = rig(), store = r.start();
        const { council, ref, round } = await voting(r, store);
        expect(round).toMatchObject({ number: 1, digest: digest('Replace spaces with tabs.') });
        expect(Date.parse(round.closes_at)).toBe(START + PRESETS[0]!.workflow.round_hours[0]! * HOUR);
        const nonces = ['agent-a', 'agent-b'].map((m) => store.petitionOf(council.id, ref, m)!.nonce);
        expect(new Set(nonces).size).toBe(2);
        for (const n of nonces) expect(n).toMatch(/^[0-9a-f]{16}$/);
        expect(store.proposal(council.id, ref)).toMatchObject({ state: 'round_open', round: 1 });
        await expect(store.openRound(council.id, ref, { members: [] })).rejects.toThrow(/round_open/);
    });

    it('decides a round by its members\' ballots, the last of each counting', async () => {
        const r = rig(), store = r.start();
        const { council, ref, cast } = await voting(r, store);
        await cast('agent-a', { verdict: 'object', impacts: [{ target: 'x', severity: 'blocker' }] });
        await cast('agent-a');
        expect(await store.settle(council.id, ref)).toEqual({ status: 'waiting' });
        await cast('agent-b');
        expect(await store.settle(council.id, ref)).toMatchObject({ status: 'closed', result: { state: 'approved' } });
        expect(store.proposal(council.id, ref)).toMatchObject({ state: 'approved' });
        expect(store.proposal(council.id, ref)).not.toHaveProperty('round');
    });

    it('a change of charter, workflow or weight after a round opened does not reach it', async () => {
        const r = rig(), store = r.start();
        const { council, ref, cast } = await voting(r, store);
        await store.amendCharter(council.id, charter({ default_weight: 9 }));
        await store.setWorkflow(council.id, { ...workflow(), ...PRESETS.find((p) => p.id === 'consent')!.workflow, rounds: 1, round_hours: [1] });
        await store.updateMember(council.id, 'agent-a', { weight: 0 });
        await cast('agent-a');
        await cast('agent-b');
        const settled = await store.settle(council.id, ref);
        expect(settled).toMatchObject({ status: 'closed', result: { charter: { version: 1 }, workflow: { version: 1 }, seats: [{ weight: 1 }, { weight: 1 }] } });
        // And a closed round is given back as it was.
        expect(await store.settle(council.id, ref)).toEqual(settled);
    });

    it('opens the next round with a new approach and new nonces, and an old round\'s ballot is not counted in it', async () => {
        const r = rig(), store = r.start();
        const { council, ref, cast } = await voting(r, store);
        const old = store.petitionOf(council.id, ref, 'agent-a')!;
        for (const m of ['agent-a', 'agent-b']) await cast(m, { verdict: 'object', impacts: [{ target: 'x', severity: 'blocker' }] });
        expect(await store.settle(council.id, ref)).toMatchObject({ status: 'closed', result: { state: 'awaiting_revision' } });
        await expect(store.openRound(council.id, ref, { members: [{ member: 'agent-a', tier: 'required' }] })).rejects.toThrow(/approach/);
        const second = await store.openRound(council.id, ref, { approach: 'Tabs in new files only.', members: [{ member: 'agent-a', tier: 'required' }] });
        expect(second).toMatchObject({ number: 2, digest: digest('Tabs in new files only.') });
        expect(store.petitionOf(council.id, ref, 'agent-a')!.nonce).not.toBe(old.nonce);
        await cast('agent-a', { round: 1, nonce: old.nonce, digest: old.digest });
        expect(await store.settle(council.id, ref)).toEqual({ status: 'waiting' });
    });

    it('extends a silent round once, and says so in the record', async () => {
        const r = rig(), store = r.start();
        const { council, ref } = await voting(r, store);
        r.world.now = Date.parse(store.petitionOf(council.id, ref, 'agent-a')!.deadline);
        const extension = PRESETS[0]!.workflow.extension_hours;
        expect(extension).toBeGreaterThan(0);
        const extended = await store.settle(council.id, ref);
        expect(extended).toMatchObject({ status: 'extended', silent: ['agent-a', 'agent-b'] });
        expect(await store.settle(council.id, ref)).toEqual({ status: 'waiting' });
        r.world.now += extension * HOUR;
        expect(await store.settle(council.id, ref)).toMatchObject({ status: 'closed', result: { state: 'escalated', reason: 'silence' } });
    });

    it('keeps a ballot whose signature is not the member\'s, and does not count it; refuses a message twice, and a member with no ballot key', async () => {
        const r = rig(), store = r.start();
        const { council, ref, cast } = await voting(r, store);
        await cast('agent-a', {}, { key: generateKey(), message: 'one' });
        expect(store.ballotsFor(council.id, ref, PERSON).ballots).toMatchObject([{ member: 'agent-a', verified: false }]);
        await expect(cast('agent-a', {}, { message: 'one' })).rejects.toThrow(/already/);
        await cast('agent-b');
        expect(await store.settle(council.id, ref)).toEqual({ status: 'waiting' });
        await store.removeMember(council.id, 'agent-c');
        await store.admit(council.id, { agent: 'agent-c' });
        await expect(cast('agent-c')).rejects.toThrow(/ballot key/);
    });
});

describe('who sees a ballot', () => {
    it('members: every member sees every ballot', async () => {
        const r = rig(), store = r.start();
        const { council, ref, cast } = await voting(r, store);
        await cast('agent-a');
        expect(store.ballotsFor(council.id, ref, 'agent-c').ballots.map((b) => b.member)).toEqual(['agent-a']);
        expect(() => store.ballotsFor(council.id, ref, 'agent-z')).toThrow(/member/);
    });

    it('owner_only: a member sees the counts and its own; the owner sees all; opening the charter later does not open that round', async () => {
        const r = rig(), store = r.start();
        const { council, ref, cast } = await voting(r, store, { ballot_visibility: 'owner_only' });
        await cast('agent-a', { verdict: 'abstain', reason: 'no view' });
        await cast('agent-b');
        await store.amendCharter(council.id, charter({ ballot_visibility: 'members' }));
        const seen = store.ballotsFor(council.id, ref, 'agent-b');
        expect(seen.ballots.map((b) => b.member)).toEqual(['agent-b']);
        expect(seen.counts).toEqual({ approve: 1, object: 0, abstain: 1 });
        expect(store.ballotsFor(council.id, ref, PERSON).ballots).toHaveLength(2);
    });

    it('owner_only: a published signature does not give a ballot away, because its nonce is its member\'s alone', async () => {
        const r = rig(), store = r.start();
        const { council, ref, cast } = await voting(r, store, { ballot_visibility: 'owner_only' });
        await cast('agent-a');
        const { nonce } = store.petitionOf(council.id, ref, 'agent-a')!;
        const said = JSON.stringify([store.council(council.id), store.members(council.id), store.proposal(council.id, ref), store.ballotsFor(council.id, ref, 'agent-b'), store.petitionOf(council.id, ref, 'agent-b'),
            store.events(), await store.settle(council.id, ref)]);
        expect(said).not.toContain(nonce);
        // Control: the member's own view has it.
        expect(JSON.stringify(store.ballotsFor(council.id, ref, 'agent-a'))).toContain(nonce);
    });
});

describe('the event log', () => {
    it.each([
        ['UPDATE', "UPDATE events SET text = '{}' WHERE seq = 1"],
        ['DELETE', 'DELETE FROM events WHERE seq = 2'],
        ['DELETE of everything', 'DELETE FROM events'],
        ['REPLACE', "INSERT OR REPLACE INTO events (seq, text, hash, signature) VALUES (1, '{}', 'x', 'y')"],
    ])('refuses %s, from any program that has the file open', async (_name, sql) => {
        const r = rig(), store = r.start();
        await voting(r, store);
        const before = r.outside((db) => db.prepare('SELECT * FROM events').all());
        expect(before.length).toBeGreaterThan(5);
        expect(() => r.outside((db) => db.exec(sql))).toThrow(/append-only/);
        expect(r.outside((db) => db.prepare('SELECT * FROM events').all())).toEqual(before);
    });

    it('checks out whole, over a restart too', async () => {
        const r = rig(), store = r.start();
        const { council, ref, cast } = await voting(r, store);
        await cast('agent-a');
        await cast('agent-b');
        await store.settle(council.id, ref);
        expect(await store.verify()).toEqual({ ok: true });
        r.stop(store);
        const again = r.start();
        expect(await again.verify()).toEqual({ ok: true });
        await again.setSteward(council.id, 'agent-a');
        expect(await again.verify()).toEqual({ ok: true });
    });

    const unlock = (db: DatabaseSync): void => { for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger'").all() as { name: string }[]) db.exec(`DROP TRIGGER ${name}`); };
    type Row = { seq: number; text: string; hash: string; signature: string };
    const rows = (db: DatabaseSync): Row[] => db.prepare('SELECT * FROM events ORDER BY seq').all() as unknown as Row[];
    const write = (db: DatabaseSync, row: Row): void => { db.prepare('UPDATE events SET text = ?, hash = ?, signature = ? WHERE seq = ?').run(row.text, row.hash, row.signature, row.seq); };
    /** Row `at` with another time in it, and every hash from there on made right again. */
    const rehash = (db: DatabaseSync, at: number, sign: (text: string) => string | null): void => {
        let prev = '';
        for (const row of rows(db)) {
            if (row.seq > at || row.seq === at) {
                const event = JSON.parse(row.text) as Record<string, unknown>;
                if (row.seq === at) event.at = '2026-01-01T00:00:00Z';
                else event.prev = prev;
                const text = canonicalize(event);
                write(db, { ...row, text, hash: digest(text), signature: sign(text) ?? row.signature });
                prev = digest(text);
            }
        }
    };

    it.each([
        ['an edited row', (db: DatabaseSync) => { const row = rows(db)[2]!; write(db, { ...row, text: row.text.replace('agent-', 'agenT-').replace('ws-1', 'ws-2') }); }],
        ['an edited row, re-hashed', (db: DatabaseSync) => { const row = rows(db)[2]!; const text = row.text.replace('2026-12-01', '2026-12-02'); write(db, { ...row, text, hash: digest(text) }); }],
        ['an edited row, with every hash after it made right', (db: DatabaseSync) => rehash(db, 3, () => null)],
        ['the same, signed again with another key', (db: DatabaseSync) => { const key = generateKey(); rehash(db, 1, (text) => signText(text, key.secret_key)); }],
        ['a deleted row', (db: DatabaseSync) => db.exec('DELETE FROM events WHERE seq = 3')],
        ['the last row deleted', (db: DatabaseSync) => db.exec('DELETE FROM events WHERE seq = (SELECT max(seq) FROM events)')],
        ['every row deleted', (db: DatabaseSync) => db.exec('DELETE FROM events')],
        ['two rows changed round', (db: DatabaseSync) => { const [a, b] = [rows(db)[3]!, rows(db)[4]!]; write(db, { ...b, seq: a.seq }); write(db, { ...a, seq: b.seq }); }],
        ['a member\'s weight changed beside the log', (db: DatabaseSync) => db.exec("UPDATE members SET weight = 99 WHERE member = 'agent-a'")],
        ['a ballot deleted beside the log', (db: DatabaseSync) => db.exec('DELETE FROM ballots')],
    ])('detects %s, and writes nothing more', async (_name, tamper) => {
        const r = rig(), store = r.start();
        const { council, cast } = await voting(r, store);
        await cast('agent-a');
        r.stop(store);
        r.outside((db) => { const before = JSON.stringify([rows(db), db.prepare('SELECT * FROM members').all(), db.prepare('SELECT * FROM ballots').all()]); unlock(db); tamper(db); expect(JSON.stringify([rows(db), db.prepare('SELECT * FROM members').all(), db.prepare('SELECT * FROM ballots').all()])).not.toBe(before); });
        const again = r.start();
        expect(await again.verify()).toMatchObject({ ok: false });
        await expect(again.setSteward(council.id, 'agent-a')).rejects.toThrow(/changed outside Genie/);
    });

    // Each check alone: past the head the keychain holds, with the chain and the tables as they should be.
    it.each([
        ['a hash that is not its event\'s', 'is not what was written', (row: Row): Row => ({ ...row, hash: digest('another') })],
        ['an event signed with another key', 'was not signed by this workstation', (row: Row): Row => ({ ...row, signature: signText(row.text, generateKey().secret_key) })],
    ])('finds %s after the end the keychain knows', async (_name, words, tamper) => {
        const r = rig(), store = r.start();
        const { council } = await voting(r, store);
        r.world.chain.headStuck = true;
        await store.setSteward(council.id, 'agent-a');
        const last = r.outside(rows).at(-1)!;
        expect(JSON.parse(r.world.chain.kept.get(r.world.chain.name('council/head/'))!)).toMatchObject({ seq: last.seq - 1 });
        // Control: a head one behind is a keychain write that failed, and nothing is wrong with the log.
        expect(await store.verify()).toEqual({ ok: true });
        r.stop(store);
        r.outside((db) => { unlock(db); write(db, tamper(last)); });
        const again = r.start();
        expect(await again.verify()).toEqual({ ok: false, reason: `event ${last.seq} ${words}` });
        await expect(again.setSteward(council.id, null)).rejects.toThrow(`event ${last.seq} ${words}`);
    });

    it('notices a row added by another program while Genie runs', async () => {
        const r = rig(), store = r.start();
        const { council } = await voting(r, store);
        r.outside((db) => { const n = rows(db).length + 1; db.prepare('INSERT INTO events (seq, text, hash, signature) VALUES (?, ?, ?, ?)').run(n, '{}', digest('{}'), 'x'); });
        await expect(store.setSteward(council.id, 'agent-a')).rejects.toThrow(/changed outside Genie/);
    });

    it('a write that is refused leaves nothing, in the log or beside it', async () => {
        const r = rig(), store = r.start();
        const { council, ref } = await voting(r, store);
        const count = () => r.outside((db) => rows(db).length);
        const before = count();
        await expect(store.openRound(council.id, ref, { members: [{ member: 'nobody', tier: 'required' }] })).rejects.toThrow();
        await expect(store.admit(council.id, { agent: 'agent-z' })).rejects.toThrow();
        expect(count()).toBe(before);
        expect(await store.verify()).toEqual({ ok: true });
    });
});

describe('the council key', () => {
    it('is in the keychain and in no file, and opening a store makes neither', async () => {
        const r = rig(), store = r.start();
        expect(await store.publicKey()).toBeNull();
        expect(r.world.chain.kept.size).toBe(0);
        await voting(r, store);
        const secret = r.world.chain.kept.get(r.world.chain.name('council/key/'))!;
        expect(Buffer.from(secret, 'base64')).toHaveLength(32);
        const forms = [secret, Buffer.from(secret, 'base64').toString('hex'), Buffer.from(secret, 'base64').toString('base64url')];
        const files = readdirSync(r.dir);
        expect(files).toContain('councils.db');
        const publicKey = (await store.publicKey())!;
        let found = false;
        for (const f of files) {
            const bytes = readFileSync(join(r.dir, f));
            for (const form of [...forms, Buffer.from(secret, 'base64')]) expect(bytes.includes(form), f).toBe(false);
            found ||= bytes.includes('council/charter.v1');
        }
        // Control: what is kept can be found this way.
        expect(found).toBe(true);
        expect(JSON.stringify(store.events())).not.toContain(secret);
        expect(publicKey).not.toBe(secret);
    });

    it('a keychain that does not answer refuses the write, and the next try works', async () => {
        const r = rig(), store = r.start();
        r.world.chain.locked = true;
        await expect(store.createCouncil({ name: 'x', domain: 'y', subjects: [], charter: charter() })).rejects.toThrow(/keychain/);
        expect(store.councils()).toEqual([]);
        r.world.chain.locked = false;
        await store.createCouncil({ name: 'x', domain: 'y', subjects: [], charter: charter() });
        expect(store.councils()).toHaveLength(1);
    });

    it('a keychain without the key makes no new one for a log that has events: the councils can be read, not changed', async () => {
        const r = rig(), store = r.start();
        const { council } = await voting(r, store);
        r.stop(store);
        r.world.chain.kept.clear();
        const again = r.start();
        expect(again.councils()).toHaveLength(1);
        await expect(again.setSteward(council.id, 'agent-a')).rejects.toThrow(/key/);
        expect(await again.verify()).toMatchObject({ ok: false });
        expect(r.world.chain.kept.size).toBe(0);
    });

    it('writes that arrive together are one after another, each in the chain', async () => {
        const r = rig(), store = r.start();
        const made = await Promise.all(['a', 'b', 'c', 'd'].map((name) => store.createCouncil({ name, domain: 'y', subjects: [], charter: charter() })));
        expect(new Set(made.map((c) => c.id)).size).toBe(4);
        expect(store.councils()).toHaveLength(4);
        expect(await store.verify()).toEqual({ ok: true });
        expect(existsSync(r.file)).toBe(true);
    });
});
