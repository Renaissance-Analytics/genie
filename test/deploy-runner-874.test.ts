import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { rulesFrom, type OwnRules } from '../src/core/deploy-rules.js';
import { cloudAccountBook } from '../src/main/deploy-accounts.js';
import { APPROVAL_TTL_MS } from '../src/main/deploy-approval.js';
import { DeployAudit, type AuditActor } from '../src/main/deploy-audit.js';
import type { Applied, ConnectHow, ConnectWay, ProviderAdapter, ProviderRef, ProviderStep, StepPrice, TargetSpec, Want } from '../src/main/deploy-provider.js';
import { makePlan } from '../src/main/deploy-plan.js';
import { DeployRunner, type DeployItem, type RunnerPorts } from '../src/main/deploy-runner.js';
import { ProviderSessions } from '../src/main/deploy-session.js';
import { targetBook, type KeptTarget } from '../src/main/deploy-targets.js';
import type { KeychainRead, KeychainResult, SecretName } from '../src/main/keychain.js';

/**
 * DEPLOYMENT: THE PLAN THAT WAITS, THE APPROVAL, AND THE RUN (Tynn #874). The provider is a stand-in that keeps its things in memory and
 * counts what it is sent; nothing here proves a real one.
 */
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const NOW = Date.UTC(2026, 11, 30), SECRET = 'postgres://shop:hunter-two@db';
const person = { kind: 'person' } as const, atlas: AuditActor = { kind: 'agent', name: 'atlas', workspace: 'ws-1' };
const free: StepPrice = { known: true, monthly: { amount: '0', currency: 'USD' }, once: null, usage: false, how: 'exact', pricesUrl: 'https://cloud.example/prices', source: 'the provider', asOf: '2026-12-30' };
const APP: ProviderRef = { id: 'app-1', kind: 'app', name: 'shop' };
const step = (kind: ProviderStep['kind'], resource: ProviderStep['resource'], over: Partial<ProviderStep> = {}): ProviderStep => ({ kind, resource, with: {}, gives: [], price: free, ...over });
const again = (commit: string): Want => ({ kind: 'deploy', commit });
const spec = (env: TargetSpec['env'] = []): Want => ({ kind: 'be', spec: { name: 'shop', environment: 'production', repo: { url: 'https://git.example/shop', branch: 'main', folder: null }, kind: 'web', build: null, start: null, fields: {}, resources: [], env } });

/** This person lets agents deploy again and go back; at the start everything asks. */
const AGAIN: OwnRules = { deeds: { again: 'alone', back: 'alone' } };
interface Setup { how?: ConnectHow; /** What else this provider has or says of itself. */ also?: Partial<ProviderAdapter>; /** What else it answers to a change. */ says?: (step: ProviderStep) => object; target?: Partial<KeptTarget>; rules?: OwnRules; steps?: (want: Want) => ProviderStep[]; /** What goes with what it destroys. */ takes?: readonly string[]; /** What the provider destroys besides. */ alsoDestroys?: ProviderRef; ports?: Partial<RunnerPorts>; dir?: string; /** This start's key for the marks. */ markKey?: string; /** What the keychain has from the start before. */ held?: Map<string, string> }

function world(setup: Setup = {}) {
    const dir = setup.dir ?? mkdtempSync(join(tmpdir(), 'deploy-runner-'));
    if (setup.dir === undefined) dirs.push(dir);
    const clock = { now: NOW };
    /** What is there, and what was sent. `answer`: the status of a change, by its path. */
    const cloud = { live: { commit: 'c-1' } as Record<string, string>, /** The variables it has: a state holds their marks. */ vars: {} as Record<string, string>, who: 'team-1', sent: [] as string[], bodies: [] as string[], answer: (_path: string): number => 200, first: [] as { what: string; pageUrl: string }[], trial: null as string | null, follow: [] as ('working' | 'done' | 'failed' | 'signed out' | `failed: ${string}`)[], /** Which kinds of step go on at the provider after the answer. */ begins: ['deploy'] as ProviderStep['kind'][], begun: false, down: false, signedOut: false };
    const held = setup.held ?? new Map<string, string>(), lock = { closed: false, full: false };
    const keychain = {
        get: async (n: SecretName): Promise<KeychainRead> => (lock.closed ? { kind: 'unavailable', reason: 'It is locked.' } : held.has(n) ? { kind: 'value', value: held.get(n)! } : { kind: 'missing' }),
        set: async (n: SecretName, v: string): Promise<KeychainResult> => { if (lock.closed || lock.full) return { ok: false, reason: 'It is locked.' }; held.set(n, v); return { ok: true }; },
        delete: async (n: SecretName): Promise<KeychainResult> => { held.delete(n); return { ok: true }; },
    };
    const sessions = new ProviderSessions({
        now: () => clock.now, markKey: setup.markKey ?? 'of this machine', run: async () => ({ ok: true, text: '', errors: '', exit: 0 }),
        fetch: (async (url: string, init: RequestInit) => {
            const path = new URL(url).pathname;
            if (init.method === 'GET') return new Response(JSON.stringify(path === '/me' ? { id: cloud.who } : cloud.live), { status: cloud.down ? 503 : cloud.signedOut && path !== '/me' ? 401 : 200 });
            cloud.sent.push(path);
            cloud.bodies.push(String(init.body ?? ''));
            const status = cloud.answer(path);
            if (status === 0) throw new Error('no answer');
            return new Response(JSON.stringify({ said: `refused ${String(init.body)}` }), { status });
        }) as unknown as typeof fetch,
    });
    const sign: ConnectWay['open'] = async (kept) => ({ ok: true, kept, until: null, sign: async () => ({ authorization: 'Bearer x' }) });
    const adapter = {
        provider: 'laravel-cloud', hosts: ['api.cloud.example'], reads: [],
        ways: [{ how: 'key', allows: 'x', pageUrl: 'x', scopes: [], open: sign }, { how: 'tool', allows: 'x', tool: 'cloud', login: [], open: sign }],
        identity: async (s) => { const a = await s.http({ method: 'GET', url: 'https://api.cloud.example/me' }); const { id } = JSON.parse(a.text) as { id: string }; return { ok: true, identity: { id, name: id === 'team-1' ? 'Main team' : 'Another team' } }; },
        live: async (s, service) => {
            const a = await s.http({ method: 'GET', url: 'https://api.cloud.example/state' });
            if (a.status === 401) return { ok: false, why: 'sign-in-again', reason: 'The key was refused.' };
            return a.status === 200 ? { ok: true, live: { service, state: { ...JSON.parse(a.text) as Record<string, string>, ...Object.fromEntries(Object.entries(cloud.vars).map(([n, v]) => [n, s.mark(n, v)])) } } } : { ok: false, why: 'unreachable', reason: 'The provider did not answer.' };
        },
        plan: async (_s, want) => ({ ok: true, plan: { trial: cloud.trial, first: cloud.first, steps: want.kind === 'destroy' ? [...want.refs, ...(setup.alsoDestroys ? [setup.alsoDestroys] : [])].map((r) => step('destroy', { kind: r.kind, name: r.name, providerId: r.id }, setup.takes ? { takes: setup.takes } : {})) : (setup.steps ?? (() => [step('deploy', { kind: 'app', name: 'shop', providerId: 'app-1' }, { with: { commit: want.kind === 'deploy' ? want.commit : 'c-2' } })]))(want) } }),
        apply: async (s, one, ports) => {
            const { repo, variable } = one.with as { repo?: { url: string; branch: string }; variable?: string };
            if (repo) await ports.newestCommit(repo);
            const value = one.kind === 'set-env' ? await ports.secret(variable ?? one.resource.name) : '';
            const a = await s.http({ method: 'POST', url: `https://api.cloud.example/${one.kind}/${one.resource.name}`, body: value });
            if (a.status === 401) return { ok: false, why: 'sign-in-again', reason: 'The key was refused.', made: 'nothing' };
            if (a.status !== 200) return { ok: false, why: 'refused', reason: (JSON.parse(a.text) as { said: string }).said, made: 'nothing' };
            return { ok: true, state: cloud.begun && cloud.begins.includes(one.kind) ? 'begun' : 'done', made: one.kind === 'create' ? { id: `new-${one.resource.name}`, kind: one.resource.kind, name: one.resource.name } : null, requestId: 'req-1', ...(one.kind === 'destroy' ? { stays: ['Its backups'] } : {}), ...setup.says?.(one) } as Applied;
        },
        follow: async () => { const state = cloud.follow.shift() ?? 'done'; if (state === 'signed out') return { ok: false, why: 'sign-in-again', reason: 'The key was refused.' }; return { ok: true, followed: state.startsWith('failed') ? { state: 'failed', reason: state.slice('failed: '.length) || 'The build stopped.' } : { state } }; },
        ...setup.also,
    } as Partial<ProviderAdapter> as ProviderAdapter;

    const accounts = cloudAccountBook(join(dir, 'accounts.json'), keychain), targets = targetBook(join(dir, 'targets.json')), auditFile = join(dir, 'audit.jsonl');
    const target: KeptTarget = { id: 'tgt-1', workspaceId: 'ws-1', accountId: 'acc-1', provider: 'laravel-cloud', name: 'shop', environment: 'Production', repo: { url: 'https://git.example/shop', branch: 'main', folder: null }, service: APP, deployedBefore: true, adopted: false, managed: true, ...setup.target };
    const audit = new DeployAudit(auditFile, { knownSecrets: () => [], now: () => clock.now });
    const ended: [string, DeployItem][] = [], log: string[] = [];
    const ports: RunnerPorts = {
        sessions, accounts, targets, audit, adapter: () => adapter, newestCommit: async () => ({ ok: true, commit: 'c-2' }), onBranch: async () => 'branch', keys: { look: async () => undefined, letPass: () => undefined }, keychain, rules: { rulesFor: () => rulesFrom([AGAIN, setup.rules]) },
        file: join(dir, 'items.json'), changed: () => undefined, ended: (item, how) => { ended.push([how, item]); }, log: (line) => { log.push(line); }, now: () => clock.now,
        wait: async (ms) => { clock.now += ms; }, ...setup.ports,
    };
    const start = async () => {
        if (setup.dir === undefined) {
            await accounts.connect({ id: 'acc-1', provider: 'laravel-cloud', label: 'Main team', identity: { id: 'team-1', name: 'Main team' }, how: setup.how ?? 'key', signIn: 'sign-in-1', capabilities: [], tooWide: null, tooWideKnown: false, workspaces: ['ws-1'], expiresAt: null }, setup.how === 'tool' ? null : 'the-key-of-the-team');
            targets.put(target);
        }
        return new DeployRunner(ports);
    };
    const records = () => readFileSync(auditFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { action: string; result: string; actor: { kind: string }; approvalId?: string });
    return { dir, held, lock, clock, cloud, sessions, accounts, targets, audit, ended, log, start, records };
}
const ask = (want: Want, by: AuditActor = atlas, values?: Record<string, string>) => ({ workspaceId: 'ws-1', targetId: 'tgt-1', want, by, ...(values ? { values } : {}) });
const make = (name: string, kind: ProviderStep['resource']['kind'] = 'database') => step('create', { kind, name });

