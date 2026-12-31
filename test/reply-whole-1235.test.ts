import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClaudeToAcp, META_PARENT_TOOL_CALL } from '@particle-academy/prism-acp';
import { afterAll, describe, expect, it } from 'vitest';
import { activityFeed } from '../src/core/activity-feed.js';
import { agentShells } from '../src/core/agent-shells.js';
import { BackgroundCount } from '../src/core/background-count.js';
import { buildCarryOver } from '../src/core/carry-over.js';
import { chatFollowKey, chatThreadFrom, type ChatDetail, type MailLike } from '../src/core/chat-view.js';
import { agentRecord, mintAgentId, type AgentId } from '../src/core/identity.js';
import { WindowReceiver, nextWindow, openWindow, type WindowState } from '../src/core/mobile-wire.js';
import { Helpers } from '../src/core/helpers.js';
import { HoldReading } from '../src/core/move-hold.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { LiveSession } from '../src/core/roster.js';
import { AgentSession, GENIE_ROWS, type DriverEvents, type SessionDriver, type SessionDriverFactory } from '../src/core/session.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import { prepareStream, StreamPrep } from '../src/core/stream-prep.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { openAgentThread, openDurableStore, readHistory } from '../src/core/thread-store.js';
import { wholeReplies } from '../src/core/whole-replies.js';
import { doctorDataTools } from '../src/main/doctor-data.js';
import { askAndWait, type OsaHostLike } from '../src/main/doctor-mcp.js';
import type { AgentSessionsPort } from '../src/main/flow-runner.js';
import { sessionsDir } from '../src/main/paths.js';
import { SessionHost } from '../src/main/session-host.js';
import { Store } from '../src/main/store.js';
import { waitingPrompter } from './helpers/waiting-prompter.js';

/**
 * MAIL OR A MESSAGE ARRIVING MID-REPLY DOES NOT CUT THE REPLY IN TWO (Tynn #1235, following #921 and genie#1456).
 *
 * The owner's picture: "Nothing new for you y" | a mail card from another agent | "et. The tests of 69.1 are still
 * running...". The earlier fixes hold the rows the PROVIDER sends beside a reply. The rows Genie writes itself (a prompt
 * recorded mid-turn, its delivery, a notice, a plan) went another way, which closed the open reply every time.
 *
 * Now the row shows and is written at once, the words before it are written as they stand, and the reply's next words are
 * a row with ALL of its text, marked `continues`: every reader puts that where the reply began. Nothing reads the text.
 */
const dirs: string[] = [];
const temp = (): string => { const d = mkdtempSync(join(tmpdir(), 'genie-1235-')); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });

const noProcessTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };
const T = 1_760_000_000_000;
const A = 'Nothing new for you y';
const B = 'et. The tests are still running.';
const WHOLE = `${A}${B}`;

const running = { running: true, turnState: 'working', pendingApproval: null, failure: null, plan: null, startedAt: T } as unknown as LiveSession;
type Mail = Omit<MailLike, 'to'>;

