// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { deckItemsFrom } from '../src/core/deck-sources.js';
import type { DockNotice } from '../src/core/dock.js';
import type { PendingQuestion } from '../src/main/attention-store.js';
import { QuestionWindow, type QuestionView } from '../src/main/question-window.js';
import { useDockNotices, DOCK_NOTICE_MS } from '../src/renderer/dock-notice.js';
import { EMPTY_SNAPSHOT } from '../src/renderer/bridge.js';
import { MobileShell } from '../src/renderer/components/MobileShell.js';
import { QuestionForm } from '../src/renderer/components/QuestionForm.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * AN OLD QUESTION OF AN AGENT THE PERSON STOPPED (Tynn #1771). Its answer does not start the agent. The person knows that before they
 * press, and after it: "Kept. atlas reads it when you start it.", with Start beside it, wherever they answered.
 */
registerAppIcons();
const QUESTIONS = [{ header: 'Engine', question: 'Which engine?', options: [{ label: 'Postgres' }, { label: 'SQLite' }] }];
const q = (id: string, over: Partial<DeckItem> = {}): DeckItem => ({
    id, source: 'agent-question', agentId: 'agent_a', agentName: 'atlas', workspaceId: 'ws_1', workspaceName: 'orbit-api', title: 'Engine', blocking: true, priority: 'normal', at: 10,
    answer: { kind: 'form', fields: 1, questions: QUESTIONS }, forwardedFrom: null, ...over,
} as DeckItem);
const STOPPED = { stoppedByYou: true } as Partial<DeckItem>;
const BEFORE = 'You stopped atlas. It reads your answer when you start it.', AFTER = 'Kept. atlas reads it when you start it.';
let root: Root, box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { vi.useRealTimers(); await act(async () => { root.unmount(); }); document.body.innerHTML = ''; vi.resetModules(); });
const draw = (what: ReactNode) => act(async () => { root.render(what); });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const press = (sel: string) => { const el = $(sel); if (!el) throw new Error(`nothing to press: ${sel}`); return act(async () => { el.click(); }); };
const START = '[data-answer-kept] [data-action="kept-start"]', CLOSE = '[data-answer-kept] [data-action="kept-close"]';

describe('the host marks it', () => {
    const pending = { id: 'q_1', agentId: 'agent_a', agentName: 'atlas', workspaceId: 'ws_1', questions: QUESTIONS, priority: 'normal', askedAt: '2026-10-11T05:00:00.000Z' } as unknown as PendingQuestion;
    const items = (stopped: boolean) => deckItemsFrom({ questions: [pending], userList: [], unreadDms: [], agents: {}, stoppedByPerson: () => stopped } as Parameters<typeof deckItemsFrom>[0]);
    it('from the moment its agent is stopped until it is started; unchanged it is the same item', () => {
        const runs = items(false)[0]!, off = items(true)[0]!;
        expect([(runs as { stoppedByYou?: true }).stoppedByYou, (off as { stoppedByYou?: true }).stoppedByYou]).toEqual([undefined, true]);
        expect(items(true)[0]).toBe(off);
        expect(items(false)[0]).not.toHaveProperty('stoppedByYou');
    });
});

describe('before the press', () => {
    it('the card says that the agent is stopped, and only then', async () => {
        await draw(<QuestionForm item={q('q_1', STOPPED)} answering={null} onSubmit={() => {}} />);
        expect($('[data-question-stopped]')?.textContent).toBe(BEFORE);
        await draw(<QuestionForm item={q('q_1')} answering={null} onSubmit={() => {}} />);
        expect($('[data-question-stopped]')).toBeNull();
    });
});

