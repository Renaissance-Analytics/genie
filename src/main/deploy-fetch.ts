import { hostHttpsFetch, type HostHttpsOptions } from './host-https-fetch.js';

/**
 * THE WAY TO A PROVIDER (Tynn #874): the host's own network, so the machine's roots and its proxy count, as they do for Tynn and GitHub.
 * A redirect is an answer here and is never followed: a key goes out with each call, and deploy-session.ts says in words where that ends.
 */
export function deployFetch(options: Pick<HostHttpsOptions, 'machineRoots' | 'env' | 'proxyRoutes' | 'log'>): typeof fetch {
    const send = hostHttpsFetch({ ...options, streamResponse: true, redirectAsAnswer: true });
    return async (input, init) => {
        const body = init?.body ?? undefined;
        if (body !== undefined && typeof body !== 'string' && !(body instanceof Uint8Array)) throw new TypeError('A provider is sent text or bytes.');
        const answer = await send(input instanceof Request ? input.url : String(input), {
            method: (init?.method ?? 'GET') as 'GET', headers: { 'user-agent': 'Genie', accept: '*/*', ...Object.fromEntries(new Headers(init?.headers)) },
            ...(body === undefined ? {} : { body }), credentials: 'omit', redirect: 'error', signal: init?.signal ?? new AbortController().signal,
        });
        const empty = answer.status === 204 || answer.status === 205 || (answer.status >= 300 && answer.status < 400);
        if (empty) await answer.body?.cancel();
        return new Response(empty ? null : answer.body ?? null, { status: answer.status, headers: answer.headers.all() });
    };
}