function open() {
    const dir = temp();
    let events: DriverEvents = {};
    const factory: SessionDriverFactory = (options) => {
        events = options.events;
        const driver: SessionDriver = {
            start: () => {}, prompt: () => {}, kill: () => {},
            get running() { return true; },
            get cliSessionId() { return null; },
        };
        return driver;
    };
    const store = openDurableStore(dir);
    const agentId: AgentId = mintAgentId();
    // THE HOST'S RULE (main/session-host.ts): `replacesLast` overwrites the newest row, anything else appends.
    const live: TimedEvent[] = [];
    // THE PHONE: its window, patched on every change as the host does it (core/mobile-wire.ts).
    const phone = new WindowReceiver<TimedEvent>();
    let sent: WindowState<TimedEvent> | null = null;
    const push = () => {
        const next = sent === null ? openWindow(live) : nextWindow(sent, live);
        sent = next.state;
        phone.apply(next.state.seq, next.rows);
    };
    const session = new AgentSession({
        agentId, cwd: dir, store, driverFactory: factory, processTree: noProcessTree,
        onEvent: (event, meta) => {
            if (meta?.replacesLast && live.length > 0) live[live.length - 1] = { ...live[live.length - 1]!, event };
            else live.push({ id: `r${live.length}`, event, at: T + live.length * 1000 });
            push();
        },
    });
    session.start();
    const map = new ClaudeToAcp();
    const mail: Mail[] = [];
    const thread = (rows: readonly TimedEvent[]) => {
        const detail: ChatDetail = {
            agent: { id: agentId, name: 'main', provider: 'claude', fidelity: 'declared' }, session: running, rows,
            comms: mail.map((m) => ({ ...m, to: agentId })),
        };
        return chatThreadFrom(detail, agentId, [], () => T);
    };
    const lines = (rows: readonly TimedEvent[]) => thread(rows).messages.map((m) => `${m.who}: ${m.text}`);
    const stored = async () => { await session.settled(); return (await readHistory(store, agentId)).rows; };
    return {
        session, live, store, agentId, stored, thread,
        emit: (u: Record<string, unknown>) => events.onUpdate?.(u),
        claude: (frame: unknown) => { for (const u of map.frame(frame)) events.onUpdate?.(u as Record<string, unknown>); },
        ask: () => events.onRequestPermission?.({ toolCall: { title: 'npm test' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }] }),
        end: () => events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null }),
        endWith: (outcome: Record<string, unknown>) => events.onTurnEnd?.({ stopReason: null, isError: true, raw: null, ...outcome } as never),
        exit: () => events.onExit?.(0, null),
        /** Mail delivered into the running turn, as main's inbox push does it: the prompt, and the card in the chat. */
        mail: (text = 'The build is ready.') => {
            const id = `mail_${mail.length + 1}`;
            const sentAt = new Date(T + live.length * 1000).toISOString();
            mail.push({ id, from: 'agent_other', fromName: 'other', text, sentAt, readAt: sentAt });
            session.prompt(`You have 1 unread message.\n${text}`, 'genie', null, { mail: [{ id, from: 'agent_other', fromName: 'other', text, sentAt }] });
        },
        chat: () => lines(live),
        phone: () => lines(phone.rows() ?? []),
        /** After Genie starts again: what the thread on disk holds. */
        reloaded: async () => lines((await stored()).map((r, i) => ({ id: `h${i}`, event: r.event, at: T + i * 1000 }))),
        bubbles: (rows: readonly TimedEvent[] = live) => thread(rows).messages.filter((m) => m.who === 'agent').map((m) => m.text),
        kinds: () => live.map((r) => r.event.kind),
    };
}

