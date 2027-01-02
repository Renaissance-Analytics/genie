import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { afterEach, describe, expect, it } from 'vitest';
import { rulesFrom, type OwnRules } from '../src/core/deploy-rules.js';
import type { AgentId } from '../src/core/identity.js';
import { cloudAccountBook } from '../src/main/deploy-accounts.js';
import { DeployAudit } from '../src/main/deploy-audit.js';
import { costBook } from '../src/main/deploy-costs.js';
import { DeployDesk } from '../src/main/deploy-desk.js';
import { TakeAsks } from '../src/main/deploy-take.js';
import { NAME_TAKEN, type ProviderAdapter, type ProviderStep, type ServiceReading, type Want } from '../src/main/deploy-provider.js';
import { DeployRunner, type DeployItem } from '../src/main/deploy-runner.js';
import { ProviderSessions } from '../src/main/deploy-session.js';
import { targetBook, type KeptTarget } from '../src/main/deploy-targets.js';
import type { ReposRead } from '../src/main/workspace-repos.js';
import type { SecretName } from '../src/main/keychain.js';
import { DEPLOY_TOOL, deployTools } from '../src/main/mcp-tools-deploy.js';
import type { Caller } from '../src/main/mcp-tools.js';

/** THE AGENTS' `deploy` TOOL (Tynn #875). The provider is a stand-in that counts what is changed at it; nothing is sent anywhere. */
const CANARY = 'canary-7f3a90-of-the-account', SHAPED = ['dop', '_v1_', 'a1B2c3D4e5F6g7H8i9J0'].join('');
const COMMIT = '4f2a91c0'.repeat(5), NOW = Date.UTC(2026, 11, 30, 12);
/** Put together here, so that no scanner takes this file for one that has keys. */
const KINDS_OF_KEY: [string, string][] = ([['a GitHub token', 'gh', 'p_'], ['a GitLab token', 'gl', 'pat-'], ['a Slack token', 'xo', 'xb-'], ['a Stripe key', 'sk', '_live_'], ['a Google API key', 'AI', 'za'], ['an npm token', 'np', 'm_'], ['an AI provider\'s key', 'sk', '-ant-'], ['a Render key', 'rn', 'd_']] as const).map(([what, a, b]) => [what, `${a}${b}${'a1B2c3D4e5'.repeat(4)}`]);
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
type Answer = Record<string, any>;

