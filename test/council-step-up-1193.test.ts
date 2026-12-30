import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canonicalize, digest, validateRecord } from '../src/core/council/index.js';
import { councilActionOf, type CouncilAnswer, type CouncilCard } from '../src/core/council-page.js';
import { CAP_ELEVATION_PROMPT, CAP_IDENTITY_PROMPT, ELEVATION_EVENT, type ElevationPromptEvent } from '../src/core/elevation.js';
import { remoteOffer } from '../src/core/protocol-version.js';
import { Baton, PairingPins } from '../src/core/remote.js';
import { inMemoryPair, type PreAuth, type ServerConnection } from '../src/core/remote-protocol.js';
import { councilsOwnAnswers } from '../src/main/council-page.js';
import type { NewCharter, OwnerAsk } from '../src/main/council-store.js';
import { ElevationBroker } from '../src/main/elevation-broker.js';
import { buildHostApi } from '../src/main/host-api.js';
import { OwnerTries, passwordCheck } from '../src/main/owner-check.js';
import type { OwnerCheck } from '../src/main/owner-proof.js';
import { hostRemoteApi } from '../src/main/remote-access-host.js';
import { DeviceStore } from '../src/main/remote-devices.js';
import { RemoteHost } from '../src/main/remote-host.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { HERE, NEVER, PASSES, PROPOSAL, READS, caller, councilPageRig, endCouncilRigs, switchOn } from './helpers/council-page-rig.js';
import { allowEveryPairing } from './support/allow-every-pairing.js';
import { protocolContractDeps } from './support/protocol-contract-deps.js';

/** A SECOND CHECK OF WHO THE OWNER IS (Tynn #1193, spec #499 §2.6): which decisions wait for one, and that nothing else passes for it. */
afterEach(endCouncilRigs);

type Step = NewCharter['owner_step_up'];
type Rig = Awaited<ReturnType<typeof councilPageRig>>;
type Asked = Parameters<OwnerCheck['ask']>[0];
const step = (...on: (keyof Step)[]): Step => ({ ...NEVER, ...Object.fromEntries(on.map((k) => [k, 'required'])) });
const EVERY = step('override', 'revoke', 'rules_change', 'member_change');
const ONE_ROUND = { rounds: 1, round_hours: [72] };

/** The person at the machine: what they are asked, whether they confirm, and what this machine can do. */
function person() {
    const p = { asked: [] as Asked[], confirms: true, cannot: null as string | null, meanwhile: async (): Promise<void> => {} };
    const check: OwnerCheck = { cannot: async () => p.cannot, ask: async (a) => { p.asked.push(a); await p.meanwhile(); return p.confirms ? PASSES.ask(a) : null; } };
    return Object.assign(p, { check });
}
async function rig(on: Step, workflow: object = ONE_ROUND) {
    const p = person();
    return { p, r: await councilPageRig({ workflow, charter: { owner_step_up: on }, check: p.check }) };
}
const card = async (r: Rig, who = caller()): Promise<CouncilCard> => (await r.page.overview(who)).councils[0]!;
const rulesOf = (r: Rig) => { const { schema: _s, protocol: _p, council: _c, version: _v, key_id: _k, signature: _g, ...rules } = r.store().charter(r.council.id)!; return rules; };
/** The bodies of the signed log's events, as another program reads them. */
function logged(r: Rig): { type: string; body: Record<string, any> }[] {
    const db = new DatabaseSync(join(r.home, 'runtime', 'councils.db'), { readOnly: true });
    try { return (db.prepare('SELECT text FROM events ORDER BY seq').all() as { text: string }[]).map((e) => JSON.parse(e.text) as { type: string; body: Record<string, any> }); } finally { db.close(); }
}

/** Every change that can ask for a check: which rule asks, the press, and the event it makes. */
const CHANGES: readonly (readonly [name: string, on: keyof Step, press: (r: Rig) => Promise<unknown>, event: string, action: string])[] = [
    ['Approve', 'override', async (r) => r.decision('approve', await r.blocked()), 'proposal.decided', 'approve'],
    ['Reject', 'override', async (r) => r.decision('reject', await r.blocked()), 'proposal.decided', 'reject'],
    ['Revoke', 'revoke', async (r) => { const ref = await r.propose(); for (const n of ['a', 'b', 'c']) await r.vote(n, ref); return r.decision('revoke', ref); }, 'proposal.decided', 'revoke'],
    ['its own rules', 'rules_change', async (r) => ({ kind: 'set-charter', council: r.council.id, version: (await card(r)).settings.version, charter: { default_weight: 4, default_silence_policy: 'escalate', ballot_visibility: 'members' } }), 'charter.set', 'set_charter'],
    ['how a kind is decided', 'rules_change', async (r) => { const [w] = (await card(r)).settings.workflows; return { kind: 'set-workflow', council: r.council.id, version: w!.version, workflow: { ...w!.rules, extension_hours: 5 } }; }, 'workflow.set', 'set_workflow'],
    ['a new kind', 'rules_change', async (r) => ({ kind: 'set-workflow', council: r.council.id, version: 0, workflow: { ...(await card(r)).settings.workflows[0]!.rules, kind: 'other' } }), 'workflow.set', 'set_workflow'],
    ['a new member', 'member_change', async (r) => ({ kind: 'add-member', council: r.council.id, member: 'agent-d' }), 'member.admitted', 'add_member'],
    ['one member less', 'member_change', async (r) => ({ kind: 'remove-member', council: r.council.id, member: 'agent-c' }), 'member.removed', 'remove_member'],
    ['a member’s weight', 'member_change', async (r) => ({ kind: 'set-weight', council: r.council.id, member: 'agent-a', was: 1, weight: 9 }), 'member.updated', 'update_member'],
    ['the steward', 'member_change', async (r) => ({ kind: 'set-steward', council: r.council.id, member: 'agent-a' }), 'council.steward', 'set_steward'],
];