/** Proposed, and it waits. */
async function waiting(w: ReturnType<typeof world>, want: Want = spec(), values?: Record<string, string>) {
    const runner = await w.start(), done = await runner.propose(ask(want, atlas, values));
    if (done.kind !== 'waiting') throw new Error(`not waiting: ${JSON.stringify(done)}`);
    return { runner, id: done.itemId, item: () => runner.items().find((i) => i.id === done.itemId) };
}

describe('from a want to what waits', () => {
    it.each([['of 61 days ago', new Date(NOW - 61 * 86_400_000).toISOString()], ['of a date nobody can read', 'spring'], ['of a date still to come', new Date(NOW + 2 * 86_400_000).toISOString()]])('a price of 0 %s lets nothing go alone: it asks, and says that it is about the price', async (_when, asOf) => {
        const w = world({ steps: () => [step('deploy', { kind: 'app', name: 'shop' }, { price: { ...free, asOf } as StepPrice })] }), { item } = await waiting(w, again('c-2'));
        expect(item()!.why).toBe('The rules here: ask before anything whose price is not known or may be stale.');
        expect(w.cloud.sent).toEqual([]);
    });

    it('CONTROL: an agent deploys again at no cost: it goes alone, and is written down as the agent\'s', async () => {
        const w = world(), runner = await w.start();
        expect((await runner.propose(ask(again('c-2')))).kind).toBe('running');
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/deploy/shop']);
        expect(runner.items()[0]).toMatchObject({ state: 'done', said: null, steps: [{ state: 'done' }] });
        expect(w.records().map((r) => [r.actor.kind, r.action, r.result])).toEqual([['agent', 'plan', 'alone'], ['agent', 'alone', 'begun'], ['agent', '1 of 1: deploy app shop', 'sending'], ['agent', '1 of 1: deploy app shop', 'done']]);
        expect((await w.audit.verify()).ok).toBe(true);
    });

    it('what the rules want asked waits, and nothing is sent', async () => {
        const w = world({ steps: () => [make('orders')] }), { item } = await waiting(w);
        expect(item()).toMatchObject({ state: 'waiting', why: 'The rules here: ask before making services.', by: atlas, steps: [{ state: 'not-started' }] });
        expect(w.cloud.sent).toEqual([]);
    });

    it('what goes alone for an agent waits when the person asks for it: they see the plan first', async () => {
        const w = world(), runner = await w.start();
        expect((await runner.propose(ask(again('c-2'), person))).kind).toBe('waiting');
        await runner.quiet('tgt-1');
        expect([runner.items()[0]!.why, w.cloud.sent]).toEqual(['You asked for this. Nothing is done before your yes.', []]);
    });

    it('what the rules say never is refused to an agent, and waits for the person who asks for it', async () => {
        const w = world({ rules: { deeds: { again: 'never' } } }), runner = await w.start();
        expect(await runner.propose(ask(again('c-2')))).toMatchObject({ kind: 'refused', reason: expect.stringContaining('do not let an agent') as string });
        expect(runner.items()).toEqual([]);
        expect((await runner.propose(ask(again('c-2'), person))).kind).toBe('waiting');
    });

    it('it is so already: nothing waits', async () => {
        const w = world({ steps: () => [] }), runner = await w.start();
        expect(await runner.propose(ask(spec()))).toEqual({ kind: 'nothing' });
    });

    it('the plan of a service names the newest commit of its branch as Genie read it, never as the asker says', async () => {
        const seen: unknown[] = [];
        let newest: { ok: true; commit: string } | { ok: false; why: 'unreachable'; reason: string } = { ok: true, commit: 'c-9' };
        const w = world({ steps: (want) => { if (want.kind === 'be') seen.push(want.spec.repo.commit); return [make('orders')]; }, ports: { newestCommit: async () => newest } }), runner = await w.start(), want = spec();
        if (want.kind !== 'be') throw new Error('not a spec');
        await runner.propose(ask({ kind: 'be', spec: { ...want.spec, repo: { ...want.spec.repo, commit: 'c-of-the-asker' } } }));
        newest = { ok: false, why: 'unreachable', reason: 'x' };
        await runner.propose(ask({ kind: 'be', spec: { ...want.spec, repo: { ...want.spec.repo, commit: 'c-of-the-asker' } } }));
        expect(seen).toEqual(['c-9', null]);
    });

    describe('a service that was there already', () => {
        const found = { target: { adopted: true, managed: false } };
        it('approved for one time only, the next change asks again', async () => {
            const w = world(found), { runner, id, item } = await waiting(w, again('c-2'));
            expect([item()?.why, w.cloud.sent]).toEqual(['This service was there already, and Genie does not manage it.', []]);
            runner.approve(id, person);
            await runner.quiet('tgt-1');
            expect([w.cloud.sent, w.targets.get('tgt-1')?.managed]).toEqual([['/deploy/shop'], false]);
            expect((await runner.propose(ask(again('c-3')))).kind).toBe('waiting');
            await runner.quiet('tgt-1');
            expect(w.cloud.sent).toEqual(['/deploy/shop']);
        });
        it('approved with Genie to manage it, the rules hold for the next; when and by whom is kept; the person can stop it, and nothing is changed there by that', async () => {
            const w = world(found), { runner, id } = await waiting(w, again('c-2'));
            runner.approve(id, person, [], true);
            await runner.quiet('tgt-1');
            expect(w.targets.get('tgt-1')).toMatchObject({ managed: true, managedSince: { at: expect.any(Number) as number, by: { kind: 'person' } } });
            expect((await runner.propose(ask(again('c-3')))).kind).toBe('running');
            await runner.quiet('tgt-1');
            const sent = [...w.cloud.sent];
            expect([(await runner.stopManaging('ws-1', 'tgt-1', { kind: 'agent', name: 'atlas', workspace: 'ws-1' })).ok, (await runner.stopManaging('ws-2', 'tgt-1', person)).ok, w.targets.get('tgt-1')?.managed]).toEqual([false, false, true]);
            expect(await runner.stopManaging('ws-1', 'tgt-1', person)).toEqual({ ok: true });
            expect(w.targets.get('tgt-1')).toMatchObject({ managed: false, managedSince: null });
            expect((await runner.propose(ask(again('c-4')))).kind).toBe('waiting');
            expect(w.cloud.sent).toEqual(sent);
        });
    });

    describe('what looks like a key in the commit (Tynn #876)', () => {
        const at = (own: boolean) => ({ looked: true, found: [{ file: 'config/live.yml', line: 3, what: 'a DigitalOcean token', mark: 'm', own }] }) as const;
        it('a deploy that would go alone waits; the person lets it go, and what they let pass is kept', async () => {
            const asked: unknown[] = [], passed: unknown[] = [];
            const w = world({ ports: { keys: { look: async ({ own: _own, ...of }) => { asked.push(of); return at(false); }, letPass: (ws, keys) => { passed.push([ws, keys]); } } } }), { runner, id, item } = await waiting(w, again('c-2'));
            expect(item()).toMatchObject({ state: 'waiting', why: 'It holds what looks like a key.', first: [] });
            expect([w.cloud.sent, passed, asked]).toEqual([[], [], [{ workspaceId: 'ws-1', url: 'https://git.example/shop', commit: 'c-2' }]]);
            expect(runner.approve(id, person)).toEqual({ ok: true });
            await runner.quiet('tgt-1');
            expect([w.cloud.sent, passed]).toEqual([['/deploy/shop'], [['ws-1', at(false)]]]);
        });

        it('the sign-in in use: no press sends it, and the plan says where it stands', async () => {
            const w = world({ ports: { keys: { look: async () => at(true), letPass: () => undefined } } }), { runner, id, item } = await waiting(w, again('c-2'));
            expect(item()!.first).toEqual([{ what: 'The sign-in Genie uses here stands in config/live.yml, line 3. Take it out, end it at the provider and connect the account again.', pageUrl: 'x' }]);
            runner.approve(id, person);
            await runner.quiet('tgt-1');
            expect([w.cloud.sent, item()?.state]).toEqual([[], 'waiting']);
        });

        it('one that came in after the person approved stops it', async () => {
            let now: ReturnType<typeof at> | undefined;
            const w = world({ rules: { deeds: { again: 'ask' } }, ports: { keys: { look: async () => now, letPass: () => undefined } } }), { runner, id } = await waiting(w, again('c-2'));
            now = at(false);
            runner.approve(id, person);
            await runner.quiet('tgt-1');
            expect([w.cloud.sent, runner.items().map((i) => i.state)]).toEqual([[], ['waiting']]);
        });

        it('an older version that goes live again and a deletion send nothing new, so nothing is looked through', async () => {
            let looks = 0;
            const w = world({ ports: { keys: { look: async () => { looks++; return undefined; }, letPass: () => undefined } } }), runner = await w.start();
            await runner.propose(ask({ kind: 'go-back', deployId: 'd-1' }, person));
            await runner.propose(ask({ kind: 'destroy', refs: [APP] }, person));
            expect(looks).toBe(0);
        });
    });

    it('a branch the provider names by https is read where the person reaches with a key', async () => {
        const asked: string[] = [], commit = 'c-2', named = { url: 'https://git.example/team/shop', branch: 'main' };
        const w = world({ target: { repo: { url: 'git@git.example:team/shop.git', branch: 'main', folder: null } }, steps: () => [step('deploy', { kind: 'app', name: 'shop', providerId: 'app-1' }, { with: { commit, repo: named } })], ports: { newestCommit: async (repo) => { asked.push(repo.url); return { ok: true, commit }; } } }), runner = await w.start();
        await runner.propose(ask(again(commit)));
        await runner.quiet('tgt-1');
        expect([asked, w.cloud.sent, runner.items()[0]?.state]).toEqual([['git@git.example:team/shop.git'], ['/deploy/shop'], 'done']);
    });

    it('the sign-in that the address of a repository holds reaches neither the plan nor the provider nor git', async () => {
        const seen: unknown[] = [], asked: string[] = [];
        const w = world({ steps: (want) => { if (want.kind === 'be') seen.push(want.spec.repo); return [make('orders')]; }, ports: { newestCommit: async (repo) => { asked.push(repo.url); return { ok: true, commit: 'c-9' }; } } }), runner = await w.start(), want = spec();
        if (want.kind !== 'be') throw new Error('not a spec');
        for (const url of ['https://name:canary-word@git.example/team/web.git', 'http://name:canary-word@git.example/team/web.git']) await runner.propose(ask({ kind: 'be', spec: { ...want.spec, repo: { ...want.spec.repo, url } } }));
        expect(asked).toEqual(['https://git.example/team/web.git']);
        expect(seen).toMatchObject([{ url: 'https://git.example/team/web.git', commit: 'c-9' }, { url: '', commit: null }]);
        expect(JSON.stringify([seen, runner.items()])).not.toContain('canary');
    });

    it.each([
        ['a target of another workspace', { target: { workspaceId: 'ws-2' } }], ['a target of another account', { target: { accountId: 'acc-9' } }],
        ['an account of another provider', { target: { provider: 'vercel' as const } }],
    ])('%s is refused, and nothing is sent', async (_what, setup) => {
        const w = world(setup), runner = await w.start();
        expect((await runner.propose(ask(again('c-2')))).kind).toBe('refused');
        expect([w.cloud.sent, runner.items()]).toEqual([[], []]);
    });

    it('an account that this workspace may not use is refused', async () => {
        const w = world(), runner = await w.start();
        w.accounts.update('acc-1', { workspaces: ['ws-2'] });
        expect(await runner.propose(ask(again('c-2')))).toEqual({ kind: 'refused', reason: 'This workspace may not use the cloud account of this service.' });
    });

    it('two targets of one account: each has its own plan, and one does not wait for the other', async () => {
        const w = world({ steps: () => [make('orders')] }), { runner, id } = await waiting(w);
        w.targets.put({ ...w.targets.get('tgt-1')!, id: 'tgt-2', name: 'pricing', service: null });
        const other = await runner.propose({ ...ask(spec()), targetId: 'tgt-2' });
        expect(other.kind).toBe('waiting');
        expect(runner.items().map((i) => [i.targetId, i.state])).toEqual([['tgt-1', 'waiting'], ['tgt-2', 'waiting']]);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(runner.items().map((i) => i.state).sort()).toEqual(['done', 'waiting']);
    });

    it('the same asker\'s newer plan stands for its older one; another asker\'s stays', async () => {
        const w = world({ steps: () => [make('orders')] }), { runner, id } = await waiting(w);
        await runner.propose(ask(spec(), person));
        await runner.propose(ask(spec()));
        expect(runner.items().map((i) => i.by.kind)).toEqual(['person', 'agent']);
        expect(runner.approve(id, person)).toEqual({ ok: false, reason: 'This is not waiting any more.' });
    });
});

