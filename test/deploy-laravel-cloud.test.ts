import { afterEach, describe, expect, it } from 'vitest';
import { laravelCloud as itself } from '../src/main/deploy-laravel-cloud.js';
import { askAt, changing, reading, repoAt, stop, webUrl } from '../src/main/deploy-http.js';
import { NAME_TAKEN, ProviderProblem, type ApplyPorts, type HttpAnswer, type HttpRequest, type ProviderRef, type ProviderSession, type ProviderStep, type TargetSpec, type Want } from '../src/main/deploy-provider.js';
import { ProviderSessions } from '../src/main/deploy-session.js';
import * as cloud from './fixtures/deploy-laravel-cloud.js';
import { reallyAsked } from './fixtures/deploy-asks.js';
import { afterReading, watched } from './fixtures/deploy-watched.js';
import { notSaid } from './helpers/deploy-says-all.js';
import { unclear, UNCLEAR_ANSWERS } from './fixtures/deploy-unclear-answer.js';

/**
 * DEPLOYMENT: LARAVEL CLOUD (Tynn #878, #879). Against STAND-INS written after Laravel Cloud's published API description
 * (test/fixtures/deploy-laravel-cloud.ts), never against a real account: nothing here is a live proof.
 *
 * What must hold: nothing outside `apply` changes anything; what Laravel Cloud did not say stays unknown; what was approved is what is sent;
 * and no env var value, password or key comes back in a step, a reading, a reason or an error.
 */

/** What the host's session throws when there is no answer to give: it goes through the adapter untouched. */
const PROBLEM = new ProviderProblem({ ok: false, why: 'unreachable', reason: 'The provider did not answer.' }, true);
const NOW = Date.parse('2026-12-30T12:00:00Z');
const BASE = 'https://cloud.laravel.com/api';
type Reply = unknown | { status: number; body?: unknown; text?: string; headers?: Record<string, string> } | 'no answer';
/** Stands in for the host's keyed digest. */
const mark = (name: string, value: string) => `mark(${name}:${value.length})`;
const is = (r: unknown): r is { status: number; body?: unknown; text?: string; headers?: Record<string, string> } => typeof r === 'object' && r !== null && 'status' in r;

const sessions: { unexpected: string[] }[] = [];
const watch = watched(itself), laravelCloud = watch.adapter;
afterEach(() => { for (const s of sessions.splice(0)) expect(s.unexpected).toEqual([]); });
/** Whatever a test here is about: what every plan must hold to (test/fixtures/deploy-watched.ts). */
afterEach(() => { expect(watch.silent()).toEqual([]); });

/** Answers from a table of "METHOD /path"; a list is given out one by one, its last one again and again. */
function session(routes: Record<string, Reply>) {
    const sent: { call: string; query: URLSearchParams; body: unknown; headers: Readonly<Record<string, string>>; ownRight: boolean }[] = [];
    const unexpected: string[] = [];
    const turn = new Map<string, number>();
    const http = async (request: HttpRequest): Promise<HttpAnswer> => {
        const url = new URL(request.url);
        const call = `${request.method} ${url.href.startsWith(`${BASE}/`) ? url.pathname.slice('/api'.length) : url.origin + url.pathname}`;
        sent.push({ call, query: url.searchParams, body: typeof request.body === 'string' ? JSON.parse(request.body) : null, headers: request.headers ?? {}, ownRight: request.ownRight === true });
        if (!(call in routes)) { unexpected.push(call); throw new Error('no such stand-in'); }
        let reply = routes[call];
        if (Array.isArray(reply)) { const n = turn.get(call) ?? 0; turn.set(call, n + 1); reply = reply[Math.min(n, reply.length - 1)]; }
        if (reply === 'no answer') throw PROBLEM;
        if (is(reply)) return { status: reply.status, headers: reply.headers ?? {}, text: reply.text ?? (reply.body === undefined ? '' : JSON.stringify(reply.body)) };
        return { status: 200, headers: {}, text: JSON.stringify(reply) };
    };
    const s: ProviderSession = { accountId: 'acc-1', http, signal: new AbortController().signal, now: () => NOW, mark, granted: async () => null, logFile: async () => null };
    sessions.push({ unexpected });
    return { s, sent, changes: () => sent.filter((c) => !/^(GET|HEAD) /.test(c.call)) };
}

const ENV: ProviderRef = { id: 'env-1', kind: 'environment', name: 'Shop production' };
const theEnvironment = (over: Record<string, unknown> = {}, rel: Record<string, unknown> = {}, more: readonly unknown[] = []) => ({ data: cloud.environment(over, rel), included: [cloud.application(), cloud.branch, cloud.instance(), ...more] });
const reads = { 'GET /environments/env-1': theEnvironment(), 'GET /environments/env-1/domains': cloud.page([]) };
/** What Genie looks at before a change, to know afterwards what is new. */
const looks = { 'GET /environments/env-1/deployments': cloud.page([]), 'GET /environments/env-1/queued-deployments': cloud.page([]) };
const nothingThere = { 'GET /applications': cloud.page([]), 'GET /databases/clusters': cloud.page([]), 'GET /caches': cloud.page([]) };

const spec = (over: Partial<TargetSpec> = {}): TargetSpec => ({
    name: 'Shop', environment: 'production', repo: { url: 'https://github.com/acme/shop', branch: 'main', folder: null }, kind: 'web', build: 'composer install', start: null,
    fields: { region: 'eu-central-1' }, resources: [], env: [], ...over,
});
const DB = { kind: 'database' as const, name: 'shop-db', fields: { region: 'eu-central-1', database_type: 'neon_serverless_postgres', database_version: '17', 'config.cu_min': '0.25', 'config.cu_max': '1', 'config.suspend_seconds': '300', 'config.retention_days': '0' } };
const CACHE = { kind: 'cache' as const, name: 'shop-cache', fields: { region: 'eu-central-1', cache_type: 'laravel_valkey', cache_size: 'valkey-flex-250mb', cache_auto_upgrade: 'no', cache_public: 'no' } };
const types = { data: [{ ...cloud.databaseTypes.data[0], config_schema: ['cu_min', 'cu_max', 'suspend_seconds', 'retention_days'].map((name) => ({ name, type: 'number', required: true })) }] };

async function planned(routes: Record<string, Reply>, service: ProviderRef | null, want: Want) {
    const used = session(routes);
    const live = await laravelCloud.live(used.s, service, want);
    if (!live.ok) return { ...used, live, plan: live };
    return { ...used, live, plan: await laravelCloud.plan(used.s, want, live.live) };
}
async function steps(routes: Record<string, Reply>, service: ProviderRef | null, want: Want): Promise<readonly ProviderStep[]> {
    const { plan, changes } = await planned(routes, service, want);
    expect(changes()).toEqual([]);
    if (!plan.ok || !('plan' in plan)) throw new Error(`no plan: ${JSON.stringify(plan)}`);
    return plan.plan.steps;
}
const ports = (made: [number, ProviderRef][] = [], secrets: Record<string, string> = {}, newestCommit: ApplyPorts['newestCommit'] = async () => { throw new Error('the branch is not looked at here'); }): ApplyPorts => ({ secret: async (name) => secrets[name]!, operationKey: 'op-1', made: new Map(made), newestCommit });
const told = (steps: readonly ProviderStep[]) => steps.map((s) => `${s.kind} ${s.resource.kind} ${s.resource.name}`);

describe('Laravel Cloud: the account', () => {
    it('is the organization the key belongs to', async () => {
        const { s } = session({ 'GET /meta/organization': cloud.organization });
        expect(await laravelCloud.identity(s)).toEqual({ ok: true, identity: { id: 'org-1', name: 'Acme' } });
    });

    it('signs with the key from the keychain, and says so when there is none', async () => {
        const way = laravelCloud.ways.find((w) => w.how === 'key')!;
        const host = { http: async () => { throw new Error('nothing is sent to open a key'); }, run: async () => { throw new Error('no tool'); }, now: () => NOW };
        const open = await way.open('a-key', host);
        expect(open.ok && await open.sign({ method: 'GET', url: `${BASE}/meta/token` })).toEqual({ Authorization: 'Bearer a-key' });
        expect(await way.open(null, host)).toMatchObject({ ok: false, why: 'sign-in-again' });
        expect(await way.open('two\r\nlines', host)).toMatchObject({ ok: false, why: 'sign-in-again' });
    });

    const access = async (abilities: string[]) => {
        const { s } = session({ 'GET /meta/token': cloud.token(abilities) });
        const reply = await laravelCloud.probeScopes(s);
        if (!reply.ok) throw new Error(reply.reason);
        return { ...reply.scopes, by: Object.fromEntries(reply.scopes.capabilities.map((c) => [c.capability, c.access])) };
    };
    it('tells what a narrow key may do, by the names Laravel Cloud uses, and what it lacks', async () => {
        const scopes = await access(['application.view', 'environment.view', 'environment_log.view', 'environment_instance.view', 'database_cluster.view', 'cache.view', 'deployment.create']);
        expect(scopes.by).toEqual({ read: 'allowed', costs: 'denied', deploy: 'allowed', provision: 'denied', destroy: 'denied' });
        expect(scopes.capabilities.find((c) => c.capability === 'costs')!.needs).toEqual(['organization_usage.view']);
        expect(scopes).toMatchObject({ tooWide: null, tooWideKnown: true, expiresAt: '2027-06-01T00:00:00Z' });
    });
    it('says that a key can do more than Genie needs', async () => {
        expect((await access(['*'])).by).toEqual({ read: 'allowed', costs: 'allowed', deploy: 'allowed', provision: 'allowed', destroy: 'allowed' });
        expect((await access(['*'])).tooWide).toContain('everything');
        expect((await access(['application.view', 'model_gateway_key.create'])).tooWide).toContain('model_gateway_key.create');
    });
    it('does not guess when the names are none it knows', async () => {
        const scopes = await access(['Full access']);
        expect(new Set(Object.values(scopes.by))).toEqual(new Set(['unknown']));
        expect(scopes).toMatchObject({ tooWide: null, tooWideKnown: false });
    });
});

