import { warmLockIdentity } from '@particle-academy/prism-harness';
import { InMemoryTransport, ToolDefinition, type JsonObject } from '@particle-academy/prism-mcp-server';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { agentRecord, mintAgentId, threadKeyFor } from '../src/core/identity.js';
import { putBackMissed } from '../src/core/put-back.js';
import { readWholeHistory, ThreadStore } from '../src/core/thread-store.js';
import { recordLate } from '../src/core/unsaved-chat.js';
import { Keychain, type KeyringModule } from '../src/main/keychain.js';
import { genieMcpServer } from '../src/main/mcp-server.js';
import type { Registration } from '../src/main/mcp-tools.js';
import { SessionHost } from '../src/main/session-host.js';

/**
 * Tynn #1452: an agent on an account with an API key can read that key, and may repeat it. Whatever way it comes to Genie, Genie takes it
 * out before it keeps, shows or sends it. Every key here is made up, and each test has its own: what is covered once stays covered.
 */
const rules = () => import('../src/core/account-key.js');
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

let dir: string;
// As the host does before it takes work (genie-host.ts): on Windows the first write to any chat otherwise starts a PowerShell program
// that reads this machine's boot, and waits for it, 5 s on a test machine: all the time the first test here has.
beforeAll(async () => { await warmLockIdentity(); }, 30_000);
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'genie-1452-covered-')); });
afterEach(() => { rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

describe('what an agent hands to Genie through its tools (Tynn #1452)', () => {
    /** One call of a tool, as an agent makes it over the real door; what the tool was given. */
    const called = async (name: string, args: JsonObject): Promise<string> => {
        const given: JsonObject[] = [], transport = new InMemoryTransport();
        const tool: Registration = { definition: new ToolDefinition(name, 'A stand-in', { type: 'object', properties: {} }), handler: (a: JsonObject) => { given.push(a); return { text: 'ok', isError: false }; } };
        const server = genieMcpServer({ registrations: [tool], transport });
        await server.start();
        try { await transport.request({ method: 'tools/call', params: { name, arguments: args, _meta: META } }); } finally { await server.stop(); }
        expect(given).toHaveLength(1);
        return JSON.stringify(given[0]);
    };
    const MAIL = (key: string): JsonObject => ({ action: 'send', to: 'bolt', body: `use ${key} for it` });
    const HANDOFF = (key: string): JsonObject => ({ handoff: { did: ['set it up'], next: [`the key is ${key}`] } });
    it.each([['its mail to another agent', 'agentinbox', MAIL], ['its handoff', 'imDone', HANDOFF]] as const)('%s has no key in it', async (_what, tool, args) => {
        const key = `made-up-key-for-${tool}-1452`;
        // CONTROL: a word nobody said is a key goes through as it is, so the tool is really reached with it.
        expect(await called(tool, args(key))).toContain(key);
        (await rules()).rememberKey(key);
        const given = await called(tool, args(key));
        expect(given).not.toContain(key);
        expect(given).toContain('[API key]');
    });
});

describe('what a helper of the agent prints (Tynn #1452)', () => {
    const KEY = 'made-up-key-for-helpers-1452';
    const cover = async () => { const seen: unknown[] = [], { coverKey } = await rules(); return { seen, events: coverKey(KEY, { onUpdate: (u: unknown) => { seen.push(u); }, onTurnEnd: (o: unknown) => { seen.push(o); } }) }; };
    /** `parent`: the call that started the helper; none is the agent itself. */
    const says = (messageId: string, text: string, parent?: string, sessionUpdate = 'agent_message_chunk') => ({ sessionUpdate, messageId, content: { type: 'text', text }, ...(parent ? { _meta: { 'particle.academy/parent_tool_call_id': parent } } : {}) });
    it('a command a helper ran is covered as one of the agent’s own', async () => {
        const { events, seen } = await cover();
        const ran = (rawOutput: string) => ({ sessionUpdate: 'tool_call_update', toolCallId: 'h', _meta: { 'particle.academy/parent_tool_call_id': 'p' }, rawOutput });
        events.onUpdate(ran(`key: ${KEY}`));
        expect(seen).toEqual([ran('key: [API key]')]);
    });
    it('two that speak at once: each one’s words stay its own, and neither has the key', async () => {
        const { events, seen } = await cover();
        events.onUpdate(says('a', `one ${KEY.slice(0, 9)}`, 'call-1'));
        events.onUpdate(says('b', `two ${KEY.slice(0, 5)}`, 'call-2'));
        events.onUpdate(says('a', `${KEY.slice(9)} end`, 'call-1'));
        events.onUpdate(says('b', `${KEY.slice(5)} end`, 'call-2'));
        events.onTurnEnd({ isError: false });
        const of = (id: string) => seen.filter((u) => (u as { messageId?: string }).messageId === id).map((u) => (u as ReturnType<typeof says>).content.text).join('');
        expect([of('a'), of('b')]).toEqual(['one [API key] end', 'two [API key] end']);
    });
    it.each([['the agent itself', undefined], ['a helper', 'call-1']] as const)('%s: a thought that ends as a key begins is said to its end before the message after it', async (_who, parent) => {
        const { events, seen } = await cover();
        events.onUpdate(says('t', 'I look at the for', parent, 'agent_thought_chunk'));
        events.onUpdate(says('t', 'm', parent, 'agent_thought_chunk'));
        // CONTROL: a key begins with that last letter, so it is waited for.
        expect(seen).toHaveLength(1);
        events.onUpdate(says('a', 'Here it is.', parent));
        events.onTurnEnd({ isError: false });
        const order: Array<[string, string]> = [];
        for (const u of seen as Array<Partial<ReturnType<typeof says>>>) {
            const last = order.at(-1), text = u.content?.text ?? '';
            if (u.sessionUpdate !== undefined && last?.[0] === u.sessionUpdate) last[1] += text; else order.push([u.sessionUpdate ?? 'the turn ended', text]);
        }
        expect(order).toEqual([['agent_thought_chunk', 'I look at the form'], ['agent_message_chunk', 'Here it is.'], ['the turn ended', '']]);
    });
});

describe('an old chat while the keychain does not answer (Tynn #1452)', () => {
    const THREAD = '0f8fad5b-d9cb-469f-a165-70867728950e', DAY = 24 * 60 * 60_000, KEY = 'made-up-key-behind-a-lock-1452';
    /** A chat whose middle Genie missed, in which the agent said the key; the file is where Claude Code keeps it. */
    const missed = async (home: string) => {
        const T = Date.now() - 20 * DAY, iso = (at: number) => new Date(at).toISOString(), end = String.fromCharCode(10);
        const line = (type: 'user' | 'assistant', at: number, text: string) => ({ parentUuid: null, isSidechain: false, type, uuid: 'u', promptSource: 'sdk', sessionId: THREAD, timestamp: iso(at), message: { ...(type === 'assistant' ? { model: 'example-model' } : {}), role: type, content: [{ type: 'text', text }] } });
        mkdirSync(join(dir, 'sessions'));
        const id = mintAgentId(), store = new ThreadStore(join(dir, 'sessions')), key = threadKeyFor(id);
        const row = (at: number, text: string) => ({ at: iso(at), message: { kind: 'message', speaker: 'agent', peerName: null, text, writtenByRun: 'run-1' } as never });
        await recordLate(store, key, [row(T, 'before'), row(T + 10 * DAY, 'after')]);
        const folder = join(home, 'projects', '-w-orbit');
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, `${THREAD}.jsonl`), [line('assistant', T, 'before'), line('user', T + DAY, 'what is it'), line('assistant', T + DAY + 5000, `it is ${KEY}`), line('assistant', T + 10 * DAY, 'after')].map((l) => JSON.stringify(l) + end).join(''));
        return { id, store, key, said: async () => JSON.stringify((await readWholeHistory(store, id)).rows) };
    };
    /** A keychain with that key in it, locked until `open`. */
    const chain = () => {
        let locked = true;
        class AsyncEntry {
            readonly #name: string;
            constructor(_service: string, name: string) { this.#name = name; }
            async getPassword() { if (locked) throw new Error('the keyring is locked'); return this.#name === 'account/key/account_1' ? KEY : null; }
            async setPassword() { /* not used here */ }
            async deletePassword() { return true; }
        }
        return { secrets: new Keychain(async () => ({ AsyncEntry }) as unknown as KeyringModule), open: () => { locked = false; } };
    };
    const ACCOUNTS = [{ id: 'account_1', method: 'key', label: 'Work key' }, { id: 'account_2', method: 'key', label: 'Gone key' }, { id: 'account_3', method: 'subscription', label: 'Main' }] as never;
    const keysOver = async (secrets: unknown) => {
        const { AccountKeys } = await import('../src/main/account-keys.js');
        return new AccountKeys({ secrets: secrets as Keychain, backend: 'os', add: async () => { throw new Error('not here'); }, get: () => null, changed: () => {} });
    };

    it('nothing is put back and the chat is not taken as looked at; once the keychain answers it is, without the key', async () => {
        const home = join(dir, 'home'), chat = await missed(home), { secrets, open } = chain(), keys = await keysOver(secrets);
        await keys.look(ACCOUNTS);
        const record = { ...agentRecord({ id: chat.id, workspaceId: 'orbit', provider: 'claude', name: 'atlas' }), threadId: THREAD };
        const host = new SessionHost({ userData: dir, driverFor: () => () => { throw new Error('not started here'); }, processTree: { snapshot: () => [], killTree: (p) => ({ killed: p.length, refused: false }) }, store: () => chat.store, currentRecord: () => record, chatHomes: () => [home], threadInAccount: () => 'present', keysRead: async () => keys.allRead(ACCOUNTS) });
        await host.putBack(chat.id);
        expect(await chat.said()).not.toContain('it is');
        expect(await chat.store.comparedUpTo(chat.key, THREAD)).toBeNull();
        open();
        await keys.look(ACCOUNTS);
        // The second account's key is gone: that holds nothing up.
        expect(keys.states()).toMatchObject({ account_1: { state: 'kept' }, account_2: { state: 'missing' } });
        expect(keys.allRead(ACCOUNTS)).toBe(true);
        // The look that starts now is waited for to its end, so what it did not put back is missing at once.
        const looks: Promise<void>[] = [], look = host.putBack.bind(host);
        host.putBack = (...asked) => { const one = look(...asked); looks.push(one); return one; };
        host.keysAnswered();
        expect(looks).toHaveLength(1);
        await Promise.all(looks);
        expect(await chat.said()).toContain('it is [API key]');
        expect(await chat.said()).not.toContain(KEY);
        await host.settled();
    });
    it('one look at the keys at a time: a keychain that answers in the middle of one starts one more, never a row of them', async () => {
        let reads = 0, now = 0, most = 0;
        const get = async (name: string) => {
            reads += 1; now += 1; most = Math.max(most, now);
            await new Promise((r) => { setTimeout(r, 1); });
            now -= 1;
            // Stops by itself where nothing else stops it.
            if (reads < 20) void keys.look(ACCOUNTS);
            return name.endsWith('_1') ? { kind: 'unavailable' as const, reason: 'locked' } : { kind: 'missing' as const };
        };
        const keys = await keysOver({ get });
        await keys.look(ACCOUNTS);
        // Both once, then the one that did not answer once more.
        expect([reads, most]).toEqual([3, 1]);
        expect(keys.allRead(ACCOUNTS)).toBe(false);
    });
    it('the host asks this for every chat, and looks at the chats again when a key could be read after all', () => {
        const host = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(host).toContain('keysRead: async () => { await keysLooked; return accountKeys.allRead(accounts.list()); },');
        expect(host).toContain('keysAnsweredNow = () => { if (accountKeys.allRead(accounts.list())) host.keysAnswered(); };');
    });
});

describe('what Genie reads back from Claude Code’s own chat file (Tynn #1452)', () => {
    it('a missed message is put back without the key', async () => {
        const KEY = 'made-up-key-for-the-chat-file-1452', DAY = 24 * 60 * 60_000, T = Date.now() - 20 * DAY, THREAD = '0f8fad5b-d9cb-469f-a165-70867728950e';
        const iso = (at: number) => new Date(at).toISOString();
        const line = (type: 'user' | 'assistant', at: number, text: string) => ({ parentUuid: null, isSidechain: false, type, uuid: 'u', promptSource: 'sdk', sessionId: THREAD, timestamp: iso(at), message: { ...(type === 'assistant' ? { model: 'example-model' } : {}), role: type, content: [{ type: 'text', text }] } });
        mkdirSync(join(dir, 'sessions'));
        const id = mintAgentId(), store = new ThreadStore(join(dir, 'sessions'));
        const row = (at: number, text: string) => ({ at: iso(at), message: { kind: 'message', speaker: 'agent', peerName: null, text, writtenByRun: 'run-1' } as never });
        await recordLate(store, threadKeyFor(id), [row(T, 'before'), row(T + 10 * DAY, 'after')]);
        const file = join(dir, `${THREAD}.jsonl`), end = String.fromCharCode(10);
        writeFileSync(file, [line('assistant', T, 'before'), line('user', T + DAY, 'what is it'), line('assistant', T + DAY + 5000, `it is ${KEY}`), line('assistant', T + 10 * DAY, 'after')].map((l) => JSON.stringify(l) + end).join(''));
        (await rules()).rememberKey(KEY);
        await putBackMissed(store, id, { provider: 'claude', threadId: THREAD, file });
        const said = JSON.stringify((await readWholeHistory(store, id)).rows);
        expect(said).toContain('it is [API key]');
        expect(said).not.toContain(KEY);
    });
});