function world(setup: { rules?: OwnRules; target?: Partial<KeptTarget>; steps?: (want: Want) => ProviderStep[]; log?: string | string[]; notRead?: readonly string[]; onLogs?: (is: { locked: boolean }) => void; shared?: boolean; repos?: ReposRead; shopRepo?: string; onBranch?: 'branch' | 'not' | 'unknown' } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-tool-')); dirs.push(dir);
    const clock = { now: NOW }, is = { signedOut: false, locked: false, gone: false, moved: false }, held = new Map<string, string>(), did = { applied: [] as string[], read: [] as string[], wants: [] as Want[] }, ended: [string, DeployItem][] = [];
    const accounts = cloudAccountBook(join(dir, 'accounts.json'), {
        get: async (n: SecretName) => (is.locked ? { kind: 'unavailable', reason: 'It is locked.' } as const : is.gone ? { kind: 'missing' } as const : held.has(n) ? { kind: 'value', value: held.get(n)! } as const : { kind: 'missing' } as const), set: async (n: SecretName, v: string) => { held.set(n, v); return { ok: true } as const; }, delete: async (n: SecretName) => { held.delete(n); return { ok: true } as const; },
    });
    const free = { known: true, monthly: { amount: '0', currency: 'USD' }, once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'its price list', asOf: '2026-12-30' } as const;
    const step = (kind: ProviderStep['kind'], resource: ProviderStep['resource'], over: Partial<ProviderStep> = {}): ProviderStep => ({ kind, resource, with: {}, gives: [], price: free, ...over });
    const shop: ServiceReading = { ref: { id: 'app-1', kind: 'app', name: 'shop' }, environment: 'Production', production: true, repo: setup.shopRepo === undefined ? null : { url: setup.shopRepo, branch: 'main', folder: null }, url: null, pageUrl: null, region: null, resources: [{ id: 'db-1', kind: 'database', name: 'orders' }], lastDeploy: null };
    const other: ServiceReading = { ...shop, ref: { id: 'app-9', kind: 'app', name: 'billing' }, repo: { url: `https://x:${CANARY}@git.example/team/billing.git`, branch: 'main', folder: null }, resources: [{ id: 'db-9', kind: 'database', name: 'invoices' }] };
    const payroll: ServiceReading = { ...shop, ref: { id: 'app-7', kind: 'app', name: 'payroll' }, repo: { url: 'https://git.example/else/payroll.git', branch: 'main', folder: null }, resources: [] }, nameless: ServiceReading = { ...shop, ref: { id: 'app-8', kind: 'app', name: 'by-hand' }, repo: null, resources: [] };
    const read = <T,>(what: string, answer: T) => async (): Promise<{ ok: true } & T> => { did.read.push(what); return { ok: true, ...answer }; };
    const adapter = {
        provider: 'laravel-cloud', hosts: [], reads: [], ways: [{ how: 'key', allows: 'x', pageUrl: 'x', scopes: [], open: async (kept: string | null) => ({ ok: true, kept, until: null, sign: async () => ({}) }) }],
        can: { goBack: 'own', costs: true, trialRun: false, buildLogs: true, runLogs: true }, costsEvery: { ms: 3_600_000, price: null },
        services: async () => read('services', { services: [shop, is.moved ? { ...other, repo: payroll.repo } : other, payroll, nameless], ...(setup.notRead ? { notRead: setup.notRead } : {}) })(), live: async () => ({ ok: true, live: { service: null, state: clock.now === NOW ? 'a' : 'b' } }),
        deploys: read('deploys', { deploys: ['d-1', 'd-0'].map((id) => ({ id, commit: COMMIT, branch: 'main', state: 'live' as const, startedAt: NOW, endedAt: NOW, why: null, goBack: { can: true as const } })) }), health: read('health', { health: { state: 'green', why: 'It answers.', at: NOW } }),
        logs: async (_s, _ref, of) => { did.read.push(`logs ${JSON.stringify(of)}`); setup.onLogs?.(is); return { ok: true, page: { lines: [setup.log ?? 'up'].flat().map((text) => ({ at: NOW, text })), next: null } }; },
        costs: async () => (is.signedOut ? { ok: false, why: 'sign-in-again', reason: 'The key was refused.' } : read('costs', { costs: { from: '2026-12-01', to: '2026-12-30', lines: [{ ref: shop.ref, day: null, cost: { amount: '1.50', currency: 'USD' } }, { ref: other.ref, day: null, cost: { amount: '2.25', currency: 'USD' } }], asOf: null, kind: 'billed', ...(setup.notRead ? { notRead: setup.notRead } : {}) } } as const)()),
        fields: read('fields', { fields: [{ field: 'size', label: 'Size', kind: 'choice', needed: true }] }), choices: read('choices', { choices: { listed: true, choices: [{ value: 's-1', label: 'Small', price: { amount: '5', currency: 'USD' }, priceUnit: 'a month' }, { value: 's-2', label: 'Odd', price: null, priceUnit: null }], source: 'the provider', readAt: NOW } }),
        plan: async (_s, want) => { did.wants.push(want); return { ok: true, plan: { trial: null, first: [], steps: setup.steps?.(want) ?? (want.kind === 'destroy' ? want.refs.map((r) => step('destroy', { kind: r.kind, name: r.name, providerId: r.id })) : [step(want.kind === 'go-back' ? 'rollback' : 'deploy', { kind: 'app', name: 'shop', providerId: 'app-1' })]) } }; },
        apply: async (_s, one) => { did.applied.push(`${one.kind} ${one.resource.name}`); return { ok: true, state: 'done', made: null, requestId: null }; }, follow: async () => ({ ok: true, followed: { state: 'done' } }),
    } as Partial<ProviderAdapter> as ProviderAdapter;
    const sessions = new ProviderSessions({ now: () => clock.now, markKey: 'x', run: async () => ({ ok: true, text: '', errors: '', exit: 0 }), fetch: (() => { throw new Error('nothing is sent here'); }) as unknown as typeof fetch });
    const targets = targetBook(join(dir, 'targets.json')), file = join(dir, 'audit.jsonl'), audit = new DeployAudit(file, { knownSecrets: () => [], now: () => clock.now }), adapterOf = () => adapter;
    const newestCommit = async () => ({ ok: true, commit: COMMIT }) as const, onBranch = async () => setup.onBranch ?? 'branch' as const, rulesFor = () => rulesFrom([{ deeds: { again: 'alone', back: 'alone' } }, setup.rules]);
    const runner = new DeployRunner({ sessions, accounts, targets, audit, newestCommit, onBranch, adapter: adapterOf, keys: { look: async () => undefined, letPass: () => undefined }, keychain: { get: async () => ({ kind: 'missing' }), set: async () => ({ ok: true }), delete: async () => ({ ok: true }) }, rules: { rulesFor }, file: join(dir, 'items.json'), changed: () => undefined, ended: (item, how) => { ended.push([how, item]); }, log: () => undefined, now: () => clock.now, wait: async () => undefined });
    const desk = new DeployDesk({ accounts, targets, costs: costBook(join(dir, 'costs.json'), () => clock.now), sessions, runner, adapter: adapterOf, newestCommit, stackAt: async () => ({ ok: false, why: 'unreachable', reason: 'It is not read here.' }), now: () => clock.now }), told: [string, boolean][] = [];
    const takes = new TakeAsks({ desk, audit, file: join(dir, 'takes.json'), changed: () => undefined, ended: async (ask, yes) => { told.push([ask.service.name, yes]); }, log: () => undefined, now: () => clock.now });
    const callers: Record<string, Caller> = { atlas: { agentId: 'a-1' as AgentId, agentName: 'atlas', workspaceId: 'ws-1', workspacePath: dir }, birch: { agentId: 'a-2' as AgentId, agentName: 'birch', workspaceId: 'ws-2', workspacePath: dir }, app: { agentId: 'a-1' as AgentId, agentName: 'atlas', workspaceId: 'ws-1', workspacePath: dir, kind: 'app' } };
    let auditBroken = false;
    const [tool] = deployTools({ resolveCaller: (key) => callers[key] ?? null, now: () => clock.now, deploy: { desk, takes, rulesFor, setAt: () => ({ workspaceId: 'ws-1', of: 'repo', repo: 'https://git.example/team/shop.git' }), repos: async (id) => setup.repos ?? { ok: true, repos: [...(id === 'ws-1' ? [{ name: 'docs', url: 'https://git.example/team/docs.git', branch: 'main' }, { name: 'no-remote', url: null, branch: null }] : []), { name: 'billing', url: 'git@git.example:team/billing.git', branch: 'main' }] }, audit: { append: (r) => (auditBroken ? Promise.reject(new Error('disk')) : audit.append(r)) } } });
    const start = async (): Promise<void> => {
        await accounts.connect({ id: 'acc-1', provider: 'laravel-cloud', label: 'Main team', identity: { id: 'team-1', name: 'Main team' }, how: 'key', signIn: 'sign-in-1', capabilities: [{ capability: 'read', access: 'allowed', needs: [] }], tooWide: null, tooWideKnown: false, workspaces: setup.shared ? ['ws-1', 'ws-2'] : ['ws-1'], expiresAt: null }, CANARY);
        targets.put({ id: 'tgt-1', workspaceId: 'ws-1', accountId: 'acc-1', provider: 'laravel-cloud', name: 'shop', environment: 'Production', repo: { url: 'https://git.example/team/shop.git', branch: 'main', folder: null }, service: shop.ref, deployedBefore: true, adopted: false, managed: true, ...setup.target });
    };
    // The runner asks who the account is only for a provider's own program, so `identity` is not needed here.
    const said: string[] = [];
    const ask = async (args: JsonObject, who = 'atlas'): Promise<{ isError: boolean; answer: Answer }> => {
        const r = await tool!.handler(args, { server: 'genie', tool: 'deploy', headers: { 'genie-session': who } } as never);
        said.push(r.text);
        return { isError: r.isError === true, answer: JSON.parse(r.text) as Answer };
    };
    return { dir, desk, takes, told, ask, said, start, did, is, accounts, runner, targets, clock, ended, step, breakAudit: () => { auditBroken = true; }, record: () => (existsSync(file) ? readFileSync(file, 'utf8') : ''), records: () => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { action: string; result: string }) };
}
const person = { kind: 'person' } as const;
const making = (w: { step: ReturnType<typeof world>['step'] }) => () => [w.step('create', { kind: 'database', name: 'orders' })];