describe('Laravel Cloud: what is there', () => {
    it('reads every environment of every application, over all pages', async () => {
        const { s, sent } = session({
            'GET /applications': [cloud.page([cloud.application()], [], `${BASE}/applications?page=2`), cloud.page([cloud.application('app-2', 'Blog', 'acme/blog')])],
            'GET /applications/app-1/environments': cloud.page([cloud.environment()], [cloud.branch, cloud.deployment('dep-2', 'deployment.succeeded', { is_rollback_target: false })]),
            'GET /applications/app-2/environments': cloud.page([]),
        });
        const reply = await laravelCloud.services(s);
        expect(reply).toMatchObject({ ok: true, services: [{ ref: { id: 'env-1', kind: 'environment' }, environment: 'production', production: null, repo: { url: 'https://github.com/acme/shop', branch: 'main', folder: null }, url: 'https://shop-production.laravel.cloud', region: 'eu-central-1', lastDeploy: { id: 'dep-2', state: 'live', commit: 'c0ffeedep-2', branch: 'main' } }] });
        expect(sent.map((c) => c.call)).toEqual(['GET /applications', 'GET /applications', 'GET /applications/app-1/environments', 'GET /applications/app-2/environments']);
        expect(JSON.stringify(reply)).not.toContain(cloud.VALUE);
    });
    it('goes to no other host for the next page', async () => {
        const { s } = session({ 'GET /applications': cloud.page([cloud.application()], [], 'https://evil.example.test/api/applications?page=2') });
        expect(await laravelCloud.services(s)).toMatchObject({ ok: false, why: 'not-understood' });
    });

    it('tells a live, a replaced, a failed and a running deployment apart, and which one can be gone back to', async () => {
        const { s } = session({
            'GET /environments/env-1': theEnvironment(),
            'GET /environments/env-1/deployments': cloud.page([cloud.deployment('dep-1', 'deployment.succeeded', { started_at: '2026-12-19T10:00:00Z', is_rollback_target: true }), cloud.deployment('dep-2', 'deployment.succeeded'), cloud.deployment('dep-3', 'build.failed', { started_at: '2026-12-21T10:00:00Z', failure_reason: 'npm failed' }), cloud.deployment('dep-4', 'build.queued', { started_at: null, finished_at: null }), cloud.deployment('dep-5', 'something.new', { started_at: '2026-12-01T10:00:00Z' })]),
        });
        const reply = await laravelCloud.deploys(s, ENV);
        if (!reply.ok) throw new Error(reply.reason);
        expect(reply.deploys.map((d) => [d.id, d.state, d.goBack.can])).toEqual([['dep-4', 'waiting', false], ['dep-3', 'failed', false], ['dep-2', 'live', false], ['dep-1', 'replaced', true], ['dep-5', 'unknown', false]]);
        expect(reply.deploys[1]!.why).toBe('npm failed');
        for (const d of reply.deploys) if (!d.goBack.can) expect(d.goBack.why.length).toBeGreaterThan(10);
    });

    it.each([['running', 'green'], ['hibernating', 'green'], ['deploying', 'amber'], ['stopped', 'red'], ['new-word', 'grey']])('health: %s is %s', async (status, state) => {
        const { s } = session({ 'GET /environments/env-1': theEnvironment({ status }) });
        expect(await laravelCloud.health(s, ENV)).toMatchObject({ ok: true, health: { state, at: NOW } });
    });
    it('health is not known while nothing was ever deployed', async () => {
        const { s } = session({ 'GET /environments/env-1': theEnvironment({}, { currentDeployment: { data: null } }) });
        expect(await laravelCloud.health(s, ENV)).toMatchObject({ ok: true, health: { state: 'grey' } });
    });

    it('gives the log of a deployment, and of the running app from where the last reading ended', async () => {
        const { s, sent } = session({ 'GET /deployments/dep-2': { data: cloud.deployment('dep-2', 'deployment.succeeded') }, 'GET /deployments/dep-2/logs': cloud.deployLogs, 'GET /environments/env-1/logs': { data: ['hello', 'Authorization: Bearer abcdefghijklmnop'] } });
        const built = await laravelCloud.logs(s, ENV, { deployId: 'dep-2' }, null);
        expect(built.ok && built.page.lines.map((l) => l.text)).toEqual(['Build the image: succeeded', 'one', 'two']);
        const first = await laravelCloud.logs(s, ENV, 'running', null);
        expect(first.ok && first.page.lines.map((l) => l.text)).toEqual(['hello', 'Authorization: [redacted]']);
        const next = first.ok ? first.page.next : null;
        await laravelCloud.logs(s, ENV, 'running', next);
        const running = sent.filter((c) => c.call === 'GET /environments/env-1/logs');
        expect(running[1]!.query.get('from')).toBe(running[0]!.query.get('to'));
        expect(running[0]!.query.get('to')).toBe('2026-12-30T12:00:00.000Z');
    });
});

describe('Laravel Cloud: what is not said is not "nothing"', () => {
    const without = (name: string) => ({ ...reads, 'GET /environments/env-1': theEnvironment({}, { [name]: undefined }) });
    const unclear = { ok: false, why: 'not-understood' };
    it('an answer without the live deployment that was asked for is not "nothing was deployed"', async () => {
        expect(await laravelCloud.health(session(without('currentDeployment')).s, ENV)).toMatchObject(unclear);
        expect(await laravelCloud.deploys(session({ ...without('currentDeployment'), 'GET /environments/env-1/deployments': cloud.page([]) }).s, ENV)).toMatchObject(unclear);
    });
    it.each(['database', 'cache', 'secrets', 'instances'])('an answer without its %s is not one that has none', async (name) => {
        const half = { ...reads, 'GET /environments/env-1': theEnvironment({}, { [name]: {} }) };
        for (const one of [without(name), half]) expect(await laravelCloud.live(session(one).s, ENV, { kind: 'be', spec: spec() })).toMatchObject(unclear);
    });
    it('a second page that fails ends the reading, and gives no shorter list', async () => {
        const pages = [cloud.page([cloud.application()], [], `${BASE}/applications?page=2`), { status: 503 }];
        expect(await laravelCloud.services(session({ 'GET /applications': pages, 'GET /applications/app-1/environments': cloud.page([]) }).s)).toMatchObject({ ok: false, why: 'unreachable' });
        expect(await laravelCloud.live(session({ ...nothingThere, 'GET /applications': pages }).s, null, { kind: 'be', spec: spec({ name: 'Another' }) })).toMatchObject({ ok: false, why: 'unreachable' });
    });
    const withDb = (schema: unknown) => ({ 'GET /applications': cloud.page([cloud.application()]), 'GET /applications/app-1/environments': cloud.page([cloud.environment({}, { currentDeployment: { data: null }, database: { data: { type: 'databaseSchemas', id: 'schema-1' } } })], [cloud.branch, schema]) });
    it('names the database cluster by its own name, which is what goes when it is destroyed, and never leaves it out in silence', async () => {
        const DATABASE = { id: 'db-1', kind: 'database', name: 'shop-db' }, clusters = { 'GET /databases/clusters': cloud.page([cloud.database()], [cloud.schema]) };
        const resources = async (routes: Record<string, Reply>) => { const read = await laravelCloud.services(session(routes).s); if (!read.ok) throw new Error(read.reason); return read.services[0]!.resources.filter((x) => x.kind === 'database'); };
        expect(await resources({ ...withDb(cloud.schema), ...clusters })).toEqual([DATABASE]);
        const refused = { ...withDb(cloud.schema), 'GET /databases/clusters': { status: 403, body: { message: 'no' } } };
        expect(await resources(refused)).toEqual([]);
        expect(await laravelCloud.services(session(refused).s)).toMatchObject({ ok: true, notRead: [expect.stringMatching(/^The database of Shop production could not be read: ./)] });
        expect(await laravelCloud.services(session({ ...withDb(cloud.schema), 'GET /databases/clusters': cloud.page([]) }).s)).toMatchObject({ ok: true, notRead: [expect.stringMatching(/^The database of Shop production could not be read: ./)] });
        expect(await laravelCloud.services(session({ ...withDb(cloud.schema), ...clusters }).s)).not.toHaveProperty('notRead');
    });
    it('the application is the own of the one environment that is alone in it, so that none stays behind empty', async () => {
        const own = async (...environments: unknown[]) => { const read = await laravelCloud.services(session({ 'GET /applications': cloud.page([cloud.application()]), 'GET /applications/app-1/environments': cloud.page(environments, [cloud.branch, cloud.deployment('dep-2', 'deployment.succeeded')]) }).s); if (!read.ok) throw new Error(read.reason); return read.services.map((x) => x.resources.filter((r) => r.kind === 'app')); };
        expect(await own(cloud.environment())).toEqual([[{ id: 'app-1', kind: 'app', name: 'Shop' }]]);
        expect(await own(cloud.environment(), { ...cloud.environment({ name: 'staging' }), id: 'env-2' })).toEqual([[], []]);
    });
});

describe('Laravel Cloud: another environment’s deployments', () => {
    const LIST = 'GET /environments/env-1/deployments', next = `${BASE}/environments/env-1/deployments?page=2`;
    const foreign = { data: { ...cloud.deployment('dep-9', 'deployment.succeeded', { is_rollback_target: true }), relationships: { environment: { data: { type: 'environments', id: 'env-9' } } } } };
    it('are not gone back to, and their log is not shown', async () => {
        const routes = { ...reads, 'GET /deployments/dep-9': foreign, 'GET /deployments/dep-9/logs': cloud.deployLogs };
        expect((await planned(routes, ENV, { kind: 'go-back', deployId: 'dep-9' })).plan).toMatchObject({ ok: false, why: 'not-found' });
        const { s, sent } = session(routes);
        expect(await laravelCloud.logs(s, ENV, { deployId: 'dep-9' }, null)).toMatchObject({ ok: false, why: 'not-found' });
        expect(sent.map((c) => c.call)).toEqual(['GET /deployments/dep-9']);
    });
    it('the one that can be gone back to is in the list, however many failed after it', async () => {
        const failed = [cloud.deployment('dep-8', 'build.failed'), cloud.deployment('dep-7', 'build.failed'), cloud.deployment('dep-2', 'deployment.succeeded')], back = cloud.deployment('dep-1', 'deployment.succeeded', { is_rollback_target: true, started_at: '2026-12-01T10:00:00Z' });
        const { s, sent } = session({ 'GET /environments/env-1': theEnvironment(), [LIST]: [cloud.page(failed, [], next), cloud.page([cloud.deployment('dep-2', 'deployment.succeeded')], [], next), cloud.page([back], [], `${next}9`), { status: 503 }] });
        const read = await laravelCloud.deploys(s, ENV);
        expect(read.ok && read.deploys.filter((d) => d.goBack.can).map((d) => d.id)).toEqual(['dep-1']);
        expect(read.ok && read.deploys.map((d) => d.id).sort()).toEqual(['dep-1', 'dep-2', 'dep-7', 'dep-8']);
        expect(sent.filter((c) => c.call === LIST).map((c) => c.query.get('filter[status]'))[1]).toBe('deployment.succeeded');
    });
    it('asks no more pages once it has that one, and not without end where there is none', async () => {
        const asked = async (...pages: unknown[]) => { const { s, sent } = session({ 'GET /environments/env-1': theEnvironment(), [LIST]: pages }); return { read: await laravelCloud.deploys(s, ENV), times: sent.filter((c) => c.call === LIST).length }; };
        expect((await asked(cloud.page([cloud.deployment('dep-1', 'deployment.succeeded', { is_rollback_target: true })], [], next))).times).toBe(1);
        const endless = Array.from({ length: 40 }, (_x, i) => cloud.page([cloud.deployment(`dep-${i}`, 'deployment.succeeded')], [], `${next}${i}`));
        const none = await asked(...endless);
        expect(none.read).toMatchObject({ ok: true });
        expect(none.times).toBeLessThan(10);
    });
    it('a page of them that fails is a failure', async () => {
        const { s } = session({ 'GET /environments/env-1': theEnvironment(), [LIST]: [cloud.page([cloud.deployment('dep-8', 'build.failed')], [], next), { status: 503 }] });
        expect(await laravelCloud.deploys(s, ENV)).toMatchObject({ ok: false, why: 'unreachable' });
    });
});

describe('Laravel Cloud: what it costs', () => {
    it('gives the total of the account, and no amount of a cache or database as if it were what a service costs', async () => {
        const { s } = session({ 'GET /usage': cloud.usage });
        expect(await laravelCloud.costs(s, '2026-12-15', '2026-12-30')).toEqual({ ok: true, costs: { from: '2026-12-10', to: '2027-01-09', kind: 'running', asOf: '2026-12-30T11:00:00Z', lines: [{ ref: null, day: null, cost: { amount: '12.34', currency: 'USD' } }] } });
    });
    it('reads the older periods that were asked for, and no other', async () => {
        const older = { ...cloud.usage, meta: { ...cloud.usage.meta, period: 1 } };
        const { s, sent } = session({ 'GET /usage': [cloud.usage, older] });
        const reply = await laravelCloud.costs(s, '2026-11-20', '2026-11-25');
        expect(reply).toMatchObject({ ok: true, costs: { from: '2026-11-10', to: '2026-12-09', kind: 'billed' } });
        expect(sent.map((c) => c.query.get('period'))).toEqual(['0', '1']);
    });
    it('does not make a total out of a missing one', async () => {
        const { s } = session({ 'GET /usage': { data: { resources: {} }, meta: cloud.usage.meta } });
        expect(await laravelCloud.costs(s, '2026-12-15', '2026-12-30')).toMatchObject({ ok: false, why: 'not-understood' });
    });
});