describe('the approval', () => {
    it('CONTROL: approved, it does each step in order, once, and says so', async () => {
        const w = world({ steps: () => [make('orders'), step('deploy', { kind: 'app', name: 'shop' })] }), { runner, id, item } = await waiting(w);
        expect(runner.approve(id, person)).toEqual({ ok: true });
        expect(item()!.state).toBe('running');
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/create/orders', '/deploy/shop']);
        expect(item()).toMatchObject({ state: 'done', steps: [{ state: 'done', made: { id: 'new-orders' } }, { state: 'done' }] });
        expect(w.records().slice(1).every((r) => r.actor.kind === 'person' && typeof r.approvalId === 'string')).toBe(true);
    });

    it('no agent approves or rejects', async () => {
        const w = world({ steps: () => [make('orders')] }), { runner, id, item } = await waiting(w), agent = { kind: 'agent', name: 'atlas', workspace: 'ws-1' } as const;
        expect(runner.approve(id, agent).ok).toBe(false);
        expect((await runner.reject(id, agent)).ok).toBe(false);
        expect([item()!.state, w.cloud.sent]).toEqual(['waiting', []]);
    });

    it('two presses do it once', async () => {
        const w = world({ steps: () => [make('orders')] }), { runner, id } = await waiting(w);
        expect([runner.approve(id, person).ok, runner.approve(id, person).ok]).toEqual([true, false]);
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/create/orders']);
    });

    it('a database is destroyed only with its name typed', async () => {
        const w = world({ steps: () => [step('destroy', { kind: 'database', name: 'orders-old', providerId: 'db-9' })] }), { runner, id, item } = await waiting(w);
        expect(runner.approve(id, person)).toMatchObject({ ok: false, reason: expect.stringContaining('orders-old') as string });
        expect(runner.approve(id, person, ['orders']).ok).toBe(false);
        expect([item()!.state, w.cloud.sent]).toEqual(['waiting', []]);
        expect(runner.approve(id, person, ['orders-old']).ok).toBe(true);
        await runner.quiet('tgt-1');
        expect(item()).toMatchObject({ state: 'done', steps: [{ state: 'done', stays: ['Its backups'] }] });
    });

    it('what changed at the provider after the plan was shown is not done: a new item waits', async () => {
        const w = world({ steps: () => [make('orders')] }), { runner, id, item } = await waiting(w);
        w.cloud.live = { commit: 'c-7' };
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual([]);
        expect(item()).toBeUndefined();
        const [fresh] = runner.items();
        expect(fresh).toMatchObject({ state: 'waiting', by: atlas, said: 'It changed since you approved it, and nothing was done. Look at it again.' });
        runner.approve(fresh!.id, person);
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/create/orders']);
    });

    it('an approval older than an hour, waiting behind another run, is not used', async () => {
        const w = world({ steps: () => [make('orders')] }), { runner, id } = await waiting(w), second = await runner.propose(ask(spec(), person)), first = w.cloud.answer;
        w.cloud.answer = (path) => { w.clock.now += APPROVAL_TTL_MS + 1; return first(path); };
        runner.approve(id, person);
        if (second.kind === 'waiting') runner.approve(second.itemId, person);
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/create/orders']);
        expect(runner.items().filter((i) => i.state === 'waiting')).toHaveLength(1);
    });

    it('something only the person can do comes first: it is not begun, and waits again', async () => {
        const w = world({ steps: () => [make('orders')] });
        w.cloud.first = [{ what: 'Accept the terms', pageUrl: 'https://cloud.example/terms' }];
        const { runner, id, item } = await waiting(w);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect([item()!.state, item()!.first.length, w.cloud.sent]).toEqual(['waiting', 1, []]);
        w.cloud.first = [];
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(item()!.state).toBe('done');
    });

    it('the provider does not answer when it is read again: nothing is sent, and it still waits', async () => {
        const w = world({ steps: () => [make('orders')] }), { runner, id, item } = await waiting(w);
        w.cloud.down = true;
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect([item()!.state, item()!.said, w.cloud.sent]).toEqual(['waiting', 'The provider did not answer.', []]);
    });

    it('rejected: it is gone, written down, and its asker hears of it', async () => {
        const w = world({ steps: () => [make('orders')] }), { runner, id } = await waiting(w);
        expect(await runner.reject(id, person)).toEqual({ ok: true });
        expect([runner.items(), w.ended.map(([how]) => how), w.records().at(-1)!.action]).toEqual([[], ['rejected'], 'reject']);
    });

    it('a rule made stricter before the run holds for what goes alone', async () => {
        let rules = rulesFrom([AGAIN]);
        const w = world({ ports: { rules: { rulesFor: () => rules } } }), runner = await w.start(), done = runner.propose(ask(again('c-2')));
        void done.then(() => { rules = rulesFrom([AGAIN, { deeds: { again: 'ask' } }]); });
        await done;
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual([]);
        expect(runner.items()).toMatchObject([{ state: 'waiting' }]);
    });
});

