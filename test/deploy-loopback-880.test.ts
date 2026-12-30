import { createHash } from 'node:crypto';
import { request } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listenForAnswer, type LoopbackAnswer, type LoopbackAsk } from '../src/main/deploy-loopback.js';
import { answersOnce, newSignIn } from '../src/main/deploy-pkce.js';

/**
 * DEPLOYMENT: A SIGN-IN IN THE PERSON'S BROWSER COMES BACK ONLY TO GENIE (Tynn #880). The provider's page sends the browser to an address on
 * the computer the person sits at. Any page and any program there can call that address too. The listener hands each answer on; the host, which
 * alone knows the `state`, says whether it is the one.
 */

interface Seen { readonly status: number; readonly text: string; readonly headers: Record<string, unknown> }
const get = (url: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<Seen>((done, fail) => {
    const asked = request(url, { method, headers, agent: false }, (answer) => { let text = ''; answer.setEncoding('utf8'); answer.on('data', (part: string) => { text += part; }); answer.on('end', () => done({ status: answer.statusCode ?? 0, text, headers: answer.headers })); });
    asked.on('error', fail);
    asked.end();
});

const STATE = 'the-state';
async function begin(more: Partial<LoopbackAsk> = {}) {
    const offered: LoopbackAnswer[] = [], stop = new AbortController(), right = answersOnce(STATE);
    const listener = await listenForAnswer({ take: async (answer) => { offered.push(answer); return right(answer.state); }, signal: stop.signal, ...more });
    if (listener === null) throw new Error('It does not listen.');
    const back = (query: Record<string, string>) => `${listener.redirectUri}?${new URLSearchParams(query)}`;
    return { ...listener, back, page: new URL('/done', listener.redirectUri).href, offered, stop };
}
afterEach(() => { vi.restoreAllMocks(); });

describe('the answer of a sign-in in the browser', () => {
    it('is handed on once, and the browser is sent to a page without it', async () => {
        const { redirectUri, back, page, offered, ended } = await begin();
        expect(new URL(redirectUri)).toMatchObject({ protocol: 'http:', hostname: '127.0.0.1', pathname: '/callback' });
        const answer = await get(back({ code: 'the-code', state: STATE }));
        expect(answer).toMatchObject({ status: 303, headers: { location: '/done' } });
        expect(offered).toEqual([{ state: STATE, code: 'the-code' }]);
        expect(await get(page)).toMatchObject({ status: 200, text: expect.stringContaining('go back to Genie') });
        expect(await ended).toBe('taken');
        await expect(get(page)).rejects.toThrow();
    });

    it('is nowhere in what the browser gets, what is printed or how it ended', async () => {
        const printed: unknown[] = [];
        for (const way of ['log', 'info', 'warn', 'error', 'debug'] as const) vi.spyOn(console, way).mockImplementation((...words) => { printed.push(words); });
        for (const out of [process.stdout, process.stderr]) vi.spyOn(out, 'write').mockImplementation((words) => { printed.push(String(words)); return true; });
        const { back, page, ended, offered } = await begin();
        const all = [await get(back({ code: 'canary-code', state: 'canary-state' })), await get(back({ code: 'canary-code', state: STATE, scope: 'canary-scope' })), await get(page)];
        const how = await ended;
        vi.restoreAllMocks();
        expect(offered.map((one) => 'code' in one && one.code)).toEqual(['canary-code', 'canary-code']);
        expect(all.map((one) => one.status)).toEqual([400, 303, 200]);
        expect(JSON.stringify([all, printed, how])).not.toMatch(/canary|the-state/);
        for (const one of all) expect(one.headers).toMatchObject({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
    });

    it('is gone soon, also when the browser never asks for the page', async () => {
        const { back, ended } = await begin({ pageMs: 30 });
        await get(back({ code: 'one', state: STATE }));
        expect(await ended).toBe('taken');
        await expect(get(back({ code: 'two', state: STATE }))).rejects.toThrow();
    });

    it('is taken once: a second one is not even handed on', async () => {
        const { back, page, offered, ended } = await begin({ take: async (answer) => { offered.push(answer); return true; } });
        await get(back({ code: 'one', state: STATE }));
        expect((await get(back({ code: 'two', state: STATE }))).status).toBe(400);
        await get(page);
        await ended;
        expect(offered).toEqual([{ state: STATE, code: 'one' }]);
    });

    it('is refused when the host says it is not the one, and the wait goes on', async () => {
        const { back, page, ended } = await begin();
        for (const state of ['guessed', `${STATE}x`, 'THE-STATE']) expect((await get(back({ code: 'evil', state }))).status).toBe(400);
        expect((await get(back({ error: 'access_denied', state: 'guessed' }))).status).toBe(400);
        expect((await get(page)).status).toBe(404);
        expect((await get(back({ code: 'good', state: STATE }))).status).toBe(303);
        await get(page);
        expect(await ended).toBe('taken');
    });

    it('is not handed on when it is incomplete or says a thing twice', async () => {
        const { back, offered, stop, ended } = await begin();
        for (const url of [back({ code: 'evil' }), back({ code: 'evil', state: '' }), back({ state: STATE }), back({ code: '', state: STATE }), `${back({ code: 'evil', state: STATE })}&state=other`, `${back({ code: 'evil', state: STATE })}&code=other`]) expect((await get(url)).status).toBe(400);
        expect(offered).toEqual([]);
        stop.abort();
        await ended;
    });

    it('is not handed on under another name for this computer, by another method or at another path', async () => {
        const { back, page, offered, stop, ended } = await begin(), good = back({ code: 'evil', state: STATE });
        expect((await get(good, { host: 'evil.example.test' })).status).toBe(400);
        for (const method of ['POST', 'PUT', 'HEAD', 'OPTIONS']) expect((await get(good, {}, method)).status).toBe(400);
        for (const path of ['/other', '/callback/', '//callback']) expect((await get(good.replace('/callback', path))).status).toBe(404);
        expect((await get(page)).status).toBe(404);
        expect(offered).toEqual([]);
        stop.abort();
        await ended;
    });

    it('is a no when the person said no there, without the words that came with it', async () => {
        const { back, page, offered, ended } = await begin();
        const answer = await get(back({ error: 'access_denied', error_description: '<b>canary</b>', state: STATE })), shown = await get(page);
        expect(answer.status).toBe(303);
        expect(offered).toEqual([{ state: STATE, refused: true }]);
        expect(shown.text).toContain('Nothing was connected');
        expect(await ended).toBe('taken');
    });

    it('goes on waiting when it could not be handed on', async () => {
        let broken = true;
        const { back, page, ended } = await begin({ take: async () => { if (broken) throw new Error('canary'); return true; } });
        expect(await get(back({ code: 'one', state: STATE }))).toMatchObject({ status: 400, text: expect.not.stringContaining('canary') });
        broken = false;
        expect((await get(back({ code: 'one', state: STATE }))).status).toBe(303);
        await get(page);
        expect(await ended).toBe('taken');
    });

    it.each([['stopped', 0], ['late', 30]] as const)('ends as %s and gives the address back', async (how, waitMs) => {
        const { back, stop, ended } = await begin(waitMs ? { waitMs } : {});
        if (!waitMs) stop.abort();
        expect(await ended).toBe(how);
        await expect(get(back({ code: 'late', state: STATE }))).rejects.toThrow();
    });

    it('says so when it is stopped in the moment it begins', async () => {
        const stop = new AbortController(), begun = listenForAnswer({ take: async () => true, signal: stop.signal });
        stop.abort();
        expect(await Promise.race([begun, new Promise((done) => { setTimeout(() => done('no word'), 2_000); })])).toBeNull();
    });

    it('does not begin when it was stopped before', async () => {
        expect(await listenForAnswer({ take: async () => true, signal: AbortSignal.abort() })).toBeNull();
    });
});

describe('what only the host knows of a sign-in', () => {
    it('is new each time, and the challenge is that of the word that redeems the code', () => {
        const [a, b] = [newSignIn(), newSignIn()];
        expect(new Set([a.state, a.verifier, a.challenge, b.state, b.verifier, b.challenge]).size).toBe(6);
        expect(createHash('sha256').update(a.verifier).digest('base64url')).toBe(a.challenge);
        for (const word of [a.state, a.verifier]) expect(word).toMatch(/^[\w-]{43}$/);
    });
    it('says yes to its own state, once', () => {
        const right = answersOnce(STATE);
        expect(['', 'guessed', `${STATE}x`, STATE.slice(1)].map(right)).toEqual([false, false, false, false]);
        expect([right(STATE), right(STATE)]).toEqual([true, false]);
    });
});