describe('Laravel Cloud: what can be picked', () => {
    const description = 'GET https://cloud.laravel.com/api-docs/api.json';
    const pick = async (routes: Record<string, Reply>, field: string, picked: Record<string, string> = {}) => {
        const reply = await laravelCloud.choices(session(routes).s, { field, picked });
        if (!reply.ok) throw new Error(reply.reason);
        return reply.choices.listed ? reply.choices.choices.map((c) => c.value) : 'typed';
    };
    it('comes from Laravel Cloud, with no price of ours', async () => {
        expect(await pick({ 'GET /meta/regions': cloud.regions }, 'region')).toEqual(['eu-central-1', 'us-east-1']);
        expect(await pick({ 'GET /instances/sizes': cloud.sizes }, 'size')).toEqual(['flex-512mb', 'flex-1gb']);
        expect(await pick({ 'GET /databases/types': cloud.databaseTypes }, 'database_version', { database_type: 'neon_serverless_postgres' })).toEqual(['16', '17']);
        expect(await pick({ 'GET /databases/types': cloud.databaseTypes }, 'config.cu_min', { database_type: 'neon_serverless_postgres' })).toEqual(['0.25', '0.5']);
        expect(await pick({ 'GET /caches/types': cloud.cacheTypes }, 'cache_size', { cache_type: 'laravel_valkey' })).toEqual(['valkey-flex-250mb']);
        const reply = await laravelCloud.choices(session({ 'GET /meta/regions': cloud.regions }).s, { field: 'region', picked: {} });
        expect(reply).toMatchObject({ ok: true, choices: { listed: true, readAt: NOW, choices: [{ price: null }, { price: null }] } });
    });
    it('reads the versions from the published description, and lets the person type when it is not there', async () => {
        expect(await pick({ [description]: { components: { schemas: { PhpVersion: { enum: ['8.4:1'] } } } } }, 'php_version')).toEqual(['8.4:1']);
        expect(await pick({ [description]: { status: 404 } }, 'php_version')).toBe('typed');
        expect(await pick({ [description]: 'no answer' }, 'node_version')).toBe('typed');
    });
    it('asks for the settings Laravel Cloud wants of the picked kind of database', async () => {
        const reply = await laravelCloud.fields(session({ 'GET /databases/types': cloud.databaseTypes }).s, 'database', { database_type: 'neon_serverless_postgres' });
        expect(reply.ok && reply.fields.map((f) => [f.field, f.kind, f.needed])).toEqual([['database_type', 'choice', true], ['database_version', 'choice', true], ['region', 'choice', true], ['config.cu_min', 'choice', true], ['config.retention_days', 'number', true], ['config.note', 'text', false]]);
        expect(await laravelCloud.fields(session({}).s, 'bucket', {})).toMatchObject({ ok: false, why: 'refused' });
    });
});

describe('Laravel Cloud: a database or cache that is there', () => {
    const stores = { 'GET /databases/clusters': cloud.page([cloud.database(), cloud.database('available', 'db-2')], [cloud.schema]), 'GET /caches': cloud.page([cloud.cache()]) };
    const labels = { 'GET /databases/types': cloud.databaseTypes, 'GET /caches/types': cloud.cacheTypes, 'GET /meta/regions': cloud.regions };
    const listed = async () => { const read = await laravelCloud.beside!.there(session({ ...stores, ...labels }).s); if (!read.ok) throw new Error(read.reason); return read.there; };
    it('is listed in words a person knows, without its address or password', async () => {
        const there = await listed();
        expect(there).toEqual([
            { ref: { id: 'db-1', kind: 'database', name: 'shop-db' }, says: 'Serverless Postgres 17, Frankfurt', fields: { database_id: 'db-1' }, asks: [] },
            { ref: { id: 'db-2', kind: 'database', name: 'shop-db' }, says: 'Serverless Postgres 17, Frankfurt', fields: { database_id: 'db-2' }, asks: [] },
            { ref: { id: 'cache-1', kind: 'cache', name: 'shop-cache' }, says: 'Valkey, Frankfurt', fields: { cache_id: 'cache-1' }, asks: [] },
        ]);
        for (const secret of [cloud.DB_PASSWORD, 'db.example.test']) expect(JSON.stringify(there)).not.toContain(secret);
        expect(await laravelCloud.beside!.there(session({ 'GET /databases/clusters': cloud.page([]), 'GET /caches': cloud.page([]) }).s)).toEqual({ ok: true, there: [] });
    });
    it('is connected as it was picked, and nothing is made: of two with one name it is the picked one', async () => {
        const there = await listed(), resources = [there[1]!, there[2]!].map(({ ref, fields }) => ({ kind: ref.kind, name: ref.name, fields }));
        const list = await steps({ ...reads, ...stores }, ENV, { kind: 'be', spec: spec({ resources }) });
        expect(list.filter((x) => x.kind === 'create')).toEqual([]);
        expect(list.find((x) => x.resource.kind === 'environment')?.with).toMatchObject({ do: 'environment', database: { id: 'db-2' }, cache: { id: 'cache-1' } });
    });
    it.each([['database', DB], ['cache', CACHE]] as const)('a %s that only has the name is never connected, not even with the same settings: it may be of another workspace', async (_kind, wanted) => {
        const same = { ...stores, 'GET /databases/clusters': cloud.page([cloud.database()], [cloud.schema]), 'GET /databases/types': types }, want: Want = { kind: 'be', spec: spec({ resources: [wanted] }) };
        for (const [routes, service] of [[{ ...nothingThere, ...same }, null], [{ ...reads, ...same }, ENV]] as const) {
            const { plan } = await planned(routes, service, want);
            expect(plan).toMatchObject({ ok: false, why: 'refused', reason: NAME_TAKEN });
        }
    });
    it('the one this environment has already is its own by its name, also beside another of that name', async () => {
        const other = { ...cloud.database('available', 'db-0'), relationships: { databases: { data: [{ type: 'databaseSchemas', id: 'schema-0' }] } } };
        const has = theEnvironment({}, { database: { data: { type: 'databaseSchemas', id: 'schema-1' } }, cache: { data: { type: 'caches', id: 'cache-1' } } }, [cloud.schema, cloud.cache()]);
        const routes = { ...reads, ...stores, 'GET /environments/env-1': has, 'GET /databases/clusters': cloud.page([other, cloud.database()], [cloud.schema]), 'GET /databases/types': types };
        expect(await steps(routes, ENV, { kind: 'be', spec: spec({ resources: [DB, CACHE] }) })).toEqual([]);
        expect((await planned(routes, ENV, { kind: 'be', spec: spec({ resources: [{ ...CACHE, fields: { ...CACHE.fields, cache_public: 'yes' } }] }) })).plan).toMatchObject({ ok: false, reason: expect.stringContaining('other settings') });
    });
    it.each(['database', 'cache'] as const)('a %s that was picked and is gone is not made again', async (kind) => {
        const { plan } = await planned({ ...reads, ...stores }, ENV, { kind: 'be', spec: spec({ resources: [{ kind, name: 'shop-db', fields: { [`${kind}_id`]: 'gone-1' } }] }) });
        expect(plan).toMatchObject({ ok: false, why: 'refused', reason: expect.stringContaining('Nothing is made in its place') });
    });
});