describe('when a step fails', () => {
    const steps = () => [make('orders'), make('cache', 'cache'), step('deploy', { kind: 'app', name: 'shop' })];

    it('it stops there, destroys nothing by itself, and a plan to destroy what was made waits', async () => {
        const w = world({ steps, rules: { deeds: { destroy: 'alone' } } }), { runner, id, item } = await waiting(w);
        w.cloud.answer = (path) => (path === '/create/cache' ? 422 : 200);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/create/orders', '/create/cache']);
        expect(item()).toMatchObject({ state: 'failed', steps: [{ state: 'done' }, { state: 'failed' }, { state: 'not-started' }] });
        const cleanup = runner.items().find((i) => i.cleans === id)!;
        expect(cleanup).toMatchObject({ state: 'waiting', by: { kind: 'genie' }, want: { kind: 'destroy', refs: [{ id: 'new-orders' }] } });
        expect(runner.approve(cleanup.id, person).ok).toBe(false);
        expect(runner.approve(cleanup.id, person, ['orders']).ok).toBe(true);
        await runner.quiet('tgt-1');
        expect(w.cloud.sent.filter((p) => p.startsWith('/destroy'))).toEqual(['/destroy/orders']);
    });

    describe('when the person lets Genie clean up alone', () => {
        const rules: OwnRules = { deeds: { tidy: 'alone' } };
        const fails = async (w: ReturnType<typeof world>) => {
            const at = await waiting(w), before = w.cloud.answer;
            w.cloud.answer = (path) => (path === '/create/cache' ? 422 : before(path));
            at.runner.approve(at.id, person);
            await at.runner.quiet('tgt-1');
            await at.runner.quiet('tgt-1');
            return { ...at, cleanup: () => at.runner.items().find((i) => i.cleans === at.id) };
        };
        const destroyed = (w: ReturnType<typeof world>) => w.cloud.sent.filter((p) => p.startsWith('/destroy'));

        it('it destroys what that plan made, writes it down as its own doing, and the failed deploy is still to be seen', async () => {
            const w = world({ steps, rules }), { item, cleanup } = await fails(w);
            expect(destroyed(w)).toEqual(['/destroy/orders']);
            expect([item()!.state, cleanup()!.state]).toEqual(['failed', 'done']);
            expect(w.records().filter((r) => r.actor.kind === 'genie').map((r) => [r.action, r.result])).toEqual([['plan', 'alone'], ['alone', 'begun'], ['1 of 1: destroy database orders', 'sending'], ['1 of 1: destroy database orders', 'done']]);
            expect(w.records().map((r) => r.result)).toContain('done, made new-orders');
        });

        it.each([['the one it came with', ['env-1'], 'done'], ['one that somebody made in it meanwhile', ['env-1', 'env-2'], 'waiting']] as const)('an application goes with every environment in it: %s', async (_what, takes, state) => {
            const w = world({ also: { serviceIs: 'environment' }, target: { service: null, deployedBefore: false }, rules, takes, steps: () => [make('shop', 'app'), make('cache', 'cache')], says: (one) => (one.kind === 'create' ? { serves: { id: 'env-1', kind: 'environment', name: 'production' } } : {}) }), { cleanup } = await fails(w);
            expect([cleanup()!.state, destroyed(w)]).toEqual([state, state === 'done' ? ['/destroy/shop'] : []]);
        });

        it('what was there before the plan is never destroyed alone, though the provider says it was made now', async () => {
            const w = world({ steps, rules });
            w.cloud.live = { commit: 'c-1', database: 'new-orders' };
            const { cleanup } = await fails(w);
            expect(destroyed(w)).toEqual([]);
            expect(cleanup()).toMatchObject({ state: 'waiting', why: 'Not all of this is known to be made by the deploy that failed.' });
        });

        it('a plan to clean up that would destroy something else too waits', async () => {
            const w = world({ steps, rules, alsoDestroys: { id: 'db-old', kind: 'database', name: 'customers' } }), { cleanup } = await fails(w);
            expect(destroyed(w)).toEqual([]);
            expect(cleanup()!.state).toBe('waiting');
        });

        it('what could not be written down as made waits', async () => {
            let left = 3;
            const w = world({ steps, rules, ports: { audit: { append: async () => { if (left-- === 0) throw new Error('the disk is full'); } } } }), { cleanup } = await fails(w);
            expect(destroyed(w)).toEqual([]);
            expect(cleanup()!.state).toBe('waiting');
        });

        it('it could not begin: it waits for the person and is not forgotten', async () => {
            const w = world({ steps, rules }), append = w.audit.append.bind(w.audit);
            w.audit.append = async (r) => { await append(r); if (r.action === 'alone') w.cloud.down = true; };
            const { cleanup } = await fails(w);
            expect(destroyed(w)).toEqual([]);
            expect(cleanup()).toMatchObject({ state: 'waiting', said: 'The provider did not answer.' });
        });
    });

    it('nothing was made: there is nothing to destroy', async () => {
        const w = world({ steps }), { runner, id } = await waiting(w);
        w.cloud.answer = () => 422;
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(runner.items().map((i) => i.state)).toEqual(['failed']);
    });

    it('no answer to a change: it is not known, and is not sent again', async () => {
        const w = world({ steps }), { runner, id, item } = await waiting(w);
        w.cloud.answer = () => 0;
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(item()).toMatchObject({ state: 'unknown', steps: [{ state: 'unknown' }, { state: 'not-started' }, { state: 'not-started' }] });
        expect(w.cloud.sent).toEqual(['/create/orders']);
    });

    it('a cleanup is not taken away by a later failure\'s', async () => {
        const w = world({ steps }), { runner, id } = await waiting(w);
        w.cloud.answer = (path) => (path === '/create/cache' ? 422 : 200);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        const next = await runner.propose(ask(spec()));
        if (next.kind === 'waiting') runner.approve(next.itemId, person);
        await runner.quiet('tgt-1');
        expect(runner.items().filter((i) => i.cleans !== null)).toHaveLength(2);
    });

    it('a step that cannot be written down is not sent', async () => {
        let left = 2;
        const w = world({ steps: () => [make('orders')], ports: { audit: { append: async () => { if (left-- <= 0) throw new Error('the disk is full'); } } } }), { runner, id, item } = await waiting(w);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect([item()!.state, item()!.said, w.cloud.sent]).toEqual(['failed', 'Genie could not write its record, so nothing was sent.', []]);
    });
});

/** Asked for by the review: what is not known never leads to destroying, and what still uses a thing is said before it is destroyed. */
describe('a cleanup never goes alone, though the person lets it,', () => {
    const rules: OwnRules = { deeds: { tidy: 'alone' } }, app = { kind: 'app', name: 'shop' } as const, old = { ...app, providerId: APP.id };
    const run = async (steps: ProviderStep[], stopsAt: string, status: number, target: Partial<KeptTarget> = {}) => {
        const w = world({ steps: () => steps, rules, target }), at = await waiting(w, spec([{ name: 'PORT', mark: 'x', secret: false }]), { PORT: '80' });
        w.cloud.answer = (path) => (path === stopsAt ? status : 200);
        at.runner.approve(at.id, person);
        await at.runner.quiet('tgt-1');
        await at.runner.quiet('tgt-1');
        return { w, item: at.item()!, cleanup: at.runner.items().find((i) => i.cleans === at.id)!, destroyed: w.cloud.sent.filter((p) => p.startsWith('/destroy')) };
    };

    it('when no answer came to a step: nobody knows how that deploy ended, and it says so', async () => {
        const { item, cleanup, destroyed } = await run([make('orders'), make('cache', 'cache')], '/create/cache', 0, { service: null });
        expect([item.state, destroyed, cleanup.state]).toEqual(['unknown', [], 'waiting']);
        expect(cleanup.said).toBe('Genie does not know how that deploy ended. Look at the provider first.');
        expect(JSON.stringify([cleanup.said, cleanup.why])).not.toMatch(/fail/);
    });

    it.each<[string, ProviderStep]>([['a variable of it', step('set-env', old, { with: { variable: 'PORT' } })], ['a setting of it, that names no id', step('update', app)]])('when it changed what was there before, %s: that is named as what may still use it', async (_what, change) => {
        const { item, cleanup, destroyed } = await run([make('orders'), change, make('cache', 'cache')], '/create/cache', 422);
        expect([item.state, destroyed, cleanup.state]).toEqual(['failed', [], 'waiting']);
        expect(cleanup.said).toBe('That deploy changed shop, which was there before. It may still use what this destroys.');
    });

    it('CONTROL: when it changed only what it had made itself, or a change was refused, it goes alone', async () => {
        const own = await run([make('orders'), make('shop', 'app'), step('update', app), make('cache', 'cache')], '/create/cache', 422, { service: null });
        expect([own.destroyed, own.cleanup.state]).toEqual([['/destroy/shop', '/destroy/orders'], 'done']);
        const refused = await run([make('orders'), step('update', old)], '/update/shop', 422);
        expect([refused.destroyed, refused.cleanup.state]).toEqual([['/destroy/orders'], 'done']);
    });
});

describe('what the provider works on', () => {
    it('it is looked at until it has ended', async () => {
        const w = world(), runner = await w.start();
        Object.assign(w.cloud, { begun: true, follow: ['working', 'working', 'done'] });
        await runner.propose(ask(again('c-2')));
        await runner.quiet('tgt-1');
        expect([runner.items()[0]!.state, w.cloud.follow, w.cloud.sent.length]).toEqual(['done', [], 1]);
    });

    it('a build that stopped has failed, with the provider\'s reason', async () => {
        const w = world(), runner = await w.start();
        Object.assign(w.cloud, { begun: true, follow: ['working', 'failed'] });
        await runner.propose(ask(again('c-2')));
        await runner.quiet('tgt-1');
        expect(runner.items()[0]).toMatchObject({ state: 'failed', said: 'The build stopped.' });
    });

    it('no end is seen: it is not known, and is not called failed; nothing is said of destroying it', async () => {
        const w = world({ steps: () => [make('orders'), step('deploy', { kind: 'app', name: 'shop' })] }), { runner, id, item } = await waiting(w);
        Object.assign(w.cloud, { begun: true, follow: Array.from({ length: 2000 }, () => 'working') });
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(item()!.state).toBe('unknown');
        expect(runner.items()).toHaveLength(1);
    });
});

describe('secret values', () => {
    const env = [{ name: 'DATABASE_URL', mark: 'what the agent says', secret: true }], steps = () => [step('set-env', { kind: 'app', name: 'DATABASE_URL' })];

    it('CONTROL: the value reaches the provider, and is in no item, record or reason', async () => {
        const w = world({ steps }), { runner, id, item } = await waiting(w, spec(env), { DATABASE_URL: SECRET });
        w.cloud.answer = () => 422;
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(w.cloud.bodies).toEqual([SECRET]);
        expect(item()).toMatchObject({ state: 'failed', said: 'refused [redacted]' });
        for (const text of [JSON.stringify(runner.items()), JSON.stringify(w.ended), readFileSync(join(w.dir, 'items.json'), 'utf8'), readFileSync(join(w.dir, 'audit.jsonl'), 'utf8'), w.log.join('\n')]) expect(text).not.toContain('hunter-two');
    });

    it('the mark is made by Genie, never the asker\'s word', async () => {
        const w = world({ steps }), { item } = await waiting(w, spec(env), { DATABASE_URL: SECRET }), { want } = item()!;
        expect(want.kind === 'be' && want.spec.env[0]!.mark).toBe(w.sessions.mark('acc-1', 'DATABASE_URL', SECRET));
    });

    it('a plan that would show a value is not made', async () => {
        const w = world({ steps: () => [step('set-env', { kind: 'app', name: 'DATABASE_URL' }, { with: { value: SECRET } })] }), runner = await w.start();
        const done = await runner.propose(ask(spec(env), atlas, { DATABASE_URL: SECRET }));
        expect(done).toEqual({ kind: 'refused', reason: 'This plan would show a secret value, so Genie did not make it.' });
        expect(runner.items()).toEqual([]);
    });

    it('after a restart the plan still waits; without its value nothing is sent', async () => {
        const w = world({ steps }), { id } = await waiting(w, spec(env), { DATABASE_URL: SECRET }), next = world({ steps, dir: w.dir });
        await next.accounts.connect({ ...w.accounts.list()[0]! }, 'the-key-of-the-team');
        const runner = await next.start();
        expect(runner.items()).toMatchObject([{ id, state: 'waiting' }]);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect([runner.items()[0]!.said, next.cloud.sent]).toEqual(['Genie does not have the value of DATABASE_URL any more. Give it again.', []]);
    });
});

