import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { accountWarnings, scopesOf, type Capability } from '../src/core/deploy-account.js';
import { cloudAccountBook } from '../src/main/deploy-accounts.js';
import { checkAccount, connectAccount, disconnectAccount, handleOf } from '../src/main/deploy-connect.js';
import type { Applied, ApplyPorts, ConnectWay, HttpRequest, ProviderAdapter, ProviderSession, ProviderStep, Reply } from '../src/main/deploy-provider.js';
import { ProviderSessions, refusalOf, type SessionPorts } from '../src/main/deploy-session.js';
import type { KeychainRead, KeychainResult, SecretName } from '../src/main/keychain.js';

/**
 * DEPLOYMENT: CONNECTING AN ACCOUNT, WHAT IT MAY DO, AND THE ONE WAY TO A PROVIDER (Tynn #872). The provider here is a stand-in with
 * DigitalOcean's names for its scopes; nothing is sent anywhere, and nothing here proves the provider itself.
 */
const KEY = `dop_v1_${'5eed'.repeat(16)}`, DAY = 86_400_000, NOW = Date.UTC(2026, 11, 30);
const NEEDS: Record<Capability, string[]> = { read: ['app:read'], costs: ['billing:read'], deploy: ['app:update'], provision: ['app:create', 'database:create'], destroy: ['app:delete'] };
const WIDE = 'This key opens the whole account.';
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

