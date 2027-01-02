/**
 * STAND-INS for Laravel Cloud's API (Tynn #878). Written by hand after its published description
 * (https://cloud.laravel.com/api-docs/api.json, read 2026-12-30); NOT recorded from a real account, and so no live proof.
 * `node scripts/ci/check-deploy-standins.mjs` holds every answer and every request body here against that description.
 *
 * VALUE and DB_PASSWORD are canaries: Laravel Cloud answers with env var values and database passwords in plain text, and the tests look for
 * them in everything the adapter gives back.
 */

export const VALUE = 'canary-value-4f1c';
/** What the person now wants: it holds VALUE, so one search finds both. */
export const NEW_VALUE = `${VALUE}-new`;
export const DB_PASSWORD = 'canary-dbpass-77ab';

const ref = (type: string, id: string) => ({ data: { type, id } });
const refs = (type: string, ...ids: string[]) => ({ data: ids.map((id) => ({ type, id })) });
const none = { data: null };
export const page = (data: readonly unknown[], included: readonly unknown[] = [], next?: string) => ({
    data, included,
    links: { ...(next === undefined ? {} : { next }) },
    meta: { current_page: 1, from: data.length ? 1 : null, last_page: next === undefined ? 1 : 2, links: [], path: null, per_page: 15, to: data.length || null, total: data.length },
});

export const application = (id = 'app-1', name = 'Shop', repository = 'acme/shop') => ({
    id, type: 'applications',
    attributes: { name, slug: name.toLowerCase(), region: 'eu-central-1', root_directory: null, slack_channel: null, avatar_url: null, framework: 'laravel', language: 'php', created_at: '2026-12-01T10:00:00Z', repository: { full_name: repository, default_branch: 'main' }, source_control_provider_type: 'github' },
    relationships: { defaultEnvironment: ref('environments', 'env-1'), environments: refs('environments') },
});

export const environment = (over: Record<string, unknown> = {}, relationships: Record<string, unknown> = {}) => ({
    id: 'env-1', type: 'environments',
    attributes: {
        name: 'production', display_name: 'production', slug: 'production', status: 'running', color: 'blue', cluster_id: null, edge_network_id: null, created_from_automation: false, pull_request: null,
        uses_vanity_domain: true, vanity_domain: 'shop-production.laravel.cloud', framework: 'laravel', language: 'php', php_major_version: '8.4', serving: { mode: 'process', root: null }, build_command: 'composer install', node_version: '22', deploy_command: null, post_deploy_command: null, start_command: null,
        build_addons: [], build_addon_versions: {}, uses_octane: false, uses_hibernation: false, hibernation_wake_up_interval: null, timeout: 30, shutdown_timeout: 30, uses_push_to_deploy: true, uses_deploy_hook: false, uses_purge_edge_cache_on_deploy: false, uses_read_only_build_token: false,
        deploy_hook_url: null, uses_http_basic_auth: false, uses_nightwatch: false, resend: { from_address: null, from_name: null, key_name: '' }, internal_networking: { enabled: false, hostname: null, access_level: null, environment_ids: [] },
        environment_variables: [{ key: 'APP_KEY', value: VALUE }, { key: 'APP_NAME', value: 'Shop' }],
        network_settings: { cache: { strategy: 'default' }, response_headers: { frame: 'deny', content_type: 'nosniff', hsts: { max_age: 0, include_subdomains: false, preload: false } }, firewall: { bot_categories: [], rate_limit: { level: 'throttle', per_minute: 100, '4xx': false, '429': false }, under_attack_mode_started_at: null, block_path: false }, content_converter: false },
        created_at: '2026-12-01T10:00:00Z',
        ...over,
    },
    relationships: { application: ref('applications', 'app-1'), branch: ref('branches', 'branch-1'), currentDeployment: ref('deployments', 'dep-2'), primaryDomain: none, instances: refs('instances', 'inst-1'), database: none, cache: none, secrets: refs('secrets'), ...relationships },
    links: { self: { href: 'https://cloud.laravel.com/api/environments/env-1' } },
});
export const branch = { id: 'branch-1', type: 'branches', attributes: { name: 'main' } };

