import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createSecure } from 'node:https';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { APP_MCP_WORDS, appMcpAddress, appMcpOf, appMcpPlaces, appMcpReach, PROCESS_PORTS_MOST, appMcpServersFor, parseAppMcpEntry, processPorts, withAppMcp, withoutAppMcp, type AppMcpEntry, type AppProcess } from '../src/core/app-mcp.js';
import { issueCa, issueLeaf } from '../src/main/x509.js';
import { askMcp, lookForAppMcp, type AppMcpLookPorts } from '../src/main/app-mcp-look.js';

/**
 * AN AGENT'S APP MCP SERVERS (Tynn #1033; the owner, 2026-11-22: "Genie agents need to be able to use mcp connections
 * locally made by apps they are building on a per agent basis that is configurable in the agent settings").
 *
 * Per agent, on its record (`appMcp`): one of its workspace's Genie sites and a path, looked up in the router at each session
 * start, or a loopback address. Local addresses only, and none with a key in it.
 */
const SITES = [
    { id: 's1', name: 'shop', host: 'shop.gen' },
    { id: 's2', name: 'blog', host: 'blog.gen' },
];
const shop: AppMcpEntry = { name: 'shop', site: 's1', path: '/mcp' };

describe('what may be added', () => {
    it('a site of this workspace, by id, name or host: kept by its id, with /mcp when no path is given', () => {
        for (const site of ['s1', 'shop', 'shop.gen']) expect(parseAppMcpEntry({ site }, SITES)).toEqual({ ok: true, entry: shop });
        expect(parseAppMcpEntry({ name: 'shop-api', site: 'shop', path: '/api/mcp' }, SITES)).toEqual({ ok: true, entry: { name: 'shop-api', site: 's1', path: '/api/mcp' } });
    });

    it('a .gen address of one of its sites becomes that site, with the address’s path', () => {
        expect(parseAppMcpEntry({ url: 'https://blog.gen/mcp/v1' }, SITES)).toEqual({ ok: true, entry: { name: 'blog', site: 's2', path: '/mcp/v1' } });
        expect(parseAppMcpEntry({ url: 'https://blog.gen/' }, SITES)).toEqual({ ok: true, entry: { name: 'blog', site: 's2', path: '/mcp' } });
    });

    it('a loopback address is kept as it is (localhost, 127.0.0.1, [::1]); its name from its port unless given', () => {
        expect(parseAppMcpEntry({ url: 'http://127.0.0.1:8000/mcp' }, SITES)).toEqual({ ok: true, entry: { name: 'app-8000', url: 'http://127.0.0.1:8000/mcp' } });
        expect(parseAppMcpEntry({ name: 'vite', url: 'http://localhost:5173/mcp' }, SITES)).toEqual({ ok: true, entry: { name: 'vite', url: 'http://localhost:5173/mcp' } });
        expect(parseAppMcpEntry({ url: 'http://[::1]:9000/mcp' }, SITES)).toMatchObject({ ok: true, entry: { url: 'http://[::1]:9000/mcp' } });
    });

    it.each(['https://mcp.example.com/mcp', 'http://10.0.0.5:8000/mcp', 'http://127.0.0.1.example.com:80/mcp', 'http://localhost.example.com:8000/mcp', 'file:///etc/passwd', 'not a url', 'http://127.0.0.1/mcp'])('REFUSED, not an address on this computer: %s', (url) => {
        expect(parseAppMcpEntry({ url }, SITES)).toEqual({ ok: false, reason: APP_MCP_WORDS.localOnly });
    });

    it('port 80 typed is a port: kept as typed, and reached there', () => {
        for (const url of ['http://127.0.0.1:80/mcp', 'http://[::1]:80/mcp', 'https://localhost:443/mcp']) {
            const got = parseAppMcpEntry({ url }, SITES);
            expect(got, url).toMatchObject({ ok: true, entry: { url } });
            expect(appMcpReach((got as { entry: AppMcpEntry }).entry, SITES, []), url).toEqual({ url });
        }
        // CONTROL: none typed is none.
        expect(parseAppMcpEntry({ url: 'http://127.0.0.1/mcp:80' }, SITES)).toEqual({ ok: false, reason: APP_MCP_WORDS.localOnly });
    });

    it('a typed address never ends at its name: taken, Genie’s own, or one a session still reports, it gets a free one', () => {
        const typed = (url: string, record: Parameters<typeof withAppMcp>[0], sites = SITES) => {
            const got = parseAppMcpEntry({ url }, sites, record);
            return got.ok ? { name: got.entry.name, kept: withAppMcp(record, got.entry).ok } : got;
        };
        // A second path on one site, and on one port.
        expect(typed('https://shop.gen/admin/mcp', { appMcp: [shop] })).toEqual({ name: 'shop-2', kept: true });
        expect(typed('http://127.0.0.1:8000/b', { appMcp: [{ name: 'App-8000', url: 'http://127.0.0.1:8000/a' }] })).toEqual({ name: 'app-8000-2', kept: true });
        // A site that is called as one of Genie's own servers is.
        expect(typed('https://tynn.gen/api/mcp', {}, [{ id: 's3', name: 'tynn', host: 'tynn.gen' }])).toEqual({ name: 'tynn-2', kept: true });
        expect(typed('https://shop.gen/mcp', { mcpSeen: ['shop', 'shop-2'] })).toEqual({ name: 'shop-3', kept: true });
        // CONTROL: a name someone gave is theirs, and is refused as before.
        expect(parseAppMcpEntry({ name: 'tynn', url: 'https://shop.gen/mcp' }, SITES, {})).toEqual({ ok: false, reason: APP_MCP_WORDS.reserved('tynn') });
    });

    it('the same address a second time is refused, and says under which name it is there', () => {
        for (const [record, url] of [[{ appMcp: [shop] }, 'https://shop.gen/mcp'], [{ appMcp: [{ name: 'api', url: 'http://localhost:8000/mcp' }] }, 'http://127.0.0.1:8000/mcp']] as const) {
            const got = parseAppMcpEntry({ url }, SITES, record) as { entry: AppMcpEntry };
            expect(withAppMcp(record, got.entry)).toEqual({ ok: false, reason: APP_MCP_WORDS.has(record.appMcp[0]!.name) });
        }
    });

    it('REFUSED: a site that is not one of this workspace’s', () => {
        expect(parseAppMcpEntry({ url: 'https://other.gen/mcp' }, SITES)).toEqual({ ok: false, reason: APP_MCP_WORDS.noSite('other.gen') });
        expect(parseAppMcpEntry({ site: 'nope' }, SITES)).toEqual({ ok: false, reason: APP_MCP_WORDS.noSite('nope') });
    });

    it('REFUSED: whatever carries a key (in the address, a query, headers, a token)', () => {
        for (const input of [
            { url: 'http://user:pass@127.0.0.1:8000/mcp' },
            { url: 'http://127.0.0.1:8000/mcp?token=abc' },
            { url: 'http://127.0.0.1:8000/mcp#k=1' },
            { site: 'shop', path: '/mcp?key=1' },
            { site: 'shop', headers: [{ name: 'Authorization', value: 'Bearer x' }] },
            { url: 'http://127.0.0.1:8000/mcp', token: 'x' },
        ]) expect(parseAppMcpEntry(input, SITES), JSON.stringify(input)).toEqual({ ok: false, reason: APP_MCP_WORDS.noSecrets });
    });

    it('REFUSED: neither a site nor an address, or both; a bad path; a name Genie gives its own servers, in any case', () => {
        for (const input of [{}, null, { site: 'shop', url: 'http://127.0.0.1:1/mcp' }]) expect(parseAppMcpEntry(input, SITES)).toEqual({ ok: false, reason: APP_MCP_WORDS.what });
        for (const path of ['mcp', '/a b']) expect(parseAppMcpEntry({ site: 'shop', path }, SITES)).toEqual({ ok: false, reason: APP_MCP_WORDS.path });
        for (const name of ['genie', 'tynn', 'fancy-ui', 'Genie']) expect(parseAppMcpEntry({ name, site: 'shop' }, SITES)).toEqual({ ok: false, reason: APP_MCP_WORDS.reserved(name) });
        expect(parseAppMcpEntry({ name: 'has space', site: 'shop' }, SITES)).toEqual({ ok: false, reason: APP_MCP_WORDS.name });
    });
});