describe('what the charter asks a second check for', () => {
    it.each(CHANGES)('%s: refused without one, and goes through with one', async (_name, on, press, event, action) => {
        const { p, r } = await rig(step(on));
        const what = await press(r);
        const before = r.store().events().length;
        p.confirms = false;
        expect(await r.act(what)).toMatchObject({ ok: false, reason: expect.stringContaining('not confirmed') });
        expect(r.store().events()).toHaveLength(before);
        p.confirms = true;
        expect(await r.act(what)).toEqual({ ok: true });
        expect(p.asked).toHaveLength(2);
        expect(p.asked[1]).toMatchObject({ act: { action, council: r.council.id }, by: { origin: 'local-window' }, says: expect.stringContaining('UI kit') });
        // What was checked is kept in the signed log, beside what was done.
        const last = logged(r).filter((e) => e.type === event || (event === 'proposal.decided' && e.type === 'ruling.recorded')).at(-1)!;
        expect(last.body.check).toMatchObject({ schema: 'genie/owner-check.v1', act: p.asked[1]!.act, method: 'test' });
        expect(await r.store().verify()).toEqual({ ok: true });
    });

    it.each(CHANGES)('%s: nobody is asked while its own rule does not say so', async (_name, on, press) => {
        const { p, r } = await rig({ ...EVERY, [on]: 'not_required' });
        expect(await r.act(await press(r))).toEqual({ ok: true });
        expect(p.asked).toEqual([]);
    });

    const DECISIONS = CHANGES.filter(([name]) => ['Approve', 'Reject', 'Revoke'].includes(name));
    it.each(DECISIONS)('%s: a reason with a value of a member’s env is refused before anybody is asked (#1199)', async (_name, on, press) => {
        const { p, r } = await rig(step(on));
        const what = (await press(r)) as object, value = ['plain', 'words', 'of', 'an', 'env'].join('-');
        const before = r.store().events().length;
        r.world.env = async (workspace) => (workspace === 'ws-b' ? [['API_KEY', value]] : []);
        const refused = await r.act({ ...what, reason: `Use ${value} for it.` });
        expect(refused).toMatchObject({ ok: false, reason: expect.stringContaining('API_KEY in the env of name-b’s workspace') });
        expect(JSON.stringify(refused)).not.toContain(value);
        expect(p.asked).toEqual([]);
        expect(r.store().events()).toHaveLength(before);
        expect(await r.act(what)).toEqual({ ok: true });
        expect(p.asked).toHaveLength(1);
    });

    it.each(DECISIONS)('%s: a refused reason uses up no proof; the same press without it uses one (#1199)', async (_name, on, press) => {
        const { r } = await rig(step(on));
        const what = (await press(r)) as object, value = ['plain', 'words', 'of', 'an', 'env'].join('-');
        const spent = vi.spyOn(r.councils.proofs, 'spend');
        r.world.env = async (workspace) => (workspace === 'ws-b' ? [['API_KEY', value]] : []);
        expect(await r.act({ ...what, reason: `Use ${value} for it.` })).toMatchObject({ ok: false });
        expect(spent).not.toHaveBeenCalled();
        expect(await r.act(what)).toEqual({ ok: true });
        expect(spent).toHaveBeenCalledTimes(1);
    });

    /** What the person reads, as one text. */
    const read = (a: Asked | undefined) => (a?.shows ?? []).map((l) => `${l.label}: ${l.text}`).join('\n');
    it.each(DECISIONS)('%s: THE PERSON READS WHAT THEY CONFIRM, the proposal as it is kept and their own reason, not digests', async (name, on, press) => {
        const { p, r } = await rig(step(on));
        expect(await r.act({ ...((await press(r)) as object), reason: 'The viewer is fixed first.' })).toEqual({ ok: true });
        const said = read(p.asked[0]);
        for (const words of ['name-a', PROPOSAL.title, PROPOSAL.summary, PROPOSAL.approach, ...PROPOSAL.pros, ...PROPOSAL.cons, 'convention in ui: style', 'Your reason: The viewer is fixed first.']) expect(said, words).toContain(words);
        expect(said).not.toContain('sha256:');
        // Over an objection: that too, by who made it.
        if (name === 'Approve') for (const words of ['name-b', 'blocker', 'breaks the diff', 'The diff tool cannot read tabs.']) expect(said, words).toContain(words);
    });

    it('APPROVING WITHOUT A VOTE: the same, and what is said when no reason is given', async () => {
        const { p, r } = await rig(NEVER, { ...ONE_ROUND, initiation: 'owner_gate' });
        expect(await r.act(await r.decision('approve', await r.propose({ kind_data: { file: 'tabs.ts' } }), { reason: '' }))).toEqual({ ok: true });
        for (const words of [PROPOSAL.title, PROPOSAL.approach, 'tabs.ts', 'with no reason given']) expect(read(p.asked[0]), words).toContain(words);
    });

    it('a change of the rules names each rule that changes, from what to what, and no other', async () => {
        const { p, r } = await rig(EVERY);
        const [charter, workflow] = [CHANGES.find(([, , , event]) => event === 'charter.set')!, CHANGES.find(([name]) => name === 'how a kind is decided')!];
        expect(await r.act(await charter[2](r))).toEqual({ ok: true });
        expect(read(p.asked[0])).toMatch(/^Weight: 1, .* → 4, [^\n]*$/);
        expect(await r.act(await workflow[2](r))).toEqual({ ok: true });
        expect(read(p.asked[1])).toMatch(/^Kind: convention in ui\nTime to vote: .* → .*5 h more[^\n]*$/);
    });

    it('WHAT IS NOT SHOWN ON THE PAGE is not in the question either: the reason is said, and never the words', async () => {
        const { p, r } = await rig(step('revoke'));
        const ref = await r.propose();
        for (const n of ['a', 'b', 'c']) await r.vote(n, ref);
        r.world.env = async (workspace) => (workspace === 'ws-a' ? [['API_KEY', PROPOSAL.approach]] : []);
        expect(await r.act(await r.decision('revoke', ref, { reason: 'It broke.' }))).toEqual({ ok: true });
        expect(read(p.asked[0])).toContain('Not shown: it holds what looks like');
        expect(read(p.asked[0])).not.toContain(PROPOSAL.approach);
    });

    it('a proposal that changed between the reading and the question is not asked about', async () => {
        const { p, r } = await rig(step('override'));
        const ref = await r.blocked(), action = await r.decision('approve', ref), store = r.store(), real = store.proposal.bind(store);
        let calls = 0;
        vi.spyOn(store, 'proposal').mockImplementation((council, name) => { const now = real(council, name); calls += 1; return calls > 1 && now ? { ...now, approach: 'Something else.' } : now; });
        expect(await r.act(action)).toMatchObject({ ok: false, reason: expect.stringContaining('has changed') });
        expect(calls).toBeGreaterThan(1);
        expect(p.asked).toEqual([]);
    });

    it('starting a vote, and rejecting what was never voted on, ask for none', async () => {
        const { p, r } = await rig(EVERY, { ...ONE_ROUND, initiation: 'owner_gate' });
        expect(await r.act(await r.decision('start', await r.propose()))).toEqual({ ok: true });
        expect(await r.act(await r.decision('reject', await r.propose()))).toEqual({ ok: true });
        expect(p.asked).toEqual([]);
    });

    it('WHAT A MEMBER ASKED FOR is not the way round it: the Deck checks nobody, so the change is refused there and nothing is written', async () => {
        const change = { request: 'req-1', by: 'agent-a', add: [], remove: ['agent-c'], change: [] };
        const { p, r } = await rig(step('member_change'));
        await expect(r.store().changeMembers(r.council.id, change, () => true)).rejects.toThrow(/second check.*on the council’s page/);
        expect(r.store().members(r.council.id).find((m) => m.member === 'agent-c')!.state).not.toBe('removed');
        expect(p.asked).toEqual([]);
        // CONTROL: where the charter asks for none, it is done.
        const free = (await rig(step('override'))).r;
        await free.store().changeMembers(free.council.id, change, () => true);
        expect(free.store().members(free.council.id).find((m) => m.member === 'agent-c')!.state).toBe('removed');
    });

    it('THE STORE ITSELF refuses each without a proof, whoever calls it', async () => {
        const { r } = await rig(EVERY);
        const ref = await r.blocked(), id = r.council.id, s = r.store(), { escalate_to, after } = s.workflow(id, 'ui', 'convention')!;
        const rules = { ...(await card(r)).settings.workflows[0]!.rules, escalate_to, after };
        const before = s.events().length, keys = [...r.kept.keys()].sort();
        for (const run of [
            () => s.decide(id, ref, { decision: 'approve', acknowledged: [2], reason: 'x' }), () => s.decide(id, ref, { decision: 'reject', acknowledged: [], reason: 'x' }), () => s.amendCharter(id, { ...rulesOf(r), default_weight: 4 }), () => s.setWorkflow(id, rules),
            () => r.councils.desk.admit(id, { agent: 'agent-d' }), () => r.councils.desk.remove(id, 'agent-a'), () => s.updateMember(id, 'agent-a', { weight: 9 }), () => s.setSteward(id, 'agent-a'),
        ]) await expect(run()).rejects.toThrow('second check');
        expect(s.events()).toHaveLength(before);
        // The key of a member that was not admitted is not left behind, and one that was not removed is still there.
        expect([...r.kept.keys()].sort()).toEqual(keys);
    });
});

