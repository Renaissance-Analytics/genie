import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonObject } from '@particle-academy/prism-mcp';
import { afterEach, describe, expect, it } from 'vitest';
import { rulesFrom, type OwnRules } from '../src/core/deploy-rules.js';
import type { AgentId } from '../src/core/identity.js';
import { cloudAccountBook } from '../src/main/deploy-accounts.js';
import { DeployAudit } from '../src/main/deploy-audit.js';
import { DeployDesk } from '../src/main/deploy-desk.js';
import type { ProviderAdapter, ProviderStep, ServiceReading, Want } from '../src/main/deploy-provider.js';
import { DeployRunner, type DeployItem } from '../src/main/deploy-runner.js';
import { ProviderSessions } from '../src/main/deploy-session.js';
import { targetBook, type KeptTarget } from '../src/main/deploy-targets.js';
import type { SecretName } from '../src/main/keychain.js';
import { DEPLOY_TOOL, deployTools } from '../src/main/mcp-tools-deploy.js';
import type { Caller } from '../src/main/mcp-tools.js';

/** THE AGENTS' `deploy` TOOL (Tynn #875). The provider is a stand-in that counts what is changed at it; nothing is sent anywhere. */
const CANARY = 'canary-7f3a90-of-the-account', SHAPED = ['dop', '_v1_', 'a1B2c3D4e5F6g7H8i9J0'].join('');
const COMMIT = '4f2a91c0'.repeat(5), NOW = Date.UTC(2026, 11, 30, 12);
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
type Answer = Record<string, any>;