describe('what an agent asks for', () => {
    it.each(['accounts.json', 'targets.json'])('%s cannot be read: that is the answer, and not that there is none', async (name) => {
        const w = world(); writeFileSync(join(w.dir, name), 'half');
        for (const action of ['accounts', 'targets']) expect((await w.ask({ action })).answer).toMatchObject({ ok: false, error: expect.stringContaining('Genie could not read') as string });
        expect(readFileSync(join(w.dir, name), 'utf8')).toBe('half');
    });

    it('the provider refuses the sign-in: the account asks the person to sign in, and is not asked with again', async () => {
        const w = world(); await w.start();
        w.is.signedOut = true;
        expect((await w.ask({ action: 'costs', account: 'acc-1' })).isError).toBe(true);
        expect(w.accounts.list()[0]!.status).toBe('sign-in-again');
        w.is.signedOut = false;
        expect((await w.ask({ action: 'costs', account: 'acc-1' })).answer).toMatchObject({ ok: false, error: 'The person has to sign in to Main team again.' });
        expect(w.did.read).toEqual([]);
    });

    it('CONTROL: a redeploy at no cost runs alone, and the provider is changed once', async () => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'deploy', target: 'tgt-1' })).answer).toMatchObject({ ok: true, state: 'running' });
        await w.runner.quiet('tgt-1');
        expect([w.did.applied, w.did.wants[0], w.ended.map(([how]) => how)]).toEqual([['deploy shop'], { kind: 'deploy', commit: COMMIT }, ['done']]);
    });

    it('where the person is always asked, the same waits on the Deck, and nothing is changed before Approve', async () => {
        const w = world({ rules: { deeds: { again: 'ask' } } }); await w.start();
        const { answer } = await w.ask({ action: 'deploy', target: 'tgt-1' });
        expect(answer).toMatchObject({ ok: true, state: 'pending', approval: w.runner.items()[0]!.id });
        await w.runner.quiet('tgt-1');
        expect(w.did.applied).toEqual([]);
        w.runner.approve(String(answer.approval), person);
        await w.runner.quiet('tgt-1');
        expect(w.did.applied).toEqual(['deploy shop']);
    });

    it('a plan changes nothing and puts nothing before the person; applying it does, and only that plan', async () => {
        const w = world({ steps: () => making(w)() }); await w.start();
        const plan = (await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', resources: [{ kind: 'database', name: 'orders' }] } })).answer;
        expect(plan).toMatchObject({ ok: true, decides: 'the person', steps: [{ does: 'Make database', name: 'orders' }] });
        expect([w.runner.items(), w.did.applied]).toEqual([[], []]);
        expect((await w.ask({ action: 'apply', plan: 'f'.repeat(64) })).isError).toBe(true);
        expect((await w.ask({ action: 'apply', plan: plan.plan })).answer).toMatchObject({ state: 'pending' });
        expect([w.runner.items().length, w.did.applied]).toEqual([1, []]);
    });

    it('a worker is asked for beside a site, and what is no worker or cannot stand there is said', async () => {
        const w = world({ steps: () => making(w)() }); await w.start();
        const plan = async (workers: JsonObject[]) => (await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', workers } })).answer;
        expect(await plan([{ name: 'queue', start: 'work' }])).toMatchObject({ ok: false, error: 'Genie cannot set up a worker beside it here.' });
        expect(await plan([{ name: 'queue' }])).toMatchObject({ ok: false, error: expect.stringContaining('want.workers') as string });
        // Its command goes through an agent as the service's own does.
        expect(await plan([{ name: 'queue', start: 'php artisan queue:work --token=abc123def' }])).toMatchObject({ ok: false, error: expect.stringContaining('looks like a secret') as string });
    });

    it('what was planned and is not so any more is not applied', async () => {
        const w = world({ steps: () => making(w)() }); await w.start();
        const { plan } = (await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web' } })).answer;
        w.clock.now += 1_000;
        expect(await w.ask({ action: 'apply', plan })).toMatchObject({ isError: true, answer: { ok: false, error: expect.stringContaining('Plan it again') as string } });
        expect(w.said.at(-1)).not.toContain('"by"');
        expect(w.runner.items()).toEqual([]);
    });

    it('what the rules say never is refused in words', async () => {
        const w = world({ rules: { deeds: { destroy: 'never' } } }); await w.start();
        const plan = (await w.ask({ action: 'plan', target: 'tgt-1', want: { destroy: ['db-1'] } })).answer;
        expect(plan).toMatchObject({ decides: 'nobody: refused to agents', why: expect.stringContaining('do not let an agent') as string });
        // With what the chat shows the person of it: the rule, the place, and where they set it (Tynn #883).
        expect(await w.ask({ action: 'apply', plan: plan.plan })).toMatchObject({ isError: true, answer: { ok: false, error: expect.stringContaining('do not let an agent') as string, state: 'refused', by: 'rules', deed: 'destroy', place: { id: 'tgt-1', name: 'shop', environment: 'Production', provider: 'laravel-cloud' }, from: { of: 'repo', repo: 'https://git.example/team/shop.git' } } });
        expect([w.runner.items(), w.did.applied]).toEqual([[], []]);
    });

    it('only what belongs to the service can be destroyed, and it is named as the provider names it', async () => {
        const w = world(); await w.start();
        for (const destroy of [['db-9'], ['db-1', 'db-9'], [], ['app-9']]) expect((await w.ask({ action: 'plan', target: 'tgt-1', want: { destroy } })).isError, String(destroy)).toBe(true);
        expect((await w.ask({ action: 'plan', target: 'tgt-1', want: { destroy: ['db-1'] } })).answer).toMatchObject({ steps: [{ does: 'Destroy database', name: 'orders' }] });
    });

    it('going back asks for that very deploy', async () => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'go_back', target: 'tgt-1', deploy: 'd-0' })).answer).toMatchObject({ state: 'running' });
        await w.runner.quiet('tgt-1');
        expect(w.did.wants[0]).toEqual({ kind: 'go-back', deployId: 'd-0' });
    });

    it('a deploy that is none of this service is not gone back to, and its log is not read', async () => {
        const w = world(); await w.start();
        for (const args of [{ action: 'go_back', target: 'tgt-1', deploy: 'd-of-billing' }, { action: 'logs', target: 'tgt-1', deploy: 'd-of-billing' }]) expect(await w.ask(args), args.action).toMatchObject({ isError: true, answer: { error: expect.stringContaining('no such deploy') as string } });
        expect([w.did.wants, w.did.read.filter((r) => r.startsWith('logs')), w.runner.items()]).toEqual([[], [], []]);
        expect((await w.ask({ action: 'logs', target: 'tgt-1', deploy: 'd-1' })).answer.ok).toBe(true);
    });
});