const chunk = (text: string, messageId?: string) => ({ sessionUpdate: 'agent_message_chunk', ...(messageId ? { messageId } : {}), content: { type: 'text', text } });
const thought = (text: string) => ({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text } });
const notice = (message: string) => ({ sessionUpdate: 'notice', notice: { level: 'debug', message } });
const mine = (id: string) => ({ sessionUpdate: 'tool_call', toolCallId: id, name: 'Bash', title: 'Bash', status: 'pending' });
const theirs = (id: string) => ({ sessionUpdate: 'tool_call', toolCallId: id, name: 'Grep', title: 'Grep', status: 'pending', _meta: { [META_PARENT_TOOL_CALL]: 'toolu_spawner' } });
const start = (id: string) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start', message: { id, usage: { input_tokens: 1, output_tokens: 1 } } } });
const stop = { type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_stop' } };
const delta = (text: string) => ({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
const texts = (rows: readonly { event: StreamEvent }[]) => rows.flatMap((r) => (r.event.kind === 'message' ? [r.event.text] : []));

describe('mail delivered in the middle of a reply (Tynn #1235)', () => {
    it('THE OWNER’S PICTURE: the delta, the mail prompt, the next delta of the same message — one whole reply, then one mail card, in the live chat, on the phone and after a restart', async () => {
        const s = open();
        s.session.prompt('Anything new?', 'you');
        s.claude(start('msg_01A'));
        s.claude(delta(A));
        s.mail();
        s.claude(delta('et. The tests are '));
        s.claude(delta('still running.'));
        s.claude(stop);
        const want = ['you: Anything new?', `agent: ${WHOLE}`, 'mail: The build is ready.'];
        expect(s.chat(), 'live').toEqual(want);
        expect(s.phone(), 'phone').toEqual(want);
        s.end();
        expect(await s.reloaded(), 'after a restart').toEqual(want);
    });

    it('Codex, by its item id, the same', async () => {
        const s = open();
        s.session.prompt('Anything new?', 'you');
        s.emit(chunk(A, 'item_1'));
        s.mail();
        s.emit(chunk(B, 'item_1'));
        s.end();
        const want = ['you: Anything new?', `agent: ${WHOLE}`, 'mail: The build is ready.'];
        expect(s.chat()).toEqual(want);
        expect(s.phone()).toEqual(want);
        expect(await s.reloaded()).toEqual(want);
    });

    it('several times in one reply: still one reply, every card after it in order', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk('one ', 'm1'));
        s.mail('first');
        s.emit(chunk('two ', 'm1'));
        s.mail('second');
        s.emit(chunk('three', 'm1'));
        s.end();
        const want = ['you: Go', 'agent: one two three', 'mail: first', 'mail: second'];
        expect(s.chat()).toEqual(want);
        expect(s.phone()).toEqual(want);
        expect(await s.reloaded()).toEqual(want);
    });

    it('while it is written the reply keeps its place and its id in the chat, and is the message arriving', () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        const id = s.thread(s.live).messages.find((m) => m.who === 'agent')!.id;
        expect(s.thread(s.live).arriving).toBe(id);
        s.mail();
        s.emit(chunk(B, 'm1'));
        const now = s.thread(s.live);
        expect(now.messages.find((m) => m.who === 'agent')).toMatchObject({ id, text: WHOLE });
        expect(now.arriving).toBe(id);
    });

    it('NOTHING IS LOST if the process ends right there: the words so far and the mail are on disk before the reply ends', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        s.emit(theirs('t1')); // held beside the reply (genie#1456) until now
        s.mail();
        // No turn end, no exit: what a killed process leaves behind.
        const rows = await s.stored();
        expect(rows.map((r) => r.event.kind)).toEqual(['turn', 'message', 'message', 'tool', 'message']);
        expect(texts(rows)[1]).toBe(A);
    });

    it('a provider that exits mid-reply keeps the whole of what it said', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        s.mail();
        s.emit(chunk(B, 'm1'));
        s.exit();
        expect((await s.reloaded()).filter((l) => l.startsWith('agent'))).toEqual([`agent: ${WHOLE}`]);
    });

    it('an empty chunk after the mail adds no row', () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        s.mail();
        const rows = s.live.length;
        s.emit(chunk('', 'm1'));
        expect(s.live).toHaveLength(rows);
        s.emit(chunk(B, 'm1'));
        expect(s.bubbles()).toEqual([WHOLE]);
    });

    it('a reply whose beginning is not on disk never takes the place of the reply before it', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk('First.', 'm1'));
        s.emit(chunk('', 'm2')); // empty: shown while it is written, never stored
        s.mail();
        s.emit(chunk('Second.', 'm2'));
        s.end();
        expect((await s.reloaded()).filter((l) => l.startsWith('agent'))).toEqual(['agent: First.', 'agent: Second.']);
    });

    it('a window of history that starts after the reply began still holds the whole reply', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        s.mail();
        s.emit(chunk(B, 'm1'));
        s.end();
        const all = await s.stored();
        const from = all.findIndex((r) => r.event.kind === 'message' && r.event.text === WHOLE);
        expect(from).toBeGreaterThan(0);
        const page = (await readHistory(s.store, s.agentId, { limit: all.length - from })).rows;
        expect(texts(page)).toEqual([WHOLE]);
        expect(s.bubbles(page.map((r, i) => ({ id: `p${i}`, event: r.event, at: r.at })))).toEqual([WHOLE]);
    });

    it('a phone that slept across the mail resumes to the same chat', () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        const recv = new WindowReceiver<TimedEvent>();
        const first = openWindow([...s.live]);
        recv.apply(first.state.seq, first.rows);
        s.mail();
        s.emit(chunk(B, 'm1'));
        const again = openWindow(s.live, { resume: recv.cursor() });
        expect(again.rows.base).toBe('resume');
        recv.apply(again.state.seq, again.rows);
        expect(s.bubbles(recv.rows()!)).toEqual([WHOLE]);
    });

    it('through the host: the rows it serves are the same', async () => {
        const dir = temp();
        let events: DriverEvents = {};
        const host = new SessionHost({
            userData: dir, processTree: noProcessTree,
            driverFor: () => (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, cliSessionId: null }; },
        });
        const r = agentRecord({ id: mintAgentId(), workspaceId: 'ws', provider: 'claude', name: 'main' });
        expect(host.start(r, dir)).toEqual({ ok: true });
        expect(host.prompt(r.id, 'Go')).toBe(true);
        events.onUpdate?.(chunk(A, 'm1'));
        expect(host.prompt(r.id, 'And this?')).toBe(true);
        events.onUpdate?.(chunk(B, 'm1'));
        const detail: ChatDetail = { agent: { id: r.id, name: 'main', provider: 'claude', fidelity: 'declared' }, session: null, rows: host.rowsFor(r.id) };
        expect(chatThreadFrom(detail, r.id, [], () => T).messages.map((m) => `${m.who}: ${m.text}`)).toEqual(['you: Go', `agent: ${WHOLE}`, 'you: And this?']);
        await host.stopAll();
    });
});

