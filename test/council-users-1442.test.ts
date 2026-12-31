import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { PRESETS, recordDigest, verifyRecord } from '../src/core/council/index.js';
import { rulesFor } from '../src/core/council-page.js';
import { askedRules, councilAskOf } from '../src/core/council-request.js';
import type { AgentId } from '../src/core/identity.js';
import { CouncilChanges } from '../src/main/council-changes.js';
import { CouncilNotices, type CouncilNoticePorts } from '../src/main/council-notices.js';
import type { CouncilOwner, NewCharter, NewMember, NewWorkflow } from '../src/main/council-store.js';
import { councilUses } from '../src/main/council-uses-host.js';
import { HostCouncils } from '../src/main/host-councils.js';
import type { KeychainRead, KeychainResult, SecretName } from '../src/main/keychain.js';
import { runtimeDir } from '../src/main/paths.js';
import { councilTools } from '../src/main/mcp-tools-council.js';
import type { Caller } from '../src/main/mcp-tools.js';

/*
 * ONLY WHO USES THE PACKAGE IS ASKED (Tynn #1442), over the real store, desk, tool, notices and files: twelve members that all have
 * all fourteen subjects, as in the council the owner asked about. All names are made up.
 */
const PERSON = 'person-1', START = Date.parse('2026-12-01T10:00:00Z'), HOUR = 3_600_000;
const SUBJECTS = ['buttons', 'charts', 'dialogs', 'fields', 'icons', 'layout', 'lists', 'menus', 'motion', 'print', 'tables', 'tabs', 'themes', 'type'];
const NAMES = ['button', 'dialog', 'shop', 'site', 'jobs', 'mail', 'docs', 'tables', 'charts', 'print', 'motion', 'lab'] as const;
type Name = (typeof NAMES)[number];
/** button makes it, dialog uses it, shop uses it through dialog; the others do not. */
const FILES: Readonly<Record<Name, Readonly<Record<string, unknown>>>> = {
    button: { 'package.json': { name: '@kit/button' } }, dialog: { 'package.json': { name: '@kit/dialog', dependencies: { '@kit/button': '^2' } } },
    shop: { 'package.json': { name: 'shop', dependencies: { '@kit/dialog': '^1' } }, 'package-lock.json': { lockfileVersion: 3, packages: { 'node_modules/@kit/dialog': { dependencies: { '@kit/button': '^2' } }, 'node_modules/@kit/button': {} } } },
    site: { 'package.json': { name: 'site', dependencies: { '@kit/tables': '1' } } }, jobs: { 'requirements.txt': 'kit-mail\n' }, mail: { 'composer.json': { name: 'kit/mail' } }, docs: { 'package.json': { name: 'docs' } },
    tables: { 'package.json': { name: '@kit/tables' } }, charts: { 'package.json': { name: '@kit/charts' } }, print: { 'package.json': { name: '@kit/print' } }, motion: { 'package.json': { name: '@kit/motion' } }, lab: { 'package.json': { name: 'lab' } },
};
const id = (n: string): string => `agent-${n}`, ids = (...n: Name[]): string[] => n.map(id);
const V2 = { needs: 'vote', asks: 'users', others: 'nothing', delivery: 'at_once', closes: 'deadline', tells: 'each_vote' } as const;

const running: { stop(): void }[] = [], dirs: string[] = [];
afterEach(() => { for (const r of running.splice(0)) r.stop(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }); });

