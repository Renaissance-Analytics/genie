/**
 * What stands between the real Claude Code and the real model in the check of a switch (Tynn #1542): it asks the model only what the
 * program is known to ask, at addresses written down in it. Nothing of a request goes into an address. No account, no token of anybody.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error a script, not a module of the product
import { limitsRelay } from '../scripts/claude-limits-relay.mjs';

describe('the relay of the check with set limits', () => {
    let dir: string, relay: { url: string; requests: { who: string; status: number; why?: string }[]; close: () => void };
    const asked: string[] = [];
    beforeEach(async () => {
        asked.length = 0;
        dir = mkdtempSync(join(tmpdir(), 'limits-relay-'));
        writeFileSync(join(dir, 'token'), 'not-a-token-of-anybody');
        vi.stubGlobal('fetch', (url: string) => { asked.push(url); return Promise.resolve(new Response('{}', { headers: { 'content-type': 'application/json' } })); });
        relay = await limitsRelay({ tokenFile: join(dir, 'token'), limits: { main: { used: 0.3, refused: false } } });
    });
    afterEach(() => { vi.unstubAllGlobals(); relay.close(); rmSync(dir, { recursive: true, force: true }); });

    const ask = (path: string, method = 'POST') => new Promise<number>((done, failed) => {
        const at = new URL(relay.url);
        const req = request({ host: at.hostname, port: at.port, path, method }, (res) => { res.resume(); res.on('end', () => { done(res.statusCode!); }); });
        req.on('error', failed);
        req.end(method === 'POST' ? '{}' : undefined);
    });

    it.each(['v1/messages', 'v1/messages?beta=true', 'v1/messages/count_tokens', 'v1/messages/count_tokens?beta=true'])('%s goes to the model', async (path) => {
        expect(await ask(`/main/${path}`)).toBe(200);
        expect(asked).toEqual([`https://api.anthropic.com/${path}`]);
        expect(relay.requests).toMatchObject([{ who: 'main', status: 200 }]);
    });

    it.each(['v1/messages/../models', 'v1/messages?beta=true&more=1', 'v1/messages/batches', 'v1/files', ''])('any other path is asked of nobody, and is written down: %j', async (path) => {
        expect(await ask(`/main/${path}`)).toBe(404);
        expect(asked).toEqual([]);
        expect(relay.requests).toMatchObject([{ who: 'main', status: 404, why: `POST /main/${path}` }]);
    });

    it('nor is one that is not a POST, or of an account that is not there', async () => {
        expect(await ask('/main/v1/messages', 'GET')).toBe(404);
        expect(await ask('/toString/v1/messages')).toBe(404);
        expect(asked).toEqual([]);
        expect(relay.requests.map((r) => r.why)).toEqual(['GET /main/v1/messages', 'POST /toString/v1/messages']);
    });
});
