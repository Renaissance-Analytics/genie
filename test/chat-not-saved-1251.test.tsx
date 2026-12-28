// @vitest-environment happy-dom
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HarnessError } from '@particle-academy/prism-harness';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { chatContext } from '../src/core/chat-view.js';
import { needsYouCount, noticeClass } from '../src/core/deck.js';
import { resolveDeckAnswer } from '../src/core/deck-resolve.js';
import { agentRecord, mintAgentId, threadKeyFor, type AgentId } from '../src/core/identity.js';
import { KEPT_WORDS, NOT_SAVED_DECK_PREFIX, notSavedDeckItem, SAVE_CHAT_OPTION, type NotSaved } from '../src/core/not-saved.js';
import type { ProcessTree } from '../src/core/process-tree.js';
import type { LiveSession } from '../src/core/roster.js';
import { AgentSession, type DriverEvents, type SessionDriverFactory } from '../src/core/session.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { LockHere } from '../src/core/thread-lock-guard.js';
import { openAgentThread, readWholeHistory, ThreadStore } from '../src/core/thread-store.js';
import { KEEP_ROWS, saveChatNow, unsavedRowsOf } from '../src/core/unsaved-chat.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import { SessionHost } from '../src/main/session-host.js';
import { AgentView, type AgentOpsProps } from '../src/renderer/components/AgentView.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { ChatNotSaved } from '../src/renderer/components/ChatNotSaved.js';

/**
 * A CHAT THAT IS NOT BEING SAVED (Tynn #1251). Its rows were dropped and Genie said so once, in the work stream; the owner found out by
 * finding an old chat weeks later. Now the rows wait, in order and within a bound, and are written once they can be; and the chat itself
 * says that it is not being saved, why, and has the one button that fixes it, with a notice that stays until it is.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const dirs: string[] = [];
let dir: string, id: AgentId, live: ChildProcess;
beforeAll(async () => { live = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); await new Promise((resolve) => { live.once('spawn', resolve); }); });
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'genie-1251-kept-')); dirs.push(dir); id = mintAgentId(); });
afterAll(() => { live.kill(); for (const d of dirs) rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
const noTree: ProcessTree = { snapshot: () => [], killTree: (pids) => ({ killed: pids.length, refused: false }) };

/** The real store, whose file somebody else holds for as long as `fault` says so. */
class HeldStore extends ThreadStore {
    fault: unknown = new HarnessError('session_locked', 'held');
    override withLock<T>(key: string, callback: () => T | Promise<T>, ttl?: number, wait?: number): Promise<T> {
        return this.fault === null ? super.withLock(key, callback, ttl, wait) : Promise.reject(this.fault);
    }
}
function run(store: ThreadStore) {
    let events: DriverEvents = {};
    const driverFactory: SessionDriverFactory = (options) => { events = options.events; return { start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } }; };
    const shown: StreamEvent[] = [];
    const session = new AgentSession({ agentId: id, cwd: dir, store, driverFactory, processTree: noTree, onEvent: (e) => { shown.push(e); } });
    session.start();
    const turn = (text: string) => { session.prompt(text, 'you'); events.onUpdate?.({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `answer to ${text}` } } as never); events.onTurnEnd?.({ stopReason: 'end_turn', isError: false, raw: null }); };
    return { session, shown, turn, notices: () => shown.flatMap((e) => (e.kind === 'notice' && /saved/.test(e.message) ? [`${e.level}: ${e.message}`] : [])) };
}
const texts = async (store: ThreadStore) => (await readWholeHistory(store, id)).rows.flatMap((r) => (r.event.kind === 'message' ? [r.event.text] : []));
const note = (message: string, at = '2026-12-14T10:14:00.000Z') => ({ message: { kind: 'notice', level: 'info', message }, at });
const notes = async (store: ThreadStore) => (await openAgentThread(store, id).messages()).map((m) => (m.message as { message?: string }).message);

