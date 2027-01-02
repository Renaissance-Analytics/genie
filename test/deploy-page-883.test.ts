import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { agoWords, allCostsWords, backTo, folderWords, inOrder, monthEnd, placeState, runsHere, settingLines, type AccountCosts, type FoundService, type Light, type PlaceNow, type SeenDeploy } from '../src/core/deploy-page.js';
import { DEPLOY_METHODS, type CallContext } from '../src/core/remote-protocol.js';
import { answerDeploy, readAct } from '../src/main/deploy-protocol.js';
import { repoAt } from '../src/core/repo-address.js';
import { repoNamed } from '../src/main/workspace-repos.js';
import type { ServiceReading } from '../src/main/deploy-provider.js';
import { clearWorlds, COMMIT, ENGINES_REPO, filesText, KEY, NOW, pageWorld, SHOP_REPO } from './helpers/deploy-page-world.js';

/** DEPLOYMENT'S PAGE (Tynn #883): its words, its host and its way over the protocol. The providers are stand-ins. */
afterEach(clearWorlds);

const seen = (over: Partial<PlaceNow> = {}): PlaceNow => ({ health: { state: 'green', why: '', at: NOW }, deploys: [], url: null, pageUrl: null, logs: { build: true, run: true }, own: [], ...over });
const dep = (id: string, state: SeenDeploy['state'], goBack = false): SeenDeploy => ({ id, commit: null, state, at: NOW, why: null, goBack });
const made = { made: true, working: false };

describe('how a place is', () => {
    it.each([
        ['it answers and nothing is wrong', made, seen(), false, 'green', 'Healthy'],
        ['nobody asked yet', made, null, false, 'grey', 'Not known'],
        ['the provider does not say', made, seen({ health: { state: 'grey', why: '', at: NOW }, deploys: null }), false, 'grey', 'Not known'],
        ['nothing was ever deployed there', made, seen({ health: { state: 'grey', why: '', at: NOW } }), false, 'grey', 'Not deployed'],
        ['a deploy goes on', made, seen({ deploys: [dep('b', 'building'), dep('a', 'live')] }), false, 'amber', 'Deploying'],
        ['the newest did not get there', made, seen({ deploys: [dep('b', 'failed'), dep('a', 'live')] }), false, 'red', 'Deploy failed'],
        ['it does not answer', made, seen({ health: { state: 'red', why: '', at: NOW } }), true, 'red', 'Does not answer'],
        ['a plan waits', made, seen(), true, 'amber', 'Waits for you'],
        ['it is not made', { made: false, working: false }, null, false, 'grey', 'Not made yet'],
    ] as const)('%s', (_what, place, now, waits, light, says) => { expect(placeState(place, now, waits)).toMatchObject({ light, says }); });

    it('it goes back to the newest older one that can be put live again', () => {
        expect(backTo(seen({ deploys: [dep('d', 'failed', true), dep('c', 'live'), dep('b', 'replaced'), dep('a', 'replaced', true)] }))?.id).toBe('a');
        expect(backTo(seen({ deploys: [dep('c', 'failed', true)] }))).toBeNull();
    });

    it('what is broken stands first, and nothing moves once the page is open', () => {
        const places = [{ id: 'a' }, { id: 'b' }, { id: 'c' }], light = (of: Record<string, Light>) => (p: { id: string }): Light => of[p.id]!;
        const first = inOrder(places, light({ a: 'green', b: 'amber', c: 'red' }), []).map((p) => p.id);
        expect(first).toEqual(['c', 'b', 'a']);
        expect(inOrder([...places, { id: 'd' }], light({ a: 'red', b: 'green', c: 'green', d: 'red' }), first).map((p) => p.id)).toEqual(['c', 'b', 'a', 'd']);
        expect(inOrder(places, light({ a: 'red', b: 'green', c: 'amber' }), ['b', 'c', 'a']).map((p) => p.id)).toEqual(['b', 'c', 'a']);
    });
});

