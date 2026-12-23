import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import type { CouncilCard } from '../src/core/council-page.js';
import { PRESETS, verifyRecord } from '../src/core/council/index.js';
import { SETTINGS, type WorkflowEdit } from '../src/core/council-settings.js';
import { classifyDataPath } from '../src/main/data-root.js';
import { BLOCKER, MADE, PERSON, caller, councilPageRig, endCouncilRigs } from './helpers/council-page-rig.js';

/** CHANGING A COUNCIL'S RULES, AND COUNCILS THAT STOPPED (Tynn #867 part 2), over the real store and desk. */
afterEach(endCouncilRigs);
const GUEST = caller({ isOwner: false, workspaceId: 'ui' }), VIEWS = caller({ isOwner: false, viewOnly: true }), FULL = caller({ isOwner: false }), READER = caller({ readonly: true });
type Rig = Awaited<ReturnType<typeof councilPageRig>>;
const card = async (r: Rig, who = caller()): Promise<CouncilCard> => (await r.page.overview(who)).councils[0]!;
const flow = async (r: Rig, over: Partial<WorkflowEdit> = {}): Promise<WorkflowEdit> => ({ ...(await card(r)).settings.workflows[0]!.rules, ...over });
const CHARTER = { default_weight: 2, default_silence_policy: 'proceed_and_notify', ballot_visibility: 'owner_only' } as const;

