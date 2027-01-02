import { readdirSync, readFileSync } from 'node:fs';
import { request } from 'node:https';
import { createServer, type AddressInfo } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { describe, expect, it } from 'vitest';
import { hostOf, isProvider, REFUSED, takeRefused } from './helpers/no-provider.js';

/** NO TEST REACHES A REAL PROVIDER (Tynn #874). The stop is in force here as in every file; each test here takes what it provoked out of the list, or it would be red itself. */
const REAL = 'api.digitalocean.com';
const why = (error: unknown): string => { const e = error as Error & { cause?: Error }; return `${e.message} ${e.cause?.message ?? ''}`; };

describe('a call to a real provider from a test', () => {
    it('fails with fetch, before anything leaves', async () => {
        const failed = await fetch(`https://${REAL}/v2/account`, { headers: { authorization: 'Bearer made-up' } }).then((r) => `answered ${r.status}`, why);
        expect([failed, takeRefused()]).toEqual([expect.stringContaining(`A test asked the real provider ${REAL}`), [REAL]]);
    });
    it('fails with node:https and node:tls', async () => {
        const asked = await new Promise<string>((done) => { request(`https://${REAL}/v2/account`, () => done('answered')).on('error', (e) => done(why(e))).end(); });
        const opened = await new Promise<string>((done) => { tlsConnect({ host: REAL, port: 443 }, () => done('connected')).on('error', (e) => done(why(e))); });
        expect([asked, opened, takeRefused()]).toEqual([expect.stringContaining('Give it a stand-in'), expect.stringContaining('Give it a stand-in'), [REAL, REAL]]);
    });
    it('is seen also when its error was swallowed', async () => {
        await fetch(`https://${REAL}/`).catch(() => null);
        expect(takeRefused()).toEqual([REAL]);
    });
    it('leaves a stand-in on this computer alone', async () => {
        const server = createServer((s) => { s.on('error', () => undefined); s.end('HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok'); });
        await new Promise<void>((up) => { server.listen(0, '127.0.0.1', up); });
        try { expect(await (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)).text()).toBe('ok'); } finally { server.close(); }
        expect(REFUSED).toEqual([]);
    });
    it.each<[string, readonly unknown[], string]>([
        ['a port and a name', [443, REAL], REAL], ['options', [{ port: 443, host: REAL }], REAL], ['both in one list, as Node hands them on', [[{ port: 443, host: REAL }, null]], REAL],
        ['another address with the name in TLS', [{ host: 'proxy.example.test', servername: REAL }], REAL], ['a pipe', ['/tmp/pipe'], ''], ['another name', [{ host: 'example.test' }], 'example.test'],
    ])('reads where it goes: %s', (_what, args, host) => { expect(hostOf(args)).toBe(host); });
    it('knows a name by its end, and none that only looks like one', () => {
        expect([REAL, 'API.Vercel.com', 'cloud.laravel.com.', 's3.eu-central-1.amazonaws.com'].map(isProvider)).toEqual([true, true, true, true]);
        expect(['notdigitalocean.com', 'render.com.example.test', 'example.test', '127.0.0.1', ''].map(isProvider)).toEqual([false, false, false, false, false]);
    });
});

describe('wired', () => {
    it('every test file runs under it', () => {
        expect(readFileSync('vite.config.ts', 'utf8')).toContain("setupFiles: ['test/setup-acl-guard.ts', 'test/setup-no-provider.ts']");
        expect(readFileSync('test/setup-no-provider.ts', 'utf8')).toMatch(/afterEach\(.*takeRefused\(\).*toEqual\(\[\]\)/);
    });
    it('covers every address in the deployment code, but those where repositories are', () => {
        const files = readdirSync('src/main').filter((f) => /^deploy-.*[.]ts$/.test(f));
        const hosts = new Set(files.flatMap((f) => [...readFileSync(`src/main/${f}`, 'utf8').matchAll(/(?:https:[/][/]|')((?:[a-z0-9-]+[.])+(?:com|sh|app|aws|net|cloud|dev|org))(?=['/`])/g)].map((m) => m[1]!)));
        expect(hosts.size).toBeGreaterThan(0);
        expect([...hosts].filter((h) => !isProvider(h) && !['github.com', 'gitlab.com', 'bitbucket.org'].includes(h))).toEqual([]);
    });
});