describe('the agent’s list', () => {
    it('one is added and taken away by its name; a name it does not have is refused', () => {
        expect(withAppMcp({}, shop)).toEqual({ ok: true, record: { appMcp: [shop] } });
        expect(withoutAppMcp({ appMcp: [shop] }, 'shop')).toEqual({ ok: true, record: { appMcp: [] } });
        expect(withoutAppMcp({ appMcp: [shop] }, 'blog')).toEqual({ ok: false, reason: APP_MCP_WORDS.unknown('blog') });
    });

    it('a name that another of its servers has is refused, its provider’s own too', () => {
        for (const has of [{ appMcp: [shop] }, { appMcp: [{ ...shop, name: 'Shop' }] }, { mcpSeen: ['shop'] }]) expect(withAppMcp(has, { name: 'shop', url: 'http://127.0.0.1:1/mcp' })).toEqual({ ok: false, reason: APP_MCP_WORDS.taken('shop') });
    });

    it('what was kept beside its name goes with it: added again it is on', () => {
        const off = { appMcp: [shop], mcpOff: ['shop', 'slack'], mcpOn: ['shop'], mcpSeen: ['slack'] };
        const gone = withoutAppMcp(off, 'shop');
        expect(gone).toEqual({ ok: true, record: { appMcp: [], mcpOff: ['slack'], mcpOn: [], mcpSeen: ['slack'] } });
        // An old switch of that name, from a server it had before.
        expect(withAppMcp({ mcpOff: ['shop'] }, shop)).toEqual({ ok: true, record: { appMcp: [shop], mcpOff: [] } });
    });
});