describe('its own rules', () => {
    it('a change is a new signed version, and everything that is not on the page stays', async () => {
        const r = await councilPageRig();
        const before = r.store().charter(r.council.id)!;
        expect((await card(r)).settings).toMatchObject({ cannot: null, version: 1, charter: { default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members' } });
        expect(await r.act({ kind: 'set-charter', council: r.council.id, version: 1, charter: CHARTER })).toEqual({ ok: true });
        const { key_id: _k, signature, version, ...now } = r.store().charter(r.council.id)!, { key_id: _b, signature: was, version: _v, ...then } = before;
        expect({ version, now }).toEqual({ version: 2, now: { ...then, ...CHARTER } });
        expect(signature).not.toBe(was);
        expect(r.store().council(r.council.id)!.charter_version).toBe(2);
        expect(r.store().events().at(-1)!.type).toBe('charter.set');
        expect(await r.store().verify()).toEqual({ ok: true });
    });

    it('A CHANGE MADE ON AN OLDER VERSION is not written over the newer one', async () => {
        const r = await councilPageRig();
        const rules = await flow(r, { extension_hours: 5 });
        expect(await r.act({ kind: 'set-charter', council: r.council.id, version: 1, charter: CHARTER })).toEqual({ ok: true });
        expect(await r.act({ kind: 'set-charter', council: r.council.id, version: 1, charter: { ...CHARTER, default_weight: 9 } })).toMatchObject({ ok: false, reason: expect.stringContaining('have changed') });
        expect(await r.act({ kind: 'set-workflow', council: r.council.id, version: 1, workflow: rules })).toEqual({ ok: true });
        for (const version of [0, 1]) expect(await r.act({ kind: 'set-workflow', council: r.council.id, version, workflow: { ...rules, extension_hours: 9 } })).toMatchObject({ ok: false, reason: expect.stringContaining('have changed') });
        expect(r.store().charter(r.council.id)!.default_weight).toBe(2);
        expect(r.store().workflow(r.council.id, 'ui', 'convention')).toMatchObject({ version: 2, extension_hours: 5 });
    });

    it('a workflow keeps who it goes to and what follows it, whatever a client sends', async () => {
        const r = await councilPageRig();
        const sent = { ...(await flow(r, { quorum: 'all_required' })), escalate_to: { persons: ['person-9'] }, after: ['export'] };
        expect(await r.act({ kind: 'set-workflow', council: r.council.id, version: 1, workflow: sent })).toEqual({ ok: true });
        expect(r.store().workflow(r.council.id, 'ui', 'convention')).toMatchObject({ quorum: 'all_required', escalate_to: { persons: [PERSON] }, after: ['notify'] });
    });

    it.each([
        ['a quorum above all', { quorum: { num: 3, den: 2 } }], ['a rule this Genie does not know', { surprise: 1 }], ['rounds without hours', { rounds: 3 }],
        ['a starter who is no member', { initiation: { members: ['agent-d'] } }], ['a project that is not here', { project: 'elsewhere' }], ['a kind that holds a key', { kind: ['akia', 'qwertyuiopasdfgh'].join('').toUpperCase() }],
    ])('%s is refused, and nothing changes', async (_what, over) => {
        const r = await councilPageRig();
        const at = r.store().events().length, workflow = { ...(await flow(r)), ...over };
        expect(await r.act({ kind: 'set-workflow', council: r.council.id, version: 'project' in over || 'kind' in over ? 0 : 1, workflow })).toMatchObject({ ok: false });
        expect(r.store().events()).toHaveLength(at);
    });

    it('AN OPEN VOTE KEEPS THE RULES IT STARTED WITH; the next one has the new ones', async () => {
        const r = await councilPageRig();
        const open = await r.propose();
        expect(await r.act({ kind: 'set-workflow', council: r.council.id, version: 1, workflow: await flow(r, { blocking_severities: ['minor'] }) })).toEqual({ ok: true });
        const next = await r.propose({ title: 'Another' });
        expect((await r.see(open)).rule).toContain('blocker or major');
        expect((await r.see(next)).rule).toContain('minor');
    });

    it('A NEW KIND in another project asks there who must vote elsewhere, and nobody who only watches', async () => {
        const r = await councilPageRig();
        expect(await r.act({ kind: 'set-workflow', council: r.council.id, version: 0, workflow: await flow(r, { project: 'api', kind: 'error-code' }) })).toEqual({ ok: true });
        expect(r.store().workflows(r.council.id).map((w) => [w.project, w.kind, w.version])).toEqual([['ui', 'convention', 1], ['api', 'error-code', 1]]);
        expect(r.store().members(r.council.id).map((m) => m.subjects)).toEqual([{ ui: ['style'], api: ['style', 'icons'] }, { ui: ['style', 'icons'], api: ['style', 'icons'] }, {}]);
        const ref = await r.propose({ project: 'api', kind: 'error-code' });
        expect((await r.see(ref)).votes.map((v) => [v.member.name, v.tier])).toEqual([['name-a', 'required'], ['name-b', 'required']]);
    });

    it('weights and the steward: signed, shown, and refused over a newer weight', async () => {
        const r = await councilPageRig();
        const weigh = (was: number, weight: number) => r.act({ kind: 'set-weight', council: r.council.id, member: 'agent-b', was, weight });
        expect(await weigh(1, 3)).toEqual({ ok: true });
        expect(await weigh(1, 5)).toMatchObject({ ok: false, reason: expect.stringContaining('have changed') });
        expect(await weigh(3, -1)).toMatchObject({ ok: false });
        expect(await r.act({ kind: 'set-steward', council: r.council.id, member: 'agent-a' })).toEqual({ ok: true });
        expect((await card(r)).members.map((m) => [m.name, m.weight, m.steward])).toEqual([['name-a', 1, true], ['name-b', 3, false], ['name-c', 1, false]]);
        expect(await r.act({ kind: 'set-steward', council: r.council.id, member: null })).toEqual({ ok: true });
        expect((await card(r)).members.some((m) => m.steward)).toBe(false);
        expect(await r.store().verify()).toEqual({ ok: true });
    });
});

describe('a weight that changes', () => {
    it('THE COUNCIL’S WEIGHT is that of each member without its own, and the page knows whose that is', async () => {
        const r = await councilPageRig();
        expect(await r.act({ kind: 'set-weight', council: r.council.id, member: 'agent-b', was: 1, weight: 3 })).toEqual({ ok: true });
        const weights = async () => (await card(r)).members.map((m) => [m.name, m.weight, m.own]);
        expect(await weights()).toEqual([['name-a', 1, false], ['name-b', 3, true], ['name-c', 1, false]]);
        expect(await r.act({ kind: 'set-charter', council: r.council.id, version: 1, charter: CHARTER })).toEqual({ ok: true });
        expect(await weights()).toEqual([['name-a', 2, false], ['name-b', 3, true], ['name-c', 2, false]]);
        expect((await card(r)).settings.lines.find((l) => l.label === 'Weight')!.text).toBe('2, for each member without its own');
    });

    /** a, with 3, is for it and b, with 1, against: approved, unless the weights of now were counted. */
    const decided = async (between: (r: Rig) => Promise<unknown>) => {
        const r = await councilPageRig({ workflow: PRESETS.find((p) => p.id === 'majority')!.workflow });
        await r.store().updateMember(r.council.id, 'agent-a', { weight: 3 });
        const ref = await r.propose();
        await r.vote('a', ref);
        await between(r);
        await r.vote('c', ref);
        await r.vote('b', ref, { verdict: 'object', impacts: BLOCKER, reason: 'The diff tool cannot read tabs.' });
        const { ruling, fault } = (await r.store().ruling(r.council.id, ref))!;
        return { r, ref, ruling, fault, key: (await r.store().publicKey())! };
    };

    it('IN AN OPEN ROUND it changes neither its tally nor the check of its ruling', async () => {
        const as = await decided(async () => {});
        const { r, ref, ruling, fault, key } = await decided(async (x) => {
            expect(await x.act({ kind: 'set-weight', council: x.council.id, member: 'agent-a', was: 3, weight: 1 })).toEqual({ ok: true });
            expect(await x.act({ kind: 'set-charter', council: x.council.id, version: 1, charter: { ...CHARTER, default_weight: 9 } })).toEqual({ ok: true });
        });
        expect((await card(r)).members.map((m) => m.weight)).toEqual([1, 9, 9]);
        expect([ruling.state, ruling.decided_by, fault]).toEqual(['approved', 'tally', null]);
        expect(ruling.rounds.map((x) => [x.outcomes, x.weighing])).toEqual(as.ruling.rounds.map((x) => [x.outcomes, x.weighing]));
        expect(ruling.council.charter_version).toBe(1);
        // With the ruling and the public key and nothing else, and after one more change.
        expect(verifyRecord('ruling', JSON.parse(JSON.stringify(ruling)), [key])).toMatchObject({ ok: true });
        await r.store().updateMember(r.council.id, 'agent-b', { weight: 20 });
        expect((await r.store().ruling(r.council.id, ref))!.fault).toBeNull();
        expect(await r.store().verify()).toEqual({ ok: true });
    });
});

describe('who may change them', () => {
    it('a guest with full control changes one as the owner does', async () => {
        const r = await councilPageRig();
        expect((await card(r, FULL)).settings.cannot).toBeNull();
        expect(await r.act({ kind: 'set-weight', council: r.council.id, member: 'agent-a', was: 1, weight: 9 }, FULL)).toEqual({ ok: true });
    });

    it.each([['a guest of one workspace', GUEST, null], ['a guest on View', VIEWS, null], ['one who only reads', READER, null], ['nobody signed in', caller(), { kind: 'none' }], ['another person', caller(), { kind: 'person', id: 'person-2' }]] as const)('%s reads every rule and changes none', async (_who, who, owner) => {
        const r = await councilPageRig();
        const workflow = await flow(r, { extension_hours: 1 }), at = r.store().events().length;
        if (owner) r.world.owner = owner;
        const { settings } = await card(r, who);
        expect(settings.cannot).toBeTruthy();
        expect(settings.lines.map((l) => l.label)).toContain('Votes');
        expect(settings.workflows[0]!.lines.map((l) => l.label)).toContain('Decided');
        // Whose council it is, by Tynn id, is not a guest's to know.
        expect(JSON.stringify(await r.page.overview(who))).not.toContain(PERSON);
        for (const action of [{ kind: 'set-charter', version: 1, charter: CHARTER }, { kind: 'set-workflow', version: 1, workflow }, { kind: 'set-weight', member: 'agent-a', was: 1, weight: 9 }, { kind: 'set-steward', member: 'agent-a' }]) {
            expect(await r.act({ ...action, council: r.council.id }, who), action.kind).toMatchObject({ ok: false });
        }
        expect(r.store().events()).toHaveLength(at);
    });

    it.each([['a second check of the owner', { owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'required', member_change: 'required' } }, 'second check'], ['a vote of the council', { amendment: 'owners_and_council_vote' }, 'council vote']] as const)('A CHARTER THAT ASKS FOR %s: refused on the page and in the store, for Genie cannot do it yet', async (_what, over, says) => {
        const r = await councilPageRig({ charter: over });
        const rules = await flow(r), id = r.council.id;
        expect((await card(r)).settings.cannot).toContain(says);
        expect(await r.act({ kind: 'set-charter', council: id, version: 1, charter: CHARTER })).toMatchObject({ ok: false, reason: expect.stringContaining(says) });
        // A new kind is a change of the rules too.
        for (const [version, kind] of [[1, 'convention'], [0, 'other']] as const) expect(await r.act({ kind: 'set-workflow', council: id, version, workflow: { ...rules, kind } })).toMatchObject({ ok: false, reason: expect.stringContaining(says) });
        const { escalate_to, after } = r.store().workflow(id, 'ui', 'convention')!;
        await expect(r.store().setWorkflow(id, { ...rules, kind: 'other', escalate_to, after })).rejects.toThrow(says);
        await expect(r.store().amendCharter(id, { ...r.store().charter(id)!, default_weight: 4 })).rejects.toThrow(says);
        if (says === 'second check') {
            expect(await r.act({ kind: 'set-weight', council: id, member: 'agent-a', was: 1, weight: 9 })).toMatchObject({ ok: false, reason: expect.stringContaining(says) });
            await expect(r.store().updateMember(id, 'agent-a', { weight: 9 })).rejects.toThrow(says);
            await expect(r.store().setSteward(id, 'agent-a')).rejects.toThrow(says);
        }
    });
});

describe('councils that have stopped', () => {
    const inside = (r: Rig) => { const all = join(r.home, 'runtime', 'councils-kept'); return existsSync(all) ? readdirSync(all).map((f) => join(all, f)) : []; };

    it('A COPY is the same bytes, and nothing here is touched', async () => {
        const r = await councilPageRig();
        r.world.stopped = 'its record does not check out';
        const at = join(r.home, 'runtime', 'councils.db'), bytes = readFileSync(at);
        const answer = await r.act({ kind: 'save-copy' });
        const [folder] = inside(r);
        expect(answer).toEqual({ ok: true, said: expect.stringContaining(folder!) });
        expect(readFileSync(join(folder!, 'councils.db')).equals(bytes)).toBe(true);
        expect(readFileSync(at).equals(bytes)).toBe(true);
        expect(r.world.stopped).not.toBeNull();
        expect(await r.act({ kind: 'save-copy' })).toMatchObject({ ok: true });
        expect(inside(r)).toHaveLength(2);
    });

    it('A COPY MADE WHILE THE STORE IS OPEN holds what is only in its log yet, and opens', async () => {
        const r = await councilPageRig();
        const events = (file: string): number => { const db = new DatabaseSync(file); try { return (db.prepare('SELECT count(*) AS n FROM events').get() as { n: number }).n; } catch { return 0; } finally { db.close(); } };
        const at = join(r.home, 'runtime', 'councils.db'), here = r.store().events().length, alone = mkdtempSync(join(tmpdir(), 'genie-council-alone-'));
        try {
            // CONTROL: the store is open, and the database file by itself does not have them all.
            copyFileSync(at, join(alone, 'councils.db'));
            expect(events(join(alone, 'councils.db'))).toBeLessThan(here);
        } finally { rmSync(alone, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); }
        r.world.stopped = 'its record does not check out';
        expect(await r.act({ kind: 'save-copy' })).toMatchObject({ ok: true });
        const folder = inside(r)[0]!;
        // The third file is SQLite's own index of the log, shared by who has it open: not copied, made again from the log.
        expect(readdirSync(folder).sort()).toEqual(['councils.db', 'councils.db-wal']);
        expect(events(join(folder, 'councils.db'))).toBe(here);
        expect(await r.store().verify()).toEqual({ ok: true });
        expect(r.store().events()).toHaveLength(here);
    });

    it('SET ASIDE: all of it leaves, it is looked at again, and a new one can be made with a key of its own', async () => {
        const r = await councilPageRig();
        const keys = [...r.kept.keys()];
        let told = 0;
        r.councils.onChange(() => { told += 1; });
        r.world.stopped = 'its record does not check out';
        expect(await r.act({ kind: 'set-aside' })).toMatchObject({ ok: true, said: expect.stringContaining('start with none') });
        expect([told > 0, r.world.checked]).toEqual([true, 1]);
        expect(await r.page.overview(caller())).toMatchObject({ stopped: null, councils: [] });
        expect(readdirSync(join(r.home, 'runtime')).filter((f) => f.startsWith('councils.db'))).toEqual([]);
        expect(existsSync(join(inside(r)[0]!, 'councils.db'))).toBe(true);
        expect(await r.act({ kind: 'create', council: MADE })).toEqual({ ok: true, council: 'ui-kit' });
        expect(await r.store().verify()).toEqual({ ok: true });
        // The key of what was set aside is still there to check it with.
        for (const key of keys) expect(r.kept.has(key)).toBe(true);
    });

    it('is not offered while they run, nor to one who may not', async () => {
        const r = await councilPageRig();
        for (const kind of ['save-copy', 'set-aside']) expect(await r.act({ kind })).toMatchObject({ ok: false, reason: expect.stringContaining('not stopped') });
        r.world.stopped = 'x';
        for (const kind of ['save-copy', 'set-aside']) for (const who of [GUEST, VIEWS, READER]) expect(await r.act({ kind }, who)).toMatchObject({ ok: false });
        expect(inside(r)).toEqual([]);
        expect(r.store().councils()).toHaveLength(1);
    });

    it('what is kept is state of this machine, and no proposal has the settings’ address', () => {
        for (const p of [...['', '-wal', '-shm'].map((end) => `runtime/councils-kept/2026-12-01T10-00-00-000Z/councils.db${end}`), 'runtime/council-requests.json']) expect(classifyDataPath(p), p).toMatchObject({ kind: 'state', travels: false });
        expect(SETTINGS).not.toMatch(/-\d+$/);
    });
});