describe('Laravel Cloud: a new app', () => {
    const want: Want = { kind: 'be', spec: spec({ resources: [DB, CACHE, { kind: 'domain', name: 'shop.example.test', fields: {} }], fields: { region: 'eu-central-1', php_version: '8.4:1', push_to_deploy: 'no', size: 'flex-1gb' }, env: [{ name: 'API_KEY', mark: mark('API_KEY', cloud.NEW_VALUE), secret: false }] }) };
    const routes = { ...nothingThere, 'GET /databases/types': types };

    it('is planned as application, database, cache, environment, size, variables, domain, each with a price that is not known', async () => {
        const list = await steps(routes, null, want);
        expect(told(list)).toEqual(['create app Shop', 'create database shop-db', 'create cache shop-cache', 'update environment production', 'update service app', 'set-env environment production', 'create domain shop.example.test']);
        for (const step of list) expect(step.price).toMatchObject({ known: false, pricesUrl: expect.stringMatching(/^https:/) });
        expect(list).toEqual(await steps(routes, null, want));
        expect(list.filter((x) => x.kind === 'create').map((x) => x.resource.kind)).toEqual(['app', ...laravelCloud.beside!.makes]);
    });

    it('sends what was approved, one change a step, with the key of the step', async () => {
        const list = await steps(routes, null, want);
        const app: ProviderRef = { id: 'app-1', kind: 'app', name: 'Shop' }, db: ProviderRef = { id: 'db-1', kind: 'database', name: 'shop-db' }, cacheRef: ProviderRef = { id: 'cache-1', kind: 'cache', name: 'shop-cache' };
        const made: [number, ProviderRef][] = [[0, app], [1, db], [2, cacheRef], [3, ENV]];
        const run = async (at: number, table: Record<string, Reply>) => {
            const used = session({ ...nothingThere, ...table });
            const applied = await laravelCloud.apply(used.s, list[at]!, ports(made.slice(0, at), { API_KEY: cloud.NEW_VALUE }));
            expect(used.changes()).toHaveLength(1);
            expect(JSON.stringify(applied)).not.toContain(cloud.VALUE);
            expect(JSON.stringify(applied)).not.toContain(cloud.DB_PASSWORD);
            return { applied, change: used.changes()[0]! };
        };
        const first = await run(0, { 'GET /applications/app-1': { data: cloud.application() }, 'POST /applications': { status: 201, body: { data: cloud.application() } } });
        expect(first.change).toMatchObject({ body: cloud.sends.application.body, headers: { 'Idempotency-Key': 'op-1' } });
        expect(first.applied).toMatchObject({ ok: true, state: 'done', made: app });
        const second = await run(1, { 'POST /databases/clusters': { status: 201, body: { data: cloud.database('creating') } } });
        expect(second.change.body).toEqual(cloud.sends.database.body);
        expect(second.applied).toMatchObject({ ok: true, state: 'begun', made: db });
        expect((await run(2, { 'POST /caches': { status: 201, body: { data: cloud.cache('creating') } } })).change.body).toEqual(cloud.sends.cache.body);
        const fourth = await run(3, { 'GET /applications/app-1': { data: cloud.application() }, 'GET /databases/clusters/db-1': { data: cloud.database(), included: [cloud.schema] }, 'PATCH /environments/env-1': { data: cloud.environment() } });
        expect(fourth.change).toMatchObject({ call: 'PATCH /environments/env-1', body: cloud.sends.environment.body });
        expect(fourth.applied).toMatchObject({ ok: true, made: { id: 'env-1', kind: 'environment' } });
        expect((await run(4, { 'GET /environments/env-1/instances': cloud.page([cloud.instance('inst-9', 'service', 'worker'), cloud.instance()]), 'PATCH /instances/inst-1': { data: cloud.instance() } })).change.body).toEqual(cloud.sends.size.body);
        expect((await run(5, { 'POST /environments/env-1/variables': { data: cloud.environment() } })).change.body).toEqual(cloud.sends.variables.body);
        expect((await run(6, { 'GET /environments/env-1/domains': cloud.page([]), 'POST /environments/env-1/domains': { status: 200, body: { data: cloud.domain() } } })).change.body).toEqual(cloud.sends.domain.body);
    });

    it('waits for a database that is being made, and says when it was not', async () => {
        const step = (await steps(routes, null, want))[1]!;
        const at = async (status: string) => { const r = await laravelCloud.follow(session({ 'GET /databases/clusters/db-1': { data: cloud.database(status) } }).s, step, { id: 'db-1', kind: 'database', name: 'shop-db' }); return r.ok ? r.followed.state : r.why; };
        expect([await at('creating'), await at('available'), await at('deleted')]).toEqual(['working', 'done', 'failed']);
    });

    it('is refused where an environment of that name exists already: that one is taken over, not made again', async () => {
        const { plan } = await planned({ ...nothingThere, 'GET /applications/app-1': { data: cloud.application() }, 'GET /applications/app-1/environments': cloud.page([cloud.environment()]) }, null, { kind: 'be', spec: spec({ fields: { application: 'app-1' } }) });
        expect(plan).toMatchObject({ ok: false, why: 'refused', reason: NAME_TAKEN });
    });
    it('never takes over an application that only has the name', async () => {
        const { plan } = await planned({ ...nothingThere, 'GET /applications': cloud.page([cloud.application()]) }, null, { kind: 'be', spec: spec({ environment: 'staging' }) });
        expect(plan).toMatchObject({ ok: false, why: 'refused', reason: NAME_TAKEN });
    });
    it('is a second environment where that application was picked; the answer is empty, so it is found again by its name there', async () => {
        const list = await steps({ ...nothingThere, 'GET /applications/app-1': { data: cloud.application() }, 'GET /applications/app-1/environments': cloud.page([cloud.environment()]) }, null, { kind: 'be', spec: spec({ name: 'Another name', environment: 'staging', fields: { application: 'app-1' } }) });
        expect(told(list)).toEqual(['create environment staging']);
        const before = cloud.page([cloud.environment()]), after = cloud.page([cloud.environment(), { ...cloud.environment({ name: 'staging' }), id: 'env-2' }]);
        const lost = session({ 'POST /applications/app-1/environments': 'no answer', 'GET /applications/app-1/environments': [before, after] });
        expect(await laravelCloud.apply(lost.s, list[0]!, ports())).toMatchObject({ ok: true, made: { id: 'env-2', kind: 'environment' } });
        const used = session({ 'POST /applications/app-1/environments': { status: 200, body: {} }, 'GET /applications/app-1/environments': [before, after] });
        expect(await laravelCloud.apply(used.s, list[0]!, ports())).toMatchObject({ ok: true, made: { id: 'env-2', kind: 'environment' } });
        expect(used.changes()[0]!.body).toEqual(cloud.sends.newEnvironment.body);
    });
    it('names every missing field instead of picking one', async () => {
        expect((await planned(nothingThere, null, { kind: 'be', spec: spec({ fields: {} }) })).plan).toMatchObject({ ok: false, why: 'refused', reason: expect.stringContaining('region') });
        expect((await planned(nothingThere, null, { kind: 'be', spec: spec({ repo: { url: 'https://git.example.test/acme/shop', branch: 'main', folder: null } }) })).plan).toMatchObject({ ok: false, why: 'refused', reason: expect.stringContaining('source_control') });
    });
    it('lets the person pick the application, by its id', async () => {
        expect(await laravelCloud.choices(session({ 'GET /applications': cloud.page([cloud.application(), cloud.application('app-2', 'Shop', 'acme/engine')]) }).s, { field: 'application', picked: {} })).toMatchObject({ ok: true, choices: { listed: true, choices: [{ value: 'app-1', label: 'Shop (acme/shop)' }, { value: 'app-2', label: 'Shop (acme/engine)' }] } });
        const form = await laravelCloud.fields(session({}).s, 'web', {}), fields = form.ok ? form.fields : [];
        expect(fields.slice(0, 3)).toMatchObject([{ field: 'application', label: 'Application', empty: 'A new one' }, { field: 'region' }, { field: 'size' }]);
        expect(fields.map((f) => f.field)).toEqual(['application', 'region', 'size', 'scaling', 'php_version', 'node_version', 'deploy_command', 'entrypoint', 'push_to_deploy', 'source_control']);
        const asked = async (picked: Record<string, string>) => { const reply = await laravelCloud.fields(session({}).s, 'web', picked); return reply.ok ? reply.fields.filter((f) => f.needed || f.field === 'application').map((f) => f.field) : reply; };
        expect(await asked({})).toEqual(['application', 'region']);
        expect(await asked({ application: 'app-1' })).toEqual(['application']);
    });
    it('asks for the entry point only of a new application, and sends nothing in silence where it cannot be set', async () => {
        const has = async (picked: Record<string, string>) => { const reply = await laravelCloud.fields(session({}).s, 'web', picked); return reply.ok && reply.fields.some((f) => f.field === 'entrypoint'); };
        expect([await has({}), await has({ application: 'app-1' })]).toEqual([true, false]);
        const there = { ...nothingThere, 'GET /applications/app-1': { data: cloud.application() }, 'GET /applications/app-1/environments': cloud.page([]) };
        expect((await planned(there, null, { kind: 'be', spec: spec({ environment: 'staging', fields: { application: 'app-1', entrypoint: 'web/index.php' } }) })).plan).toMatchObject({ ok: false, why: 'refused', reason: expect.stringContaining('entry point') });
    });

    const ALL = { region: 'eu-central-1', size: 'flex-1gb', scaling: 'custom', min_replicas: '1', max_replicas: '3', php_version: '8.4:1', node_version: '24', deploy_command: 'php artisan migrate --force', entrypoint: 'web/index.php', push_to_deploy: 'no', source_control: 'github' };
    it.each<[string, Partial<TargetSpec>]>([
        ['a site with a database and a cache', { start: 'php artisan octane:start', fields: ALL, resources: [DB, CACHE] }],
        ['a worker', { kind: 'worker', start: 'php artisan queue:work', fields: { ...ALL, processes: '2' } }],
        ['a static site', { kind: 'static', fields: { region: 'eu-central-1', static_folder: 'dist/public', node_version: '24', push_to_deploy: 'yes' } }],
    ])('%s: every command and field that was asked for is named by the step that sends it', async (_what, over) => {
        expect(await notSaid(afterReading(laravelCloud), session({ ...nothingThere, 'GET /databases/types': types }).s, spec(over))).toEqual([]);
    });
    it('names the application that was picked, and a picked database with the step that connects it', async () => {
        const there = { 'GET /applications/app-1': { data: cloud.application() }, 'GET /applications/app-1/environments': cloud.page([]), 'GET /databases/clusters': cloud.page([cloud.database()], [cloud.schema]), 'GET /caches': cloud.page([]) };
        const list = await steps(there, null, { kind: 'be', spec: spec({ environment: 'staging', fields: { application: 'app-1' }, resources: [{ kind: 'database', name: 'shop-db', fields: { database_id: 'db-1' } }] }) });
        expect(list.map((x) => x.gives)).toEqual([[{ of: 'build' }, { of: 'field', field: 'application' }], [{ of: 'field', field: 'database_id', resource: 'shop-db' }]]);
    });
    it('leaves it to the host to say the variables and the commit', async () => {
        const list = [...(await steps(nothingThere, null, { kind: 'be', spec: spec({ env: [{ name: 'PLAIN', mark: 'm', secret: false }] }) })), ...(await steps({ ...reads, ...looks, 'GET /meta/token': cloud.token(['environment_deploy_hook.edit', 'environment.edit']) }, ENV, { kind: 'deploy', commit: 'c0ffeedep-3' }))];
        expect(list.map((x) => x.kind)).toEqual(expect.arrayContaining(['set-env', 'deploy']));
        expect(list.map((x) => x.detail ?? '').join(' ')).not.toMatch(/PLAIN|c0ffee/);
    });
    it('makes a worker of its own size with its own command', async () => {
        const list = await steps(nothingThere, null, { kind: 'be', spec: spec({ name: 'mailer', kind: 'worker', start: 'php artisan mail:run', fields: { region: 'eu-central-1', size: 'flex-512mb', scaling: 'none', processes: '2' } }) });
        expect(told(list)).toContain('create service mailer');
        expect(list.at(-1)!.with).toMatchObject({ send: cloud.sends.worker.body });
    });
});

describe('Laravel Cloud: an environment that is there', () => {
    const be = (over: Partial<TargetSpec> = {}): Want => ({ kind: 'be', spec: spec(over) });
    const same = mark('APP_KEY', cloud.VALUE);

    it('needs no step when it is so already', async () => {
        expect(await steps(reads, ENV, be({ env: [{ name: 'APP_KEY', mark: same, secret: false }] }))).toEqual([]);
    });
    it('keeps env var values out of the state, which still moves when a value moves', async () => {
        const { live } = await planned(reads, ENV, be());
        expect(JSON.stringify(live)).not.toContain(cloud.VALUE);
        expect(JSON.stringify(live)).toContain(same);
        expect(await steps(reads, ENV, be({ env: [{ name: 'APP_KEY', mark: 'other', secret: false }] }))).toMatchObject([{ kind: 'set-env', with: { names: ['APP_KEY'] } }]);
    });
    it('gives the same state for another order, and for a visitor who woke the app', async () => {
        const turned = theEnvironment({ status: 'hibernating', environment_variables: [{ key: 'APP_NAME', value: 'Shop' }, { key: 'APP_KEY', value: cloud.VALUE }] });
        const [a, b] = [await planned(reads, ENV, be()), await planned({ ...reads, 'GET /environments/env-1': turned }, ENV, be())];
        expect(JSON.stringify(a.live)).toBe(JSON.stringify(b.live));
    });
    it('changes only what differs', async () => {
        expect(await steps(reads, ENV, be({ build: 'npm ci' }))).toMatchObject([{ kind: 'update', resource: { kind: 'environment', providerId: 'env-1' }, with: { send: { build_command: 'npm ci' } } }]);
    });
    it('does not move an application to another region or repository', async () => {
        expect((await planned(reads, ENV, be({ fields: { region: 'us-east-1' } }))).plan).toMatchObject({ ok: false, why: 'refused' });
        expect((await planned(reads, ENV, be({ repo: { url: 'https://github.com/acme/other', branch: 'main', folder: null } }))).plan).toMatchObject({ ok: false, why: 'refused' });
    });

    const SECRET = { name: 'STRIPE_KEY', mark: 'm', secret: true };
    it('never puts a secret into an ordinary variable: the person sets it at Laravel Cloud', async () => {
        const { plan } = await planned(reads, ENV, be({ env: [SECRET] }));
        expect(plan).toMatchObject({ ok: true, plan: { steps: [], first: [{ what: expect.stringContaining('STRIPE_KEY'), pageUrl: expect.stringMatching(/^https:/) }] } });
        const list = await steps(nothingThere, null, be({ env: [SECRET, { name: 'PLAIN', mark: 'm', secret: false }] }));
        expect(list.map((s) => s.with)).not.toContainEqual(expect.objectContaining({ names: expect.arrayContaining(['STRIPE_KEY']) }));
        expect(list.flatMap((s) => s.alsoMeans ?? []).join(' ')).toContain('STRIPE_KEY');
    });
    it('is content once the secret is attached there', async () => {
        const attached = theEnvironment({}, { secrets: { data: [{ type: 'secrets', id: 'sec-1' }] } }, [{ id: 'sec-1', type: 'secrets', attributes: { key: 'STRIPE_KEY', notes: null } }]);
        expect((await planned({ ...reads, 'GET /environments/env-1': attached }, ENV, be({ env: [SECRET] }))).plan).toMatchObject({ ok: true, plan: { steps: [], first: [] } });
    });
    it('gives the DNS record that only the person can set', async () => {
        const { plan } = await planned({ ...reads, 'GET /environments/env-1/domains': cloud.page([cloud.listedDomain, { ...cloud.listedDomain, id: 'dom-2', attributes: { ...cloud.listedDomain.attributes, name: 'other.example.test' } }]), 'GET /domains/dom-1': { data: cloud.domain() } }, ENV, be({ resources: [{ kind: 'domain', name: 'shop.example.test', fields: {} }] }));
        expect(plan).toMatchObject({ ok: true, plan: { steps: [], first: [{ what: expect.stringContaining('A shop.example.test 192.0.2.7') }] } });
    });
});