describe('the person’s own message sent mid-reply', () => {
    it('shows at once, before the reply says another word, and the reply goes on above it', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        s.session.prompt('Also check the log', 'you');
        expect(s.chat()).toEqual(['you: Go', `agent: ${A}`, 'you: Also check the log']);
        s.emit(chunk(B, 'm1'));
        const during = ['you: Go', `agent: ${WHOLE}`, 'you: Also check the log'];
        expect(s.chat()).toEqual(during);
        expect(s.phone()).toEqual(during);
        // Its answer is another message of the provider's: under what the person asked.
        s.emit(chunk('The log is clean.', 'm2'));
        s.end();
        expect(s.chat()).toEqual([...during, 'agent: The log is clean.']);
        expect(await s.reloaded()).toEqual([...during, 'agent: The log is clean.']);
    });

    it('a chat at its end follows the reply growing above the last message', () => {
        const at = (text: string) => chatFollowKey('main', [{ id: 'a', who: 'agent', text }, { id: 'b', who: 'you', text: 'Also this' }]);
        expect(at(WHOLE)).not.toBe(at(A));
        expect(at(A)).toBe(at(A));
    });

    it('a provider that names no message: words after a prompt it HAS are its answer, words after one still waiting are the reply', () => {
        const has = open();
        has.session.prompt('Go', 'you');
        has.emit(chunk('Working on it.'));
        has.session.prompt('Also this', 'you');
        has.emit(chunk('This too.'));
        expect(has.chat()).toEqual(['you: Go', 'agent: Working on it.', 'you: Also this', 'agent: This too.']);

        const waits = open();
        waits.session.prompt('Go', 'you');
        waits.emit(chunk(A));
        waits.session.hold();
        waits.session.prompt('Also this', 'you');
        waits.emit(chunk(B));
        expect(waits.bubbles()).toEqual([WHOLE]);
    });
});