async function rig(over: { workflow?: Partial<NewWorkflow>; charter?: Partial<NewCharter>; member?: (n: Name) => Omit<NewMember, 'agent'>; second?: boolean } = {}) {
    const home = mkdtempSync(join(tmpdir(), 'genie-council-users-'));
    dirs.push(home);
    const at = (n: string): string => join(home, 'work', n);
    const write = (n: Name, files: Readonly<Record<string, unknown>>): void => { mkdirSync(at(n), { recursive: true }); for (const [name, v] of Object.entries(files)) writeFileSync(join(at(n), name), typeof v === 'string' ? v : JSON.stringify(v)); };
    for (const n of NAMES) write(n, FILES[n]);
    const kept = new Map<string, string>(), world = { owner: { kind: 'person', id: PERSON } as CouncilOwner, now: START, logs: [] as string[], during: null as (() => Promise<void>) | null }, read = councilUses((a) => at(a.slice(6)));
    const keychain = {
        get: async (name: SecretName): Promise<KeychainRead> => (kept.has(name) ? { kind: 'value', value: kept.get(name)! } : { kind: 'missing' }),
        set: async (name: SecretName, value: string): Promise<KeychainResult> => { kept.set(name, value); return { ok: true }; }, delete: async (name: SecretName): Promise<KeychainResult> => { kept.delete(name); return { ok: true }; },
    };
    const agent = (a: string) => (NAMES.some((n) => id(n) === a) ? { name: a.slice(6), workspaceId: `ws-${a.slice(6)}` } : null), sent: { to: string; subject: string; body: Record<string, any>; key: string }[] = [];
    const start = () => {
        const councils = new HostCouncils({ home, keychain, registered: (a) => agent(a) !== null, owner: () => world.owner, now: () => world.now, log: (l) => { world.logs.push(l); }, env: async () => [], uses: async (agents) => { const found = await read(agents); await world.during?.(); return found; } });
        const send: CouncilNoticePorts['send'] = async ({ to, subject, body, key }) => { if (!sent.some((m) => m.key === key)) sent.push({ to, subject, body: body as Record<string, any>, key }); };
        const changes = new CouncilChanges({ home, store: () => councils.existing(), desk: councils.desk, owner: () => world.owner, agent, find: (n) => ({ id: id(n), name: n }), slugs: () => new Map(), env: async () => [], stopped: () => null, send, log: () => {}, now: () => world.now });
        councils.asksChange = (me, input) => changes.ask(me, input);
        const notices = new CouncilNotices({ store: () => councils.existing(), owner: () => world.owner, agent, env: async () => [], send, remove: async () => {}, requests: changes, log: (l) => { world.logs.push(l); }, now: () => world.now });
        const me = { councils, notices, changes, stop: () => { notices.stop(); councils.close(); } };
        running.push(me);
        return me;
    };
    const genie = start(), store = genie.councils.store();
    const charter: NewCharter = {
        owners: [PERSON], admission: { by: 'owner' }, default_weight: 1, default_silence_policy: 'escalate', ballot_visibility: 'members', owner_votes: false,
        owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'not_required', member_change: 'not_required' }, amendment: 'owners', ...over.charter,
    };
    const council = await store.createCouncil({ name: 'Kit', domain: 'the kit', subjects: SUBJECTS, charter });
    const base: NewWorkflow = { ...PRESETS.find((p) => p.id === 'consent')!.workflow, project: 'kit', kind: 'api', initiation: 'all_members', escalate_to: { persons: [PERSON] } };
    await store.setWorkflow(council.id, { ...base, ...V2, ...over.workflow });
    if (over.second) await store.setWorkflow(council.id, { ...base, kind: 'release', ...over.workflow });
    for (const n of NAMES) await genie.councils.desk.admit(council.id, { agent: id(n), ...(over.member?.(n) ?? { subjects: { kit: SUBJECTS } }) });
    const [tool] = councilTools({ resolveCaller: (key): Caller | null => (agent(key) ? { agentId: key as AgentId, agentName: key, workspaceId: `ws-${key.slice(6)}`, workspacePath: at(key.slice(6)) } : null), councils: genie.councils.forAgents });
    const as = async (n: Name, args: Record<string, unknown>): Promise<Record<string, any>> => JSON.parse((await tool!.handler(args as never, { server: 'genie', tool: 'council', headers: { 'genie-session': id(n) } })).text);
    const propose = (more: Record<string, unknown> = { packages: ['@kit/button'] }, by: Name = 'button') => as(by, { action: 'propose', project: 'kit', kind: 'api', title: 'Rename a prop', summary: 'size becomes scale', approach: 'Rename it.', subjects: ['buttons'], ...more });
    const vote = async (n: Name, ref: string) => { const { proposal } = await as(n, { action: 'get', ref }); return as(n, { action: 'vote', ref, round: proposal.round, digest: proposal.digest, verdict: 'approve' }); };
    const told = async (event: string) => { await genie.notices.tick(); return sent.filter((m) => m.body.event === event); };
    return { ...genie, home, store, council, world, sent, write, at, start, as, propose, vote, told, base, charter };
}