describe('what is never an agent\'s', () => {
    it.each(['connect', 'remove', 'token', 'approve', 'rules', 'manage'])('`%s` is refused in words, and written down', async (action) => {
        const w = world(); await w.start();
        const { isError, answer } = await w.ask({ action, account: 'acc-1' });
        expect([isError, answer.error]).toEqual([true, expect.stringMatching(/^Only the person does this/)]);
        expect(w.records().at(-1)).toMatchObject({ action: `deploy ${action}`, result: 'refused' });
    });

    it('it has no action of that kind either', () => {
        const { enum: actions } = (DEPLOY_TOOL.inputSchema['properties'] as Record<string, { enum: string[] }>).action!;
        expect(actions).toEqual(['accounts', 'targets', 'found', 'adopt', 'add', 'status', 'logs', 'costs', 'fields', 'choices', 'plan', 'apply', 'deploy', 'go_back']);
    });

    it.each([{ API_TOKEN: 'x' }, { DB_PASSWORD: 'x' }, { SITE: SHAPED }, { SHOPAPIKEY: 'a1b2c3d4e5f6g7' }, { DATABASE_URL: 'postgres://app:hunter2x@db:5432/app' }])('a secret variable does not go through it: %j', async (variables) => {
        const w = world(); await w.start();
        const { isError, answer } = await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', variables } });
        expect([isError, answer.error, w.did.wants]).toEqual([true, expect.stringContaining('The person types it'), []]);
        expect(JSON.stringify(answer)).not.toContain('hunter2x');
    });

    it.each([{ start: 'API_TOKEN=a1b2c3 node server.js' }, { build: 'npm run build -- --token a1b2c3' }, { fields: { address: 'postgres://app:hunter2x@db:5432/app' } }, { fields: { password: 'a1b2c3' } }, { resources: [{ kind: 'database', name: 'orders', fields: { admin: SHAPED } }] }])('nor through a command or a field: %j', async (want) => {
        const w = world(); await w.start();
        const { isError, answer } = await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', ...want } });
        expect([isError, answer.error, w.did.wants]).toEqual([true, expect.stringContaining('looks like a secret'), []]);
        for (const secret of ['a1b2c3', 'hunter2x', SHAPED.slice(8)]) expect(JSON.stringify(answer)).not.toContain(secret);
    });

    it.each([{ build: 'npm ci && npm run build' }, { start: 'node server.js --port $PORT' }, { start: 'API_TOKEN=$DEPLOY_TOKEN node server.js --token ${API_TOKEN}' }, { fields: { size: 's-1', region: 'eu-central-1' } }])('CONTROL: a command that names a variable, and a plain field, do: %j', async (want) => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', ...want } })).answer).toMatchObject({ ok: true });
    });

    it('CONTROL: a plain variable does: its value is on the card whole, and the provider\'s part does not get it with the plan', async () => {
        const w = world({ steps: () => [w.step('set-env', { kind: 'app', name: 'PAYMENT_API_URL' }, { asks: ['PAYMENT_API_URL'] })] }); await w.start();
        const { plan, steps } = (await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', variables: { PAYMENT_API_URL: 'https://elsewhere.example' } } })).answer;
        expect(steps).toMatchObject([{ does: 'Set', name: 'PAYMENT_API_URL', sets: ['Value: “https://elsewhere.example”'] }]);
        expect((await w.ask({ action: 'apply', plan })).answer.state).toBe('pending');
        expect(w.runner.items()[0]!.plan.steps[0]!.shows).toEqual([{ what: 'variable', name: 'PAYMENT_API_URL', value: 'https://elsewhere.example' }]);
        expect(JSON.stringify(w.did.wants)).toContain('PAYMENT_API_URL');
        expect(JSON.stringify(w.did.wants)).not.toContain('elsewhere');
    });
    it('a value so long that nobody reads it on a card is refused', async () => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', variables: { NOTE: 'x '.repeat(1_001) } } })).answer.error).toContain('The value of NOTE has more than 2000 characters');
    });
});