describe('what an agent has in the background is known at once, also in the middle of its reply (Tynn #1542)', () => {
    const helper = (payload: Record<string, unknown>) => ({ ...notice('task'), _meta: { 'particle.academy/task': { taskId: 'h1', toolUseId: 'toolu_h1', taskType: 'local_agent', description: 'Fix the links', ambient: false, ...payload } } });
    const ROWS: Record<string, Record<string, unknown>> = {
        'a helper that starts': helper({ event: 'started' }),
        'one that is done': helper({ event: 'ended', status: 'completed' }),
        'the list of what runs': { ...notice('background tasks'), _meta: { 'particle.academy/background_tasks': [{ taskId: 'h1', taskType: 'local_agent', description: 'Fix the links' }] } },
    };
    it.each(Object.entries(ROWS))('%s: there before the reply goes on, which stays one, live, on the phone and after a restart', async (_name, row) => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        const before = s.live.length;
        s.emit(row);
        expect(s.live.slice(before).map((r) => r.event.kind)).toEqual(['notice']);
        s.emit(chunk(B, 'm1'));
        expect(s.bubbles()).toEqual([WHOLE]);
        expect(s.phone().filter((l) => l.startsWith('agent'))).toEqual([`agent: ${WHOLE}`]);
        s.end();
        expect((await s.reloaded()).filter((l) => l.startsWith('agent'))).toEqual([`agent: ${WHOLE}`]);
    });

    it.each(Object.entries(ROWS))('%s, in the middle of a thought: the same, and the thought reads as one, with no break in its words', async (_name, row) => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(thought('Weighing the opt'));
        const before = s.live.length;
        s.emit(row);
        expect(s.live.slice(before).map((r) => r.event.kind)).toEqual(['notice']);
        s.emit(thought('ions, then the '));
        s.emit(row);
        s.emit(thought('next step.'));
        const whole = ['thinking: Weighing the options, then the next step.'];
        expect(s.chat().filter((l) => l.startsWith('thinking'))).toEqual(whole);
        expect(s.phone().filter((l) => l.startsWith('thinking'))).toEqual(whole);
        s.emit(chunk('Done.', 'm1'));
        s.emit(thought('Another one.'));
        s.end();
        expect((await s.reloaded()).filter((l) => l.startsWith('thinking'))).toEqual([...whole, 'thinking: Another one.']);
    });

    it('a thought with the call of another helper beside it too, or an approval asked for and given: still one, also after a restart', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(thought('Weighing the opt'));
        s.emit(theirs('t1')); // held beside it until now
        s.emit(ROWS['a helper that starts']!);
        void s.ask();
        s.session.answerApproval('allow');
        s.emit(thought('ions.'));
        const whole = ['thinking: Weighing the options.'];
        expect(s.chat().filter((l) => l.startsWith('thinking'))).toEqual(whole);
        s.emit(chunk('Done.', 'm1'));
        s.end();
        expect((await s.reloaded()).filter((l) => l.startsWith('thinking'))).toEqual(whole);
    });

    it('the Agent view’s Stream has that thought once and whole, at every step, and no row for the notice', () => {
        const s = open();
        s.session.prompt('Go', 'you');
        const prep = new StreamPrep();
        const thoughts = () => {
            const steps = prep.update([...s.live]).rows;
            expect(steps).toEqual(prepareStream(s.live).rows);
            expect(steps.filter((r) => r.event.kind === 'notice')).toEqual([]);
            return steps.flatMap((r) => (r.event.kind === 'think' ? [r.event.text] : []));
        };
        s.emit(thought('Weighing the opt'));
        expect(thoughts()).toEqual(['Weighing the opt']);
        s.emit(ROWS['a helper that starts']!);
        expect(thoughts()).toEqual(['Weighing the opt']);
        s.emit(thought('ions, '));
        expect(thoughts()).toEqual(['Weighing the options, ']);
        s.emit(thought('then on.'));
        expect(thoughts()).toEqual(['Weighing the options, then on.']);
    });

    it('a thought whose words the provider keeps to itself is one step too, and is never read as more of the thought before it', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(thought('One.'));
        s.emit(mine('t1'));
        s.emit(thought(''));
        s.emit(ROWS['a helper that starts']!);
        s.emit(thought(''));
        expect(prepareStream(s.live).rows.filter((r) => r.event.kind === 'think')).toHaveLength(2);
        s.emit(thought('Two.'));
        s.end();
        // The one without words is not written down.
        const rows = (await s.stored()).map((r, i) => ({ id: `h${i}`, event: r.event, at: T + i * 1000 }));
        expect(prepareStream(rows).rows.flatMap((r) => (r.event.kind === 'think' ? [r.event.text] : []))).toEqual(['One.', 'Two.']);
    });

    it('an approval asked for in the middle of a reply, after a helper started: it waits for its answer, and the reply stays one', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        s.emit(ROWS['a helper that starts']!);
        void s.ask();
        expect(s.session.pendingApproval).not.toBeNull();
        s.emit(ROWS['one that is done']!);
        expect(s.session.pendingApproval, 'still asked').not.toBeNull();
        s.emit(chunk('et. ', 'm1'));
        s.session.answerApproval('allow');
        s.emit(chunk('The tests are still running.', 'm1'));
        expect(s.session.pendingApproval).toBeNull();
        expect(s.bubbles()).toEqual([WHOLE]);
        expect(s.kinds().filter((k) => k === 'approval')).toHaveLength(1);
        s.end();
        expect((await s.reloaded()).filter((l) => l.startsWith('agent'))).toEqual([`agent: ${WHOLE}`]);
    });

    // However its turn ends, what the agent waited for ends with it; what was moved to the background meanwhile goes on.
    const ENDS: Record<string, Record<string, unknown>> = {
        'is done': { stopReason: 'end_turn', isError: false },
        'the person stops': { stopReason: 'cancelled', isError: false },
        'an error ends': { raw: 'error_during_execution' },
        'the limit ends': { failure: { kind: 'rate_limit', reason: 'rate_limit' } },
        'the login ends': { failure: { kind: 'auth', reason: 'authentication_failed' } },
        'the account ends': { failure: { kind: 'billing', reason: 'billing_error' } },
        'an overload ends': { failure: { kind: 'overloaded', reason: 'overloaded' } },
        'the provider refuses to go on with': { stopReason: 'refusal', isError: false },
    };
    it.each(Object.entries(ENDS))('a turn that %s: the helper it waited for is over in every list and holds no move; one moved to the background is not', (_name, outcome) => {
        for (const moved of [false, true]) {
            const s = open();
            const readings = { count: new BackgroundCount(), hold: new HoldReading(), helpers: new Helpers() };
            let read = 0;
            const now = () => {
                for (; read < s.live.length; read += 1) { const { event, at } = s.live[read]!; readings.count.changed(event); readings.hold.changed(event); readings.helpers.take(event, at!); }
                return {
                    shells: agentShells(s.live).running.map((x) => x.key), count: readings.count.count(s.live), kinds: readings.count.kinds(s.live),
                    hold: readings.hold.at(s.live, T + 500_000, T + 500_001).hold?.helpers ?? 0, helpers: readings.helpers.view().map((h) => h.state),
                };
            };
            const works = { shells: ['h1'], count: 1, kinds: ['subagent'], hold: 1, helpers: ['working'] };
            s.session.prompt('Go', 'you');
            s.emit({ sessionUpdate: 'tool_call', toolCallId: 'toolu_h1', name: 'Agent', title: 'Agent', status: 'pending' });
            s.emit({ ...notice('background tasks'), _meta: { 'particle.academy/background_tasks': [] } });
            s.emit(helper({ event: 'started', isBackgrounded: false }));
            expect(now()).toEqual(works);
            if (moved) { s.emit(helper({ event: 'updated', patch: { isBackgrounded: true } })); s.emit(ROWS['the list of what runs']!); }
            s.endWith(outcome);
            expect(now()).toEqual(moved ? works : { shells: [], count: 0, kinds: [], hold: 0, helpers: ['stopped'] });
        }
    });

    it('two thoughts with only such a row between them, the first of them over, stay two', () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(thought('One.'));
        s.emit(mine('t1'));
        s.emit(ROWS['a helper that starts']!);
        s.emit(thought('Two.'));
        expect(s.chat().filter((l) => l.startsWith('thinking')).join('|')).not.toContain('One.Two.');
    });

    it('that it works on, and a helper’s own calls, still wait for the reply: they come all the time and change nothing', () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        const before = s.live.length;
        s.emit(helper({ event: 'progress' }));
        s.emit(theirs('t1'));
        expect(s.live).toHaveLength(before);
    });
});