describe('money', () => {
    const usd = (amount: string) => [{ amount, currency: 'USD' }];
    const costs = (over: Partial<AccountCosts> = {}): AccountCosts => ({ spent: usd('10'), end: usd('31'), asOf: null, readAt: NOW, places: {}, ...over });
    it('an unknown cost is said, and never counted as nothing', () => {
        expect(allCostsWords([costs(), costs()])).toBe('$20.00 this month, about $62 by month end');
        expect(allCostsWords([costs(), null])).toBe('$10.00 this month, 1 cost not known');
        expect(allCostsWords([null, null])).toBe('2 costs not known');
        expect(allCostsWords([costs(), costs({ end: null, notRead: ['x'] })])).toBe('At least $20.00 this month');
        expect(allCostsWords([costs({ spent: [], end: null, notRead: ['x'] })])).toBe('1 cost not known');
    });
    it('a month is guessed from its days, and not from too few', () => {
        expect(monthEnd(usd('10'), '2026-12-10')).toEqual(usd('31'));
        expect(monthEnd(usd('10'), '2026-12-04')).toBeNull();
    });
});

describe('what is typed', () => {
    const service = (url: string, folder: string | null): FoundService => ({ id: 's', name: 's', environment: null, live: true, repo: { url, branch: 'main', folder } });
    it('a folder is the same however it is typed', () => {
        expect(['/a/b/', './a/b', 'a/b', ' a/b '].map(folderWords)).toEqual(['a/b', 'a/b', 'a/b', 'a/b']);
        expect([runsHere(service(SHOP_REPO, 'a'), SHOP_REPO, '/a/'), runsHere(service(SHOP_REPO, null), SHOP_REPO, 'a'), runsHere(service(ENGINES_REPO, 'a'), SHOP_REPO, 'a')]).toEqual([true, false, false]);
    });
    it('the lines of a settings file', () => {
        expect(settingLines('# a comment\nAPP_ENV=production\nexport KEY="a b#c"\n\nEMPTY=\nURL=https://a.example/?x=1 # why\nnot a line')).toEqual([['APP_ENV', 'production'], ['KEY', 'a b#c'], ['EMPTY', ''], ['URL', 'https://a.example/?x=1']]);
    });
    it('a time ago', () => { expect([agoWords(NOW - 5_000, NOW), agoWords(NOW - 120_000, NOW), agoWords(NOW - 26 * 3_600_000, NOW), agoWords(null, NOW)]).toEqual(['just now', '2 min ago', '1 day ago', '']); });
});

describe('the repositories of a workspace', () => {
    it('that cannot be read are said, and not taken for none', async () => {
        const w = pageWorld();
        expect(await w.page()).toMatchObject({ repos: [{ name: 'shop' }, { name: 'engines' }], reposProblem: null });
        w.repos.now = { ok: false, reason: 'Genie could not read which repositories this workspace has.' };
        expect(await w.page()).toMatchObject({ repos: [], reposProblem: 'Genie could not read which repositories this workspace has.' });
    });
    it('what a service that is there is to run from now on is a branch and a folder there can be', async () => {
        const w = pageWorld(), accountId = await w.connect();
        for (const [over, why] of [[{ branch: 'ma..in' }, 'This cannot be the name of a branch.'], [{ folder: '../up' }, 'The folder is a path inside the repository']] as const) {
            expect(await w.act({ do: 'add', place: { ...w.place, accountId, serviceId: 'app-1', name: 'shop', fields: {}, ...over } })).toMatchObject({ ok: false, reason: expect.stringContaining(why) as string });
        }
        expect((await w.page()).places).toEqual([]);
    });
    it('one repository is found by any of its addresses, and named as the workspace has it', () => {
        const repos = [{ name: 'shop', url: SHOP_REPO, branch: null }];
        expect(repoAt(repos, 'git@git.example:team/shop.git')?.name).toBe('shop');
        expect([repoNamed(repos, 'git@git.example:team/shop.git'), repoNamed(repos, ENGINES_REPO)]).toEqual([{ name: 'shop', url: SHOP_REPO }, { name: 'engines', url: ENGINES_REPO }]);
    });
});

