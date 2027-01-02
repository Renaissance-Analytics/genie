import type { Applied, ApplyPorts, ProviderAdapter, ProviderStep } from '../../src/main/deploy-provider.js';
import { ProviderSessions } from '../../src/main/deploy-session.js';

/**
 * A CHANGE WITHOUT A CLEAR ANSWER, THROUGH THE HOST'S REAL SESSION (Tynn #874). Nobody may take one of these for "failed": a cleanup would
 * then begin by itself. Its `fetch` answers from a table of "METHOD address" and knows no other: nothing leaves this computer.
 */
const UNCLEAR: Readonly<Record<string, () => Response>> = {
    'no answer': () => { throw new TypeError('fetch failed'); },
    'a connection cut in the middle': () => {
        let begun = false;
        return new Response(new ReadableStream({ pull(to) { if (begun) { to.error(new TypeError('terminated')); return; } begun = true; to.enqueue(new TextEncoder().encode('{"id":')); } }), { status: 200 });
    },
    'an answer nobody describes': () => new Response('<html>made</html>', { status: 200 }),
};
export const UNCLEAR_ANSWERS = Object.keys(UNCLEAR);

export async function unclear(what: string, run: {
    readonly adapter: ProviderAdapter; readonly step: ProviderStep; readonly ports: ApplyPorts; readonly now: number;
    readonly signIn: { readonly how: 'key' | 'browser'; readonly kept: string };
    /** The one change, as "METHOD address". */ readonly change: string;
    readonly reads: Readonly<Record<string, { readonly status?: number; readonly body: unknown }>>;
}): Promise<{ readonly done: Applied; readonly changes: number }> {
    let changes = 0, kept = run.signIn.kept;
    const answers: typeof fetch = async (input, init) => {
        const url = new URL(String(input)), call = `${init?.method ?? 'GET'} ${url.origin}${url.pathname}`;
        if (call === run.change) { changes += 1; return UNCLEAR[what]!(); }
        const read = run.reads[call];
        if (!read) throw new Error(`no stand-in for ${call}`);
        return new Response(JSON.stringify(read.body), { status: read.status ?? 200 });
    };
    const sessions = new ProviderSessions({ fetch: answers, now: () => run.now, run: async () => { throw new Error('no tool'); }, markKey: 'a-key-of-this-test' });
    const account = { accountId: 'acc-1', how: run.signIn.how, signIn: 'sign-1', identity: null, kept: { read: async () => ({ ok: true as const, kept }), write: async (next: string) => { kept = next; return { ok: true as const }; } } };
    return { done: await sessions.apply(run.adapter, account, run.step, run.ports, new AbortController().signal), changes };
}