describe('the ruling', () => {
    it.each([['approve', 'approved'], ['reject', 'rejected']] as const)('of a checked %s holds the hash of what was checked', async (kind, state) => {
        const { r } = await rig(step('override'));
        const ref = await r.blocked();
        await r.act(await r.decision(kind, ref));
        const { ruling, fault } = (await r.store().ruling(r.council.id, ref))!;
        expect(fault).toBeNull();
        expect(ruling).toMatchObject({ state, override: { decision: kind, step_up_evidence_hash: digest(canonicalize(logged(r).at(-1)!.body.check)) } });
    });

    it('of a checked revoke does too; without a check it says nothing of one, as before', async () => {
        for (const on of [EVERY, NEVER]) {
            const { r } = await rig(on);
            const ref = await r.propose();
            for (const n of ['a', 'b', 'c']) await r.vote(n, ref);
            expect(await r.act(await r.decision('revoke', ref, { reason: 'It broke.' }))).toEqual({ ok: true });
            const { ruling, fault } = (await r.store().ruling(r.council.id, ref))!;
            expect(fault).toBeNull();
            expect(validateRecord('ruling', ruling)).toEqual([]);
            if (on === NEVER) expect(ruling.override).toBeNull();
            else expect(ruling.override).toMatchObject({ decision: 'revoke', reason_digest: digest('It broke.'), acknowledged: [], step_up_evidence_hash: digest(canonicalize(logged(r).at(-1)!.body.check)) });
        }
    });
});