interface Asked { url: string; method: string; headers: Record<string, string>; body: string | null }
/** `answer`: what the provider says to each request, by its path. */
function world(answer: (asked: Asked) => Response | Promise<Response>, ways?: ConnectWay[], over: Partial<SessionPorts> = {}) {
    const asked: Asked[] = [], store = new Map<string, string>(), dir = mkdtempSync(join(tmpdir(), 'deploy-probe-')), file = join(dir, 'cloud-accounts.json');
    dirs.push(dir);
    const clock = { now: NOW };
    const keychain = {
        get: async (n: SecretName): Promise<KeychainRead> => (store.has(n) ? { kind: 'value', value: store.get(n)! } : { kind: 'missing' }),
        set: async (n: SecretName, v: string): Promise<KeychainResult> => { store.set(n, v); return { ok: true }; },
        delete: async (n: SecretName): Promise<KeychainResult> => { store.delete(n); return { ok: true }; },
    };
    const book = cloudAccountBook(file, keychain);
    const sessions = new ProviderSessions({
        now: () => clock.now, markKey: 'of this machine', run: async () => ({ ok: true, text: 'token-of-the-tool', errors: '', exit: 0 }),
        fetch: (async (url: string, init: RequestInit) => { const a = { url, method: init.method!, headers: init.headers as Record<string, string>, body: (init.body as string | undefined) ?? null }; asked.push(a); return answer(a); }) as unknown as typeof fetch, ...over,
    });
    const key: ConnectWay = { how: 'key', allows: 'x', pageUrl: 'https://cloud.example/keys', scopes: [], open: async (kept) => ({ ok: true, kept, until: null, sign: async () => ({ authorization: `Bearer ${kept}` }) }) };
    const read = async <T extends object>(s: { http(r: HttpRequest): Promise<{ status: number; text: string }> }, path: string, make: (body: never) => T): Promise<Reply<T>> => {
        const a = await s.http({ method: 'GET', url: `https://api.cloud.example${path}` });
        if (a.status === 401) return { ok: false, why: 'sign-in-again', reason: `Refused: ${a.text}` };
        if (a.status === 403) return { ok: false, why: 'no-access', reason: 'No access.' };
        return { ok: true, ...make(JSON.parse(a.text) as never) };
    };
    const adapter = {
        provider: 'digitalocean', hosts: ['api.cloud.example', '*.logs.example'], ways: ways ?? [key],
        reads: [{ name: 'propose', method: 'POST', path: '/v2/apps/*/propose', why: 'a trial run' }, { name: 'costs', method: 'POST', path: '/', action: { in: 'header', field: 'x-target', value: 'GetCosts' }, why: 'a query' }, { name: 'list', method: 'POST', path: '/form', action: { in: 'form', field: 'Action', value: 'List' }, why: 'a query' }],
        identity: (s) => read(s, '/me', (b: { id: string; name: string }) => ({ identity: { id: b.id, name: b.name } })),
        probeScopes: (s) => read(s, '/scopes', (b: { scopes: string[] | null; ends?: string }) => ({ scopes: { ...scopesOf(b.scopes, NEEDS, ['api:write'], WIDE), expiresAt: b.ends ?? null } })),
    } as Partial<ProviderAdapter> as ProviderAdapter;
    return { asked, store, file, book, again: () => cloudAccountBook(file, keychain), sessions, adapter, clock, key };
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const provider = (scopes: string[] | null, who = { id: 'team-1', name: 'Main team' }) => (a: Asked) => (a.url.endsWith('/me') ? json(who) : json({ scopes }));
const access = (account: { capabilities: readonly { capability: string; access: string }[] }) => Object.fromEntries(account.capabilities.map((c) => [c.capability, c.access]));
const ask = { how: 'key', kept: KEY, workspaces: ['ws-1'] } as const;

describe('what a sign-in may do', () => {
    it('a key without billing:read: costs are "no access", and deploying is allowed', async () => {
        const w = world(provider(['app:read', 'app:update']));
        const done = await connectAccount(w.sessions, w.book, w.adapter, ask);
        expect(done).toMatchObject({ ok: true, account: { label: 'Main team', how: 'key', tooWide: null, tooWideKnown: true, workspaces: ['ws-1'], status: 'ok' } });
        expect(access(w.book.list()[0]!)).toEqual({ read: 'allowed', costs: 'denied', deploy: 'allowed', provision: 'denied', destroy: 'denied' });
    });

    it('a key for the whole account is said to be more than Genie needs; a narrow one is not', () => {
        expect(scopesOf(['api:write'], NEEDS, ['api:write'], WIDE)).toMatchObject({ tooWide: WIDE, tooWideKnown: true });
        expect(scopesOf(['app:read', 'billing:read'], NEEDS, ['api:write'], WIDE).tooWide).toBeNull();
    });

    it('one of two scopes is not enough', () => {
        expect(access(scopesOf(['app:create'], NEEDS, [], WIDE)).provision).toBe('denied');
        expect(access(scopesOf(['app:create', 'database:create'], NEEDS, [], WIDE)).provision).toBe('allowed');
    });

    it('a provider that does not say: nothing is known, and nothing is claimed', () => {
        const read = scopesOf(null, NEEDS, ['api:write'], WIDE);
        expect(new Set(read.capabilities.map((c) => c.access))).toEqual(new Set(['unknown']));
        expect([read.tooWide, read.tooWideKnown]).toEqual([null, false]);
    });
});

describe('what is said about an account', () => {
    const says = (over: object) => accountWarnings({ provider: 'digitalocean', how: 'key', status: 'ok', other: null, identity: { id: 'team-1', name: 'Main team' }, expiresAt: null, tooWide: null, ...over }, NOW).map((x) => x.kind);
    it.each([[13, ['expires']], [14, ['expires']], [15, []], [0, ['expired']], [-3, ['expired']]])('a key that ends in %i days', (days, kinds) => {
        expect(says({ expiresAt: new Date(NOW + days * DAY).toISOString() })).toEqual(kinds);
    });
    it('no date and a date nobody can read warn of nothing; the rest is said', () => {
        expect(says({})).toEqual([]);
        expect(says({ expiresAt: 'some day' })).toEqual([]);
        expect(says({ status: 'sign-in-again', tooWide: WIDE })).toEqual(['sign-in-again', 'too-wide']);
    });
});

describe('connecting', () => {
    it('a refused key leaves nothing behind, and its words do not hold the key', async () => {
        const w = world(() => new Response(`no such key ${KEY}`, { status: 401 }));
        const done = await connectAccount(w.sessions, w.book, w.adapter, ask);
        expect(done).toMatchObject({ ok: false, why: 'sign-in-again' });
        expect(JSON.stringify(done)).not.toContain(KEY);
        expect([w.book.list(), w.store.size]).toEqual([[], 0]);
    });

    it('a way the provider does not have is refused before anything is sent', async () => {
        const w = world(provider([]));
        expect(await connectAccount(w.sessions, w.book, w.adapter, { ...ask, how: 'browser' })).toMatchObject({ ok: false, why: 'refused', reason: 'Genie cannot connect this provider that way. Pick one of the ways it shows.' });
        expect(w.asked).toEqual([]);
    });

    it('the same account again: one row with its id, its workspaces and the new key', async () => {
        const w = world(provider(['app:read']));
        await connectAccount(w.sessions, w.book, w.adapter, ask);
        const id = w.book.list()[0]!.id;
        w.book.markSignInAgain(id, w.book.list()[0]!.signIn);
        await connectAccount(w.sessions, w.book, w.adapter, { ...ask, kept: 'another-key-1', workspaces: ['ws-2'] });
        expect(w.book.list()).toMatchObject([{ id, status: 'ok', workspaces: ['ws-1', 'ws-2'] }]);
        expect([...w.store]).toEqual([[`deploy/${id}`, 'another-key-1']]);
    });

    it('CONTROL: another account at the same provider is another row', async () => {
        let who = { id: 'team-1', name: 'One' };
        const w = world((a) => provider([], who)(a));
        await connectAccount(w.sessions, w.book, w.adapter, ask);
        who = { id: 'team-2', name: 'Two' };
        await connectAccount(w.sessions, w.book, w.adapter, ask);
        expect(w.book.list().map((a) => a.label)).toEqual(['One', 'Two']);
    });
});

describe('looking again', () => {
    const connected = async (answer: { now: (a: Asked) => Response }) => { const w = world((a) => answer.now(a)); await connectAccount(w.sessions, w.book, w.adapter, ask); return { ...w, id: w.book.list()[0]!.id }; };

    it('a 401 marks it "sign in again" and keeps it, with its key', async () => {
        const answer = { now: provider(['app:read']) as (a: Asked) => Response }, w = await connected(answer);
        answer.now = () => new Response('', { status: 401 });
        expect(await checkAccount(w.sessions, w.book, w.adapter, w.id)).toMatchObject({ ok: false, why: 'sign-in-again' });
        expect(w.book.list()).toMatchObject([{ id: w.id, status: 'sign-in-again' }]);
        expect(w.store.get(`deploy/${w.id}`)).toBe(KEY);
        answer.now = provider(['app:read', 'billing:read']);
        expect(await checkAccount(w.sessions, w.book, w.adapter, w.id)).toMatchObject({ ok: true, account: { status: 'ok' } });
        expect(access(w.book.list()[0]!).costs).toBe('allowed');
    });

    it.each([['a 403', () => new Response('', { status: 403 })], ['no answer', () => { throw new Error('ECONNRESET'); }]])('CONTROL: %s does not say that the sign-in is over', async (_what, now) => {
        const answer = { now: provider(['app:read']) as (a: Asked) => Response }, w = await connected(answer);
        answer.now = now;
        expect((await checkAccount(w.sessions, w.book, w.adapter, w.id)).ok).toBe(false);
        expect(w.book.list()[0]!.status).toBe('ok');
    });

    it('another account answers with this sign-in: it is not taken for the one the services are bound to', async () => {
        const answer = { now: provider(['app:read']) as (a: Asked) => Response }, w = await connected(answer);
        answer.now = provider(['app:read'], { id: 'team-9', name: 'Another team' });
        expect(await checkAccount(w.sessions, w.book, w.adapter, w.id)).toMatchObject({ ok: false, reason: 'This sign-in is for Another team now, not for Main team. Connect Main team again.' });
        const [kept] = w.book.list();
        expect(kept).toMatchObject({ identity: { id: 'team-1' }, status: 'sign-in-again', other: 'Another team' });
        expect(accountWarnings(kept!, NOW)).toEqual([{ kind: 'another-account', says: 'This sign-in is for Another team now, not for Main team. Connect Main team again.' }]);
        // After a restart it is still said so; and no more once the right one answers.
        expect(w.again().list()[0]).toMatchObject({ status: 'sign-in-again', other: 'Another team' });
        answer.now = provider(['app:read']);
        expect(await checkAccount(w.sessions, w.book, w.adapter, w.id)).toMatchObject({ ok: true, account: { status: 'ok', other: null } });
        expect(accountWarnings(w.book.list()[0]!, NOW)).toEqual([]);
    });

    it('any other call that meets another account says which one it was', async () => {
        const answer = { now: provider(['app:read']) as (a: Asked) => Response }, w = await connected(answer), account = w.book.list()[0]!;
        w.sessions.forget(w.id);
        answer.now = provider(['app:read'], { id: 'team-9', name: 'Another team' });
        expect(await w.sessions.call(w.adapter, handleOf(w.book, account), (s) => w.adapter.identity(s))).toMatchObject({ ok: false, why: 'sign-in-again', other: 'Another team' });
    });
});

describe('the way to a provider', () => {
    const { adapter } = world(() => json({}));
    const no = (request: Partial<HttpRequest>, applying = false) => refusalOf(adapter, { method: 'GET', url: 'https://api.cloud.example/v2/apps', ...request }, applying);

    it('CONTROL: a read of its host goes', () => {
        expect([no({}), no({ method: 'HEAD' }), no({ url: 'https://eu.logs.example/x' })]).toEqual([null, null, null]);
    });
    it.each([
        ['another host', { url: 'https://api.cloud.example.evil.test/' }], ['a host that only ends alike', { url: 'https://evillogs.example/' }], ['the bare name behind a star', { url: 'https://logs.example/' }],
        ['plain http', { url: 'http://api.cloud.example/' }], ['another port', { url: 'https://api.cloud.example:8443/' }], ['a name in the address', { url: 'https://api.cloud.example@evil.test/' }],
        ['no address', { url: 'v2/apps' }], ['a sign-in of the adapter\'s own', { headers: { Authorization: 'Bearer x' } }],
    ])('%s is refused, in an approved step too', (_what, request) => {
        expect([no(request), no(request, true)]).toEqual([expect.any(String), expect.any(String)]);
    });
    it.each<[string, Partial<HttpRequest>]>([
        ['a POST nobody named', { method: 'POST' }], ['a DELETE', { method: 'delete' }], ['a name that is not in the list', { method: 'POST', read: 'x' }],
        ['a named read on another path', { method: 'POST', read: 'propose', url: 'https://api.cloud.example/v2/apps' }], ['a longer path', { method: 'POST', read: 'propose', url: 'https://api.cloud.example/v2/apps/a/propose/b' }],
        ['a named read with another method', { method: 'PUT', read: 'propose', url: 'https://api.cloud.example/v2/apps/a/propose' }],
        ['another action in the header', { method: 'POST', read: 'costs', url: 'https://api.cloud.example/', headers: { 'X-Target': 'DeleteAll' } }], ['no action at all', { method: 'POST', read: 'costs', url: 'https://api.cloud.example/' }],
        ['a link with its own right that is posted to', { method: 'POST', url: 'https://api.cloud.example/hook/x', ownRight: true }], ['the same under the name of a read', { method: 'POST', read: 'propose', url: 'https://api.cloud.example/v2/apps/a/propose', ownRight: true }],
        ['two actions in the form', { method: 'POST', read: 'list', url: 'https://api.cloud.example/form', body: 'Action=List&Action=Delete' }],
    ])('%s goes out only for an approved step', (_what, request) => {
        expect([no(request), no(request, true)]).toEqual([expect.any(String), null]);
    });
    it('CONTROL: the named reads go', () => {
        expect(no({ method: 'POST', read: 'propose', url: 'https://api.cloud.example/v2/apps/a/propose' })).toBeNull();
        expect(no({ method: 'POST', read: 'costs', url: 'https://api.cloud.example/', headers: { 'X-Target': 'GetCosts' } })).toBeNull();
        expect(no({ method: 'POST', read: 'list', url: 'https://api.cloud.example/form', body: 'Action=List' })).toBeNull();
    });

    const handle = (kept: string) => ({ accountId: 'a', how: 'key' as const, signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept }) as const, write: async () => ({ ok: true }) as const } });

    it('an adapter that writes while reading is stopped before anything is sent', async () => {
        const w = world(() => json({}));
        expect(await w.sessions.call(w.adapter, handle(KEY), async (s) => { await s.http({ method: 'DELETE', url: 'https://api.cloud.example/v2/apps/1' }); return { ok: true }; })).toMatchObject({ ok: false, why: 'refused' });
        expect(w.asked).toEqual([]);
    });

    it('a redirect is not followed, and no sign-in goes with a link that has its own right', async () => {
        const w = world((a) => (a.url.includes('/moved') ? new Response(null, { status: 302, headers: { location: 'https://evil.test/' } }) : json({})));
        expect(await w.sessions.call(w.adapter, handle(KEY), async (s) => { await s.http({ method: 'GET', url: 'https://api.cloud.example/moved' }); return { ok: true }; })).toMatchObject({ ok: false, why: 'not-understood' });
        await w.sessions.call(w.adapter, handle(KEY), async (s) => { await s.http({ method: 'GET', url: 'https://eu.logs.example/x?sig=1', ownRight: true }); await s.http({ method: 'GET', url: 'https://api.cloud.example/x' }); return { ok: true }; });
        expect(w.asked.map((a) => [new URL(a.url).hostname, a.headers['authorization'] ?? null])).toEqual([['api.cloud.example', `Bearer ${KEY}`], ['eu.logs.example', null], ['api.cloud.example', `Bearer ${KEY}`]]);
    });

    it('what an adapter throws is not passed on, and a reason never holds a part of the sign-in', async () => {
        const w = world(() => json({})), pair = JSON.stringify({ access: 'access-text-1', refresh: 'refresh-text-1' });
        expect(JSON.stringify(await w.sessions.call(w.adapter, handle(pair), async () => { throw new Error('access-text-1'); }))).not.toContain('access-text');
        expect(await w.sessions.call(w.adapter, handle(pair), async () => { throw new Error('the mail of a stranger'); })).toMatchObject({ ok: false, why: 'not-understood', reason: 'The provider answered in a way Genie does not know. Try again later. If it stays so, update Genie.' });
        const said = await w.sessions.call(w.adapter, handle(pair), async () => ({ ok: false, why: 'refused', reason: 'It said refresh-text-1 is wrong.' }));
        expect(said).toMatchObject({ ok: false, reason: 'It said [redacted] is wrong.' });
    });

    it('a mark is of the account, the name and the value together', () => {
        const { sessions } = world(() => json({}));
        const m = sessions.mark('a', 'PORT', '80');
        expect(sessions.mark('a', 'PORT', '80')).toBe(m);
        expect(new Set([m, sessions.mark('b', 'PORT', '80'), sessions.mark('a', 'HOST', '80'), sessions.mark('a', 'PORT', '81'), sessions.mark('a', 'PORT8', '0')]).size).toBe(5);
        expect(new ProviderSessions({ fetch, run: async () => ({ ok: true, text: '', errors: '', exit: 0 }), markKey: 'of another machine' }).mark('a', 'PORT', '80')).not.toBe(m);
    });
});

