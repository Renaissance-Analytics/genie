import { PARENT_TOOL_CALL_META } from './stream-event.js';

/**
 * A CLAUDE ACCOUNT THAT WORKS WITH AN API KEY (Tynn #1452), the parts that need no machine. The key itself is only ever in the computer's
 * keychain (main/account-keys.ts), in the call that brings it there, and in the environment of the Claude Code it is started for.
 */

/** What a window asks to do with a key it sends beside this, never in it: a new account, or another key for one there is. */
export type AccountKeyRequest = { readonly kind: 'add'; readonly label: string } | { readonly kind: 'replace'; readonly id: string };
/** `id`: the account the key is kept for. */
export type KeepKeyResult = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly reason: string };

/** What is known of an account's key, never the key. `refused`: Anthropic did not take it the last time it was used. */
export type AccountKeyState = { readonly state: 'kept' } | { readonly state: 'locked' | 'missing' | 'refused'; readonly reason: string };

/** The most the keychain holds on every system (main/keychain.ts). */
const MAX_KEY_CHARS = 1280;
/** One of a few letters would be found, and taken out, in ordinary words. */
const MIN_KEY_CHARS = 12;

/** Why this cannot be an API key, in words that do not repeat it; `null`: it may be one. What a good one looks like is Anthropic's to say. */
export function keyProblem(typed: string): string | null {
    const key = typed.trim();
    if (key === '') return 'Paste the API key first.';
    if (/[\x00-\x20\x7f-\xa0]/.test(key)) return 'An API key is one word, with no space or line break in it.';
    if (key.length > MAX_KEY_CHARS) return 'This is too long to be an API key.';
    if (/^sk-ant-oat/i.test(key)) return 'This is the token of a subscription sign-in, not an API key. Choose Subscription for that account.';
    if (/^sk-ant-admin/i.test(key)) return 'This is an admin key: it manages an organization, and Claude does not answer to it. Make an API key in the Claude Console.';
    if (key.length < MIN_KEY_CHARS) return 'This is too short to be an API key.';
    return null;
}

/** The request as a window sent it; `null` for anything else. Only these fields are kept: a key among them goes no further. */
export function accountKeyRequestOf(value: unknown): AccountKeyRequest | null {
    if (typeof value !== 'object' || value === null) return null;
    const { kind, label, id } = value as Record<string, unknown>;
    if (kind === 'add') { const name = typeof label === 'string' ? label.trim() : ''; return name === '' ? null : { kind: 'add', label: name }; }
    return kind === 'replace' && typeof id === 'string' && id !== '' ? { kind: 'replace', id } : null;
}

/** Said before a switch to such an account. */
export const KEY_NOTES: readonly string[] = ['Take Over does not open on an account with an API key.', 'Commands an agent runs on this account can read the key.'];

/** Why an agent on such an account stands still. */
export const keyRefusedWords = (label: string): string => `Anthropic refused the API key of ${label}.`;

/** What stands where a key was. */
export const COVERED = '[API key]';

/**
 * THE KEYS IN USE (Tynn #1452). An agent's commands can read the key it runs on, so an agent can repeat it: in its chat, in mail, in a
 * handoff. Genie takes each of these out of whatever comes from an agent. One that was replaced stays here: agents may still run on it.
 */
const known = new Set<string>();
export function rememberKey(key: string): void { if (key.length >= MIN_KEY_CHARS) known.add(key); }

function without(value: unknown, keys: readonly string[]): unknown {
    if (typeof value === 'string') return keys.reduce((text, key) => (text.includes(key) ? text.split(key).join(COVERED) : text), value);
    if (Array.isArray(value)) {
        const next = value.map((one) => without(one, keys));
        return next.some((one, i) => one !== value[i]) ? next : value;
    }
    if (typeof value !== 'object' || value === null) return value;
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return value;
    const entries = Object.entries(value), next = entries.map(([name, one]) => [without(name, keys) as string, without(one, keys)] as const);
    return next.some(([name, one], i) => name !== entries[i]![0] || one !== entries[i]![1]) ? Object.fromEntries(next) : value;
}
/** The longest first: one key may begin like another. */
const longestFirst = (keys: Iterable<string>): string[] => [...new Set(keys)].sort((a, b) => b.length - a.length);