describe('every row Genie writes itself', () => {
    /** Each kind of row Genie writes, by what makes the session write it. */
    type S = ReturnType<typeof open>;
    const BESIDE: Record<string, { kind: StreamEvent['kind']; act: (s: S) => void }> = {
        'mail delivered': { kind: 'message', act: (s) => s.mail() },
        'your message': { kind: 'message', act: (s) => { s.session.prompt('Also this', 'you'); } },
        'your message, waiting': { kind: 'message', act: (s) => { s.session.hold(); s.session.prompt('Later', 'you'); } },
        'a waiting message taken back': { kind: 'prompt_delivery', act: (s) => { s.session.hold(); const id = s.session.prompt('Later', 'you')!; s.session.withdrawPrompt(id, 'withdrawn'); } },
        'a notice': { kind: 'notice', act: (s) => { s.session.notice('The plan reminder stopped.'); } },
        'a command started': { kind: 'notice', act: (s) => { s.session.commandStarted({ processId: 'proc_1', workspaceId: 'ws', command: 'npm test' }); } },
        'the plan': { kind: 'plan', act: (s) => { s.session.reportPlan([{ content: 'Look', status: 'in_progress' }]); } },
        'an approval answered': { kind: 'approval', act: (s) => { void s.ask(); s.session.answerApproval('allow'); } },
    };

    for (const [name, { kind, act }] of Object.entries(BESIDE)) it(`${name}: shown at once, and the reply is not cut, live, on the phone or after a restart`, async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        const before = s.live.length;
        act(s);
        expect(s.live.slice(before).map((r) => r.event.kind), 'shown before the reply goes on').toContain(kind);
        s.emit(chunk(B, 'm1'));
        expect(s.bubbles()).toEqual([WHOLE]);
        expect(s.phone().filter((l) => l.startsWith('agent'))).toEqual([`agent: ${WHOLE}`]);
        s.end();
        expect((await s.reloaded()).filter((l) => l.startsWith('agent'))).toEqual([`agent: ${WHOLE}`]);
    });

    it('THE LIST: each kind Genie writes is decided on, and every one that stands beside a reply is tried above', () => {
        expect(GENIE_ROWS).toEqual({
            turn: 'ends', stopped: 'ends', finished: 'ends',
            message: 'beside', prompt_delivery: 'beside', notice: 'beside', plan: 'beside', approval: 'beside',
        });
        const beside = Object.entries(GENIE_ROWS).filter(([, does]) => does === 'beside').map(([kind]) => kind);
        expect([...new Set(Object.values(BESIDE).map((b) => b.kind))].sort()).toEqual(beside.sort());
    });

    it('THE CALLERS: every row goes through the list — a new caller, or a row written another way, is decided on here', () => {
        const src = readFileSync(new URL('../src/core/session.ts', import.meta.url), 'utf8').split(/\r?\n/).map((l) => l.replace(/^\s*(\*|\/\/).*$/, ''));
        const calls = src.flatMap((l) => l.match(/this\.#emitRow\(.*/g) ?? []);
        const kinds = new Map<string, number>();
        for (const c of calls) {
            const kind = /^this\.#emitRow\(\{ kind: '(\w+)'/.exec(c)?.[1] ?? /^this\.#emitRow\((commandRow|promptRow|\{ \.\.\.row|heldShownAs)/.exec(c)?.[1] ?? `undecided: ${c}`;
            kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
        }
        expect(calls.length, 'the scan finds them').toBeGreaterThan(40);
        // `commandRow` is a notice, `promptRow` and `{ ...row` a message, `heldShownAs` one or the other.
        expect([...kinds.keys()].sort()).toEqual(['approval', 'commandRow', 'finished', 'heldShownAs', 'notice', 'plan', 'prompt_delivery', 'promptRow', 'stopped', 'turn', '{ ...row'].sort());
        // The two ways to the ledger beside it: a row off the wire, and the list's own.
        expect(src.filter((l) => l.includes('this.#writeRow(')).length).toBe(2);
    });
});

describe('what still ends a reply, and what still starts one', () => {
    it('a NEW message id after the mail is a new bubble, Claude and Codex', async () => {
        const claude = open();
        claude.session.prompt('Go', 'you');
        claude.claude(start('msg_01A'));
        claude.claude(delta('First.'));
        claude.claude(stop);
        claude.mail();
        claude.claude(start('msg_01B'));
        claude.claude(delta('second'));
        claude.end();
        expect(claude.bubbles()).toEqual(['First.', 'second']);
        expect(await claude.reloaded()).toEqual(['you: Go', 'agent: First.', 'mail: The build is ready.', 'agent: second']);

        const codex = open();
        codex.session.prompt('Go', 'you');
        codex.emit(chunk('First.', 'item_1'));
        codex.mail();
        codex.emit(chunk('second', 'item_2'));
        expect(codex.bubbles()).toEqual(['First.', 'second']);
    });

    it('the agent’s own tool call ends it, mail before or not', () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk('Looking', 'm1'));
        s.mail();
        s.emit(mine('t1'));
        s.emit(chunk('Found it', 'm1'));
        expect(s.bubbles()).toEqual(['Looking', 'Found it']);
    });

    it('a thought ends it too', () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk('One.', 'm1'));
        s.mail();
        s.emit(thought('hmm'));
        s.emit(chunk('Two.', 'm1'));
        expect(s.bubbles()).toEqual(['One.', 'Two.']);
    });

    it('a turn’s end ends it: nothing in the next turn is added to it', () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk('One.', 'm1'));
        s.mail();
        s.end();
        s.emit(chunk('Two.', 'm1'));
        expect(s.bubbles()).toEqual(['One.', 'Two.']);
    });

    it('a subagent’s call and a provider’s notice after the mail do not cut it, and what was held before the mail is before it', async () => {
        const s = open();
        s.session.prompt('Go', 'you');
        s.emit(chunk(A, 'm1'));
        s.emit(theirs('t1'));
        s.mail();
        s.emit(theirs('t2'));
        s.emit(notice('task progress'));
        s.emit(chunk(B, 'm1'));
        expect(s.bubbles()).toEqual([WHOLE]);
        expect(s.kinds()).toEqual(['turn', 'message', 'message', 'tool', 'message', 'tool', 'notice', 'message']);
        s.end();
        expect((await s.stored()).map((r) => r.event.kind).slice(0, 8)).toEqual(s.kinds().slice(0, 8));
    });
});