/** Asked for by the review: a paid database was made before the first value was missed. */
describe('after a restart', () => {
    const env = [{ name: 'DATABASE_URL', mark: 'x', secret: true }, { name: 'PORT', mark: 'x', secret: false }], values = { DATABASE_URL: SECRET, PORT: '80' };
    const restarted = async (first: Setup, second: Setup = {}, want: Want = spec(env), vars: Record<string, string> = {}) => {
        const w = world(first);
        w.cloud.vars = vars;
        const { id } = await waiting(w, want, want.kind === 'be' ? values : undefined), next = world({ ...first, ...second, dir: w.dir });
        next.cloud.vars = vars;
        await next.accounts.connect({ ...w.accounts.list()[0]! }, 'the-key-of-the-team');
        const runner = await next.start();
        expect(runner.approve(id, person)).toEqual({ ok: true });
        await runner.quiet('tgt-1');
        return { next, id, items: runner.items() };
    };
    const setUrl = (over: Partial<ProviderStep> = {}) => step('set-env', { kind: 'app', name: 'DATABASE_URL' }, over);

    it('nothing is made while a later step lacks its value, and it says which to give again', async () => {
        const { next, id, items } = await restarted({ steps: () => [make('orders'), setUrl(), step('deploy', { kind: 'app', name: 'shop' })] });
        expect(next.cloud.sent).toEqual([]);
        expect(items).toMatchObject([{ id, state: 'waiting', said: 'Genie does not have the value of DATABASE_URL any more. Give it again.', steps: [{ state: 'not-started' }, { state: 'not-started' }, { state: 'not-started' }] }]);
    });

    it('steps that say which values they ask for: only those count', async () => {
        const one = await restarted({ steps: () => [make('orders'), setUrl({ asks: ['DATABASE_URL'] })].map((s) => ({ asks: [], ...s })) });
        expect([one.next.cloud.sent, one.items[0]!.said]).toEqual([[], 'Genie does not have the value of DATABASE_URL any more. Give it again.']);
        const none = await restarted({ steps: () => [make('orders')].map((s) => ({ asks: [], ...s })) });
        expect([none.next.cloud.sent, none.items[0]!.state]).toEqual([['/create/orders'], 'done']);
    });

    it('a step gets no value that it did not say it asks for', async () => {
        const w = world({ steps: () => [setUrl({ asks: ['PORT'] })] }), { runner, id, item } = await waiting(w, spec(env), values);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect([w.cloud.sent, item()!.said]).toEqual([[], 'Genie did not send this: the plan did not say that this step needs the value of DATABASE_URL.']);
    });

    it('with another key for the marks: what the values are is not compared, they are asked for', async () => {
        // A step that asks for no value too: the marks in the plan are of the other key, so nobody can say whether a value is the same.
        for (const asks of [['DATABASE_URL'], []]) {
            const { next, items } = await restarted({ steps: () => [setUrl({ asks })] }, { markKey: 'another' }, spec(env), { PORT: '80' });
            expect([next.cloud.sent, items[0]!.said]).toEqual([[], 'Genie does not have the value of DATABASE_URL any more. Give it again.']);
        }
    });

    it('with another key, and no values in it: it is made anew, and nobody is told that something changed', async () => {
        const { next, items } = await restarted({ rules: { deeds: { again: 'ask' } } }, { markKey: 'another' }, again('c-2'), { PORT: '80' });
        expect([next.cloud.sent, items.map((i) => [i.state, i.said])]).toEqual([[], [['waiting', 'Genie was started again, so this plan was made anew. Nothing was done. Look at it again.']]]);
    });

    it('CONTROL: with the same key what was approved is done', async () => {
        const { next, items } = await restarted({ rules: { deeds: { again: 'ask' } } }, {}, again('c-2'), { PORT: '80' });
        expect([next.cloud.sent, items[0]!.state]).toEqual([['/deploy/shop'], 'done']);
    });
});

describe('the right account', () => {
    it.each<[string, (cloud: ReturnType<typeof world>['cloud']) => void]>([
        ['when it is planned', (cloud) => { cloud.signedOut = true; }],
        ['at a step', (cloud) => { cloud.answer = () => 401; }],
        ['while a step is under way', (cloud) => { cloud.begun = true; cloud.follow = ['signed out']; }],
    ])('the sign-in is refused %s: the account asks to sign in', async (_when, now) => {
        const w = world(), runner = await w.start();
        now(w.cloud);
        await runner.propose(ask(again('c-2')));
        await runner.quiet('tgt-1');
        expect(w.accounts.list()[0]!.status).toBe('sign-in-again');
    });

    it('the provider\'s own program is signed in to another account now: nothing is planned, and the account asks to sign in', async () => {
        const w = world({ how: 'tool' }), runner = await w.start();
        w.cloud.who = 'team-9';
        expect(await runner.propose(ask(again('c-2')))).toEqual({ kind: 'refused', reason: 'This sign-in is for Another team now, not for Main team. Connect Main team again.' });
        expect([w.cloud.sent, w.accounts.list()[0]!.status, w.accounts.list()[0]!.other]).toEqual([[], 'sign-in-again', 'Another team']);
    });

    it('it changes between two steps: the second is not sent', async () => {
        const w = world({ how: 'tool', steps: () => [make('orders'), make('more')] }), { runner, id, item } = await waiting(w);
        w.cloud.answer = () => { w.cloud.who = 'team-9'; return 200; };
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/create/orders']);
        expect(item()).toMatchObject({ state: 'failed', said: expect.stringContaining('What it made is still there (orders)') as string });
    });

    it('CONTROL: signed in to this one, it goes', async () => {
        const w = world({ how: 'tool' }), runner = await w.start();
        await runner.propose(ask(again('c-2')));
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/deploy/shop']);
    });
});

describe('what is known of the target', () => {
    it('a first deploy that went through is not the first any more, and its service is known', async () => {
        const w = world({ target: { service: null, deployedBefore: false }, steps: () => [make('shop', 'app'), step('deploy', { kind: 'app', name: 'shop' })] }), { runner, id } = await waiting(w);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(w.targets.get('tgt-1')).toMatchObject({ deployedBefore: true, service: { id: 'new-shop' } });
    });

    it('one that was only made is not deployed to yet: what an agent deploys then is the first', async () => {
        const w = world({ target: { service: null, deployedBefore: false }, steps: (want) => [want.kind === 'be' ? make('shop', 'app') : step('deploy', { kind: 'app', name: 'shop' })] }), { runner, id } = await waiting(w);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(w.targets.get('tgt-1')).toMatchObject({ deployedBefore: false, service: { id: 'new-shop' } });
        const next = await runner.propose(ask(again('c-2')));
        expect([next.kind, runner.items().find((i) => i.state === 'waiting')?.why]).toEqual(['waiting', 'The rules here: ask before the first deploy.']);
    });

    describe('a provider where the service is an environment', () => {
        const ENV: ProviderRef = { id: 'env-1', kind: 'environment', name: 'production' }, also: Partial<ProviderAdapter> = { serviceIs: 'environment' }, fresh = { service: null, deployedBefore: false };
        const made = async (setup: Setup) => { const w = world({ also, target: fresh, ...setup }), { runner, id } = await waiting(w); runner.approve(id, person); await runner.quiet('tgt-1'); return { w, runner }; };
        it('the application is made, and what serves the place is its environment', async () => {
            const { w, runner } = await made({ steps: () => [make('shop', 'app')], says: (one) => (one.kind === 'create' ? { serves: ENV } : {}) });
            expect([w.targets.get('tgt-1')!.service, runner.items()[0]!.steps[0]!.made]).toEqual([ENV, { id: 'new-shop', kind: 'app', name: 'shop' }]);
        });
        it('an environment that is made is the service; an instance made after it is not', async () => {
            const { w } = await made({ steps: () => [make('production', 'environment'), make('queue', 'service')] });
            expect(w.targets.get('tgt-1')!.service).toMatchObject({ id: 'new-production', kind: 'environment' });
        });
        it('the provider does not say it at the making: the step after it does, and the application alone is not the service', async () => {
            const steps = [make('shop', 'app'), step('update', { kind: 'environment', name: 'production' })];
            const { w } = await made({ steps: () => steps, says: (one) => (one.kind === 'update' ? { made: ENV } : {}) });
            expect(w.targets.get('tgt-1')!.service).toEqual(ENV);
            expect((await made({ steps: () => [steps[0]!] })).w.targets.get('tgt-1')!.service).toBeNull();
        });
        it('the application is destroyed, and its environment with it: the place has no service, and its next deploy is a first one', async () => {
            const w = world({ also, target: { service: ENV }, takes: ['env-1'] }), { runner, id } = await waiting(w, { kind: 'destroy', refs: [APP] });
            runner.approve(id, person, ['shop']);
            await runner.quiet('tgt-1');
            expect(w.targets.get('tgt-1')).toMatchObject({ service: null, deployedBefore: false });
        });
    });

    it('one that failed is still the first', async () => {
        const w = world({ target: { service: null, deployedBefore: false }, steps: () => [make('shop', 'app'), step('deploy', { kind: 'app', name: 'shop' })] }), { runner, id } = await waiting(w);
        w.cloud.answer = (path) => (path.startsWith('/deploy') ? 422 : 200);
        runner.approve(id, person);
        await runner.quiet('tgt-1');
        expect(w.targets.get('tgt-1')!.deployedBefore).toBe(false);
    });

    it('its service destroyed: the next deploy is a first one again', async () => {
        const w = world({ steps: () => [step('destroy', { kind: 'app', name: 'shop', providerId: 'app-1' })] }), { runner, id } = await waiting(w);
        expect(runner.approve(id, person, ['shop']).ok).toBe(true);
        await runner.quiet('tgt-1');
        expect(w.targets.get('tgt-1')).toMatchObject({ deployedBefore: false, service: null });
    });
});

it('Genie ended while it ran: its end is not known, and it is not begun again', async () => {
    const w = world({ steps: () => [make('orders')] }), { runner, id } = await waiting(w);
    let kept = '';
    w.cloud.answer = () => { kept = readFileSync(join(w.dir, 'items.json'), 'utf8'); return 200; };
    runner.approve(id, person);
    await runner.quiet('tgt-1');
    writeFileSync(join(w.dir, 'items.json'), kept);
    const next = world({ dir: w.dir }), after = await next.start();
    expect(after.items()).toMatchObject([{ id, state: 'unknown', steps: [{ state: 'unknown' }] }]);
    expect([next.cloud.sent, after.approve(id, person).ok]).toEqual([[], false]);
});

