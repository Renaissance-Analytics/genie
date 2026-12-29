import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chatMessages, type ChatDetail } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId } from '../src/core/identity.js';
import { heldPrompts } from '../src/core/prompt-delivery.js';
import { readPrompts } from '../src/core/provider-chat.js';
import { AgentSession, type DriverEvents, type SessionDriver } from '../src/core/session.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import { openDurableStore } from '../src/core/thread-store.js';
import { fateOf, givenWords, HandedPrompts, type ReadPrompt } from '../src/core/unread-prompts.js';

/** What decides whether a message is sent again (Tynn #1214): the provider's own file, and which message in it is this one. */
const said = (...words: string[]): ReadPrompt[] => words.map((w) => ({ words: w, images: 0 }));

describe('what became of a message, by the file', () => {
    it.each<[string, string, number, ReadPrompt[], 'read' | 'unread' | 'unknown']>([
        ['the same words', 'use the blue one', 1, said('look', 'use the blue one'), 'read'],
        ['not there', 'use the blue one', 1, said('look'), 'unread'],
        ['nothing read at all', 'yes', 1, [], 'unread'],
        ['long enough to be found inside what Claude joined', 'use the blue one for this', 1, said('first\nuse the blue one for this\nlast'), 'read'],
        ['a short one inside something longer decides nothing', 'yes', 1, said('first\nyes\nlast'), 'unknown'],
        ['a short one inside a word is not there', 'yes', 1, said('yesterday'), 'unread'],
        ['the second of two, one read', 'yes', 2, said('yes'), 'unread'],
        ['the second of two, both read', 'yes', 2, said('yes', 'yes'), 'read'],
        ['line ends and space around it do not count', 'one\r\ntwo ', 1, said(' one\ntwo'), 'read'],
    ])('%s', (_what, words, nth, file, fate) => {
        expect(fateOf(givenWords(words, null), nth, file)).toBe(fate);
    });

    it('only a picture: one that was read alone is it; one read with words decides nothing', () => {
        const picture = givenWords('', [{ type: 'image', data: 'AA==', mimeType: 'image/png' }]);
        expect(fateOf(picture, 1, [{ words: '', images: 1 }])).toBe('read');
        expect(fateOf(picture, 1, [{ words: 'look', images: 1 }])).toBe('unknown');
        expect(fateOf(picture, 1, said('look'))).toBe('unread');
    });
});

describe('what a run was given', () => {
    const one = (id: string, text: string, at: number, over: { retold?: boolean } = {}) => ({ id, text, by: 'you', sent: null, mail: undefined, at, kept: true, retold: false, ...over });

    it('leaves what nothing shows as read, each with the time of the first with its words, once', () => {
        const h = new HandedPrompts();
        h.opened(one('a', 'begin', 1));
        h.openingRead();
        h.joined(one('b', 'yes', 2));
        h.joined(one('c', 'yes', 3));
        h.joined(one('d', 'told again', 4, { retold: true }));
        expect(h.leave(false).map((l) => [l.prompt.id, l.since, l.nth])).toEqual([['b', 2, 1], ['c', 2, 2]]);
        expect(h.leave(false)).toEqual([]);
    });

    it('a turn’s first message is left when the agent never had it, and not when the person had stopped that turn', () => {
        const h = new HandedPrompts();
        h.opened(one('a', 'begin', 1));
        expect(h.leave(false).map((l) => l.prompt.id)).toEqual(['a']);
        h.opened(one('a', 'begin', 1));
        h.joined(one('b', 'and this', 2));
        expect(h.leave(true).map((l) => l.prompt.id)).toEqual(['b']);
    });

    it('one that waited and began a turn is that turn’s first; a command leaves nothing', () => {
        const h = new HandedPrompts();
        h.opened(one('a', 'begin', 1));
        const b = h.joined(one('b', 'next', 2));
        h.began(b);
        h.openingRead();
        expect(h.leave(false)).toEqual([]);
        h.opened(null);
        expect(h.leave(false)).toEqual([]);
    });

    it('the provider was busy and the message went once more: it is open again', () => {
        const h = new HandedPrompts();
        h.opened(one('a', 'begin', 1));
        h.openingRead();
        h.openedAgain();
        expect(h.leave(false).map((l) => l.prompt.id)).toEqual(['a']);
    });
});