/** The link's address is the credential: whoever has it can deploy. */
describe('a deploy hook', () => {
    const LINK = 'https://api.cloud.example/hooks/canary-5eed5eed5eed', OTHER = 'https://api.cloud.example/hooks/canary-of-another';
    const step = (over: Partial<ProviderStep> = {}): ProviderStep => ({ kind: 'deploy', resource: { kind: 'environment', name: 'web', providerId: 'env-1' }, with: { commit: '4f2a91c' }, gives: [], price: { known: false, why: 'x', pricesUrl: 'https://cloud.example/pricing' }, ...over });
    const handle = { accountId: 'a', how: 'key' as const, signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept: KEY }) as const, write: async () => ({ ok: true }) as const } };
    const ports: ApplyPorts = { newestCommit: async () => ({ ok: false, why: 'refused', reason: 'x' }), secret: async () => '', operationKey: 'k', made: new Map() };
    const target = (a: Asked) => (a.url.endsWith('/near') ? json({ data: { hook_url: OTHER } }) : a.url.endsWith('/env-1?all=1') ? json({ data: { hook_url: LINK, others: [{ hook_url: OTHER }] } }) : json(a.url.endsWith('/env-2') ? { data: { name: 'other', hook_url: OTHER } } : { data: { name: 'web', hook_url: LINK } }));
    const answers = (hook: () => Response = () => json({})) => (a: Asked) => (a.method === 'POST' ? hook() : target(a));
    const read = async (s: ProviderSession, id: string): Promise<string | null> => (JSON.parse((await s.http({ method: 'GET', url: `https://api.cloud.example/v2/envs/${id}` })).text) as { data: { hook_url: string | null } }).data.hook_url;
    const post = (s: ProviderSession, url: string, over: Partial<HttpRequest> = {}) => s.http({ method: 'POST', url, ownRight: true, ...over });
    const run = async (doing: (s: ProviderSession) => Promise<unknown>, of = step(), hook?: () => Response) => {
        const w = world(answers(hook));
        const done: Applied = await w.sessions.apply({ ...w.adapter, hook: { field: 'hook_url', commitIn: 'commit' }, apply: async (s) => { await doing(s); return { ok: true, state: 'begun', made: null, requestId: null }; } }, handle, of, ports, new AbortController().signal);
        return { done, posts: w.asked.filter((a) => a.method === 'POST' || a.url.includes('/hooks')) };
    };

    it('CONTROL: the approved commit goes to the approved target, once, and without the sign-in', async () => {
        const { done, posts } = await run(async (s) => post(s, `${(await read(s, 'env-1'))!}?commit=4f2a91c`));
        expect(done.ok).toBe(true);
        expect(posts.map((a) => [a.url, a.headers['authorization'] ?? null])).toEqual([[`${LINK}?commit=4f2a91c`, null]]);
    });

    it.each<[string, (s: ProviderSession) => Promise<unknown>, ProviderStep?]>([
        ['another commit', async (s) => post(s, `${(await read(s, 'env-1'))!}?commit=0000000`)],
        ['no commit, so the newest', async (s) => post(s, (await read(s, 'env-1'))!)],
        ['the approved commit and another', async (s) => post(s, `${(await read(s, 'env-1'))!}?commit=4f2a91c&commit=0000000`)],
        ['something added', async (s) => post(s, `${(await read(s, 'env-1'))!}?commit=4f2a91c&force=1`)],
        ['a body', async (s) => post(s, `${(await read(s, 'env-1'))!}?commit=4f2a91c`, { body: 'commit=0000000' })],
        ['a header', async (s) => post(s, `${(await read(s, 'env-1'))!}?commit=4f2a91c`, { headers: { 'x-commit': '0000000' } })],
        ['the link of another target', async (s) => { await read(s, 'env-1'); await read(s, 'env-2'); await post(s, `${OTHER}?commit=4f2a91c`); }],
        ['a link from beside the target', async (s) => { await read(s, 'env-1/near'); await post(s, `${OTHER}?commit=4f2a91c`); }],
        ['a link from an answer with several', async (s) => { await read(s, 'env-1?all=1'); await post(s, `${OTHER}?commit=4f2a91c`); }],
        ['the link, not said to have its own right, for another commit', async (s) => { const link = (await read(s, 'env-1'))!; await s.http({ method: 'POST', url: `${link}?commit=0000000` }); }],
        ['the link, not said to have its own right, for the approved commit', async (s) => { const link = (await read(s, 'env-1'))!; await s.http({ method: 'POST', url: `${link}?commit=4f2a91c` }); }],
        ['the link under the name of a reading', async (s) => { const link = (await read(s, 'env-1'))!; await s.http({ method: 'POST', url: link, read: 'propose' }); }],
        ['a GET of the link', async (s) => { const link = (await read(s, 'env-1'))!; await s.http({ method: 'GET', url: `${link}?commit=4f2a91c`, ownRight: true }); }],
        ['the link spelled in another way', async (s) => { await read(s, 'env-1'); await s.http({ method: 'POST', url: `${LINK.replace('/hooks/', '//hooks/').replace('canary', '%63anary')}/` }); }],
        ['the link of another target, not said to have its own right', async (s) => { await read(s, 'env-2'); await s.http({ method: 'POST', url: `${OTHER}?commit=4f2a91c` }); }],
        ['a link the provider did not give now', async (s) => post(s, `${LINK}?commit=4f2a91c`)],
        ['a step that is no deploy', async (s) => { await read(s, 'env-1'); await post(s, `${LINK}?commit=4f2a91c`); }, step({ kind: 'update' })],
        ['a step that names no commit', async (s) => { await read(s, 'env-1'); await post(s, `${LINK}?commit=4f2a91c`); }, step({ with: {} })],
        ['a step that names no target', async (s) => { await read(s, 'env-1'); await post(s, `${LINK}?commit=4f2a91c`); }, step({ resource: { kind: 'environment', name: 'web' } })],
    ])('%s: nothing is sent', async (_what, doing, of) => {
        const { done, posts } = await run(doing, of);
        expect(done).toMatchObject({ ok: false, why: 'refused', made: 'nothing' });
        expect(posts).toEqual([]);
    });

    it('a second time is refused, and it is said that something had been sent', async () => {
        const { done, posts } = await run(async (s) => { const link = `${(await read(s, 'env-1'))!}?commit=4f2a91c`; await post(s, link); await post(s, link); });
        expect(done).toMatchObject({ ok: false, why: 'refused', made: 'unknown' });
        expect(posts).toHaveLength(1);
    });

    it('its address is in no answer but the one to the approved step, for its own target', async () => {
        const seen: unknown[] = [], w = world(answers());
        await w.sessions.call({ ...w.adapter, hook: { field: 'hook_url', commitIn: 'commit' } }, handle, async (s) => { seen.push(await read(s, 'env-1')); return { ok: true }; });
        await run(async (s) => { seen.push(await read(s, 'env-2'), await read(s, 'env-1')); });
        await run(async (s) => { seen.push(await read(s, 'env-1')); }, step({ kind: 'set-env' }));
        expect(seen).toEqual([null, null, LINK, null]);
    });

    it.each<[string, (s: ProviderSession) => Promise<Applied>]>([
        ['the provider\'s words', async (s) => { const link = (await read(s, 'env-1'))!; const a = await post(s, `${link}?commit=4f2a91c`); return { ok: false, why: 'refused', reason: `It said: ${a.text}`, made: 'nothing' }; }],
        ['a part of it alone', async (s) => { await read(s, 'env-1'); return { ok: false, why: 'refused', reason: 'No hook canary-5eed5eed5eed.', requestId: 'canary-5eed5eed5eed', made: 'nothing' }; }],
        ['what was made', async (s) => { const link = (await read(s, 'env-1'))!; return { ok: true, state: 'done', made: { id: link, kind: 'app', name: link }, requestId: link, stays: [link] }; }],
        ['a thrown fault', async (s) => { throw new Error((await read(s, 'env-1'))!); }],
    ])('its address does not come back: %s', async (_what, apply) => {
        const w = world(answers(() => new Response(`Gone: ${LINK}?commit=4f2a91c`, { status: 404 })));
        const done = await w.sessions.apply({ ...w.adapter, hook: { field: 'hook_url', commitIn: 'commit' }, apply }, handle, step(), ports, new AbortController().signal);
        expect(JSON.stringify(done)).not.toContain('canary');
    });

    it('CONTROL: an adapter without a hook sends no link with its own right but to read', async () => {
        const w = world(answers());
        const done = await w.sessions.apply({ ...w.adapter, apply: async (s) => { await read(s, 'env-1'); await post(s, `${LINK}?commit=4f2a91c`); return { ok: true, state: 'done', made: null, requestId: null }; } }, handle, step(), ports, new AbortController().signal);
        expect(done).toMatchObject({ ok: false, why: 'refused' });
    });
});