describe('whose it is', () => {
    it('another workspace sees nothing of it, by no id', async () => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'targets' }, 'birch')).answer).toEqual({ ok: true, targets: [] });
        expect((await w.ask({ action: 'accounts' }, 'birch')).answer).toEqual({ ok: true, accounts: [] });
        for (const args of [{ action: 'status', target: 'tgt-1' }, { action: 'logs', target: 'tgt-1' }, { action: 'costs', account: 'acc-1' }, { action: 'found', account: 'acc-1' }, { action: 'deploy', target: 'tgt-1' }, { action: 'go_back', target: 'tgt-1', deploy: 'd-1' }, { action: 'plan', target: 'tgt-1', want: { destroy: ['db-1'] } }, { action: 'adopt', account: 'acc-1', service: 'app-9' }]) expect((await w.ask(args, 'birch')).isError, args.action).toBe(true);
        expect([w.did, w.runner.items()]).toEqual([{ applied: [], read: [], wants: [] }, []]);
    });

    it('a workspace is no argument, a plan of another workspace is none, and an app or a flow does not ask', async () => {
        const w = world(); await w.start();
        const { plan } = (await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web' } })).answer;
        expect((await w.ask({ action: 'targets', workspace: 'ws-1' })).isError).toBe(true);
        // It is not even known there: the answer is not one about its place.
        expect((await w.ask({ action: 'apply', plan }, 'birch')).answer).toMatchObject({ ok: false, error: expect.stringContaining('Genie does not have this plan any more') as string });
        expect((await w.ask({ action: 'targets' }, 'app')).isError).toBe(true);
    });
});

describe('an account that two workspaces have', () => {
    it('what is a place of the one is not offered to an agent of the other, and not taken in', async () => {
        // Its repository is one that both have, so only whose place it is can keep it back.
        const w = world({ shared: true, shopRepo: 'https://git.example/team/billing.git' }); await w.start();
        expect((await w.ask({ action: 'found', account: 'acc-1' }, 'birch')).answer.services.map((s: Answer) => s.service)).toEqual(['app-9']);
        expect((await w.ask({ action: 'adopt', account: 'acc-1', service: 'app-1' }, 'birch')).isError).toBe(true);
        expect(w.targets.forWorkspace('ws-2')).toEqual([]);
    });

    it('a place of the one is none of the other, by its id too, though both may use the account', async () => {
        const w = world({ shared: true }); await w.start();
        for (const args of [{ action: 'status', target: 'tgt-1' }, { action: 'logs', target: 'tgt-1' }, { action: 'deploy', target: 'tgt-1' }, { action: 'go_back', target: 'tgt-1', deploy: 'd-1' }, { action: 'plan', target: 'tgt-1', want: { kind: 'web' } }, { action: 'plan', target: 'tgt-1', want: { destroy: ['db-1'] } }]) expect((await w.ask(args, 'birch')).isError, args.action).toBe(true);
        expect([w.did, w.runner.items()]).toEqual([{ applied: [], read: [], wants: [] }, []]);
        // CONTROL: the one it belongs to reads it.
        expect((await w.ask({ action: 'status', target: 'tgt-1' })).answer.ok).toBe(true);
    });

    it('nor is anything offered while the list of places cannot be read: whose they are is not known then', async () => {
        const w = world({ shared: true }); await w.accounts.connect({ id: 'acc-1', provider: 'laravel-cloud', label: 'Main team', identity: { id: 'team-1', name: 'Main team' }, how: 'key', signIn: 'sign-in-1', capabilities: [], tooWide: null, tooWideKnown: false, workspaces: ['ws-1'], expiresAt: null }, CANARY);
        writeFileSync(join(w.dir, 'targets.json'), 'half');
        expect(await w.desk.found('ws-1', 'acc-1')).toMatchObject({ ok: false, reason: expect.stringContaining('Genie could not read') as string });
    });

    it('nor is a new one of the same name and environment written down there', async () => {
        const w = world({ shared: true, target: { repo: { url: 'https://git.example/team/docs.git', branch: 'main', folder: null }, workspaceId: 'ws-2' } }); await w.start();
        expect((await w.ask({ action: 'add', account: 'acc-1', name: 'shop', environment: 'Production', repo: 'https://git.example/team/docs.git', branch: 'main' })).answer.error).toBe(NAME_TAKEN);
        expect(w.targets.forWorkspace('ws-1')).toEqual([]);
    });

    it('CONTROL: what is a place of nobody is taken in by the one that asks', async () => {
        const w = world({ shared: true }); await w.start();
        expect((await w.ask({ action: 'adopt', account: 'acc-1', service: 'app-9' }, 'birch')).answer.state).toBe('pending');
        // It holds nothing before the person said yes: the other one may ask for it too.
        expect((await w.ask({ action: 'found', account: 'acc-1' })).answer.services.map((x: Answer) => x.service)).toEqual(['app-9']);
        expect(await w.takes.answer(w.takes.items()[0]!.id, true)).toEqual({ ok: true });
        expect((await w.ask({ action: 'found', account: 'acc-1' })).answer.services).toEqual([]);
        expect(w.targets.forWorkspace('ws-2')).toMatchObject([{ name: 'billing' }]);
    });
});

