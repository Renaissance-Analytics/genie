import { describe, expect, it } from 'vitest';
import type { ConnectWay, HttpAnswer, HttpRequest, ProviderAdapter, ProviderSession, ProviderStep, Reply } from '../src/main/deploy-provider.js';
import { ProviderSessions } from '../src/main/deploy-session.js';

/** A PROVIDER'S OWN PROGRAM SENDS THE REQUEST (Tynn #874), with a sign-in that Genie never sees. The same checks stand before it. */
function world(answer: () => Reply<{ readonly answer: HttpAnswer }> = () => ({ ok: true, answer: { status: 200, headers: {}, text: '{}' } })) {
    const sent: string[] = [], fetched: string[] = [], ran: unknown[] = [];
    const sessions = new ProviderSessions({ markKey: 'x', run: async (...all) => { ran.push(all); return { ok: true, text: '' }; }, fetch: (async (url: string) => { fetched.push(url); return new Response('{}'); }) as unknown as typeof fetch });
    const tool: ConnectWay = { how: 'tool', allows: 'x', tool: 'cloud', login: [], open: async (_kept, ports) => ({ ok: true, kept: null, until: null, sign: async () => { throw new Error('not to be asked'); }, send: async (r) => { sent.push(`${r.method} ${r.url}`); await ports.run(['api', '--input', '-'], String(r.body ?? '')); return answer(); } }) };
    const adapter = { provider: 'vercel', hosts: ['api.example'], reads: [], ways: [tool], apply: async (s: ProviderSession) => { await s.http({ method: 'POST', url: 'https://api.example/x', body: 'DB=secret-value' }); return { ok: true, state: 'done', made: null, requestId: null }; } } as unknown as ProviderAdapter;
    const account = { accountId: 'a', how: 'tool', kept: { read: async () => ({ ok: true, kept: null }) as const, write: async () => ({ ok: true }) as const } } as const;
    const ask = (request: HttpRequest) => sessions.call(adapter, account, async (s): Promise<Reply<object>> => { await s.http(request); return { ok: true }; });
    const apply = () => sessions.apply(adapter, account, { kind: 'deploy', resource: { kind: 'app', name: 'x' }, with: {} } as unknown as ProviderStep, { secret: async () => '', newestCommit: async () => ({ ok: true, commit: '' }), operationKey: 'k', made: new Map() }, new AbortController().signal);
    return { sent, fetched, ran, ask, apply };
}

describe('by the provider\'s own program', () => {
    it('CONTROL: a read goes by it, and not by Genie', async () => {
        const w = world();
        expect((await w.ask({ method: 'GET', url: 'https://api.example/x' })).ok).toBe(true);
        expect([w.sent, w.fetched]).toEqual([['GET https://api.example/x'], []]);
    });
    it.each<[string, HttpRequest]>([['a change that no step stands for', { method: 'POST', url: 'https://api.example/x' }], ['another host', { method: 'GET', url: 'https://other.example/x' }]])('%s is not given to it', async (_what, request) => {
        const w = world();
        expect(await w.ask(request)).toMatchObject({ ok: false, why: 'refused' });
        expect(w.sent).toEqual([]);
    });
    it('a link with its own right goes without it', async () => {
        const w = world();
        await w.ask({ method: 'GET', url: 'https://api.example/log', ownRight: true });
        expect([w.sent, w.fetched]).toEqual([[], ['https://api.example/log']]);
    });
    it('a body goes to its standard input, and is no argument', async () => {
        const w = world();
        expect((await w.apply()).ok).toBe(true);
        expect(w.ran).toEqual([['vercel', ['api', '--input', '-'], 'DB=secret-value']]);
    });
    it('it says no to a change: nobody knows whether it was made', async () => {
        expect(await world(() => ({ ok: false, why: 'unreachable', reason: 'It ended early.' })).apply()).toMatchObject({ ok: false, made: 'unknown', reason: 'It ended early.' });
    });
});
