/**
 * MODELS ON A PERSON'S OWN COMPUTER (Tynn #1610): what Ollama and LM Studio say they have, read into one shape. Pure: the
 * asking is main/local-servers.ts.
 */
export type LocalServer = 'ollama' | 'lmstudio';

/** Where each listens on this computer unless a person changed it. */
export const LOCAL_ADDRESS: Readonly<Record<LocalServer, string>> = { ollama: 'http://127.0.0.1:11434', lmstudio: 'http://127.0.0.1:1234' };

export interface LocalModel {
    /** The name a request asks for. */
    readonly name: string;
    /** On disk; `null` when the server does not say. */
    readonly sizeBytes: number | null;
    /** The most it can hold; `null` when the list does not say (Ollama's does not). */
    readonly maxContext: number | null;
    /** Ollama's: another one means another model under the same name. LM Studio has none. */
    readonly digest: string | null;
    /** Each copy in memory: the name that reaches it, and the context it was loaded with. */
    readonly loaded: readonly { readonly id: string; readonly context: number | null }[];
}

const field = (from: unknown, name: string): unknown => (typeof from === 'object' && from !== null ? (from as Record<string, unknown>)[name] : undefined);
const words = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value : null);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null);
const listed = (body: unknown): readonly unknown[] | null => { const list = field(body, 'models'); return Array.isArray(list) ? list : null; };

/** One of Ollama's that runs on somebody's servers and not here: said by the entry itself, or by its name. */
const elsewhere = (entry: unknown, name: string): boolean => words(field(entry, 'remote_host')) !== null || words(field(entry, 'remote_model')) !== null || /[:-]cloud$/i.test(name);

/** Ollama's `/api/tags`, with what `/api/ps` says is loaded. `null`: this is no list of models. */
export function ollamaModels(tags: unknown, ps?: unknown): LocalModel[] | null {
    const list = listed(tags);
    if (list === null) return null;
    const loaded = (listed(ps) ?? []).flatMap((entry) => { const id = words(field(entry, 'name')); return id === null ? [] : [{ id, context: count(field(entry, 'context_length')) }]; });
    return list.flatMap((entry) => {
        const name = words(field(entry, 'name'));
        if (name === null || elsewhere(entry, name)) return [];
        return [{ name, sizeBytes: count(field(entry, 'size')), maxContext: null, digest: words(field(entry, 'digest')), loaded: loaded.filter((l) => l.id === name) }];
    });
}

/** LM Studio's `/api/v1/models`. Not `/api/v0/models`: that one lists nothing while a model is loaded twice. `null`: no list of models. */
export function lmStudioModels(body: unknown): LocalModel[] | null {
    const list = listed(body);
    if (list === null) return null;
    return list.flatMap((entry) => {
        const name = words(field(entry, 'key')), copies = field(entry, 'loaded_instances');
        if (name === null || field(entry, 'type') !== 'llm') return [];
        const loaded = (Array.isArray(copies) ? copies : []).flatMap((copy) => { const id = words(field(copy, 'id')); return id === null ? [] : [{ id, context: count(field(field(copy, 'config'), 'context_length')) }]; });
        return [{ name, sizeBytes: count(field(entry, 'size_bytes')), maxContext: count(field(entry, 'max_context_length')), digest: null, loaded }];
    });
}

export type LocalAddress = { readonly ok: true; readonly address: string; readonly tries: readonly string[] } | { readonly ok: false; readonly reason: string };
const refused = (reason: string): LocalAddress => ({ ok: false, reason });

/**
 * AN ADDRESS A PERSON TYPED, as an origin. Without a port both servers' own are tried. What was typed is never repeated in a
 * refusal: a name and a password in it would be shown.
 */
export function readLocalAddress(typed: string): LocalAddress {
    const text = typed.trim();
    if (text === '') return refused('Type an address, for example 192.168.1.20.');
    const full = /^[a-z][a-z0-9+.-]*:[/][/]/i.test(text) ? text : `http://${text}`;
    let url: URL;
    try { url = new URL(full); } catch { return refused('This is not an address. It looks like 192.168.1.20 or http://192.168.1.20:11434.'); }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return refused('The address begins with http:// or https://.');
    if (url.username !== '' || url.password !== '') return refused('Leave the name and the password out of the address.');
    if (!/^[/](?:v1[/]?)?$/.test(url.pathname) || url.search !== '' || url.hash !== '') return refused('Only the computer and the port are needed, for example http://192.168.1.20:11434.');
    const address = url.origin;
    // URL drops a port that is the scheme's own (`:80`): typed, it is meant.
    const port = url.port !== '' || url.protocol === 'https:' || /^http:[/][/][^/]*:80(?:[/]|$)/i.test(full);
    return { ok: true, address, tries: port ? [address] : (Object.values(LOCAL_ADDRESS).map((own) => `${address}:${new URL(own).port}`)) };
}

/** Whether an address is this very computer: only there may Genie start a server, load a model or make a name. */
export function isThisComputer(address: string): boolean {
    let host: string;
    try { host = new URL(address).hostname.toLowerCase(); } catch { return false; }
    return host === 'localhost' || host === '[::1]' || /^127(?:[.][0-9]{1,3}){3}$/.test(host);
}
