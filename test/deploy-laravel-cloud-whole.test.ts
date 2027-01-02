import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NewPlace, PagePlan } from '../src/core/deploy-page.js';
import { deployHost } from '../src/main/deploy-host.js';
import { laravelCloud } from '../src/main/deploy-laravel-cloud.js';
import { DeployPageHost } from '../src/main/deploy-page-host.js';
import { laravelCloudAccount } from './fixtures/laravel-cloud-account.js';

/**
 * LARAVEL CLOUD FROM THE FIRST PRESS TO THE LAST (Tynn #879): the real adapter, the real runner, the desk and the page together, over an account
 * that remembers what it was told (fixtures/laravel-cloud-account.ts). What one of them makes, the others must find again.
 */
const KEY = ['canary', 'key', '77c1'].join('-'), REPO = 'https://git.example/team/shop.git', COMMIT = '4f2a91c0'.repeat(5);
const ends: (() => void)[] = [];
afterEach(() => { for (const end of ends.splice(0).reverse()) end(); vi.useRealTimers(); });

async function world() {
    const home = mkdtempSync(join(tmpdir(), 'laravel-whole-')), held = new Map<string, string>(), account = laravelCloudAccount({ key: KEY });
    ends.push(() => rmSync(home, { recursive: true, force: true, maxRetries: 5 }));
    // What the runner waits for between two looks goes by at once.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const hurry = setInterval(() => { vi.advanceTimersByTime(1_000); }, 5);
    ends.push(() => clearInterval(hurry));
    const send: typeof fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (url.host !== 'cloud.laravel.com') throw new Error(`asked elsewhere: ${url.host}`);
        const { status, body } = account.ask(init?.method ?? 'GET', url, typeof init?.body === 'string' ? init.body : '', new Headers(init?.headers).get('authorization'));
        return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    };
    const repos = async () => ({ ok: true as const, repos: [{ name: 'shop', url: REPO, branch: 'main' }] });
    const deployment = deployHost({
        home, adapters: [laravelCloud], fetch: send, repos, agentId: () => null, tell: async () => undefined, log: () => undefined,
        newestCommit: async () => ({ ok: true, commit: COMMIT }), stackAt: async () => ({ ok: false, why: 'unreachable', reason: 'It did not answer.' }),
        keychain: { get: async (n: string) => (held.has(n) ? { kind: 'value', value: held.get(n)! } : { kind: 'missing' }), set: async (n: string, v: string) => { held.set(n, v); return { ok: true }; }, delete: async (n: string) => { held.delete(n); return { ok: true }; } } as never,
    });
    ends.push(() => deployment.stop());
    const host = new DeployPageHost({ deployment, adapters: [laravelCloud], workspaces: () => [{ id: 'ws-1', name: 'shop' }], repos, listen: () => { throw new Error('no browser here'); }, changed: () => undefined });
    const act = async (what: Parameters<DeployPageHost['act']>[1]) => { const done = await host.act('ws-1', what, { open: null }); if (!done.ok) throw new Error(done.reason); return done; };
    const page = async () => { const read = await host.page('ws-1'); if (!read.ok) throw new Error(read.reason); return read.page; };
    const accountId = (await act({ do: 'connect', provider: 'laravel-cloud', how: 'key', key: KEY, workspaces: [] })).accountId!;
    /** The plan that waits, and after the person's yes the end of it. */
    const approved = async (): Promise<{ readonly plan: PagePlan; readonly placeId: string }> => {
        const [plan] = (await page()).plans;
        if (!plan) throw new Error('no plan waits');
        await act({ do: 'approve', planId: plan.id, typed: plan.view.type, manage: false });
        await deployment.runner.quiet(plan.placeId);
        return { plan, placeId: plan.placeId };
    };
    const state = async (placeId: string) => ({ ended: (await page()).ended, service: deployment.targets.get(placeId)?.service ?? null, now: await host.place('ws-1', placeId) });
    return { account, deployment, act, page, approved, state, accountId };
}
const PLACE: Omit<NewPlace, 'accountId'> = { repo: REPO, branch: 'main', folder: null, serviceId: null, name: 'shop', environment: 'production', kind: 'web', build: 'npm run build', start: null, fields: { region: 'eu-central-1', source_control: 'github' }, beside: [], variables: {} };
const DATABASE = { kind: 'database' as const, name: 'shop-db', fields: { region: 'eu-central-1', database_type: 'neon_serverless_postgres', database_version: '17', 'config.cu_min': '0.25', 'config.retention_days': '7' } };
type World = Awaited<ReturnType<typeof world>>;
const theApp = (w: World): string => { w.account.addApp('app-there', 'shop', 'team/shop'); w.account.addEnvironment('env-there', 'app-there', 'production'); w.account.addDeployment('dep-there', 'env-there', 'a'.repeat(40), 'deployment.succeeded', Date.now() - 86_400_000); w.account.live('env-there', 'dep-there'); return 'app-there'; };

