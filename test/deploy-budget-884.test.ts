import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { budgetUsed, overBudget } from '../src/core/deploy-budget.js';
import type { StepPrice } from '../src/core/deploy-estimate.js';
import { deployNoticeAt } from '../src/core/deploy-notices.js';
import { budgetBook, costBook, type CostsAsked } from '../src/main/deploy-costs.js';
import { readAct } from '../src/main/deploy-protocol.js';
import type { CostReading, ProviderStep } from '../src/main/deploy-provider.js';
import { DeployWatch } from '../src/main/deploy-watch.js';
import { clearWorlds, NOW, pageWorld } from './helpers/deploy-page-world.js';

/** WHAT AN ACCOUNT COSTS AND THE BUDGET ON IT (Tynn #884): read as seldom as the provider asks for, and told at 80% and at 100%. Nothing is ever stopped. */
const dirs: string[] = [];
afterEach(() => { clearWorlds(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const folder = (): string => { const dir = mkdtempSync(join(tmpdir(), 'deploy-budget-')); dirs.push(dir); return dir; };
const usd = (amount: string) => ({ amount, currency: 'USD' }), HOUR = 3_600_000, FROM = '2026-12-01';
const reading = (amount: string): CostReading => ({ from: FROM, to: '2026-12-30', lines: [{ ref: null, day: '2026-12-10', cost: usd(amount) }], asOf: null, kind: 'billed' });

describe('how often a provider is asked what it costs', () => {
    function book(dir = folder()) {
        const clock = { now: NOW }, did = { reads: [] as string[], fails: false, amount: '1.00' }, make = () => costBook(join(dir, 'costs.json'), () => clock.now);
        let costs = make();
        const ask = (over: Partial<CostsAsked> = {}) => { const of: CostsAsked = { accountId: 'a-1', limit: 'a-1', from: FROM, every: 4 * HOUR, ...over }; return costs.read(of, async () => { did.reads.push(of.accountId); return did.fails ? { ok: false, why: 'unreachable', reason: 'It did not answer.' } : { ok: true, costs: reading(did.amount) }; }); };
        return { dir, clock, did, ask, restart: () => { costs = make(); }, last: () => costs.last('a-1', FROM) };
    }

    it('a second question within its time is answered from what was read, with the time of that reading; after a restart too', async () => {
        const b = book();
        const first = await b.ask(); b.clock.now += 3 * HOUR; b.did.amount = '9.00';
        expect([first, await b.ask()]).toEqual([{ ok: true, reading: reading('1.00'), readAt: NOW }, { ok: true, reading: reading('1.00'), readAt: NOW }]);
        b.restart();
        expect([await b.ask(), b.did.reads.length]).toEqual([{ ok: true, reading: reading('1.00'), readAt: NOW }, 1]);
        b.clock.now += HOUR;
        expect(await b.ask()).toMatchObject({ reading: reading('9.00') });
    });

    it('several who ask at the same moment are one reading', async () => {
        const b = book(), all = await Promise.all([b.ask(), b.ask(), b.ask()]);
        expect(b.did.reads).toEqual(['a-1']);
        expect(all[0]).toMatchObject({ ok: true });
        expect([all[1], all[2]]).toEqual([all[0], all[0]]);
    });

    it('what the provider counts together is held together: another account of the same tenant waits, and says so', async () => {
        const b = book(); await b.ask({ limit: 'tenant' });
        expect(await b.ask({ accountId: 'a-2', limit: 'tenant' })).toEqual({ ok: false, reason: 'The provider lets Genie ask for costs only now and then. The next time is in about 4 hours.' });
        expect(b.did.reads).toEqual(['a-1']);
        b.clock.now += 4 * HOUR; expect(await b.ask({ accountId: 'a-2', limit: 'tenant' })).toMatchObject({ ok: true });
    });

    it('CONTROL: accounts that are counted apart do not wait for each other', async () => {
        const b = book(); await b.ask(); expect(await b.ask({ accountId: 'a-2', limit: 'a-2' })).toMatchObject({ ok: true });
    });

    it('one that failed is asked again after a few minutes and not at once; what was known stays, with its time', async () => {
        const b = book(); await b.ask(); b.clock.now += 4 * HOUR; b.did.fails = true;
        expect(await b.ask()).toEqual({ ok: true, reading: reading('1.00'), readAt: NOW });
        await b.ask(); expect(b.did.reads.length).toBe(2);
        b.clock.now += 10 * 60_000; b.did.fails = false; b.did.amount = '2.00';
        expect(await b.ask()).toMatchObject({ reading: reading('2.00') });
        const c = book(); c.did.fails = true;
        expect(await c.ask()).toEqual({ ok: false, reason: 'It did not answer.' });
    });

    it('a sign-in that was refused does not make the new one wait', async () => {
        const costs = costBook(join(folder(), 'costs.json'), () => NOW), of = { accountId: 'a-1', limit: 'a-1', from: FROM, every: 4 * HOUR };
        expect(await costs.read(of, async () => ({ ok: false, why: 'sign-in-again', reason: 'The key was refused.' }))).toEqual({ ok: false, reason: 'The key was refused.' });
        expect(await costs.read(of, async () => ({ ok: true, costs: reading('1.00') }))).toMatchObject({ ok: true });
    });

    it('a new month is another reading, and never shown with the old numbers', async () => {
        const b = book(); await b.ask(); b.did.amount = '0.10';
        expect(await b.ask({ from: '2027-01-01' })).toMatchObject({ reading: reading('0.10') });
        expect(b.last()).toBeNull();
    });

    it('a file that cannot be read is left as it is, and the provider is not asked too early for the lack of it', async () => {
        const b = book(); writeFileSync(join(b.dir, 'costs.json'), '{');
        expect(await b.ask()).toMatchObject({ ok: false, reason: expect.stringContaining('Genie could not read') as string });
        expect([b.did.reads, readFileSync(join(b.dir, 'costs.json'), 'utf8')]).toEqual([[], '{']);
    });
});

describe('a budget', () => {
    it.each([['39.99', 0], ['40.00', 80], ['49.99', 80], ['50.00', 100], ['61', 100]] as const)('$%s of $50 is at %s', (spent, at) => { expect(budgetUsed([usd(spent)], usd('50'))).toBe(at); });
    it('what is spent in another money is not compared', () => { expect(budgetUsed([{ amount: '900', currency: 'EUR' }], usd('50'))).toBe(0); });

    it('is kept over a restart, is another or none when the person says so, and a damaged file is not written over', () => {
        const dir = folder(), file = join(dir, 'budgets.json'), book = budgetBook(file);
        expect([book.get('a-1'), book.set('a-1', usd('50')), budgetBook(file).get('a-1'), book.set('a-1', null), budgetBook(file).get('a-1')]).toEqual([null, { ok: true }, usd('50'), { ok: true }, null]);
        writeFileSync(file, '{'); const broken = budgetBook(file);
        expect([broken.set('a-1', usd('1')).ok, broken.problem()?.startsWith('Genie could not read'), readFileSync(file, 'utf8')]).toEqual([false, true, '{']);
    });

    const price = (monthly: string): StepPrice => ({ known: true, monthly: usd(monthly), once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'x', asOf: '2026-12-30' }), of = { budget: usd('50'), spent: [usd('30')], end: [usd('45')] };
    it('a plan that goes over it says by how much; one that stays within, costs less, or has nothing to compare says nothing', () => {
        expect(overBudget([price('12')], of)).toBe('Over your budget of $50.00 a month: this account comes to about $45.00 this month, and this adds $12.00 a month.');
        expect(overBudget([price('60')], { ...of, spent: null, end: null })).toBe('Over your budget of $50.00 a month: this alone adds $60.00 a month.');
        expect([overBudget([price('5')], of), overBudget([price('-5')], { ...of, end: [usd('70')] }), overBudget([price('12')], { ...of, spent: null, end: null }), overBudget([{ known: false, why: 'x', pricesUrl: 'x' }], of)]).toEqual([null, null, null, null]);
    });

    it('over the protocol it is one amount in one money, or none', () => {
        const act = (budget: unknown) => readAct({ do: 'budget', accountId: 'a-1', budget });
        expect([act(usd('50')), act(null)]).toEqual([{ do: 'budget', accountId: 'a-1', budget: usd('50') }, { do: 'budget', accountId: 'a-1', budget: null }]);
        for (const bad of [undefined, '50', usd('0'), usd('-5'), usd('5e3'), { amount: '5', currency: 'usd' }, { ...usd('5'), more: 1 }]) expect(act(bad), JSON.stringify(bad)).toBeNull();
    });
});

describe('on the page and on the Deck', () => {
    async function set(amount = '1.80') {
        const w = pageWorld(), accountId = await w.connect();
        const watch = new DeployWatch({ deployment: w.deployment, workspaces: () => ['ws-1'], file: join(folder(), 'watch.json'), now: () => w.clock.now, every: () => () => undefined });
        const budget = (to: string | null) => w.act({ do: 'budget', accountId, budget: to === null ? null : usd(to) });
        expect(await budget(amount)).toEqual({ ok: true });
        return { w, accountId, watch, budget };
    }
    const titles = (watch: DeployWatch) => watch.items().map((i) => i.title);

    it('the person sets it; it stands with the account, is written down, and is no way for a workspace without that account', async () => {
        const { w, accountId } = await set();
        expect((await w.page()).accounts[0]!.budget).toEqual(usd('1.80'));
        expect(await w.act({ do: 'budget', accountId, budget: usd('9') }, 'ws-2')).toEqual({ ok: false, reason: 'This workspace has no such cloud account.' });
        const record = await w.host.record('ws-1');
        expect(record.ok && record.csv).toContain('"budget"');
    });

    it('80% is one item, 100% is one more in its place; a dismissed one stays away, and nothing is changed at the provider', async () => {
        const { w, watch, budget, accountId } = await set();
        await watch.look(); await watch.look();
        expect(titles(watch)).toEqual(['Laravel Cloud, Main team: 80% of its budget is used']);
        const [item] = watch.items();
        expect([item!.why, deployNoticeAt(item!)]).toEqual(['$1.50 of $1.80 this month. Genie stops nothing.', { workspaceId: 'ws-1', placeId: null }]);
        watch.dismiss(item!.id); await watch.look(); expect(titles(watch)).toEqual([]);
        await budget('1.50'); await watch.look();
        expect(titles(watch)).toEqual(['Laravel Cloud, Main team: its budget is used up']);
        expect(watch.items()[0]!.why).toBe('$1.50 of $1.50 this month. Nothing is stopped: what runs there goes on running, and goes on costing.');
        await budget(null); expect(titles(watch)).toEqual([]);
        expect([w.did.applied, accountId.length > 0]).toEqual([[], true]);
    });

    it('CONTROL: an account within its budget, or with none, raises nothing; and one without a budget is not asked for its costs', async () => {
        const { watch, budget, w } = await set('100');
        await watch.look(); expect(titles(watch)).toEqual([]);
        const { reads } = w.did, before = reads.costs;
        await budget(null); w.clock.now += 40 * HOUR; await watch.look();
        expect([before, w.did.reads.costs]).toEqual([1, 1]);
    });

    it('a plan over the budget says so in red, on the Deck and on the page', async () => {
        const twelve = { known: true, monthly: usd('12'), once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'its price list', asOf: '2026-12-30' } as const;
        const w = pageWorld({ steps: () => [{ kind: 'create', resource: { kind: 'service', name: 'pricing' }, with: {}, gives: [], price: twelve } as ProviderStep] }), accountId = await w.connect();
        await w.act({ do: 'budget', accountId, budget: usd('5') }); await w.host.costs('ws-1', accountId);
        await w.act({ do: 'add', place: { ...w.place, accountId } });
        expect((await w.page()).plans[0]!.view.budget).toMatch(/^Over your budget of \$5[.]00 a month: this account comes to about \$4[.]65 this month, and this adds \$12[.]00 a month[.]$/);
        await w.act({ do: 'budget', accountId, budget: usd('500') });
        expect((await w.page()).plans[0]!.view.budget).toBeNull();
    });

    it('a part that the provider does not show: the costs are at least so much, for the month\'s end, the budget and the notice too', async () => {
        const twelve = { known: true, monthly: usd('12'), once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'its price list', asOf: '2026-12-30' } as const, notRead = ['The costs of the team Night shift could not be read: this sign-in may not see them.'];
        const w = pageWorld({ notRead, steps: () => [{ kind: 'create', resource: { kind: 'service', name: 'pricing' }, with: {}, gives: [], price: twelve } as ProviderStep] }), accountId = await w.connect();
        const watch = new DeployWatch({ deployment: w.deployment, workspaces: () => ['ws-1'], file: join(folder(), 'watch.json'), now: () => w.clock.now, every: () => () => undefined });
        await w.act({ do: 'budget', accountId, budget: usd('1.80') });
        expect(await w.host.costs('ws-1', accountId)).toMatchObject({ ok: true, costs: { spent: [usd('1.50')], end: null, notRead } });
        await watch.look();
        expect(watch.items()[0]!.why).toBe('At least $1.50 of $1.80 this month. Genie stops nothing.');
        await w.act({ do: 'add', place: { ...w.place, accountId } });
        expect((await w.page()).plans[0]!.view.budget).toContain('this account has cost at least $1.50 this month');
    });

    it('a service that is not in the list while a part of the list could not be read is not known, and not gone', async () => {
        const w = pageWorld({ notRead: ['The group night-shift could not be read: this sign-in may not see it.'] }), accountId = await w.connect();
        await w.act({ do: 'take', accountId, serviceId: 'app-1' });
        const { targets, desk } = w.deployment, id = targets.forWorkspace('ws-1')[0]!.id;
        targets.update(id, { service: { id: 'app-7', kind: 'app', name: 'shop' } });
        for (const done of [await desk.service('ws-1', id), await desk.destroyWant('ws-1', id, ['app-7']), await desk.adopt('ws-1', accountId, 'app-8')]) expect(done).toMatchObject({ ok: false, reason: expect.stringContaining('The group night-shift could not be read') as string });
        expect(await desk.found('ws-1', accountId)).toMatchObject({ ok: true, notRead: [expect.stringContaining('night-shift') as string] });
        expect(await w.host.ask('ws-1', { ask: 'services', accountId })).toMatchObject({ ok: true, notRead: [expect.stringContaining('night-shift') as string] });
    });

    it('budgets that cannot be read are said on the page', async () => {
        const w = pageWorld(); mkdirSync(join(w.home, 'deploy'), { recursive: true }); writeFileSync(join(w.home, 'deploy', 'budgets.json'), '{');
        expect((await w.page()).problem).toContain('budgets');
    });
});