describe('rows that cannot be written', () => {
    it('wait, in order, through a restart of the agent, and are written once: each with the time it was said', async () => {
        const store = new HeldStore(dir);
        const first = run(store);
        first.turn('one');
        await first.session.settled();
        const second = run(store);
        second.turn('two');
        await second.session.settled();
        expect(first.session.unpersistedEvents).toBeGreaterThanOrEqual(6);
        const freed = new Date().toISOString();
        await new Promise((r) => { setTimeout(r, 20); });
        store.fault = null;
        second.turn('three');
        await second.session.settled();
        expect(await texts(store)).toEqual(['one', 'answer to one', 'two', 'answer to two', 'three', 'answer to three']);
        const log = readFileSync(join(dir, `${createHash('sha256').update(threadKeyFor(id)).digest('hex').slice(0, 32)}.jsonl`), 'utf8').trimEnd().split('\n').map((l) => JSON.parse(l) as { position: number; recorded_at: string; message: { text?: string } });
        expect(log.map((r) => r.position)).toEqual(log.map((_, n) => n + 1));
        expect(log.find((r) => r.message.text === 'answer to two')!.recorded_at < freed).toBe(true);
        expect(second.session.unpersistedEvents).toBe(0);
        expect(second.session.notSaved).toBeNull();
    }, 60_000);

    it('are tried again by themselves, with nobody saying anything', async () => {
        const store = new HeldStore(dir), rows = unsavedRowsOf(store, id);
        rows.bound({ againMs: 30 });
        await rows.add([note('a')], store.fault);
        expect(rows.state).not.toBeNull();
        store.fault = null;
        await vi.waitFor(async () => { expect(await notes(store)).toEqual(['a']); }, { timeout: 10_000 });
        // The row is in the file before the write has returned: only then is the chat no longer said to be unsaved.
        await vi.waitFor(() => { expect(rows.state).toBeNull(); }, { timeout: 10_000 });
    });

    it('within a bound: past it the oldest go, are counted, and it is said', async () => {
        const store = new HeldStore(dir), rows = unsavedRowsOf(store, id);
        const told: Array<[string | null, number]> = [];
        rows.listen((state, lost) => { told.push([state?.words ?? null, lost]); });
        rows.bound({ keepRows: 5 });
        await rows.add(['a', 'b', 'c'].map((n) => note(n)), store.fault);
        await rows.add(['d', 'e', 'f', 'g', 'h'].map((n) => note(n)));
        expect(rows.state).toMatchObject({ lost: 3 });
        store.fault = null;
        expect(await rows.flush()).toBe(true);
        expect(await notes(store)).toEqual(['d', 'e', 'f', 'g', 'h']);
        expect(told.at(-1)).toEqual([null, 3]);
        rows.bound({ keepRows: KEEP_ROWS, keepBytes: 400 });
        store.fault = new HarnessError('session_locked', 'held');
        await rows.add(['x', 'y', 'z'].map((n) => note(n.repeat(150))), store.fault);
        expect(rows.state).toMatchObject({ lost: 1 });
    });

    it('a write that failed after it wrote is cut back: tried again, its rows are there once', async () => {
        const store = new ThreadStore(dir);
        await openAgentThread(store, id).record([note('before').message]);
        const handle = await open(join(dir, 'any'), 'w');
        const files = Object.getPrototypeOf(handle) as { sync(): Promise<void> };
        await handle.close();
        const sync = vi.spyOn(files, 'sync').mockRejectedValueOnce(Object.assign(new Error('disk'), { code: 'EIO' }));
        try {
            const rows = unsavedRowsOf(store, id);
            await rows.add([note('a'), note('b')], new Error('x'));
            expect(await rows.flush()).toBe(false);
            expect(await notes(store)).toEqual(['before']);
            expect(await rows.flush()).toBe(true);
        } finally { sync.mockRestore(); }
        expect(await notes(store)).toEqual(['before', 'a', 'b']);
    });
});