describe('the host', () => {
    it('a key goes in and never out: not in an answer, a log, the record, or a file', async () => {
        const w = pageWorld({ log: `starting with ${KEY}` }), accountId = await w.connect(), done = await w.act({ do: 'add', place: { ...w.place, accountId, repo: SHOP_REPO, folder: null, serviceId: 'app-1', name: 'shop', fields: {}, variables: { DB_PASSWORD: `${KEY}-of-the-shop` } } });
        expect(done).toMatchObject({ ok: true, planId: expect.any(String) as string });
        const page = await w.page(), log = await w.host.logs('ws-1', page.places[0]!.id, null, null), record = await w.host.record('ws-1');
        expect([...w.held.values()].join()).toContain(KEY);
        for (const text of [JSON.stringify([w.said, page, log, record]), filesText(w.home)]) expect(text).not.toContain(KEY);
        expect(JSON.stringify(log)).toContain('starting with');
        expect(record).toMatchObject({ ok: true, csv: expect.stringContaining('"connect"') as string });
    });

    it('a log that has a private key over many lines is shown without it, line for line; one that cannot be cleaned is not shown', async () => {
        const body = 'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj', w = pageWorld({ log: ['starts', '-----BEGIN PRIVATE KEY-----', body, 'dGhlLWVuZA==', '-----END PRIVATE KEY-----', 'goes on'] }), accountId = await w.connect();
        await w.act({ do: 'take', accountId, serviceId: 'app-1' });
        const id = (await w.page()).places[0]!.id, log = await w.host.logs('ws-1', id, null, null);
        expect(log.ok && log.page.lines.map((l) => l.text)).toEqual(['starts', ...Array.from({ length: 4 }, () => '[redacted]'), 'goes on']);
        w.locked.now = true;
        expect(await w.host.logs('ws-1', id, null, null)).toMatchObject({ ok: false, reason: expect.stringContaining('could not read the sign-in') as string });
    });
    it('what the person asks for waits for their yes, and nothing is changed before it', async () => {
        const w = pageWorld(), accountId = await w.connect(), done = await w.act({ do: 'add', place: { ...w.place, accountId } });
        const planId = (done as { planId: string }).planId, page = await w.page();
        expect([page.places.map((p) => [p.name, p.made, p.repo]), page.plans.map((p) => [p.id, p.mine]), w.did.applied]).toEqual([[['pricing', false, { name: 'engines', url: ENGINES_REPO, branch: 'main', folder: 'pricing' }]], [[planId, true]], []]);
        expect(w.did.wants[0]).toMatchObject({ kind: 'be', spec: { name: 'pricing', environment: 'Staging', fields: { size: 's-1' }, build: null } });
        expect((await w.host.act('ws-2', { do: 'approve', planId, typed: [], manage: false }, w.away)).ok).toBe(false);
        expect(w.did.applied).toEqual([]);
        expect(await w.act({ do: 'approve', planId, typed: [], manage: false })).toMatchObject({ ok: true });
        await w.deployment.runner.quiet(page.places[0]!.id);
        expect(w.did.applied).toEqual(['create pricing']);
    });

    it('places that cannot be read are said, and are not an empty page', async () => {
        const w = pageWorld(), file = join(w.home, 'deploy', 'targets.json');
        mkdirSync(join(w.home, 'deploy'), { recursive: true });
        writeFileSync(file, 'half');
        expect((await w.page()).problem).toContain('Genie could not read');
        const accountId = await w.connect();
        expect(await w.act({ do: 'add', place: { ...w.place, accountId } })).toMatchObject({ ok: false, reason: expect.stringContaining('Genie could not read') as string });
        expect(readFileSync(file, 'utf8')).toBe('half');
    });

    it('a plan says which agent of this workspace asked for it; one from elsewhere, and the person, is none', async () => {
        const w = pageWorld(), accountId = await w.connect();
        await w.act({ do: 'add', place: { ...w.place, accountId } });
        const item = w.deployment.runner.items('ws-1')[0]!, items = vi.spyOn(w.deployment.runner, 'items');
        const by = async (who: typeof item.by) => { items.mockReturnValue([{ ...item, by: who }]); return (await w.page()).plans.map((p) => p.agent); };
        expect([await by(item.by), await by({ kind: 'agent', name: 'atlas', workspace: 'ws-1' }), await by({ kind: 'agent', name: 'atlas', workspace: 'ws-2' }), await by({ kind: 'genie' })]).toEqual([[null], ['atlas'], [null], [null]]);
    });

    it('a no to a new place leaves nothing in the list', async () => {
        const w = pageWorld(), accountId = await w.connect(), done = await w.act({ do: 'add', place: { ...w.place, accountId } });
        await w.act({ do: 'reject', planId: (done as { planId: string }).planId });
        expect([(await w.page()).places, (await w.page()).plans]).toEqual([[], []]);
    });

    it('one that runs this repository already is only deployed; another becomes it', async () => {
        const w = pageWorld(), accountId = await w.connect();
        await w.act({ do: 'add', place: { ...w.place, accountId, repo: SHOP_REPO, folder: null, serviceId: 'app-1', name: 'shop', fields: {} } });
        expect(w.did.wants.at(-1)).toEqual({ kind: 'deploy', commit: COMMIT });
        const b = pageWorld(), other = await b.connect();
        await b.act({ do: 'add', place: { ...b.place, accountId: other, serviceId: 'app-1', name: 'shop', start: 'node .' } });
        expect(b.did.wants.at(-1)).toMatchObject({ kind: 'be', spec: { repo: { url: ENGINES_REPO }, start: 'node .' } });
    });

    it('changing one that is there asks for only what is given, and holds a password nowhere', async () => {
        const w = pageWorld(), accountId = await w.connect();
        await w.act({ do: 'add', place: { ...w.place, accountId, repo: SHOP_REPO, folder: null, serviceId: 'app-1', name: 'shop', fields: {} } });
        const { id, kind } = (await w.page()).places[0]!;
        expect(kind).toBeNull();
        expect(await w.act({ do: 'change', placeId: id, change: { kind: 'worker', build: null, start: null, fields: { size: 's-2' }, beside: [], variables: { TOKEN: `${KEY}-two` } } })).toMatchObject({ ok: true, planId: expect.any(String) as string });
        expect(w.did.wants.at(-1)).toMatchObject({ kind: 'be', spec: { name: 'shop', kind: 'worker', start: null, fields: { size: 's-2' }, env: [{ name: 'TOKEN', secret: true }] } });
        expect((await w.page()).places[0]!.kind).toBe('worker');
        expect([JSON.stringify(w.said), filesText(w.home)].filter((x) => x.includes(KEY))).toEqual([]);
        expect((await w.act({ do: 'change', placeId: id, change: { kind: 'web', build: null, start: null, fields: {}, beside: [], variables: {} } }, 'ws-2')).ok).toBe(false);
    });

    it('a database that is there is connected as the provider names it, and of what was typed only what it asks for is taken', async () => {
        const w = pageWorld(), accountId = await w.connect();
        expect(await w.host.ask('ws-1', { ask: 'beside', accountId })).toEqual({ ok: true, makes: ['database', 'domain'], there: [{ id: 'db-9', kind: 'database', name: 'ledger', says: 'Postgres 17', asks: [{ field: 'variable', label: 'Its variable', kind: 'text', needed: true }] }] });
        const add = (id: string) => w.act({ do: 'add', place: { ...w.place, accountId, beside: [{ id, fields: { variable: 'DATABASE_URL', size: 'huge' } }] } });
        expect(await add('db-9')).toMatchObject({ ok: true, planId: expect.any(String) as string });
        expect(w.did.wants.at(-1)).toMatchObject({ kind: 'be', spec: { resources: [{ kind: 'database', name: 'ledger', fields: { size: 'as-it-is', variable: 'DATABASE_URL' } }] } });
        const places = (await w.page()).places.length;
        expect(await add('db-gone')).toEqual({ ok: false, reason: 'A database or cache you picked is not there any more. Pick again.' });
        expect((await w.page()).places).toHaveLength(places);
        expect((await w.host.ask('ws-2', { ask: 'beside', accountId })).ok).toBe(false);
    });

    it('a service comes on the list as it is: nothing is planned and nothing is changed there', async () => {
        const w = pageWorld(), accountId = await w.connect();
        expect(await w.act({ do: 'take', accountId, serviceId: 'app-1' })).toEqual({ ok: true });
        const page = await w.page();
        expect([page.places.map((p) => [p.name, p.unmanaged]), page.plans, w.did.wants, w.did.applied]).toEqual([[['shop', true]], [], [], []]);
        expect((await w.act({ do: 'take', accountId, serviceId: 'app-1' }, 'ws-2')).ok).toBe(false);
    });

    it('a service that is taken over was deployed to before when anything ever ran there, whatever runs now; when that cannot be read it is not taken', async () => {
        const shop = { ref: { id: 'env-1', kind: 'environment', name: 'shop' }, environment: 'Production', production: true, repo: { url: SHOP_REPO, branch: 'main', folder: null }, url: null, pageUrl: null, region: null, resources: [], lastDeploy: null } as unknown as ServiceReading;
        const taken = async (setup: Parameters<typeof pageWorld>[0]) => { const w = pageWorld({ services: [shop], ...setup }), accountId = await w.connect(), done = await w.act({ do: 'take', accountId, serviceId: 'env-1' }); return [done.ok, w.deployment.targets.atAccount(accountId).map((t) => t.deployedBefore)]; };
        expect([await taken({}), await taken({ deploysOf: { 'env-1': [] } }), await taken({ deploysFail: 'It did not answer.' })]).toEqual([[true, [true]], [true, [false]], [false, []]]);
    });

    it('what is beside a service comes in as its id and what it asks for, and as nothing else', () => {
        const act = (beside: unknown) => readAct({ do: 'change', placeId: 'p', change: { kind: 'web', build: null, start: null, fields: {}, beside, variables: {} } });
        expect(act([{ id: 'db', fields: { variable: 'X' } }])).toMatchObject({ change: { beside: [{ id: 'db', fields: { variable: 'X' } }] } });
        for (const wrong of [undefined, {}, [{ id: 'db' }], [{ id: 1, fields: {} }], [{ id: 'db', fields: {}, kind: 'bucket' }]]) expect(act(wrong)).toBeNull();
    });

    it('a service that is there is offered with the workspace\'s own address of its repository', async () => {
        const w = pageWorld(), accountId = await w.connect();
        expect(await w.host.ask('ws-1', { ask: 'services', accountId })).toMatchObject({ ok: true, services: [{ id: 'app-1', repo: { url: SHOP_REPO } }] });
    });

    it('an account is offered only where the person said', async () => {
        const w = pageWorld(), accountId = await w.connect('laravel-cloud', ['ws-9']);
        expect([(await w.page()).accounts.map((a) => a.workspaces), (await w.page('ws-2')).accounts]).toEqual([[['ws-1']], []]);
        for (const what of [{ do: 'disconnect', accountId }, { do: 'share', accountId, workspaces: ['ws-2'] }, { do: 'add', place: { ...w.place, accountId } }] as const) expect((await w.act(what, 'ws-2')).ok, what.do).toBe(false);
        expect(await w.act({ do: 'share', accountId, workspaces: ['ws-1', 'ws-2', 'ws-9'] })).toEqual({ ok: true });
        expect((await w.page('ws-2')).accounts[0]!.workspaces).toEqual(['ws-1', 'ws-2']);
    });

    it('saving where an account is offered keeps a workspace that sleeps, which this page cannot show', async () => {
        const w = pageWorld(), accountId = await w.connect();
        w.deployment.accounts.update(accountId, { workspaces: ['ws-1', 'ws-2', 'ws-asleep'] });
        expect(await w.act({ do: 'share', accountId, workspaces: ['ws-1'] })).toEqual({ ok: true });
        expect(w.deployment.accounts.list().find((a) => a.id === accountId)!.workspaces).toEqual(['ws-1', 'ws-asleep']);
    });

    it('whatever the rules are, each press of the person shows its plan first, and destroying needs the name typed', async () => {
        const w = pageWorld(), accountId = await w.connect();
        await w.act({ do: 'take', accountId, serviceId: 'app-1' });
        const placeId = (await w.page()).places[0]!.id;
        w.deployment.targets.update(placeId, { managed: true });
        const own = { deeds: { again: 'alone', back: 'alone', first: 'alone', make: 'alone', change: 'alone', set: 'alone', tidy: 'alone' }, notKnown: 'alone', over: { amount: { amount: '0', currency: 'USD' }, then: 'alone' } } as const;
        expect(await w.act({ do: 'rules', for: { of: 'workspace' }, was: {}, own })).toEqual({ ok: true });
        for (const press of [{ do: 'deploy', placeId, commit: null }, { do: 'change', placeId, change: { kind: 'web', build: null, start: 'node .', fields: {}, beside: [], variables: {} } }] as const) expect(await w.act(press), press.do).toMatchObject({ ok: true, planId: expect.any(String) as string });
        const destroy = await w.act({ do: 'destroy', placeId, ids: ['db-1'] }), { planId } = destroy as { planId: string };
        expect(planId).toEqual(expect.any(String));
        expect(await w.act({ do: 'approve', planId, typed: [], manage: false })).toMatchObject({ ok: false, reason: expect.stringContaining('type the name') as string });
        expect(w.did.applied).toEqual([]);
    });

    it('what a provider does not say is not known, with why; it is no empty list', async () => {
        const w = pageWorld({ deploysFail: 'It did not answer.' }), accountId = await w.connect();
        await w.act({ do: 'add', place: { ...w.place, accountId, repo: SHOP_REPO, folder: null, serviceId: 'app-1', name: 'shop', fields: {} } });
        const place = (await w.page()).places[0]!;
        expect(await w.host.place('ws-1', place.id)).toMatchObject({ ok: true, now: { deploys: null, health: { state: 'green' }, url: 'https://shop.example', own: [{ id: 'app-1' }, { id: 'db-1' }] } });
        expect(await w.host.costs('ws-1', accountId)).toMatchObject({ ok: true, costs: { spent: [{ amount: '1.50', currency: 'USD' }], places: { [place.id]: { days: [1.5] } } } });
        expect((await w.host.place('ws-2', place.id)).ok).toBe(false);
    });

    it('a rule set from an older window puts nothing back', async () => {
        const w = pageWorld(), of = { of: 'workspace' } as const, never = { deeds: { destroy: 'never' } } as const;
        expect(await w.act({ do: 'rules', for: of, was: {}, own: never })).toEqual({ ok: true });
        expect(await w.act({ do: 'rules', for: of, was: {}, own: { deeds: { make: 'alone' } } })).toMatchObject({ ok: false, reason: expect.stringContaining('changed somewhere else') as string });
        expect((await w.page()).rules?.workspace).toEqual(never);
        expect(await w.act({ do: 'rules', for: of, was: never, own: {} })).toEqual({ ok: true });
    });

    it('rules that something else wrote: the page says what stands there, none counts, and once gone through they are the person\'s again', async () => {
        const w = pageWorld(), accountId = await w.connect(), file = join(w.home, 'deploy', 'rules.json');
        await w.act({ do: 'add', place: { ...w.place, accountId } });
        const id = (await w.page()).places[0]!.id;
        expect((await w.page()).rulesFound).toBeNull();
        writeFileSync(file, JSON.stringify({ rules: [{ place: { workspaceId: 'ws-1', of: 'workspace' }, own: { deeds: { make: 'alone', back: 'never' } } }, { place: { workspaceId: 'ws-1', of: 'target', targetId: id }, own: { notKnown: 'alone' } }] }));
        expect(await w.page()).toMatchObject({ rules: null, rulesWhy: 'elsewhere', rulesFound: { workspace: { deeds: { make: 'alone', back: 'never' } }, places: { [id]: { notKnown: 'alone' } } } });
        expect(await w.act({ do: 'rules-again' })).toEqual({ ok: true });
        expect(await w.page()).toMatchObject({ rules: { workspace: { deeds: { back: 'never' } }, places: {} }, rulesFound: null });
    });

    it('two windows set a rule of one place at the same time: the second is told, and nothing of the first is lost; of two places both hold', async () => {
        const w = pageWorld(), of = { of: 'workspace' } as const, repo = { of: 'repo', repo: SHOP_REPO } as const, owner = { workspaceId: null, readonly: false, isOwner: true, origin: 'local-window' } as unknown as CallContext;
        const [here, remote] = await Promise.all([w.act({ do: 'rules', for: of, was: {}, own: { deeds: { make: 'never' } } }), answerDeploy(w.host, 'deploy.act', ['ws-1', { do: 'rules', for: of, was: {}, own: { deeds: { make: 'alone' } } }], owner)]);
        expect([here, remote]).toMatchObject([{ ok: true }, { ok: false, reason: expect.stringContaining('changed somewhere else') as string }]);
        const both = await Promise.all([w.act({ do: 'rules', for: of, was: { deeds: { make: 'never' } }, own: { notKnown: 'never' } }), w.act({ do: 'rules', for: repo, was: {}, own: { deeds: { first: 'never' } } })]);
        expect([both, (await w.page()).rules]).toMatchObject([[{ ok: true }, { ok: true }], { workspace: { notKnown: 'never' }, repos: { [SHOP_REPO]: { deeds: { first: 'never' } } } }]);
    });

    it('a sign-in in the browser needs the person at this computer', async () => {
        const w = pageWorld();
        expect(await w.act({ do: 'connect', provider: 'laravel-cloud', how: 'browser', workspaces: [] })).toMatchObject({ ok: false });
    });

    it('a cell of the record is text in a spreadsheet, whatever it starts with', async () => {
        const w = pageWorld(), accountId = await w.connect();
        await w.act({ do: 'add', place: { ...w.place, accountId, name: '=1+1' } });
        expect((await w.host.record('ws-1') as { csv: string }).csv).toContain('"\'=1+1"');
    });
});