export const deployment = (id: string, status: string, over: Record<string, unknown> = {}) => ({
    id, type: 'deployments',
    attributes: { slug: id, status, branch_name: 'main', commit_hash: `c0ffee${id}`, commit_message: 'A change', commit_author: null, failure_reason: null, php_major_version: '8.4', build_command: null, node_version: '22', uses_octane: false, uses_hibernation: false, hibernation_wake_up_interval: null, started_at: '2026-12-20T10:00:00Z', finished_at: '2026-12-20T10:03:00Z', trigger: null, trigger_reference: null, is_rollback_target: false, ...over },
    relationships: { environment: ref('environments', 'env-1') },
    links: { self: { href: `https://cloud.laravel.com/api/deployments/${id}` } },
});
export const queued = (status: string, deploymentId: string | null = null, reason: string | null = null) => ({
    id: 'queue-1', type: 'queuedDeployments',
    attributes: { status, branch_name: 'main', commit_hash: 'c0ffeedep-3', commit_message: 'A change', commit_author: null, failure_reason: reason, created_at: '2026-12-20T10:00:00Z' },
    relationships: { environment: ref('environments', 'env-1'), deployment: deploymentId === null ? none : ref('deployments', deploymentId) },
});

export const instance = (id = 'inst-1', type = 'app', name = 'app', size = 'flex-512mb') => ({
    id, type: 'instances',
    attributes: { name, type, size, scaling_type: 'none', min_replicas: 1, max_replicas: 1, queue_status: null, queue_type: null, paused: null, retire_at: null, retired_at: null, is_default: null, visibility_timeout: null, polling_interval: null, shutdown_timeout: null, uses_scheduler: false, sleep_with_app: null, hibernation_timeout: null, uses_octane: null, uses_inertia_ssr: null, probes: null, scaling_cpu_threshold_percentage: null, scaling_memory_threshold_percentage: null, created_at: null },
});

export const database = (status = 'available', id = 'db-1', name = 'shop-db') => ({
    id, type: 'databases',
    attributes: { name, type: 'neon_serverless_postgres', version: '17', status, region: 'eu-central-1', cluster_id: null, created_at: null, config: { cu_min: 0.25, cu_max: 1, suspend_seconds: 300, retention_days: 0 }, supports_pitr: false, earliest_restore_time: null, connection: { hostname: 'db.example.test', port: 5432, protocol: 'postgres', driver: 'pgsql', username: 'shop', password: DB_PASSWORD } },
    relationships: { databases: refs('databaseSchemas', 'schema-1') },
});
export const schema = { id: 'schema-1', type: 'databaseSchemas', attributes: { name: 'main', status: 'available', created_at: null }, relationships: { database: ref('databases', 'db-1') } };
export const cache = (status = 'available') => ({
    id: 'cache-1', type: 'caches',
    attributes: { name: 'shop-cache', type: 'laravel_valkey', status, region: 'eu-central-1', cluster_id: null, size: 'valkey-flex-250mb', auto_upgrade_enabled: false, is_public: false, public_access_status: null, eviction_policy: null, uses_hibernation: false, hibernation_timeout: null, created_at: null, connection: { hostname: null, port: null, protocol: 'redis', username: null, password: DB_PASSWORD } },
});
/** In a list: without its DNS records and without what is to be done. */
export const listedDomain = {
    id: 'dom-1', type: 'domains', links: { self: { href: 'https://cloud.laravel.com/api/domains/dom-1' } },
    attributes: { name: 'shop.example.test', type: 'root', hostname_status: 'verified', ssl_status: 'verified', origin_status: 'pending', redirect: null, last_verified_at: null, created_at: null },
};
export const domain = (stage = 'origin', action: string | null = 'add_dns_records', originStatus = 'pending') => ({
    id: 'dom-1', type: 'domains', links: { self: { href: 'https://cloud.laravel.com/api/domains/dom-1' } },
    attributes: {
        name: 'shop.example.test', type: 'root', stage, hostname_status: 'verified', ssl_status: 'verified', origin_status: originStatus, redirect: null, cloudflare_strategy: null, downtime: null, wildcard_enabled: false,
        dns_records: { ssl: [], pre_verification: null, origin: { type: 'A', name: 'shop.example.test', value: '192.0.2.7' }, origin_cname: null, dcv: null },
        wildcard: null, www: null, action_required: action, last_verified_at: null, created_at: null,
    },
});

