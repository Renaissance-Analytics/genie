import * as cloud from './deploy-laravel-cloud.js';

/**
 * AN ACCOUNT AT LARAVEL CLOUD THAT REMEMBERS WHAT IT WAS TOLD (Tynn #879): what is made there is there afterwards, under an id of its own, and
 * what was deleted is gone. Its answers have the shapes of deploy-laravel-cloud.ts, which are held against the published description. NOT a real
 * account, and so no live proof. What the description leaves open is marked with "not published".
 */
export interface Thing { id: string; type: string; attributes: Record<string, unknown>; relationships: Record<string, { data: unknown }>; links?: unknown }
type Point = { type: string; id: string };
const copy = (v: unknown): Thing => JSON.parse(JSON.stringify(v)) as Thing;
const one = (type: string, id: string | null): { data: Point | null } => ({ data: id === null ? null : { type, id } });
const many = (type: string, ids: readonly string[]): { data: Point[] } => ({ data: ids.map((id) => ({ type, id })) });
const at = (of: Thing, name: string): string | null => (of.relationships[name]?.data as Point | null | undefined)?.id ?? null;

/** In seconds from when it was asked for; 0: with the next question. */
export interface Pace { readonly store: number; readonly build: number; readonly deploy: number; readonly live: number }
export interface AccountSetup {
    readonly key: string;
    readonly name?: string;
    readonly pace?: Pace;
    now?(): number;
    readonly types?: unknown;
}
const MAY = ['application.view', 'environment.view', 'environment_log.view', 'environment_instance.view', 'database_cluster.view', 'cache.view', 'organization_usage.view', 'deployment.create', 'application.create', 'environment.create', 'environment.edit', 'environment_deploy_hook.edit', 'environment_variable.edit', 'environment_instance.create', 'environment_instance.edit', 'environment_domain.create', 'database_cluster.create', 'cache.create', 'application.delete', 'environment.delete', 'environment_instance.delete', 'environment_domain.delete', 'database_cluster.delete', 'cache.delete'];
const DESCRIPTION = { components: { schemas: { PhpVersion: { enum: ['8.2:1', '8.3:1', '8.4:1', '8.5:1'] }, NodeVersion: { enum: ['20', '22', '24'] }, InstanceScalingType: { enum: ['none', 'custom', 'auto'] }, SourceControlProviderType: { enum: ['github', 'gitlab', 'bitbucket'] } } } };
const PLAIN: Readonly<Record<string, string>> = { name: 'name', build_command: 'build_command', start_command: 'start_command', deploy_command: 'deploy_command', node_version: 'node_version', uses_push_to_deploy: 'uses_push_to_deploy', uses_deploy_hook: 'uses_deploy_hook' };