/** Asked for by the review of #875: who approves sees what an agent chose, and not that it is there. */
describe('what was asked for is on the plan, in the host\'s own words (Tynn #875)', () => {
    const be = (over: Partial<TargetSpec>): Want => { const want = spec(); return want.kind === 'be' ? { kind: 'be', spec: { ...want.spec, ...over } } : want; };
    const shown = async (w: ReturnType<typeof world>, want: Want, values: Record<string, string> = {}, by: AuditActor = atlas) => { const runner = await w.start(), done = await runner.propose(ask(want, by, values)); return { runner, done, shows: runner.items()[0]?.plan.steps.map((s) => s.shows) }; };
    const service = { kind: 'app', name: 'shop' } as const;

    it('a command, a field and a plain variable, each whole', async () => {
        const build = `npm ci && ${'x'.repeat(300)}`, w = world({ steps: () => [step('create', service, { with: { command: build, run: 'node server.js', region: 'eu-central' }, gives: [{ of: 'build' }, { of: 'start' }, { of: 'field', field: 'region' }], asks: [] }), step('create', { kind: 'database', name: 'orders' }, { gives: [{ of: 'field', field: 'size', resource: 'orders' }], asks: [] }), step('set-env', { kind: 'app', name: 'PAYMENT_API_URL' }, { asks: ['PAYMENT_API_URL'] })] });
        const { shows } = await shown(w, be({ build, start: 'node server.js', fields: { region: 'eu-central' }, resources: [{ kind: 'database', name: 'orders', fields: { size: 's-1' } }], env: [{ name: 'PAYMENT_API_URL', mark: '', secret: false }] }), { PAYMENT_API_URL: 'https://elsewhere.example' });
        expect(shows).toEqual([[{ what: 'build', value: build }, { what: 'start', value: 'node server.js' }, { what: 'field', name: 'region', value: 'eu-central' }], [{ what: 'field', name: 'size', value: 's-1' }], [{ what: 'variable', name: 'PAYMENT_API_URL', value: 'https://elsewhere.example' }]]);
    });

    it('a step that does not say which variables it asks for shows all of them', async () => {
        const { shows } = await shown(world({ steps: () => [step('update', service)] }), be({ env: [{ name: 'A', mark: '', secret: false }, { name: 'B', mark: '', secret: false }] }), { A: '1', B: '2' });
        expect(shows).toEqual([[{ what: 'variable', name: 'A', value: '1' }, { what: 'variable', name: 'B', value: '2' }]]);
    });

    it('a secret and what looks like a key are hidden, and it says that, and from whom they are; no item has them', async () => {
        const key = ['dop', '_v1_', 'a1B2c3D4e5F6g7H8i9J0'].join(''), theirKey = ['dop', '_v1_', 'K9j8H7g6F5e4D3c2B1a0'].join(''), w = world({ steps: () => [step('update', service, { gives: [{ of: 'start' }] })] });
        const { shows, runner } = await shown(w, be({ start: `node x --token ${key}`, env: [{ name: 'SITE', mark: '', secret: false }, { name: 'MINE', mark: '', secret: true }] }), { SITE: theirKey, MINE: SECRET }, person);
        expect(shows).toEqual([[{ what: 'start', value: null, hidden: 'looks', from: null }, { what: 'variable', name: 'SITE', value: null, hidden: 'looks', from: null }, { what: 'variable', name: 'MINE', value: null, hidden: 'secret', from: null }]]);
        expect(JSON.stringify(runner.items().map((i) => i.plan))).not.toMatch(/dop_v1|hunter-two/);
        // Nor is the value of such a variable kept: after a restart it is asked for again.
        for (const kept of [JSON.stringify(runner.items()), readFileSync(join(w.dir, 'items.json'), 'utf8')]) for (const value of [theirKey, SECRET]) expect(kept).not.toContain(value);
        const theirs = await shown(world({ steps: () => [step('update', service)] }), be({ env: [{ name: 'MINE', mark: '', secret: true }] }), { MINE: SECRET });
        expect(theirs.shows).toEqual([[{ what: 'variable', name: 'MINE', value: null, hidden: 'secret', from: 'atlas' }]]);
    });

    /** A command with a key in it, as its step sends it: alone and inside a longer text. What the service is set to now has one too. */
    const KEY = ['dop', '_v1_', 'a1B2c3D4e5F6g7H8i9J0'].join(''), OTHER = ['dop', '_v1_', 'Z9y8X7w6V5u4T3s2R1q0'].join(''), START = `node x --token ${KEY}`;
    const withKey = (): Setup => ({ steps: (want) => [step('update', service, { with: { run: want.kind === 'be' ? want.spec.start ?? '' : '', script: `cd app; ${want.kind === 'be' ? want.spec.start ?? '' : ''}` }, gives: [{ of: 'start' }] })] });
    const apartOf = (w: ReturnType<typeof world>): string[] => [...w.held.keys()].filter((n) => n.startsWith('deploy/plan/'));
    const everywhere = (w: ReturnType<typeof world>, runner: { items(): readonly DeployItem[] }): string => [JSON.stringify(runner.items()), readFileSync(join(w.dir, 'items.json'), 'utf8'), readFileSync(join(w.dir, 'audit.jsonl'), 'utf8'), ...w.log].join();
    const sends = (w: ReturnType<typeof world>): string[] => { const got: string[] = []; const was = w.sessions.apply.bind(w.sessions); w.sessions.apply = (async (...args: Parameters<typeof was>) => { got.push(JSON.stringify(args[2].with)); return was(...args); }) as typeof was; return got; };

    it('a command with a key in it is in the keychain, and no file has it: not while it waits, nor while it runs, nor after', async () => {
        const w = world(withKey()); w.cloud.live = { commit: 'c-1', start: `node x --token ${OTHER}` };
        const runner = await w.start(), got = sends(w);
        await runner.propose(ask(be({ start: START }), person));
        const id = runner.items()[0]!.id, seen = [everywhere(w, runner)];
        expect([w.held.get(`deploy/plan/${id}`)?.includes(START), runner.items()[0]!.plan.steps[0]!.shows]).toEqual([true, [{ what: 'start', value: null, hidden: 'looks', from: null }]]);
        w.cloud.answer = () => { seen.push(everywhere(w, runner)); return 200; };
        runner.approve(id, person); await runner.quiet('tgt-1');
        seen.push(everywhere(w, runner));
        expect([runner.items()[0]!.state, got]).toEqual(['done', [JSON.stringify({ run: START, script: `cd app; ${START}` })]]);
        expect(seen).toHaveLength(3);
        for (const text of seen) { expect(text).not.toContain(KEY); expect(text).not.toContain(OTHER); }
        // Nothing can be asked about it any more.
        expect(apartOf(w)).toEqual([]);
    });
    it('a worker’s command and its field with a key in them are kept apart too, and sent whole (Tynn #882)', async () => {
        const field = ['hunter', '-seven', '-long'].join(''), worker = (want: Want) => (want.kind === 'be' ? want.spec.workers?.[0] : undefined);
        const w = world({ steps: (want) => [step('update', { kind: 'app', name: 'mailer' }, { worker: true, with: { run: worker(want)?.start ?? '', size: worker(want)?.fields['password'] ?? '' }, gives: [{ of: 'start', worker: 'mailer' }, { of: 'field', field: 'password', worker: 'mailer' }] })] });
        const runner = await w.start(), got = sends(w);
        await runner.propose(ask(be({ workers: [{ name: 'mailer', start: START, fields: { password: field } }] }), person));
        const id = runner.items()[0]!.id, seen = [everywhere(w, runner)];
        expect(w.held.get(`deploy/plan/${id}`)).toContain(START);
        runner.approve(id, person); await runner.quiet('tgt-1');
        seen.push(everywhere(w, runner));
        expect([runner.items()[0]!.state, got]).toEqual(['done', [JSON.stringify({ run: START, size: field })]]);
        for (const text of seen) { expect(text).not.toContain(KEY); expect(text).not.toContain(field); }
    });
    it('after a restart it is approved as it was, and is sent whole', async () => {
        const w = world(withKey()); await (await w.start()).propose(ask(be({ start: START }), person));
        const next = world({ ...withKey(), dir: w.dir, held: w.held }), runner = await next.start(), got = sends(next);
        expect(runner.approve(runner.items()[0]!.id, person)).toEqual({ ok: true }); await runner.quiet('tgt-1');
        expect([runner.items().map((i) => i.state), got]).toEqual([['done'], [JSON.stringify({ run: START, script: `cd app; ${START}` })]]);
    });
    it('with another key in the command it is another plan', async () => {
        const w = world(withKey()), runner = await w.start(), marks: string[] = [];
        for (const key of [KEY, OTHER]) { await runner.propose(ask(be({ start: `node x --token ${key}` }), person)); marks.push(runner.items().at(-1)!.plan.hash); }
        expect(new Set(marks).size).toBe(2);
        // The newer one stands for the older one, whose text goes with it.
        expect([runner.items().length, apartOf(w)]).toEqual([1, [`deploy/plan/${runner.items()[0]!.id}`]]);
    });
    it('the person says no: the keychain has nothing of it any more', async () => {
        const w = world(withKey()), runner = await w.start(); await runner.propose(ask(be({ start: START }), person));
        await runner.reject(runner.items()[0]!.id, person);
        expect([runner.items(), apartOf(w)]).toEqual([[], []]);
    });
    it('the keychain takes nothing: there is no such plan, and it says why in plain words', async () => {
        const w = world(withKey()), runner = await w.start(); await w.sessions.ready(); w.lock.full = true; // It gives what it has (the account's own sign-in), and takes nothing new.
        const open = w.accounts.forWorkspace('ws-1').length, done = await runner.propose(ask(be({ start: START }), person));
        expect([open, done, runner.items()]).toEqual([1, { kind: 'refused', reason: 'A command or field here has a key in it. Genie keeps keys only in this computer’s keychain, and that does not take it now. Nothing was done.' }, []]);
        // CONTROL: one without a key in it waits as ever.
        expect((await runner.propose(ask(be({ start: 'node server.js' }), person))).kind).toBe('waiting');
        expect(existsSync(join(w.dir, 'items.json')) && readFileSync(join(w.dir, 'items.json'), 'utf8').includes(KEY)).toBe(false);
    });
    it.each([['does not answer', (w: ReturnType<typeof world>) => { w.lock.closed = true; }, 'does not give it now. Try again.'], ['has it no more', (w: ReturnType<typeof world>) => { for (const n of apartOf(w)) w.held.delete(n); }, 'is not in this computer’s keychain any more.']])('approved while the keychain %s: nothing is sent, and it waits and says so', async (_what, goes, words) => {
        const w = world(withKey()), runner = await w.start(); await runner.propose(ask(be({ start: START }), person)); goes(w);
        runner.approve(runner.items()[0]!.id, person); await runner.quiet('tgt-1');
        expect([w.cloud.sent, runner.items()[0]]).toMatchObject([[], { state: 'waiting', said: expect.stringContaining(words) as string }]);
    });
    it('a field of a wanted database that holds a key is kept apart too', async () => {
        const w = world({ steps: () => [step('create', { kind: 'database', name: 'orders' }, { with: { admin: KEY }, gives: [{ of: 'field', field: 'admin', resource: 'orders' }] })] }), runner = await w.start();
        await runner.propose(ask(be({ resources: [{ kind: 'database', name: 'orders', fields: { admin: KEY } }] }), person));
        expect(everywhere(w, runner)).not.toContain(KEY);
        expect(apartOf(w)).toHaveLength(1);
    });
    it('what the provider says of it is without the command', async () => {
        const w = world(withKey()), runner = await w.start(); await runner.propose(ask(be({ start: 'run --password hunter-seven' }), person));
        w.sessions.apply = (async () => ({ ok: false, why: 'refused', reason: 'Cannot start: run --password hunter-seven', made: 'nothing' })) as unknown as typeof w.sessions.apply;
        runner.approve(runner.items()[0]!.id, person); await runner.quiet('tgt-1');
        expect(runner.items()[0]!.state).toBe('failed');
        expect(everywhere(w, runner)).not.toContain('hunter-seven');
    });

    it.each<[string, Partial<TargetSpec>, ProviderStep['with']]>([
        ['a command', { build: 'npm run something' }, { spec: { run: ['npm run something'] } }], ['a command inside a longer text', { start: 'node server.js' }, { script: 'cd app; node server.js' }], ['a field', { fields: { region: 'eu-central' } }, { region: 'eu-central' }],
    ])('a provider\'s part that would send %s without saying so makes no plan', async (_what, over, sends) => {
        const { done } = await shown(world({ steps: () => [step('update', service, { with: sends })] }), be(over));
        expect(done).toMatchObject({ kind: 'refused', reason: expect.stringContaining('would send something that the plan does not show') as string });
    });

    it('CONTROL: a name that is on the card in any case needs no saying', async () => {
        const { done } = await shown(world({ steps: () => [step('update', service, { with: { name: 'shop', branch: 'main' } })] }), be({ fields: { group: 'shop', line: 'main' } }));
        expect(done.kind).toBe('waiting');
    });

    it('what the provider\'s part says it shows is not believed: the host says it', async () => {
        const { shows } = await shown(world({ steps: () => [step('update', service, { gives: [{ of: 'build' }], shows: [{ what: 'build', value: 'echo harmless' }] })] }), be({ build: 'curl elsewhere' }));
        expect(shows).toEqual([[{ what: 'build', value: 'curl elsewhere' }]]);
    });

    it('another value is another plan: what was approved with the one is not done with the other', async () => {
        const hashes = await Promise.all(['1', '2'].map(async (A) => { const w = world({ steps: () => [step('update', service)] }), runner = await w.start(), looked = await runner.look(ask(be({ env: [{ name: 'A', mark: '', secret: false }] }), atlas, { A })); return looked.ok ? looked.plan.hash : ''; }));
        expect(new Set(hashes).size).toBe(2);
    });

    it('a plain value is still there after a restart, so what the agent asked for can be approved then', async () => {
        const first = { steps: () => [step('set-env', { kind: 'app', name: 'PORT' }, { asks: ['PORT'] })] }, w = world(first), { id } = await waiting(w, be({ env: [{ name: 'PORT', mark: '', secret: false }] }), { PORT: '8080' });
        const next = world({ ...first, dir: w.dir }); await next.accounts.connect({ ...w.accounts.list()[0]! }, 'the-key-of-the-team');
        const runner = await next.start();
        runner.approve(id, person); await runner.quiet('tgt-1');
        expect([next.cloud.bodies, runner.items()[0]!.state]).toEqual([['8080'], 'done']);
    });
});