describe('after it, in the main window', () => {
    const nothing = () => {};
    const kept = { kind: 'kept', name: 'atlas', agentId: 'agent_a' } as unknown as DockNotice;
    const shell = (onStart?: (id: string) => void, onClose = nothing) => draw(<Shell route="genie://dashboard?group=workspace" snapshot={{ ...EMPTY_SNAPSHOT, workspaces: [] }} servable={['dashboard']} agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null}
        onNavigate={nothing} onOpenAgent={nothing} onAddAgent={nothing} onAddWorkspace={nothing} onOpenPalette={nothing} onSelectRow={nothing} onSend={nothing} onCloseChat={nothing} answeringApproval={null} onAnswerApproval={nothing} onAnswerDeckItem={nothing}
        dockNotice={kept} onDismissDockNotice={onClose} {...(onStart ? { onStartAgent: onStart } : {})} />);
    it('it says so, with Start beside it', async () => {
        const started: string[] = [], closed = vi.fn();
        await shell((id) => { started.push(id); }, closed);
        expect($('[data-answer-kept]')?.textContent).toContain(AFTER);
        await press(START);
        expect(started).toEqual(['agent_a']);
        await press(CLOSE);
        expect(closed).toHaveBeenCalledTimes(1);
    });
    it('a window that may not start it has no Start', async () => {
        await shell();
        expect([$('[data-answer-kept]') !== null, $(START)]).toEqual([true, null]);
    });
    it('it stays until it is put away or the agent runs', async () => {
        vi.useFakeTimers();
        let dock!: ReturnType<typeof useDockNotices>;
        const Dock = ({ state }: { state: string }) => { dock = useDockNotices([{ id: 'agent_a', state }]); return null; };
        await draw(<Dock state="stopped" />);
        await act(async () => { dock.say(kept); });
        await act(async () => { await vi.advanceTimersByTimeAsync(DOCK_NOTICE_MS * 3); });
        expect(dock.notice).toBe(kept);
        await draw(<Dock state="working" />);
        expect(dock.notice).toBeNull();
    });
});

describe('after it, on the phone', () => {
    it('it says so above the list, with Start', async () => {
        const start = vi.fn();
        const over = { kept: { agentId: 'agent_a', name: 'atlas', onStart: start, onClose: () => {} } } as object;
        await draw(<MobileShell host="alphar" locked={false} refusal={null} items={[]} answering={null} onAnswer={() => {}} onDisconnect={() => {}} {...over} />);
        expect($('[data-answer-kept]')?.textContent).toContain(AFTER);
        await press(START);
        expect(start).toHaveBeenCalledTimes(1);
    });
});

/** The page of the question window over the real controller: the preload's calls and the host's answers are stand-ins. */
async function questionPage(first: DeckItem[], started: unknown = { ok: true }) {
    let items = first, last: QuestionView | null = null, push: (v: QuestionView) => void = () => {}, open = false;
    let closed: () => void = () => {};
    const asked: string[] = [];
    const ctl = new QuestionWindow({
        items: () => items, answer: async (item) => { asked.push(`answer ${item.id}`); items = items.filter((i) => i.id !== item.id); }, dismiss: async () => {},
        open: (onClosed) => { open = true; closed = onClosed; return { show: (v) => { last = v; push(v); }, close: () => { open = false; onClosed(); } }; },
    });
    ctl.changed();
    vi.doMock('../src/renderer/remote-bridge.js', () => ({ connectRemote: () => ({ ready: Promise.resolve({ ok: true }), close: () => {}, bridge: {
        features: { act: async (a: { kind: string }) => { asked.push(a.kind); if (a.kind === 'deck.answerForm') { items = items.slice(1); ctl.changed(); } } },
        agents: { restart: async (id: string, how: string) => { asked.push(`start ${id} ${how}`); return started; } },
    } }) }));
    Object.assign(window, { genieLocalProtocol: { send: () => {}, onFrame: () => () => {} }, genieQuestion: {
        current: async () => last, later: async () => { ctl.later(); }, select: async (id: string) => { ctl.select(id); }, onShow: (f: typeof push) => { push = f; return () => {}; }, remote: async (r: { kind: string; id: string; selections: string[][]; notes: string[] }) => (r.kind === 'answer' ? ctl.answer(r.selections, r.notes, r.id) : { ok: true }),
        draft: async (id: string, d: Parameters<QuestionWindow['draft']>[1]) => { ctl.draft(id, d); }, done: async (id: string, says?: boolean) => { (ctl.done as (id: string, says?: boolean) => void).call(ctl, id, says); },
    } });
    box.id = 'root'; await act(async () => { root.unmount(); });
    await act(async () => { await import('../src/renderer/question-main.js'); });
    const flush = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); });
    await flush();
    const answer = async () => { await act(async () => { [...document.querySelectorAll<HTMLElement>('[data-question-option]')][0]!.click(); }); await flush(); await press('[data-action="deck-submit"]'); await flush(); };
    return { asked, answer, flush, isOpen: () => open, set: async (next: DeckItem[]) => { items = next; await act(async () => { ctl.changed(); }); }, personCloses: async () => { open = false; await act(async () => { closed(); }); } };
}