describe('a proposal that names a package', () => {
    it('asks its maker, who uses it and who uses it through another: of twelve, three; the nine others get nothing', async () => {
        const r = await rig(), p = await r.propose();
        expect(p).toMatchObject({ ok: true, state: 'round_open', must_vote: ids('button', 'dialog', 'shop'), asked: [] });
        expect((await r.told('round_opened')).map((m) => m.to).sort()).toEqual(ids('button', 'dialog', 'shop').sort());
        for (const n of ['button', 'dialog', 'shop'] as const) await r.vote(n, p.ref);
        await r.told('ruling');
        expect(new Set(r.sent.map((m) => m.to))).toEqual(new Set(ids('button', 'dialog', 'shop')));
        expect(r.store.proposal(r.council.id, p.ref)!.state).toBe('approved');
    });

    it('its mail names the package and the file, and the package it came with', async () => {
        const r = await rig();
        await r.propose();
        const why = Object.fromEntries((await r.told('round_opened')).map((m) => [m.to, m.body.why_you as string]));
        expect(why[id('button')]).toBe('Your workspace makes @kit/button (package.json), so your vote is needed.');
        expect(why[id('dialog')]).toBe('You use @kit/button (package.json), so your vote is needed.');
        expect(why[id('shop')]).toBe('You use @kit/button through @kit/dialog (package-lock.json), so your vote is needed.');
    });

    it('a changed lockfile changes who is asked next, and an open round keeps who it asked', async () => {
        const r = await rig(), first = await r.propose();
        r.write('site', { 'package-lock.json': { lockfileVersion: 3, packages: { 'node_modules/@kit/tables': { dependencies: { '@kit/button': '2' } }, 'node_modules/@kit/button': {} } } });
        r.write('dialog', { 'package.json': { name: '@kit/dialog' } });
        r.write('shop', { 'package-lock.json': { lockfileVersion: 3, packages: { 'node_modules/@kit/dialog': {} } } });
        expect((await r.propose()).must_vote).toEqual(ids('button', 'site'));
        expect(r.store.putTo(r.council.id, first.ref).must_vote).toEqual(ids('button', 'dialog', 'shop'));
    });

    it('one whose files cannot be read must vote, and is told which file and why', async () => {
        const r = await rig();
        r.write('docs', { 'package.json': '{ "name": ' });
        expect((await r.propose()).must_vote).toEqual(ids('button', 'dialog', 'shop', 'docs'));
        expect((await r.told('round_opened')).find((m) => m.to === id('docs'))!.body.why_you).toMatch(/^Genie cannot tell whether you use @kit\/button: package\.json .+, so your vote is needed\.$/);
    });

    it('a package nobody knows is given back, and nothing is stored', async () => {
        const r = await rig(), before = r.store.events().length, p = await r.propose({ packages: ['@kit/buton', '@kit/button'] });
        expect(p).toMatchObject({ ok: false, error: expect.stringMatching(/@kit\/buton.*no manifest or lockfile/) });
        expect(p.error).not.toContain('@kit/button”');
        expect(r.store.events()).toHaveLength(before);
    });

    it('nobody else uses it: said, and the council’s own rule decides', async () => {
        const r = await rig();
        const p = await r.propose({ packages: ['@kit/print'] }, 'print');
        expect(p.must_vote).toEqual(ids('print'));
        expect(p.only_you).toMatch(/uses @kit\/print/);
    });
});

