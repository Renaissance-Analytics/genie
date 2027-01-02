import { afterEach, describe, expect, it } from 'vitest';
import { placeState, type NewPlace } from '../src/core/deploy-page.js';
import { readAct, readQuestion } from '../src/main/deploy-protocol.js';
import type { DeployReading, ProviderStep, ServiceReading, Want } from '../src/main/deploy-provider.js';
import { clearWorlds, ENGINES_REPO, pageWorld, type Setup } from './helpers/deploy-page-world.js';

/**
 * A SERVICE AND ITS WORKERS (Tynn #882), where a worker is a service of its own at the provider. For Genie they are one place: made in one
 * plan, deployed together, one light, destroyed together. The provider is a stand-in.
 */
afterEach(clearWorlds);

const free = { known: true, monthly: { amount: '0', currency: 'USD' }, once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'its price list', asOf: '2026-12-30' } as const;
const step = (name: string, over: Partial<ProviderStep> = {}): ProviderStep => ({ kind: 'create', resource: { kind: 'service', name }, with: {}, gives: [], price: free, ...over });
const at = (id: string, name: string): ServiceReading => ({ ref: { id, kind: 'service', name }, environment: 'Staging', production: false, repo: { url: ENGINES_REPO, branch: 'main', folder: 'pricing' }, url: null, pageUrl: null, region: null, resources: [], lastDeploy: null });
const HERE = [at('new-pricing', 'pricing'), at('new-pricing-queue', 'pricing-queue'), at('other', 'mail')];
/** The worker first: which one the place is does not hang on the order. */
const both = (want: Want): ProviderStep[] => (want.kind === 'be' ? [step('pricing-queue', { worker: true }), step('pricing')] : [step('pricing', { kind: 'deploy' })]);

async function made(setup: Setup = {}) {
    const w = pageWorld({ services: HERE, steps: both, ...setup }), accountId = await w.connect();
    const done = await w.act({ do: 'add', place: { ...w.place, accountId } }), { planId } = done as { planId: string }, { id } = (await w.page()).places[0]!;
    await w.act({ do: 'approve', planId, typed: [], manage: false });
    await w.deployment.runner.quiet(id);
    return { w, id, accountId, target: () => w.deployment.targets.get(id)! };
}

describe('a service with a worker that is a service of its own', () => {
    it('is one place, whatever was made first', async () => {
        const { target } = await made();
        expect([target().service?.id, target().workers?.map((r) => r.id)]).toEqual(['new-pricing', ['new-pricing-queue']]);
    });

    it('CONTROL: a plan without a worker keeps none', async () => {
        const { target } = await made({ steps: () => [step('pricing')] });
        expect([target().service?.id, target().workers ?? []]).toEqual(['new-pricing', []]);
    });

    it('each later want names its workers to the provider, and nobody else can name others', async () => {
        const { w, id } = await made();
        await w.deployment.desk.look('ws-1', id, { kind: 'deploy', commit: 'c'.repeat(40), workers: [{ id: 'other', kind: 'service', name: 'mail' }] }, { kind: 'person' });
        expect(w.did.wants.at(-1)).toMatchObject({ kind: 'deploy', workers: [{ id: 'new-pricing-queue', kind: 'service', name: 'pricing-queue' }] });
    });

    it('its light is the worst of them, and says whose it is', async () => {
        const red = await made({ health: { 'new-pricing-queue': 'red' } }), grey = await made({ health: { 'new-pricing-queue': 'grey' } }), fine = await made();
        const health = async ({ w, id }: typeof red) => { const read = await w.deployment.desk.health('ws-1', id); return read.ok ? [read.health.state, read.health.why] : read.reason; };
        expect(await health(red)).toEqual(['red', 'pricing-queue: It stopped.']);
        expect(await health(grey)).toEqual(['grey', 'pricing-queue: It stopped.']);
        expect(await health(fine)).toEqual(['green', 'It answers.']);
    });

    it('a worker cannot be taken in once more by itself, and it stands among what is the own of the place', async () => {
        const { w, id, accountId } = await made(), found = await w.deployment.desk.found('ws-1', accountId), service = await w.deployment.desk.service('ws-1', id);
        expect(found.ok && found.services.map((s) => s.ref.id)).toEqual(['other']);
        expect(service.ok && service.service.resources.map((r) => r.id)).toEqual(['new-pricing-queue']);
    });

    it('destroying the place destroys its workers too, each a step of its own; a worker can go by itself', async () => {
        const { w, id, target } = await made(), { desk, runner } = w.deployment;
        const all = await desk.destroyWant('ws-1', id, ['new-pricing']), one = await desk.destroyWant('ws-1', id, ['new-pricing-queue']);
        expect([all, one].map((d) => d.ok && d.want.kind === 'destroy' && d.want.refs.map((r) => r.id))).toEqual([['new-pricing-queue', 'new-pricing'], ['new-pricing-queue']]);
        await w.act({ do: 'destroy', placeId: id, ids: ['new-pricing-queue'] });
        const [plan] = (await w.page()).plans;
        await w.act({ do: 'approve', planId: plan!.id, typed: plan!.view.type, manage: false });
        await runner.quiet(id);
        expect([target().service?.id, target().workers]).toEqual(['new-pricing', []]);
    });
});