describe('after it, in the question window', () => {
    it('the window stays to say so, though nothing else is asked; Start starts it, and the window goes', async () => {
        const w = await questionPage([q('q_1', STOPPED)]);
        await w.answer();
        expect([w.isOpen(), $('[data-answer-kept]')?.textContent, $('[data-question-option]')]).toEqual([true, expect.stringContaining(AFTER), null]);
        await press(START); await w.flush();
        expect([w.asked, w.isOpen()]).toEqual([['deck.answerForm', 'start agent_a graceful'], false]);
    });
    it('a question of another computer: the window stays to say so too, without a Start, and goes once it is put away', async () => {
        const w = await questionPage([q('remote:w1:q_1', STOPPED)]);
        await w.answer();
        expect([w.asked, w.isOpen(), $('[data-answer-kept]')?.textContent, $(START)]).toEqual([['answer remote:w1:q_1'], true, expect.stringContaining(AFTER), null]);
        await press(CLOSE); await w.flush();
        expect(w.isOpen()).toBe(false);
    });
    it('put away, by its button or by Esc, the window goes and the agent stays stopped', async () => {
        const w = await questionPage([q('q_1', STOPPED)]);
        await w.answer(); await press(CLOSE); await w.flush();
        expect([w.isOpen(), w.asked]).toEqual([false, ['deck.answerForm']]);
        await w.set([q('q_2', STOPPED)]);
        await w.answer(); await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); }); await w.flush();
        expect(w.isOpen()).toBe(false);
    });
    it('a Start that is refused says why, and the words stay', async () => {
        const w = await questionPage([q('q_1', STOPPED)], { ok: false, reason: 'its folder is gone' });
        await w.answer(); await press(START); await w.flush();
        expect([w.isOpen(), document.body.textContent]).toEqual([true, expect.stringContaining('its folder is gone')]);
        expect($('[data-answer-kept]')?.textContent).toContain(AFTER);
    });
    it('the next question is shown at once, the words stay at its foot, and putting them away leaves it', async () => {
        const w = await questionPage([q('q_1', STOPPED), q('q_2', { at: 20, agentId: 'agent_b', agentName: 'bruno' })]);
        await w.answer();
        expect([$('[data-question-window]')?.getAttribute('data-question-window'), $('[data-answer-kept]')?.textContent]).toEqual(['q_2', expect.stringContaining(AFTER)]);
        await press(CLOSE); await w.flush();
        expect([w.isOpen(), $('[data-answer-kept]'), $('[data-question-window]')?.getAttribute('data-question-window')]).toEqual([true, null, 'q_2']);
    });
    it('an agent that runs: nothing is said, and the window goes as before', async () => {
        const w = await questionPage([q('q_1')]);
        await w.answer();
        expect([w.isOpen(), $('[data-answer-kept]')]).toEqual([false, null]);
    });
    it('closed by the person while it says so: the next question opens a window without it', async () => {
        const w = await questionPage([q('q_1', STOPPED)]);
        await w.answer(); await w.personCloses();
        await w.set([q('q_2')]);
        expect(w.isOpen()).toBe(true);
        await w.set([]);
        expect(w.isOpen()).toBe(false);
    });
});
