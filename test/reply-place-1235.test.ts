import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatThreadFrom } from '../src/core/chat-view.js';
import { mintAgentId } from '../src/core/identity.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import { AgentSession, type DriverEvents } from '../src/core/session.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { openAgentThread, openDurableStore, readHistory } from '../src/core/thread-store.js';

/**
 * A REPLY KEEPS ITS PLACE AFTER A RESTART (Tynn #1235, found by its pictures). The chat puts mail among the messages by time. Live, a
 * reply has the time its first words came; on disk it had the time it was WRITTEN, once it was whole or was interrupted, so
 * after a restart mail that came in the middle of it stood above it.
 */
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-reply-place-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const tree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const pause = (): Promise<void> => new Promise((go) => { setTimeout(go, 30); });

function open() {
    const store = openDurableStore(dir), id = mintAgentId();
    let events: DriverEvents = {};
    const live: TimedEvent[] = [];
    const session = new AgentSession({
        agentId: id, cwd: dir, store, processTree: tree,
        driverFactory: (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; },
        onEvent: (event, meta) => {
            if (meta?.replacesLast && live.length > 0) live[live.length - 1] = { ...live[live.length - 1]!, event };
            else live.push({ id: `r${live.length}`, event, at: Date.now() });
        },
    });
    session.start();
    const say = (text: string, kind = 'agent_message_chunk'): void => { events.onUpdate?.({ sessionUpdate: kind, messageId: 'msg_1', content: { type: 'text', text } }); };
    const chat = (rows: readonly TimedEvent[], sentAt: string): string[] => chatThreadFrom({
        agent: { id, name: 'atlas', provider: 'claude', fidelity: 'declared' }, session: null, rows,
        comms: [{ id: 'mail_1', from: 'agent_other', fromName: 'wren', to: id, text: 'The build is ready.', sentAt, readAt: sentAt }],
    }, id, [], () => 0).messages.map((m) => `${m.who}: ${m.text}`);
    const stored = async (): Promise<TimedEvent[]> => { await session.settled(); return (await readHistory(store, id)).rows.map((r) => ({ id: `h${r.position}`, event: r.event, at: r.at })); };
    return { store, id, session, live, say, chat, stored, end: () => events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null }) };
}

describe('where a reply stands after Genie starts again', () => {
    it('mail delivered in the middle of it stands after it, as it did live', async () => {
        const s = open();
        s.session.prompt('Anything new?', 'you');
        s.say('Nothing new for you y');
        await pause();
        const sentAt = new Date().toISOString();
        await pause();
        s.session.prompt('You have 1 unread message.\nThe build is ready.', 'genie', null, { mail: [{ id: 'mail_1', from: 'agent_other', fromName: 'wren', text: 'The build is ready.', sentAt }] });
        s.say('et.');
        s.end();
        const want = ['you: Anything new?', 'agent: Nothing new for you yet.', 'mail: The build is ready.'];
        expect(s.chat(s.live, sentAt), 'live').toEqual(want);
        expect(s.chat(await s.stored(), sentAt), 'after a restart').toEqual(want);
    });

    it('mail that came while it was written and was not handed over yet, the same', async () => {
        const s = open();
        s.session.prompt('Anything new?', 'you');
        s.say('Nothing new');
        await pause();
        const sentAt = new Date().toISOString();
        await pause();
        s.say(' for you yet.');
        s.end();
        const want = ['you: Anything new?', 'agent: Nothing new for you yet.', 'mail: The build is ready.'];
        expect(s.chat(s.live, sentAt), 'live').toEqual(want);
        expect(s.chat(await s.stored(), sentAt), 'after a restart').toEqual(want);
    });

    it.each([['the person\'s message', 'you'], ['another agent\'s', 'wren']] as const)('%s that the disk took late has the time it was said: mail that came after it stands after it', async (_whose, by) => {
        const s = open();
        // The thread's lock is held for longer than the mail takes to come (a slow disk, or the log's reader).
        const lock = s.store.withLock.bind(s.store);
        vi.spyOn(s.store, 'withLock').mockImplementation(async (...args: Parameters<typeof lock>) => { await new Promise((go) => { setTimeout(go, 200); }); return lock(...args); });
        s.session.prompt('Anything new?', by);
        await pause();
        const sentAt = new Date().toISOString();
        await pause();
        s.say('Nothing yet.');
        s.end();
        const said = `${by === 'you' ? 'you' : 'agent'}: Anything new?`;
        const places = (chat: string[]) => chat.map((line) => (line.endsWith(': Anything new?') ? said : line));
        const want = [said, 'mail: The build is ready.', 'agent: Nothing yet.'];
        expect(places(s.chat(s.live, sentAt)), 'live').toEqual(want);
        expect(places(s.chat(await s.stored(), sentAt)), 'after a restart').toEqual(want);
    });

    it('a thought, the same', async () => {
        const s = open();
        s.session.prompt('Anything new?', 'you');
        s.say('Let me look', 'agent_thought_chunk');
        await pause();
        const sentAt = new Date().toISOString();
        await pause();
        s.say(' at it.', 'agent_thought_chunk');
        s.end();
        const want = ['you: Anything new?', 'thinking: Let me look at it.', 'mail: The build is ready.'];
        expect(s.chat(s.live, sentAt), 'live').toEqual(want);
        expect(s.chat(await s.stored(), sentAt), 'after a restart').toEqual(want);
    });

    it('CONTROL: a row recorded before this has the time it was written, and no reader sees the field', async () => {
        const s = open();
        const row = { kind: 'message', speaker: 'agent', peerName: null, text: 'old' };
        const before = Date.now();
        await openAgentThread(s.store, s.id).record([row, { ...row, text: 'new', beganAt: before - 5000 }, { ...row, text: 'odd', beganAt: before + 9e9 }]);
        const [old, began, odd] = (await readHistory(s.store, s.id)).rows;
        expect(old!.at).toBeGreaterThanOrEqual(before);
        expect(began!.at).toBe(before - 5000);
        expect(began!.event).toEqual({ ...row, text: 'new' });
        // A time after it was written is not one it began at.
        expect(odd!.at).toBe(old!.at);
    });
});