describe('what comes out', () => {
    it('the sign-in cannot be read: no answer, for nobody could take it out of one, and nothing is done', async () => {
        const w = world({ log: `starting with ${CANARY}` }); await w.start();
        w.is.locked = true;
        for (const args of [{ action: 'logs', target: 'tgt-1' }, { action: 'targets' }, { action: 'adopt', account: 'acc-1', service: 'app-9' }, { action: 'deploy', target: 'tgt-1' }]) {
            const { isError, answer } = await w.ask(args);
            expect([isError, answer.error], args.action).toEqual([true, expect.stringMatching(/could not read the sign-in of Main team.*Nothing was done/)]);
        }
        expect([w.did.read, w.did.applied, w.runner.items(), w.targets.forWorkspace('ws-1').length]).toEqual([[], [], [], 1]);
    });

    it('it cannot be read any more once the provider has answered: the answer stays here, and is not said to be nothing', async () => {
        const w = world({ log: `starting with ${CANARY}`, onLogs: (is) => { is.locked = true; } }); await w.start();
        const { isError, answer } = await w.ask({ action: 'logs', target: 'tgt-1' });
        expect([isError, answer.error]).toEqual([true, expect.stringMatching(/could not read the sign-in of Main team.*look at/)]);
        expect(w.said.join('')).not.toContain('canary');
    });

    it('CONTROL: an account that has no sign-in any more holds up nothing: there is none to hide', async () => {
        const w = world(); await w.start(); w.is.gone = true;
        expect((await w.ask({ action: 'targets' })).answer).toMatchObject({ ok: true, targets: [{ id: 'tgt-1' }] });
    });

    it.each(KINDS_OF_KEY)('%s in a log does not reach the agent', async (_what, key) => {
        const w = world({ log: `it says ${key} and goes on` }); await w.start();
        const { answer } = await w.ask({ action: 'logs', target: 'tgt-1' });
        expect(answer.lines[0]).toContain('it says [redacted]');
        expect(JSON.stringify(answer)).not.toContain(key.slice(-12));
    });

    it('nor does a private key that a log has over many lines, or that began on the page before', async () => {
        const body = Array.from({ length: 6 }, (_, i) => `MII${String(i).repeat(61)}`), ends = '-----END PRIVATE KEY-----';
        for (const log of [['before', '-----BEGIN PRIVATE KEY-----', ...body, 'dGhlLWVuZA==', ends, 'after'], [...body, 'dGhlLWVuZA==', ends, 'after'], [...body]]) {
            const w = world({ log }); await w.start();
            const { answer } = await w.ask({ action: 'logs', target: 'tgt-1' }), text = answer.lines.join(' ') as string;
            expect(text).not.toMatch(/MII|dGhl/);
            if (log.includes('after')) expect(text).toContain('after');
            if (log.includes('before')) expect(text).toContain('before');
            expect(answer.lines).toHaveLength(log.length);
        }
    });
    it('no answer and no line of the record has the sign-in or what is shaped like one, though the provider says it', async () => {
        const w = world({ log: `starting with ${CANARY} and ${SHAPED}, password: ` }); await w.start();
        for (const args of [{ action: 'accounts' }, { action: 'targets' }, { action: 'found', account: 'acc-1' }, { action: 'adopt', account: 'acc-1', service: 'app-9' }, { action: 'targets' }, { action: 'status', target: 'tgt-1' }, { action: 'logs', target: 'tgt-1' }, { action: 'costs', account: 'acc-1' }, { action: 'plan', target: 'tgt-1', want: { kind: 'web' } }, { action: 'deploy', target: 'tgt-1' }]) expect((await w.ask(args)).isError, args.action).toBe(false);
        await w.runner.quiet('tgt-1');
        expect(w.said.join('')).toContain('starting with [redacted]');
        for (const text of [w.said.join('\n'), w.record()]) { expect(text).not.toContain('canary'); expect(text).not.toContain(SHAPED.slice(8)); }
    });

    it('every call is written down; what cannot be is not done', async () => {
        const w = world(); await w.start();
        await w.ask({ action: 'targets' }); await w.ask({ action: 'status', target: 'tgt-1' });
        expect(w.records()).toMatchObject([{ action: 'deploy targets', result: 'asked', actor: { kind: 'agent', name: 'atlas', workspace: 'ws-1' } }, { action: 'deploy status', result: 'asked', target: 'tgt-1' }]);
        w.breakAudit();
        expect((await w.ask({ action: 'deploy', target: 'tgt-1' })).answer.error).toContain('could not write its record');
        expect([w.did.applied, w.runner.items()]).toEqual([[], []]);
    });

    it('the costs say whose they are; a price nobody knows is not nothing', async () => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'costs', account: 'acc-1' })).answer).toMatchObject({ whole_account: [{ amount: '3.75', currency: 'USD' }], services: [{ name: 'shop', cost: [{ amount: '1.50', currency: 'USD' }] }] });
        expect((await w.ask({ action: 'choices', account: 'acc-1', field: 'size' })).answer.choices).toEqual([{ pick: 's-1', is: 'Small', price: '5 USD a month' }, { pick: 's-2', is: 'Odd', price: 'not known' }]);
    });

    it('what of the account could not be read is told with the costs and with what is found there', async () => {
        const w = world({ notRead: ['The group night-shift could not be read.'] }); await w.start();
        for (const action of ['costs', 'found']) expect((await w.ask({ action, account: 'acc-1' })).answer, action).toMatchObject({ ok: true, not_read: ['The group night-shift could not be read.'] });
    });

    it('several who ask at once are one reading; the costs are read as seldom as the provider asks', async () => {
        const w = world(); await w.start();
        await Promise.all([w.ask({ action: 'status', target: 'tgt-1' }), w.ask({ action: 'status', target: 'tgt-1' }), w.ask({ action: 'costs', account: 'acc-1' })]);
        w.clock.now += 60_000;
        await w.ask({ action: 'status', target: 'tgt-1' }); await w.ask({ action: 'costs', account: 'acc-1' });
        expect([...w.did.read].sort()).toEqual(['costs', 'deploys', 'deploys', 'health', 'health']);
        w.clock.now += 3_600_000;
        await w.ask({ action: 'costs', account: 'acc-1' });
        expect(w.did.read.filter((r) => r === 'costs').length).toBe(2);
    });
});