function world(setup: { rules?: OwnRules; target?: Partial<KeptTarget>; steps?: (want: Want) => ProviderStep[]; log?: string } = {}) {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-tool-')); dirs.push(dir);
    const clock = { now: NOW }, is = { signedOut: false }, held = new Map<string, string>(), did = { applied: [] as string[], read: [] as string[], wants: [] as Want[] }, ended: [string, DeployItem][] = [];
    const accounts = cloudAccountBook(join(dir, 'accounts.json'), {
        get: async (n: SecretName) => (held.has(n) ? { kind: 'value', value: held.get(n)! } as const : { kind: 'missing' } as const), set: async (n: SecretName, v: string) => { held.set(n, v); return { ok: true } as const; }, delete: async (n: SecretName) => { held.delete(n); return { ok: true } as const; },
    });
    const free = { known: true, monthly: { amount: '0', currency: 'USD' }, once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'its price list', asOf: '2026-12-30' } as const;
    const step = (kind: ProviderStep['kind'], resource: ProviderStep['resource'], over: Partial<ProviderStep> = {}): ProviderStep => ({ kind, resource, with: {}, price: free, ...over });
    const shop: ServiceReading = { ref: { id: 'app-1', kind: 'app', name: 'shop' }, environment: 'Production', production: true, repo: null, url: null, pageUrl: null, region: null, resources: [{ id: 'db-1', kind: 'database', name: 'orders' }], lastDeploy: null };
    const other: ServiceReading = { ...shop, ref: { id: 'app-9', kind: 'app', name: 'billing' }, repo: { url: `https://x:${CANARY}@git.example/team/billing.git`, branch: 'main', folder: null }, resources: [{ id: 'db-9', kind: 'database', name: 'invoices' }] };
    const read = <T,>(what: string, answer: T) => async (): Promise<{ ok: true } & T> => { did.read.push(what); return { ok: true, ...answer }; };
    const adapter = {
        provider: 'laravel-cloud', hosts: [], reads: [], ways: [{ how: 'key', allows: 'x', pageUrl: 'x', scopes: [], open: async (kept: string | null) => ({ ok: true, kept, until: null, sign: async () => ({}) }) }],
        can: { goBack: 'own', costs: true, trialRun: false, buildLogs: true, runLogs: true }, costsEvery: { ms: 3_600_000, price: null },
        services: read('services', { services: [shop, other] }), live: async () => ({ ok: true, live: { service: null, state: clock.now === NOW ? 'a' : 'b' } }),
        deploys: read('deploys', { deploys: [{ id: 'd-1', commit: COMMIT, branch: 'main', state: 'live', startedAt: NOW, endedAt: NOW, why: null, goBack: { can: true } }] }), health: read('health', { health: { state: 'green', why: 'It answers.', at: NOW } }),
        logs: async (_s, _ref, of) => { did.read.push(`logs ${JSON.stringify(of)}`); return { ok: true, page: { lines: [{ at: NOW, text: setup.log ?? 'up' }], next: null } }; },
        costs: async () => (is.signedOut ? { ok: false, why: 'sign-in-again', reason: 'The key was refused.' } : read('costs', { costs: { from: '2026-12-01', to: '2026-12-30', lines: [{ ref: shop.ref, day: null, cost: { amount: '1.50', currency: 'USD' } }, { ref: other.ref, day: null, cost: { amount: '2.25', currency: 'USD' } }], asOf: null, kind: 'billed' } } as const)()),
        fields: read('fields', { fields: [{ field: 'size', label: 'Size', kind: 'choice', needed: true }] }), choices: read('choices', { choices: { listed: true, choices: [{ value: 's-1', label: 'Small', price: { amount: '5', currency: 'USD' }, priceUnit: 'a month' }, { value: 's-2', label: 'Odd', price: null, priceUnit: null }], source: 'the provider', readAt: NOW } }),
        plan: async (_s, want) => { did.wants.push(want); return { ok: true, plan: { trial: null, first: [], steps: setup.steps?.(want) ?? (want.kind === 'destroy' ? want.refs.map((r) => step('destroy', { kind: r.kind, name: r.name, providerId: r.id })) : [step(want.kind === 'go-back' ? 'rollback' : 'deploy', { kind: 'app', name: 'shop', providerId: 'app-1' })]) } }; },
        apply: async (_s, one) => { did.applied.push(`${one.kind} ${one.resource.name}`); return { ok: true, state: 'done', made: null, requestId: null }; }, follow: async () => ({ ok: true, followed: { state: 'done' } }),
    } as Partial<ProviderAdapter> as ProviderAdapter;
    const sessions = new ProviderSessions({ now: () => clock.now, markKey: 'x', run: async () => ({ ok: true, text: '', errors: '', exit: 0 }), fetch: (() => { throw new Error('nothing is sent here'); }) as unknown as typeof fetch });
    const targets = targetBook(join(dir, 'targets.json')), file = join(dir, 'audit.jsonl'), audit = new DeployAudit(file, { knownSecrets: () => [], now: () => clock.now }), adapterOf = () => adapter;
    const newestCommit = async () => ({ ok: true, commit: COMMIT }) as const, rulesFor = () => rulesFrom([{ deeds: { again: 'alone', back: 'alone' } }, setup.rules]);
    const runner = new DeployRunner({ sessions, accounts, targets, audit, newestCommit, adapter: adapterOf, keys: { look: async () => undefined, letPass: () => undefined }, rules: { rulesFor }, file: join(dir, 'items.json'), changed: () => undefined, ended: (item, how) => { ended.push([how, item]); }, log: () => undefined, now: () => clock.now, wait: async () => undefined });
    const desk = new DeployDesk({ accounts, targets, sessions, runner, adapter: adapterOf, newestCommit, now: () => clock.now });
    const callers: Record<string, Caller> = { atlas: { agentId: 'a-1' as AgentId, agentName: 'atlas', workspaceId: 'ws-1', workspacePath: dir }, birch: { agentId: 'a-2' as AgentId, agentName: 'birch', workspaceId: 'ws-2', workspacePath: dir }, app: { agentId: 'a-1' as AgentId, agentName: 'atlas', workspaceId: 'ws-1', workspacePath: dir, kind: 'app' } };
    let auditBroken = false;
    const [tool] = deployTools({ resolveCaller: (key) => callers[key] ?? null, now: () => clock.now, deploy: { desk, rulesFor, setAt: () => ({ workspaceId: 'ws-1', of: 'repo', repo: 'https://git.example/team/shop.git' }), audit: { append: (r) => (auditBroken ? Promise.reject(new Error('disk')) : audit.append(r)) } } });
    const start = async (): Promise<void> => {
        await accounts.connect({ id: 'acc-1', provider: 'laravel-cloud', label: 'Main team', identity: { id: 'team-1', name: 'Main team' }, how: 'key', signIn: 'sign-in-1', capabilities: [{ capability: 'read', access: 'allowed', needs: [] }], tooWide: null, tooWideKnown: false, workspaces: ['ws-1'], expiresAt: null }, CANARY);
        targets.put({ id: 'tgt-1', workspaceId: 'ws-1', accountId: 'acc-1', provider: 'laravel-cloud', name: 'shop', environment: 'Production', repo: { url: 'https://git.example/team/shop.git', branch: 'main', folder: null }, service: shop.ref, deployedBefore: true, adopted: false, managed: true, ...setup.target });
    };
    // The runner asks who the account is only for a provider's own program, so `identity` is not needed here.
    const said: string[] = [];
    const ask = async (args: JsonObject, who = 'atlas'): Promise<{ isError: boolean; answer: Answer }> => {
        const r = await tool!.handler(args, { server: 'genie', tool: 'deploy', headers: { 'genie-session': who } } as never);
        said.push(r.text);
        return { isError: r.isError === true, answer: JSON.parse(r.text) as Answer };
    };
    return { dir, ask, said, start, did, is, accounts, runner, targets, clock, ended, step, breakAudit: () => { auditBroken = true; }, record: () => (existsSync(file) ? readFileSync(file, 'utf8') : ''), records: () => readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { action: string; result: string }) };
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

    it('what was planned and is not so any more is not applied', async () => {
        const w = world({ steps: () => making(w)() }); await w.start();
        const { plan } = (await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web' } })).answer;
        w.clock.now += 1_000;
        expect((await w.ask({ action: 'apply', plan })).answer).toMatchObject({ state: 'refused', says: expect.stringContaining('Plan it again') as string });
        expect(w.said.at(-1)).not.toContain('"by"');
        expect(w.runner.items()).toEqual([]);
    });

    it('what the rules say never is refused in words', async () => {
        const w = world({ rules: { deeds: { destroy: 'never' } } }); await w.start();
        const plan = (await w.ask({ action: 'plan', target: 'tgt-1', want: { destroy: ['db-1'] } })).answer;
        expect(plan).toMatchObject({ decides: 'nobody: refused to agents', why: expect.stringContaining('do not let an agent') as string });
        // With what the chat shows the person of it: the rule, the place, and where they set it (Tynn #883).
        expect((await w.ask({ action: 'apply', plan: plan.plan })).answer).toMatchObject({ state: 'refused', by: 'rules', deed: 'destroy', place: { id: 'tgt-1', name: 'shop', environment: 'Production', provider: 'laravel-cloud' }, from: { of: 'repo', repo: 'https://git.example/team/shop.git' } });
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

    it.each([{ API_TOKEN: 'x' }, { DB_PASSWORD: 'x' }, { SITE: SHAPED }, { DATABASE_URL: 'postgres://app:hunter2x@db:5432/app' }])('a secret variable does not go through it: %j', async (variables) => {
        const w = world(); await w.start();
        const { isError, answer } = await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', variables } });
        expect([isError, answer.error, w.did.wants]).toEqual([true, expect.stringContaining('The person types it'), []]);
        expect(JSON.stringify(answer)).not.toContain('hunter2x');
    });

    it('CONTROL: a plain variable does, with its value held back from the plan', async () => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'plan', target: 'tgt-1', want: { kind: 'web', variables: { APP_ENV: 'staging-of-ours' } } })).answer.ok).toBe(true);
        expect(JSON.stringify(w.did.wants)).toContain('APP_ENV');
        expect(JSON.stringify(w.did.wants)).not.toContain('staging-of-ours');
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
        expect((await w.ask({ action: 'apply', plan }, 'birch')).isError).toBe(true);
        expect((await w.ask({ action: 'targets' }, 'app')).isError).toBe(true);
    });
});

