import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { cloudAccountBook } from '../src/main/deploy-accounts.js';
import { connectInBrowser } from '../src/main/deploy-browser.js';
import { disconnectAccount } from '../src/main/deploy-connect.js';
import type { LoopbackAnswer } from '../src/main/deploy-loopback.js';
import type { BrowserPorts, ProviderAdapter } from '../src/main/deploy-provider.js';
import { ProviderSessions } from '../src/main/deploy-session.js';
import type { KeychainRead, SecretName } from '../src/main/keychain.js';

/** DEPLOYMENT: CONNECTING IN THE BROWSER, THE HOST'S HALF (Tynn #874). The provider, the browser and the listener are stand-ins here. */
const BACK = 'http://127.0.0.1:41999/callback', CODE = 'canary-code-0123456789';
const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

type SignIn = (p: BrowserPorts) => Promise<{ ok: true; kept: string } | { ok: false; why: 'refused'; reason: string }>;
const pageOf = (p: BrowserPorts, over: Record<string, string> = {}, base = 'https://login.example/authorize'): string => `${base}?${new URLSearchParams({ state: p.page.state, redirect_uri: p.page.redirectUri, code_challenge: p.page.challenge, code_challenge_method: 'S256', ...over })}`;
const usual: SignIn = async (p) => {
    const answer = await p.page.ask(pageOf(p));
    if (!answer.ok) return answer as { ok: false; why: 'refused'; reason: string };
    await p.http({ method: 'POST', url: 'https://api.cloud.example/token', body: JSON.stringify({ code: answer.code, verifier: p.page.verifier }) });
    return { ok: true, kept: 'the-kept-sign-in' };
};

function world(signIn: SignIn = usual, person: (page: URL, take: (a: LoopbackAnswer) => Promise<boolean>, end: (how: 'stopped' | 'late') => void) => void = (page, take) => { void take({ state: page.searchParams.get('state')!, code: CODE }); }) {
    const dir = mkdtempSync(join(tmpdir(), 'deploy-browser-')), store = new Map<string, string>(), sent: { url: string; body: string }[] = [], opened: string[] = [], took: boolean[] = [], stop = new AbortController();
    dirs.push(dir);
    const book = cloudAccountBook(join(dir, 'cloud-accounts.json'), {
        get: async (n: SecretName): Promise<KeychainRead> => (store.has(n) ? { kind: 'value', value: store.get(n)! } : { kind: 'missing' }),
        set: async (n: SecretName, v: string) => { store.set(n, v); return { ok: true }; }, delete: async (n: SecretName) => { store.delete(n); return { ok: true }; },
    });
    const sessions = new ProviderSessions({ markKey: 'x', run: async () => ({ ok: true, text: '', errors: '', exit: 0 }), fetch: (async (url: string, init: RequestInit) => { sent.push({ url, body: String(init.body ?? '') }); return new Response('{}'); }) as unknown as typeof fetch });
    const adapter = {
        provider: 'digitalocean', hosts: ['api.cloud.example'], reads: [],
        ways: [{ how: 'browser', allows: 'x', registerUrl: null, scopes: [], pageHost: 'login.example', signIn, open: async (kept: string | null) => ({ ok: true, kept, until: null, sign: async () => ({}) }) }],
        identity: async () => ({ ok: true, identity: { id: 'team-1', name: 'Main team' } }), probeScopes: async () => ({ ok: true, scopes: { capabilities: [], tooWide: null, tooWideKnown: true, expiresAt: null } }),
    } as unknown as ProviderAdapter;
    let take: (a: LoopbackAnswer) => Promise<boolean> = async () => false, end: (how: 'stopped' | 'late') => void = () => undefined, given = 0;
    const at = {
        listen: async (ask: { take(a: LoopbackAnswer): Promise<boolean>; signal: AbortSignal }) => {
            given++;
            take = async (a) => { const yes = await ask.take(a); took.push(yes); return yes; };
            const ended = new Promise<'taken' | 'stopped' | 'late'>((done) => { end = done; ask.signal.addEventListener('abort', () => { given--; done('stopped'); }, { once: true }); });
            return { redirectUri: BACK, ended };
        },
        open: async (url: string) => { opened.push(url); person(new URL(url), (a) => take(a), (how) => end(how)); },
    };
    return { at, book, sessions, adapter, store, sent, opened, took, stop, offer: (a: LoopbackAnswer) => take(a), listeners: () => given, go: () => connectInBrowser(sessions, book, adapter, ['ws-1'], at, stop.signal) };
}