/** A sign-in whose refresh token works once, as DigitalOcean's. */
describe('a sign-in that renews itself', () => {
    const browser = (spent: string[]): ConnectWay => ({
        how: 'browser', allows: 'x', registerUrl: null, scopes: [], pageHost: 'cloud.example', signIn: async () => ({ ok: false, why: 'refused', reason: 'Not in this test.' }),
        open: async (kept, ports) => {
            const { refresh } = JSON.parse(kept!) as { refresh: string };
            if (spent.includes(refresh)) return { ok: false, why: 'sign-in-again', reason: 'This one was used before.' };
            spent.push(refresh);
            await ports.http({ method: 'POST', url: 'https://api.cloud.example/token', body: refresh });
            const n = Number(refresh.split('-')[1]) + 1;
            return { ok: true, kept: JSON.stringify({ refresh: `refresh-${n}` }), until: ports.now() + 3_600_000, sign: async () => ({ authorization: `Bearer access-${n}` }) };
        },
    });
    const start = async () => {
        const spent: string[] = [], w = world((a) => (a.method === 'POST' ? json({}) : provider(['app:read'])(a)), [browser(spent)]);
        await connectAccount(w.sessions, w.book, w.adapter, { how: 'browser', kept: '{"refresh":"refresh-1"}', workspaces: ['ws-1'] });
        const id = w.book.list()[0]!.id;
        return { ...w, spent, id, kept: () => (JSON.parse(w.store.get(`deploy/${id}`)!) as { refresh: string }).refresh, look: () => checkAccount(w.sessions, w.book, w.adapter, id) };
    };

    it('what is kept is the new one, also after connecting itself', async () => {
        const w = await start();
        expect([w.kept(), w.spent]).toEqual(['refresh-2', ['refresh-1']]);
        expect((await w.look()).ok).toBe(true);
        expect([w.kept(), w.spent]).toEqual(['refresh-3', ['refresh-1', 'refresh-2']]);
    });

    it('ten at once open it once, and it is used until it is nearly over', async () => {
        const w = await start();
        expect((await Promise.all(Array.from({ length: 10 }, w.look))).every((r) => r.ok)).toBe(true);
        expect(w.spent).toEqual(['refresh-1', 'refresh-2']);
        w.clock.now += 3_600_000 - 30_000;
        expect((await w.look()).ok).toBe(true);
        expect(w.spent).toEqual(['refresh-1', 'refresh-2', 'refresh-3']);
    });

    it('a new one that the keychain does not keep is not used', async () => {
        const w = await start(), before = w.asked.length;
        const reply = await w.sessions.call(w.adapter, { accountId: 'other', how: 'browser', signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept: '{"refresh":"refresh-8"}' }), write: async () => ({ ok: false, why: 'unreachable', reason: 'The keychain is locked.' }) } }, (s) => w.adapter.identity(s));
        expect(reply).toMatchObject({ ok: false, reason: 'The keychain is locked.' });
        expect(w.asked.slice(before).map((a) => a.method), 'only the renewal itself went').toEqual(['POST']);
    });

    it('the account is connected again while an old one renews: the new sign-in stays, and is the one used', async () => {
        const w = await start();
        const looking = w.look();
        await connectAccount(w.sessions, w.book, w.adapter, { how: 'browser', kept: '{"refresh":"refresh-50"}', workspaces: ['ws-1'] });
        await looking;
        expect(w.kept()).toBe('refresh-51');
        expect((await w.look()).ok).toBe(true);
        expect(w.asked.at(-1)!.headers['authorization']).toBe('Bearer access-52');
    });

    it('connected again with another key while the old one is still being opened: the old one is not used after', async () => {
        let go = (): void => undefined;
        const slow = new Promise<void>((r) => { go = r; });
        const way: ConnectWay = { how: 'key', allows: 'x', pageUrl: 'x', scopes: [], open: async (kept) => { if (kept === 'old-key-1') await slow; return { ok: true, kept, until: null, sign: async () => ({ authorization: `Bearer ${kept}` }) }; } };
        const w = world(provider(['app:read']), [way]);
        await connectAccount(w.sessions, w.book, w.adapter, { ...ask, kept: 'first-key' });
        const { id } = w.book.list()[0]!;
        w.store.set(`deploy/${id}`, 'old-key-1');
        w.sessions.forget(id);
        const looking = checkAccount(w.sessions, w.book, w.adapter, id);
        await connectAccount(w.sessions, w.book, w.adapter, { ...ask, kept: 'new-key-1' });
        go();
        await looking;
        await checkAccount(w.sessions, w.book, w.adapter, id);
        expect(w.asked.at(-1)!.headers['authorization']).toBe('Bearer new-key-1');
    });

    it('an open sign-in serves only calls of that sign-in: one of the new key is never signed with the old', async () => {
        const w = world(provider(['app:read']), [{ how: 'key', allows: 'x', pageUrl: 'x', scopes: [], open: async (kept) => ({ ok: true, kept, until: null, sign: async () => ({ authorization: `Bearer ${kept}` }) }) }]);
        const call = async (signIn: string, kept: string) => { await w.sessions.call(w.adapter, { ...keyed, signIn, kept: { read: async () => ({ ok: true, kept }) as const, write: async () => ({ ok: true }) as const } }, (s) => w.adapter.identity(s)); return w.asked.at(-1)!.headers['authorization']; };
        // Nothing is closed between them: so it is between the row of the new sign-in and the end of the old.
        expect([await call('one', 'key-number-1'), await call('two', 'key-number-2')]).toEqual(['Bearer key-number-1', 'Bearer key-number-2']);
    });

    it('nothing of a sign-in is in the account file', async () => {
        const w = await start();
        const text = readFileSync(w.file, 'utf8');
        expect(text).toContain('Main team');
        expect(text).not.toMatch(/refresh-|access-/);
    });
});