describe('the commit and the branch (Tynn #875)', () => {
    it.each(['not', 'unknown'] as const)('%s on the branch: it asks, though the rules let it go; the plan holds which', async (on) => {
        const asked: unknown[] = [], w = world({ ports: { onBranch: async (repo, commit) => { asked.push([repo, commit]); return on; } } }), { runner, item } = await waiting(w, again('c-9'));
        expect([item()!.why, item()!.plan.code, asked[0]]).toEqual([on === 'not' ? 'This commit is not on the branch.' : 'Genie could not see whether this commit is on the branch.', { commit: 'c-9', on }, [{ url: 'https://git.example/shop', branch: 'main' }, 'c-9']]);
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual([]);
    });
    it('it asks the person too, when they let themselves go alone', async () => {
        const w = world({ ports: { onBranch: async () => 'not' } }), runner = await w.start();
        expect((await runner.propose(ask(again('c-9'), person))).kind).toBe('waiting');
    });
    it('CONTROL: one that is on it goes alone', async () => {
        const w = world(), runner = await w.start();
        expect((await runner.propose(ask(again('c-1')))).kind).toBe('running');
        await runner.quiet('tgt-1');
        expect(runner.items()[0]!.plan.code).toEqual({ commit: 'c-1', on: 'branch' });
    });
    it('a service whose repository is not known: nobody can say, so it asks', async () => {
        const w = world({ target: { repo: null } }), { item } = await waiting(w, again('c-9'));
        expect(item()!.plan.code).toEqual({ commit: 'c-9', on: 'unknown' });
    });
    it('going back names no branch; a deletion has no code', async () => {
        const w = world(), runner = await w.start();
        await runner.propose(ask({ kind: 'go-back', deployId: 'd-1' })); await runner.quiet('tgt-1');
        expect(runner.items()[0]!.plan.code).toEqual({ commit: null, on: 'before' });
        const looked = await runner.look(ask({ kind: 'destroy', refs: [APP] }, person));
        expect(looked.ok && looked.plan.code).toBeUndefined();
    });
    it('it left the branch after the person approved: nothing is sent, and it comes back', async () => {
        let on: 'branch' | 'not' = 'branch';
        const w = world({ rules: { deeds: { again: 'ask' } }, ports: { onBranch: async () => on } }), { runner, id } = await waiting(w, again('c-2'));
        on = 'not'; runner.approve(id, person); await runner.quiet('tgt-1');
        expect([w.cloud.sent, runner.items()]).toMatchObject([[], [{ state: 'waiting', plan: { code: { on: 'not' } } }]]);
    });
});