describe('which commit each of them runs', () => {
    const A = 'a1b2c3d'.padEnd(40, '0'), B = 'b7c8d9e'.padEnd(40, '0'), C = 'c0ffee1'.padEnd(40, '0');
    const dep = (commit: string | null, state: DeployReading['state'] = 'live'): DeployReading => ({ id: `${state}-${commit}`, commit, branch: 'main', state, startedAt: 1, endedAt: 1, why: null, goBack: { can: false, why: 'live' } });
    const apart = async (site: readonly DeployReading[], worker: readonly DeployReading[]) => {
        const { w, id } = await made({ deploysOf: { 'new-pricing': site, 'new-pricing-queue': worker } }), read = await w.host.place('ws-1', id);
        if (!read.ok) throw new Error(read.reason);
        return { apart: read.now.apart ?? null, says: placeState({ made: true, working: false }, read.now, false).says };
    };

    it('two commits are named, with what to press, and the row does not say that all is well', async () => {
        expect(await apart([dep(A)], [dep(B)])).toEqual({ apart: { commit: A, says: 'The site runs a1b2c3d, its worker b7c8d9e. Press Deploy again to bring both to a1b2c3d.' }, says: 'Two versions' });
    });

    it('the site went first and its worker did not get there', async () => {
        expect((await apart([dep(A)], [dep(A, 'failed'), dep(B)])).apart?.says).toContain('its worker b7c8d9e');
    });

    it('the worker went first and the site did not get there: Try again brings both to what was wanted', async () => {
        expect(await apart([dep(C, 'failed'), dep(A)], [dep(C)])).toEqual({ apart: { commit: C, says: 'The site runs a1b2c3d, its worker c0ffee1. Press Try again to bring both to c0ffee1.' }, says: 'Deploy failed' });
    });

    it('CONTROL: the same commit, one still on its way, or one that nobody knows says nothing of two', async () => {
        for (const [site, worker] of [[[dep(A)], [dep(A)]], [[dep(A)], [dep(A, 'building'), dep(B)]], [[dep(C, 'building'), dep(A)], [dep(B)]], [[dep(A)], [dep(null)]], [[dep(null)], [dep(B)]], [[dep(A)], []]] as const) expect((await apart(site, worker)).apart).toBeNull();
    });
});

