import { LOCAL_ADDRESS, readLocalAddress, type LocalServer } from '../core/local-models.js';
import { askLocal, type LocalAnswer } from './local-http.js';
import { lookForServer } from './local-servers.js';

/**
 * THE BUTTON "TEST" OF A MODEL SERVER (Tynn #1610): what is there, or why nothing is and what to do about it. It loads nothing:
 * on a computer that is shared that can push out the model somebody else is using.
 */
export interface ServerModel {
    readonly name: string;
    /** Whether it can use tools: without them it is no agent. `null`: the server does not say. */
    readonly tools: boolean | null;
    readonly maxContext: number | null;
}
export type ServerTried =
    | { readonly ok: true; readonly address: string; readonly server: LocalServer; readonly version: string | null; readonly models: readonly ServerModel[] }
    /** `steps`: how its maker says it is opened to the network, on each system. `warning`: what that opens. */
    | { readonly ok: false; readonly what: string; readonly cure: string; readonly steps?: readonly OpenStep[]; readonly warning?: string };
export interface OpenStep { readonly where: string; readonly how: string }
export interface TryOptions { readonly key?: string; readonly timeoutMs?: number; readonly roots?: () => readonly string[] }

const field = (from: unknown, name: string): unknown => (typeof from === 'object' && from !== null ? (from as Record<string, unknown>)[name] : undefined);
const bodyOf = (said: LocalAnswer): unknown => { if (said.kind !== 'answer' || said.status !== 200) return null; try { return JSON.parse(said.body.toString('utf8')); } catch { return null; } };
const count = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
const failed = (what: string, cure: string, more: { readonly steps?: readonly OpenStep[]; readonly warning?: string } = {}): ServerTried => ({ ok: false, what, cure, ...more });
/** Read on 2026-12-30: Ollama's documentation and its app's own switch, LM Studio's documentation. */
const OLLAMA: readonly OpenStep[] = [
    { where: 'Windows or Mac', how: 'In the settings of the Ollama app, turn on Expose Ollama to the network. Newer versions call it Share with other devices.' },
    { where: 'Linux', how: 'Run "sudo systemctl edit ollama.service", write Environment="OLLAMA_HOST=0.0.0.0" under [Service], then run "sudo systemctl restart ollama".' },
];
const LM_STUDIO = 'In LM Studio, under Developer, Server Settings, turn on Serve on Local Network.';
function opening(port: string): { readonly steps: readonly OpenStep[]; readonly warning: string } {
    if (port === new URL(LOCAL_ADDRESS.ollama).port) return { steps: OLLAMA, warning: 'Ollama then answers everybody on that network, without a key.' };
    if (port === new URL(LOCAL_ADDRESS.lmstudio).port) return { steps: [{ where: 'LM Studio', how: LM_STUDIO }], warning: 'It then answers everybody on that network, unless you turn on Require Authentication there and type its key here.' };
    return { steps: [...OLLAMA.map((s) => ({ ...s, where: `Ollama on ${s.where}` })), { where: 'LM Studio', how: LM_STUDIO }], warning: 'It then answers everybody on that network. Ollama asks nobody for a key.' };
}
const PORTS = `Ollama's port is usually ${new URL(LOCAL_ADDRESS.ollama).port}, LM Studio's ${new URL(LOCAL_ADDRESS.lmstudio).port}.`;
/** Asked at the same time about its models. */
const AT_ONCE = 4;