describe('Laravel Cloud: deploying and going back', () => {
    it('each step lists exactly the variables whose values it asks for', async () => {
        // Ordinary ones: Laravel Cloud's own secrets are never sent, so no step asks for one.
        const value = 'a-value', of = (name: string) => ({ name, mark: mark(name, value), secret: false });
        const want: Want = { kind: 'be', spec: spec({ env: [of('ONE'), of('TWO')], resources: [{ kind: 'domain', name: 'shop.example.test', fields: {} }] }) };
        const deploys = await steps({ ...reads, 'GET /meta/token': cloud.token(['environment.view', 'deployment.create']), 'GET /environments/env-1/deployments': cloud.page([]) }, ENV, { kind: 'deploy', commit: 'c0ffeedep-3' });
        const all = [...(await steps(reads, ENV, want)), ...deploys].map((todo) => ({ todo, routes: { ...reads, ...looks } }));
        expect(new Set(all.map((x) => x.todo.kind))).toEqual(new Set(['set-env', 'create', 'deploy']));
        const asked: string[] = [];
        for (const { todo, routes } of all) {
            const { s } = session(routes);
            // Only the names count here: what it then sends has no stand-in.
            sessions.pop();
            const names = await reallyAsked(laravelCloud, s, todo, ports(), value);
            expect(todo.asks, `${todo.kind} ${todo.resource.kind}`).toEqual(names);
            asked.push(...names);
        }
        expect(asked).toEqual(['ONE', 'TWO']);
    });
    const deploy: Want = { kind: 'deploy', commit: 'c0ffeedep-3' };
    const NARROW = cloud.token(['environment.view', 'deployment.create']), MAY_HOOK = cloud.token(['environment.view', 'environment.edit', 'deployment.create', 'environment_deploy_hook.edit']);
    const older = cloud.page([cloud.deployment('dep-old', 'deployment.succeeded', { commit_hash: 'c0ffeedep-3' })]);
    /** The deploy hook is off, and the key may not turn it on. */
    const plain = { ...reads, 'GET /meta/token': NARROW, 'GET /environments/env-1/deployments': older };
    const newest = (commit: string, asked: unknown[] = []) => ports([], {}, async (repo) => { asked.push(repo); return { ok: true, commit }; });

    it('deploys to an environment that nothing ever ran in, though it is called stopped; one that somebody stopped is started there first', async () => {
        const stopped = (relationships: Record<string, unknown>) => ({ ...plain, 'GET /environments/env-1': { data: cloud.environment({ status: 'stopped' }, relationships), included: [cloud.application(), cloud.branch, cloud.instance()] } });
        const never = stopped({ currentDeployment: { data: null } }), NONE = { 'GET /environments/env-1/deployments': cloud.page([]) };
        expect((await steps({ ...never, ...NONE }, ENV, deploy)).map((x) => x.kind)).toEqual(['deploy']);
        // No current one, and yet something ran there once: whoever stopped it meant to.
        await expect(steps({ ...never, 'GET /environments/env-1/deployments': cloud.page([cloud.deployment('dep-1', 'deployment.succeeded')]) }, ENV, deploy)).rejects.toThrow(/is stopped at Laravel Cloud. Start it there first/);
        expect((await planned({ ...never, 'GET /environments/env-1/deployments': { status: 403, body: { message: 'no' } } }, ENV, deploy)).plan).toMatchObject({ ok: false, why: 'no-access', reason: expect.stringMatching(/^Genie cannot see whether anything ever ran in the environment “production”, which is stopped at Laravel Cloud[.]/) });
        // Going back is to something that ran.
        const back = { ...never, ...NONE, 'GET /deployments/dep-1': { data: { ...cloud.deployment('dep-1', 'deployment.succeeded', { is_rollback_target: true }), relationships: { environment: { data: { type: 'environments', id: 'env-1' } } } } } };
        await expect(steps(back, ENV, { kind: 'go-back', deployId: 'dep-1' })).rejects.toThrow(/is stopped at Laravel Cloud. Start it there first/);
        await expect(steps(stopped({}), ENV, deploy)).rejects.toThrow(/is stopped at Laravel Cloud. Start it there first/);
    });
    it('says before the approval that Laravel Cloud takes no commit, and how it could', async () => {
        const [step] = await steps(plain, ENV, deploy);
        expect(step!.alsoMeans!.join(' ')).toMatch(/deploy hook.*https:/);
        expect(step).toMatchObject({ kind: 'deploy', price: { known: false } });
        expect(step!.alsoMeans!.join(' ')).toMatch(/newest commit of the branch “main”/);
        expect(step!.with).toMatchObject({ commit: 'c0ffeedep-3', repo: { url: 'https://github.com/acme/shop', branch: 'main' } });
    });
    it('deploys nothing when a commit was pushed between the approval and the deploy', async () => {
        const [step] = await steps(plain, ENV, deploy);
        const used = session({ 'POST /environments/env-1/deployments': { data: cloud.deployment('dep-3', 'pending') } }), asked: unknown[] = [];
        const said = await laravelCloud.apply(used.s, step!, newest('beefbeefbeef', asked));
        expect(asked).toEqual([{ url: 'https://github.com/acme/shop', branch: 'main' }]);
        expect(used.sent).toEqual([]);
        expect(said).toMatchObject({ ok: false, why: 'refused', made: 'nothing', reason: expect.stringMatching(/moved.*beefbeef.*approv/) });
    });
    it('deploys nothing when the newest commit cannot be read, and does not blame the cloud account', async () => {
        const [step] = await steps(plain, ENV, deploy);
        const used = session({ 'POST /environments/env-1/deployments': { data: cloud.deployment('dep-3', 'pending') } });
        const said = await laravelCloud.apply(used.s, step!, ports([], {}, async () => ({ ok: false, why: 'sign-in-again', reason: 'canary of the repository' })));
        expect(said).toMatchObject({ ok: false, why: 'refused', made: 'nothing' });
        expect(used.sent).toEqual([]);
    });
    it('is not offered where Genie cannot see the repository and the hook cannot be used', async () => {
        const app = cloud.application(), own = { ...app, attributes: { ...app.attributes, source_control_provider_type: 'gitlab_self_hosted' } };
        const { plan } = await planned({ ...plain, 'GET /environments/env-1': { data: cloud.environment(), included: [own, cloud.branch, cloud.instance()] } }, ENV, deploy);
        expect(plan).toMatchObject({ ok: false, why: 'refused', reason: expect.stringContaining('deploy hook') });
    });
    it('proposes to turn the deploy hook on, and deploys by it, where the key may do that', async () => {
        const list = await steps({ ...plain, 'GET /meta/token': MAY_HOOK }, ENV, deploy);
        expect(told(list)).toEqual(['update environment production', 'deploy environment production']);
        expect(list[1]).toMatchObject({ resource: { providerId: 'env-1' }, with: { do: 'hook', commit: 'c0ffeedep-3' } });
        expect(list[0]!.alsoMeans!.join(' ')).toMatch(/for good.*new credential.*address/);
        const used = session({ 'PATCH /environments/env-1': { data: cloud.environment({ uses_deploy_hook: true }) } });
        expect(await laravelCloud.apply(used.s, list[0]!, ports())).toMatchObject({ ok: true, state: 'done' });
        expect(used.changes()[0]!.body).toEqual(cloud.sends.hook.body);
    });
    it('deploys, and follows it to its end', async () => {
        const [step] = await steps(plain, ENV, deploy);
        const applied = await laravelCloud.apply(session({ ...looks, 'POST /environments/env-1/deployments': { data: cloud.deployment('dep-3', 'pending') } }).s, step!, newest('c0ffeedep-3'));
        if (!applied.ok) throw new Error(applied.reason);
        expect(applied).toMatchObject({ state: 'begun' });
        const at = async (d: unknown) => { const r = await laravelCloud.follow(session({ 'GET /deployments/dep-3': { data: d } }).s, step!, applied.made); return r.ok ? r.followed : r; };
        expect(await at(cloud.deployment('dep-3', 'deployment.running'))).toEqual({ state: 'working' });
        expect(await at(cloud.deployment('dep-3', 'deployment.succeeded'))).toEqual({ state: 'done' });
        expect(await at(cloud.deployment('dep-3', 'build.failed', { failure_reason: 'npm failed' }))).toEqual({ state: 'failed', reason: expect.stringContaining('npm failed') });
        expect(await at(cloud.deployment('dep-3', 'deployment.succeeded', { commit_hash: 'beef' }))).toEqual({ state: 'failed', reason: expect.stringMatching(/beef.*go back/) });
        expect(await at(cloud.deployment('dep-3', 'something.new'))).toMatchObject({ ok: false, why: 'not-understood' });
    });
    it('follows a deployment that first waits for its resources', async () => {
        const [step] = await steps(plain, ENV, deploy);
        const applied = await laravelCloud.apply(session({ ...looks, 'POST /environments/env-1/deployments': { status: 202, body: { data: cloud.queued('pending') } } }).s, step!, newest('c0ffeedep-3'));
        if (!applied.ok) throw new Error(applied.reason);
        const at = async (q: unknown, more: Record<string, Reply> = {}) => { const r = await laravelCloud.follow(session({ 'GET /environments/env-1/queued-deployments': cloud.page([q]), ...more }).s, step!, applied.made); return r.ok ? r.followed.state : r.why; };
        expect(await at(cloud.queued('pending'))).toBe('working');
        expect(await at(cloud.queued('expired', null, 'took too long'))).toBe('failed');
        expect(await at(cloud.queued('promoted', 'dep-3'), { 'GET /deployments/dep-3': { data: cloud.deployment('dep-3', 'deployment.succeeded') } })).toBe('done');
    });

    const HOOK = 'https://cloud.laravel.com/deploy/canary-hook-91be';
    const hooked = { ...reads, 'GET /meta/token': MAY_HOOK, 'GET /environments/env-1': theEnvironment({ uses_deploy_hook: true, deploy_hook_url: HOOK }), 'GET /environments/env-1/deployments': older };
    it('keeps to the approved commit where the deploy hook is on, whose address is a secret of its own', async () => {
        const { live, plan } = await planned(hooked, ENV, deploy);
        expect(JSON.stringify([live, plan])).not.toContain('canary-hook');
        const [step] = await steps(hooked, ENV, deploy);
        expect(step!.alsoMeans ?? []).not.toContainEqual(expect.stringContaining('newest'));
        const used = session({ ...hooked, 'POST https://cloud.laravel.com/deploy/canary-hook-91be': { status: 200, text: '' } });
        const applied = await laravelCloud.apply(used.s, step!, ports());
        expect(applied).toMatchObject({ ok: true, state: 'begun', made: null });
        expect(JSON.stringify(applied)).not.toContain('canary-hook');
        expect(used.changes()).toMatchObject([{ ownRight: true }]);
        expect(used.changes()[0]!.query.get('commit_hash')).toBe('c0ffeedep-3');
        // An older deployment of the same commit is not taken for this one.
        const at = async (...list: unknown[]) => { const r = await laravelCloud.follow(session({ 'GET /environments/env-1/deployments': cloud.page(list) }).s, step!, null); return r.ok ? r.followed.state : r.why; };
        const old = cloud.deployment('dep-old', 'deployment.succeeded', { commit_hash: 'c0ffeedep-3' });
        expect(await at(old)).toBe('working');
        expect(await at(old, cloud.deployment('dep-3', 'deployment.succeeded'))).toBe('done');
        expect(await at(old, cloud.deployment('dep-3', 'build.failed'))).toBe('failed');
    });
    it('does not repeat the address of the deploy hook when it fails', async () => {
        const [step] = await steps(hooked, ENV, deploy);
        for (const [status, made] of [[403, 'nothing'], [404, 'nothing'], [422, 'nothing'], [500, 'unknown'], [302, 'unknown']] as const) {
            const said = await laravelCloud.apply(session({ ...hooked, 'POST https://cloud.laravel.com/deploy/canary-hook-91be': { status, body: { message: `no route ${HOOK}` } } }).s, step!, ports());
            expect(said).toMatchObject({ ok: false, made });
            expect(JSON.stringify(said)).not.toContain('canary-hook');
        }
    });
    it('deploys by the hook through the real session of the host: the key stays off it, and its address stays out of everything', async () => {
        for (const [status, ok] of [[200, true], [422, false], [500, false]] as const) {
            const asked: { method: string; url: string; authorization: string | null }[] = [];
            const answers: typeof fetch = async (input, init) => {
                const url = new URL(String(input)), method = init?.method ?? 'GET';
                asked.push({ method, url: url.href, authorization: new Headers(init?.headers).get('authorization') });
                if (method === 'POST') return new Response(JSON.stringify({ message: `no route ${HOOK}` }), { status, headers: { 'x-request-id': HOOK } });
                const call = `GET ${url.pathname.slice('/api'.length)}`;
                if (!(call in hooked)) return new Response('{}', { status: 404 });
                return new Response(JSON.stringify(hooked[call as keyof typeof hooked]), { status: 200 });
            };
            const sessions = new ProviderSessions({ fetch: answers, now: () => NOW, run: async () => { throw new Error('no tool'); }, markKey: 'a-key-of-this-test' });
            const account = { accountId: 'acc-1', how: 'key' as const, signIn: 'sign-1', identity: null, kept: { read: async () => ({ ok: true as const, kept: 'canary-account-key-31' }), write: async () => ({ ok: true as const }) } };
            const live = await sessions.call(laravelCloud, account, (s) => laravelCloud.live(s, ENV, deploy));
            if (!live.ok) throw new Error(live.reason);
            const plan = await sessions.call(laravelCloud, account, (s) => laravelCloud.plan(s, deploy, live.live));
            if (!plan.ok) throw new Error(plan.reason);
            expect(plan.plan.steps).toMatchObject([{ with: { do: 'hook' } }]);
            const done = await sessions.apply(laravelCloud, account, plan.plan.steps[0]!, ports(), new AbortController().signal);
            expect(done).toMatchObject(ok ? { ok: true, state: 'begun' } : { ok: false, made: status === 422 ? 'nothing' : 'unknown' });
            expect(asked.filter((a) => a.method === 'POST')).toEqual([{ method: 'POST', url: `${HOOK}?commit_hash=c0ffeedep-3`, authorization: null }]);
            expect(asked.filter((a) => a.method === 'GET').every((a) => a.authorization === 'Bearer canary-account-key-31')).toBe(true);
            expect(JSON.stringify([live, plan, done])).not.toMatch(/canary/);
        }
    });
    it('does not count on a deploy hook that the key may not see', async () => {
        expect(await steps({ ...hooked, 'GET /meta/token': NARROW }, ENV, deploy)).toMatchObject([{ kind: 'deploy', with: { do: 'deploy' } }]);
    });
    it('sends nothing to a deploy hook at another host, or to one that was turned off since', async () => {
        const [step] = await steps(hooked, ENV, deploy);
        for (const now of [{ uses_deploy_hook: true, deploy_hook_url: 'https://evil.example.test/x' }, { uses_deploy_hook: false, deploy_hook_url: null }]) {
            const used = session({ 'GET /environments/env-1': theEnvironment(now) });
            expect(await laravelCloud.apply(used.s, step!, ports())).toMatchObject({ ok: false, made: 'nothing' });
            expect(used.changes()).toEqual([]);
        }
    });

    const POST = 'POST /environments/env-1/deployments', LIST = 'GET /environments/env-1/deployments';
    const run = async (table: Record<string, Reply>) => { const [step] = await steps(plain, ENV, deploy), used = session({ ...looks, ...table }), said = await laravelCloud.apply(used.s, step!, newest('c0ffeedep-3')); expect(used.changes()).toHaveLength(1); return said; };
    const three = cloud.deployment('dep-3', 'pending'), four = cloud.deployment('dep-4', 'pending');
    it.each<[string, Reply]>([['no answer', 'no answer'], ['trouble at the provider', { status: 502 }]])('after %s it looks whether the deployment was made, and sends nothing again', async (_what, reply) => {
        expect(await run({ [POST]: reply, [LIST]: [older, cloud.page([three, ...older.data])] })).toMatchObject({ ok: true, state: 'begun', made: { id: 'dep-3' } });
        expect(await run({ [POST]: reply, [LIST]: older })).toMatchObject({ ok: false, made: 'unknown', reason: expect.stringContaining('not there now') });
        expect(await run({ [POST]: reply, [LIST]: [older, cloud.page([four, three, ...older.data])] })).toMatchObject({ ok: false, made: 'unknown', reason: expect.stringMatching(/2 of it now: dep-4, dep-3[.] Keep one/) });
    });
    it.each(UNCLEAR_ANSWERS)('after %s, through the host, nobody knows, also when it is not there: never "failed"', async (what) => {
        const [step] = await steps(plain, ENV, deploy), at = 'https://cloud.laravel.com/api/environments/env-1/deployments';
        const { done, changes } = await unclear(what, { adapter: laravelCloud, step: step!, ports: newest('c0ffeedep-3'), now: NOW, signIn: { how: 'key', kept: 'canary-account-key-31' }, change: `POST ${at}`, reads: { [`GET ${at}`]: { body: older } } });
        expect([done, changes]).toMatchObject([{ ok: false, made: 'unknown' }, 1]);
    });
    it('nobody knows also where it cannot look, and a clear no stays one', async () => {
        expect(await run({ [POST]: { status: 502 }, [LIST]: [older, { status: 502 }] })).toMatchObject({ ok: false, made: 'unknown' });
        expect(await run({ [POST]: { status: 502 }, [LIST]: { status: 502 } })).toMatchObject({ ok: false, made: 'unknown' });
        expect(await run({ [POST]: { status: 422 }, [LIST]: older })).toMatchObject({ ok: false, why: 'refused', made: 'nothing' });
    });

    const back: Want = { kind: 'go-back', deployId: 'dep-1' };
    it('goes back only to a deployment Laravel Cloud marks for it, and never deploys anew in its place', async () => {
        const marked = { ...reads, 'GET /deployments/dep-1': { data: cloud.deployment('dep-1', 'deployment.succeeded', { is_rollback_target: true }) } };
        const [step] = await steps(marked, ENV, back);
        expect(step).toMatchObject({ kind: 'rollback' });
        expect(step!.alsoMeans!.join(' ')).toMatch(/variables.*[Dd]atabase/);
        const used = session({ ...looks, 'POST /deployments/dep-1/rollback': { status: 404, body: { message: 'Not found' } } });
        expect(await laravelCloud.apply(used.s, step!, ports())).toMatchObject({ ok: false, made: 'nothing', reason: expect.stringContaining('go back') });
        expect(used.changes().map((c) => c.call)).toEqual(['POST /deployments/dep-1/rollback']);
        expect((await planned({ ...reads, 'GET /deployments/dep-1': { data: cloud.deployment('dep-1', 'deployment.succeeded') } }, ENV, back)).plan).toMatchObject({ ok: false, why: 'refused' });
    });
});