export const usage = {
    data: {
        summary: { current_spend_cents: 1234, bandwidth: { cost_cents: 0, usage_percentage: 0, allowance_bytes: 0 }, credits: { used_cents: 0, total_cents: 0 }, alert: { threshold_cents: 0, remaining_percentage: 100 } },
        resources: {
            total_cost_cents: 500, databases: [], buckets: [], websockets: [],
            caches: [{ name: 'shop-cache', identifier: 'cache-1', type: 'laravel_valkey', storage: '250mb', compute_cents: 500, compute_hours: 10, compute_seconds: 36000, total_cents: 500, deleted: false }],
        },
        addons: { total_cost_cents: 0, items: [] },
        application_totals: { total_cost_cents: 734, application_count: 1, applications: [{ identifier: 'app-1', total_cost_cents: 734, environment_count: 1, deleted: false }] },
        environment_usage: { total_cost_cents: 734, items: [], managed_queues: { total_cost_cents: 0, has_compute: false, has_operations: false, queues: [] }, log_drains: { total_cost_cents: 0, drains: [] } },
        private_cloud: { total_cost_cents: 0, sections: {}, instances: {} },
    },
    meta: { currency: 'USD', period: 0, available_periods: [{ from: '2026-12-10', to: '2027-01-09' }, { from: '2026-11-10', to: '2026-12-09' }], last_updated_at: '2026-12-30T11:00:00Z' },
};
export const token = (abilities: readonly string[], expires: string | null = '2027-06-01T00:00:00Z') => ({ data: { name: 'Genie', abilities, expires_at: expires, created_at: null } });
export const deployLogs = {
    data: {
        build: { available: true, steps: [{ step: 'build', status: 'succeeded', description: 'Build the image', output: 'one\ntwo', duration_ms: 5, time: '2026-12-20T10:01:00Z' }] },
        deploy: { available: false, steps: [] },
    },
    meta: { deployment_status: 'build.succeeded' },
};
export const databaseTypes = { data: [{ type: 'neon_serverless_postgres', label: 'Serverless Postgres', versions: ['16', '17'], regions: ['eu-central-1'], config_schema: [{ name: 'cu_min', type: 'number', required: true, enum: [0.25, 0.5] }, { name: 'retention_days', type: 'integer', required: true, min: 0, max: 30 }, { name: 'note', type: 'string', required: false }] }] };
export const cacheTypes = { data: [{ type: 'laravel_valkey', label: 'Valkey', regions: ['eu-central-1'], sizes: [{ value: 'valkey-flex-250mb', label: '250 MB', supports_hibernation: true }], supports_auto_upgrade: false, supports_eviction_policy: true, supports_hibernation: true }] };
const size = (name: string, label: string) => ({ name, label, description: '', cpu_type: 'flex', compute_class: 'flex', cpu_count: 1, memory_mib: 512 });
export const sizes = { data: { general: [size('flex-512mb', 'Flex 512 MB'), size('flex-1gb', 'Flex 1 GB')], managed_queue: [] } };
export const regions = { data: [{ region: 'eu-central-1', label: 'Frankfurt', flag: 'de' }, { region: 'us-east-1', label: 'Virginia', flag: 'us' }] };
export const organization = { data: { id: 'org-1', type: 'organizations', attributes: { name: 'Acme', slug: 'acme' } } };