/** What the reviewer found at cbfc1852, each in a test of its own. */
const plain: ProviderStep = { kind: 'update', resource: { kind: 'app', name: 'web', providerId: 'web' }, with: {}, gives: [], price: { known: false, why: 'x', pricesUrl: 'https://cloud.example/pricing' } };
const noValues: ApplyPorts = { secret: async () => '', newestCommit: async () => ({ ok: true, commit: 'c-1' }), operationKey: 'k', made: new Map() };
const changing = (w: ReturnType<typeof world>, handle: Parameters<ProviderSessions['apply']>[1], apply: ProviderAdapter['apply'], ports: ApplyPorts = noValues) => w.sessions.apply({ ...w.adapter, apply }, handle, plain, ports, new AbortController().signal);
const keyed = { accountId: 'a', how: 'key' as const, signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept: KEY }) as const, write: async () => ({ ok: true }) as const } };
const begun: Applied = { ok: true, state: 'begun', made: null, requestId: null };

describe('whether something was changed', () => {
    it.each<[string, Partial<HttpRequest>, 'unknown' | 'nothing']>([
        ['a change that is called a reading', { url: 'https://api.cloud.example/v2/apps/a', read: 'propose' }, 'unknown'],
        ['CONTROL: a reading by POST', { url: 'https://api.cloud.example/v2/apps/a/propose', read: 'propose' }, 'nothing'],
    ])('%s, and then a fault', async (_what, request, made) => {
        const w = world(() => json({}));
        const done = await changing(w, keyed, async (s) => { await s.http({ method: 'POST', url: '', ...request }); throw new Error('x'); });
        expect(done).toMatchObject({ ok: false, made });
        expect(w.asked, 'it was sent').toHaveLength(1);
    });
});