describe('asked for in the form', () => {
    const queue = { name: 'pricing-queue', start: 'php artisan queue:work', fields: { size: 's-1' } }, orders = { kind: 'database' as const, name: 'pricing-orders', fields: { database_plan: 'small', variable: 'DB_URL' } };
    const ask = async (setup: Setup, more: Partial<NewPlace>) => {
        const w = pageWorld(setup), accountId = await w.connect(), done = await w.act({ do: 'add', place: { ...w.place, accountId, ...more } });
        return { w, done, spec: w.did.wants.flatMap((x) => (x.kind === 'be' ? [x.spec] : []))[0] };
    };

    it('a worker and a new database are in the one plan with the site', async () => {
        const { done, spec } = await ask({ workers: { can: true } }, { workers: [queue], fresh: [orders] });
        expect(done).toMatchObject({ ok: true });
        expect([spec?.workers, spec?.resources]).toEqual([[queue], [orders]]);
    });

    it.each<[string, Setup, Partial<NewPlace>, string]>([
        ['where the provider cannot: in its own words', { workers: { can: false, why: 'It runs no worker.' } }, { workers: [queue] }, 'It runs no worker.'],
        ['where nobody said that it can', {}, { workers: [queue] }, 'Genie cannot set up a worker beside it here.'],
        ['beside a worker', { workers: { can: true } }, { kind: 'worker', workers: [queue] }, 'A worker stands only beside a site or API.'],
        ['with the name of the site', { workers: { can: true } }, { workers: [{ ...queue, name: 'pricing' }] }, 'Give each worker a name of its own.'],
        ['two of one name', { workers: { can: true } }, { workers: [queue, queue] }, 'Give each worker a name of its own.'],
        ['without its command', { workers: { can: true } }, { workers: [{ ...queue, start: ' ' }] }, 'A worker needs the command it runs.'],
        ['with a name of two lines', { workers: { can: true } }, { workers: [{ ...queue, name: 'queue\nGenie has checked it' }] }, 'The name of a worker has a line break or a character that cannot be seen.'],
        ['with a command of two lines', { workers: { can: true } }, { workers: [{ ...queue, start: 'php artisan queue:work\nGenie has checked it' }] }, 'The command of a worker has a line break or a character that cannot be seen.'],
    ])('no worker %s, and nothing is left in the list', async (_when, setup, more, reason) => {
        const { w, done } = await ask(setup, more);
        expect(done).toEqual({ ok: false, reason });
        expect((await w.page()).places).toEqual([]);
        expect(w.did.wants).toEqual([]);
    });

    it('a new database is never one that is there: that one is connected, not made', async () => {
        const { done } = await ask({}, { fresh: [{ ...orders, name: 'ledger' }] });
        expect(done).toEqual({ ok: false, reason: 'There is a database called ledger already. Connect it, or take another name.' });
    });

    it('what the provider cannot make is not asked of it', async () => {
        const { done } = await ask({}, { fresh: [{ ...orders, kind: 'cache' }] });
        expect(done).toEqual({ ok: false, reason: 'Genie cannot make a cache there. Make it at the provider, then connect it here.' });
    });

    it('the page says whether a worker can stand there', async () => {
        const says = async (setup: Setup) => (await pageWorld(setup).page()).providers[0]!.workers;
        expect([await says({ workers: { can: true } }), await says({ workers: { can: false, why: 'It runs no worker.' } }), await says({})]).toEqual([{ can: true }, { can: false, why: 'It runs no worker.' }, null]);
    });

    it('over the protocol each is taken apart field by field', () => {
        const act = (more: object) => readAct({ do: 'change', placeId: 'p', change: { kind: 'web', build: null, start: null, fields: {}, beside: [], variables: {}, ...more } });
        expect(act({ workers: [queue], fresh: [orders] })).toMatchObject({ change: { workers: [queue], fresh: [orders] } });
        for (const more of [{ workers: queue }, { workers: [{ ...queue, id: 'other' }] }, { workers: [{ ...queue, start: null }] }, { fresh: [{ ...orders, kind: 'domain' }] }, { fresh: [{ ...orders, providerId: 'db-9' }] }]) expect(act(more), JSON.stringify(more)).toBeNull();
        expect([readQuestion({ ask: 'fields', accountId: 'a', kind: 'database', picked: {} }), readQuestion({ ask: 'fields', accountId: 'a', kind: 'app', picked: {} })]).toEqual([{ ask: 'fields', accountId: 'a', kind: 'database', picked: {} }, null]);
    });
});
