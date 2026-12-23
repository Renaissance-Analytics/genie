/**
 * A CONNECT proxy in a script outlives a client that resets. Node hands the socket of a CONNECT over with no error handler
 * on it, so a reset nobody hears ends the whole script: a gate row went red after every check in it had passed.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8').replaceAll('\r\n', '\n');
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });

/** Each server 'connect' handler of a text, and whether its client is listened to first. A socket's own 'connect' has no arguments. */
function handlers(text: string): { line: number; first: boolean }[] {
    return [...text.matchAll(/\.(?:on|once|addListener)\(\s*['"`]connect['"`]\s*,\s*/g)].flatMap((m) => {
        const rest = text.slice(m.index + m[0].length);
        if (/^(?:async\s*)?\(\s*\)\s*=>/.test(rest)) return [];
        const client = /^(?:async\s*)?\(\s*\w+\s*,\s*(\w+)[^)]*\)\s*=>\s*\{\s*(\w+)\.on\('error',/.exec(rest);
        return [{ line: text.slice(0, m.index).split('\n').length, first: client !== null && client[1] === client[2] }];
    });
}

describe('every CONNECT handler in scripts/ hears its client first', () => {
    const files = readdirSync(join(ROOT, 'scripts'), { recursive: true, withFileTypes: true })
        .filter((f) => f.isFile() && /\.[cm]?[jt]s$/.test(f.name))
        .map((f) => relative(ROOT, join(f.parentPath, f.name)).split(sep).join('/'));
    const found = files.flatMap((file) => handlers(read(file)).map((h) => ({ file, ...h })));

    it('finds the handlers there are', () => {
        expect(found.length).toBeGreaterThanOrEqual(14);
        expect(found.map((h) => h.file)).toEqual(expect.arrayContaining(['scripts/connect-roles-cdp.mjs', 'scripts/councils-page-cdp.mjs', 'scripts/proxy-os-answer-cdp.mjs', 'scripts/ci/slow-downloads.mjs', 'scripts/perf-lag/host-tls-measure.mjs']));
    });

    it('and each one attaches the error handler before anything else', () => {
        expect(found.filter((h) => !h.first).map((h) => `${h.file}:${h.line}`)).toEqual([]);
    });

    it('a handler it cannot read counts as one that does not', () => {
        const firsts = (text: string): boolean[] => handlers(text).map((h) => h.first);
        expect(firsts("p.on('connect', (req, client) => { client.on('error', () => client.destroy()); });")).toEqual([true]);
        expect(firsts("p.on('connect', (req, client) => { req.on('error', () => {}); });")).toEqual([false]);
        expect(firsts("p.on('connect', (req, client) => client.end());")).toEqual([false]);
        expect(firsts("p.on('connect', tunnel);")).toEqual([false]);
        expect(firsts("socket.on('connect', () => socket.end());")).toEqual([]);
    });
});

describe('a real proxy, in a process of its own', () => {
    let child: ChildProcess | undefined;
    let upstream: Server | undefined;
    let said = '';
    afterEach(() => { child?.kill(); child = undefined; upstream?.close(); upstream = undefined; });

    /** Runs `source` as a module until it prints its port. */
    async function start(source: string): Promise<number> {
        said = '';
        const mine = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: ['ignore', 'pipe', 'pipe'] });
        child = mine;
        mine.stderr.on('data', (c: Buffer) => { said += c.toString(); });
        return new Promise((done, fail) => {
            mine.stdout.on('data', (c: Buffer) => { const port = /PORT (\d+)/.exec(c.toString()); if (port) done(Number(port[1])); });
            mine.once('exit', (code) => fail(new Error(`the proxy ended with ${code}: ${said}`)));
        });
    }
    /** The handler as connect-roles has it, in front of `fakePort`. */
    function connectRoles(fakePort: number): Promise<number> {
        const text = /^ {4}proxy\.on\('connect'[\s\S]*?^ {4}\}\);$/m.exec(read('scripts/connect-roles-cdp.mjs'))?.[0];
        if (text === undefined) throw new Error('connect-roles has no CONNECT handler');
        return start(`import { createServer } from 'node:http'; import { connect as netConnect } from 'node:net';
const fakePort = ${fakePort}; let tunnels = 0; const proxy = createServer();
${text}
proxy.listen(0, '127.0.0.1', () => console.log('PORT ' + proxy.address().port));`);
    }
    /** A CONNECT to `target`, and the status it was answered. */
    async function ask(port: number, target: string): Promise<{ socket: Socket; status: string }> {
        const socket = connect(port, '127.0.0.1');
        socket.on('error', () => {});
        socket.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`);
        const answer = await new Promise<string>((done, fail) => {
            socket.once('data', (c: Buffer) => done(c.toString()));
            socket.once('close', () => fail(new Error(`closed with no answer: ${said}`)));
        });
        return { socket, status: answer.split(' ')[1] ?? '' };
    }
    async function listening(): Promise<{ port: number; next: Promise<Socket> }> {
        const server = createServer();
        upstream = server;
        const next = new Promise<Socket>((done) => { server.on('connection', (s) => { s.on('error', () => {}); s.resume(); done(s); }); });
        await new Promise<void>((done) => { server.listen(0, '127.0.0.1', done); });
        return { port: (server.address() as AddressInfo).port, next };
    }
    const closed = (s: Socket): Promise<string> => Promise.race([
        new Promise<string>((done) => { if (s.closed) done('closed'); else s.once('close', () => done('closed')); }),
        sleep(3_000).then(() => 'still open'),
    ]);
    async function stillRuns(): Promise<void> {
        await sleep(500);
        expect(said).toBe('');
        expect(child?.exitCode).toBeNull();
    }

    it('a client that is refused and then resets does not end it', async () => {
        const to = await listening();
        const port = await connectRoles(to.port);
        const { socket, status } = await ask(port, 'elsewhere.example:443');
        expect(status).toBe('502');
        socket.resetAndDestroy();
        await stillRuns();
        const after = await ask(port, 'tynn.ai:443');
        expect(after.status).toBe('200');
        after.socket.destroy();
    });

    it('nor does one that slow-downloads refuses', async () => {
        const port = await start(`const { startSlowDownloads } = await import(${JSON.stringify(pathToFileURL(join(ROOT, 'scripts/ci/slow-downloads.mjs')).href)});
console.log('PORT ' + (await startSlowDownloads()).port);`);
        const { socket, status } = await ask(port, 'no-port');
        expect(status).toBe('400');
        socket.resetAndDestroy();
        await stillRuns();
    });

    it('a client that resets in the tunnel ends the far side', async () => {
        const to = await listening();
        const { socket, status } = await ask(await connectRoles(to.port), 'tynn.ai:443');
        expect(status).toBe('200');
        const far = await to.next;
        socket.resetAndDestroy();
        expect(await closed(far)).toBe('closed');
        await stillRuns();
    });

    it('and a far side that resets ends the client', async () => {
        const to = await listening();
        const { socket, status } = await ask(await connectRoles(to.port), 'tynn.ai:443');
        expect(status).toBe('200');
        (await to.next).resetAndDestroy();
        expect(await closed(socket)).toBe('closed');
        await stillRuns();
    });
});