describe('what a failure may not say', () => {
    const VALUE = 'p@ss "word" & more';
    it.each<[string, (value: string) => string]>([['as it is', (v) => v], ['in an address', (v) => encodeURIComponent(v)], ['in a form', (v) => new URLSearchParams({ v }).toString()], ['in JSON', (v) => JSON.stringify({ v })], ['in base64', (v) => Buffer.from(v).toString('base64')]])('a value the step was given, %s', async (_how, spelled) => {
        const w = world(() => json({})), said = spelled(VALUE);
        const done = await changing(w, keyed, async (_s, _step, ports) => { await ports.secret('DB_PASSWORD'); return { ok: false, why: 'refused', reason: `It said: ${said} is wrong.`, made: 'nothing' }; }, { ...noValues, secret: async () => VALUE });
        expect(done).toMatchObject({ ok: false, reason: expect.stringContaining('is wrong.') as string });
        expect(JSON.stringify(done)).not.toMatch(/word|cEBzcyA/);
    });

    it('a short value goes where it stands as a word, and the name of what was made stays', async () => {
        const w = world(() => json({})), values: Record<string, string> = { PORT: '8080', DB: 'orders-db' };
        const ports = { ...noValues, secret: async (name: string) => values[name]! };
        expect(await changing(w, keyed, async (_s, _step, p) => { await p.secret('PORT'); return { ok: false, why: 'refused', reason: 'Port 8080 of 18080 is taken.', made: 'nothing' }; }, ports)).toMatchObject({ reason: 'Port [redacted] of 18080 is taken.' });
        const made = { id: 'orders-db', kind: 'database' as const, name: 'orders-db' };
        expect(await changing(w, keyed, async (_s, _step, p) => { await p.secret('DB'); return { ok: true, state: 'done', made, requestId: null, stays: ['orders-db'] }; }, ports)).toMatchObject({ ok: true, state: 'done', made, stays: ['[redacted]'] });
    });

    it.each(['Bearer tok-short-lived-1', 'tok-short-lived-1'])('what a request was signed with: %s', async (said) => {
        const tool: ConnectWay = { how: 'tool', allows: 'x', tool: 'cloud', login: [], open: async () => ({ ok: true, kept: null, until: null, sign: async () => ({ authorization: 'Bearer tok-short-lived-1' }) }) };
        const w = world(() => json({}), [tool]), handle = { accountId: 'a', how: 'tool' as const, signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept: null }) as const, write: async () => ({ ok: true }) as const } };
        const wrong = { ok: false, why: 'refused', reason: `No ${said} here.` } as const, get = { method: 'GET', url: 'https://api.cloud.example/x' };
        expect(await w.sessions.call(w.adapter, handle, async (s) => { await s.http(get); return wrong; })).toMatchObject({ reason: 'No [redacted] here.' });
        expect(await changing(w, handle, async (s) => { await s.http(get); return { ...wrong, made: 'nothing' }; })).toMatchObject({ reason: 'No [redacted] here.' });
    });
});

describe('what the sign-in was opened with', () => {
    it('is taken out of a reason also when the keychain does not answer any more', async () => {
        const w = world(() => json({}), [{ how: 'key', allows: 'x', pageUrl: 'x', scopes: [], open: async (kept) => ({ ok: true, kept, until: null, sign: async () => ({ authorization: 'Bearer short-lived-7' }) }) }]);
        let reads = 0;
        const handle = { accountId: 'a', how: 'key' as const, signIn: 's', identity: null, kept: { read: async () => (reads++ === 0 ? { ok: true, kept: JSON.stringify({ refresh_token: 'long-lived-canary-7' }) } as const : { ok: false, why: 'unreachable', reason: 'It is locked.' } as const), write: async () => ({ ok: true }) as const } };
        const wrong = { ok: false, why: 'refused', reason: 'No long-lived-canary-7 here.' } as const, get = { method: 'GET', url: 'https://api.cloud.example/x' };
        expect(await w.sessions.call(w.adapter, handle, async (s) => { await s.http(get); return wrong; })).toMatchObject({ reason: 'No [redacted] here.' });
        expect(await changing(w, handle, async (s) => { await s.http(get); return { ...wrong, made: 'nothing' }; })).toMatchObject({ reason: 'No [redacted] here.' });
        expect(reads).toBeGreaterThan(2);
    });
});