describe('what comes out', () => {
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
    it('one that is there is taken in without a change there, and its change waits for the person', async () => {
        const w = world(); await w.start();
        expect((await w.ask({ action: 'found', account: 'acc-1' })).answer.services.map((s: Answer) => s.service)).toEqual(['app-9']);
        const { target } = (await w.ask({ action: 'adopt', account: 'acc-1', service: 'app-9' })).answer;
        expect(w.targets.get(target)).toMatchObject({ workspaceId: 'ws-1', adopted: true, managed: false, repo: { url: 'https://git.example/team/billing.git' } });
        expect((await w.ask({ action: 'adopt', account: 'acc-1', service: 'app-9' })).isError).toBe(true);
        expect((await w.ask({ action: 'targets' })).answer.targets.find((t: Answer) => t.id === target)).toMatchObject({ managed: false, agents_may: { alone: [], ask: expect.arrayContaining(['again', 'back']) as string[] } });
        expect((await w.ask({ action: 'deploy', target })).answer.state).toBe('pending');
        expect(w.did.applied).toEqual([]);
    });

    it('a new one is only written down; the same twice is refused', async () => {
        const w = world(); await w.start();
        const add = { action: 'add', account: 'acc-1', name: 'docs', environment: 'Production', repo: 'git@git.example:team/docs.git', branch: 'main' };
        const { target } = (await w.ask(add)).answer;
        expect(w.targets.get(target)).toMatchObject({ service: null, adopted: false, managed: true, deployedBefore: false });
        expect([(await w.ask(add)).isError, (await w.ask({ ...add, name: 'x', repo: 'ext::sh -c x' })).isError, w.did.applied]).toEqual([true, true, []]);
    });
});