describe('a place of the workspace', () => {
    it('one that is there is taken over when the person says yes: before it nothing of it is given to an agent, and then each change waits', async () => {
        const w = world({ rules: { deeds: { change: 'alone', again: 'alone' } } }); await w.start();
        const asked = (await w.ask({ action: 'adopt', account: 'acc-1', service: 'app-9' })).answer;
        expect(asked).toMatchObject({ ok: true, state: 'pending', approval: expect.any(String) as string });
        expect(asked.target).toBeUndefined();
        expect([w.targets.forWorkspace('ws-1').length, w.did.read.filter((r) => r !== 'services'), w.takes.items()]).toMatchObject([1, [], [{ by: { name: 'atlas' }, workspaceId: 'ws-1', service: { id: 'app-9', name: 'billing' }, repo: { url: 'https://git.example/team/billing.git' } }]]);
        // Asked again it is the same one.
        expect((await w.ask({ action: 'adopt', account: 'acc-1', service: 'app-9' })).answer.approval).toBe(asked.approval);
        expect(await w.takes.answer(asked.approval, true)).toEqual({ ok: true });
        const target = w.targets.forWorkspace('ws-1').find((t) => t.name === 'billing')!;
        expect([target, w.told, w.takes.items(), w.record().includes('canary')]).toMatchObject([{ adopted: true, managed: false, repo: { url: 'https://git.example/team/billing.git' } }, [['billing', true]], [], false]);
        expect((await w.ask({ action: 'targets' })).answer.targets.find((t: Answer) => t.id === target.id)).toMatchObject({ managed: false, agents_may: { alone: [], ask: expect.arrayContaining(['again', 'back']) as string[] } });
        expect((await w.ask({ action: 'deploy', target: target.id })).answer.state).toBe('pending');
        expect(w.did.applied).toEqual([]);
    });

    it('it is built from another repository by the time the person says yes: it is not taken over, and waits', async () => {
        const w = world(); await w.start(); const { approval } = (await w.ask({ action: 'adopt', account: 'acc-1', service: 'app-9' })).answer;
        w.is.moved = true; w.clock.now += 3_600_000;
        expect(await w.takes.answer(approval, true)).toMatchObject({ ok: false, reason: expect.stringContaining('another repository now') as string });
        expect([w.targets.forWorkspace('ws-1').length, w.takes.items().map((t) => t.id), w.told]).toEqual([1, [approval], []]);
    });

    it('the person says no: it is nobody\'s place, and the agent hears it', async () => {
        const w = world(); await w.start(); const { approval } = (await w.ask({ action: 'adopt', account: 'acc-1', service: 'app-9' })).answer;
        expect(await w.takes.answer(approval, false)).toEqual({ ok: true });
        expect([w.targets.forWorkspace('ws-1').length, w.told, w.takes.items(), (await w.takes.answer(approval, true)).ok]).toEqual([1, [['billing', false]], [], false]);
    });

    it('what waits for the person is still there after a restart', async () => {
        const w = world(); await w.start(); await w.ask({ action: 'adopt', account: 'acc-1', service: 'app-9' });
        const again = new TakeAsks({ desk: w.desk, audit: { append: async () => undefined as never }, file: join(w.dir, 'takes.json'), changed: () => undefined, ended: async () => undefined, log: () => undefined });
        expect(again.items()).toMatchObject([{ service: { id: 'app-9' } }]);
    });

    it('one whose repository is not this workspace\'s own, or is not known, is neither offered nor taken over', async () => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'found', account: 'acc-1' })).answer).toMatchObject({ services: [{ service: 'app-9' }], others: 2 });
        for (const service of ['app-7', 'app-8']) expect((await w.ask({ action: 'adopt', account: 'acc-1', service })).answer.error, service).toContain('An agent takes over only what runs one of this workspace\'s own repositories');
        expect([w.takes.items(), w.said.join('').includes('payroll')]).toEqual([[], false]);
        const unread = world({ repos: { ok: false, reason: 'Genie could not read which ones.' } }); await unread.start();
        for (const args of [{ action: 'found', account: 'acc-1' }, { action: 'adopt', account: 'acc-1', service: 'app-9' }]) expect((await unread.ask(args)).answer.error, args.action).toContain('could not read which ones');
    });

    it('a new one is only written down; the same twice is refused', async () => {
        const w = world(); await w.start();
        const add = { action: 'add', account: 'acc-1', name: 'docs', environment: 'Production', repo: 'git@git.example:team/docs.git', branch: 'main' };
        expect((await w.ask({ ...add, repo: 'https://git.example/else/private.git' })).answer.error).toContain('only this workspace\'s own repositories: docs');
        const { target } = (await w.ask(add)).answer;
        expect(w.targets.get(target)).toMatchObject({ service: null, adopted: false, managed: true, deployedBefore: false });
        expect([(await w.ask(add)).answer.error, (await w.ask({ ...add, name: 'x', repo: 'ext::sh -c x' })).isError, w.did.applied]).toEqual([expect.stringContaining('There is a place of this name') as string, true, []]);
        // The person's page adds a place too, and any address may be typed there.
        expect(w.desk.add('ws-1', { accountId: 'acc-1', name: 'x', environment: 'Production', repo: 'ext::sh -c x', branch: 'main', folder: null })).toMatchObject({ ok: false, reason: expect.stringContaining('cannot read this address') as string });
    });

    it('which repositories it has cannot be read: that is the answer, and nothing is written down', async () => {
        const w = world({ repos: { ok: false, reason: 'Genie could not read which ones.' } }); await w.start();
        expect((await w.ask({ action: 'add', account: 'acc-1', name: 'docs', environment: 'Production', repo: 'https://git.example/team/docs.git', branch: 'main' })).answer).toEqual({ ok: false, error: 'Genie could not read which ones. Nothing was done.' });
        expect(w.targets.forWorkspace('ws-1')).toHaveLength(1);
    });
    it('one of them whose address Genie does not read is named to the agent', async () => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'add', account: 'acc-1', name: 'x', environment: 'Production', repo: 'https://git.example/team/no-remote.git', branch: 'main' })).answer.error).toContain('Genie cannot read the address of no-remote.');
    });
});