/** Why an address did not answer as a model server, in words for the person. */
export function whyNot(address: string, said: LocalAnswer, withKey: boolean): ServerTried {
    const { hostname, port, protocol } = new URL(address), at = port || (protocol === 'https:' ? '443' : '80');
    if (said.kind === 'absent' && said.how === 'name') return failed(`There is no computer with the name ${hostname}.`, 'Look at how it is written, or type its number, for example 192.168.1.20.');
    if (said.kind === 'absent' && said.how === 'refused') return failed(`${hostname} is there, but nothing answers on port ${at}.`, 'The program is not running there, or it listens only to its own computer.', opening(at));
    // Nobody took the connection. A computer's firewall says nothing, whether or not a program listens behind it.
    if (said.kind === 'silent' && !said.connected) return failed(`There is no connection to ${hostname}.`, `Most often its firewall does not let port ${at} through: allow that port there. Look at the address too, and whether the computer is on. The program there must also be open to the network.`, opening(at));
    if (said.kind === 'absent') return failed(`There is no way from here to ${hostname}.`, 'Look at the address, and whether both computers are on the same network.');
    if (said.kind === 'silent') return failed(`${hostname} takes the connection on port ${at}, but does not answer.`, 'It may be busy with a model. Try again in a moment, or start the program there again.');
    if (said.kind === 'untrusted') return failed(`This computer does not trust the certificate of ${hostname}.`, 'Install the certificate of your company or of that server on this computer, then try again.');
    if (said.kind !== 'answer') return protocol === 'https:' ? failed(`${hostname} does not speak https on port ${at}.`, `Try http://${hostname}:${at}.`) : failed(`${hostname} breaks the connection on port ${at}.`, `Look at the port. ${PORTS}`);
    if (said.status === 401 || said.status === 403) return withKey ? failed(`${hostname} does not take this key.`, 'Type the key again, or make a new one on that server.') : failed(`${hostname} wants a key.`, 'Type the key that server gave you.');
    if (said.status >= 300 && said.status < 400) return failed(`${hostname} sends on to another address, and Genie does not follow.`, 'Type the address the server really has.');
    return failed(`Something answers on port ${at} of ${hostname}, but it is neither Ollama nor LM Studio.`, `Look at the port. ${PORTS}`);
}

/** Whether each of Ollama's can use tools: asked one by one, a few at a time. */
async function ollamaDetails(address: string, names: readonly string[], ask: (path: string, body?: string) => Promise<LocalAnswer>): Promise<ServerModel[]> {
    const out: ServerModel[] = [], left = names.map((name, i) => ({ name, i }));
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
        for (let one = left.shift(); one; one = left.shift()) {
            const show = bodyOf(await ask('/api/show', JSON.stringify({ model: one.name }))), can = field(show, 'capabilities'), info = field(show, 'model_info');
            out[one.i] = { name: one.name, tools: Array.isArray(can) ? can.includes('tools') : null, maxContext: count(field(info, `${String(field(info, 'general.architecture'))}.context_length`)) };
        }
    }));
    return out;
}

/** Never throws. The key goes to this address and to no other. */
export async function tryServer(typed: string, { key, timeoutMs = 5_000, roots }: TryOptions = {}): Promise<ServerTried> {
    const read = readLocalAddress(typed);
    if (!read.ok) return failed(read.reason, '');
    const headers = key ? { authorization: `Bearer ${key}` } : {}, limits = { timeoutMs, headers, ...(roots === undefined ? {} : { roots }) };
    let first: ServerTried | null = null;
    for (const address of read.tries) {
        const ask = (path: string, body?: string): Promise<LocalAnswer> => askLocal(address + path, { ...limits, ...(body === undefined ? {} : { method: 'POST', body }) });
        const said = await ask('/api/version'), reached = said.kind === 'answer' && ![401, 403].includes(said.status) && !(said.status >= 300 && said.status < 400);
        const found = reached ? await lookForServer(address, limits) : null;
        if (found?.kind !== 'running') { first ??= whyNot(address, found?.kind === 'locked' ? { kind: 'answer', status: 401, body: Buffer.alloc(0) } : said, key !== undefined && key !== ''); continue; }
        const names = found.models.map((m) => m.name);
        if (found.server === 'ollama') {
            const version = field(bodyOf(said), 'version');
            return { ok: true, address, server: 'ollama', version: typeof version === 'string' ? version : null, models: await ollamaDetails(address, names, ask) };
        }
        const list = field(bodyOf(await ask('/api/v1/models')), 'models'), entries: readonly unknown[] = Array.isArray(list) ? list : [];
        return { ok: true, address, server: 'lmstudio', version: null, models: found.models.map((m) => { const can = field(field(entries.find((e) => field(e, 'key') === m.name), 'capabilities'), 'trained_for_tool_use'); return { name: m.name, tools: typeof can === 'boolean' ? can : null, maxContext: m.maxContext }; }) };
    }
    return first!;
}
