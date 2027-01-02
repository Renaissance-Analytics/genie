import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DeployAct } from '../../src/core/deploy-page.js';
import type { Stack } from '../../src/core/deploy-stack.js';
import type { CloudProvider } from '../../src/main/deploy-plan.js';
import { deployHost } from '../../src/main/deploy-host.js';
import { DeployPageHost, type Asker, type DeployPagePorts } from '../../src/main/deploy-page-host.js';
import type { DeployReading, ProviderAdapter, ProviderStep, ServiceReading, Want } from '../../src/main/deploy-provider.js';
import type { ReposRead } from '../../src/main/workspace-repos.js';

/** ONE HOST WITH THE DEPLOYMENT PAGE (Tynn #883), its files in a folder of its own. The providers are stand-ins: nothing is sent anywhere. */
export const KEY = ['canary', 'of', 'the', 'key', '51d9'].join('-'), COMMIT = '4f2a91c0'.repeat(5), NOW = Date.UTC(2026, 11, 30, 12);
export const SHOP_REPO = 'https://git.example/team/shop.git', ENGINES_REPO = 'https://git.example/team/engines.git';
const dirs: string[] = [];
export const clearWorlds = (): void => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); };
/** All the text in a folder, whatever file it is in. */
export const filesText = (dir: string): string => readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? filesText(join(dir, e.name)) : readFileSync(join(dir, e.name), 'utf8'))).join('\n');