describe('who watches', () => {
    it('is asked and is waited for by nobody: the round is over when all who must vote have', async () => {
        const r = await rig({ member: (n) => (n === 'docs' ? { watches: { kit: ['buttons'] } } : { subjects: { kit: SUBJECTS } }) }), p = await r.propose();
        expect(p).toMatchObject({ must_vote: ids('button', 'dialog', 'shop'), asked: ids('docs') });
        for (const n of ['button', 'dialog', 'shop'] as const) await r.vote(n, p.ref);
        expect(r.store.proposal(r.council.id, p.ref)!.state).toBe('approved');
    });
});

describe('a council where everyone votes', () => {
    it('asks all twelve, also who has none of its subjects and does not use the package, and says why', async () => {
        const r = await rig({ workflow: { asks: 'everyone' }, member: (n) => ({ subjects: { kit: n === 'button' ? ['buttons'] : ['type'] } }) }), { ref, must_vote } = await r.propose();
        expect(must_vote).toHaveLength(12);
        expect(new Set(r.store.askedFor(r.council.id, ref)!.seats.map((s) => JSON.stringify(s.because)))).toEqual(new Set(['[{"kind":"everyone"}]']));
    });
});

describe('what else a proposal can touch', () => {
    it('the whole kit asks everybody, and says so', async () => {
        const r = await rig();
        expect((await r.propose({ whole_kit: true })).must_vote).toHaveLength(12);
        expect((await r.told('round_opened'))[3]!.body.why_you).toBe('It concerns the whole kit, so your vote is needed.');
    });
    it('a new package goes by subject; one that is there already is not new', async () => {
        const r = await rig({ member: (n) => ({ subjects: { kit: n === 'button' || n === 'lab' ? ['buttons'] : ['type'] } }) });
        expect((await r.propose({ new_packages: ['@kit/toggle'] })).must_vote).toEqual(ids('button', 'lab'));
        expect(await r.propose({ new_packages: ['@kit/dialog'] })).toMatchObject({ ok: false, error: expect.stringContaining('@kit/dialog') });
    });
    it.each([['nothing', {}], ['an empty list', { packages: [] }], ['no list', { packages: '@kit/button' }], ['two at once', { packages: ['@kit/button'], whole_kit: true }]])('%s is refused in words, and nothing is stored', async (_what, more) => {
        const r = await rig(), before = r.store.events().length;
        expect(await r.propose(more)).toMatchObject({ ok: false, error: expect.stringMatching(/packages/) });
        expect(r.store.events()).toHaveLength(before);
    });
});

describe('what is kept', () => {
    it('who was asked, why, and who was not, in the signed event; a replay with the files gone says the same', async () => {
        const r = await rig(), { ref } = await r.propose(), kept = r.store.askedFor(r.council.id, ref)!;
        expect(kept.seats.find((s) => s.member === id('shop'))!.because).toEqual([{ kind: 'uses', package: '@kit/button', file: 'package-lock.json', through: '@kit/dialog' }]);
        expect(kept.not_asked).toHaveLength(9);
        const before = await r.as('site', { action: 'get', ref });
        r.stop(); running.length = 0;
        rmSync(join(r.at('shop'), 'package.json'));
        const again = r.start();
        expect(again.councils.store().putTo(r.council.id, ref).must_vote).toEqual(ids('button', 'dialog', 'shop'));
        expect((await again.councils.store().verify()).ok).toBe(true);
        expect(again.councils.store().askedFor(r.council.id, ref)).toEqual(kept);
        expect(before.proposal).toMatchObject({ packages: ['@kit/button'], not_asked: expect.arrayContaining(ids('site')) });
        expect(before.proposal.why.find((w: { member: string }) => w.member === id('shop')).because).toContain('through @kit/dialog');
    });

    it('a vote the owner lets start asks by the files of that moment', async () => {
        const r = await rig({ workflow: { initiation: 'owner_gate' } }), p = await r.propose();
        expect(p).toMatchObject({ state: 'awaiting_owner', must_vote: ids('button', 'dialog', 'shop') });
        r.write('shop', { 'package.json': { name: 'shop' }, 'package-lock.json': { lockfileVersion: 3, packages: {} } });
        await r.notices.tick();
        expect(r.notices.items().find((i) => i.title.includes(p.ref))!.lines!.find((l) => l.label === 'Who would be asked')!.text).toBe('button, dialog, shop; 9 others are not asked');
        await r.store.letStart(r.council.id, p.ref);
        expect(r.store.putTo(r.council.id, p.ref).must_vote).toEqual(ids('button', 'dialog'));
    });
});