describe('what is said', () => {
    it('the work stream says it when it stops, and when it is saved again; the reason is in plain words', async () => {
        const store = new HeldStore(dir), { session, turn, notices } = run(store);
        turn('one');
        await session.settled();
        turn('two');
        await session.settled();
        expect(notices()).toEqual([`error: ${session.notSaved!.words}`]);
        store.fault = null;
        await session.settled();
        expect(notices()).toEqual([expect.stringMatching(/^error: This chat is not being saved: /), 'info: This chat is being saved again.']);
    }, 30_000);

    it.each([
        ['ENOSPC', 'the disk is full.', 'Try again'],
        ['EACCES', 'this computer does not let Genie write to its file.', 'Try again'],
        ['session_locked', 'Genie cannot tell which program is using its file. If another Genie uses it, close that one first.', 'Save it here'],
    ])('%s: %s', async (code, why, label) => {
        const rows = unsavedRowsOf(new HeldStore(dir), id);
        // No lock is there to be read, as when it is gone again by the time of the look.
        await rows.add([note('a')], Object.assign(new Error('internal words'), { code }));
        expect(rows.state).toMatchObject({ words: `This chat is not being saved: ${why}`, label, lost: 0 });
        expect(rows.state!.words).not.toMatch(/lock|session|boot|internal/i);
    });
});

describe('the button', () => {
    const NONCE = 'f40cf501624df7fbfab918e560382c93';
    const TAKEN = Date.now() - 60 * 60_000;
    const at = (over: Partial<LockHere> = {}) => async (): Promise<LockHere> => ({ platform: 'win32', boot: null, bootedAt: TAKEN - 60_000, processes: 'win32:kernel', local: true, pidIsDead: () => false, ...over });
    /** A lock that names a process that is running, one hour old. */
    const locked = (over: Partial<LockHere> = {}) => {
        const store = new ThreadStore(dir, { lockHere: at(over) });
        const path = join(dir, `${createHash('sha256').update(threadKeyFor(id)).digest('hex').slice(0, 32)}.json.lock`);
        mkdirSync(path);
        const boot = `cim-utc-ticks:${(BigInt(TAKEN - 60_000) + 62_135_596_800_000n) * 10_000n}`;
        const file = join(path, `owner-${NONCE}.json`);
        writeFileSync(file, `${JSON.stringify({ version: 2, pid: live.pid, identity: { platform: 'win32', boot_id: boot, pid_namespace: 'win32:kernel' }, nonce: NONCE, released: false, expires_at: 1 })}\n`);
        utimesSync(file, new Date(TAKEN), new Date(TAKEN));
        return store;
    };
    const waiting = async (store: ThreadStore) => { await unsavedRowsOf(store, id).add([note('a')], new HarnessError('session_locked', 'held')); return unsavedRowsOf(store, id); };

    it('a process that may own it keeps it, and the answer says which one to close; nothing is lost', async () => {
        const store = locked(), rows = await waiting(store);
        expect(rows.state).toMatchObject({ words: 'This chat is not being saved: another program on this computer is using its file.', label: 'Save it now' });
        for (const started of [TAKEN - 5_000, null]) {
            expect(await saveChatNow(store, id, async () => started)).toEqual({ ok: false, reason: `Process ${live.pid} on this computer may still be writing to this chat. Close it, then try again.` });
        }
        expect(rows.unsaved).toBe(1);
    });

    it('a process that began after the lock was taken only has its number: the chat is saved', async () => {
        const store = locked(), rows = await waiting(store);
        expect(await saveChatNow(store, id, async (pid) => (pid === live.pid ? TAKEN + 30 * 60_000 : null))).toEqual({ ok: true });
        expect(await notes(store)).toEqual(['a']);
        expect(rows.state).toBeNull();
    });

    it('a shared folder: the words ask to close the other Genie first, and the person\'s word saves it', async () => {
        const store = locked({ local: false }), rows = await waiting(store);
        expect(rows.state).toMatchObject({ words: expect.stringMatching(/shared or synced folder.*close it first\.$/), label: 'Save it here' });
        expect(await saveChatNow(store, id, async () => null)).toEqual({ ok: true });
        expect(await notes(store)).toEqual(['a']);
    });
});

