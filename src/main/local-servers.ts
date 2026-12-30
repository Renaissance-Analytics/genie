import { LOCAL_ADDRESS, lmStudioModels, ollamaModels, type LocalModel, type LocalServer } from '../core/local-models.js';

/**
 * LOOKING FOR OLLAMA AND LM STUDIO (Tynn #1610). It only reads: no request here loads, downloads or changes anything.
 *
 * - `running`: it is that server, with its models.
 * - `absent`: nobody listens there. On this computer that is "not started" or "not installed".
 * - `silent`: somebody takes the connection and says nothing in time. Not "absent": a server that loads a model can be slow.
 * - `locked`: it wants a key.
 * - `other`: something else answers.
 */
export type FoundServer =
    | { readonly kind: 'running'; readonly server: LocalServer; readonly address: string; readonly version: string | null; readonly models: readonly LocalModel[] }
    | { readonly kind: 'absent' | 'silent' | 'locked' | 'other'; readonly address: string };

export interface LookLimits { readonly timeoutMs?: number; readonly maxBytes?: number }

type Answer = { readonly kind: 'json'; readonly body: unknown } | { readonly kind: 'absent' | 'silent' | 'locked' | 'other' };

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

async function asOllama(address: string, limits: LookLimits): Promise<FoundServer> {
    const [said, tags] = await Promise.all([read(`${address}/api/version`, limits), read(`${address}/api/tags`, limits)]);
    if (said.kind !== 'json') return { kind: said.kind, address };
    if (tags.kind !== 'json') return { kind: tags.kind, address };
    const version = (said.body as { version?: unknown } | null)?.version;
    if (typeof version !== 'string' || ollamaModels(tags.body) === null) return { kind: 'other', address };
    const ps = await read(`${address}/api/ps`, limits);
    return { kind: 'running', server: 'ollama', address, version, models: ollamaModels(tags.body, ps.kind === 'json' ? ps.body : undefined) ?? [] };
}

async function asLmStudio(address: string, limits: LookLimits): Promise<FoundServer> {
    const said = await read(`${address}/api/v1/models`, limits);
    if (said.kind !== 'json') return { kind: said.kind, address };
    const models = lmStudioModels(said.body);
    return models === null ? { kind: 'other', address } : { kind: 'running', server: 'lmstudio', address, version: null, models };
}

const AS: Readonly<Record<LocalServer, typeof asOllama>> = { ollama: asOllama, lmstudio: asLmStudio };

/** Which of the two is at an address. LM Studio is asked second: it answers Ollama's addresses too, with a message. */
export async function lookForServer(address: string, limits: LookLimits = {}): Promise<FoundServer> {
    const first = await asOllama(address, limits);
    return first.kind === 'other' ? asLmStudio(address, limits) : first;
}

/** Both on this computer, each at its own port and only as itself. */
export function findLocalServers({ ports = LOCAL_ADDRESS, ...limits }: LookLimits & { readonly ports?: Readonly<Record<LocalServer, string>> } = {}): Promise<Array<{ readonly server: LocalServer; readonly found: FoundServer }>> {
    return Promise.all((['ollama', 'lmstudio'] as const).map(async (server) => ({ server, found: await AS[server](ports[server], limits) })));
}