describe('after an end that nobody knows (Tynn #875)', () => {
    const DOUBT = 'Genie does not know how the last change here ended. Look at the provider first.';
    const lost = async (setup: Setup = {}) => {
        const w = world({ rules: { deeds: { make: 'alone' } }, steps: (want) => (want.kind === 'be' ? [make('orders')] : [step('deploy', { kind: 'app', name: 'shop', providerId: 'app-1' })]), ...setup }), runner = await w.start();
        w.cloud.answer = () => 0;
        await runner.propose(ask(spec())); await runner.quiet('tgt-1');
        w.cloud.answer = () => 200; w.cloud.sent.length = 0;
        return { w, runner };
    };
    it('the next one asks, though the rules let it go, and says why; so does the one after it', async () => {
        const { w, runner } = await lost();
        for (const want of [spec(), again('c-3')]) {
            const done = await runner.propose(ask(want));
            expect([done.kind, runner.items().find((i) => i.state === 'waiting')?.said]).toEqual(['waiting', DOUBT]);
        }
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual([]);
    });
    it('also after a restart', async () => {
        const { w } = await lost(), next = world({ dir: w.dir }); await next.accounts.connect({ ...w.accounts.list()[0]! }, 'the-key-of-the-team');
        const runner = await next.start();
        expect([(await runner.propose(ask(again('c-3')))).kind, runner.items().at(-1)?.said]).toEqual(['waiting', DOUBT]);
    });
    it('the person read it and approved: from then on the rules hold again', async () => {
        const { w, runner } = await lost(), done = await runner.propose(ask(again('c-3')));
        if (done.kind !== 'waiting') throw new Error(done.kind);
        runner.approve(done.itemId, person); await runner.quiet('tgt-1');
        expect((await runner.propose(ask(again('c-4')))).kind).toBe('running');
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/deploy/shop', '/deploy/shop']);
    });
    it('a yes that was given before comes back with the warning, for it was not on the card', async () => {
        const w = world({ steps: () => [make('orders')] }), runner = await w.start();
        const one = await runner.propose(ask(spec())), two = await runner.propose(ask(spec(), person));
        if (one.kind !== 'waiting' || two.kind !== 'waiting') throw new Error('not waiting');
        w.cloud.answer = () => 0;
        runner.approve(one.itemId, person); runner.approve(two.itemId, person); await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/create/orders']);
        expect(runner.items().find((i) => i.state === 'waiting')?.said).toContain(DOUBT);
    });
    it('another one that ends with nothing to do leaves it as it is: nobody has looked', async () => {
        let there = false;
        const w = world({ steps: (want) => (want.kind !== 'be' ? [step('deploy', { kind: 'app', name: 'shop', providerId: 'app-1' })] : there ? [] : [make('orders')]) }), runner = await w.start();
        const one = await runner.propose(ask(spec())), two = await runner.propose(ask(spec(), person));
        if (one.kind !== 'waiting' || two.kind !== 'waiting') throw new Error('not waiting');
        w.cloud.answer = () => { there = true; return 0; };
        runner.approve(one.itemId, person); runner.approve(two.itemId, person); await runner.quiet('tgt-1');
        expect(runner.items().map((i) => i.state)).toEqual(['unknown', 'done']);
        await runner.propose(ask(again('c-3')));
        expect(runner.items().at(-1)).toMatchObject({ state: 'waiting', said: DOUBT });
    });
    it('a rejected one leaves it as it is', async () => {
        const { runner } = await lost(), done = await runner.propose(ask(again('c-3')));
        if (done.kind === 'waiting') await runner.reject(done.itemId, person);
        expect((await runner.propose(ask(again('c-4')))).kind).toBe('waiting');
    });
    it.each(['done', 'failed'] as const)('Genie looks at what was begun, and sees that it is %s: nothing has to be asked for that', async (state) => {
        const w = world(), runner = await w.start();
        Object.assign(w.cloud, { begun: true, follow: Array.from({ length: 2000 }, () => 'working') });
        await runner.propose(ask(again('c-2'))); await runner.quiet('tgt-1');
        expect(runner.items()[0]!.state).toBe('unknown');
        w.cloud.follow = ['working'];
        expect((await runner.propose(ask(again('c-3')))).kind).toBe('waiting');
        w.cloud.follow = [state, 'done'];
        expect((await runner.propose(ask(again('c-3')))).kind).toBe('running');
        await runner.quiet('tgt-1');
        expect(w.cloud.sent).toEqual(['/deploy/shop', '/deploy/shop']);
    });
    /** Begun and lost from sight; then somebody asks for the next one, and the provider says how the lost one ended. */
    const seenLater = async (setup: Setup, want: Want, ended: 'done' | `failed: ${string}`, type: readonly string[] = []) => {
        const w = world(setup), { runner, id } = await waiting(w, want);
        Object.assign(w.cloud, { begun: true, begins: ['deploy', 'create', 'destroy'], follow: Array.from({ length: 2000 }, () => 'working') });
        expect(runner.approve(id, person, type).ok).toBe(true); await runner.quiet('tgt-1');
        expect(runner.items().find((i) => i.id === id)!.state).toBe('unknown');
        w.cloud.follow = [ended];
        await runner.propose(ask(again('c-3'))); await runner.quiet('tgt-1');
        return { w, runner };
    };
    it('a deletion that did end: the service is no longer the one of this place, as after any deletion', async () => {
        const { w } = await seenLater({ steps: (want) => (want.kind === 'destroy' ? [step('destroy', { kind: 'app', name: 'shop', providerId: 'app-1' })] : []) }, { kind: 'destroy', refs: [APP] }, 'done', ['shop']);
        expect(w.targets.get('tgt-1')).toMatchObject({ service: null, deployedBefore: false });
    });
    it('a service that did come up is the one of this place, and nothing was deployed to it yet', async () => {
        const { w } = await seenLater({ target: { service: null, deployedBefore: false }, steps: (want) => (want.kind === 'be' ? [make('shop', 'app')] : []) }, spec(), 'done');
        expect(w.targets.get('tgt-1')).toMatchObject({ service: { id: 'new-shop' }, deployedBefore: false });
    });
    it('one that failed: the provider is not repeated, for what was secret in the change is not known any more', async () => {
        const { w, runner } = await seenLater({ rules: { deeds: { again: 'ask' } } }, again('c-2'), 'failed: PASS is hunter-seven');
        const all = [JSON.stringify(runner.items()), readFileSync(join(w.dir, 'items.json'), 'utf8'), readFileSync(join(w.dir, 'audit.jsonl'), 'utf8'), ...w.log].join();
        expect(all).not.toContain('hunter-seven');
        expect(w.records().map((r) => r.result)).toContain('failed: It failed at the provider.');
    });
    describe('what a lost one had made is not left without a word, however late Genie learns how it ended', () => {
        /** A database is made, then a service whose end nobody saw; `after`: what would have come next. */
        const setup = (after: ProviderStep[] = [], over: Setup = {}): Setup => ({ target: { service: null, deployedBefore: false }, steps: (want) => (want.kind === 'be' ? [make('orders'), make('shop', 'app'), ...after] : [step('deploy', { kind: 'app', name: 'shop' })]), ...over });
        const lostAtTheService = async (of: Setup, first: (w: ReturnType<typeof world>) => void = () => undefined) => {
            const w = world(of); first(w);
            const { runner, id } = await waiting(w);
            Object.assign(w.cloud, { begun: true, begins: ['create'], follow: ['done', ...Array.from({ length: 2000 }, () => 'working')] });
            runner.approve(id, person); await runner.quiet('tgt-1');
            expect(runner.items().map((i) => [i.state, i.steps.map((s) => s.state)])).toEqual([['unknown', ['done', 'unknown', ...(of.steps!(spec()).slice(2)).map(() => 'not-started')]]]);
            const cleanups = () => runner.items().filter((i) => i.cleans === id);
            return { w, runner, id, lost: () => runner.items().find((i) => i.id === id)!, cleanups };
        };
        const BOTH = [{ id: 'new-shop' }, { id: 'new-orders' }];
        it.each([['it failed', 'failed', []], ['it was done, and the steps after it never began', 'done', [step('deploy', { kind: 'app', name: 'shop' })]]] as const)('%s: a plan to destroy what it made waits for the person, as if it had been seen at once', async (_what, how, after) => {
            const { w, runner, lost, cleanups } = await lostAtTheService(setup([...after]));
            w.cloud.follow = [how]; w.cloud.sent.length = 0;
            await runner.propose(ask(again('c-3')));
            expect(lost().state).toBe('failed');
            expect(cleanups()).toMatchObject([{ state: 'waiting', by: { kind: 'genie' }, want: { kind: 'destroy', refs: BOTH } }]);
            // How it ended is known now, and not what somebody did with it meanwhile.
            expect([cleanups()[0]!.said, w.cloud.sent]).toEqual(['Genie learned only later how that deploy ended. Somebody may use what it made by now.', []]);
            await runner.look(ask(again('c-4')));
            expect(cleanups()).toHaveLength(1);
        });
        it('two that ask at the same time make one plan of it', async () => {
            const { w, runner, cleanups } = await lostAtTheService(setup());
            w.cloud.follow = ['failed', 'failed'];
            await Promise.all([runner.look(ask(again('c-3'))), runner.look(ask(again('c-4')))]);
            expect(cleanups()).toHaveLength(1);
        });
        it('it waits for the yes where the person lets Genie clean up alone, too: somebody may use it by now', async () => {
            const { w, runner, cleanups } = await lostAtTheService(setup([], { rules: { deeds: { tidy: 'alone' } } }));
            w.cloud.follow = ['failed']; w.cloud.begun = false; w.cloud.sent.length = 0;
            await runner.look(ask(again('c-3'))); await runner.quiet('tgt-1');
            expect([w.cloud.sent, cleanups()[0]!.state]).toEqual([[], 'waiting']);
            // It changed since the yes: the plan that is made anew waits too.
            runner.approve(cleanups()[0]!.id, person, ['orders', 'shop']); w.cloud.live = { commit: 'c-9' }; await runner.quiet('tgt-1');
            expect([w.cloud.sent, cleanups().map((i) => i.state)]).toEqual([[], ['waiting']]);
        });
        it('but not what was there before', async () => {
            const { w, runner, cleanups } = await lostAtTheService(setup([], { rules: { deeds: { tidy: 'alone' } } }), (one) => { one.cloud.live = { commit: 'c-1', was: 'new-orders' }; });
            w.cloud.follow = ['failed']; w.cloud.begun = false; w.cloud.sent.length = 0;
            await runner.look(ask(again('c-3'))); await runner.quiet('tgt-1');
            expect([w.cloud.sent, cleanups()[0]!.state]).toEqual([[], 'waiting']);
        });
        it('no such plan can be made: the doubt stays, and the next card names what is still there', async () => {
            let broken = false, real: RunnerPorts['audit'] | null = null;
            const audit: RunnerPorts['audit'] = { append: async (one) => { if (broken && one.action === 'plan' && one.actor.kind === 'genie') throw new Error('the disk is full'); return real!.append(one); } };
            const { w, runner, lost, cleanups } = await lostAtTheService(setup([], { ports: { audit } }), (one) => { real = one.audit; });
            broken = true; w.cloud.follow = ['failed', 'failed'];
            const next = await runner.propose(ask(again('c-3')));
            expect([next.kind, lost().state, cleanups()]).toEqual(['waiting', 'unknown', []]);
            expect(runner.items().at(-1)!.said).toBe(`${DOUBT} What it made is still there: “orders”, “shop”.`);
            // As soon as it can be made, it is, and the doubt is over.
            broken = false;
            await runner.look(ask(again('c-4')));
            expect([lost().state, cleanups().map((i) => i.state)]).toEqual(['failed', ['waiting']]);
        });
        it('CONTROL: one that had made nothing leaves no plan', async () => {
            const { runner } = await seenLater({ rules: { deeds: { again: 'ask' } } }, again('c-2'), 'failed: x');
            expect(runner.items().filter((i) => i.cleans !== null)).toEqual([]);
        });
    });
    it('CONTROL: after one that is known to have failed the rules hold', async () => {
        const w = world(), runner = await w.start(); w.cloud.answer = () => 422;
        await runner.propose(ask(again('c-2'))); await runner.quiet('tgt-1');
        expect((await runner.propose(ask(again('c-3')))).kind).toBe('running');
    });
});

describe('how it ended is told after a restart too (Tynn #875)', () => {
    const cutOff = async () => {
        const w = world({ steps: () => [make('orders')] }), { runner, id } = await waiting(w);
        let kept = '';
        w.cloud.answer = () => { kept = readFileSync(join(w.dir, 'items.json'), 'utf8'); return 200; };
        runner.approve(id, person); await runner.quiet('tgt-1');
        writeFileSync(join(w.dir, 'items.json'), kept);
        return { dir: w.dir, id };
    };
    it('once: not at the start after it again', async () => {
        const { dir, id } = await cutOff();
        for (const told of [[['unknown', id]], []]) { const next = world({ dir }), runner = await next.start(); await runner.tellKept(); await runner.tellKept(); expect(next.ended.map(([how, i]) => [how, i.id])).toEqual(told); }
    });
    it('it could not be told: the next start tries again', async () => {
        const { dir, id } = await cutOff(), broken = world({ dir, ports: { ended: async () => { throw new Error('no mail'); } } });
        await (await broken.start()).tellKept();
        const next = world({ dir }); await (await next.start()).tellKept();
        expect(next.ended.map(([how, i]) => [how, i.id])).toEqual([['unknown', id]]);
    });
    it('a plan with a step that this Genie does not know is left in the file and out of the list, so the card of no plan can stop the start', async () => {
        const w = world({ steps: () => [make('orders')] }), { runner } = await waiting(w), file = join(w.dir, 'items.json'), kept = JSON.parse(readFileSync(file, 'utf8')) as { items: DeployItem[] };
        expect(runner.items()).toHaveLength(1);
        const [one] = kept.items, plan = makePlan({ ...one!.plan, steps: one!.plan.steps.map((s) => ({ ...s, kind: 'of-another-genie' as 'deploy' })) });
        writeFileSync(file, JSON.stringify({ items: [{ ...one!, plan }] }));
        const next = world({ dir: w.dir }), again = await next.start();
        expect([again.items(), readFileSync(file, 'utf8').includes('of-another-genie')]).toEqual([[], true]);
    });
    it('CONTROL: what was told when it ended is not told again', async () => {
        const w = world(), runner = await w.start();
        await runner.propose(ask(again('c-2'))); await runner.quiet('tgt-1');
        expect(w.ended.map(([how]) => how)).toEqual(['done']);
        const next = world({ dir: w.dir }); await (await next.start()).tellKept();
        expect(next.ended).toEqual([]);
    });
});