export interface Setup { readonly services?: readonly ServiceReading[]; readonly deploysFail?: string; /** What of the account the provider did not show. */ readonly notRead?: readonly string[]; readonly log?: string | readonly string[]; /** Its steps for what is wanted, instead of the usual ones. */ readonly steps?: (want: Want) => ProviderStep[]; readonly health?: Readonly<Record<string, 'green' | 'red' | 'grey'>>; /** The deploys of one service, by its id, instead of the usual ones. */ readonly workers?: ProviderAdapter['workers']; readonly cannotRun?: ProviderAdapter['cannotRun']; /** What each repository is. Absent: it cannot be read. */ readonly stack?: Stack; readonly deploysOf?: Readonly<Record<string, readonly DeployReading[]>> }
export function pageWorld(setup: Setup = {}) {
    const home = mkdtempSync(join(tmpdir(), 'deploy-page-')); dirs.push(home);
    const held = new Map<string, string>(), did = { applied: [] as string[], wants: [] as Want[], reads: { costs: 0 } }, clock = { now: NOW }, locked = { now: false };
    const free = { known: true, monthly: { amount: '0', currency: 'USD' }, once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'its price list', asOf: '2026-12-30' } as const;
    const step = (kind: ProviderStep['kind'], resource: ProviderStep['resource']): ProviderStep => ({ kind, resource, with: {}, gives: [], price: free });
    const shop: ServiceReading = { ref: { id: 'app-1', kind: 'app', name: 'shop' }, environment: 'Production', production: true, repo: { url: 'git@git.example:team/shop.git', branch: 'main', folder: null }, url: 'https://shop.example', pageUrl: 'https://cloud.example/app-1', region: null, resources: [{ id: 'db-1', kind: 'database', name: 'orders' }], lastDeploy: { id: 'd-2', commit: COMMIT, branch: 'main', state: 'live', startedAt: NOW, endedAt: NOW, why: null, goBack: { can: false, why: 'live' } } as unknown as ServiceReading['lastDeploy'] };
    const adapterOf = (provider: CloudProvider, who: string): ProviderAdapter => ({
        provider, hosts: ['cloud.example'], reads: [],
        ways: [{ how: 'key', allows: 'What you tick for the key.', pageUrl: 'https://cloud.example/keys', scopes: ['Deploy'], open: async (kept: string | null) => ({ ok: true, kept, until: null, sign: async () => ({}) }) }],
        can: { goBack: 'own', costs: true, trialRun: false, buildLogs: true, runLogs: true }, costsEvery: { ms: 3_600_000, price: null }, variables: 'It does not hide them.',
        identity: async () => ({ ok: true, identity: { id: who, name: who } }), probeScopes: async () => ({ ok: true, scopes: { capabilities: [{ capability: 'deploy', access: 'allowed', needs: [] }], tooWide: null, tooWideKnown: false, expiresAt: null } }),
        ...(setup.workers === undefined ? {} : { workers: setup.workers }), ...(setup.cannotRun === undefined ? {} : { cannotRun: setup.cannotRun }), beside: { makes: ['database', 'domain'], there: async () => ({ ok: true, there: [{ ref: { id: 'db-9', kind: 'database', name: 'ledger' }, says: 'Postgres 17', fields: { size: 'as-it-is' }, asks: [{ field: 'variable', label: 'Its variable', kind: 'text', needed: true }] }] }) },
        services: async () => ({ ok: true, services: setup.services ?? [shop], ...(setup.notRead ? { notRead: setup.notRead } : {}) }), live: async () => ({ ok: true, live: { service: null, state: 'a' } }),
        deploys: async (_s: unknown, of: { id: string }) => (setup.deploysOf?.[of.id] ? { ok: true, deploys: setup.deploysOf[of.id] } : setup.deploysFail === undefined ? { ok: true, deploys: [{ id: 'd-2', commit: COMMIT, branch: 'main', state: 'live', startedAt: NOW, endedAt: NOW, why: null, goBack: { can: false, why: 'live' } }, { id: 'd-1', commit: 'a'.repeat(40), branch: 'main', state: 'replaced', startedAt: NOW - 9, endedAt: NOW - 9, why: null, goBack: { can: true } }] } : { ok: false, why: 'unreachable', reason: setup.deploysFail }),
        health: async (_s: unknown, of: { id: string }) => ({ ok: true, health: { state: setup.health?.[of.id] ?? 'green', why: setup.health?.[of.id] === undefined ? 'It answers.' : 'It stopped.', at: NOW } }),
        logs: async () => ({ ok: true, page: { lines: [setup.log ?? 'up'].flat().map((text) => ({ at: NOW, text })), next: null } }),
        costs: async () => (did.reads.costs += 1, { ok: true, costs: { from: '2026-12-01', to: '2026-12-30', lines: [{ ref: shop.ref, day: '2026-12-10', cost: { amount: '1.50', currency: 'USD' } }], asOf: null, kind: 'billed', ...(setup.notRead ? { notRead: setup.notRead } : {}) } }),
        fields: async () => ({ ok: true, fields: [{ field: 'size', label: 'Size', kind: 'choice', needed: true }] }), choices: async () => ({ ok: true, choices: { listed: true, choices: [{ value: 's-1', label: 'Small', price: null, priceUnit: null }], source: 'the provider', readAt: NOW } }),
        plan: async (_s: unknown, want: Want) => { did.wants.push(want); return { ok: true, plan: { trial: null, first: [], steps: setup.steps && want.kind !== 'destroy' ? setup.steps(want) : want.kind === 'destroy' ? want.refs.map((r) => step('destroy', { kind: r.kind, name: r.name, providerId: r.id })) : [step(want.kind === 'be' ? 'create' : 'deploy', { kind: 'app', name: want.kind === 'be' ? want.spec.name : 'shop' })] } }; },
        apply: async (_s: unknown, one: ProviderStep) => { did.applied.push(`${one.kind} ${one.resource.name}`); return { ok: true, state: 'done', made: setup.steps && one.kind === 'create' ? { id: `new-${one.resource.name}`, kind: one.resource.kind, name: one.resource.name } : null, requestId: null }; }, follow: async () => ({ ok: true, followed: { state: 'done' } }),
    }) as unknown as ProviderAdapter;
    const adapters = [adapterOf('laravel-cloud', 'Main team'), adapterOf('render', 'Other team')];
    const deployment = deployHost({
        home, adapters, now: () => clock.now, repos: async () => repos.now, agentId: () => null, tell: async () => undefined, log: () => undefined, fetch: async () => { throw new Error('nothing is asked here'); }, newestCommit: async () => ({ ok: true, commit: COMMIT }), stackAt: async () => (setup.stack ? { ok: true, stack: setup.stack } : { ok: false, why: 'unreachable', reason: 'It did not answer.' }),
        keychain: { get: async (n: string) => (locked.now ? { kind: 'unavailable', reason: 'It is locked.' } : held.has(n) ? { kind: 'value', value: held.get(n)! } : { kind: 'missing' }), set: async (n: string, v: string) => { held.set(n, v); return { ok: true }; }, delete: async (n: string) => { held.delete(n); return { ok: true }; } } as never,
    });
    const repos: { now: ReposRead } = { now: { ok: true, repos: [{ name: 'shop', url: SHOP_REPO, branch: 'main' }, { name: 'engines', url: ENGINES_REPO, branch: 'main' }] } }, told = { changes: 0 };
    const listen: DeployPagePorts['listen'] = () => { throw new Error('no browser here'); };
    const host = new DeployPageHost({ deployment, adapters, workspaces: () => [{ id: 'ws-1', name: 'import' }, { id: 'ws-2', name: 'handbook' }], repos: async () => repos.now, listen, changed: () => { told.changes += 1; }, now: () => clock.now });
    const away: Asker = { open: null }, said: unknown[] = [];
    const act = async (what: DeployAct, workspaceId = 'ws-1') => { const done = await host.act(workspaceId, what, away); said.push(done); return done; };
    const page = async (workspaceId = 'ws-1') => { const read = await host.page(workspaceId); said.push(read); if (!read.ok) throw new Error(read.reason); return read.page; };
    /** An account by a key, as the person connects it. */
    const connect = async (provider: CloudProvider = 'laravel-cloud', workspaces: readonly string[] = []): Promise<string> => { const done = await act({ do: 'connect', provider, how: 'key', key: KEY, workspaces }); if (!done.ok || done.accountId === undefined) throw new Error(JSON.stringify(done)); return done.accountId; };
    const place = { repo: ENGINES_REPO, branch: 'main', folder: 'pricing', serviceId: null, name: 'pricing', environment: 'Staging', kind: 'web' as const, build: null, start: null, fields: { size: 's-1' }, beside: [], variables: {} };
    return { repos, locked, home, host, deployment, did, clock, held, told, act, page, connect, said, place, away };
}