/** What the script checks: each answer against its call. */
export const answers: readonly { readonly call: string; readonly status: number; readonly body: unknown }[] = [
    { call: 'GET /meta/organization', status: 200, body: organization },
    { call: 'GET /meta/token', status: 200, body: token(['application.view']) },
    { call: 'GET /meta/regions', status: 200, body: regions },
    { call: 'GET /instances/sizes', status: 200, body: sizes },
    { call: 'GET /databases/types', status: 200, body: databaseTypes },
    { call: 'GET /caches/types', status: 200, body: cacheTypes },
    { call: 'GET /usage', status: 200, body: usage },
    { call: 'GET /applications', status: 200, body: page([application()]) },
    { call: 'POST /applications', status: 201, body: { data: application() } },
    { call: 'GET /applications/{application}', status: 200, body: { data: application() } },
    { call: 'GET /applications/{application}/environments', status: 200, body: page([environment()], [branch, deployment('dep-2', 'deployment.succeeded')]) },
    { call: 'GET /environments/{environment}', status: 200, body: { data: environment(), included: [application(), branch, instance()] } },
    { call: 'PATCH /environments/{environment}', status: 200, body: { data: environment() } },
    { call: 'POST /environments/{environment}/variables', status: 200, body: { data: environment() } },
    { call: 'GET /environments/{environment}/deployments', status: 200, body: page([deployment('dep-2', 'deployment.succeeded')]) },
    { call: 'POST /environments/{environment}/deployments', status: 200, body: { data: deployment('dep-3', 'pending') } },
    { call: 'POST /environments/{environment}/deployments', status: 202, body: { data: queued('pending') } },
    { call: 'GET /environments/{environment}/queued-deployments', status: 200, body: page([queued('promoted', 'dep-3')]) },
    { call: 'GET /deployments/{deployment}', status: 200, body: { data: deployment('dep-3', 'build.running') } },
    { call: 'POST /deployments/{deployment}/rollback', status: 201, body: { data: deployment('dep-4', 'pending') } },
    { call: 'GET /deployments/{deployment}/logs', status: 200, body: deployLogs },
    { call: 'GET /environments/{environment}/logs', status: 200, body: { data: ['one line'] } },
    { call: 'GET /environments/{environment}/instances', status: 200, body: page([instance()]) },
    { call: 'POST /environments/{environment}/instances', status: 201, body: { data: instance('inst-2', 'service', 'worker') } },
    { call: 'PATCH /instances/{instance}', status: 200, body: { data: instance() } },
    { call: 'GET /environments/{environment}/domains', status: 200, body: page([listedDomain]) },
    { call: 'GET /domains/{domain}', status: 200, body: { data: domain() } },
    { call: 'POST /environments/{environment}/domains', status: 200, body: { data: domain() } },
    { call: 'GET /databases/clusters', status: 200, body: page([database()], [schema]) },
    { call: 'POST /databases/clusters', status: 201, body: { data: database('creating') } },
    { call: 'GET /databases/clusters/{database}', status: 200, body: { data: database(), included: [schema] } },
    { call: 'GET /databases/clusters/{database}/databases', status: 200, body: page([{ ...schema, relationships: { ...schema.relationships, environments: refs('environments', 'env-1') } }]) },
    { call: 'GET /caches', status: 200, body: page([cache()]) },
    { call: 'GET /caches', status: 200, body: page([{ ...cache(), relationships: { environments: refs('environments', 'env-1') } }]) },
    { call: 'POST /caches', status: 201, body: { data: cache('creating') } },
    { call: 'GET /caches/{cache}', status: 200, body: { data: cache() } },
];

/** The bodies the tests expect Genie to send, each checked against its call's own request schema. */
export const sends = {
    application: { call: 'POST /applications', body: { name: 'Shop', repository: 'acme/shop', region: 'eu-central-1', source_control_provider_type: 'github', build_command: 'composer install' } },
    environment: { call: 'PATCH /environments/{environment}', body: { name: 'production', branch: 'main', build_command: 'composer install', php_version: '8.4:1', uses_push_to_deploy: false, database_schema_id: 'schema-1', cache_id: 'cache-1' } },
    hook: { call: 'PATCH /environments/{environment}', body: { uses_deploy_hook: true } },
    newEnvironment: { call: 'POST /applications/{application}/environments', body: { name: 'staging', branch: 'main', build_command: 'composer install' } },
    size: { call: 'PATCH /instances/{instance}', body: { size: 'flex-1gb' } },
    worker: { call: 'POST /environments/{environment}/instances', body: { name: 'mailer', type: 'service', size: 'flex-512mb', scaling_type: 'none', background_processes: [{ type: 'custom', processes: 2, command: 'php artisan mail:run' }] } },
    variables: { call: 'POST /environments/{environment}/variables', body: { method: 'append', variables: [{ key: 'API_KEY', value: NEW_VALUE }] } },
    database: { call: 'POST /databases/clusters', body: { type: 'neon_serverless_postgres', version: '17', name: 'shop-db', region: 'eu-central-1', config: { cu_min: 0.25, cu_max: 1, suspend_seconds: 300, retention_days: 0 } } },
    cache: { call: 'POST /caches', body: { type: 'laravel_valkey', name: 'shop-cache', region: 'eu-central-1', size: 'valkey-flex-250mb', auto_upgrade_enabled: false, is_public: false } },
    domain: { call: 'POST /environments/{environment}/domains', body: { name: 'shop.example.test' } },
} as const;