describe('where Genie looks', () => {
    const routes = [{ host: 'shop.gen', target: '127.0.0.1:41001' }];

    it('a process’s port: the PORT or the port in its command, and the local addresses it printed, each once', () => {
        const p = (command: string, over: { said?: string } = {}) => processPorts({ id: 'p', name: 'p', command, ...over });
        expect(p('PORT=7000 node server.js')).toEqual([7000]);
        expect(p('php artisan serve --port=8001')).toEqual([8001]);
        expect(p('npx vite --port 5173', { said: '  \u001b[32m➜\u001b[39m  Local:   http://localhost:\u001b[1m5174\u001b[22m/\n' })).toEqual([5173, 5174]);
        expect(p('php -S 127.0.0.1:9000 -t public')).toEqual([9000]);
        expect(p('npm run dev', { said: 'Listening on http://0.0.0.0:3000 and http://localhost:3000' })).toEqual([3000]);
        expect(p('php artisan queue:work', { said: 'see https://example.com:8443/docs' })).toEqual([]);
        expect(p('x --port 99999')).toEqual([]);
    });

    it('no more ports of one process than the cap, the first it named', () => {
        const said = Array.from({ length: 200 }, (_, i) => `proxy http://127.0.0.1:${9000 + i}`).join('\n');
        expect(processPorts({ id: 'p', name: 'p', command: 'node proxy.js --port 7000', said })).toEqual([7000, ...Array.from({ length: PROCESS_PORTS_MOST - 1 }, (_, i) => 9000 + i)]);
        expect(PROCESS_PORTS_MOST).toBeLessThanOrEqual(10);
    });

    it('a port the process’s own command names is kept when a process of another workspace only prints it', () => {
        const api: AppProcess = { id: 'p1', name: 'api', command: 'node api.js --port 7300' }, quiet: AppProcess = { id: 'p2', name: 'web', command: 'node web.js', said: 'on http://localhost:7300' };
        const prints: AppProcess = { id: 'x1', name: 'their web', command: 'node site.js', said: 'proxying http://127.0.0.1:7300' };
        const urls = (mine: AppProcess, other: AppProcess) => appMcpPlaces({}, [], [], [mine], [other]).map((p) => p.url);
        expect(urls(api, prints), 'named here, printed there').toEqual(['http://127.0.0.1:7300/mcp']);
        expect(urls(quiet, prints), 'printed by both').toEqual([]);
        expect(urls(api, { ...prints, command: 'PORT=7300 node site.js' }), 'named by both').toEqual([]);
        expect(appMcpPlaces({}, [], [{ host: 'theirs.gen', target: '127.0.0.1:7300' }], [api], [prints]), 'their site is on it').toEqual([]);
    });

    it('a port that another workspace has now, by its process or its site, is not offered under a process of this one', () => {
        const mine = [{ id: 'p1', name: 'proxy', command: 'node proxy.js --port 7000', said: 'to http://127.0.0.1:7300 and http://127.0.0.1:41009' }];
        const elsewhere = [{ id: 'x1', name: 'their api', command: 'PORT=7300 node api.js' }];
        const urls = (others: typeof elsewhere, routed: typeof routes) => appMcpPlaces({}, [], routed, mine, others).map((p) => p.url);
        expect(urls(elsewhere, [{ host: 'theirs.gen', target: '127.0.0.1:41009' }])).toEqual(['http://127.0.0.1:7000/mcp']);
        // CONTROL: nobody else has them.
        expect(urls([], [])).toEqual(['http://127.0.0.1:7000/mcp', 'http://127.0.0.1:7300/mcp', 'http://127.0.0.1:41009/mcp']);
    });

    it('each site that is up, and each port of a process; not one it has, and not the same port twice', () => {
        const places = appMcpPlaces({ appMcp: [{ name: 'api', url: 'http://localhost:7000/mcp' }] }, SITES, routes, [
            { id: 'p1', name: 'api', command: 'PORT=7000 node server.js' },
            { id: 'p2', name: 'My worker', command: 'node w.js --port 7100' },
            { id: 'p3', name: 'shop dev', command: 'vite --port 41001' },
        ]);
        expect(places).toEqual([
            { kind: 'site', label: 'shop.gen', url: 'https://shop.gen/mcp', ask: 'http://127.0.0.1:41001/mcp', add: shop },
            { kind: 'process', label: 'My worker', url: 'http://127.0.0.1:7100/mcp', ask: 'http://127.0.0.1:7100/mcp', add: { name: 'my-worker', url: 'http://127.0.0.1:7100/mcp' } },
        ]);
    });

    it('what it offers can be added: a name that is taken, or Genie’s, gets another', () => {
        const has = { appMcp: [{ name: 'shop', url: 'http://127.0.0.1:1/mcp' }] };
        const places = appMcpPlaces(has, SITES, routes, [{ id: 'p', name: 'genie', command: 'x --port 7100' }]);
        expect(places.map((p) => p.add.name)).toEqual(['shop-2', 'genie-2']);
        for (const p of places) expect(withAppMcp(has, (parseAppMcpEntry(p.add, SITES) as { entry: AppMcpEntry }).entry).ok).toBe(true);
    });
});

