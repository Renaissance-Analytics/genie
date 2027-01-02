/**
 * A GENIE UNDER TEST NEVER REACHES A PROVIDER (Tynn #874). On a test machine, and in a build made for a test, a call goes to the stand-in that
 * was given for that provider, and without one it is an error.
 *
 * WHERE THE STAND-INS ARE IS READ ONLY IN A BUILD MADE FOR A TEST (`GENIE_TEST_CLOUDS=1 npm run build:main`), which nothing that ships is: a key
 * goes out with each call, and no program or agent on somebody's computer may say where to. In any other build that code is not there; on a
 * test machine such a build reaches nobody (test/deploy-test-clouds.test.ts).
 */
import { request } from 'node:http';

declare const __GENIE_TEST_CLOUDS__: boolean | undefined;
type Env = Readonly<Record<string, string | undefined>>;

const HERE = /^http:[/][/]127[.]0[.]0[.]1:[0-9]+$/;

/** Null: this is no test. Else where the call goes, or an error. */
function atStandIn(url: string, env: Env): string | null {
    const of = new URL(url);
    if (typeof __GENIE_TEST_CLOUDS__ !== 'undefined' && __GENIE_TEST_CLOUDS__) {
        let at: unknown = null;
        try { at = (JSON.parse(env['GENIE_TEST_CLOUD_AT'] ?? '') as Record<string, unknown>)[of.host]; } catch { /* none was given */ }
        if (typeof at === 'string' && HERE.test(at)) return `${at}${of.pathname}${of.search}`;
    } else if (env['GENIE_TEST_MACHINE'] !== '1') return null;
    throw new Error(`There is no stand-in for ${of.host} here, and a Genie under test reaches no provider.`);
}

/** A stand-in is on this machine, so it is asked as this machine: no proxy, and a redirect is an answer, as on the real way. */
function askStandIn(to: string, host: string, init: RequestInit | undefined): Promise<Response> {
    return new Promise((answered, failed) => {
        const req = request(to, { method: init?.method ?? 'GET', agent: false, headers: { ...Object.fromEntries(new Headers(init?.headers)), 'x-stand-in-for': host }, ...(init?.signal ? { signal: init.signal } : {}) }, (res) => {
            const parts: Buffer[] = [];
            res.on('data', (part: Buffer) => { parts.push(part); });
            res.on('error', failed);
            res.on('end', () => {
                const status = res.statusCode ?? 0, empty = status === 204 || status === 205 || (status >= 300 && status < 400), headers = new Headers();
                for (const [name, value] of Object.entries(res.headers)) for (const one of [value ?? []].flat()) headers.append(name, one);
                try { answered(new Response(empty ? null : Buffer.concat(parts), { status, headers })); } catch (error) { failed(error); }
            });
        });
        req.on('error', failed);
        req.end(init?.body as string | Uint8Array | undefined);
    });
}

/** The way to a provider, past its stand-in where there has to be one. */
export function atTestClouds(send: typeof fetch, env: Env = process.env): typeof fetch {
    return async (input, init) => {
        const url = input instanceof Request ? input.url : String(input), to = atStandIn(url, env);
        if (to === null) return send(input, init);
        if (typeof __GENIE_TEST_CLOUDS__ !== 'undefined' && __GENIE_TEST_CLOUDS__) return askStandIn(to, new URL(url).host, init);
        throw new Error('There is no stand-in in this build.');
    };
}

/** The same for the page where a person signs in. */
export const pageAtTestClouds = (url: string, env: Env = process.env): string => atStandIn(url, env) ?? url;