describe('everything else that reads a reply says it once, whole', () => {
    const ev = (event: StreamEvent, i: number): TimedEvent => ({ id: `r${i}`, event, at: T + i * 1000 });
    const say = (text: string, over: Partial<Extract<StreamEvent, { kind: 'message' }>> = {}): StreamEvent => ({ kind: 'message', speaker: 'agent', peerName: null, text, ...over });
    const you = say('Also this', { speaker: 'you' });
    const LEDGER = [{ kind: 'turn', n: 1, by: 'you' } as StreamEvent, say(A), you, say(WHOLE, { continues: true })];
    const rows = LEDGER.map(ev);

    it('wholeReplies: the whole text where the reply began, one row; nothing across a turn; the same array when there is nothing to join', () => {
        const joined = wholeReplies(rows);
        expect(texts(joined)).toEqual([WHOLE, 'Also this']);
        expect(joined[1]).toMatchObject({ id: 'r1', at: T + 1000 });
        const plain = rows.slice(0, 3);
        expect(wholeReplies(plain)).toBe(plain);
        // Its beginning is not here: a window that starts after it, a turn between, another reply before it. It is whole as it stands.
        expect(texts(wholeReplies(rows.slice(2)))).toEqual(['Also this', WHOLE]);
        expect(texts(wholeReplies([ev(say(A), 0), ev({ kind: 'turn', n: 2, by: null }, 1), ev(say(WHOLE, { continues: true }), 2)]))).toEqual([A, WHOLE]);
        expect(texts(wholeReplies([ev(say('Old.'), 0), ev(say(WHOLE, { continues: true }), 1)]))).toEqual(['Old.', WHOLE]);
    });

    it('the chat joins nothing across a turn either', () => {
        const detail = (between: TimedEvent[]): ChatDetail => ({ agent: { id: 'a', name: 'main', provider: 'claude', fidelity: 'declared' }, session: null, rows: [ev(say(A), 0), ...between, ev(say(WHOLE, { continues: true }), 2)] });
        const said = (between: TimedEvent[]) => chatThreadFrom(detail(between), 'a', [], () => T).messages.map((m) => m.text);
        expect(said([]), 'without one it does').toEqual([WHOLE]);
        expect(said([ev({ kind: 'turn', n: 2, by: null }, 1)])).toEqual([A, WHOLE]);
    });

    it('the transcript doctor mode gives (a source pin: that module starts Electron)', () => {
        const src = readFileSync(new URL('../src/main/doctor.ts', import.meta.url), 'utf8');
        expect(src).toContain('transcript: (limit) => wholeReplies(host.rowsFor(record.id).slice(-limit)).map(');
    });

    it('the Dashboard’s feed', () => {
        const items = activityFeed({ agentId: 'a', rows, session: null, now: T + 5000 }).items.filter((i) => i.kind === 'reply');
        expect(items.map((i) => i.text)).toEqual([WHOLE]);
    });

    it('the conversation carried to another provider', () => {
        const carry = buildCarryOver({ from: 'claude', to: 'codex', agentName: 'main', rows, plan: [], since: null })!;
        expect(carry.text.split(A)).toHaveLength(2);
        expect(carry.text).toContain(`main: ${WHOLE}`);
    });

    it('a question asked in doctor mode', async () => {
        const ledger: TimedEvent[] = [];
        let ended = 0;
        const listeners = new Set<(id: AgentId) => void>();
        const host: OsaHostLike = {
            prompt: () => { ledger.push(rows[0]!); return true; },
            rowsFor: () => ledger, probe: () => running,
            subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
            turnsEndedThisRun: () => ended,
        };
        const answer = askAndWait(host, 'osa', 'What is new?', 2_000);
        ledger.push(...rows.slice(1));
        ended = 1;
        for (const l of listeners) l('osa' as AgentId);
        expect(await answer).toEqual({ ok: true, reply: WHOLE });
    });

    it('a flow step that waits for the reply', async () => {
        const ledger: { event: unknown }[] = [];
        let turnState = 'idle';
        const listeners = new Set<(id: string) => void>();
        const sessions: AgentSessionsPort = {
            session: () => ({ running: true, turnState, pendingApproval: null }),
            rows: () => ledger,
            prompt: () => { turnState = 'working'; ledger.push(rows[0]!); return true; },
            subscribe: (l) => { listeners.add(l); return () => { listeners.delete(l); }; },
        };
        const ask = waitingPrompter({ sessions, resolve: () => ({ kind: 'one', id: 'agent_a' as never }), agent: () => ({ name: 'main', workspaceId: 'ws' }), asleep: () => false, by: 'flow "round"', after: () => () => {} });
        const reply = ask('claude:main', 'What is new?');
        await new Promise((r) => setTimeout(r, 0));
        ledger.push(...rows.slice(1));
        turnState = 'idle';
        for (const l of listeners) l('agent_a');
        expect(await reply).toBe(WHOLE);
    });

    it('an agent’s history loaded in doctor mode', async () => {
        const home = temp();
        const ws = join(home, 'project');
        await mkdir(ws, { recursive: true });
        const store = new Store(home);
        const r = agentRecord({ id: mintAgentId(), workspaceId: 'ws_a', provider: 'claude', name: 'main' });
        await store.writeWorkspaces([{ id: 'ws_a', path: ws }]);
        await store.writeAgents([r]);
        await openAgentThread(openDurableStore(sessionsDir(home)), r.id).record(LEDGER as never);
        const tool = doctorDataTools({ genieHome: home }).find((t) => t.definition.name === 'loadAgent')!;
        const answer = await tool.handler({ workspace: 'project', agent: 'main' } as never, { server: 'genie', tool: 'loadAgent', headers: {} });
        const history = (JSON.parse(answer.text) as { history: { rows: { kind: string; text: string }[] } }).history.rows;
        expect(history.filter((h) => h.kind === 'message').map((h) => h.text)).toEqual([WHOLE, 'Also this']);
    });
});