export interface Answer { readonly status: number; readonly body: unknown }
export function laravelCloudAccount({ key, name = 'Acme', pace = { store: 0, build: 0, deploy: 0, live: 0 }, now = Date.now, types = cloud.databaseTypes }: AccountSetup) {
    const apps = new Map<string, Thing>(), environments = new Map<string, Thing>(), deployments = new Map<string, Thing>(), instances = new Map<string, Thing>(), databases = new Map<string, Thing>(), begun = new Map<string, number>(), ended = new Set<string>();
    /** Each call, with its status. */
    const calls: string[] = [], /** Asked for, and nothing here knows it. */ unknown: string[] = [], wrong: string[] = [];
    let last = 0;
    const next = (kind: string): string => { last += 1; return `${kind}-${last}`; };
    const iso = (ms: number): string => new Date(ms).toISOString();

    function addApp(id: string, called: string, repository: string, over: Record<string, unknown> = {}): Thing {
        const app = copy(cloud.application(id, called, repository));
        Object.assign(app.attributes, over); app.relationships['environments'] = many('environments', []); app.relationships['defaultEnvironment'] = one('environments', null);
        apps.set(id, app);
        return app;
    }
    function addEnvironment(id: string, appId: string, called: string, over: Record<string, unknown> = {}): Thing {
        const env = copy(cloud.environment({ name: called, display_name: called, slug: called, vanity_domain: `${String(apps.get(appId)!.attributes['name'])}-${called}.laravel.cloud`, environment_variables: [], ...over })), app = apps.get(appId)!;
        env.id = id;
        Object.assign(env.relationships, { application: one('applications', appId), branch: one('branches', 'branch-1'), currentDeployment: one('deployments', null), database: one('databaseSchemas', null), cache: one('caches', null), instances: many('instances', [`inst-of-${id}`]) });
        instances.set(`inst-of-${id}`, copy(cloud.instance(`inst-of-${id}`))); environments.set(id, env);
        app.relationships['environments'] = many('environments', ofApp(appId).map((e) => e.id));
        if (at(app, 'defaultEnvironment') === null) app.relationships['defaultEnvironment'] = one('environments', id);
        return env;
    }
    function addDeployment(id: string, environmentId: string, commit: string | null, status: string, started: number, over: Record<string, unknown> = {}): Thing {
        const made = copy(cloud.deployment(id, status, { commit_hash: commit, started_at: iso(started), finished_at: status === 'deployment.succeeded' ? iso(started) : null, is_rollback_target: false, ...over }));
        made.relationships['environment'] = one('environments', environmentId); deployments.set(id, made);
        return made;
    }
    function addDatabase(id: string, called: string, over: Record<string, unknown> = {}): Thing {
        const made = copy(cloud.database('available', id, called));
        Object.assign(made.attributes, over); made.relationships['databases'] = many('databaseSchemas', [`schema-of-${id}`]); databases.set(id, made);
        return made;
    }
    const ofApp = (appId: string): Thing[] => [...environments.values()].filter((e) => at(e, 'application') === appId);
    const schemaOf = (id: string): Thing => {
        const schema = copy(cloud.schema), its = `schema-of-${id}`;
        schema.id = its; schema.relationships = { database: one('databases', id), environments: many('environments', [...environments.values()].filter((e) => at(e, 'database') === its).map((e) => e.id)) };
        return schema;
    };
    const along = (env: Thing): unknown[] => [
        apps.get(at(env, 'application')!), cloud.branch, ...(env.relationships['instances']!.data as Point[]).map((i) => instances.get(i.id)), ...[at(env, 'currentDeployment')].flatMap((d) => (d === null ? [] : [deployments.get(d)])),
        ...[at(env, 'database')].flatMap((s) => (s === null ? [] : [schemaOf(s.replace('schema-of-', ''))])),
    ];
    /** What goes on there by itself. */
    function tick(): void {
        for (const [id, since] of begun) {
            const s = (now() - since) / 1000, database = databases.get(id), deploy = deployments.get(id), env = deploy && environments.get(at(deploy, 'environment')!);
            if (database && s >= pace.store) { database.attributes['status'] = 'available'; begun.delete(id); }
            if (!deploy || !env) continue;
            deploy.attributes['status'] = s >= pace.live ? 'deployment.succeeded' : s >= pace.deploy ? 'deployment.running' : s >= pace.build ? 'build.running' : 'pending';
            if (s < pace.live) { env.attributes['status'] = 'deploying'; continue; }
            const before = at(env, 'currentDeployment');
            for (const d of deployments.values()) if (at(d, 'environment') === env.id) d.attributes['is_rollback_target'] = d.id === before;
            deploy.attributes['finished_at'] = iso(now()); env.attributes['status'] = 'running'; env.relationships['currentDeployment'] = one('deployments', id); begun.delete(id);
        }
    }

    function answered(method: string, path: string, query: URLSearchParams, body: Record<string, unknown>, sign: string | null): Answer | null {
        const say = (it: unknown, status = 200): Answer => ({ status, body: it }), part = (re: RegExp): string | null => re.exec(path)?.[1] ?? null;
        if (method === 'GET' && path === '/api-docs/api.json') return say(DESCRIPTION);
        const hooked = part(/^[/]hooks[/]deploy[/]([^/]+)$/);
        if (method === 'POST' && hooked !== null && environments.has(hooked)) {
            if (sign !== null) wrong.push('the key was sent to the deploy hook');
            const id = next('dep'); addDeployment(id, hooked, query.get('commit_hash'), 'pending', now()); begun.set(id, now());
            return say({ ok: true });
        }
        if (sign !== `Bearer ${key}`) return say({ message: 'Unauthenticated.' }, 401);
        const app = part(/^[/]api[/]applications[/]([^/]+)/), env = part(/^[/]api[/]environments[/]([^/]+)/), db = part(/^[/]api[/]databases[/]clusters[/]([^/]+)/), deploy = part(/^[/]api[/]deployments[/]([^/]+)/), instance = part(/^[/]api[/]instances[/]([^/]+)$/), end = path.split('/').length === 4 ? '' : path.split('/').at(-1)!;
        // One that was deleted is known to be gone: no call the account does not understand.
        if (method === 'GET' && env !== null && ended.has(env)) return say({ message: 'Not found.' }, 404);
        if (method === 'GET') {
            switch (path) {
                case '/api/meta/organization': { const it = copy(cloud.organization.data); it.attributes['name'] = name; return say({ data: it }); }
                case '/api/meta/token': return say(cloud.token(MAY, iso(now() + 150 * 86_400_000)));
                case '/api/meta/regions': return say(cloud.regions);
                case '/api/instances/sizes': return say(cloud.sizes);
                case '/api/databases/types': return say(types);
                case '/api/caches/types': return say(cloud.cacheTypes);
                case '/api/usage': {
                    const day = new Date(now()), y = day.getUTCFullYear(), m = day.getUTCMonth(), dayOf = (ms: number): string => iso(ms).slice(0, 10);
                    return say({ data: cloud.usage.data, meta: { ...cloud.usage.meta, available_periods: [{ from: dayOf(Date.UTC(y, m, 1)), to: dayOf(Date.UTC(y, m + 1, 0)) }], last_updated_at: iso(now() - 1_200_000) } });
                }
                case '/api/applications': return say(cloud.page([...apps.values()].filter((a) => !query.has('filter[name]') || a.attributes['name'] === query.get('filter[name]'))));
                case '/api/databases/clusters': return say(cloud.page([...databases.values()], [...databases.keys()].map(schemaOf)));
                case '/api/caches': return say(cloud.page([]));
            }
            if (app !== null && apps.has(app)) return end === 'environments' ? say(cloud.page(ofApp(app), ofApp(app).flatMap(along))) : end === '' ? say({ data: apps.get(app), included: ofApp(app) }) : null;
            if (db !== null && databases.has(db)) return path.endsWith(`/${db}`) ? say({ data: databases.get(db), included: [schemaOf(db)] }) : end === 'databases' ? say(cloud.page([schemaOf(db)])) : null;
            if (env !== null && environments.has(env)) {
                const it = environments.get(env)!;
                switch (end) {
                    case '': return say({ data: it, included: along(it) });
                    case 'deployments': return say(cloud.page([...deployments.values()].filter((d) => at(d, 'environment') === env && (['commit_hash', 'status'] as const).every((k) => !query.has(`filter[${k}]`) || d.attributes[k] === query.get(`filter[${k}]`))).reverse()));
                    case 'instances': return say(cloud.page((it.relationships['instances']!.data as Point[]).map((i) => instances.get(i.id))));
                    case 'queued-deployments': case 'domains': return say(cloud.page([]));
                    case 'logs': return say({ data: ['GET /up 200 in 6 ms'] });
                }
            }
            if (deploy !== null && deployments.has(deploy)) return end === 'logs' ? say(cloud.deployLogs) : say({ data: deployments.get(deploy), included: [environments.get(at(deployments.get(deploy)!, 'environment')!)] });
        }
        if (method === 'POST' && path === '/api/applications') {
            const id = next('app'); addApp(id, String(body['name']), String(body['repository']), { region: body['region'], root_directory: body['root_directory'] ?? null });
            // Not published: what the state of an environment is called before anything ran in it. The least friendly of its words is taken.
            addEnvironment(next('env'), id, 'main', { status: 'stopped' });
            return say({ data: apps.get(id) }, 201);
        }
        // Its published answer is an empty object.
        if (method === 'POST' && app !== null && end === 'environments' && apps.has(app)) { addEnvironment(next('env'), app, String(body['name']), { status: 'stopped' }); return say({}, 200); }
        if (method === 'POST' && path === '/api/databases/clusters') { const id = next('db'); addDatabase(id, String(body['name']), { status: 'creating', type: body['type'], version: body['version'], region: body['region'], config: body['config'] }); begun.set(id, now()); return say({ data: databases.get(id) }, 201); }
        if (method === 'POST' && env !== null && end === 'instances' && environments.has(env)) {
            const id = next('inst'), it = environments.get(env)!; instances.set(id, copy(cloud.instance(id, String(body['type']), String(body['name']), String(body['size']))));
            it.relationships['instances'] = many('instances', [...(it.relationships['instances']!.data as Point[]).map((i) => i.id), id]);
            return say({ data: instances.get(id) }, 201);
        }
        if (method === 'PATCH' && env !== null && end === '' && environments.has(env)) {
            const it = environments.get(env)!;
            for (const [field, value] of Object.entries(body)) {
                if (PLAIN[field] !== undefined) it.attributes[PLAIN[field]] = value;
                else if (field === 'php_version') it.attributes['php_major_version'] = String(value).split(':')[0];
                else if (field === 'database_schema_id') it.relationships['database'] = one('databaseSchemas', String(value));
                else if (field !== 'branch') wrong.push(`an environment has no ${field}`);
            }
            if (it.attributes['uses_deploy_hook'] === true) it.attributes['deploy_hook_url'] = `https://cloud.laravel.com/hooks/deploy/${env}`;
            return say({ data: it });
        }
        if (method === 'PATCH' && instance !== null && instances.has(instance)) { Object.assign(instances.get(instance)!.attributes, body); return say({ data: instances.get(instance) }); }
        if (method === 'DELETE') {
            const gone = (id: string): void => { const it = environments.get(id)!, its = at(it, 'application')!; environments.delete(id); ended.add(id); if (apps.has(its)) apps.get(its)!.relationships['environments'] = many('environments', ofApp(its).map((e) => e.id)); };
            if (env !== null && end === '' && environments.has(env)) { gone(env); return say({}, 200); }
            if (app !== null && end === '' && apps.has(app)) { for (const e of ofApp(app)) gone(e.id); apps.delete(app); return say('', 204); }
            if (db !== null && path.endsWith(`/${db}`) && databases.has(db)) { databases.delete(db); return say('', 204); }
        }
        return null;
    }

    function ask(method: string, url: URL, text: string, sign: string | null): Answer {
        tick();
        const line = `${method} ${url.pathname}${url.search}`;
        const got = answered(method, url.pathname, url.searchParams, text === '' ? {} : JSON.parse(text) as Record<string, unknown>, sign);
        if (got === null) unknown.push(line);
        calls.push(`${got?.status ?? 404} ${line}${text === '' ? '' : ` ${text}`}`);
        return got ?? { status: 404, body: { message: 'Not found.' } };
    }
    return { ask, calls, unknown, wrong, apps, environments, deployments, instances, databases, addApp, addEnvironment, addDeployment, addDatabase, connect: (environmentId: string, databaseId: string) => { environments.get(environmentId)!.relationships['database'] = one('databaseSchemas', `schema-of-${databaseId}`); }, live: (environmentId: string, deploymentId: string) => { environments.get(environmentId)!.relationships['currentDeployment'] = one('deployments', deploymentId); } };
}