describe('from the host', () => {
    it('the agent\'s session says it, the host lists it, and its button saves it', async () => {
        const store = new HeldStore(dir);
        const driverFor = () => (() => ({ start: () => {}, prompt: () => {}, kill: () => {}, get running() { return true; }, get cliSessionId() { return null; } })) as unknown as SessionDriverFactory;
        const host = new SessionHost({ userData: dir, driverFor, processTree: noTree, store: () => store });
        const record = agentRecord({ id, workspaceId: 'orbit', provider: 'claude', name: 'atlas' });
        expect(host.start(record, dir)).toEqual({ ok: true });
        expect(host.probe(id)).toMatchObject({ notSaved: null });
        host.prompt(id, 'hello', 'you');
        await host.settled();
        const state = host.probe(id)!.notSaved!;
        expect(state.words).toMatch(/^This chat is not being saved: /);
        expect(host.chatsNotSaved()).toEqual([{ agentId: id, state }]);
        expect(await host.saveChat(id)).toEqual({ ok: false, reason: state.words });
        store.fault = null;
        expect(await host.saveChat(id)).toEqual({ ok: true });
        expect(await texts(store)).toEqual(['hello']);
        expect([host.probe(id)!.notSaved, host.chatsNotSaved()]).toEqual([null, []]);
    }, 30_000);

    it('genie-host looks at the locks when it starts, puts the notice on the Deck and answers it', () => {
        const source = readFileSync('src/main/genie-host.ts', 'utf8');
        expect(source).toMatch(/void host\.clearGoneLocks\(\);/);
        expect(source).toMatch(/\.\.\.chatsNotSaved\(\),/);
        expect(source).toMatch(/saveChat: \(agentId\) => host\.saveChat\(agentId as AgentId\),/);
    });
});

const STATE: NotSaved = { words: 'This chat is not being saved: the disk is full.', label: 'Try again', since: 5, lost: 0 };
describe('the notice', () => {
    const item = notSavedDeckItem({ agentId: 'a1', agentName: 'atlas', workspaceId: 'orbit', state: { ...STATE, lost: 12 } });
    it('waits on the person and counts; it names the agent and the reason, and has the one button', () => {
        expect([noticeClass(item), needsYouCount([item]), item.title]).toEqual(['action', 1, 'atlas’s chat is not being saved']);
        expect(item.detail).toBe(`${STATE.words}\nIts 12 oldest new lines did not fit and are not saved.\n${KEPT_WORDS}`);
        expect(item.answer).toEqual({ kind: 'inline', options: [{ id: SAVE_CHAT_OPTION, label: 'Try again', tone: 'ok' }] });
        expect(resolveDeckAnswer(item, SAVE_CHAT_OPTION)).toEqual({ kind: 'save-chat', agentId: 'a1' });
    });

    it('its answer saves that chat; a refusal comes back in its own words', async () => {
        const asked: string[] = [];
        let answer: { ok: true } | { ok: false; reason: string } = { ok: true };
        const ports = { deckItems: () => [item], saveChat: async (agentId: string) => { asked.push(agentId); return answer; } } as unknown as DeckAnswerPorts;
        await answerDeck({ kind: 'deck.answer', item, optionId: SAVE_CHAT_OPTION }, ports);
        expect(asked).toEqual(['a1']);
        answer = { ok: false, reason: 'Close it, then try again.' };
        await expect(answerDeck({ kind: 'deck.answer', item, optionId: SAVE_CHAT_OPTION }, ports)).rejects.toThrow('Close it, then try again.');
    });
});