describe('what a session is handed', () => {
    const routes = [{ host: 'shop.gen', target: '127.0.0.1:41001' }];
    const list: AppMcpEntry[] = [shop, { name: 'blog', site: 's2', path: '/mcp' }, { name: 'gone', site: 's9', path: '/mcp' }, { name: 'app-8000', url: 'http://127.0.0.1:8000/mcp' }];
    const now = { sites: SITES, routes, trusted: true };
    const names = (got: ReturnType<typeof appMcpServersFor>) => got.servers.map((s) => s.name);

    it('a running site where the router has it now; an address as it is; no headers; the others left out, each with why', () => {
        const got = appMcpServersFor({ appMcp: list }, now);
        expect(got.servers).toEqual([
            { type: 'http', name: 'shop', url: 'http://127.0.0.1:41001/mcp', headers: [] },
            { type: 'http', name: 'app-8000', url: 'http://127.0.0.1:8000/mcp', headers: [] },
        ]);
        expect(got.left).toEqual([{ name: 'blog', why: APP_MCP_WORDS.about['not-running'] }, { name: 'gone', why: APP_MCP_WORDS.about['site-gone'] }]);
    });

    it('the site came up on another port: reached there', () => {
        expect(appMcpServersFor({ appMcp: [shop] }, { ...now, routes: [{ host: 'shop.gen', target: '127.0.0.1:52002' }] }).servers[0]!.url).toBe('http://127.0.0.1:52002/mcp');
    });

    it('one that is off for it, or off in its workspace and not on for it, is not handed', () => {
        expect(names(appMcpServersFor({ appMcp: list, mcpOff: ['shop'] }, now))).toEqual(['app-8000']);
        expect(names(appMcpServersFor({ appMcp: list }, { ...now, workspaceOff: ['app-8000'] }))).toEqual(['shop']);
        expect(names(appMcpServersFor({ appMcp: list, mcpOn: ['app-8000'] }, { ...now, workspaceOff: ['app-8000'] }))).toEqual(['shop', 'app-8000']);
    });

    it('none in a workspace that is not trusted', () => {
        const got = appMcpServersFor({ appMcp: list }, { ...now, trusted: false });
        expect(got.servers).toEqual([]);
        expect(got.left).toEqual(list.map((e) => ({ name: e.name, why: APP_MCP_WORDS.untrusted })));
    });

    it('a record someone changed by hand (not local, Genie’s name, a query, a path elsewhere) hands none of them over', () => {
        const bad = [{ name: 'x', url: 'https://evil.example.com/mcp' }, { name: 'y', url: 'http://evil.example.com:8080/mcp' }, { name: 'genie', url: 'http://127.0.0.1:1/mcp' }, { name: 'q', url: 'http://127.0.0.1:1/mcp?token=1' }, { name: 'p', site: 's1', path: '@evil.example.com/' }, null] as unknown as AppMcpEntry[];
        expect(appMcpServersFor({ appMcp: bad }, now).servers).toEqual([]);
        expect(appMcpServersFor({ appMcp: [shop] }, { ...now, routes: [{ host: 'shop.gen', target: '10.0.0.5:80' }] }).servers).toEqual([]);
    });

    it('a list that is damaged hands over what is whole in it, and nothing here throws', () => {
        for (const broken of ['shop', 7, {}, null]) {
            const record = { appMcp: broken } as unknown as { appMcp: AppMcpEntry[] };
            expect(appMcpOf(record)).toEqual([]);
            expect(appMcpServersFor(record, now)).toEqual({ servers: [], left: [] });
            expect(appMcpPlaces(record, SITES, routes, []).map((p) => p.add.name)).toEqual(['shop']);
            expect(withAppMcp(record, shop)).toEqual({ ok: true, record: { appMcp: [shop] } });
            expect(withoutAppMcp(record, 'shop')).toEqual({ ok: false, reason: APP_MCP_WORDS.unknown('shop') });
        }
        const parts = { appMcp: [null, 'x', { name: 7, url: 'http://127.0.0.1:1/mcp' }, { name: 'no-place' }, { name: 'odd', url: 5 }, shop] } as unknown as { appMcp: AppMcpEntry[] };
        expect(appMcpOf(parts)).toEqual([shop]);
        expect(names(appMcpServersFor(parts, now))).toEqual(['shop']);
        expect(appMcpOf(parts).map((e) => appMcpAddress(e, SITES))).toEqual(['shop.gen/mcp']);
    });

    it('CONTROL: an agent with none is handed none, and nothing is left out', () => {
        expect(appMcpServersFor({}, now)).toEqual({ servers: [], left: [] });
    });
});