describe('connecting in the browser', () => {
    it('the person says yes there: the account is connected, and nothing listens any more', async () => {
        const w = world();
        expect(await w.go()).toMatchObject({ ok: true, account: { label: 'Main team', how: 'browser', workspaces: ['ws-1'] } });
        expect([...w.store.values()]).toEqual(['the-kept-sign-in']);
        expect(JSON.parse(w.sent[0]!.body)).toMatchObject({ code: CODE });
        expect(w.listeners()).toBe(0);
    });

    it('an answer with another state is not taken, and the right one after it is', async () => {
        const w = world(usual, (page, take) => { void (async () => { await take({ state: 'another', code: 'planted' }); await take({ state: 'another', refused: true }); await take({ state: page.searchParams.get('state')!, code: CODE }); await take({ state: page.searchParams.get('state')!, code: 'again' }); })(); });
        expect((await w.go()).ok).toBe(true);
        expect(w.took).toEqual([false, false, true, false]);
        expect(w.sent.map((s) => s.body).join()).not.toMatch(/planted|again/);
    });

    it('an answer from before the page was opened is not taken', async () => {
        const early: boolean[] = [];
        const w = world(async (p) => { early.push(await w.offer({ state: p.page.state, code: 'early' })); return usual(p); });
        expect((await w.go()).ok).toBe(true);
        expect(early).toEqual([false]);
    });

    it('the person says no there: nothing is connected, and it says so', async () => {
        const w = world(usual, (page, take) => { void take({ state: page.searchParams.get('state')!, refused: true }); });
        expect(await w.go()).toEqual({ ok: false, why: 'refused', reason: 'You did not allow it at the provider. Nothing was connected.' });
        expect([w.book.list(), w.store.size, w.listeners()]).toEqual([[], 0, 0]);
    });

    it('it takes too long, or is stopped: it says which, and nothing is connected', async () => {
        const late = world(usual, (_p, _t, end) => end('late'));
        expect(await late.go()).toMatchObject({ ok: false, reason: 'The sign-in took too long. Try again.' });
        const stopped = world(usual, () => stopped.stop.abort());
        expect(await stopped.go()).toMatchObject({ ok: false, reason: 'The sign-in was stopped. Nothing was connected.' });
        expect([late.book.list(), stopped.book.list(), stopped.listeners()]).toEqual([[], [], 0]);
    });

    it('stopped while the code is being changed: nothing is connected', async () => {
        const w = world(async (p) => { const done = await usual(p); w.stop.abort(); return done; });
        expect((await w.go()).ok).toBe(false);
        expect([w.book.list(), w.store.size]).toEqual([[], 0]);
    });

    it.each<[string, (p: BrowserPorts) => string]>([
        ['another host', (p) => pageOf(p, {}, 'https://evil.test/authorize')], ['plain http', (p) => pageOf(p, {}, 'http://login.example/authorize')], ['a name in it', (p) => pageOf(p, {}, 'https://login.example@evil.test/authorize')],
        ['another state', (p) => pageOf(p, { state: 'x' })], ['another way back', (p) => pageOf(p, { redirect_uri: 'https://evil.test/' })], ['no PKCE', (p) => pageOf(p, { code_challenge: '' })],
        ['PKCE that shows the word', (p) => pageOf(p, { code_challenge_method: 'plain' })], ['a second way back', (p) => `${pageOf(p)}&redirect_uri=https%3A%2F%2Fevil.test`],
    ])('a page with %s is not opened', async (_what, page) => {
        const w = world(async (p) => { const a = await p.page.ask(page(p)); return a.ok ? { ok: true, kept: 'x' } : (a as { ok: false; why: 'refused'; reason: string }); });
        expect((await w.go()).ok).toBe(false);
        expect([w.opened, w.book.list(), w.listeners()]).toEqual([[], [], 0]);
    });

    it('no reason holds anything of the sign-in, whatever the adapter says or throws', async () => {
        for (const how of ['says', 'throws'] as const) {
            let parts: string[] = [];
            const w = world(async (p) => {
                const answer = await p.page.ask(pageOf(p));
                parts = [CODE, p.page.state, p.page.verifier, p.page.challenge];
                const text = `It said: ${JSON.stringify([answer, ...parts])}`;
                if (how === 'throws') throw new Error(text);
                return { ok: false, why: 'refused', reason: text };
            });
            const said = JSON.stringify(await w.go());
            expect(parts.every((x) => x.length > 8), 'CONTROL: there was something to hide').toBe(true);
            for (const part of parts) expect(said).not.toContain(part);
        }
    });

    it('the sign-in may reach the API of the provider only, also here', async () => {
        const w = world(async (p) => { await p.http({ method: 'POST', url: 'https://evil.test/token' }); return { ok: true, kept: 'x' }; });
        expect(await w.go()).toMatchObject({ ok: false, why: 'refused' });
        expect(w.sent).toEqual([]);
    });
});