describe('Laravel Cloud: what it makes is the environment', () => {
    const ofApp = (rel: Record<string, unknown>, included: unknown[] = []) => ({ data: { ...cloud.application(), relationships: { ...cloud.application().relationships, ...rel } }, included });
    const create = async (routes: Record<string, Reply>) => { const [step] = await steps(nothingThere, null, { kind: 'be', spec: spec() }), used = session({ ...nothingThere, 'POST /applications': { status: 201, body: { data: cloud.application() } }, ...routes }); return laravelCloud.apply(used.s, step!, ports()); };
    const SERVES = { id: 'env-1', kind: 'environment', name: 'Shop production' };

    it('a service there is an environment', () => { expect(laravelCloud.serviceIs).toBe('environment'); });
    it('a new application is what was made, and its first environment is what serves', async () => {
        expect(await create({ 'GET /applications/app-1': ofApp({}, [cloud.environment()]) })).toMatchObject({ ok: true, made: { id: 'app-1', kind: 'app' }, serves: SERVES });
        // An answer that got lost: it is looked for, and its environment as well.
        const list = [cloud.page([]), cloud.page([cloud.application()])];
        expect(await create({ 'GET /applications': list, 'POST /applications': { status: 502 }, 'GET /applications/app-1': ofApp({}, [cloud.environment()]) })).toMatchObject({ ok: true, made: { id: 'app-1' }, serves: SERVES });
    });
    it.each<[string, Reply]>([['cannot be read', { status: 503 }], ['is not there yet', ofApp({ defaultEnvironment: { data: null } })], ['is not said', ofApp({ defaultEnvironment: {} })]])('when its environment %s the application is made all the same', async (_how, reply) => {
        const done = await create({ 'GET /applications/app-1': reply });
        expect(done).toMatchObject({ ok: true, made: { id: 'app-1', kind: 'app' } });
        expect(done).not.toHaveProperty('serves');
    });
    it('every plan for a new application sets its environment after that, which says it again', async () => {
        for (const over of [{}, { build: null }, { kind: 'static' as const, build: null }, { environment: 'main', repo: { url: 'https://github.com/acme/shop', branch: 'main', folder: null }, build: null }]) expect(told(await steps(nothingThere, null, { kind: 'be', spec: spec(over) }))).toEqual(expect.arrayContaining([expect.stringMatching(/^update environment /)]));
    });
    it('a push that goes live by itself is said before the approval, for a new environment as for a new application', async () => {
        const there = { ...nothingThere, 'GET /applications/app-1': { data: cloud.application() }, 'GET /applications/app-1/environments': cloud.page([]) }, staging = { environment: 'staging', fields: { application: 'app-1' } };
        const says = async (routes: Record<string, Reply>, over: Partial<TargetSpec>) => (await steps(routes, null, { kind: 'be', spec: spec(over) })).filter((x) => /deploys by itself at every push/.test((x.alsoMeans ?? []).join(' '))).map((x) => x.kind);
        expect(await says(there, staging)).toEqual(['create']);
        expect(await says(there, { ...staging, build: null, start: 'php artisan serve' })).toEqual(['create']);
        expect(await says(nothingThere, {})).toEqual(['update']);
        for (const push_to_deploy of ['yes', 'no']) expect(await says(there, { ...staging, fields: { ...staging.fields, push_to_deploy } })).toEqual([]);
    });
    it('says where settings are typed that it does not send them, and where they are set', () => {
        expect(laravelCloud.noVariables).toBe(true);
        expect(laravelCloud.variables).toMatch(/not sent.*https:[/][/]laravel[.]com[/]cloud[/]docs[/]secrets/);
    });
});

