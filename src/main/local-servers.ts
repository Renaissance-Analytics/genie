import { LOCAL_ADDRESS, lmStudioModels, ollamaModels, type LocalModel, type LocalServer } from '../core/local-models.js';

/**
 * LOOKING FOR OLLAMA AND LM STUDIO (Tynn #1610). It asks for the list of models and for nothing else: no request here loads,
 * downloads or changes anything. Its callers ask only once the person switched local models on, or pressed "Look there".
 *
 * - `running`: it is that server, with its models.
 * - `absent`: nobody listens there. On this computer that is "not started" or "not installed".
 * - `silent`: somebody takes the connection and says nothing in time. Not "absent": a server that loads a model can be slow.
 * - `locked`: it wants a key.
 * - `untrusted`: its certificate is not one this computer trusts.
 * - `other`: something else answers.
 */
export type FoundServer =
    | { readonly kind: 'running'; readonly server: LocalServer; readonly address: string; readonly models: readonly LocalModel[] }
    | { readonly kind: 'absent' | 'silent' | 'locked' | 'untrusted' | 'other'; readonly address: string };

export interface LookLimits { readonly timeoutMs?: number; readonly maxBytes?: number; /** The certificates to trust. Tests name theirs. */ readonly roots?: () => readonly string[] }

type Answer = { readonly kind: 'json'; readonly body: unknown } | { readonly kind: 'absent' | 'silent' | 'locked' | 'untrusted' | 'other' };

/** One GET, never sent on to another address, ended at the limit of time or size. */
async function read(url: string, { timeoutMs = 5_000, maxBytes = 8 * 1_048_576 }: LookLimits): Promise<Answer> {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
        const answer = await fetch(url, { redirect: 'manual', credentials: 'omit', signal });
        if (answer.status !== 200 || answer.body === null) { await answer.body?.cancel(); return { kind: answer.status === 401 || answer.status === 403 ? 'locked' : 'other' }; }
        const parts: Uint8Array[] = [];
        let size = 0;
        // Leaving the loop ends the request.
        for await (const part of answer.body as unknown as AsyncIterable<Uint8Array>) { size += part.byteLength; if (size > maxBytes) return { kind: 'other' }; parts.push(part); }
        try { return { kind: 'json', body: JSON.parse(Buffer.concat(parts).toString('utf8')) }; } catch { return { kind: 'other' }; }
    } catch {
        return { kind: signal.aborted ? 'silent' : 'absent' };
    }
}

const LIST: Readonly<Record<LocalServer, { readonly path: string; readonly models: (body: unknown) => LocalModel[] | null }>> = {
    ollama: { path: '/api/tags', models: ollamaModels },
    lmstudio: { path: '/api/v1/models', models: lmStudioModels },
};

async function ask(server: LocalServer, address: string, limits: LookLimits): Promise<FoundServer> {
    const said = await read(`${address}${LIST[server].path}`, limits);
    if (said.kind !== 'json') return { kind: said.kind, address };
    const models = LIST[server].models(said.body);
    return models === null ? { kind: 'other', address } : { kind: 'running', server, address, models };
}

/** Which of the two is at an address. LM Studio is asked second: it answers Ollama's address too, with a message and no list. */
export async function lookForServer(address: string, limits: LookLimits = {}): Promise<FoundServer> {
    const first = await ask('ollama', address, limits);
    return first.kind === 'other' ? ask('lmstudio', address, limits) : first;
}

/** Both on this computer, each at its own port and only as itself. */
export function findLocalServers({ ports = LOCAL_ADDRESS, ...limits }: LookLimits & { readonly ports?: Readonly<Record<LocalServer, string>> } = {}): Promise<Array<{ readonly server: LocalServer; readonly found: FoundServer }>> {
    return Promise.all((['ollama', 'lmstudio'] as const).map(async (server) => ({ server, found: await ask(server, ports[server], limits) })));
}
