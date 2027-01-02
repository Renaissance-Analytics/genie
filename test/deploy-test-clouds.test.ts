import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { DEPLOY_PROVIDERS } from '../src/core/deploy-on.js';
import { deployAdapters } from '../src/main/deploy-adapters.js';
import { atTestClouds, pageAtTestClouds } from '../src/main/deploy-test-clouds.js';

/**
 * A GENIE UNDER TEST NEVER REACHES A PROVIDER, AND NOBODY CAN SEND A REAL SIGN-IN ELSEWHERE (Tynn #874). Where a test's stand-ins are is
 * something that only a build made for a test reads. In every build that ships there is no such code: an environment that names a stand-in
 * changes no address there.
 */
const AT = 'https://cloud.laravel.com/api/applications?page=2', KEY = { headers: { Authorization: 'Bearer k-1' } };
const servers: Server[] = [];
afterEach(async () => { vi.unstubAllGlobals(); for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise((done) => s.close(done)); } });
async function standIn(status = 200) {
    const seen: { method: string; url: string; host: unknown; key: unknown; body: string }[] = [];
    const server = createServer((req, res) => { let body = ''; req.on('data', (d) => { body += String(d); }); req.on('end', () => { seen.push({ method: req.method!, url: req.url!, host: req.headers['x-stand-in-for'], key: req.headers.authorization, body }); res.writeHead(status, status >= 300 && status < 400 ? { location: 'https://elsewhere.example/' } : {}); res.end('{"stand":"in"}'); }); });
    servers.push(server);
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    return { seen, at: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}
/** The real way out. What arrives here would have gone to the provider. */
const real = () => { const went: string[] = []; return { went, send: (async (url: string) => { went.push(url); return new Response('the real one'); }) as unknown as typeof fetch }; };
const MACHINE = { GENIE_TEST_MACHINE: '1' }, given = (clouds: unknown) => ({ ...MACHINE, GENIE_TEST_CLOUD_AT: typeof clouds === 'string' ? clouds : JSON.stringify(clouds) });

describe('in a build made for a test', () => {
    const inTestBuild = () => vi.stubGlobal('__GENIE_TEST_CLOUDS__', true);

    it('a call goes to the stand-in that was given for that provider, as it is', async () => {
        inTestBuild();
        const { seen, at } = await standIn(), { went, send } = real();
        const answer = await atTestClouds(send, given({ 'cloud.laravel.com': at }))(AT, { method: 'POST', ...KEY, body: '{"a":1}' });
        expect([await answer.json(), seen, went]).toEqual([{ stand: 'in' }, [{ method: 'POST', url: '/api/applications?page=2', host: 'cloud.laravel.com', key: 'Bearer k-1', body: '{"a":1}' }], []]);
    });
    it('a redirect is handed back and not followed, as on the real way', async () => {
        inTestBuild();
        const { at } = await standIn(302);
        expect((await atTestClouds(real().send, given({ 'cloud.laravel.com': at }))(AT, KEY)).status).toBe(302);
    });
    it.each([
        ['nothing was given', {}],
        ['another provider was given', { 'api.vercel.com': 'http://127.0.0.1:1' }],
        ['what was given is no list', 'not json'],
        ['a stand-in that is not on this machine', { 'cloud.laravel.com': 'http://stand-in.example:80' }],
        ['a stand-in with a name that only begins like this machine', { 'cloud.laravel.com': 'http://127.0.0.1.example:80' }],
        ['a stand-in with a path of its own', { 'cloud.laravel.com': 'http://127.0.0.1:80/x' }],
    ])('%s: the call is an error, and nothing leaves', async (_what, clouds) => {
        inTestBuild();
        const { went, send } = real();
        await expect(atTestClouds(send, given(clouds))(AT, KEY)).rejects.toThrow('no stand-in');
        expect(went).toEqual([]);
    });
    it('also where nobody said that this is a test machine, for such a build is for nothing else', async () => {
        inTestBuild();
        const { went, send } = real();
        await expect(atTestClouds(send, {})(AT, KEY)).rejects.toThrow('no stand-in');
        expect(went).toEqual([]);
    });
    it('the page where a person signs in is the stand-in\'s too, or none', () => {
        inTestBuild();
        expect(pageAtTestClouds('https://cloud.digitalocean.com/v1/oauth/authorize?a=1', given({ 'cloud.digitalocean.com': 'http://127.0.0.1:81' }))).toBe('http://127.0.0.1:81/v1/oauth/authorize?a=1');
        expect(() => pageAtTestClouds('https://cloud.digitalocean.com/v1/oauth/authorize', given({}))).toThrow('no stand-in');
    });
});

describe('the build that ships', () => {
    let dir: string, shipped: typeof import('../src/main/deploy-test-clouds.js'), text: string;
    /** This one file, built with the very settings of the build that ships. */
    beforeAll(async () => {
        dir = mkdtempSync(join(tmpdir(), 'deploy-shipped-'));
        const { default: config } = await import('../vite.main.config.js') as { default: { define: Record<string, string> } };
        const made = await build({ configFile: false, logLevel: 'error', define: config.define, build: { write: false, ssr: resolve('src/main/deploy-test-clouds.ts'), rollupOptions: { external: [/^node:/], output: { format: 'es' } } } });
        const files = [made].flat().flatMap((one) => 'output' in one ? one.output : []);
        expect(files).toHaveLength(1);
        text = files[0]!.type === 'chunk' ? files[0]!.code : '';
        expect(text).toContain('a Genie under test reaches no provider');
        writeFileSync(join(dir, 'shipped.mjs'), text);
        shipped = await import(/* @vite-ignore */ pathToFileURL(join(dir, 'shipped.mjs')).href) as typeof shipped;
    });
    afterAll(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

    it('has nothing in it that reads where a stand-in is', () => { expect(text).not.toContain('GENIE_TEST_CLOUD_AT'); expect(text).not.toContain('x-stand-in-for'); });
    it('a stand-in that is given there gets nothing: the call goes to the provider\'s own address', async () => {
        const { seen, at } = await standIn(), { went, send } = real(), env = { GENIE_TEST_CLOUD_AT: JSON.stringify({ 'cloud.laravel.com': at }), GENIE_TEST_CLOUDS: '1' };
        expect(await (await shipped.atTestClouds(send, env)(AT, KEY)).text()).toBe('the real one');
        expect([went, seen]).toEqual([[AT], []]);
        expect(shipped.pageAtTestClouds(AT, env)).toBe(AT);
    });
    it('on a test machine it reaches nobody: no provider, and no stand-in either', async () => {
        const { seen, at } = await standIn(), { went, send } = real(), env = given({ 'cloud.laravel.com': at });
        await expect(shipped.atTestClouds(send, env)(AT, KEY)).rejects.toThrow('no stand-in');
        expect(() => shipped.pageAtTestClouds(AT, env)).toThrow('no stand-in');
        expect([went, seen]).toEqual([[], []]);
    });
    it('the flag is built in only when asked for, and nothing that ships asks', () => {
        expect(readFileSync('vite.main.config.ts', 'utf8')).toMatch(/__GENIE_TEST_CLOUDS__: process[.]env[.]GENIE_TEST_CLOUDS === '1' [?] 'true' : 'false'/);
        for (const file of ['.github/workflows/release.yml', '.github/workflows/sign-test.yml', 'package.json', 'electron-builder.yml']) expect(readFileSync(file, 'utf8'), file).not.toContain('GENIE_TEST_CLOUDS');
    });
});

describe('what Genie deploys to', () => {
    it('is Laravel Cloud alone, and it has its part', () => {
        expect(DEPLOY_PROVIDERS).toEqual(['laravel-cloud']);
        expect(deployAdapters.map((a) => a.provider)).toEqual(DEPLOY_PROVIDERS);
    });
    it('none of them starts a program of the provider, and the host is given none', () => {
        expect(deployAdapters.flatMap((a) => a.ways.map((w) => `${a.provider} ${w.how}`))).toEqual(['laravel-cloud key']);
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/deployHost[(][{]\n {8}home, keychain, adapters: deployAdapters, log: say, fetch: async/);
    });
    it('every call and every page of a sign-in goes that way', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toContain('proxyMemory.then((memory) => atTestClouds(deployFetch(');
        expect(host).toContain('open(pageAtTestClouds(url))');
        expect(host.match(/deployFetch[(]/g)).toHaveLength(1);
    });
});