describe('over the protocol', () => {
    const owner = { workspaceId: null, readonly: false, isOwner: true, origin: 'local-window' } as unknown as CallContext, guest = { ...owner, isOwner: false, workspaceId: 'ws-1' }, whole = { ...owner, isOwner: false }, looks = { ...owner, readonly: true };
    it('a guest sees how the places of its own workspace are, and no account, plan, rule, cost or log', async () => {
        const w = pageWorld(), accountId = await w.connect();
        await w.act({ do: 'add', place: { ...w.place, accountId } });
        w.deployment.accounts.markSignInAgain(accountId, w.deployment.accounts.list()[0]!.signIn, 'Another team');
        expect((await w.page()).accounts).toMatchObject([{ other: 'Another team', warnings: [{ kind: 'another-account' }] }]);
        const answer = await answerDeploy(w.host, 'deploy.page', ['ws-1'], guest) as { guest: boolean; page: unknown };
        expect(answer).toMatchObject({ ok: true, guest: true, page: { places: [{ name: 'pricing' }], plans: [], rules: null, rulesWhy: null, rulesFound: null, workspaces: [], accounts: [{ label: '', may: [], workspaces: [] }] } });
        expect(JSON.stringify(answer)).not.toMatch(/Main team|Another team/);
        expect(await answerDeploy(w.host, 'deploy.page', ['ws-2'], guest)).toMatchObject({ ok: false });
        for (const method of DEPLOY_METHODS.filter((m) => m !== 'deploy.page' && m !== 'deploy.place')) expect(await answerDeploy(w.host, method, ['ws-1', accountId, null, null], guest), method).toMatchObject({ ok: false });
    });
    it('a window that only reads asks a provider nothing and changes nothing', async () => {
        const w = pageWorld(), accountId = await w.connect();
        expect(await answerDeploy(w.host, 'deploy.act', ['ws-1', { do: 'disconnect', accountId }], looks)).toMatchObject({ ok: false });
        expect(await answerDeploy(w.host, 'deploy.ask', ['ws-1', { ask: 'services', accountId }], looks)).toMatchObject({ ok: false });
        expect((await w.page()).accounts).toHaveLength(1);
    });
    it('somebody the whole computer is shared with sees all of it and changes nothing: the page says whose it is', async () => {
        const w = pageWorld(), accountId = await w.connect();
        await w.act({ do: 'add', place: { ...w.place, accountId } });
        expect(await answerDeploy(w.host, 'deploy.page', ['ws-1'], whole)).toMatchObject({ ok: true, owner: false, guest: false, page: { accounts: [{ label: 'Main team' }] } });
        expect(await answerDeploy(w.host, 'deploy.page', ['ws-1'], guest)).toMatchObject({ ok: true, owner: false, guest: true });
        expect(await answerDeploy(w.host, 'deploy.page', ['ws-1'], owner)).toMatchObject({ ok: true, owner: true });
        expect(await answerDeploy(w.host, 'deploy.record', ['ws-1'], whole)).toMatchObject({ ok: true });
        for (const [method, what] of [['deploy.ask', { ask: 'services', accountId }], ['deploy.act', { do: 'disconnect', accountId }]] as const) {
            expect(await answerDeploy(w.host, method, ['ws-1', what], whole), method).toEqual({ ok: false, reason: 'Only the owner of this computer can do that.' });
            expect(await answerDeploy(w.host, method, ['ws-1', what], owner), method).toMatchObject({ ok: true });
        }
    });
    it('what is not exactly an act is none', () => {
        expect(readAct({ do: 'rules-again', more: 1 })).toEqual({ do: 'rules-again' });
        expect(readAct({ do: 'deploy', placeId: 'p', commit: null })).toEqual({ do: 'deploy', placeId: 'p', commit: null });
        for (const what of [null, {}, { do: 'approve', planId: 'p', typed: [], manage: 'yes' }, { do: 'destroy', placeId: 'p', ids: [] }, { do: 'rules', for: { of: 'workspace' }, own: {} }, { do: 'rules', for: { of: 'workspace' }, was: {}, own: { deeds: { tidy: 'never' } } }, { do: 'anything' }]) expect(readAct(what), JSON.stringify(what)).toBeNull();
    });
});