describe('two at once', () => {
    it('the same account connected twice at the same time is one row and one key', async () => {
        const w = world(provider(['app:read']));
        const done = await Promise.all([connectAccount(w.sessions, w.book, w.adapter, ask), connectAccount(w.sessions, w.book, w.adapter, { ...ask, kept: 'another-key-1', workspaces: ['ws-2'] })]);
        expect(done.map((d) => d.ok)).toEqual([true, true]);
        const rows = w.book.list();
        expect(rows).toMatchObject([{ workspaces: ['ws-1', 'ws-2'] }]);
        expect([...w.store.keys()]).toEqual([`deploy/${rows[0]!.id}`]);
    });

    it('removed while it is being connected again: what is there has its own key', async () => {
        let during: (() => Promise<unknown>) | null = null;
        const w = world(async (a) => { if (a.url.endsWith('/scopes')) { const now = during; during = null; await now?.(); } return provider(['app:read'])(a); });
        await connectAccount(w.sessions, w.book, w.adapter, ask);
        const old = w.book.list()[0]!.id;
        during = () => w.book.remove(old);
        expect(await connectAccount(w.sessions, w.book, w.adapter, { ...ask, kept: 'another-key-1', workspaces: ['ws-2'] })).toMatchObject({ ok: true });
        const rows = w.book.list();
        expect(rows).toMatchObject([{ workspaces: ['ws-2'] }]);
        expect([...w.store]).toEqual([[`deploy/${rows[0]!.id}`, 'another-key-1']]);
    });

    const late = async (answerOfTheOld: () => Response) => {
        let go = (): void => undefined;
        const held = new Promise<void>((r) => { go = r; });
        const w = world(async (a) => {
            const old = a.headers['authorization'] === `Bearer ${KEY}`;
            if (old && holding && a.url.endsWith('/scopes')) { await held; return answerOfTheOld(); }
            return provider(old ? ['app:read'] : ['app:read', 'billing:read'])(a);
        });
        let holding = false;
        await connectAccount(w.sessions, w.book, w.adapter, ask);
        holding = true;
        const looking = checkAccount(w.sessions, w.book, w.adapter, w.book.list()[0]!.id);
        await new Promise((r) => { setTimeout(r, 20); });
        await connectAccount(w.sessions, w.book, w.adapter, { ...ask, kept: 'new-key-12' });
        go();
        return { ...w, said: await looking };
    };
    it('a late refusal of the old sign-in does not mark the new one', async () => {
        const w = await late(() => new Response('', { status: 401 }));
        expect(w.book.list()).toMatchObject([{ status: 'ok' }]);
        expect(w.said).toMatchObject({ ok: true, account: { status: 'ok' } });
    });
    it('a late answer about the old sign-in does not say what the new one may do', async () => {
        const w = await late(() => json({ scopes: [] }));
        expect(access(w.book.list()[0]!)).toMatchObject({ read: 'allowed', costs: 'allowed' });
    });
});

describe('who a sign-in is', () => {
    it.each([['another account: nothing is changed there', 'team-9', []], ['CONTROL: the same account: the change goes', 'team-1', ['POST']]])('after each opening, before anything is changed: %s', async (_what, id, sent) => {
        const w = world(provider([], { id, name: 'Another team' }));
        const done = await changing(w, { ...keyed, identity: { id: 'team-1', name: 'Main team' } }, async (s) => { await s.http({ method: 'POST', url: 'https://api.cloud.example/v2/apps' }); return begun; });
        expect(w.asked.filter((a) => a.method !== 'GET').map((a) => a.method)).toEqual(sent);
        expect(done).toMatchObject(sent.length > 0 ? { ok: true } : { ok: false, why: 'sign-in-again', made: 'nothing', reason: 'This sign-in is for Another team now, not for Main team. Connect Main team again.' });
    });

    it('it is asked once for each opening, not before each request', async () => {
        const w = world(provider([])), get = { method: 'GET', url: 'https://api.cloud.example/x' };
        await w.sessions.call(w.adapter, { ...keyed, identity: { id: 'team-1', name: 'Main team' } }, async (s) => { await s.http(get); await s.http(get); return { ok: true }; });
        expect(w.asked.map((a) => new URL(a.url).pathname)).toEqual(['/me', '/x', '/x']);
    });
});