describe('Laravel Cloud: taking away', () => {
    const usedBy = (...ids: string[]) => ({ environments: { data: ids.map((id) => ({ type: 'environments', id })) } });
    const schemaOf = (id: string, rel: Record<string, unknown>) => ({ ...cloud.schema, id, relationships: { ...cloud.schema.relationships, ...rel } });
    const dbUsed = (...schemas: unknown[]) => ({ 'GET /databases/clusters/db-1': { data: cloud.database() }, 'GET /databases/clusters/db-1/databases': cloud.page(schemas) });
    const cacheUsed = (rel: Record<string, unknown>) => ({ 'GET /caches/cache-1': { data: cloud.cache() }, 'GET /caches': cloud.page([{ ...cloud.cache(), relationships: rel }]) });
    const mine = { ...dbUsed(schemaOf('schema-1', usedBy('env-1'))), ...cacheUsed(usedBy('env-1')) };
    const DBREF: ProviderRef = { id: 'db-1', kind: 'database', name: 'main' }, CACHEREF: ProviderRef = { id: 'cache-1', kind: 'cache', name: 'shop-cache' };

    it('a database cluster goes under its own name, whatever it was asked as, and only when nothing else is in it or uses it', async () => {
        const list = await steps({ ...reads, ...mine }, ENV, { kind: 'destroy', refs: [DBREF, CACHEREF] });
        expect(told(list)).toEqual(['destroy cache shop-cache', 'destroy database shop-db']);
        // Nobody uses it: it was made, and its service never was.
        expect(await steps({ ...dbUsed(schemaOf('schema-1', usedBy())), ...cacheUsed(usedBy()) }, null, { kind: 'destroy', refs: [DBREF, CACHEREF] })).toHaveLength(2);
    });
    it('what goes in the same plan is no other user of it', async () => {
        const app = { 'GET /applications/app-1': { data: { ...cloud.application(), relationships: { ...cloud.application().relationships, environments: { data: [{ type: 'environments', id: 'env-1' }] } } } } };
        const list = await steps({ ...reads, ...app, ...mine }, null, { kind: 'destroy', refs: [DBREF, { id: 'app-1', kind: 'app', name: 'Shop' }] });
        expect(list.map((x) => [x.resource.kind, x.takes])).toEqual([['app', ['env-1']], ['database', undefined]]);
    });
    it.each<[string, Record<string, Reply>, ProviderRef, RegExp]>([
        ['a database that another environment uses too', dbUsed(schemaOf('schema-1', usedBy('env-1', 'env-9'))), DBREF, /^Another environment uses the database “shop-db” too[.]/],
        ['a cluster with another database in it', dbUsed(schemaOf('schema-1', usedBy('env-1')), schemaOf('schema-2', usedBy())), DBREF, /^There is another database in “shop-db”[.]/],
        ['a database of which the use is not said', dbUsed({ ...cloud.schema, relationships: {} }), DBREF, /^Genie cannot see what uses the database “shop-db”[.]/],
        ['a cluster whose databases are not said', dbUsed(), DBREF, /^Genie cannot see what uses the database “shop-db”[.]/],
        ['a cache that another environment uses too', cacheUsed(usedBy('env-9', 'env-1')), CACHEREF, /^Another environment uses the cache “shop-cache” too[.]/],
        ['a cache of which the use is not said', cacheUsed({}), CACHEREF, /^Genie cannot see what uses the cache “shop-cache”[.]/],
        ['a cache that is not in the list', { 'GET /caches/cache-1': { data: cloud.cache() }, 'GET /caches': cloud.page([]) }, CACHEREF, /^Genie cannot see what uses the cache “shop-cache”[.]/],
    ])('destroys nothing of %s, says where to do it, and names nobody', async (_what, routes, ref, says) => {
        const { plan, changes } = await planned({ ...reads, ...routes }, ENV, { kind: 'destroy', refs: [ref] });
        expect(plan).toMatchObject({ ok: false, why: 'refused', reason: expect.stringMatching(says) });
        expect(plan).toMatchObject({ reason: expect.stringMatching(/Genie does not destroy it.*https:/) });
        expect(JSON.stringify(plan)).not.toContain('env-9');
        expect(changes()).toEqual([]);
    });
    it('an answer that leaves out the place’s own environment, which uses it, is not believed', async () => {
        const uses = (rel: Record<string, unknown>) => ({ 'GET /environments/env-1': theEnvironment({}, rel, [cloud.schema, cloud.cache()]) });
        const db = { ...reads, ...uses({ database: { data: { type: 'databaseSchemas', id: 'schema-1' } } }), ...dbUsed(schemaOf('schema-1', usedBy())) }, kv = { ...reads, ...uses({ cache: { data: { type: 'caches', id: 'cache-1' } } }), ...cacheUsed(usedBy()) };
        for (const [routes, ref] of [[db, DBREF], [kv, CACHEREF]] as const) for (const refs of [[ref], [ref, ENV]]) expect((await planned(routes, ENV, { kind: 'destroy', refs: [...refs] })).plan).toMatchObject({ ok: false, why: 'refused', reason: expect.stringMatching(/^Genie cannot see what uses the (database|cache) /) });
    });
    it('the card says how far the key sees, and the use is looked at again right before the store goes', async () => {
        const list = await steps({ ...reads, ...mine }, ENV, { kind: 'destroy', refs: [DBREF, CACHEREF] });
        for (const x of list) expect(x.alsoMeans!.join(' ')).toMatch(/as far as this key can see/);
        const [kv, db] = list, gone = { 'DELETE /databases/clusters/db-1': { status: 204 }, 'DELETE /caches/cache-1': { status: 204 } };
        for (const [step, now] of [[db, dbUsed(schemaOf('schema-1', usedBy('env-1', 'env-9')))], [db, dbUsed(schemaOf('schema-1', usedBy('env-1')), schemaOf('schema-2', usedBy()))], [kv, cacheUsed(usedBy('env-9'))]] as const) {
            const used = session({ ...reads, ...mine, ...gone, ...now });
            expect(await laravelCloud.apply(used.s, step!, ports())).toMatchObject({ ok: false, why: 'refused', made: 'nothing' });
            expect(used.changes()).toEqual([]);
        }
        // Its own environment went in the step before: nobody uses it now.
        const after = session({ 'GET /environments/env-1': { status: 404 }, ...dbUsed(schemaOf('schema-1', usedBy())), ...gone });
        expect(await laravelCloud.apply(after.s, db!, ports())).toMatchObject({ ok: true, state: 'done' });
    });
    it('a use that cannot be read is a failure, and no plan', async () => {
        const refused = { ...reads, ...mine, 'GET /databases/clusters/db-1/databases': { status: 403, body: { message: 'no' } } };
        expect((await planned(refused, ENV, { kind: 'destroy', refs: [DBREF] })).plan).toMatchObject({ ok: false, why: 'no-access' });
    });

    it('says of each deletion whether data goes with it: only a domain holds none', async () => {
        const list = await steps({ ...reads, ...mine, 'GET /domains/dom-1': { data: { ...cloud.domain(), id: 'dom-1' } } }, ENV, { kind: 'destroy', refs: [{ id: 'cache-1', kind: 'cache', name: 'shop-cache' }, ENV, { id: 'dom-1', kind: 'domain', name: 'shop.example.test' }] });
        expect(Object.fromEntries(list.map((x) => [x.resource.kind, x.data]))).toEqual({ domain: false, environment: true, cache: true });
    });
    it('says of a deletion of every kind it can delete whether data goes with it, in one plan', async () => {
        const there = {
            ...reads, 'GET /domains/dom-1': { data: { ...cloud.domain(), id: 'dom-1' } }, 'GET /instances/inst-1': { data: cloud.instance() }, 'GET /applications/app-1': { data: cloud.application() },
            ...mine,
        };
        const refs: ProviderRef[] = [{ id: 'dom-1', kind: 'domain', name: 'shop.example.test' }, { id: 'inst-1', kind: 'service', name: 'app' }, ENV, { id: 'app-1', kind: 'app', name: 'Shop' }, { id: 'cache-1', kind: 'cache', name: 'shop-cache' }, { id: 'db-1', kind: 'database', name: 'shop-db' }];
        const list = await steps(there, ENV, { kind: 'destroy', refs });
        expect(list.map((x) => [x.kind, x.resource.kind, x.data])).toEqual([
            ['destroy', 'domain', false], ['destroy', 'service', true], ['destroy', 'environment', true], ['destroy', 'app', true], ['destroy', 'cache', true], ['destroy', 'database', true],
        ]);
    });
    it('names what is lost, deletes one thing a step, and says what stays', async () => {
        const withDb = theEnvironment({}, { database: { data: { type: 'databaseSchemas', id: 'schema-1' } } }, [cloud.schema]);
        const list = await steps({ ...reads, ...mine, 'GET /environments/env-1': withDb }, ENV, { kind: 'destroy', refs: [{ id: 'cache-1', kind: 'cache', name: 'shop-cache' }, ENV] });
        expect(told(list)).toEqual(['destroy environment Shop production', 'destroy cache shop-cache']);
        for (const step of list) expect(step.loses!.length).toBeGreaterThan(10);
        const used = session({ 'GET /environments/env-1': withDb, 'GET /databases/clusters/db-1': { data: cloud.database() }, 'DELETE /environments/env-1': { status: 200, body: {} } });
        expect(await laravelCloud.apply(used.s, list[0]!, ports())).toMatchObject({ ok: true, state: 'done', stays: ['The database “shop-db”'] });
        expect(await laravelCloud.apply(session({ ...reads, ...mine, 'DELETE /caches/cache-1': { status: 204 } }).s, list[1]!, ports())).toMatchObject({ ok: true });
    });

    describe('what a deleted application or environment leaves, which may go on costing', () => {
        const APPREF: ProviderRef = { id: 'app-1', kind: 'app', name: 'Shop' }, WHERE = 'https://cloud.laravel.com';
        const DB_USED = { database: { data: { type: 'databaseSchemas', id: 'schema-1' } } }, CACHE_USED = { cache: { data: { type: 'caches', id: 'cache-1' } } };
        const env = (id: string, rel: Record<string, unknown>) => ({ [`GET /environments/${id}`]: { data: { ...cloud.environment({ name: id }, rel), id }, included: [cloud.schema, cloud.cache()] } });
        const appOf = (...ids: string[]) => ({ 'GET /applications/app-1': { data: { ...cloud.application(), relationships: { ...cloud.application().relationships, environments: { data: ids.map((id) => ({ type: 'environments', id })) } } } }, 'GET /databases/clusters/db-1': { data: cloud.database() } });
        const gone = { 'DELETE /applications/app-1': { status: 204 }, 'DELETE /environments/env-1': { status: 204 } };
        /** The lines of the card under what is lost, and after the yes what is said to stay. */
        const both = async (routes: Record<string, Reply>, ref: ProviderRef = APPREF) => {
            const [step] = await steps(routes, null, { kind: 'destroy', refs: [ref] }), used = session({ ...routes, ...gone });
            const done = await laravelCloud.apply(used.s, step!, ports());
            expect(done).toMatchObject({ ok: true, state: 'done' });
            expect(used.changes()).toHaveLength(1);
            return { card: step!.alsoMeans ?? [], stays: done.ok ? done.stays ?? [] : [] };
        };
        it('names the database and the cache of its environments, each once, and where to remove them', async () => {
            const { card, stays } = await both({ ...appOf('env-1', 'env-2', 'env-3'), ...env('env-1', DB_USED), ...env('env-2', { ...DB_USED, ...CACHE_USED }), ...env('env-3', {}) });
            expect(card).toEqual([`It leaves the cache “shop-cache” and the database “shop-db”, which may go on costing. If nothing else needs them, remove them at ${WHERE}`]);
            expect(stays).toEqual(['The cache “shop-cache”', 'The database “shop-db”']);
        });
        it.each<[string, Record<string, unknown>, string]>([['a database', DB_USED, 'the database “shop-db”'], ['a cache', CACHE_USED, 'the cache “shop-cache”']])('%s alone is one, for an application as for an environment', async (_what, rel, called) => {
            const routes = { ...appOf('env-1'), ...env('env-1', rel) };
            for (const ref of [APPREF, ENV]) {
                const { card, stays } = await both(routes, ref);
                expect(card).toEqual([`It leaves ${called}, which may go on costing. If nothing else needs it, remove it at ${WHERE}`]);
                expect(stays).toEqual([called.replace('the', 'The')]);
            }
        });
        it('says nothing of it where there is neither, and where there is no environment', async () => {
            for (const routes of [{ ...appOf('env-1', 'env-2'), ...env('env-1', {}), ...env('env-2', {}) }, appOf()]) expect(await both(routes)).toEqual({ card: [], stays: [] });
        });
        it.each<[string, Record<string, Reply>]>([
            ['an environment may not be read', { 'GET /environments/env-2': { status: 403, body: { message: 'no' } } }],
            ['an environment does not say what it uses', { 'GET /environments/env-2': { data: { ...cloud.environment(), id: 'env-2', relationships: {} } } }],
        ])('what it cannot tell it says so, beside what it knows: %s', async (_what, second) => {
            const { card, stays } = await both({ ...appOf('env-1', 'env-2'), ...env('env-1', DB_USED), ...second });
            expect(card).toEqual([expect.stringMatching(/^It leaves the database “shop-db”, /), `Genie cannot see every database and cache that is used there. One that stays may go on costing. Look at ${WHERE}`]);
            expect(stays).toEqual(['The database “shop-db”', 'Perhaps a database or cache that Genie cannot see']);
        });
        it('a database whose cluster may not be read has the name its environment gives it', async () => {
            const { card } = await both({ ...appOf('env-1'), ...env('env-1', DB_USED), 'GET /databases/clusters/db-1': { status: 403, body: { message: 'no' } } });
            expect(card).toEqual([expect.stringMatching(/^It leaves the database “main”, /)]);
        });
        it.each<[string, Record<string, unknown>]>([['says nothing under it', { relationships: { database: {} } }], ['leaves it out', { relationships: {} }], ['has no relations', { relationships: undefined }]])('a database that does not say its cluster can still be left, by the name it has, and hides what the same plan destroys: it %s', async (_what, rel) => {
            const silent = { ...cloud.schema, ...rel }, { 'GET /environments/env-1': it } = env('env-1', DB_USED);
            const routes = { ...appOf('env-1'), 'GET /environments/env-1': { ...it, included: [silent] }, 'GET /databases/clusters/db-1/databases': cloud.page([schemaOf('schema-1', usedBy('env-1'))]) };
            for (const ref of [APPREF, ENV]) {
                expect(await both(routes, ref)).toEqual({ card: [expect.stringMatching(/^It leaves the database “main”, /)], stays: ['The database “main”'] });
                const [first] = await steps(routes, null, { kind: 'destroy', refs: [ref, DBREF] });
                expect(first!.alsoMeans).toEqual([expect.stringMatching(/^Genie cannot see every database and cache that is used there[.]/)]);
                expect(await laravelCloud.apply(session({ ...routes, ...gone }).s, first!, ports())).toMatchObject({ ok: true, stays: ['Perhaps a database or cache that Genie cannot see'] });
            }
        });
        it('no answer is no plan, and deletes nothing', async () => {
            const routes = { ...appOf('env-1'), ...env('env-1', DB_USED) }, down = { 'GET /environments/env-1': { status: 503 } };
            expect((await planned({ ...routes, ...down }, null, { kind: 'destroy', refs: [APPREF] })).plan).toMatchObject({ ok: false, why: 'unreachable' });
            const [step] = await steps(routes, null, { kind: 'destroy', refs: [APPREF] }), used = session({ ...routes, ...gone, ...down });
            expect(await laravelCloud.apply(used.s, step!, ports())).toMatchObject({ ok: false });
            expect(used.changes()).toEqual([]);
        });
        it('what the same plan destroys is not said to stay', async () => {
            const routes = { ...appOf('env-1'), ...env('env-1', { ...DB_USED, ...CACHE_USED }), 'GET /databases/clusters/db-1/databases': cloud.page([schemaOf('schema-1', usedBy('env-1'))]) };
            const list = await steps(routes, null, { kind: 'destroy', refs: [APPREF, DBREF] });
            expect(told(list)).toEqual(['destroy app Shop', 'destroy database shop-db']);
            expect(list[0]!.alsoMeans).toEqual([expect.stringMatching(/^It leaves the cache “shop-cache”, /)]);
            expect(await laravelCloud.apply(session({ ...routes, ...gone }).s, list[0]!, ports())).toMatchObject({ ok: true, stays: ['The cache “shop-cache”'] });
        });
    });
});