describe('a council that keeps subjects', () => {
    it('works as before, and a proposal may say the package all the same', async () => {
        const r = await rig({ workflow: { needs: undefined, asks: undefined, others: undefined, delivery: undefined, closes: undefined, tells: undefined } as never });
        expect(r.store.workflow(r.council.id, 'kit', 'api')!.schema).toBe('council/workflow.v1');
        expect((await r.propose({})).must_vote).toHaveLength(12);
        const named = await r.propose();
        expect(named.must_vote).toHaveLength(12);
        expect((await r.told('round_opened')).every((m) => m.body.why_you === 'You depend on buttons, so your vote is needed.')).toBe(true);
    });
});

describe('an existing council', () => {
    const old = { needs: undefined, asks: undefined, others: undefined, delivery: undefined, closes: undefined, tells: undefined } as never;
    const ask = (r: Awaited<ReturnType<typeof rig>>) => r.as('button', { action: 'request_change', council: r.council.id, asks: 'users', why: 'Votes on packages nobody here uses.' });

    it('changes with one approval, for every kind it takes; nothing before it, and an open round stays as it was', async () => {
        const r = await rig({ workflow: old, second: true }), first = await r.propose({});
        expect(await ask(r)).toMatchObject({ ok: true });
        const [item, more] = r.changes.items();
        expect(more).toBeUndefined();
        expect(item!.lines!.filter((l) => l.change).map((l) => l.text)).toEqual(['On api in kit: members that depend on its subjects → members that use the package', 'On release in kit: members that depend on its subjects → members that use the package']);
        expect((await r.propose({})).must_vote).toHaveLength(12);
        await r.changes.answer(r.changes.items()[0]!.id, 'approve', '');
        expect(r.store.workflows(r.council.id).map((w) => [w.kind, w.schema, w.asks])).toEqual([['api', 'council/workflow.v2', 'users'], ['release', 'council/workflow.v2', 'users']]);
        expect((await r.propose()).must_vote).toEqual(ids('button', 'dialog', 'shop'));
        expect(r.store.putTo(r.council.id, first.ref).must_vote).toHaveLength(12);
    });

    it('A PROPOSAL OF BEFORE IT names no package: it asks by subject, never nobody', async () => {
        const r = await rig({ workflow: { ...(old as object), initiation: 'owner_gate' } as never }), { ref } = await r.propose({});
        await ask(r);
        await r.changes.answer(r.changes.items()[0]!.id, 'approve', '');
        expect(r.store.workflow(r.council.id, 'kit', 'api')!.asks).toBe('users');
        await r.store.letStart(r.council.id, ref);
        expect(r.store.putTo(r.council.id, ref).must_vote).toHaveLength(12);
    });

    it('declined, or with a second check of the owner asked for, nothing changes', async () => {
        const r = await rig({ workflow: old });
        await ask(r);
        await r.changes.answer(r.changes.items()[0]!.id, 'decline', '');
        expect(r.store.workflow(r.council.id, 'kit', 'api')!.schema).toBe('council/workflow.v1');
        const strict = await rig({ workflow: old, charter: { owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'required', member_change: 'not_required' } } });
        expect(await ask(strict)).toMatchObject({ ok: false, error: expect.stringContaining('second check') });
        expect(strict.changes.items()).toEqual([]);
        expect(strict.store.workflow(strict.council.id, 'kit', 'api')!.schema).toBe('council/workflow.v1');
    });

    it('whose charter asks for a second check is not changed by the write itself either', async () => {
        const r = await rig({ workflow: old, charter: { owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'required', member_change: 'not_required' } } });
        await expect(r.store.changeMembers(r.council.id, { request: 'request-1', by: id('button'), add: [], remove: [], change: [], asks: 'users' }, () => true)).rejects.toThrow('second check');
        expect(r.store.workflow(r.council.id, 'kit', 'api')!.schema).toBe('council/workflow.v1');
    });

    it('that asks so already is told, and nobody is asked', async () => {
        const r = await rig();
        expect(await ask(r)).toMatchObject({ ok: false, error: expect.stringContaining('already') });
        expect(r.changes.items()).toEqual([]);
    });
});