describe('a proof is for one thing', () => {
    const proofFor = async (r: Rig, ask: OwnerAsk) => r.councils.proofs.prove(r.store().toCheck(r.council.id, ask)!, HERE, 'x', READS);

    it('ONE FOR ONE PROPOSAL APPROVES NO OTHER, nor is it for another decision, reason or objection; and it works once', async () => {
        const { r } = await rig(step('override', 'member_change'));
        const [one, two] = [await r.blocked(), await r.blocked()], id = r.council.id, s = r.store();
        const ids = Object.fromEntries([one, two].map((ref) => [ref, s.standing(id, ref).blocking]));
        const proof = async () => proofFor(r, { action: 'approve', ref: one, reason: 'x', acknowledged: ids[one]! });
        await expect(s.decide(id, two, { decision: 'approve', acknowledged: ids[two]!, reason: 'x', proof: await proof() })).rejects.toThrow('not what is decided');
        await expect(s.decide(id, one, { decision: 'reject', acknowledged: [], reason: 'x', proof: await proof() })).rejects.toThrow('not what is decided');
        await expect(s.decide(id, one, { decision: 'approve', acknowledged: ids[one]!, reason: 'y', proof: await proof() })).rejects.toThrow('not what is decided');
        await expect(s.removeMember(id, 'agent-a', await proof())).rejects.toThrow('not what is decided');
        // Rejecting names no objection, so nothing but the proposal itself tells these two apart.
        const no = await proofFor(r, { action: 'reject', ref: one, reason: 'x', acknowledged: [] });
        await expect(s.decide(id, two, { decision: 'reject', acknowledged: [], reason: 'x', proof: no })).rejects.toThrow('not what is decided');
        const good = await proof();
        await s.decide(id, one, { decision: 'approve', acknowledged: ids[one]!, reason: 'x', proof: good });
        await expect(s.decide(id, two, { decision: 'approve', acknowledged: ids[two]!, reason: 'x', proof: good })).rejects.toThrow('used already');
        expect([s.proposal(id, one)!.state, s.proposal(id, two)!.state]).toEqual(['approved', 'escalated']);
    });

    it('one for other rules, another member, weight or steward is not for these', async () => {
        const { r } = await rig(step('rules_change', 'member_change'));
        const id = r.council.id, s = r.store(), rules = rulesOf(r), { schema: _s, version: _v, key_id: _k, signature: _g, ...flow } = s.workflow(id, 'ui', 'convention')!;
        const no = async (run: Promise<unknown>) => expect(run).rejects.toThrow('not what is decided');
        await no(s.amendCharter(id, { ...rules, default_weight: 5 }, undefined, await proofFor(r, { action: 'set_charter', rules: { ...rules, default_weight: 4 } })));
        await no(s.setWorkflow(id, { ...flow, extension_hours: 9 }, undefined, { proof: await proofFor(r, { action: 'set_workflow', rules: { ...flow, extension_hours: 8 } }) }));
        await no(s.admit(id, { agent: 'agent-d', weight: 100 }, undefined, await proofFor(r, { action: 'add_member', member: { agent: 'agent-d' } })));
        await no(s.updateMember(id, 'agent-a', { weight: 9 }, undefined, await proofFor(r, { action: 'update_member', member: 'agent-a', change: { weight: 2 } })));
        await no(s.updateMember(id, 'agent-b', { weight: 9 }, undefined, await proofFor(r, { action: 'update_member', member: 'agent-a', change: { weight: 9 } })));
        await no(s.setSteward(id, 'agent-b', await proofFor(r, { action: 'set_steward', member: 'agent-a' })));
        await no(s.removeMember(id, 'agent-b', await proofFor(r, { action: 'remove_member', member: 'agent-a' })));
    });

    it('WHAT CHANGED WHILE THE PERSON WAS ASKED is refused, and so is a proof that is over five minutes old', async () => {
        const { p, r } = await rig(step('member_change'));
        const id = r.council.id;
        // Another window gave every member another weight in between, which asks for no check here.
        p.meanwhile = async () => { await r.store().amendCharter(id, { ...rulesOf(r), default_weight: 7 }); };
        expect(await r.act({ kind: 'set-weight', council: id, member: 'agent-a', was: 1, weight: 9 })).toMatchObject({ ok: false, reason: expect.stringContaining('changed') });
        expect(r.store().members(id)[0]!.weight).toBeNull();
        p.meanwhile = async () => {};
        const proof = await proofFor(r, { action: 'remove_member', member: 'agent-c' });
        r.world.now += 5 * 60_000 + 1;
        await expect(r.store().removeMember(id, 'agent-c', proof)).rejects.toThrow('five minutes');
        // One who is not signed in to Tynn any more.
        p.meanwhile = async () => { r.world.owner = { kind: 'person', id: 'person-2' }; };
        expect(await r.act({ kind: 'remove-member', council: id, member: 'agent-c' })).toMatchObject({ ok: false });
        expect(r.store().members(id).find((m) => m.member === 'agent-c')!.state).not.toBe('removed');
    });

    it('nobody is asked about what is refused anyway', async () => {
        const { p, r } = await rig(EVERY);
        const ref = await r.blocked(), id = r.council.id, version = r.store().charter(id)!.version;
        for (const action of [
            { kind: 'set-charter', council: id, version: version - 1, charter: { default_weight: 4, default_silence_policy: 'escalate', ballot_visibility: 'members' } }, { kind: 'set-weight', council: id, member: 'agent-a', was: 5, weight: 9 },
            { kind: 'set-workflow', council: id, version: 7, workflow: (await card(r)).settings.workflows[0]!.rules }, { kind: 'add-member', council: id, member: 'agent-a' }, { kind: 'add-member', council: id, member: 'agent-x' }, { kind: 'remove-member', council: id, member: 'agent-d' }, { kind: 'set-steward', council: id, member: 'agent-d' },
            await r.decision('approve', ref, { acknowledged: [] }), await r.decision('reject', ref, { shown: { round: 2, digest: 'sha256:x' } }),
        ]) expect(await r.act(action), JSON.stringify(action).slice(0, 60)).toMatchObject({ ok: false });
        expect(p.asked).toEqual([]);
    });
});