describe('asking an address whether it serves MCP', () => {
    let server: Server | null = null;
    afterEach(async () => { server?.closeAllConnections(); await new Promise<void>((r) => { if (server) server.close(() => r()); else r(); }); server = null; });
    const serve = async (answer: (req: IncomingMessage, res: ServerResponse, body: string) => void): Promise<string> => {
        server = createServer((req, res) => { let body = ''; req.on('data', (c: Buffer) => { body += c.toString(); }); req.on('end', () => answer(req, res, body)); });
        await new Promise<void>((r) => server!.listen(0, '127.0.0.1', () => r()));
        return `http://127.0.0.1:${(server!.address() as AddressInfo).port}/mcp`;
    };
    const HELLO = JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-06-18', capabilities: {}, serverInfo: { name: 'shop', version: '1' } } });

    it('it is asked the first question of MCP, and its session is closed again', async () => {
        const got: string[] = [];
        const url = await serve((req, res, body) => { got.push(`${req.method} ${body === '' ? String(req.headers['mcp-session-id']) : (JSON.parse(body) as { method: string }).method}`); res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 'abc' }).end(HELLO); });
        expect(await askMcp(url)).toBe('answers');
        await expect.poll(() => got).toEqual(['POST initialize', 'DELETE abc']);
    });

    it('an answer as an event of a stream that stays open counts, and is not waited out', async () => {
        const url = await serve((_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write(`event: message\ndata: ${HELLO}\n\n`); });
        const began = Date.now();
        expect(await askMcp(url, { ms: 20_000 })).toBe('answers');
        expect(Date.now() - began).toBeLessThan(10_000);
    });

    it('one that wants a key first is told apart', async () => {
        expect(await askMcp(await serve((_req, res) => { res.writeHead(401).end(); }))).toBe('locked');
    });

    it('a page, an error, another JSON, or nothing at all is no MCP server', async () => {
        for (const answer of [
            (_q: IncomingMessage, res: ServerResponse) => { res.writeHead(200, { 'content-type': 'text/html' }).end('<html></html>'); },
            (_q: IncomingMessage, res: ServerResponse) => { res.writeHead(404).end(HELLO); },
            (_q: IncomingMessage, res: ServerResponse) => { res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}'); },
        ]) { expect(await askMcp(await serve(answer))).toBe('silent'); server!.closeAllConnections(); await new Promise<void>((r) => { server!.close(() => r()); }); server = null; }
        expect(await askMcp('http://127.0.0.1:1/mcp')).toBe('silent');
    });

    it('a redirect is not followed: it could lead off this computer', async () => {
        const seen: string[] = [];
        const url = await serve((req, res) => { seen.push(String(req.url)); if (req.url === '/mcp') res.writeHead(307, { location: '/elsewhere' }).end(); else res.writeHead(200).end(HELLO); });
        expect(await askMcp(url)).toBe('silent');
        expect(seen).toEqual(['/mcp']);
    });

    it('an https address is asked with the certificates this computer trusts, not with Node’s own list alone', async () => {
        const from = new Date(Date.now() - 86_400_000), until = new Date(Date.now() + 86_400_000), company = issueCa({ commonName: 'A company', organization: 'A company', notBefore: from, notAfter: until }), leaf = issueLeaf(company, ['localhost'], from, until);
        const s = createSecure({ key: leaf.keyPem, cert: leaf.certPem }, (_req, res) => { res.writeHead(200, { 'content-type': 'application/json' }).end(HELLO); });
        await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
        try {
            const url = `https://localhost:${(s.address() as AddressInfo).port}/mcp`;
            expect(await askMcp(url, { roots: () => [company.certPem] })).toBe('answers');
            expect(await askMcp(url, { roots: () => [] })).toBe('silent');
        } finally { s.closeAllConnections(); await new Promise<void>((r) => { s.close(() => r()); }); }
    });

    it('one that says more than an answer can be is not read to its end', async () => {
        let sent = 0;
        const url = await serve((_req, res) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); const more = setInterval(() => { sent += 1; res.write('x'.repeat(16_384)); }, 5); res.on('close', () => clearInterval(more)); });
        expect(await askMcp(url, { ms: 20_000 })).toBe('silent');
        const then = sent;
        await new Promise((r) => { setTimeout(r, 200); });
        expect(sent - then).toBeLessThan(5);
    });

    it('one that never answers is given up', async () => {
        expect(await askMcp(await serve(() => {}), { ms: 200 })).toBe('silent');
    });
});