it('time passes, one of three stays silent: only that one is the reason it goes to the person', async () => {
    const r = await rig(), { ref } = await r.propose();
    await r.vote('button', ref); await r.vote('dialog', ref);
    r.world.now += 73 * HOUR; await r.notices.tick();
    r.world.now += 25 * HOUR; await r.notices.tick();
    expect(r.store.owed(PERSON)[0]).toMatchObject({ kind: 'escalated', reason: 'silence', silent: ids('shop') });
});

describe('what the proposer is told', () => {
    it('in a council by package that names none: which three ways there are, and nothing is stored', async () => {
        const r = await rig(), before = r.store.events().length;
        const { error } = await r.propose({});
        for (const way of ['packages', 'new_packages', 'whole_kit']) expect(error).toContain(way);
        expect(error).toContain('Its members make: @kit/button, @kit/charts, @kit/dialog, @kit/motion, @kit/print, @kit/tables, docs, kit/mail, lab, shop, site.');
        expect(r.store.events()).toHaveLength(before);
    });
    it('of a name nobody knows: the names there are, so the right one can be picked', async () => {
        const { error } = await (await rig()).propose({ packages: ['@kit/buton'] });
        expect(error).toContain('Its members make: @kit/button, @kit/charts,');
    });
    it('of many names the first ones, and how many more', async () => {
        const r = await rig();
        for (let i = 0; i < 60; i++) { const n = String(i).padStart(2, '0'); mkdirSync(join(r.at('lab'), n), { recursive: true }); writeFileSync(join(r.at('lab'), n, 'package.json'), JSON.stringify({ name: `@kit/a${n}` })); }
        const { error } = await r.propose({});
        expect(error).toMatch(/@kit\/a39 and 31 more\./);
        expect(error).not.toContain('@kit/a40');
    });
    it('CONTROL: a council of before this rule is refused nothing, and stays as it was signed', async () => {
        const r = await rig({ workflow: { needs: undefined, asks: undefined, others: undefined, delivery: undefined, closes: undefined, tells: undefined } as never }), p = await r.propose({});
        expect(p.error).toBeUndefined();
        expect(p.must_vote).toHaveLength(12);
        expect(r.store.workflow(r.council.id, 'kit', 'api')!.schema).toBe('council/workflow.v1');
    });
    it('of a name nobody knows, that some files could not be read', async () => {
        const r = await rig();
        r.write('docs', { 'package.json': '{ "name": ' });
        expect((await r.propose({ packages: ['@kit/buton'] })).error).toContain('could not read every file of 1');
    });
});

it('a member that came in while the files were read is asked, as one Genie knows nothing of', async () => {
    const r = await rig();
    await r.councils.desk.remove(r.council.id, id('lab'));
    r.world.during = async () => { r.world.during = null; await r.councils.desk.admit(r.council.id, { agent: id('lab'), subjects: { kit: SUBJECTS } }); };
    const { must_vote, ref } = await r.propose();
    expect(must_vote).toEqual(ids('button', 'dialog', 'shop', 'lab'));
    expect(r.store.askedFor(r.council.id, ref)!.seats.at(-1)!.because).toMatchObject([{ kind: 'unread' }]);
});

describe('a new council', () => {
    it('asks by subject unless it is said to look after a package, and whoever asks for one may ask for another rule', () => {
        const input = { preset: 'consent', start: 'all_members', project: 'kit', kind: 'api' } as const;
        expect(rulesFor(input, PERSON)!.workflow).toMatchObject({ ...V2, asks: 'subject' });
        expect(rulesFor({ ...input, asks: 'users' }, PERSON)!.workflow).toMatchObject(V2);
        const plan = (rules: Record<string, unknown>) => askedRules(councilAskOf({ name: 'Kit', decides: 'x', subjects: ['type'], kind: 'api', members: ['button'], preset: 'consent', start: 'all_members', rules }, 'kit', (n) => ({ id: id(n), name: n })), PERSON).workflow;
        expect(plan({}).asks).toBe('subject');
        expect(plan({ asks: 'users' }).asks).toBe('users');
    });
});

