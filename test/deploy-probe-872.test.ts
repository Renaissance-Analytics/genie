import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { accountWarnings, scopesOf, type Capability } from '../src/core/deploy-account.js';
import { cloudAccountBook } from '../src/main/deploy-accounts.js';
import { checkAccount, connectAccount } from '../src/main/deploy-connect.js';
import type { Applied, ApplyPorts, ConnectWay, HttpRequest, ProviderAdapter, ProviderSession, ProviderStep, Reply } from '../src/main/deploy-provider.js';
import { ProviderSessions, refusalOf } from '../src/main/deploy-session.js';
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
function world(answer: (asked: Asked) => Response | Promise<Response>, ways?: ConnectWay[]) {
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
        fetch: (async (url: string, init: RequestInit) => { const a = { url, method: init.method!, headers: init.headers as Record<string, string>, body: (init.body as string | undefined) ?? null }; asked.push(a); return answer(a); }) as unknown as typeof fetch,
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
    return { asked, store, file, book, sessions, adapter, clock, key };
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
    const says = (over: object) => accountWarnings({ status: 'ok', expiresAt: null, tooWide: null, ...over }, NOW).map((x) => x.kind);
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
        expect(await connectAccount(w.sessions, w.book, w.adapter, { ...ask, how: 'browser' })).toMatchObject({ ok: false, why: 'refused', reason: 'This provider is not connected that way.' });
        expect(w.asked).toEqual([]);
    });

    it('the same account again: one row with its id, its workspaces and the new key', async () => {
        const w = world(provider(['app:read']));
        await connectAccount(w.sessions, w.book, w.adapter, ask);
        const id = w.book.list()[0]!.id;
        w.book.markSignInAgain(id);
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
        expect(await checkAccount(w.sessions, w.book, w.adapter, w.id)).toMatchObject({ ok: false, reason: 'This sign-in is for Another team now, not for Main team.' });
        expect(w.book.list()[0]).toMatchObject({ identity: { id: 'team-1' }, status: 'sign-in-again' });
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

    const handle = (kept: string) => ({ accountId: 'a', how: 'key' as const, kept: { read: async () => ({ ok: true, kept }) as const, write: async () => ({ ok: true }) as const } });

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
        expect(await w.sessions.call(w.adapter, handle(pair), async () => { throw new Error('the mail of a stranger'); })).toMatchObject({ ok: false, why: 'not-understood', reason: 'The answer was not understood.' });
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
    const step = (over: Partial<ProviderStep> = {}): ProviderStep => ({ kind: 'deploy', resource: { kind: 'environment', name: 'web', providerId: 'env-1' }, with: { commit: '4f2a91c' }, price: { known: false, why: 'x', pricesUrl: 'https://cloud.example/pricing' }, ...over });
    const handle = { accountId: 'a', how: 'key' as const, kept: { read: async () => ({ ok: true, kept: KEY }) as const, write: async () => ({ ok: true }) as const } };
    const ports: ApplyPorts = { newestCommit: async () => ({ ok: false, why: 'refused', reason: 'x' }), secret: async () => '', operationKey: 'k', made: new Map() };
    const target = (a: Asked) => (a.url.endsWith('/near') ? json({ data: { hook_url: OTHER } }) : a.url.endsWith('/env-1?all=1') ? json({ data: { hook_url: LINK, others: [{ hook_url: OTHER }] } }) : json(a.url.endsWith('/env-2') ? { data: { name: 'other', hook_url: OTHER } } : { data: { name: 'web', hook_url: LINK } }));
    const answers = (hook: () => Response = () => json({})) => (a: Asked) => (a.method === 'POST' ? hook() : target(a));
    const read = async (s: ProviderSession, id: string): Promise<string | null> => (JSON.parse((await s.http({ method: 'GET', url: `https://api.cloud.example/v2/envs/${id}` })).text) as { data: { hook_url: string | null } }).data.hook_url;
    const post = (s: ProviderSession, url: string, over: Partial<HttpRequest> = {}) => s.http({ method: 'POST', url, ownRight: true, ...over });
    const run = async (doing: (s: ProviderSession) => Promise<unknown>, of = step(), hook?: () => Response) => {
        const w = world(answers(hook));
        const done: Applied = await w.sessions.apply({ ...w.adapter, hook: { field: 'hook_url', commitIn: 'commit' }, apply: async (s) => { await doing(s); return { ok: true, state: 'begun', made: null, requestId: null }; } }, handle, of, ports, new AbortController().signal);
        return { done, posts: w.asked.filter((a) => a.method === 'POST') };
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
        const reply = await w.sessions.call(w.adapter, { accountId: 'other', how: 'browser', kept: { read: async () => ({ ok: true, kept: '{"refresh":"refresh-8"}' }), write: async () => ({ ok: false, why: 'unreachable', reason: 'The keychain is locked.' }) } }, (s) => w.adapter.identity(s));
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

    it('nothing of a sign-in is in the account file', async () => {
        const w = await start();
        const text = readFileSync(w.file, 'utf8');
        expect(text).toContain('Main team');
        expect(text).not.toMatch(/refresh-|access-/);
    });
});
