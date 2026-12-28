import { InMemoryTransport, ToolDefinition, type JsonObject } from '@particle-academy/prism-mcp-server';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mintAgentId, threadKeyFor } from '../src/core/identity.js';
import { putBackMissed } from '../src/core/put-back.js';
import { readWholeHistory, ThreadStore } from '../src/core/thread-store.js';
import { recordLate } from '../src/core/unsaved-chat.js';
import { genieMcpServer } from '../src/main/mcp-server.js';
import type { Registration } from '../src/main/mcp-tools.js';

/**
 * Tynn #1452: an agent on an account with an API key can read that key, and may repeat it. Whatever way it comes to Genie, Genie takes it
 * out before it keeps, shows or sends it. Every key here is made up, and each test has its own: what is covered once stays covered.
 */
const rules = () => import('../src/core/account-key.js');
const META = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} };

let dir: string;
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
    const says = (messageId: string, text: string) => ({ sessionUpdate: 'agent_message_chunk', messageId, content: { type: 'text', text } });
    it('a command a helper ran is covered as one of the agent’s own', async () => {
        const { events, seen } = await cover();
        const ran = (rawOutput: string) => ({ sessionUpdate: 'tool_call_update', toolCallId: 'h', _meta: { 'particle.academy/parent_tool_call_id': 'p' }, rawOutput });
        events.onUpdate(ran(`key: ${KEY}`));
        expect(seen).toEqual([ran('key: [API key]')]);
    });
    it('two that speak at once: each one’s words stay its own, and neither has the key', async () => {
        const { events, seen } = await cover();
        events.onUpdate(says('a', `one ${KEY.slice(0, 9)}`));
        events.onUpdate(says('b', `two ${KEY.slice(0, 5)}`));
        events.onUpdate(says('a', `${KEY.slice(9)} end`));
        events.onUpdate(says('b', `${KEY.slice(5)} end`));
        events.onTurnEnd({ isError: false });
        const of = (id: string) => seen.filter((u) => (u as { messageId?: string }).messageId === id).map((u) => (u as ReturnType<typeof says>).content.text).join('');
        expect([of('a'), of('b')]).toEqual(['one [API key] end', 'two [API key] end']);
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