describe('switching it on and off', () => {
    const CHARTER = { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members' };
    const set = async (r: Rig, owner_step_up: Step, who = caller()): Promise<CouncilAnswer> => r.act({ kind: 'set-charter', council: r.council.id, version: (await card(r)).settings.version, charter: { ...CHARTER, owner_step_up } }, who);

    it('ASKS FOR ONE ITSELF, on and off: so it is never on where it cannot be passed, nor off without one', async () => {
        const p = person(), r = await councilPageRig({ check: p.check });
        expect((await card(r)).settings).toMatchObject({ check: null, charter: { owner_step_up: NEVER } });
        p.confirms = false;
        expect(await set(r, step('override'))).toMatchObject({ ok: false });
        expect(r.store().charter(r.council.id)!.owner_step_up).toEqual(NEVER);
        p.confirms = true;
        expect(await set(r, step('override'))).toEqual({ ok: true });
        expect(r.store().charter(r.council.id)!.owner_step_up).toEqual(step('override'));
        p.confirms = false;
        expect(await set(r, NEVER)).toMatchObject({ ok: false });
        await expect(r.store().amendCharter(r.council.id, { ...rulesOf(r), owner_step_up: NEVER })).rejects.toThrow('second check');
        p.confirms = true;
        expect(await set(r, NEVER)).toEqual({ ok: true });
        expect(p.asked).toHaveLength(4);
        // CONTROL: the other rules ask for none, and a client that does not send this one leaves it as it is.
        await set(r, step('override'));
        expect(await r.act({ kind: 'set-charter', council: r.council.id, version: (await card(r)).settings.version, charter: { ...CHARTER, default_weight: 3 } })).toEqual({ ok: true });
        expect(r.store().charter(r.council.id)).toMatchObject({ default_weight: 3, owner_step_up: step('override') });
        expect(p.asked).toHaveLength(5);
    });

    it('WHERE NONE IS AVAILABLE THE PAGE SAYS SO FIRST, and the host refuses to switch it on', async () => {
        const p = person(), r = await councilPageRig({ check: p.check });
        p.cannot = 'Windows Hello is not set up on this machine';
        expect((await card(r)).settings).toMatchObject({ cannot: null, check: expect.stringContaining('Windows Hello is not set up') });
        expect(await set(r, EVERY)).toMatchObject({ ok: false, reason: expect.stringContaining('Windows Hello is not set up') });
        p.cannot = null;
        const phone = caller({ origin: 'device' });
        expect((await card(r, phone)).settings).toMatchObject({ cannot: null, check: expect.stringContaining('on the machine itself') });
        expect(await set(r, EVERY, phone)).toMatchObject({ ok: false, reason: expect.stringContaining('on the machine itself') });
        expect(p.asked).toEqual([]);
    });

    it('only as what it is: each of the four, on or off', () => {
        const of = (owner_step_up: unknown) => councilActionOf({ kind: 'set-charter', council: 'c', version: 1, charter: { ...CHARTER, owner_step_up } });
        expect(of(EVERY)).toMatchObject({ charter: { owner_step_up: EVERY } });
        for (const bad of [null, {}, { ...EVERY, revoke: 'maybe' }, { override: 'required' }, 'required']) expect(of(bad)).toBeNull();
        expect(councilActionOf({ kind: 'set-charter', council: 'c', version: 1, charter: CHARTER })).toMatchObject({ charter: CHARTER });
        expect((of({ ...EVERY, more: 1 }) as { charter: { owner_step_up: object } }).charter.owner_step_up).toEqual(EVERY);
    });
});

describe('where the check cannot be passed', () => {
    it('ON ANOTHER DEVICE the page offers no such decision, and says where it can be made', async () => {
        const { p, r } = await rig(EVERY);
        const ref = await r.blocked();
        for (const origin of ['device', 'relay', 'remote-window'] as const) {
            const who = caller({ origin });
            expect(await r.see(ref, who)).toMatchObject({ can: [], cannot: expect.stringContaining('on the machine itself') });
            expect(await card(r, who)).toMatchObject({ cannot: expect.stringContaining('on the machine itself'), settings: { cannot: expect.stringContaining('on the machine itself') } });
            for (const action of [await r.decision('approve', ref), { kind: 'remove-member', council: r.council.id, member: 'agent-c' }]) expect(await r.act(action, who)).toMatchObject({ ok: false, reason: expect.stringContaining('on the machine itself') });
        }
        expect(p.asked).toEqual([]);
        // CONTROL
        expect(await r.see(ref)).toMatchObject({ can: ['approve', 'reject'], cannot: null });
        expect(await card(r)).toMatchObject({ cannot: null, settings: { cannot: null, check: null } });
    });

    it('ONE THAT IS ON AND CAN NO LONGER BE PASSED HERE: what the owner can still do is said, and works', async () => {
        const { p, r } = await rig(EVERY, { ...ONE_ROUND, initiation: 'owner_gate' });
        const [stuck, waits, dead] = [await r.propose(), await r.propose(), await r.propose()];
        await r.act(await r.decision('start', stuck));
        await r.vote('a', stuck); await r.vote('b', stuck, { verdict: 'object', impacts: [{ target: 'app', severity: 'blocker', note: 'no' }], reason: 'no' }); await r.vote('c', stuck);
        p.cannot = 'Windows Hello is not set up on this machine';
        const says = (await r.see(stuck)).cannot!;
        for (const words of ['Windows Hello is not set up', 'start a vote', 'reject', 'a new council without the check']) expect(says).toContain(words);
        expect((await r.see(stuck)).can).toEqual([]);
        expect(await r.act(await r.decision('approve', stuck))).toMatchObject({ ok: false, reason: says });
        expect((await card(r)).settings.cannot).toContain('a new council without the check');
        // It is all still there to read.
        expect(await r.see(stuck)).toMatchObject({ votes: [{ verdict: 'approve' }, { verdict: 'object' }, { verdict: 'approve' }] });
        // Each of the ways it names.
        expect(await r.see(waits)).toMatchObject({ can: ['start', 'reject'] });
        expect(await r.act(await r.decision('start', waits))).toEqual({ ok: true });
        for (const n of ['a', 'b', 'c']) await r.vote(n, waits);
        expect(r.store().proposal(r.council.id, waits)!.state).toBe('approved');
        expect(await r.act(await r.decision('reject', dead))).toEqual({ ok: true });
        const made = await r.act({ kind: 'create', council: { name: 'Again', domain: 'the UI kit', subjects: ['style'], project: 'ui', kind: 'convention', members: ['agent-a', 'agent-b'], preset: 'consent', start: 'all_members' } });
        expect(made).toMatchObject({ ok: true });
        const again = r.store().councils().find((c) => c.name === 'Again')!;
        expect(r.store().charter(again.id)!.owner_step_up).toEqual(NEVER);
        const { ref } = await r.councils.forAgents.propose({ agent: 'agent-a', workspaceId: 'ws-a' }, again.id, { project: 'ui', kind: 'convention', title: 'Again', summary: 'x', approach: 'y', subjects: ['style'], touches: { whole_kit: true }, pros: [], cons: [], evidence: [], links: [], kind_data: {} });
        expect(await r.act({ kind: 'reject', council: again.id, ref, shown: { round: 1, digest: r.store().round(again.id, ref)!.digest }, acknowledged: [], reason: 'x' })).toEqual({ ok: true });
        expect(p.asked).toEqual([]);
    });

    it('APPROVING WITHOUT A VOTE always needs one: it is offered where it can be passed, and nowhere else', async () => {
        const p = person(), r = await councilPageRig({ workflow: { initiation: 'owner_gate' }, check: p.check });
        const ref = await r.propose();
        expect(await r.see(ref)).toMatchObject({ can: ['start', 'approve', 'reject'], cannot: null });
        expect(await r.see(ref, caller({ origin: 'device' }))).toMatchObject({ can: ['start', 'reject'], cannot: expect.stringContaining('on the machine itself') });
        p.cannot = 'It has none';
        expect(await r.see(ref)).toMatchObject({ can: ['start', 'reject'], cannot: expect.stringContaining('It has none') });
        expect(await r.act(await r.decision('approve', ref))).toMatchObject({ ok: false, reason: expect.stringContaining('It has none') });
        p.cannot = null;
        expect(await r.act(await r.decision('approve', ref))).toEqual({ ok: true });
        expect(p.asked).toMatchObject([{ act: { action: 'approve_alone' }, says: `Approve ${ref} in UI kit without a vote` }]);
    });

    it('A NEW PROJECT gives its members its subjects under the one check, all or none of it', async () => {
        const { p, r } = await rig(step('member_change'));
        const workflow = { ...(await card(r)).settings.workflows[0]!.rules, project: 'api' };
        const action = { kind: 'set-workflow', council: r.council.id, version: 0, workflow };
        p.confirms = false;
        expect(await r.act(action)).toMatchObject({ ok: false });
        expect(r.store().workflow(r.council.id, 'api', 'convention')).toBeNull();
        p.confirms = true;
        expect(await r.act(action)).toEqual({ ok: true });
        expect(p.asked).toHaveLength(2);
        expect(r.store().members(r.council.id).map((m) => m.subjects.api ?? null)).toEqual([['style', 'icons'], ['style', 'icons'], null]);
    });
});

describe('over the wire, with a password', () => {
    const RIGHT = ['right', 'pass', 'word'].join('-');
    const closes: (() => void)[] = [];
    let dir: string, devices: DeviceStore;
    afterEach(async () => { for (const close of closes.splice(0)) close(); await devices.flushed(); await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

    async function served() {
        dir = await mkdtemp(join(tmpdir(), 'genie-1193-wire-'));
        let seq = 0, host!: RemoteHost;
        devices = await DeviceStore.open(dir, { now: Date.now, random: () => `w1193-${++seq}` });
        const broker = new ElevationBroker({ send: (id, e) => host.promptTo(id, ELEVATION_EVENT, e), capable: (id, purpose) => host.canPrompt(id, purpose) });
        const ran: string[] = [];
        const check = passwordCheck({ ask: (by, question) => broker.ask(by, question), helper: () => '/usr/bin/unix_chkpwd', user: () => 'sample', run: async (_h, _a, password) => { ran.push(password); return password === RIGHT ? 0 : 7; }, tries: new OwnerTries(join(dir, 'owner-check.json')) });
        const r = await councilPageRig({ workflow: ONE_ROUND, charter: { owner_step_up: EVERY }, check });
        const ref = await r.blocked();
        const answers = hostRemoteApi({ hostName: 'council-host', own: councilsOwnAnswers(() => r.page), alone: buildHostApi(protocolContractDeps(dir)), councils: r.councils });
        let accept!: (connection: ServerConnection) => void;
        host = new RemoteHost({
            api: { ...answers, invoke: async (method, args, context) => (method === 'elevation.answer' ? broker.answer(context!.connectionId, args[0], args[1]) : answers.invoke(method, args, context)) },
            hostName: 'council-host', baton: new Baton(), devices, pins: new PairingPins({ now: Date.now }), confirm: allowEveryPairing, protocol: () => remoteOffer('host', null, [`${CAP_ELEVATION_PROMPT}@1`, `${CAP_IDENTITY_PROMPT}@1`]),
            transport: { onConnection: (listener) => { accept = listener; return () => {}; } },
        });
        const window = async (over: Partial<PreAuth> = {}) => {
            const pair = inMemoryPair(), heard: Extract<ElevationPromptEvent, { kind: 'ask' }>[] = [];
            accept({ ...pair.server, preAuth: { kind: 'local', label: 'a window', isOwner: true, workspaceId: null, readonly: false, window: 'main', ...over } });
            const client = connectRemote(pair.client, over.kind === 'relay' ? { kind: 'relay', label: 'a window' } : { kind: 'local' }, 'a window', { elevationPrompt: true });
            closes.push(() => client.close());
            expect(await client.ready).toEqual({ ok: true });
            client.bridge.elevation!.onPrompt((e) => { if (e.kind === 'ask') heard.push(e); });
            const next = async (n: number) => { for (let i = 0; i < 200 && heard.length < n; i += 1) await new Promise((res) => setTimeout(res, 5)); return heard[n - 1]!; };
            return { councils: client.bridge.councils!, elevation: client.bridge.elevation!, heard, next };
        };
        return { r, ref, window, ran };
    }

    it('THE WINDOW THAT PRESSED IS ASKED, no other can answer for it, and the decision follows the password', async () => {
        const { r, ref, window, ran } = await served();
        const mine = await window(), other = await window();
        const answer = mine.councils.act(await r.decision('approve', ref));
        const first = await mine.next(1);
        expect(first).toMatchObject({ purpose: 'identity', title: `Approve ${ref} in UI kit` });
        // It arrives in the window with what is approved, and with the reason.
        for (const words of [PROPOSAL.approach, 'breaks the diff']) expect(JSON.stringify(first.shows), words).toContain(words);
        expect(first.shows?.at(-1)?.label).toBe('Your reason');
        expect(await other.elevation.answer(first.id, RIGHT)).toBe(false);
        expect(ran).toEqual([]);
        expect(await mine.elevation.answer(first.id, 'nope')).toBe(true);
        const second = await mine.next(2);
        expect(second.retry).toContain('tries left');
        expect(await mine.elevation.answer(second.id, RIGHT)).toBe(true);
        expect(await answer).toEqual({ ok: true });
        expect(other.heard).toEqual([]);
        expect(r.store().proposal(r.council.id, ref)!.state).toBe('approved');
        expect(JSON.stringify(logged(r))).not.toContain(RIGHT);
        // ALL THAT IS KEPT FOR GOOD: which helper said yes, and digests of what was decided. Nothing of it opens anything.
        const { check } = logged(r).filter((e) => e.body.check).at(-1)!.body;
        expect(check).toEqual({ schema: 'genie/owner-check.v1', act: expect.any(Object), nonce: expect.stringMatching(/^[0-9a-f]{32}$/), checked_at: expect.any(String), method: 'account-password', evidence: { helper: 'unix_chkpwd' } });
        for (const value of Object.values(check.act.params)) expect(value).toMatch(/^sha256:[0-9a-f]{64}$/);
    });

    it('a window that only says it is this one is not: the host goes by the connection it admitted', async () => {
        const { r, ref, window } = await served();
        for (const over of [{ window: 'remote' }, { kind: 'relay' }, { kind: 'relay', isOwner: false }] as Partial<PreAuth>[]) {
            const far = await window({ ...over, label: 'this Genie window' });
            const claims = { ...(await r.decision('approve', ref)), origin: 'local-window', by: HERE };
            expect(await far.councils.act(claims), JSON.stringify(over)).toMatchObject({ ok: false });
            expect(far.heard).toEqual([]);
        }
        expect(r.store().proposal(r.council.id, ref)!.state).toBe('escalated');
    });
});

it('the rig’s own switch needs a check as anybody’s does', async () => {
    const p = person(), r = await councilPageRig({ check: p.check });
    await switchOn(r.councils, r.council.id, EVERY);
    expect(p.asked).toMatchObject([{ act: { action: 'set_charter', ref: null } }]);
});