describe('Laravel Cloud, the whole way', () => {
    it.each<[string, (w: World) => Partial<NewPlace>, readonly string[]]>([
        ['a new application with a database of its own', () => ({ fresh: [DATABASE] }), ['app', 'database', 'environment', 'service']],
        ['a new environment in an application that was picked', (w) => ({ environment: 'staging', fields: { application: theApp(w), source_control: 'github' } }), ['environment', 'service']],
        ['a worker', () => ({ kind: 'worker', name: 'mailer', start: 'php artisan queue:work', fields: { ...PLACE.fields, size: 'flex-512mb', scaling: 'none', processes: '1' } }), ['app', 'environment', 'service', 'service']],
    ])('%s: made, deployed, seen and destroyed, each a yes of the person', async (_what, over, owns) => {
        const w = await world(), before = new Set(w.account.environments.keys());
        await w.act({ do: 'add', place: { ...PLACE, accountId: w.accountId, ...over(w) } });
        for (const id of w.account.environments.keys()) before.add(id);
        const { placeId } = await w.approved(), made = [...w.account.environments.keys()].filter((id) => !before.has(id));
        expect((await w.state(placeId)).ended).toEqual([]);
        expect(made).toHaveLength(1);

        // The environment is the service: it is found again, nothing ran in it yet, and the next deploy is a first one.
        const fresh = await w.state(placeId);
        expect(fresh.service).toMatchObject({ id: made[0], kind: 'environment' });
        expect(fresh.now).toMatchObject({ ok: true, now: { health: { state: 'grey', why: 'Nothing has been deployed here yet.' }, deploys: [] } });
        expect(w.deployment.targets.get(placeId)!.deployedBefore).toBe(false);

        await w.act({ do: 'deploy', placeId, commit: null });
        await w.approved();
        const live = await w.state(placeId);
        expect(live.ended).toEqual([]);
        expect(live.now).toMatchObject({ ok: true, now: { health: { state: 'green' }, deploys: [{ commit: COMMIT, state: 'live' }] } });
        expect(w.deployment.targets.get(placeId)!.deployedBefore).toBe(true);
        expect(w.account.calls.filter((c) => c.includes(`commit_hash=${COMMIT}`) && c.includes(' POST '))).toHaveLength(1);

        // What is its own can go, and nothing of anybody else.
        const own = live.now.ok ? live.now.now.own : [], others = () => [...w.account.environments.keys()].filter((id) => id !== made[0]).sort(), theirs = others();
        expect(own.map((o) => o.kind).sort()).toEqual([...owns].sort());
        await w.act({ do: 'destroy', placeId, ids: own.filter((o) => o.kind !== 'service').map((o) => o.id) });
        const { plan } = await w.approved();
        expect(plan.view.type).toEqual(expect.arrayContaining(own.filter((o) => o.kind === 'database' || o.kind === 'app').map((o) => o.name)));
        expect((await w.state(placeId)).ended).toEqual([]);
        expect(w.account.environments.has(made[0]!)).toBe(false);
        expect(others()).toEqual(theirs);
        expect(w.account.databases.size).toBe(0);
        expect([...w.account.apps.keys()]).toEqual(owns.includes('app') ? [] : ['app-there']);
        expect(w.deployment.targets.get(placeId)).toMatchObject({ service: null, deployedBefore: false });

        expect(w.account.unknown).toEqual([]);
        expect(w.account.wrong).toEqual([]);
    }, 60_000);

    it('destroying the application alone takes its environment with it, and the place has no service any more', async () => {
        const w = await world();
        await w.act({ do: 'add', place: { ...PLACE, accountId: w.accountId } });
        const { placeId } = await w.approved(), { now } = await w.state(placeId), app = now.ok ? now.now.own.find((o) => o.kind === 'app') : undefined;
        expect(app).toMatchObject({ name: 'shop' });
        await w.act({ do: 'destroy', placeId, ids: [app!.id] });
        await w.approved();
        expect([w.account.apps.size, w.account.environments.size]).toEqual([0, 0]);
        expect(w.deployment.targets.get(placeId)).toMatchObject({ service: null, deployedBefore: false });
    }, 60_000);

    it('destroying the application alone leaves its database, and the card the person reads says so', async () => {
        const w = await world();
        await w.act({ do: 'add', place: { ...PLACE, accountId: w.accountId, fresh: [DATABASE] } });
        const { placeId } = await w.approved(), { now } = await w.state(placeId), app = now.ok ? now.now.own.find((o) => o.kind === 'app') : undefined;
        await w.act({ do: 'destroy', placeId, ids: [app!.id] });
        const { plan } = await w.approved();
        expect(plan.view.steps.flatMap((x) => x.also).join(' ')).toContain('It leaves the database “shop-db”, which may go on costing. If nothing else needs it, remove it at https://cloud.laravel.com');
        expect([w.account.apps.size, w.account.databases.size]).toEqual([0, 1]);
        expect(w.account.unknown).toEqual([]);
    }, 60_000);

    it('a database that another environment uses stays, and its own environment can still go', async () => {
        const w = await world();
        await w.act({ do: 'add', place: { ...PLACE, accountId: w.accountId, fresh: [DATABASE] } });
        const { placeId } = await w.approved(), [database] = [...w.account.databases.keys()];
        theApp(w); w.account.connect('env-there', database!);
        const refused = await w.act({ do: 'destroy', placeId, ids: [database!] }).catch((error: Error) => error.message);
        expect(refused).toMatch(/^Another environment uses the database “shop-db” too[.]/);
        expect((await w.page()).plans).toEqual([]);
        expect(w.account.databases.size).toBe(1);
    }, 60_000);
});
