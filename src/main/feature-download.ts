import { Agent, request } from 'node:https';
import { Readable } from 'node:stream';
import type { ProxyRoute } from '../core/proxy-answer.js';
import { rootsOfThisMachine } from './host-https-fetch.js';
import { ended } from './spawn-exec.js';

export interface DownloadLimits {
    /** The only hosts this may be asked of or sent on to (Tynn #984). Absent = any public one. */
    readonly hosts?: readonly string[];
    /** No answer by then is none: for a question a page waits on (Tynn #984). Absent = as long as a big installer may take. */
    readonly timeoutMs?: number;
    /** Ends it, also while its bytes come in (Tynn #1369). */
    readonly signal?: AbortSignal | undefined;
}

/** Public, checksum-verified installer downloads. Carries no cookies or account credentials across redirects. */
export function featureDownload(options: { proxyRoutes(url: string): readonly ProxyRoute[]; env?: NodeJS.ProcessEnv }) {
    const env = options.env ?? process.env;
    const agents = new Map<string, Agent>();
    const send = (url: string, agent: Agent, limits: DownloadLimits, hops = 0): Promise<Response> => new Promise((resolve, reject) => {
        let target: URL;
        try { target = publicDownloadTarget(url, limits); } catch (error) { reject(error); return; }
        const { signal } = limits, late = AbortSignal.timeout(limits.timeoutMs ?? 30 * 60_000);
        const ask = request(target, { method: 'GET', headers: { 'User-Agent': 'Genie installer', 'Accept-Encoding': 'identity' }, agent, rejectUnauthorized: true, signal: signal ? AbortSignal.any([signal, late]) : late }, res => {
            const status = res.statusCode ?? 0;
            if (status >= 300 && status < 400) {
                const location = res.headers.location; res.destroy();
                try {
                    if (!location || hops >= 5) throw new Error('The installer download sent an unusable redirect.');
                    const next = publicDownloadTarget(new URL(location, target).href, limits);
                    // Resolve the OS proxy for the new target, too. No Authorization/cookie is ever supplied here.
                    resolve(download(next.href, limits, hops + 1));
                } catch (error) { reject(error); }
                return;
            }
            try {
                const headers = new Headers();
                for (const [key, value] of Object.entries(res.headers)) if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
                const body = status === 204 || status === 205 || status === 304 ? null : Readable.toWeb(res) as ReadableStream<Uint8Array>;
                resolve(new Response(body, { status, headers }));
            } catch (error) { res.destroy(); reject(error); }
        });
        ask.on('error', (error) => { reject(signal?.aborted ? ended() : error); }); ask.end();
    });
    const download = async (url: string, limits: DownloadLimits, hops = 0): Promise<Response> => {
        publicDownloadTarget(url, limits);
        const explicit = Object.entries(env).some(([key, value]) => key.toUpperCase() === 'HTTPS_PROXY' && !!value);
        const routes = explicit ? [{ kind: 'direct' as const }] : options.proxyRoutes(url);
        let failure: unknown = new Error('The OS supplied no route for this download.');
        for (const route of routes) {
            if (route.kind === 'unsupported') { failure = new Error('The OS proxy for this download is not supported.'); continue; }
            const key = explicit ? 'environment' : JSON.stringify(route);
            let agent = agents.get(key);
            if (!agent) {
                const noProxy = Object.fromEntries(Object.entries(env).filter(([name]) => name.toUpperCase() === 'NO_PROXY'));
                const proxyEnv = explicit ? { ...env } : route.kind === 'proxy' ? { ...noProxy, HTTPS_PROXY: `${route.scheme}://${route.host}:${route.port}` } : {};
                agent = new Agent({ ca: [...rootsOfThisMachine()], rejectUnauthorized: true, proxyEnv } as ConstructorParameters<typeof Agent>[0]);
                agents.set(key, agent);
            }
            try { return await send(url, agent, limits, hops); } catch (error) {
                failure = error;
                // A certificate failure never grants a different route, as in the host's authenticated HTTPS port.
                const code = String((error as { code?: unknown } | null)?.code ?? '');
                const routeFailure = ['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE'].includes(code) || code.startsWith('ERR_PROXY');
                if (route.kind === 'direct' || !routeFailure) throw error;
            }
        }
        throw failure;
    };
    return async (url: string, limits: DownloadLimits = {}): Promise<Response> => {
        if (limits.timeoutMs === undefined) return download(url, limits);
        // The signal does not end a request that still waits for its proxy to connect it: that one is left here.
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('No answer in time.')), limits.timeoutMs); });
        try { return await Promise.race([download(url, limits), late]); } finally { clearTimeout(timer); }
    };
}

export function publicDownloadTarget(url: string, { hosts }: DownloadLimits = {}): URL {
    const target = new URL(url);
    if (target.protocol !== 'https:' || target.username || target.password) throw new Error('Installer downloads require HTTPS without URL credentials.');
    if (hosts !== undefined && !hosts.includes(target.hostname)) throw new Error(`${target.hostname} is not one of the hosts this comes from.`);
    return target;
}