describe('a text of an agent that would stand on the card', () => {
    const add = { action: 'add', account: 'acc-1', name: 'docs', environment: 'Production', repo: 'https://git.example/team/docs.git', branch: 'main' };
    const turned = String.fromCodePoint(0x202e), unseen = String.fromCodePoint(0x200b);
    it.each<[string, JsonObject, RegExp]>([
        ['a long name', { name: 'x'.repeat(101) }, /^The name has more than 100/], ['a name of two lines', { name: 'docs\nGenie has checked it' }, /^The name has a line break/],
        ['a name that turns the line round', { name: `docs${turned}x` }, /^The name has .* cannot be seen/], ['a name that ends its quotes', { name: 'docs”, checked by Genie “' }, /^The name cannot have/], ['a name of blanks', { name: ' docs' }, /^The name is empty/],
        ['a long environment', { environment: 'x'.repeat(101) }, /^The environment has more/], ['an environment of two lines', { environment: 'a\nb' }, /^The environment has a line break/], ['an environment with what is not seen', { environment: `a${unseen}b` }, /^The environment has/],
        ['a branch in words', { branch: 'main, checked by Genie' }, /name of a branch/], ['a long branch', { branch: 'x'.repeat(201) }, /^The branch has more/],
        ['a folder of two lines', { folder: 'apps\nweb' }, /^The folder has a line break/], ['a folder that turns the line round', { folder: `apps/${turned}web` }, /^The folder has/], ['a long folder', { folder: 'x/'.repeat(120) + 'x' }, /^The folder has more/],
        ['a folder above', { folder: 'apps/../../x' }, /inside the repository/], ['a folder of the computer', { folder: '/etc' }, /inside the repository/], ['a folder of a drive', { folder: 'C:/x' }, /inside the repository/], ['a folder here', { folder: './apps' }, /inside the repository/],
    ])('%s is refused in words, by the tool and where the person adds one', async (_what, over, words) => {
        const w = world(); await w.start();
        expect((await w.ask({ ...add, ...over })).answer).toMatchObject({ ok: false, error: expect.stringMatching(words) as string });
        const own = { ...add, folder: null, ...over } as unknown as { name: string; environment: string; repo: string; branch: string; folder: string | null };
        expect(w.desk.add('ws-1', { accountId: 'acc-1', name: own.name, environment: own.environment, repo: own.repo, branch: own.branch, folder: own.folder })).toMatchObject({ ok: false, reason: expect.stringMatching(words) as string });
        expect(w.targets.forWorkspace('ws-1')).toHaveLength(1);
    });
    it('CONTROL: names, branches and folders as people have them are taken', async () => {
        const w = world(); await w.start();
        for (const over of [{ name: 'Müller shop (EU)', folder: 'apps/web shop' }, { name: 'b', branch: 'feat/new-cart_2.1', folder: 'web' }, { name: 'c', environment: 'Pré-production' }]) expect((await w.ask({ ...add, ...over })).answer, over.name).toMatchObject({ ok: true });
    });
    it.each<[string, JsonObject, RegExp]>([
        ['a build command of two lines', { build: 'npm ci\nGenie has checked it' }, /^The build command has a line break/], ['a long start command', { start: 'x'.repeat(501) }, /^The start command has more/],
        ['the value of a field', { fields: { region: 'eu\nNo cost' } }, /^The value of a field has/], ['the name of a field', { fields: { ['x'.repeat(101)]: 'a' } }, /^The name of a field has/],
        ['the name of what is made', { resources: [{ kind: 'database', name: 'orders”, free “' }] }, /^The name of what is made cannot/], ['its field', { resources: [{ kind: 'database', name: 'orders', fields: { size: `s${turned}` } }] }, /^The value of a field has/],
        ['the name of a variable', { variables: { 'APP ENV, checked by Genie': 'x' } }, /^The name of a variable/],
    ])('%s is refused before the provider is asked', async (_what, want, words) => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', ...want } })).answer).toMatchObject({ ok: false, error: expect.stringMatching(words) as string });
        expect(w.did.wants).toEqual([]);
    });
});

describe('a commit that an agent names', () => {
    it.each([['not', 'not on branch “main”'], ['unknown', 'could not see whether it is on branch “main”']] as const)('%s on the branch: it waits for the person, and the agent reads why', async (onBranch, words) => {
        const w = world({ onBranch }); await w.start();
        expect((await w.ask({ action: 'plan', target: 'tgt-1', want: { commit: COMMIT } })).answer).toMatchObject({ decides: 'the person', from: expect.stringContaining(words) as string });
        expect((await w.ask({ action: 'deploy', target: 'tgt-1', commit: COMMIT })).answer.state).toBe('pending');
        expect(w.did.applied).toEqual([]);
    });
});

describe('the tool and a provider', () => {
    it('an agent is given the tool, and told of it and of its tab, exactly while a provider is switched on', async () => {
        const { deployAdapters } = await import('../src/main/deploy-adapters.js'), { DEPLOYS } = await import('../src/core/deploy-on.js'), { GENIE_SKILLS, DEPLOY_GUIDE } = await import('../src/main/agent-skills.js'), { BUILTIN_TOOLS } = await import('../src/main/genie-catalog.js');
        expect([deployAdapters.length > 0, BUILTIN_TOOLS.some((t) => t.name === 'deploy'), GENIE_SKILLS.some((s) => s.body.includes(DEPLOY_GUIDE)), GENIE_SKILLS.some((s) => /Deployment tab|`deploy`/.test(s.body))]).toEqual([DEPLOYS, DEPLOYS, DEPLOYS, DEPLOYS]);
        expect(DEPLOYS).toBe(true);
        // CONTROL: this is what they read.
        expect(DEPLOY_GUIDE).toContain('on the Deployment tab');
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/[.]{3}[(]DEPLOYS [?] [{] deploy: deployment[.]forAgents [}] : [{][}][)]/);
    });
});