/** The same, without any key Genie knows. What has none comes back as it is, the same object. */
export function maskKeys<T>(value: T): T { return known.size === 0 ? value : without(value, longestFirst(known)) as T; }

/** How much of the end of `text` could be the beginning of a key. */
function opens(text: string, keys: readonly string[]): number {
    for (let n = Math.min(text.length, Math.max(...keys.map((key) => key.length)) - 1); n > 0; n -= 1) {
        const end = text.slice(-n);
        if (keys.some((key) => key.length > n && key.startsWith(end))) return n;
    }
    return 0;
}

type Chunk = { readonly sessionUpdate: string; readonly messageId?: unknown; readonly _meta?: Readonly<Record<string, unknown>>; readonly content: { readonly text: string } };
/** Words that come in pieces: the agent's, and what it thinks. */
const isChunk = (update: unknown): update is Chunk => {
    const u = update as { sessionUpdate?: unknown; content?: { text?: unknown } } | null;
    return typeof u?.sessionUpdate === 'string' && u.sessionUpdate.endsWith('_chunk') && typeof u.content?.text === 'string';
};
type Handler = (...args: never[]) => unknown;

/**
 * WHAT A SESSION SAYS, WITHOUT THE KEY IT RUNS ON: every event of its driver goes through here before Genie sees it. A key can come in two
 * pieces of a streamed message, so the end of a piece that could begin one waits for the next, or for anything else that happens. What one
 * speaker says next is after what it said: its thought is said to the end before its message goes on. Two helpers talk at the same time, so
 * a piece of one does not end the other's.
 */
export function coverKey<E extends object>(key: string, events: E): E {
    rememberKey(key);
    const held = new Map<string, { readonly speaker: unknown; readonly chunk: Chunk }>();
    const handlers = events as Readonly<Record<string, Handler | undefined>>;
    const pass = (name: string, args: readonly unknown[]): unknown => handlers[name]?.(...args as never[]);
    const release = (before?: { readonly stream: string; readonly speaker: unknown }): void => {
        for (const [stream, { speaker, chunk }] of [...held]) if (before === undefined || (speaker === before.speaker && stream !== before.stream)) { held.delete(stream); pass('onUpdate', [chunk]); }
    };
    const update = (one: unknown): unknown => {
        if (!isChunk(one)) { release(); return pass('onUpdate', [maskKeys(one)]); }
        const keys = longestFirst([key, ...known]), speaker = one._meta?.[PARENT_TOOL_CALL_META], stream = `${String(speaker ?? '')} ${one.sessionUpdate} ${String(one.messageId ?? '')}`;
        release({ stream, speaker });
        const text = without((held.get(stream)?.chunk.content.text ?? '') + one.content.text, keys) as string;
        const waits = opens(text, keys), now = text.slice(0, text.length - waits);
        if (waits === 0) held.delete(stream); else held.set(stream, { speaker, chunk: { ...one, content: { ...one.content, text: text.slice(-waits) } } });
        return now === '' && one.content.text !== '' ? undefined : pass('onUpdate', [{ ...without(one, keys) as Chunk, content: { ...one.content, text: now } }]);
    };
    return Object.fromEntries(Object.keys(events).filter((name) => handlers[name] !== undefined).map((name) => [name, name === 'onUpdate' ? update : (...args: unknown[]) => {
        // A line for the log can come in the middle of a word; anything else is after what was said.
        if (name !== 'onStderr') release();
        return pass(name, args.map(maskKeys));
    }])) as E;
}
