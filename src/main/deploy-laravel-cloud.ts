import { redactSecrets } from './deploy-audit.js';
import { EVERY_CAPABILITY, scopesOf } from '../core/deploy-account.js';
import { quote, quoted } from '../core/deploy-words.js';
import { byId, isWanted, mayBeAnothers, pickedId, pickedIsGone } from './deploy-picked.js';
import type { ResourceKind } from './deploy-plan.js';
import { atApproved, changing, header, fieldsGiven, orLooked, partNotRead, parsed, Part, reading, repoAt, retryAt, stop, Stop, sameCommit, planned } from './deploy-http.js';
import { NAME_TAKEN } from './deploy-provider.js';
import type { Applied, ApplyPorts, BesideThere, Capability, Choice, DeployReading, FieldAsked, Followed, Given, HealthReading, HttpAnswer, Json, PersonFirst, PlannedStep, ProviderAdapter, ProviderRef, ProviderSession, ProviderStep, ServiceReading, StepPrice, TargetSpec, WantedResource, Want } from './deploy-provider.js';

/**
 * DEPLOYMENT: LARAVEL CLOUD (Tynn #878, #879). Written after its published API description and its documentation as read on 2026-12-30.
 * NOT PROVEN LIVE: no account was used.
 *
 * WHAT ITS API IS LIKE, and what follows from it here:
 * - An environment's answer holds the env vars WITH THEIR VALUES, and a database's and a cache's its password. Only `mark` of a value leaves this file.
 * - A deploy takes no commit: it builds the newest of the branch. The environment's deploy hook does take one, so it is used, and turning it
 *   on is proposed. Its address is a right of its own: it is read right before it is used and never put into a step, a state or a reason.
 *   Where the key has no right to it, the branch is looked at right before the deploy, and nothing is deployed if it has moved.
 * - Two of its pages disagree on whether the API can go back. It is offered only for a deployment marked `is_rollback_target`, and a no is
 *   said as a no: never another deploy in its place.
 * - Its "secrets" must be sealed before they are sent, which Genie cannot do yet. A value marked secret is never sent as a plain variable.
 * - It has no price in its API, so no step has one.
 * - What serves a place there is an ENVIRONMENT. A new application comes with a first one, so the application is what was made, and that one serves.
 * - A database cluster and a cache may be used by environments of others. Each is destroyed only when it is seen that nobody else uses it.
 */

const NAME = 'Laravel Cloud';
const BASE = 'https://cloud.laravel.com/api';
const HOST = 'cloud.laravel.com';
const HOOK_FIELD = 'deploy_hook_url', HOOK_COMMIT = 'commit_hash', HOOK_RIGHT = 'environment_deploy_hook.edit';
const DESCRIPTION = 'https://cloud.laravel.com/api-docs/api.json';
const DASHBOARD = 'https://cloud.laravel.com';
const SECRETS_PAGE = 'https://laravel.com/cloud/docs/secrets';
const PRICE: StepPrice = { known: false, why: `${NAME} gives no price through its API.`, pricesUrl: 'https://laravel.com/cloud/docs/pricing' };

/* ---------- asking ---------- */

interface Ask { readonly query?: Readonly<Record<string, string>>; readonly body?: Json; readonly key?: string; /** The permissions this call wants, in Laravel Cloud's names. */ readonly needs?: readonly string[]; /** The body holds values: its own words are not repeated. */ readonly quiet?: boolean }

function refusal(answer: HttpAnswer, ask: Ask, now: number): Stop {
    const requestId = header(answer, 'x-request-id');
    const more = requestId === null ? {} : { requestId };
    const { status } = answer;
    if (status === 401) return stop('sign-in-again', `${NAME} did not take the key. It may have ended or been revoked.`, more);
    if (status === 403) return stop('no-access', `The key may not do this at ${NAME}.`, { ...more, ...(ask.needs ? { needs: ask.needs } : {}) });
    if (status === 404) return stop('not-found', `${NAME} has no such thing, or the key may not see it.`, more);
    if (status === 429) { const at = retryAt(answer, now, 'x-ratelimit-reset'); return stop('too-many', `${NAME} takes no more requests for now.`, { ...more, ...(at === undefined ? {} : { retryAt: at }) }); }
    if (status >= 500) return stop('unreachable', `${NAME} has trouble of its own (${status}).`, more);
    let said: Part | null = null;
    try { said = parsed(NAME, answer); } catch { /* it said nothing that can be read */ }
    const word = (part: () => string | null): string | null => { try { return part(); } catch { return null; } };
    if (status === 409) {
        const code = said && word(() => said.at('code').textOrNull());
        // The same request is under way, or went through and its answer was lost: nobody knows, so nothing is said to be undone.
        if (code !== null && code.startsWith('idempotency_key')) return new Stop({ ok: false, why: 'busy', reason: `${NAME} is still at the same request, or lost its answer.`, ...more }, true);
        return stop('busy', `Another change is under way at ${NAME}.`, more);
    }
    if (status >= 400) {
        const words = ask.quiet || !said ? null : word(() => said.at('message').textOrNull());
        return stop('refused', words === null ? `${NAME} refused this (${status}). Look there why, then make the plan again.` : `${NAME} refused this: "${String(redactSecrets(words, [])).slice(0, 300)}" Put that right, then make the plan again.`, more);
    }
    return stop('not-understood', `${NAME} answered with ${status}, which its API description does not know here.`, more);
}