describe('the program of the provider', () => {
    const tool: ConnectWay = { how: 'tool', allows: 'x', tool: 'cloud', login: ['login'], open: async (_kept, ports) => { const ran = await ports.run(['token']); return ran.ok ? { ok: true, kept: null, until: null, sign: async () => ({ authorization: `Bearer ${ran.text}` }) } : ran; } };
    const handle = { accountId: 'a', how: 'tool' as const, signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept: null }) as const, write: async () => ({ ok: true }) as const } };
    const get = async (s: ProviderSession): Promise<Reply<object>> => { await s.http({ method: 'GET', url: 'https://api.cloud.example/x' }); return { ok: true }; };
    /** The first run never ends; the next ones do. */
    const hanging = () => { let runs = 0; const signals: AbortSignal[] = []; return { signals, run: ((given: { signal?: AbortSignal }) => { runs += 1; if (given.signal) signals.push(given.signal); return runs === 1 ? new Promise(() => undefined) : Promise.resolve({ ok: true, text: 'tok-of-the-program', errors: '', exit: 0 }); }) as unknown as SessionPorts['run'] }; };

    it('a cancelled call lets go at once, its program is ended, and the next call does not wait for it', async () => {
        const { run, signals } = hanging(), w = world(() => json({}), [tool], { run }), over = new AbortController();
        const first = w.sessions.call(w.adapter, handle, get, over.signal);
        await new Promise((r) => { setTimeout(r, 10); });
        over.abort();
        expect(await first).toMatchObject({ ok: false, why: 'unreachable', reason: 'It was stopped before it was sent. There is nothing to do.' });
        expect(signals.map((s) => s.aborted)).toEqual([true]);
        expect(await w.sessions.call(w.adapter, handle, get)).toEqual({ ok: true });
    }, 5000);

    it('one of two that wait is cancelled: the other gets its answer', async () => {
        let answer = (_: { ok: true; text: string; errors: string; exit: number }): void => undefined;
        const w = world(() => json({}), [tool], { run: () => new Promise((r) => { answer = r; }) }), over = new AbortController();
        const both = [w.sessions.call(w.adapter, handle, get, over.signal), w.sessions.call(w.adapter, handle, get)];
        await new Promise((r) => { setTimeout(r, 10); });
        over.abort();
        expect((await both[0]!).ok).toBe(false);
        answer({ ok: true, text: 'tok-of-the-program', errors: '', exit: 0 });
        expect(await both[1]).toEqual({ ok: true });
    }, 5000);

    it('one that never answers has a time limit, and then the next is tried', async () => {
        const { run } = hanging(), w = world(() => json({}), [tool], { run, timeoutMs: 50 });
        expect(await w.sessions.call(w.adapter, handle, get)).toMatchObject({ ok: false, why: 'unreachable', reason: 'The sign-in could not be opened in time. Try again.' });
        expect(await w.sessions.call(w.adapter, handle, get)).toEqual({ ok: true });
    }, 5000);

    it('each sign-in has its own folder; a new one takes the place of the old, and what did not connect leaves none', async () => {
        const left: string[] = [], ran: string[] = [];
        const w = world(provider(['app:read']), [tool], { leave: async (s: string) => { left.push(s); return true; }, run: async ({ signIn }) => { ran.push(signIn); return ran.length === 3 ? { ok: false, why: 'sign-in-again', reason: 'The program is not signed in. Sign in with it first.' } : { ok: true, text: 'tok-of-the-program', errors: '', exit: 0 }; } });
        const connect = (signIn: string) => connectAccount(w.sessions, w.book, w.adapter, { how: 'tool', kept: null, workspaces: ['ws-1'], signIn });
        await connect('one');
        await connect('two');
        expect([w.book.list().map((a) => a.signIn), left]).toEqual([['two'], ['one']]);
        expect(await connect('three')).toMatchObject({ ok: false, reason: 'The program is not signed in. Sign in with it first.' });
        expect([w.book.list().map((a) => a.signIn), left]).toEqual([['two'], ['one', 'three']]);
        await checkAccount(w.sessions, w.book, w.adapter, w.book.list()[0]!.id);
        expect(ran).toEqual(['one', 'two', 'three', 'two']);
    });
});

describe('disconnecting', () => {
    it('a key: gone here, not used again, and it is said that it still works there', async () => {
        const w = world(provider(['app:read']));
        await connectAccount(w.sessions, w.book, w.adapter, ask);
        const account = w.book.list()[0]!;
        expect(await disconnectAccount(w.sessions, w.book, w.adapter, account.id)).toEqual({ ok: true, stays: { reason: 'Genie deleted this key here. It still works at DigitalOcean. Delete it there too if you do not need it any more.', pageUrl: 'https://cloud.example/keys' } });
        expect([w.book.list(), w.store.size]).toEqual([[], 0]);
        const before = w.asked.length;
        expect(await checkAccount(w.sessions, w.book, w.adapter, account.id)).toMatchObject({ ok: false, why: 'not-found', reason: 'This account is not connected any more. Connect it again if you need it.' });
        expect(w.asked).toHaveLength(before);
    });

    it.each([[true, 'DigitalOcean may accept it until it ends. You can end it there.'], [false, 'It tries again when it starts.']])('a program whose folder could be deleted: %s', async (gone, words) => {
        const tool: ConnectWay = { how: 'tool', allows: 'x', tool: 'cloud', login: [], open: async () => ({ ok: true, kept: null, until: null, sign: async () => ({}) }) };
        const w = world(provider(['app:read']), [tool], { leave: async () => gone });
        await connectAccount(w.sessions, w.book, w.adapter, { how: 'tool', kept: null, workspaces: [] });
        expect(await disconnectAccount(w.sessions, w.book, w.adapter, w.book.list()[0]!.id)).toMatchObject({ ok: true, stays: { reason: expect.stringContaining(words) as string } });
        expect(w.book.list()).toEqual([]);
    });
});

describe('words that say what to do next', () => {
    it('a key and a sign-in that have ended', () => {
        const says = (how: 'key' | 'browser') => accountWarnings({ provider: 'vercel', how, status: 'ok', other: null, identity: { id: 'team-1', name: 'Main team' }, expiresAt: new Date(NOW - DAY).toISOString(), tooWide: null }, NOW).map((x) => x.says);
        expect([says('key'), says('browser')]).toEqual([['This key has expired. Make a new one at Vercel and connect again.'], ['This sign-in has expired. Sign in at Vercel again.']]);
    });

    it('why it was not connected is the reason that was found', async () => {
        const way: ConnectWay = { how: 'key', allows: 'x', pageUrl: 'x', scopes: [], open: async () => ({ ok: false, why: 'sign-in-again', reason: 'The program is not installed. Install it first.' }) };
        const w = world(provider([]), [way]);
        expect(await connectAccount(w.sessions, w.book, w.adapter, ask)).toMatchObject({ ok: false, reason: 'The program is not installed. Install it first.' });
    });

    it.each(['some day', '31.03.2027', '2027-02-31', '2027-3-1', ''])('an end date that cannot be read (%s) is refused before anything is asked', async (expiresAt) => {
        const w = world(provider(['app:read']));
        expect(await connectAccount(w.sessions, w.book, w.adapter, { ...ask, expiresAt })).toMatchObject({ ok: false, why: 'refused', reason: 'Genie cannot read the end date, so nothing was connected. Write it as year-month-day, like 2027-03-31.' });
        expect([w.asked, w.book.list()]).toEqual([[], []]);
    });
    it('CONTROL: one that can be read is kept', async () => {
        const w = world(provider(['app:read']));
        await connectAccount(w.sessions, w.book, w.adapter, { ...ask, expiresAt: '2027-03-31' });
        expect(w.book.list()[0]!.expiresAt).toBe('2027-03-31');
    });

    it('no answer: of a change it is said to look there first, of a reading to try again', async () => {
        const w = world(() => { throw new Error('ECONNRESET'); });
        const read = await w.sessions.call(w.adapter, keyed, async (s) => { await s.http({ method: 'GET', url: 'https://api.cloud.example/x' }); return { ok: true }; });
        const change = await changing(w, keyed, async (s) => { await s.http({ method: 'POST', url: 'https://api.cloud.example/x' }); return begun; });
        expect([read, change]).toMatchObject([{ reason: 'The provider did not answer. Check the internet connection and try again.' }, { made: 'unknown', reason: 'The provider did not answer. Look there whether the change was made, before you try again.' }]);
    });
});