describe('in the chat and in the Agent view', () => {
    const agent = { id: 'a1', name: 'atlas', provider: 'claude', fidelity: 'declared' as const };
    const session = (notSaved: NotSaved | null) => ({ failure: null, pendingApproval: null, running: true, turnState: 'idle', plan: null, contextUsed: null, contextSize: null, startedAt: 1, notSaved } as unknown as LiveSession);
    const saves = { onSaveChat: () => Promise.resolve({ ok: true as const }) };
    const chat = (notSaved: NotSaved | null, may = true) => {
        const thread: ChatThread = { agentId: 'a1', name: 'atlas', fidelity: 'declared', unread: null, context: chatContext({ agent, session: session(notSaved), rows: [] }), messages: [] };
        return renderToStaticMarkup(<ChatFlyout thread={thread} onSend={() => {}} onClose={() => {}} notSaved={notSaved} {...(may ? saves : {})} />);
    };
    const view = (notSaved: NotSaved | null) => renderToStaticMarkup(
        <AgentView agent={{ ...agent, cwd: '/w/orbit', instructions: null }} session={session(notSaved)} rows={[]} tab="stream" lanes={null} at={null} selectedId={null} turns={0} cost={null} onNavigate={() => {}} onSelect={() => {}} onStart={() => {}} onStop={() => {}} onTakeOver={() => {}} now={() => 2_000}
            ops={{ mode: 'manual', accessScope: 'self', budgetUsd: null, deletePreview: null, diagnosis: null, lastOutcome: null } as unknown as AgentOpsProps} {...saves} />);

    it('both say it with the reason and one button; a chat that is saved says nothing', () => {
        for (const html of [chat(STATE), view(STATE)]) {
            expect(html).toContain(STATE.words);
            expect(html.match(/data-action="save-chat"/g)).toHaveLength(1);
            expect(html).toContain('Try again');
        }
        // Above the composer, where the person writes; not among the messages.
        expect(chat(STATE).indexOf('data-chat-not-saved')).toBeLessThan(chat(STATE).indexOf('role="textbox"'));
        for (const html of [chat(null), view(null)]) expect(html).not.toContain('data-chat-not-saved');
        expect(chat(STATE, false)).not.toContain('data-action="save-chat"');
    });

    it('in the Agent view it is above the columns, as wide as the page: beside them its words were one letter to a line', () => {
        const html = view(STATE);
        // The columns' own container: the page's header has one of its own, further up.
        const columns = '<div class="@container flex min-h-0 flex-1">';
        expect(html.split(columns)).toHaveLength(2);
        expect(html.indexOf('data-stream-not-saved')).toBeGreaterThan(-1);
        expect(html.indexOf('data-stream-not-saved')).toBeLessThan(html.indexOf(columns));
    });

    it('the button says it is at work, then why it could not; the same reason is not said twice', async () => {
        let answer!: (a: { ok: true } | { ok: false; reason: string }) => void;
        const box = document.createElement('div'), root = createRoot(box);
        await act(async () => { root.render(<ChatNotSaved state={{ ...STATE, lost: 1 }} onSave={() => new Promise((r) => { answer = r; })} />); });
        expect(box.querySelector('[data-chat-lost]')!.textContent).toBe('Its oldest new line did not fit and is not saved.');
        const button = () => box.querySelector<HTMLButtonElement>('[data-action="save-chat"]')!;
        const press = async (reason: string) => {
            await act(async () => { button().click(); });
            expect([button().textContent, button().disabled]).toEqual(['Saving…', true]);
            await act(async () => { answer({ ok: false, reason }); });
            return box.querySelector('[data-save-refused]')!.textContent;
        };
        expect(await press('Close it, then try again.')).toBe('Close it, then try again.');
        expect(await press(STATE.words)).toBe('Still not saved.');
        expect(button().disabled).toBe(false);
        await act(async () => { root.unmount(); });
    });

    it('the chat\'s button is the notice\'s answer', () => {
        expect(readFileSync('src/renderer/App.tsx', 'utf8')).toMatch(/onSaveChat=\{async \(agentId\) => \{[\s\S]{0,500}NOT_SAVED_DECK_PREFIX[\s\S]{0,300}kind: 'deck\.answer', item, optionId: SAVE_CHAT_OPTION/);
        expect(NOT_SAVED_DECK_PREFIX.length).toBeGreaterThan(0);
        expect(readFileSync('src/renderer/Shell.tsx', 'utf8').match(/onSaveChat=\{scoped \|\| readOnly \? undefined : onSaveChat\}/g)).toHaveLength(2);
    });
});