async function send(s: ProviderSession, method: string, url: string, ask: Ask): Promise<HttpAnswer> {
    const to = new URL(url);
    for (const [name, value] of Object.entries(ask.query ?? {})) to.searchParams.set(name, value);
    const answer = await s.http({
        method, url: to.href,
        headers: { Accept: 'application/vnd.api+json, application/json', ...(ask.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(ask.key === undefined ? {} : { 'Idempotency-Key': ask.key }) },
        ...(ask.body === undefined ? {} : { body: JSON.stringify(ask.body) }),
    });
    if (answer.status < 200 || answer.status > 299) throw refusal(answer, ask, s.now());
    return answer;
}
const id = encodeURIComponent;
const get = async (s: ProviderSession, path: string, ask: Ask = {}): Promise<Part> => parsed(NAME, await send(s, 'GET', `${BASE}${path}`, ask));

/** JSON:API: what an answer brings along, by type and id. */
class Along {
    readonly #by = new Map<string, Part>();
    add(answer: Part): void { const more = answer.at('included'); if (!more.missing) for (const p of more.list()) this.#by.set(`${p.at('type').text()}/${p.at('id').text()}`, p); }
    /** Whether the answer says anything about `name` of this thing. What was not asked for is left out. */
    says(of: Part, name: string): boolean { return !of.at('relationships').missing && !of.at('relationships', name).missing; }
    /** The ids a thing points to under `name`, and what is known of each. "None" is written there as null: a relation that was asked for and is left out is not known, and never taken for none. */
    all(of: Part, name: string): { readonly id: string; readonly part: Part | null }[] {
        const relation = of.at('relationships', name), data = relation.at('data');
        if (data.missing) { if (data.unsaid) data.list(); return []; }
        return (data.many ? data.list() : [data]).map((p) => { const key = p.at('id').text(); return { id: key, part: this.#by.get(`${p.at('type').text()}/${key}`) ?? null }; });
    }
    one(of: Part, name: string): { readonly id: string; readonly part: Part | null } | null { return this.all(of, name)[0] ?? null; }
}
async function one(s: ProviderSession, path: string, include: string | null, ask: Ask = {}): Promise<{ readonly data: Part; readonly along: Along }> {
    const answer = await get(s, path, include === null ? ask : { ...ask, query: { include } });
    const along = new Along();
    along.add(answer);
    return { data: answer.at('data'), along };
}
/** Every page. The next one is taken only at Laravel Cloud's own API, and no page twice. `until`: no more pages once it has one of these; `pages`: so many at most. */
async function every(s: ProviderSession, path: string, ask: Ask = {}, stopAt: { readonly pages?: number; readonly until?: (p: Part) => boolean } = {}): Promise<{ readonly data: Part[]; readonly along: Along; readonly more: boolean }> {
    const data: Part[] = [], along = new Along(), seen = new Set<string>();
    let answer = await get(s, path, ask);
    for (;;) {
        data.push(...answer.at('data').list());
        along.add(answer);
        const links = answer.at('links');
        const next = links.missing ? null : links.at('next').textOrNull();
        if (next === null) return { data, along, more: false };
        if (seen.size + 1 === stopAt.pages || (stopAt.until && data.some(stopAt.until))) return { data, along, more: true };
        if (!next.startsWith(`${BASE}/`) || seen.has(next)) throw stop('not-understood', `${NAME} pointed to a next page that is not one of its API.`);
        seen.add(next);
        answer = parsed(NAME, await send(s, 'GET', next, ask.needs ? { needs: ask.needs } : {}));
    }
}

/* ---------- reading ---------- */

const attr = (p: Part, ...path: string[]): Part => p.at('attributes', ...path);
const when = (iso: string | null): number | null => { const at = iso === null ? NaN : Date.parse(iso); return Number.isNaN(at) ? null : at; };
const FORGES: Readonly<Record<string, string>> = { github: 'https://github.com/', gitlab: 'https://gitlab.com/', bitbucket: 'https://bitbucket.org/' };

const DEPLOYING: Readonly<Record<string, DeployReading['state']>> = {
    pending: 'waiting', 'build.pending': 'waiting', 'build.created': 'waiting', 'build.queued': 'waiting',
    'build.running': 'building', 'build.succeeded': 'building', 'deployment.pending': 'building', 'deployment.created': 'building', 'deployment.queued': 'building', 'deployment.running': 'building',
    'build.failed': 'failed', failed: 'failed', 'deployment.failed': 'failed', cancelled: 'cancelled',
};
function deployOf(p: Part, liveId: string | null): DeployReading {
    const key = p.at('id').text(), status = attr(p, 'status').text(), live = key === liveId;
    const why = attr(p, 'failure_reason').textOrNull();
    return {
        id: key, commit: attr(p, 'commit_hash').textOrNull() || null, branch: attr(p, 'branch_name').textOrNull(),
        state: status === 'deployment.succeeded' ? (live ? 'live' : 'replaced') : (Object.hasOwn(DEPLOYING, status) ? DEPLOYING[status]! : 'unknown'),
        startedAt: when(attr(p, 'started_at').textOrNull()), endedAt: when(attr(p, 'finished_at').textOrNull()),
        why: why === null ? null : String(redactSecrets(why, [])),
        goBack: attr(p, 'is_rollback_target').truth() ? { can: true } : { can: false, why: live ? 'It is the one that runs now.' : `${NAME} does not offer going back to this one: it keeps only the last good one before the live one.` },
    };
}

interface AppState { readonly id: string; readonly name: string; readonly region: string; readonly repository: string; readonly forge: string | null; readonly folder: string | null }
interface InstanceState { readonly id: string; readonly name: string; readonly type: string; readonly size: string; readonly scaling: string; readonly min: number; readonly max: number; readonly runs: readonly string[] | null }
interface DomainState { readonly id: string; readonly name: string; readonly action: string | null; readonly records: readonly string[] }
interface DatabaseState { readonly id: string; readonly name: string; readonly type: string; readonly version: string | null; readonly region: string; readonly config: Readonly<Record<string, string>>; readonly schemas: readonly string[] }
interface CacheState { readonly id: string; readonly name: string; readonly type: string; readonly size: string; readonly region: string; readonly autoUpgrade: boolean; readonly open: boolean }
interface EnvironmentState {
    readonly id: string; readonly name: string; readonly branch: string | null; readonly mode: string; readonly build: string | null; readonly deploy: string | null; readonly start: string | null; readonly php: string | null; readonly node: string | null;
    readonly pushToDeploy: boolean; readonly deployHook: boolean; readonly stopped: boolean;
    /** Null: the key may not see them. */
    readonly vars: readonly { readonly name: string; readonly mark: string }[] | null;
    readonly secrets: readonly string[]; readonly schema: string | null; readonly cache: string | null;
}
/** What stays when an environment or an application goes: the clusters and caches it uses, as far as that can be seen. */
interface Leaves { readonly stores: readonly string[]; /** There may be more of them. */ readonly unseen: boolean }
interface Gone { readonly ref: ProviderRef; readonly with: readonly string[]; readonly leaves?: Leaves; /** Of an application: the ids of its environments. */ readonly takes?: readonly string[]; /** Of a cluster or cache: the environments that may use it, and go or stay by the same approval. */ readonly own?: readonly string[] }
type State =
    | { readonly of: 'new'; /** The one that was picked. */ readonly application: AppState | null; /** There is one of the wanted name, and nobody picked it. */ readonly taken: boolean; readonly environments: readonly { readonly id: string; readonly name: string }[]; readonly databases: readonly DatabaseState[]; readonly caches: readonly CacheState[] }
    | { readonly of: 'environment'; readonly application: AppState; readonly environment: EnvironmentState; readonly instances: readonly InstanceState[]; readonly domains: readonly DomainState[]; readonly databases: readonly DatabaseState[]; readonly caches: readonly CacheState[] }
    | { readonly of: 'deploy'; readonly environment: EnvironmentState; /** It is called stopped, and it is SEEN that nothing ever ran in it: nobody stopped it, and a first deploy is what starts it. */ readonly neverRan: boolean; readonly live: string | null; readonly repo: { readonly url: string; readonly branch: string } | null; /** Whether this key may see the deploy hook's address, and turn the hook on. */ readonly mayHook: { readonly use: boolean; readonly turnOn: boolean }; readonly seen: readonly string[]; readonly back: { readonly id: string; readonly can: boolean } | null }
    | { readonly of: 'destroy'; readonly gone: readonly Gone[] };

const byName = <T extends { readonly name: string }>(list: readonly T[]): T[] => [...list].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
const appOf = (p: Part): AppState => ({ id: p.at('id').text(), name: attr(p, 'name').text(), region: attr(p, 'region').text(), repository: attr(p, 'repository', 'full_name').text(), forge: attr(p, 'source_control_provider_type').textOrNull(), folder: attr(p, 'root_directory').textOrNull() });
const instanceOf = (p: Part, runs: readonly string[] | null = null): InstanceState => ({ id: p.at('id').text(), name: attr(p, 'name').text(), type: attr(p, 'type').text(), size: attr(p, 'size').text(), scaling: attr(p, 'scaling_type').text(), min: attr(p, 'min_replicas').whole(), max: attr(p, 'max_replicas').whole(), runs });

function environmentOf(s: ProviderSession, p: Part, along: Along): EnvironmentState {
    const vars = attr(p, 'environment_variables');
    return {
        id: p.at('id').text(), name: attr(p, 'name').text(), branch: along.one(p, 'branch')?.part?.at('attributes', 'name').text() ?? null, mode: attr(p, 'serving', 'mode').text(),
        build: attr(p, 'build_command').textOrNull(), deploy: attr(p, 'deploy_command').textOrNull(), start: attr(p, 'start_command').textOrNull(), php: attr(p, 'php_major_version').textOrNull(), node: attr(p, 'node_version').textOrNull(),
        pushToDeploy: attr(p, 'uses_push_to_deploy').truth(), deployHook: attr(p, 'uses_deploy_hook').truth(),
        // Not "running" or "hibernating": a visitor changes that, and no approval should fall over it.
        stopped: attr(p, 'status').text() === 'stopped',
        vars: vars.missing ? null : byName(vars.list().map((v) => { const name = v.at('key').text(); return { name, mark: s.mark(name, v.at('value').textOrNull() ?? '') }; })),
        secrets: along.all(p, 'secrets').map((x) => (x.part ? attr(x.part, 'key').text() : x.id)).sort(),
        schema: along.one(p, 'database')?.id ?? null, cache: along.one(p, 'cache')?.id ?? null,
    };
}
function domainOf(p: Part): DomainState {
    const records = attr(p, 'dns_records');
    const all = [...records.at('ssl').list(), ...['pre_verification', 'origin', 'origin_cname', 'dcv'].map((k) => records.at(k)).filter((r) => !r.missing)];
    return { id: p.at('id').text(), name: attr(p, 'name').text(), action: attr(p, 'action_required').textOrNull(), records: all.map((r) => [r.at('type').text(), r.at('name').textOrNull(), r.at('value').textOrNull()].filter((x) => x !== null).join(' ')) };
}

/** The databases and caches that are wanted, by their name or as picked. Their `connection` holds a password and is not touched. */
async function wantedStores(s: ProviderSession, wanted: readonly WantedResource[]): Promise<{ databases: DatabaseState[]; caches: CacheState[] }> {
    const databases: DatabaseState[] = [], caches: CacheState[] = [];
    const db = wanted.filter((r) => r.kind === 'database'), ca = wanted.filter((r) => r.kind === 'cache');
    const isOf = (all: readonly WantedResource[], p: Part): boolean => all.some((r) => isWanted(r, { id: p.at('id').text(), name: attr(p, 'name').text() }));
    if (db.length > 0) {
        const { data, along } = await every(s, '/databases/clusters', { query: { include: 'databases' }, needs: ['database_cluster.view'] });
        for (const p of data) if (isOf(db, p)) databases.push({ id: p.at('id').text(), name: attr(p, 'name').text(), type: attr(p, 'type').text(), version: attr(p, 'version').textOrNull(), region: attr(p, 'region').text(), config: attr(p, 'config').words(), schemas: along.all(p, 'databases').map((x) => x.id).sort() });
    }
    if (ca.length > 0) for (const p of (await every(s, '/caches', { needs: ['cache.view'] })).data) if (isOf(ca, p)) caches.push({ id: p.at('id').text(), name: attr(p, 'name').text(), type: attr(p, 'type').text(), size: attr(p, 'size').text(), region: attr(p, 'region').text(), autoUpgrade: attr(p, 'auto_upgrade_enabled').truth(), open: attr(p, 'is_public').truth() });
    return { databases: byName(databases), caches: byName(caches) };
}

/** What there is to pick. The names of the kinds and regions are asked only when there is something to name. */
async function besideOf(s: ProviderSession): Promise<BesideThere[]> {
    const databases = (await every(s, '/databases/clusters', { needs: ['database_cluster.view'] })).data, caches = (await every(s, '/caches', { needs: ['cache.view'] })).data;
    if (databases.length + caches.length === 0) return [];
    const labels = async (path: string, key: string): Promise<Map<string, string>> => new Map((await get(s, path)).at('data').list().map((x) => [x.at(key).text(), x.at('label').text()]));
    const regions = await labels('/meta/regions', 'region');
    const all = (kind: 'database' | 'cache', list: readonly Part[], kinds: ReadonlyMap<string, string>): BesideThere[] => list.map((p) => {
        const ref: ProviderRef = { id: p.at('id').text(), kind, name: attr(p, 'name').text() }, type = attr(p, 'type').text(), region = attr(p, 'region').text(), version = kind === 'database' ? attr(p, 'version').textOrNull() : null;
        return { ref, says: `${kinds.get(type) ?? type}${version === null ? '' : ` ${version}`}, ${regions.get(region) ?? region}`, fields: byId(ref), asks: [] };
    });
    return [...all('database', databases, databases.length > 0 ? await labels('/databases/types', 'type') : new Map()), ...all('cache', caches, caches.length > 0 ? await labels('/caches/types', 'type') : new Map())];
}

const ENVIRONMENT = 'application,branch,currentDeployment,instances,database,cache,secrets';
const VIEW = { needs: ['environment.view'] };
const thing = (kind: ResourceKind): { readonly path: string; readonly lost: string; readonly needs: string } | null => ({
    domain: { path: '/domains/', lost: 'The app is no longer reached at this domain.', needs: 'environment_domain.delete' },
    service: { path: '/instances/', lost: 'What this instance runs stops.', needs: 'environment_instance.delete' },
    environment: { path: '/environments/', lost: 'The environment with its variables, domains, instances and deployments. Genie cannot bring it back.', needs: 'environment.delete' },
    app: { path: '/applications/', lost: 'The application with every environment in it. Genie cannot bring it back.', needs: 'application.delete' },
    cache: { path: '/caches/', lost: 'The cache with everything in it. Genie cannot bring it back.', needs: 'cache.delete' },
    database: { path: '/databases/clusters/', lost: 'The database cluster with every database in it. Genie cannot bring it back.', needs: 'database_cluster.delete' },
} as Partial<Record<ResourceKind, { path: string; lost: string; needs: string }>>)[kind] ?? null;
const DESTROY_ORDER: readonly ResourceKind[] = ['domain', 'service', 'environment', 'app', 'cache', 'database'];

/** Null: the key may not see it, or it is not there. No answer at all stays a failure. */
async function seen<T>(read: () => Promise<T>): Promise<T | null> {
    try { return await read(); } catch (error) {
        if (error instanceof Stop && (error.failure.why === 'no-access' || error.failure.why === 'not-found')) return null;
        throw error;
    }
}
type Read = Awaited<ReturnType<typeof one>>;
const theStores = (s: ProviderSession, environment: string): Promise<Read> => one(s, `/environments/${id(environment)}`, 'database,cache', VIEW);
/** What these environments use and `goes`, the ids of what the same plan destroys, does not hold. A cluster is what costs, so it is named, not the database in it. */
async function leftBy(s: ProviderSession, environments: readonly (Read | null)[], goes: readonly string[]): Promise<Leaves> {
    const stores = new Map<string, string>();
    let unseen = false;
    for (const env of environments) for (const kind of ['database', 'cache'] as const) {
        if (env === null || !env.along.says(env.data, kind) || env.data.at('relationships', kind, 'data').unsaid) { unseen = true; continue; }
        const used = env.along.one(env.data, kind);
        if (used === null) continue;
        const cluster = kind === 'database' && used.part !== null && env.along.says(used.part, 'database') && !used.part.at('relationships', 'database', 'data').unsaid ? env.along.one(used.part, 'database')?.id ?? null : null, store = kind === 'cache' ? used.id : cluster;
        if (store === null && goes.length > 0) { unseen = true; continue; }
        if (stores.has(store ?? used.id) || (store !== null && goes.includes(store))) continue;
        const its = cluster === null ? null : await seen(() => one(s, `/databases/clusters/${id(cluster)}`, null, { needs: ['database_cluster.view'] })), named = its?.data ?? used.part;
        stores.set(store ?? used.id, `the ${kind} ${quote(named === null ? used.id : attr(named, 'name').text())}`);
    }
    return { stores: [...stores.values()].sort(), unseen };
}
const leavesWords = ({ stores, unseen }: Leaves): string[] => {
    const them = stores.length > 1 ? 'them' : 'it';
    return [
        ...(stores.length > 0 ? [`It leaves ${stores.join(' and ')}, which may go on costing. If nothing else needs ${them}, remove ${them} at ${DASHBOARD}`] : []),
        ...(unseen ? [`Genie cannot see every database and cache that is used there. One that stays may go on costing. Look at ${DASHBOARD}`] : []),
    ];
};
/** The environments of an application, each asked what it uses. */
async function inApp(s: ProviderSession, environments: readonly string[]): Promise<(Read | null)[]> {
    const all: (Read | null)[] = [];
    for (const key of environments) all.push(await seen(() => theStores(s, key)));
    return all;
}

/** The database in a cluster, or the cache, that an environment uses by its own word. Null: none, or the environment is gone. */
async function usedBy(s: ProviderSession, environment: string, kind: 'database' | 'cache'): Promise<string | null> {
    try { const { data, along } = await theStores(s, environment); return along.one(data, kind)?.id ?? null; } catch (error) {
        if (error instanceof Stop && error.failure.why === 'not-found') return null;
        throw error;
    }
}
/** The environments that use a store. Null: that is not said. */
const usersOf = (p: Part, along: Along): string[] | null => (along.says(p, 'environments') && !p.at('relationships', 'environments', 'data').missing ? along.all(p, 'environments').map((x) => x.id) : null);
/**
 * Stops unless it is SEEN that nothing but `own` uses this cluster or cache, and that a cluster has one database in it. Who else uses it is not
 * named: it may be somebody else's. A key can be made for chosen applications, and whether the list then leaves out the others is not published:
 * one that leaves out an environment of `own` that uses it is not believed, and the card says how far the key sees.
 */
async function onlyOurs(s: ProviderSession, kind: 'database' | 'cache', ref: { readonly id: string; readonly name: string }, own: readonly string[]): Promise<void> {
    const called = `the ${kind} ${quote(ref.name)}`, no = (why: string): Stop => stop('refused', `${why} Genie does not destroy it. If you are sure, do it at ${DASHBOARD}`);
    const { data, along } = kind === 'database'
        ? await every(s, `/databases/clusters/${id(ref.id)}/databases`, { query: { include: 'environments' }, needs: ['database_cluster.view'] })
        : await every(s, '/caches', { query: { include: 'environments' }, needs: ['cache.view'] });
    const parts = kind === 'database' ? data : data.filter((p) => p.at('id').text() === ref.id), users = parts.map((p) => usersOf(p, along));
    if (kind === 'database' && parts.length > 1) throw no(`There is another database in ${quote(ref.name)}.`);
    if (parts.length === 0 || users.includes(null)) throw no(`Genie cannot see what uses ${called}.`);
    for (const key of own) {
        const uses = await usedBy(s, key, kind);
        if (uses !== null && parts.some((p, i) => p.at('id').text() === uses && !users[i]!.includes(key))) throw no(`Genie cannot see what uses ${called}.`);
    }
    if (users.some((ids) => ids!.some((x) => !own.includes(x)))) throw no(`Another environment uses ${called} too.`);
}

async function stateFor(s: ProviderSession, service: ProviderRef | null, want: Want): Promise<State> {
    if (want.kind === 'destroy') {
        const gone: Gone[] = [], own = new Set<string>([...(service?.kind === 'environment' ? [service] : []), ...want.refs.filter((r) => r.kind === 'environment')].map((r) => r.id));
        const goes = want.refs.filter((r) => r.kind === 'database' || r.kind === 'cache').map((r) => r.id);
        for (const ref of [...want.refs].sort((a, b) => DESTROY_ORDER.indexOf(a.kind) - DESTROY_ORDER.indexOf(b.kind) || (a.id < b.id ? -1 : 1))) {
            const kind = thing(ref.kind);
            if (!kind) throw stop('refused', `Genie cannot delete a ${ref.kind} at ${NAME}. Delete it there.`);
            const { data, along } = await one(s, `${kind.path}${id(ref.id)}`, ref.kind === 'app' ? 'environments' : ref.kind === 'environment' ? 'database,cache' : null);
            if (data.at('id').text() !== ref.id) throw stop('not-understood', `${NAME} answered with another ${ref.kind}.`);
            // A store goes under the name it has there, which is what the person types.
            const named: ProviderRef = { id: ref.id, kind: ref.kind, name: ref.kind === 'database' || ref.kind === 'cache' ? attr(data, 'name').text() : ref.name };
            const takes = ref.kind === 'app' ? along.all(data, 'environments').map((x) => x.id).sort() : [];
            // An application comes before every store in this order.
            for (const key of takes) own.add(key);
            if (ref.kind === 'database' || ref.kind === 'cache') await onlyOurs(s, ref.kind, named, [...own]);
            const leaves = ref.kind === 'app' ? await leftBy(s, await inApp(s, takes), goes) : ref.kind === 'environment' ? await leftBy(s, [{ data, along }], goes) : null;
            gone.push({ ref: named, ...(leaves ? { leaves } : {}), ...(ref.kind === 'app' ? { takes } : ref.kind === 'database' || ref.kind === 'cache' ? { own: [...own].sort() } : {}), with: ref.kind === 'app' ? along.all(data, 'environments').map((x) => (x.part ? attr(x.part, 'name').text() : x.id)).sort() : [] });
        }
        return { of: 'destroy', gone };
    }
    if (service === null) {
        if (want.kind !== 'be') throw stop('refused', 'There is no environment yet to do this to. Make it first.');
        const { spec } = want;
        // An application is found by what the person picked, never by its name: another one may have the same.
        const picked = spec.fields['application'] || null, app = picked === null ? null : appOf((await one(s, `/applications/${id(picked)}`, null, { needs: ['application.view'] })).data);
        if (app !== null && app.id !== picked) throw stop('not-understood', `${NAME} answered with another application.`);
        const taken = app === null && (await every(s, '/applications', { query: { 'filter[name]': spec.name }, needs: ['application.view'] })).data.some((p) => appOf(p).name === spec.name);
        const environments = app === null ? [] : byName((await every(s, `/applications/${id(app.id)}/environments`, VIEW)).data.map((p) => ({ id: p.at('id').text(), name: attr(p, 'name').text() })));
        return { of: 'new', application: app, taken, environments, ...(await wantedStores(s, spec.resources)) };
    }
    if (service.kind !== 'environment') throw stop('refused', `At ${NAME} an environment is what is deployed. Pick one.`);
    const { data, along } = await one(s, `/environments/${id(service.id)}`, ENVIRONMENT, VIEW);
    const environment = environmentOf(s, data, along);
    if (want.kind !== 'be') {
        const live = along.one(data, 'currentDeployment')?.id ?? null, neverRan = want.kind === 'deploy' && environment.stopped && live === null && await nothingRan(s, environment);
        const may = want.kind === 'deploy' ? (await get(s, '/meta/token')).at('data', 'abilities').texts() : [], can = (n: string): boolean => may.includes('*') || may.includes(n);
        const use = can(HOOK_RIGHT), app = along.one(data, 'application')?.part, of = app ? appOf(app) : null;
        const forge = of?.forge && Object.hasOwn(FORGES, of.forge) ? FORGES[of.forge]! : null;
        const seen = want.kind === 'deploy' ? (await deploymentsOf(s, environment.id, want.commit)).map((p) => p.at('id').text()).sort() : [];
        const back = want.kind === 'go-back' ? await deploymentOf(s, environment.id, want.deployId) : null;
        return { of: 'deploy', environment, neverRan, live, repo: of && forge && environment.branch ? { url: `${forge}${of.repository}`, branch: environment.branch } : null, mayHook: { use, turnOn: use && can('environment.edit') }, seen, back: back && { id: back.at('id').text(), can: canGoBack(back) } };
    }
    const app = along.one(data, 'application')?.part;
    if (!app) throw stop('not-understood', `${NAME} did not say which application this environment is in.`);
    const instances: InstanceState[] = [];
    for (const x of along.all(data, 'instances')) {
        if (!x.part) throw stop('not-understood', `${NAME} did not describe an instance it names.`);
        const runs = want.spec.kind === 'worker' && attr(x.part, 'name').text() === want.spec.name ? (await every(s, `/instances/${id(x.id)}/background-processes`)).data.map((p) => `${attr(p, 'processes').whole()}x ${attr(p, 'command').textOrNull() ?? attr(p, 'type').text()}`).sort() : null;
        instances.push(instanceOf(x.part, runs));
    }
    // The list does not say which DNS records a domain needs, so each wanted one is asked for that. `verify`: looking must not start a check there.
    const domains: DomainState[] = [], wantedDomains = new Set(want.spec.resources.filter((r) => r.kind === 'domain').map((r) => r.name));
    for (const p of (await every(s, `/environments/${id(environment.id)}/domains`, VIEW)).data) {
        if (wantedDomains.has(attr(p, 'name').text())) domains.push(domainOf((await one(s, `/domains/${id(p.at('id').text())}?verify=0`, null, VIEW)).data));
    }
    return { of: 'environment', application: appOf(app), environment, instances: byName(instances), domains: byName(domains), ...(await wantedStores(s, want.spec.resources)) };
}
/** Whether stopping one empties its current deployment is not published, so its deployments are asked. What cannot be read is not "none". */
async function nothingRan(s: ProviderSession, environment: EnvironmentState): Promise<boolean> {
    try { return (await deploymentsOf(s, environment.id, null)).length === 0; } catch (error) {
        if (!(error instanceof Stop)) throw error;
        throw new Stop({ ...error.failure, reason: `Genie cannot see whether anything ever ran in the environment ${quote(environment.name)}, which is stopped at ${NAME}. ${error.failure.reason}` }, error.lost);
    }
}
const canGoBack = (p: Part): boolean => attr(p, 'is_rollback_target').truth();
/** One of THIS environment. The id alone finds those of every other one too. */
async function deploymentOf(s: ProviderSession, environment: string, key: string): Promise<Part> {
    const { data, along } = await one(s, `/deployments/${id(key)}`, 'environment', VIEW);
    if (data.at('id').text() !== key || along.one(data, 'environment')?.id !== environment) throw stop('not-found', `${NAME} has no such deployment of this environment. Read the deployments again.`);
    return data;
}
/** So many pages of those that succeeded are looked through for the one that can be gone back to. */
const PAGES_BACK = 5;
/** The newest ones, and in any case the one that can be gone back to, however many failed after it. */
async function deploymentsToShow(s: ProviderSession, environment: string): Promise<Part[]> {
    const path = `/environments/${id(environment)}/deployments`, { data, more } = await every(s, path, VIEW, { pages: 1 });
    if (!more || data.some(canGoBack)) return data;
    const seen = new Set(data.map((p) => p.at('id').text()));
    return [...data, ...(await every(s, path, { query: { 'filter[status]': 'deployment.succeeded' }, ...VIEW }, { pages: PAGES_BACK, until: canGoBack })).data.filter((p) => !seen.has(p.at('id').text()))];
}
const deploymentsOf = async (s: ProviderSession, environment: string, commit: string | null): Promise<Part[]> => (commit === null ? (await get(s, `/environments/${id(environment)}/deployments`, VIEW)).at('data').list() : (await every(s, `/environments/${id(environment)}/deployments`, { query: { 'filter[commit_hash]': commit }, ...VIEW })).data);

/* ---------- planning ---------- */

/** What an earlier step of the plan makes, by its place, or what is there. */
type Where = { readonly made: number } | { readonly id: string };
type Body = { readonly [key: string]: Json };
type Doing =
    | { readonly do: 'application'; readonly send: Body }
    | { readonly do: 'new-environment'; readonly application: string; readonly send: Body }
    | { readonly do: 'environment'; readonly of: Where; readonly send: Body; readonly database?: Where; readonly cache?: Where }
    | { readonly do: 'size'; readonly of: Where; readonly instance?: string; readonly send: Body }
    | { readonly do: 'worker'; readonly of: Where; readonly send: Body }
    | { readonly do: 'variables'; readonly of: Where; readonly names: readonly string[]; readonly marks: readonly string[] }
    | { readonly do: 'database'; readonly send: Body } | { readonly do: 'cache'; readonly send: Body }
    | { readonly do: 'domain'; readonly of: Where; readonly send: Body }
    | { readonly do: 'deploy'; readonly environment: string; readonly commit: string; readonly repo: { readonly url: string; readonly branch: string } } | { readonly do: 'hook'; readonly environment: string; readonly commit: string; readonly seen: readonly string[] }
    | { readonly do: 'go-back'; readonly environment: string; readonly deployment: string }
    | { readonly do: 'delete'; readonly kind: ResourceKind; readonly id: string; /** Of a cluster or cache. */ readonly name?: string; readonly own?: readonly string[]; /** Of an application or environment: the clusters and caches that go by the same approval. */ readonly goes?: readonly string[] };

/** The variables whose values `applied` fetches for this. */
const asksFor = (doing: Doing): readonly string[] => (doing.do === 'variables' ? doing.names : []);
const step = (kind: ProviderStep['kind'], resource: ProviderStep['resource'], doing: Doing, more: Partial<Pick<ProviderStep, 'detail' | 'alsoMeans' | 'loses' | 'gives' | 'takes'>> = {}): PlannedStep => planned({ kind, resource, with: doing as unknown as Json, gives: [], price: PRICE, ...more }, asksFor(doing));
const NEXT_DEPLOY = 'It works from the next deployment on.';
const AT_EVERY_PUSH = `${NAME} deploys by itself at every push to the branch, unless “Deploy at every push” is set to no.`;

function forgeOf(spec: TargetSpec): { readonly forge: string; readonly repository: string } {
    const found = repoAt(spec.repo.url);
    if (!found) throw stop('refused', 'The address of the repository cannot be read. Check the remote of the repository in this workspace.');
    const known = { 'github.com': 'github', 'gitlab.com': 'gitlab', 'bitbucket.org': 'bitbucket' }[found.host];
    const forge = spec.fields['source_control'] || known;
    if (!forge) throw stop('refused', `${NAME} must be told what kind of host the repository is on. Missing: source_control.`);
    return { forge, repository: found.path };
}
function need(fields: Readonly<Record<string, string>>, names: readonly string[], of: string): void {
    const missing = names.filter((n) => !fields[n]);
    if (missing.length > 0) throw stop('refused', `Something is not filled in for ${of}. Missing: ${missing.join(', ')}.`);
}
function numbered(fields: Readonly<Record<string, string>>, name: string): number {
    const text = fields[name] ?? '', value = Number(text);
    if (text.trim() === '' || !Number.isFinite(value)) throw stop('refused', `${name} must be a number.`);
    return value;
}
function yes(fields: Readonly<Record<string, string>>, name: string): boolean {
    if (fields[name] !== 'yes' && fields[name] !== 'no') throw stop('refused', `${name} must be yes or no.`);
    return fields[name] === 'yes';
}
function scale(fields: Readonly<Record<string, string>>): Record<string, Json> {
    return { ...(fields['size'] ? { size: fields['size'] } : {}), ...(fields['scaling'] ? { scaling_type: fields['scaling'] } : {}), ...(fields['min_replicas'] ? { min_replicas: numbered(fields, 'min_replicas') } : {}), ...(fields['max_replicas'] ? { max_replicas: numbered(fields, 'max_replicas') } : {}) };
}
const sameScale = (is: InstanceState, want: Body): boolean => (want['size'] ?? is.size) === is.size && (want['scaling_type'] ?? is.scaling) === is.scaling && (want['min_replicas'] ?? is.min) === is.min && (want['max_replicas'] ?? is.max) === is.max;

interface TypeOfDatabase { readonly type: string; readonly label: string; readonly versions: readonly string[]; readonly regions: readonly string[]; readonly config: readonly { readonly name: string; readonly type: string; readonly needed: boolean; readonly values: readonly string[] | null }[] }
async function databaseTypes(s: ProviderSession): Promise<TypeOfDatabase[]> {
    return (await get(s, '/databases/types')).at('data').list().map((t) => ({
        type: t.at('type').text(), label: t.at('label').text(), versions: t.at('versions').texts(), regions: t.at('regions').texts(),
        config: t.at('config_schema').list().map((c) => ({ name: c.at('name').text(), type: c.at('type').text(), needed: c.at('required').truth(), values: c.at('enum').missing ? null : c.at('enum').list().map((v) => v.word()) })),
    }));
}

/** What the size of an instance is made of (`scale`). */
const SCALE = ['size', 'scaling', 'min_replicas', 'max_replicas'] as const;

async function databaseBody(s: ProviderSession, wanted: WantedResource): Promise<{ readonly send: Body; readonly gives: readonly Given[] }> {
    const { fields } = wanted;
    need(fields, ['database_type', 'database_version', 'region'], `the database ${quote(wanted.name)}`);
    const type = (await databaseTypes(s)).find((t) => t.type === fields['database_type']);
    if (!type) throw stop('refused', `${NAME} has no such kind of database any more. Pick another kind.`);
    need(fields, type.config.filter((c) => c.needed).map((c) => `config.${c.name}`), `the database ${quote(wanted.name)}`);
    const config: Record<string, Json> = {};
    for (const c of type.config) {
        const at = `config.${c.name}`;
        if (!fields[at]) continue;
        config[c.name] = c.type === 'boolean' ? yes(fields, at) : c.type === 'integer' || c.type === 'number' ? numbered(fields, at) : fields[at];
    }
    return { send: { type: type.type, version: fields['database_version']!, name: wanted.name, region: fields['region']!, config }, gives: fieldsGiven(fields, ['database_type', 'database_version', 'region', ...type.config.map((c) => `config.${c.name}`)], { resource: wanted.name }) };
}
const CACHE_FIELDS = ['cache_type', 'cache_size', 'region', 'cache_auto_upgrade', 'cache_public'] as const;
function cacheBody(wanted: WantedResource): Body {
    const { fields } = wanted;
    need(fields, CACHE_FIELDS, `the cache ${quote(wanted.name)}`);
    return { type: fields['cache_type']!, name: wanted.name, region: fields['region']!, size: fields['cache_size']!, auto_upgrade_enabled: yes(fields, 'cache_auto_upgrade'), is_public: yes(fields, 'cache_public') };
}
const cannotChange = (what: string, name: string): Stop => stop('refused', `There is a ${what} ${quote(name)} at ${NAME} already, with other settings. Genie cannot change those there yet: change them at ${NAME}, or take another name.`);
const wordOf = (v: Json): string => (typeof v === 'boolean' ? (v ? 'yes' : 'no') : String(v));

async function planBe(s: ProviderSession, spec: TargetSpec, state: Extract<State, { of: 'new' | 'environment' }>): Promise<{ steps: PlannedStep[]; first: PersonFirst[] }> {
    const steps: PlannedStep[] = [], first: PersonFirst[] = [];
    const { fields } = spec;
    const { forge, repository } = forgeOf(spec);
    for (const r of spec.resources) if (r.kind !== 'database' && r.kind !== 'cache' && r.kind !== 'domain') throw stop('refused', `Genie cannot make a ${r.kind} at ${NAME} yet. Make it there.`);
    for (const kind of ['database', 'cache'] as const) if (spec.resources.filter((r) => r.kind === kind).length > 1) throw stop('refused', `An environment at ${NAME} has one ${kind}. Take the others out of the plan.`);
    if (spec.kind === 'worker') { need(fields, ['size', 'scaling', 'processes'], 'the worker'); if (!spec.start) throw stop('refused', 'A worker needs the command it runs. Missing: start.'); }

    const app = state.application, there = state.of === 'environment' ? state.environment : null;
    const secrets = spec.env.filter((e) => e.secret).map((e) => e.name), unset = secrets.filter((n) => !there?.secrets.includes(n));
    const secretWords = `Genie cannot set secrets at ${NAME} yet, and does not send them as plain variables. Set ${quoted(unset)} as a secret there and attach it to the environment.`;
    if (app) {
        if (app.repository.toLowerCase() !== repository.toLowerCase() || (app.forge !== null && app.forge !== forge)) throw stop('refused', `The application ${quote(app.name)} at ${NAME} is of another repository. Take another name.`);
        if (fields['region'] && fields['region'] !== app.region) throw stop('refused', `An application at ${NAME} stays in its region (${quote(app.region)}). Leave the region as it is, or make a new application.`);
        if ((app.folder ?? '') !== (spec.repo.folder ?? '')) throw stop('refused', `The application ${quote(app.name)} at ${NAME} is built from another folder of the repository. Take another name.`);
        if (!there && fields['entrypoint']) throw stop('refused', `At ${NAME} the entry point belongs to the application, and this one is there already. Leave it empty, or make a new application.`);
    }
    if (state.of === 'new' && state.taken) throw stop('refused', NAME_TAKEN);
    if (state.of === 'new' && state.environments.some((e) => e.name === spec.environment)) throw stop('refused', NAME_TAKEN);
    if (there && spec.kind === 'static' !== (there.mode === 'static')) throw stop('refused', `An environment at ${NAME} cannot be changed between a static site and a running app. Make a new environment for it.`);

    const push = fields['push_to_deploy'] ? yes(fields, 'push_to_deploy') : null;
    const notes = unset.length > 0 && !there ? [`${secretWords} Do it before the first deployment: ${SECRETS_PAGE}`] : [];
    const serving: Body = spec.kind === 'static' ? { serving: { mode: 'static', ...(fields['static_folder'] ? { root: fields['static_folder'] } : {}) } } : {};
    const build: Body = spec.build === null ? {} : { build_command: spec.build };
    /** What both ways to a new environment send. */
    const ofNew: readonly Given[] = [...(spec.build === null ? [] : [{ of: 'build' as const }]), ...(spec.kind === 'static' ? fieldsGiven(fields, ['static_folder']) : [])];
    let at: Where, made = false;
    if (there) at = { id: there.id };
    else if (app) {
        steps.push(step('create', { kind: 'environment', name: spec.environment }, { do: 'new-environment', application: app.id, send: { name: spec.environment, branch: spec.repo.branch, ...serving, ...build } }, { alsoMeans: [...notes, ...(push === null ? [AT_EVERY_PUSH] : [])], gives: [...ofNew, ...fieldsGiven(fields, ['application'])] }));
        at = { made: 0 };
        made = true;
    } else {
        need(fields, ['region'], 'the application');
        steps.push(step('create', { kind: 'app', name: spec.name }, { do: 'application', send: { name: spec.name, repository, region: fields['region']!, source_control_provider_type: forge, ...serving, ...build, ...(spec.repo.folder ? { root_directory: spec.repo.folder } : {}), ...(fields['entrypoint'] ? { entrypoint: fields['entrypoint'] } : {}) } }, { ...(notes.length > 0 ? { alsoMeans: notes } : {}), gives: [...ofNew, ...fieldsGiven(fields, ['region', 'entrypoint', 'source_control'])] }));
        at = { made: 0 };
    }

    const attach: { database?: Where; cache?: Where } = {}, connects: Given[] = [];
    for (const wanted of spec.resources) {
        if (wanted.kind === 'database') {
            const used = (d: DatabaseState): boolean => there !== null && there.schema !== null && d.schemas.includes(there.schema);
            const picked = pickedId(wanted) !== null, all = state.databases.filter((d) => isWanted(wanted, d)), is = all.find(used) ?? all[0];
            if (picked && !is) throw pickedIsGone(NAME, wanted);
            if (!picked && is && !used(is)) throw mayBeAnothers();
            // As picked it is taken as it is.
            const asked = picked ? null : await databaseBody(s, wanted), body = asked?.send;
            if (is) {
                if (body && (is.type !== body['type'] || (is.version ?? body['version']) !== body['version'] || is.region !== body['region'] || Object.entries(body['config'] as Body).some(([k, v]) => is.config[k] !== wordOf(v)))) throw cannotChange('database', is.name);
                if (!used(is)) { attach.database = { id: is.id }; connects.push(...fieldsGiven(wanted.fields, ['database_id'], { resource: wanted.name })); }
            } else if (asked) { attach.database = { made: steps.length }; steps.push(step('create', { kind: 'database', name: wanted.name }, { do: 'database', send: asked.send }, { gives: asked.gives })); }
        } else if (wanted.kind === 'cache') {
            const picked = pickedId(wanted) !== null, all = state.caches.filter((c) => isWanted(wanted, c)), is = all.find((c) => c.id === there?.cache) ?? all[0];
            if (picked && !is) throw pickedIsGone(NAME, wanted);
            if (!picked && is && is.id !== there?.cache) throw mayBeAnothers();
            const body = picked ? null : cacheBody(wanted);
            if (is) {
                if (body && (is.type !== body['type'] || is.size !== body['size'] || is.region !== body['region'] || is.autoUpgrade !== body['auto_upgrade_enabled'] || is.open !== body['is_public'])) throw cannotChange('cache', is.name);
                if (there?.cache !== is.id) { attach.cache = { id: is.id }; connects.push(...fieldsGiven(wanted.fields, ['cache_id'], { resource: wanted.name })); }
            } else if (body) { attach.cache = { made: steps.length }; steps.push(step('create', { kind: 'cache', name: wanted.name }, { do: 'cache', send: body }, { gives: fieldsGiven(wanted.fields, CACHE_FIELDS, { resource: wanted.name }) })); }
        }
    }

    // A new application comes with a first environment of its own: it gets the wanted name and branch here.
    const send: Record<string, Json> = {
        ...(made || there?.name === spec.environment ? {} : { name: spec.environment }),
        ...(made || there?.branch === spec.repo.branch ? {} : { branch: spec.repo.branch }),
        ...(made || spec.build === null || there?.build === spec.build ? {} : { build_command: spec.build }),
        ...(spec.kind === 'worker' || spec.start === null || there?.start === spec.start ? {} : { start_command: spec.start }),
        ...(!fields['deploy_command'] || there?.deploy === fields['deploy_command'] ? {} : { deploy_command: fields['deploy_command'] }),
        // "8.4:1" is what is sent, "8.4" what is read back.
        ...(!fields['php_version'] || there?.php === fields['php_version'].split(':')[0] ? {} : { php_version: fields['php_version'] }),
        ...(!fields['node_version'] || there?.node === fields['node_version'] ? {} : { node_version: fields['node_version'] }),
        ...(push === null || there?.pushToDeploy === push ? {} : { uses_push_to_deploy: push }),
    };
    if (Object.keys(send).length > 0 || attach.database || attach.cache) {
        const uses = [...(attach.database && 'id' in attach.database ? ['database'] : []), ...(attach.cache && 'id' in attach.cache ? ['cache'] : [])];
        const alsoMeans = [NEXT_DEPLOY, ...(uses.length > 0 ? [`It uses the ${uses.join(' and the ')} of that name that is there already.`] : []), ...(!there && !made && push === null ? [AT_EVERY_PUSH] : [])];
        steps.push(step('update', { kind: 'environment', name: spec.environment, ...(there ? { providerId: there.id } : {}) }, { do: 'environment', of: at, send, ...attach }, { alsoMeans, gives: [...('build_command' in send ? [{ of: 'build' as const }] : []), ...('start_command' in send ? [{ of: 'start' as const }] : []), ...fieldsGiven(fields, [...['deploy_command', 'php_version', 'node_version'].filter((f) => f in send), ...('uses_push_to_deploy' in send ? ['push_to_deploy'] : [])]), ...connects] }));
        if (!there && !made) at = { made: steps.length - 1 };
    }

    const instances = state.of === 'environment' ? state.instances : [];
    const size = scale(fields);
    if (spec.kind === 'worker') {
        const runs = numbered(fields, 'processes'), is = instances.find((i) => i.name === spec.name);
        if (!is) steps.push(step('create', { kind: 'service', name: spec.name }, { do: 'worker', of: at, send: { name: spec.name, type: 'service', ...size, background_processes: [{ type: 'custom', processes: runs, command: spec.start! }] } }, { gives: [{ of: 'start' }, ...fieldsGiven(fields, [...SCALE, 'processes'])] }));
        else if (is.runs?.length !== 1 || is.runs[0] !== `${runs}x ${spec.start}`) throw cannotChange('worker', is.name);
        else if (!sameScale(is, size)) steps.push(step('update', { kind: 'service', name: is.name, providerId: is.id }, { do: 'size', of: at, instance: is.id, send: size }, { gives: fieldsGiven(fields, SCALE) }));
    } else if (spec.kind === 'web' && Object.keys(size).length > 0) {
        const is = instances.find((i) => i.type === 'app');
        if (!is || !sameScale(is, size)) steps.push(step('update', { kind: 'service', name: is?.name ?? 'app', ...(is ? { providerId: is.id } : {}) }, { do: 'size', of: at, ...(is ? { instance: is.id } : {}), send: size }, { gives: fieldsGiven(fields, SCALE) }));
    }

    const vars = byName(spec.env.filter((e) => !e.secret && there?.vars?.find((v) => v.name === e.name)?.mark !== e.mark));
    if (vars.length > 0) steps.push(step('set-env', { kind: 'environment', name: spec.environment, ...(there ? { providerId: there.id } : {}) }, { do: 'variables', of: at, names: vars.map((v) => v.name), marks: vars.map((v) => v.mark) }, { alsoMeans: [NEXT_DEPLOY] }));

    for (const wanted of spec.resources.filter((r) => r.kind === 'domain')) {
        const is = state.of === 'environment' ? state.domains.find((d) => d.name === wanted.name) : undefined;
        if (!is) steps.push(step('create', { kind: 'domain', name: wanted.name }, { do: 'domain', of: at, send: { name: wanted.name } }, { alsoMeans: ['You then set the DNS records it asks for where the domain is kept.'] }));
        else if (is.action !== null) first.push({ what: is.records.length > 0 ? `Set these DNS records where ${quote(is.name)} is kept: ${is.records.map(quote).join('; ')}` : `${NAME} waits for something at the domain ${quote(is.name)}. Look there.`, pageUrl: DASHBOARD });
    }
    if (there && unset.length > 0) first.push({ what: secretWords, pageUrl: SECRETS_PAGE });
    return { steps, first };
}

async function planOf(s: ProviderSession, want: Want, state: State): Promise<{ steps: PlannedStep[]; first: PersonFirst[] }> {
    if (want.kind === 'be' && (state.of === 'new' || state.of === 'environment')) return planBe(s, want.spec, state);
    if (want.kind === 'destroy' && state.of === 'destroy') {
        const goes = state.gone.filter((g) => g.own).map((g) => g.ref.id);
        return { first: [], steps: state.gone.map(({ ref, with: along, leaves, takes, own }) => step('destroy', { kind: ref.kind, name: ref.name, providerId: ref.id }, { do: 'delete', kind: ref.kind, id: ref.id, ...(own ? { name: ref.name, own } : {}), ...(leaves && goes.length > 0 ? { goes } : {}) }, { ...(own ? { alsoMeans: ['Nothing else uses it, as far as this key can see.'] } : {}), ...(takes ? { takes } : {}), loses: ref.kind === 'app' && along.length > 0 ? `${thing(ref.kind)!.lost} In it now: ${quoted(along)}.` : thing(ref.kind)!.lost, ...(leaves && leavesWords(leaves).length > 0 ? { alsoMeans: leavesWords(leaves) } : {}) })) };
    }
    if (state.of !== 'deploy' || want.kind === 'be' || want.kind === 'destroy') throw stop('refused', 'This plan was made against another state. Read again.');
    const { environment } = state, resource = { kind: 'environment' as const, name: environment.name, providerId: environment.id };
    if (environment.stopped && !(want.kind === 'deploy' && state.neverRan)) throw stop('refused', `The environment ${quote(environment.name)} is stopped at ${NAME}. Start it there first.`);
    if (want.kind === 'go-back') {
        if (state.back?.id !== want.deployId || !state.back.can) throw stop('refused', `${NAME} does not offer going back to this deployment. Pick another one, or deploy its commit as a plan of its own.`);
        return { first: [], steps: [step('rollback', resource, { do: 'go-back', environment: environment.id, deployment: want.deployId }, { alsoMeans: ['The variables and secrets of that deployment come back with it.', 'Database migrations are not undone.', 'Its deploy commands run again.'] })] };
    }
    // By the hook exactly the approved commit is built. Where it is off and the key may turn it on, that is part of what is approved.
    if (environment.deployHook ? state.mayHook.use : state.mayHook.turnOn) {
        const turnOn = environment.deployHook ? [] : [step('update', resource, { do: 'environment', of: { id: environment.id }, send: { uses_deploy_hook: true } }, { detail: 'Turn the deploy hook on', alsoMeans: ['With it, exactly the commit you approve is built, now and later.', `It changes this setting at ${NAME} for good, and makes a new credential there: an address with which anyone who has it can deploy this branch. Genie does not keep it.`] })];
        return { first: [], steps: [...turnOn, step('deploy', resource, { do: 'hook', environment: environment.id, commit: want.commit, seen: state.seen })] };
    }
    if (state.repo === null) throw stop('refused', `Genie cannot see at the repository which commit ${NAME} would build. Turn the deploy hook of the environment on at ${DASHBOARD}, and give the key the right ${HOOK_RIGHT}.`);
    return { first: [], steps: [step('deploy', resource, { do: 'deploy', environment: environment.id, commit: want.commit, repo: state.repo }, { alsoMeans: [`${NAME} builds the newest commit of the branch ${quote(state.repo.branch)} at that moment, whatever it is. Genie looks right before, and deploys nothing if it is another one. A push in the seconds after that look would still be built.`, `With the deploy hook of the environment, exactly the commit you approve is built. This key may not use it: it needs the right ${HOOK_RIGHT}, which you give it at ${DASHBOARD}.`] })] };
}

/* ---------- doing ---------- */

const made = (kind: ResourceKind, p: Part, name: string): ProviderRef => ({ id: p.at('id').text(), kind, name });
function placed(where: Where, ports: ApplyPorts): ProviderRef | null {
    if ('id' in where) return null;
    const ref = ports.made.get(where.made);
    if (!ref) throw stop('refused', 'A step before this one has not been done. Make the plan again.');
    return ref;
}
async function environmentAt(s: ProviderSession, where: Where, ports: ApplyPorts): Promise<string> {
    const ref = placed(where, ports);
    if (ref === null) return (where as { id: string }).id;
    if (ref.kind !== 'app') return ref.id;
    const { data, along } = await one(s, `/applications/${id(ref.id)}`, 'defaultEnvironment', { needs: ['application.view'] });
    const found = along.one(data, 'defaultEnvironment');
    if (!found) throw stop('refused', `${NAME} made the application without a first environment. Look there.`);
    return found.id;
}

/** The environment a new application came with. Null: it could not be seen. The application is made all the same, and the next step says it again. */
async function firstOf(s: ProviderSession, app: ProviderRef): Promise<ProviderRef | null> {
    try {
        const { data, along } = await one(s, `/applications/${id(app.id)}`, 'defaultEnvironment', { needs: ['application.view'] }), found = along.one(data, 'defaultEnvironment');
        return found && { id: found.id, kind: 'environment', name: found.part ? `${app.name} ${attr(found.part, 'name').text()}` : app.name };
    } catch { return null; }
}

const STORE_BUSY = new Set(['creating', 'updating', 'restarting', 'upgrading', 'moving', 'restoring', 'unknown']);
const STORE_GONE = new Set(['stopped', 'restore_failed', 'disabled', 'snapshotting_before_archiving', 'archiving', 'archived', 'deleting', 'deleted']);
function storeState(p: Part, what: string): Followed {
    const status = attr(p, 'status').text();
    if (status === 'available') return { state: 'done' };
    if (STORE_BUSY.has(status)) return { state: 'working' };
    if (STORE_GONE.has(status)) return { state: 'failed', reason: `${NAME} says of the ${what}: ${status}. Look at ${DASHBOARD}` };
    throw stop('not-understood', `${NAME} gave the ${what} a state its API description does not know.`);
}

const QUEUED = 'queued:';
async function applied(s: ProviderSession, doing: Doing, ports: ApplyPorts, change: { sent: boolean }): Promise<Applied> {
    const act = async (method: 'POST' | 'PATCH' | 'DELETE', path: string, needs: string, body?: Json, quiet = false): Promise<HttpAnswer> => {
        change.sent = true;
        return send(s, method, `${BASE}${path}`, { needs: [needs], quiet, ...(body === undefined ? {} : { body }), ...(method === 'POST' ? { key: ports.operationKey } : {}) });
    };
    const done = (ref: ProviderRef | null, answer: HttpAnswer, state: 'done' | 'begun' = 'done', stays: readonly string[] = []): Applied => ({ ok: true, state, made: ref, requestId: header(answer, 'x-request-id'), ...(stays.length > 0 ? { stays } : {}) });
    const data = (answer: HttpAnswer): Part => parsed(NAME, answer).at('data');
    /** Those of a list that have the name. */
    const looked = (kind: ResourceKind, path: string, name: string, needs: string, state: 'done' | 'begun', sending: () => Promise<Applied>): Promise<Applied> => orLooked({ provider: NAME, pageUrl: DASHBOARD, state, all: async () => (await every(s, path, { needs: [needs] })).data.filter((p) => attr(p, 'name').text() === name).map((p) => made(kind, p, name)) }, sending);
    const deployments = (all: () => Promise<readonly string[]>, sending: () => Promise<Applied>, late = false): Promise<Applied> => orLooked({ provider: NAME, pageUrl: DASHBOARD, state: 'begun', late, all: async () => (await all()).map((key) => ({ id: key, kind: 'environment', name: key })) }, sending);
    const ofCommit = async (environment: string, commit: string): Promise<string[]> => (await deploymentsOf(s, environment, commit)).map((p) => p.at('id').text());
    switch (doing.do) {
        case 'application': {
            const result = await looked('app', '/applications', String(doing.send['name']), 'application.view', 'done', async () => { const a = await act('POST', '/applications', 'application.create', doing.send), p = data(a); return done(made('app', p, attr(p, 'name').text()), a); });
            if (!result.ok || !result.made) return result;
            const serves = await firstOf(s, result.made);
            return serves ? { ...result, serves } : result;
        }
        case 'new-environment': {
            const path = `/applications/${id(doing.application)}/environments`, name = String(doing.send['name']);
            return looked('environment', path, name, 'environment.view', 'done', async () => {
                const a = await act('POST', path, 'environment.create', doing.send);
                // Its published answer is an empty object, so the new environment is looked up by its name.
                const found = (await every(s, path, VIEW)).data.find((p) => attr(p, 'name').text() === name);
                if (!found) throw stop('not-understood', `${NAME} took the new environment, and does not list it.`);
                return done(made('environment', found, name), a);
            });
        }
        case 'environment': {
            const key = await environmentAt(s, doing.of, ports);
            const body: Record<string, Json> = { ...doing.send };
            if (doing.database) {
                const cluster = placed(doing.database, ports)?.id ?? (doing.database as { id: string }).id;
                const { data: db, along } = await one(s, `/databases/clusters/${id(cluster)}`, 'databases', { needs: ['database_cluster.view'] });
                const schema = along.one(db, 'databases');
                if (!schema) throw stop('refused', `The database cluster at ${NAME} has no database in it yet. Add one there first.`);
                body['database_schema_id'] = schema.id;
            }
            if (doing.cache) body['cache_id'] = placed(doing.cache, ports)?.id ?? (doing.cache as { id: string }).id;
            const a = await act('PATCH', `/environments/${id(key)}`, 'environment.edit', body), p = data(a);
            return done(made('environment', p, attr(p, 'name').text()), a);
        }
        case 'size': {
            let key = doing.instance;
            if (key === undefined) {
                const app = (await every(s, `/environments/${id(await environmentAt(s, doing.of, ports))}/instances`, { needs: ['environment_instance.view'] })).data.find((p) => attr(p, 'type').text() === 'app');
                if (!app) throw stop('refused', `The environment has no app instance at ${NAME} yet, so it has no size to set. Set it there.`);
                key = app.at('id').text();
            }
            const a = await act('PATCH', `/instances/${id(key)}`, 'environment_instance.edit', doing.send), p = data(a);
            return done(made('service', p, attr(p, 'name').text()), a);
        }
        case 'worker': { const key = await environmentAt(s, doing.of, ports), a = await act('POST', `/environments/${id(key)}/instances`, 'environment_instance.create', doing.send), p = data(a); return done(made('service', p, attr(p, 'name').text()), a); }
        case 'variables': {
            const key = await environmentAt(s, doing.of, ports);
            const variables: { key: string; value: string }[] = [];
            for (const [i, name] of doing.names.entries()) {
                const value = await ports.secret(name);
                if (s.mark(name, value) !== doing.marks[i]) throw stop('refused', `The value of ${name} is another one than the one that was approved. Make the plan again.`);
                variables.push({ key: name, value });
            }
            const a = await act('POST', `/environments/${id(key)}/variables`, 'environment_variable.edit', { method: 'append', variables }, true);
            data(a).at('id').text();
            return done(null, a);
        }
        case 'database': return looked('database', '/databases/clusters', String(doing.send['name']), 'database_cluster.view', 'begun', async () => { const a = await act('POST', '/databases/clusters', 'database_cluster.create', doing.send), p = data(a); return done(made('database', p, attr(p, 'name').text()), a, 'begun'); });
        case 'cache': return looked('cache', '/caches', String(doing.send['name']), 'cache.view', 'begun', async () => { const a = await act('POST', '/caches', 'cache.create', doing.send), p = data(a); return done(made('cache', p, attr(p, 'name').text()), a, 'begun'); });
        case 'domain': { const path = `/environments/${id(await environmentAt(s, doing.of, ports))}/domains`; return looked('domain', path, String(doing.send['name']), 'environment.view', 'done', async () => { const a = await act('POST', path, 'environment_domain.create', doing.send), p = data(a); return done(made('domain', p, attr(p, 'name').text()), a); }); }
        case 'deploy': {
            await atApproved(ports, doing.repo, doing.commit);
            // It may also wait behind another one, and is in a list of its own then.
            const waiting = async (): Promise<string[]> => (await every(s, `/environments/${id(doing.environment)}/queued-deployments`, { query: { include: 'deployment' }, ...VIEW })).data.filter((p) => attr(p, 'status').text() === 'pending').map((p) => `${QUEUED}${p.at('id').text()}`);
            return deployments(async () => [...await ofCommit(doing.environment, doing.commit), ...await waiting()], async () => {
                const a = await act('POST', `/environments/${id(doing.environment)}/deployments`, 'deployment.create'), p = data(a), waits = p.at('type').text() === 'queuedDeployments';
                return done({ id: `${waits ? QUEUED : ''}${p.at('id').text()}`, kind: 'environment', name: 'deployment' }, a, 'begun');
            });
        }
        case 'hook': {
            // The host shows the hook's address only in this one answer: the approved step's own environment, with no neighbours.
            const { data: environment } = await one(s, `/environments/${id(doing.environment)}`, null, VIEW);
            const address = attr(environment, 'uses_deploy_hook').truth() ? attr(environment, HOOK_FIELD).textOrNull() : null;
            if (address === null || !URL.canParse(address)) throw stop('refused', `The deploy hook of this environment is turned off at ${NAME}. Make the plan again.`);
            const url = new URL(address);
            if (url.protocol !== 'https:' || url.host !== HOST) throw stop('refused', `The deploy hook of this environment is not at ${HOST}, so Genie does not call it. Deploy it at ${DASHBOARD}`);
            return deployments(() => ofCommit(doing.environment, doing.commit), async () => {
                change.sent = true;
                const a = await s.http({ method: 'POST', url: `${address}${url.search === '' ? '?' : '&'}${HOOK_COMMIT}=${encodeURIComponent(doing.commit)}`, ownRight: true });
                if (a.status < 200 || a.status > 299) throw refusal(a, { quiet: true }, s.now());
                // What a hook answers is not published: `follow` finds the deployment by its commit.
                return done(null, a, 'begun');
            }, true);
        }
        case 'go-back': {
            try {
                return await deployments(async () => (await deploymentsOf(s, doing.environment, null)).map((p) => p.at('id').text()), async () => {
                    const a = await act('POST', `/deployments/${id(doing.deployment)}/rollback`, 'deployment.create'), p = data(a);
                    return done({ id: p.at('id').text(), kind: 'environment', name: 'deployment' }, a, 'begun');
                });
            } catch (error) {
                if (error instanceof Stop && (error.failure.why === 'not-found' || error.failure.why === 'refused')) throw stop(error.failure.why, `${NAME} did not go back to this deployment, and nothing was changed. You can do it at ${DASHBOARD}, or deploy again as a plan of its own.`);
                throw error;
            }
        }
        case 'delete': {
            const kind = thing(doing.kind);
            if (!kind) throw stop('refused', `Genie cannot delete a ${doing.kind} at ${NAME}. Delete it there.`);
            let stays: string[] = [];
            if (doing.kind === 'environment' || doing.kind === 'app') {
                let of: (Read | null)[];
                if (doing.kind === 'environment') of = [await theStores(s, doing.id)];
                else { const { data: p, along } = await one(s, `${kind.path}${id(doing.id)}`, 'environments'); of = await inApp(s, along.all(p, 'environments').map((x) => x.id)); }
                const { stores, unseen } = await leftBy(s, of, doing.goes ?? []);
                stays = [...stores.map((x) => `${x[0]!.toUpperCase()}${x.slice(1)}`), ...(unseen ? ['Perhaps a database or cache that Genie cannot see'] : [])];
            }
            // What the steps before it took time for, somebody else had time for too. What is in a store is gone for good.
            if (doing.kind === 'database' || doing.kind === 'cache') await onlyOurs(s, doing.kind, { id: doing.id, name: doing.name ?? doing.id }, doing.own ?? []);
            return done(null, await act('DELETE', `${kind.path}${id(doing.id)}`, kind.needs), 'done', stays);
        }
    }
}

function deployEnd(p: Part, commit: string | null): Followed {
    // Whether it is still the live one is not asked here: `succeeded` is its end.
    const d = deployOf(p, p.at('id').text());
    if (d.state === 'unknown') throw stop('not-understood', `${NAME} gave the deployment a state its API description does not know.`);
    if (d.state === 'failed' || d.state === 'cancelled') return { state: 'failed', reason: d.why ?? (d.state === 'failed' ? `The deployment failed at ${NAME}.` : `The deployment was cancelled at ${NAME}.`) };
    if (d.state !== 'live') return { state: 'working' };
    if (commit !== null && (d.commit === null || !sameCommit(d.commit, commit))) return { state: 'failed', reason: `${NAME} deployed ${d.commit ?? 'a commit it does not name'}, the newest of the branch, and not ${commit}. You can go back to the deployment before it.` };
    return { state: 'done' };
}
async function followed(s: ProviderSession, doing: Doing, ref: ProviderRef | null): Promise<Followed> {
    if (doing.do === 'hook') {
        const mine = (await deploymentsOf(s, doing.environment, doing.commit)).filter((p) => !doing.seen.includes(p.at('id').text()) && sameCommit(attr(p, 'commit_hash').text(), doing.commit));
        return mine.length === 0 ? { state: 'working' } : deployEnd(mine[0]!, doing.commit);
    }
    if (doing.do !== 'database' && doing.do !== 'cache' && doing.do !== 'deploy' && doing.do !== 'go-back') return { state: 'done' };
    if (ref === null) throw stop('refused', 'It is not known what this step made. Look at Laravel Cloud for it, then make the plan again.');
    if (doing.do === 'database') return storeState((await one(s, `/databases/clusters/${id(ref.id)}`, null)).data, 'database');
    if (doing.do === 'cache') return storeState((await one(s, `/caches/${id(ref.id)}`, null)).data, 'cache');
    let key = ref.id;
    if (key.startsWith(QUEUED)) {
        const mine = (await every(s, `/environments/${id(doing.environment)}/queued-deployments`, { query: { include: 'deployment' }, ...VIEW })).data.find((p) => `${QUEUED}${p.at('id').text()}` === key);
        if (!mine) throw stop('not-found', `${NAME} no longer lists the deployment that waited.`);
        const status = attr(mine, 'status').text();
        if (status === 'pending') return { state: 'working' };
        if (status !== 'promoted') return { state: 'failed', reason: attr(mine, 'failure_reason').textOrNull() ?? `The deployment did not start at ${NAME}: ${status}.` };
        const deployment = new Along().one(mine, 'deployment');
        if (!deployment) return { state: 'working' };
        key = deployment.id;
    }
    return deployEnd((await one(s, `/deployments/${id(key)}`, null, VIEW)).data, doing.do === 'deploy' ? doing.commit : null);
}

/* ---------- the rest ---------- */

const NEEDS: Readonly<Record<Capability, readonly string[]>> = {
    read: ['application.view', 'environment.view', 'environment_log.view', 'environment_instance.view', 'database_cluster.view', 'cache.view'],
    costs: ['organization_usage.view'],
    deploy: ['deployment.create'],
    provision: ['application.create', 'environment.create', 'environment.edit', 'environment_deploy_hook.edit', 'environment_variable.edit', 'environment_instance.create', 'environment_instance.edit', 'environment_domain.create', 'database_cluster.create', 'cache.create'],
    destroy: ['application.delete', 'environment.delete', 'environment_instance.delete', 'environment_domain.delete', 'database_cluster.delete', 'cache.delete'],
};
const KNOWN = new Set(EVERY_CAPABILITY.flatMap((c) => NEEDS[c]));

async function healthOf(s: ProviderSession, service: ProviderRef): Promise<HealthReading> {
    const { data, along } = await one(s, `/environments/${id(service.id)}`, 'currentDeployment', VIEW);
    const at = s.now(), status = attr(data, 'status').text();
    if (along.one(data, 'currentDeployment') === null) return { state: 'grey', why: 'Nothing has been deployed here yet.', at };
    const says: Readonly<Record<string, readonly [HealthReading['state'], string]>> = { running: ['green', `${NAME} says it runs.`], hibernating: ['green', 'It sleeps until the next visit.'], deploying: ['amber', 'A deployment is under way.'], stopped: ['red', `It is stopped at ${NAME}.`] };
    const [state, why] = (Object.hasOwn(says, status) ? says[status] : undefined) ?? (['grey', `${NAME} gave a state Genie does not know.`] as const);
    return { state, why, at };
}

const money = (cents: number): string => `${cents < 0 ? '-' : ''}${Math.floor(Math.abs(cents) / 100)}.${String(Math.abs(cents) % 100).padStart(2, '0')}`;

async function description(s: ProviderSession, schema: string): Promise<string[] | null> {
    try {
        // Public, so it is read without the key.
        const answer = await s.http({ method: 'GET', url: DESCRIPTION, ownRight: true });
        return answer.status === 200 ? parsed(NAME, answer).at('components', 'schemas', schema, 'enum').texts() : null;
    } catch (error) {
        if (s.signal.aborted) throw error;
        return null; // No list: the person types it.
    }
}

const ask = (field: string, label: string, kind: FieldAsked['kind'], needed: boolean): FieldAsked => ({ field, label, kind, needed });
async function fieldsOf(s: ProviderSession, kind: TargetSpec['kind'] | ResourceKind, picked: Readonly<Record<string, string>>): Promise<FieldAsked[]> {
    if (kind === 'web' || kind === 'worker' || kind === 'static') {
        const replicas = picked['scaling'] === 'custom' ? [ask('min_replicas', 'Fewest copies', 'number', true), ask('max_replicas', 'Most copies', 'number', true)] : [];
        const run = kind === 'static' ? [ask('static_folder', 'Folder that is served', 'text', false)] : [ask('size', 'Size', 'choice', kind === 'worker'), ask('scaling', 'Scaling', 'choice', kind === 'worker'), ...replicas, ...(kind === 'worker' ? [ask('processes', 'Processes', 'number', true)] : []), ask('php_version', 'PHP version', 'choice', false)];
        // An application stays in its region, so that is asked only for a new one.
        return [{ ...ask('application', 'Application', 'choice', false), empty: 'A new one' }, ...(picked['application'] ? [] : [ask('region', 'Region', 'choice', true)]), ...run, ask('node_version', 'Node version', 'choice', false), ask('deploy_command', 'Deploy command', 'text', false), ...(picked['application'] ? [] : [ask('entrypoint', 'Entry point', 'text', false)]), ask('push_to_deploy', 'Deploy at every push', 'yes-no', false), ask('source_control', 'Kind of repository host', 'choice', false)];
    }
    if (kind === 'database') {
        const head = [ask('database_type', 'Kind', 'choice', true), ask('database_version', 'Version', 'choice', true), ask('region', 'Region', 'choice', true)];
        const type = picked['database_type'] ? (await databaseTypes(s)).find((t) => t.type === picked['database_type']) : undefined;
        return [...head, ...(type?.config ?? []).map((c) => ask(`config.${c.name}`, c.name.replaceAll('_', ' '), c.values ? 'choice' : c.type === 'boolean' ? 'yes-no' : c.type === 'integer' || c.type === 'number' ? 'number' : 'text', c.needed))];
    }
    if (kind === 'cache') return [ask('cache_type', 'Kind', 'choice', true), ask('cache_size', 'Size', 'choice', true), ask('region', 'Region', 'choice', true), ask('cache_auto_upgrade', 'Grow by itself when full', 'yes-no', true), ask('cache_public', 'Open to the internet', 'yes-no', true)];
    if (kind === 'domain') return [];
    throw stop('refused', `Genie cannot make a ${kind} at ${NAME} yet. Make it there.`);
}

const FROM_DESCRIPTION: Readonly<Record<string, string>> = { php_version: 'PhpVersion', node_version: 'NodeVersion', scaling: 'InstanceScalingType', source_control: 'SourceControlProviderType' };
async function choicesOf(s: ProviderSession, field: string, picked: Readonly<Record<string, string>>): Promise<{ readonly source: string; readonly choices: Choice[] } | null> {
    const choice = (value: string, label = value): Choice => ({ value, label, price: null, priceUnit: null });
    const of = (path: string, choices: Choice[]) => ({ source: `${BASE}${path}`, choices });
    if (Object.hasOwn(FROM_DESCRIPTION, field)) { const values = await description(s, FROM_DESCRIPTION[field]!); return values && { source: DESCRIPTION, choices: values.map((v) => choice(v)) }; }
    if (field === 'application') return of('/applications', (await every(s, '/applications', { needs: ['application.view'] })).data.map((p) => { const a = appOf(p); return choice(a.id, `${a.name} (${a.repository})`); }));
    if (field === 'size') return of('/instances/sizes', (await get(s, '/instances/sizes')).at('data', 'general').list().map((p) => choice(p.at('name').text(), p.at('label').text())));
    if (field === 'cache_type' || field === 'cache_size') {
        const types = (await get(s, '/caches/types')).at('data').list();
        if (field === 'cache_type') return of('/caches/types', types.map((t) => choice(t.at('type').text(), t.at('label').text())));
        return of('/caches/types', types.filter((t) => t.at('type').text() === picked['cache_type']).flatMap((t) => t.at('sizes').list()).map((p) => choice(p.at('value').text(), p.at('label').text())));
    }
    if (field === 'database_type') return of('/databases/types', (await databaseTypes(s)).map((t) => choice(t.type, t.label)));
    if (field === 'database_version' || field.startsWith('config.')) {
        const type = (await databaseTypes(s)).find((t) => t.type === picked['database_type']);
        const values = field === 'database_version' ? type?.versions : type?.config.find((c) => `config.${c.name}` === field)?.values;
        return values ? of('/databases/types', values.map((v) => choice(v))) : null;
    }
    if (field === 'region') {
        const regions = (await get(s, '/meta/regions')).at('data').list().map((r) => choice(r.at('region').text(), r.at('label').text()));
        const only = picked['database_type'] ? (await databaseTypes(s)).find((t) => t.type === picked['database_type'])?.regions : undefined;
        return of('/meta/regions', only ? regions.filter((r) => only.includes(r.value)) : regions);
    }
    return null;
}

export const laravelCloud: ProviderAdapter = {
    provider: 'laravel-cloud',
    hosts: [HOST],
    reads: [],
    hook: { field: HOOK_FIELD, commitIn: HOOK_COMMIT },
    ways: [{
        how: 'key', pageUrl: DASHBOARD, scopes: [...KNOWN],
        allows: 'Genie can do there what you tick for the key, in the applications you choose for it, until the day it ends. You make it in the settings of your organization, under API tokens.',
        async open(kept) {
            if (kept === null || !/^[\x21-\x7e]+$/.test(kept)) return { ok: false, why: 'sign-in-again', reason: `Genie has no usable key for ${NAME}. Connect the account again with a new key.` };
            return { ok: true, kept, until: null, sign: async () => ({ Authorization: `Bearer ${kept}` }) };
        },
    }],
    can: { goBack: 'own', costs: true, trialRun: false, buildLogs: true, runLogs: true },
    serviceIs: 'environment',
    variables: `Settings and passwords are not sent to ${NAME} from here, because Genie cannot seal them as it asks. Set them there as secrets: ${SECRETS_PAGE}`,
    noVariables: true,
    // Its usage numbers are renewed once an hour.
    costsEvery: { ms: 60 * 60 * 1000, price: null },

    identity: (s) => reading(async () => { const p = (await get(s, '/meta/organization')).at('data'); return { identity: { id: p.at('id').text(), name: attr(p, 'name').text() } }; }),

    probeScopes: (s) => reading(async () => {
        const token = (await get(s, '/meta/token')).at('data'), may = token.at('abilities').texts();
        // Names of another shape than the published ones say nothing about what the key may do.
        const told = may.length === 0 || may.some((a) => a === '*' || /^[a-z_]+\.[a-z_]+$/.test(a));
        const scopes = scopesOf(told ? may : null, NEEDS, ['*'], `This key can do everything in your organization at ${NAME}.`);
        const more = told ? may.filter((a) => a !== '*' && !KNOWN.has(a)).sort() : [];
        return { scopes: { ...scopes, tooWide: scopes.tooWide ?? (more.length > 0 ? `This key can also do what Genie does not need: ${more.join(', ')}.` : null), expiresAt: token.at('expires_at').textOrNull() } };
    }),

    services: (s) => reading(async () => {
        const services: ServiceReading[] = [], notRead: string[] = [];
        // An environment names the database in a cluster. What is there, and what would go, is the cluster, so that is what is named.
        let clusters: Promise<Map<string, ProviderRef>> | null = null;
        const allClusters = async (): Promise<Map<string, ProviderRef>> => { const { data, along } = await every(s, '/databases/clusters', { query: { include: 'databases' }, needs: ['database_cluster.view'] }); return new Map(data.flatMap((c) => along.all(c, 'databases').map((x): [string, ProviderRef] => [x.id, { id: c.at('id').text(), kind: 'database', name: attr(c, 'name').text() }]))); };
        const databaseIn = async (used: { readonly id: string }, where: string): Promise<ProviderRef[]> => {
            const what = `The database of ${where}`;
            try {
                const cluster = (await (clusters ??= allClusters())).get(used.id);
                if (cluster !== undefined) return [cluster];
                notRead.push(`${what} could not be read: ${NAME} does not say in which cluster it is.`);
            } catch (error) {
                if (!(error instanceof Stop) || error.failure.why !== 'no-access') throw error;
                notRead.push(partNotRead(what, error));
            }
            return [];
        };
        for (const a of (await every(s, '/applications', { needs: ['application.view'] })).data) {
            const app = appOf(a);
            const { data, along } = await every(s, `/applications/${id(app.id)}/environments`, { query: { include: 'branch,currentDeployment,primaryDomain,instances,database,cache' }, ...VIEW });
            for (const p of data) {
                const name = attr(p, 'name').text(), key = p.at('id').text();
                const domain = along.one(p, 'primaryDomain')?.part, deploy = along.one(p, 'currentDeployment');
                const database = along.one(p, 'database'), cache = along.one(p, 'cache');
                if (deploy && !deploy.part) throw stop('not-understood', `${NAME} did not describe a deployment it names.`);
                const host = domain ? attr(domain, 'name').text() : attr(p, 'uses_vanity_domain').truth() ? attr(p, 'vanity_domain').textOrNull() : null;
                services.push({
                    ref: { id: key, kind: 'environment', name: `${app.name} ${name}` }, environment: name, production: null,
                    repo: { url: `${(app.forge !== null && Object.hasOwn(FORGES, app.forge) ? FORGES[app.forge] : undefined) ?? ''}${app.repository}`, branch: along.one(p, 'branch')?.part?.at('attributes', 'name').text() ?? null, folder: app.folder },
                    url: host ? `https://${host}` : null, pageUrl: null, region: app.region,
                    resources: [
                        // Alone in it, by the whole list: then the application is its own too, and need not stay behind empty.
                        ...(data.length === 1 ? [{ id: app.id, kind: 'app' as const, name: app.name }] : []),
                        ...along.all(p, 'instances').map((x): ProviderRef => ({ id: x.id, kind: 'service', name: x.part ? attr(x.part, 'name').text() : x.id })),
                        ...(database ? await databaseIn(database, `${app.name} ${name}`) : []),
                        ...(cache ? [{ id: cache.id, kind: 'cache' as const, name: cache.part ? attr(cache.part, 'name').text() : cache.id }] : []),
                    ],
                    lastDeploy: deploy?.part ? deployOf(deploy.part, deploy.id) : null,
                });
            }
        }
        return { services, ...(notRead.length > 0 ? { notRead } : {}) };
    }),

    live: (s, service, want) => reading(async () => ({ live: { service, state: (await stateFor(s, service, want)) as unknown as Json } })),

    deploys: (s, service) => reading(async () => {
        const { data, along } = await one(s, `/environments/${id(service.id)}`, 'currentDeployment', VIEW);
        const live = along.one(data, 'currentDeployment')?.id ?? null;
        const first = (d: DeployReading): number => d.startedAt ?? Number.POSITIVE_INFINITY; // Not started yet: the newest.
        return { deploys: (await deploymentsToShow(s, service.id)).map((p) => deployOf(p, live)).sort((a, b) => (first(a) === first(b) ? 0 : first(b) > first(a) ? 1 : -1)) };
    }),

    health: (s, service) => reading(async () => ({ health: await healthOf(s, service) })),

    logs: (s, service, of, after) => reading(async () => {
        const clean = (text: string): string => String(redactSecrets(text, []));
        if (of !== 'running') {
            await deploymentOf(s, service.id, of.deployId);
            const data = (await get(s, `/deployments/${id(of.deployId)}/logs`, VIEW)).at('data');
            const lines = ['build', 'deploy'].flatMap((phase) => data.at(phase, 'steps').list()).flatMap((p) => {
                const at = when(p.at('time').textOrNull()), output = p.at('output').textOrNull();
                return [`${p.at('description').text()}: ${p.at('status').text()}`, ...(output ? output.split(/\r?\n/) : [])].map((text) => ({ at, text: clean(text) }));
            });
            return { page: { lines, next: null } };
        }
        // Its page marker is not in the published answer, so the next reading starts at the time where this one ended.
        const to = new Date(s.now()).toISOString(), from = after ?? new Date(s.now() - 60 * 60 * 1000).toISOString();
        const lines = (await get(s, `/environments/${id(service.id)}/logs`, { query: { from, to }, needs: ['environment_log.view'] })).at('data').texts();
        return { page: { lines: lines.map((text) => ({ at: null, text: clean(text) })), next: to } };
    }),

    costs: (s, from, to) => reading(async () => {
        const usage = async (period: number): Promise<Part> => {
            const answer = await get(s, '/usage', { query: { period: String(period) }, needs: ['organization_usage.view'] });
            if (answer.at('meta', 'period').whole() !== period) throw stop('not-understood', `${NAME} answered with another billing period.`);
            return answer;
        };
        const now = await usage(0), day = (text: string): string => text.slice(0, 10);
        const periods = now.at('meta', 'available_periods').list().map((p, i) => ({ i, from: p.at('from').textOrNull(), to: p.at('to').textOrNull() }))
            .filter((p) => (p.from === null || day(p.from) <= day(to)) && (p.to === null || day(p.to) >= day(from)));
        if (periods.length === 0) throw stop('refused', `${NAME} has no numbers for these days. Ask for other days.`);
        // Its answer names what each database, cache and bucket cost, and not what an environment did. An amount of a store alone would read as the
        // cost of the service that uses it, so only the total is told.
        const lines: { ref: null; day: null; cost: { amount: string; currency: string } }[] = [];
        for (const period of periods) {
            const answer = period.i === 0 ? now : await usage(period.i);
            lines.push({ ref: null, day: null, cost: { amount: money(answer.at('data', 'summary', 'current_spend_cents').whole()), currency: answer.at('meta', 'currency').text() } });
        }
        const starts = periods.map((p) => p.from ?? from).sort(), ends = periods.map((p) => p.to ?? to).sort();
        return { costs: { from: starts[0]!, to: ends.at(-1)!, lines, asOf: now.at('meta', 'last_updated_at').textOrNull(), kind: periods.some((p) => p.i === 0) ? 'running' : 'billed' } };
    }),

    beside: { makes: ['database', 'cache', 'domain'], there: (s) => reading(async () => ({ there: await besideOf(s) })) },
    fields: (s, kind, picked) => reading(async () => ({ fields: await fieldsOf(s, kind, picked) })),
    choices: (s, { field, picked }) => reading(async () => {
        const found = await choicesOf(s, field, picked);
        return { choices: found && found.choices.length > 0 ? { listed: true as const, ...found, readAt: s.now() } : { listed: false as const } };
    }),

    plan: (s, want, live) => reading(async () => ({ plan: { ...(await planOf(s, want, live.state as unknown as State)), trial: null } })),
    apply: (s, todo, ports) => changing((change) => applied(s, todo.with as unknown as Doing, ports, change)),
    follow: (s, todo, ref) => reading(async () => ({ followed: await followed(s, todo.with as unknown as Doing, ref) })),
};