describe('AN OLDER GENIE over a council of now', () => {
    const kept = (home: string, sql: string) => { const db = new DatabaseSync(join(runtimeDir(home), 'councils.db'), { readOnly: true }); try { return db.prepare(sql).all() as Record<string, string>[]; } finally { db.close(); } };
    it('finds rules it knows, signed, for the same council: it asks by subject', async () => {
        const r = await rig(), { ref } = await r.propose();
        const set = kept(r.home, "SELECT text FROM events WHERE json_extract(text, '$.type') = 'workflow.set'").map((e) => JSON.parse(e.text!).body), key = await r.store.publicKey();
        expect(set.length).toBeGreaterThan(0);
        for (const { record, second } of set) {
            expect([record.schema, second?.schema, second?.asks]).toEqual(['council/workflow.v1', 'council/workflow.v2', 'users']);
            for (const one of [record, second]) expect(verifyRecord('workflow', one, [key!]).ok).toBe(true);
            // The same rules in both, but for the six it does not know.
            const rules = ({ schema: _s, signature: _g, needs: _n, asks: _a, others: _o, delivery: _d, closes: _c, tells: _t, ...more }: Record<string, unknown>) => more;
            expect(rules(record)).toEqual(rules(second));
        }
        expect(kept(r.home, 'SELECT record FROM workflows').map((w) => JSON.parse(w.record!).schema)).toEqual(set.map(() => 'council/workflow.v1'));
        for (const n of ['button', 'dialog', 'shop'] as const) await r.vote(n, ref);
        await r.notices.tick();
        const { ruling, fault } = (await r.store.ruling(r.council.id, ref))!;
        expect([fault, ruling.workflow.digest, ruling.workflow.second]).toEqual([null, recordDigest(set[0].record), recordDigest(set[0].second)]);
    });
    it('a ruling whose whole rules are not the ones kept here is not sound, though each is signed (CONTROL: before that it is)', async () => {
        const r = await rig();
        await r.store.setWorkflow(r.council.id, { ...r.base, ...V2, extension_hours: 5 });
        const { ref } = await r.propose();
        for (const n of ['button', 'dialog', 'shop'] as const) await r.vote(n, ref);
        await r.notices.tick();
        const fault = async () => (await r.store.ruling(r.council.id, ref))!.fault;
        expect(await fault()).toBeNull();
        const db = new DatabaseSync(join(runtimeDir(r.home), 'councils.db'));
        try { expect(db.prepare('UPDATE workflows_second SET record = (SELECT record FROM workflows_second WHERE version = 1) WHERE version = 2').run().changes).toBe(1); } finally { db.close(); }
        expect(await fault()).toBe('the workflow it was decided under is not the one kept here');
    });
    it('rules it changed are the rules', async () => {
        const r = await rig(), { schema: _s, version, key_id: _k, signature: _g, needs: _n, asks: _a, others: _o, delivery: _d, closes: _c, tells: _t, ...rules } = r.store.workflow(r.council.id, 'kit', 'api')!;
        await r.store.setWorkflow(r.council.id, { ...rules, extension_hours: 5 } as never);
        expect(r.store.workflow(r.council.id, 'kit', 'api')).toMatchObject({ schema: 'council/workflow.v1', version: version + 1, extension_hours: 5 });
        expect(r.store.workflow(r.council.id, 'kit', 'api')!.asks).toBeUndefined();
        expect(r.store.workflow(r.council.id, 'kit', 'api', version)!.asks).toBe('users');
        expect((await r.propose({})).must_vote).toHaveLength(12);
        expect(await r.store.verify()).toEqual({ ok: true });
    });
});
