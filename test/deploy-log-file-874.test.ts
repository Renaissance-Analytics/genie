import { describe, expect, it } from 'vitest';
import type { ConnectWay, ProviderAdapter, ProviderSession, ProviderStep, Reply } from '../src/main/deploy-provider.js';
import { ProviderSessions } from '../src/main/deploy-session.js';

/** A LOG FILE AT AN ADDRESS THE PROVIDER GAVE (Tynn #874). The address carries its own right, and nothing is read that was not given. */
const LOG = 'https://logs.example/build/7f3a.log?sig=0123456789abcdef0123';
function world(answer: string) {
    const read: string[] = [];
    const sessions = new ProviderSessions({
        markKey: 'of this machine', run: async () => ({ ok: true, text: '', errors: '', exit: 0 }), fetch: (async () => new Response(answer)) as unknown as typeof fetch,
        logFile: async (address) => { read.push(address); return { text: 'built', cut: false }; },
    });
    const key: ConnectWay = { how: 'key', allows: 'x', pageUrl: 'x', scopes: [], open: async (kept) => ({ ok: true, kept, until: null, sign: async () => ({}) }) };
    const adapter = { provider: 'digitalocean', hosts: ['api.example'], reads: [], ways: [key], apply: async (s: ProviderSession) => { await s.http({ method: 'GET', url: 'https://api.example/logs' }); await s.logFile(LOG); return { ok: true, state: 'done', made: null, requestId: null }; } } as unknown as ProviderAdapter;
    const account = { accountId: 'a', how: 'key', signIn: 's', identity: null, kept: { read: async () => ({ ok: true, kept: 'the-key' }) as const, write: async () => ({ ok: true }) as const } } as const;
    const ask = (address: string, look = true) => sessions.call(adapter, account, async (s): Promise<Reply<{ text: string }>> => {
        if (look) await s.http({ method: 'GET', url: 'https://api.example/logs' });
        const file = await s.logFile(address);
        return file ? { ok: true, text: file.text } : { ok: false, why: 'unreachable', reason: `No log at ${LOG}` };
    });
    return { read, sessions, adapter, account, ask };
}
const given = JSON.stringify({ urls: [LOG] });

describe('a log file', () => {
    it('CONTROL: an address of this call\'s answer is read, escaped or not', async () => {
        const w = world(given.replaceAll('/', String.fromCharCode(92, 47)));
        expect(await w.ask(LOG)).toEqual({ ok: true, text: 'built' });
        expect(w.read).toEqual([LOG]);
    });
    it.each([['another one', given, 'https://logs.example/other', true], ['one that is only part of a text', JSON.stringify({ said: `see ${LOG}` }), LOG, true], ['one that an earlier call was given', given, LOG, false]])('%s is not', async (_what, answer, address, look) => {
        const w = world(answer);
        await w.ask(LOG);
        w.read.length = 0;
        expect(await w.ask(address, look)).toMatchObject({ ok: false, why: 'refused' });
        expect(w.read).toEqual([]);
    });
    it('none is read while something is changed', async () => {
        const w = world(given), step = { kind: 'deploy', resource: { kind: 'app', name: 'x' }, with: {} } as unknown as ProviderStep;
        expect(await w.sessions.apply(w.adapter, w.account, step, { secret: async () => '', newestCommit: async () => ({ ok: true, commit: '' }), operationKey: 'k', made: new Map() }, new AbortController().signal)).toMatchObject({ ok: false, why: 'refused', made: 'nothing' });
        expect(w.read).toEqual([]);
    });
    it('its address is in no reason', async () => {
        const w = world(given);
        const done = await w.sessions.call(w.adapter, w.account, async (s) => { await s.http({ method: 'GET', url: 'https://api.example/logs' }); await s.logFile(LOG); return { ok: false, why: 'refused', reason: `No log at ${LOG}, sig 0123456789abcdef0123` }; });
        expect(done).toMatchObject({ ok: false, reason: 'No log at [redacted], sig [redacted]' });
    });
});