describe('what the file says was read', () => {
    let dir: string;
    beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'genie-1214-read-')); });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const T = Date.parse('2026-12-20T10:00:00.000Z');
    const at = (s: number) => new Date(T + s * 1000).toISOString();
    const file = (name: string, lines: readonly object[]) => { const p = join(dir, name); writeFileSync(p, lines.map((l) => `${JSON.stringify(l)}\n`).join('')); return p; };

    it('Claude Code: a message that opened a turn, and one read in the middle of it; not one that waits, a tool’s answer, or a helper’s', async () => {
        const user = (s: number, content: unknown, over: object = {}) => ({ type: 'user', isSidechain: false, promptSource: 'sdk', timestamp: at(s), message: { role: 'user', content }, ...over });
        const p = file('claude.jsonl', [
            user(-600, 'long before'),
            user(1, [{ type: 'text', text: 'look' }, { type: 'image', source: {} }]),
            { type: 'queue-operation', operation: 'enqueue', timestamp: at(2), content: 'still waiting' },
            user(3, [{ type: 'tool_result', tool_use_id: 't', content: 'still waiting' }]),
            user(4, 'to a helper', { isSidechain: true }),
            { type: 'attachment', isSidechain: false, timestamp: at(5), attachment: { type: 'queued_command', commandMode: 'prompt', prompt: [{ type: 'text', text: 'read in between' }] } },
            user(9, 'given to the next run'),
        ]);
        const read = await readPrompts('claude', p, T, T + 8_000);
        expect(read.map((r) => [r.words, r.images]).sort()).toEqual([['look', 1], ['read in between', 0]]);
    });

    it('Codex: what the person’s side said, not what Codex wrote there itself', async () => {
        const item = (s: number, role: string, text: string) => ({ timestamp: at(s), type: 'response_item', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } });
        const p = file('codex.jsonl', [item(1, 'user', '<environment_context>x</environment_context>'), item(2, 'user', 'use the blue one'), item(3, 'assistant', 'use the red one')]);
        expect((await readPrompts('codex', p, T, T + 8_000)).map((r) => r.words)).toEqual(['use the blue one']);
    });
});

describe('what is needed to send one again', () => {
    it('comes from the message’s own row, or from the row that says its run ended; each once', () => {
        const rows: StreamEvent[] = [
            { kind: 'message', speaker: 'you', peerName: null, text: 'waited', pending: { id: 'a', content: null } },
            { kind: 'message', speaker: 'you', peerName: null, text: 'sent at once', promptId: 'b' },
            { kind: 'prompt_delivery', id: 'b', status: 'unsettled', prompt: { by: 'you', text: 'sent at once', content: [{ type: 'text', text: 'sent at once' }], attachments: ['screen.png'] } },
            { kind: 'prompt_delivery', id: 'a', status: 'unsettled', prompt: { by: 'you', text: 'waited', content: null } },
        ];
        expect(heldPrompts(rows.map((event) => ({ event }))).map((p) => [p.id, p.text, p.attachments])).toEqual([['a', 'waited', []], ['b', 'sent at once', ['screen.png']]]);
    });
});

describe('what a run writes when it ends', () => {
    let dir: string;
    beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'genie-1214-run-')); });
    afterAll(() => rmSync(dir, { recursive: true, force: true }));
    const run = () => {
        const rows: StreamEvent[] = [];
        let events: DriverEvents = {};
        const session = new AgentSession({
            agentId: mintAgentId(), cwd: dir, store: openDurableStore(dir), processTree: { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) }, onEvent: (e) => rows.push(e),
            driverFactory: (options) => { events = options.events; const driver: SessionDriver = { start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null }; return driver; },
        });
        session.start();
        return { session, on: () => events, left: () => rows.filter((r) => r.kind === 'prompt_delivery' && r.status === 'unsettled') };
    };

    it('the message itself, unless its own row in the chat has it', () => {
        const direct = run();
        direct.session.prompt('use the blue one', 'you');
        expect(direct.session.noteUnread('claude', 'chat')).toBe(1);
        expect(direct.left()).toMatchObject([{ prompt: { by: 'you', text: 'use the blue one' }, given: { provider: 'claude', chat: 'chat', nth: 1, opening: true } }]);
        const kept = run();
        kept.session.redeliver('a', 'use the blue one', 'you');
        kept.session.noteUnread('claude', 'chat');
        expect(kept.left()).toHaveLength(1);
        expect(kept.left()[0]).not.toHaveProperty('prompt');
        const again = run();
        again.session.redeliver('b', 'use the blue one', 'you', null, {}, { unwritten: true });
        again.session.noteUnread('claude', 'chat');
        expect(again.left()).toMatchObject([{ id: 'b', prompt: { text: 'use the blue one' } }]);
    });

    it('a turn that failed before the agent had said a word leaves its message', () => {
        const w = run();
        w.session.prompt('use the blue one', 'you');
        w.on().onTurnEnd?.({ stopReason: null, isError: true, raw: null });
        expect(w.session.noteUnread('claude', 'chat')).toBe(1);
    });

    it('an answer shows that it has the first message', () => {
        const w = run();
        w.session.prompt('use the blue one', 'you');
        w.on().onUpdate?.({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Looking' } });
        expect(w.session.noteUnread('claude', 'chat')).toBe(0);
    });
});

it('while it is looked up the chat has it as it was, never "Not delivered"', () => {
    const agent = agentRecord({ id: mintAgentId(), workspaceId: 'workspace', provider: 'claude', name: 'atlas' });
    const rows = ([
        { kind: 'message', speaker: 'you', peerName: null, text: 'use the blue one', promptId: 'a' },
        { kind: 'prompt_delivery', id: 'a', status: 'unsettled' },
    ] satisfies StreamEvent[]).map((event, i) => ({ id: `r${i}`, at: i, event }));
    expect(chatMessages({ agent: { ...agent, fidelity: 'declared' }, session: null, rows } satisfies ChatDetail)).toMatchObject([{ text: 'use the blue one', delivered: true }]);
});