describe('disconnecting', () => {
    type End = (kept: string, p: Pick<BrowserPorts, 'http' | 'now'>) => Promise<{ ok: boolean }>;
    const connected = async (end: End | null) => {
        const w = world();
        await w.go();
        const [way] = w.adapter.ways, adapter = { ...w.adapter, ways: [end ? { ...way, end: { pageUrl: 'https://login.example/apps', now: end } } : way] } as unknown as ProviderAdapter;
        const before = w.sent.length;
        return { ...w, ended: () => w.sent.slice(before), out: () => disconnectAccount(w.sessions, w.book, adapter, w.book.list()[0]!.id) };
    };

    it('ends the access at the provider with what was kept, and forgets it here', async () => {
        const w = await connected(async (kept, p) => { await p.http({ method: 'DELETE', url: 'https://api.cloud.example/registration', headers: { authorization: `Bearer ${kept}` } }); return { ok: true }; });
        expect(await w.out()).toEqual({ ok: true, stays: null });
        expect(w.ended().map((s) => s.url)).toEqual(['https://api.cloud.example/registration']);
        expect([w.book.list(), w.store.size]).toEqual([[], 0]);
    });

    it.each<[string, End]>([['refused', async () => ({ ok: false })], ['a fault', async () => { throw new Error('the-kept-sign-in'); }]])('%s there: it is forgotten here all the same, and what stays is said', async (_what, end) => {
        const w = await connected(end), said = await w.out();
        expect(said).toEqual({ ok: true, stays: { reason: 'Genie forgot this sign-in, but could not end it at the provider. End it there.', pageUrl: 'https://login.example/apps' } });
        expect([w.book.list(), w.store.size]).toEqual([[], 0]);
    });

    it('CONTROL: a provider without it is only forgotten, and that it may go on there is said', async () => {
        const w = await connected(null);
        expect(await w.out()).toEqual({ ok: true, stays: { reason: 'Genie deleted this sign-in here. DigitalOcean may accept it until it ends. You can end it there.', pageUrl: null } });
        expect([w.ended(), w.store.size]).toEqual([[], 0]);
    });
});

describe('the rights the provider named with the sign-in', () => {
    it('are given to the adapter; none named is "not known"', async () => {
        const w = world(), handle = { accountId: 'a', how: 'browser' as const, signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept: 'x' }) as const, write: async () => ({ ok: true }) as const } };
        const ask = async (id: string, granted?: readonly string[]) => {
            const [way] = w.adapter.ways, adapter = { ...w.adapter, ways: [{ ...way, open: async (kept: string | null) => ({ ok: true, kept, until: null, sign: async () => ({}), ...(granted ? { granted } : {}) }) }] } as unknown as ProviderAdapter;
            return w.sessions.call(adapter, { ...handle, accountId: id }, async (s) => ({ ok: true, granted: await s.granted() }));
        };
        expect(await ask('a', ['app:read'])).toEqual({ ok: true, granted: ['app:read'] });
        expect(await ask('b')).toEqual({ ok: true, granted: null });
    });
});