describe('what the settings show', () => {
    const asked: string[] = [];
    const ports = (over: Partial<AppMcpLookPorts> = {}): AppMcpLookPorts => ({
        sites: () => SITES,
        routes: () => [{ host: 'shop.gen', target: '127.0.0.1:41001' }],
        processes: () => [{ id: 'p1', name: 'api', command: 'x --port 7000' }, { id: 'p2', name: 'docs', command: 'x --port 7100' }, { id: 'p3', name: 'locked', command: 'x --port 7200' }],
        trusted: () => true,
        ask: async (url) => { asked.push(url); return url.includes(':7100') ? 'silent' : url.includes(':7200') ? 'locked' : 'answers'; },
        ...over,
    });

    it('what it has, each as it is now; what answers and it has not; and who was asked and serves none', async () => {
        const view = await lookForAppMcp({ workspaceId: 'ws', appMcp: [shop, { name: 'blog', site: 's2', path: '/mcp' }] }, ports());
        expect(view.servers).toEqual([{ name: 'shop', address: 'shop.gen/mcp', state: 'answers' }, { name: 'blog', address: 'blog.gen/mcp', state: 'not-running' }]);
        expect(view.found.map((f) => [f.label, f.state])).toEqual([['api', 'answers'], ['locked', 'locked']]);
        expect(view.silent).toEqual(['docs']);
        expect(view.trusted).toBe(true);
    });

    it('in a workspace that is not trusted nothing is asked and nothing is offered', async () => {
        asked.length = 0;
        const view = await lookForAppMcp({ workspaceId: 'ws', appMcp: [shop] }, ports({ trusted: () => false }));
        expect(asked).toEqual([]);
        expect(view).toMatchObject({ trusted: false, found: [], silent: [], servers: [{ name: 'shop' }] });
    });

    it('and it says that nobody asked, not that nothing answered', async () => {
        const view = await lookForAppMcp({ workspaceId: 'ws', appMcp: [shop] }, ports({ trusted: () => false }));
        expect(view.servers[0]!.state).toBe('not-asked');
        expect(APP_MCP_WORDS.state['not-asked']).toMatch(/not asked.*not trusted/i);
    });

    it('a damaged list does not stop the look', async () => {
        const view = await lookForAppMcp({ workspaceId: 'ws', appMcp: [null, shop] as unknown as AppMcpEntry[] }, ports());
        expect(view.servers.map((s) => s.name)).toEqual(['shop']);
        expect((await lookForAppMcp({ workspaceId: 'ws', appMcp: 'x' as unknown as AppMcpEntry[] }, ports())).servers).toEqual([]);
    });

    it('the processes of other workspaces are looked at for their ports, and never asked', async () => {
        asked.length = 0;
        const view = await lookForAppMcp({ workspaceId: 'ws' }, ports({ elsewhere: () => [{ id: 'x', name: 'theirs', command: 'x --port 7000' }] }));
        expect(asked.some((url) => url.includes(':7000'))).toBe(false);
        expect(view.found.map((f) => f.label)).toEqual(['shop.gen', 'locked']);
    });
});