describe('Laravel Cloud: when it says no, or nothing', () => {
    const answer = async (reply: Reply) => laravelCloud.identity(session({ 'GET /meta/organization': reply }).s);
    it.each([[401, 'sign-in-again'], [403, 'no-access'], [404, 'not-found'], [409, 'busy'], [422, 'refused'], [500, 'unreachable'], [302, 'not-understood']])('a read answered with %i is %s', async (status, why) => {
        expect(await answer({ status, body: { message: 'no', errors: {} } })).toMatchObject({ ok: false, why });
    });
    it('says when to try again after too many, and only when Laravel Cloud says it', async () => {
        expect(await answer({ status: 429, headers: { 'retry-after': '42' } })).toMatchObject({ why: 'too-many', retryAt: NOW + 42_000 });
        expect(await answer({ status: 429, headers: { 'X-RateLimit-Reset': String(NOW / 1000 + 7) } })).toMatchObject({ why: 'too-many', retryAt: NOW + 7_000 });
        expect(await answer({ status: 429 })).not.toHaveProperty('retryAt');
    });
    it('does not repeat an answer it cannot read', async () => {
        for (const reply of [{ status: 200, text: `{"data": ${cloud.VALUE}` }, { data: { id: 7, attributes: { name: cloud.VALUE } } }] as const) {
            const r = await answer(reply);
            expect(r.ok).toBe(false);
            expect(JSON.stringify(r)).not.toContain(cloud.VALUE);
        }
    });

    const variables = async (reply: Reply, value = cloud.NEW_VALUE) => {
        const [step] = await steps(reads, ENV, { kind: 'be', spec: spec({ env: [{ name: 'APP_KEY', mark: mark('APP_KEY', cloud.NEW_VALUE), secret: false }] }) });
        expect(JSON.stringify(step)).not.toContain(cloud.VALUE);
        return laravelCloud.apply(session({ 'POST /environments/env-1/variables': reply }).s, step!, ports([], { APP_KEY: value }));
    };
    it('does not send another value than the one that was approved', async () => {
        expect(await variables({ status: 500 }, 'quite another')).toMatchObject({ why: 'refused', made: 'nothing' });
    });
    it('tells whether a refused or lost change was made', async () => {
        expect(await variables({ status: 422, body: { message: `The value ${cloud.VALUE} is too long.`, errors: { 'variables.0.value': [`${cloud.VALUE} no`] } } })).toMatchObject({ why: 'refused', made: 'nothing' });
        expect(await variables({ status: 403, body: { message: 'no' } })).toMatchObject({ why: 'no-access', made: 'nothing', needs: ['environment_variable.edit'] });
        expect(await variables({ status: 429 })).toMatchObject({ made: 'nothing' });
        expect(await variables({ status: 409, body: { message: 'x', code: 'idempotency_key_in_use' } })).toMatchObject({ made: 'unknown' });
        expect(await variables({ status: 409, body: { message: 'x', code: 'idempotency_key_response_unavailable' } })).toMatchObject({ made: 'unknown' });
        expect(await variables({ status: 502 })).toMatchObject({ why: 'unreachable', made: 'unknown' });
        expect(await variables({ status: 200, text: 'not json' })).toMatchObject({ why: 'not-understood', made: 'unknown' });
    });
    it('repeats no value of a variable in a reason', async () => {
        const said = [];
        for (const reply of [{ status: 422, body: { message: `The value ${cloud.VALUE} is too long.`, errors: { 'variables.0.value': [`${cloud.VALUE} no`] } } }, { status: 200, text: cloud.VALUE }] as const) said.push(await variables(reply));
        expect(JSON.stringify(said)).not.toContain(cloud.VALUE);
    });
    it('lets the host say itself that no answer came', async () => {
        await expect(answer('no answer')).rejects.toBe(PROBLEM);
        await expect(variables('no answer')).rejects.toBe(PROBLEM);
    });
    it('sends nothing when what it needs first cannot be read', async () => {
        const list = await steps(nothingThere, null, { kind: 'be', spec: spec() });
        const used = session({ 'GET /applications/app-1': { status: 403, body: { message: 'no' } } });
        expect(list[1]).toBeDefined();
        expect(await laravelCloud.apply(used.s, list[1]!, ports([[0, { id: 'app-1', kind: 'app', name: 'Shop' }]]))).toMatchObject({ why: 'no-access', made: 'nothing' });
        expect(used.changes()).toEqual([]);
    });
    it('names no call that changes anything as a read, and one host', () => {
        expect(laravelCloud.reads).toEqual([]);
        expect(laravelCloud.hosts).toEqual(['cloud.laravel.com']);
        expect(laravelCloud.can).toEqual({ goBack: 'own', costs: true, trialRun: false, buildLogs: true, runLogs: true });
    });
});

describe('the address of a repository', () => {
    it.each([
        ['https://github.com/acme/shop', 'https://github.com/acme/shop'], ['https://me:canary-token@GitHub.com/acme/shop.git/', 'https://github.com/acme/shop'], ['https://git.example.test:8443/acme/shop.git', 'https://git.example.test:8443/acme/shop'],
        ['git@github.com:acme/shop.git', 'https://github.com/acme/shop'], ['git@github.com:123/shop', 'https://github.com/123/shop'], ['ssh://git@github.com/acme/shop.git', 'https://github.com/acme/shop'], ['ssh://deploy@git.example.test:2222/acme/shop', 'https://git.example.test/acme/shop'],
    ])('%s is %s', (url, page) => expect(webUrl(url)).toBe(page));
    it.each(['', 'C:/work/shop', 'file:///work/shop', 'http://github.com/acme/shop', 'https://github.com', 'https://github.com/.git'])('%j is none', (url) => expect(repoAt(url)).toBeNull());
    it.each([['git@github.com:acme/shop.git', 'git@github.com:acme/shop.git'], ['ssh://git@github.com/acme/shop', 'ssh://git@github.com/acme/shop'], ['https://me:canary-token@github.com/acme/shop.git', 'https://github.com/acme/shop.git']])('%s is asked at %s', (url, at) => expect(askAt(url)).toBe(at));
});

describe('every reason says what to do next', () => {
    const said = async (why: Parameters<typeof stop>[0], reason = 'It went wrong.') => reading(async () => { throw stop(why, reason); });
    it.each<[Parameters<typeof stop>[0], string]>([['sign-in-again', 'Connect the account again'], ['no-access', 'connect another one'], ['not-found', 'still exists'], ['busy', 'Wait until'], ['too-many', 'Try again'], ['unreachable', 'Try again'], ['not-understood', 'do it at the provider']])('%s', async (why, next) => {
        expect(await said(why)).toMatchObject({ ok: false, why, reason: expect.stringMatching(new RegExp(`^It went wrong[.] .*${next}`)) });
    });
    it('is not told to try again a change that may have been made', async () => {
        const done = await changing(async (change) => { change.sent = true; throw stop('unreachable', 'It went wrong.'); });
        expect(done).toMatchObject({ made: 'unknown', reason: expect.stringContaining('whether it was made, before you try again') });
        const never = await changing(async () => { throw stop('unreachable', 'It went wrong.'); });
        expect(never).toMatchObject({ made: 'nothing', reason: 'It went wrong. Try again in a while.' });
    });
    it('adds nothing where the reason has a link already', async () => {
        expect(await said('not-found', 'It is at https://example.test')).toMatchObject({ reason: 'It is at https://example.test' });
    });
});
