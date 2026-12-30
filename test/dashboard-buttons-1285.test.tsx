// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtWork } from '../src/core/at-work.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { DAY_MS, type DeckItem, type SignalState } from '../src/core/deck.js';
import { EMPTY_NOTICES, noticeReducer, noticeView } from '../src/core/genie-notices.js';
import { pressOfFeature } from '../src/core/feature-press.js';
import { pressOver } from '../src/core/press-over.js';
import { Dashboard, type DashboardProps, type DashboardWaiting } from '../src/renderer/components/Dashboard.js';
import { NO_ANSWER_MS, hostSays } from '../src/renderer/components/HostButton.js';
import { PageFootContext } from '../src/renderer/components/PageRefusal.js';
import { NoticeToastStack } from '../src/renderer/components/NoticeToasts.js';
import { moveFilePanel } from '../src/renderer/file-window-action.js';
import type { FeatureAction } from '../src/renderer/features.js';

/**
 * EVERY BUTTON ON THE DASHBOARD ANSWERS (Tynn #1285): a fix, a folder to locate, a window to open, a question answered or put aside,
 * an item marked done. A press works until its answer, a no is said where it was pressed, and other windows show the same work.
 */
type Answer = { ok: true } | { ok: false; reason: string } | undefined;
const NOW = 1_760_000_000_000, NO = { ok: false, reason: 'The disk is full.' } as const;
const QUIET: SignalState = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false };
const noop = () => {};
const row = (id: string, over: Partial<AgentRow> = {}): AgentRow => ({
    id, name: id, provider: 'claude', workspaceId: 'atlas', fidelity: 'declared', state: 'working', duration: null, ask: null,
    reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null,
    commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over,
});
const WORKSPACES = [{ id: 'atlas', path: '/w/atlas', name: 'atlas' }, { id: 'borealis', path: '/w/borealis', name: 'borealis' }];
const item = (id: string, over: Partial<DeckItem> = {}): DeckItem => ({
    id, source: 'agent-question', agentId: 'one', agentName: 'one', workspaceId: 'atlas', workspaceName: 'atlas', title: `title of ${id}`, blocking: true, priority: 'high', at: NOW,
    answer: { kind: 'form', fields: 1, questions: [{ header: 'Order', question: 'Which order?', options: [{ label: 'A' }, { label: 'B' }] }] as never }, forwardedFrom: null, ...over,
});
const options = (...ids: string[]) => ({ kind: 'inline' as const, options: ids.map((id) => ({ id, label: id, tone: 'neutral' as const })) });

let root: Root; let box: HTMLElement;
const says = (...asked: AtWork[]) => act(async () => { hostSays({ featuresAtWork: asked }); });
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { vi.useRealTimers(); await act(async () => { hostSays({ featuresAtWork: [], rows: [] }); root.unmount(); }); box.remove(); document.body.innerHTML = ''; });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const find = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
const press = (el: HTMLElement | null | undefined, what: string) => { if (!el) throw new Error(`nothing to press: ${what}`); return act(async () => { el.click(); }); };
const click = (selector: string) => press(find(selector), selector);
/** [works, cannot be pressed]; `null`: it is not there. */
const state = (selector: string) => { const el = find(selector); return el === null ? null : [el.getAttribute('aria-busy') === 'true', el.disabled]; };
const WORKS = [true, true], FREE = [false, false], OFF = [false, true];
const refusal = () => document.querySelector('[data-action-refused]')?.textContent ?? null;
/** What was asked, and its answers, given when the test says so. */
function held() {
    const asked: unknown[][] = [], answers: ((r: Answer) => void)[] = [];
    return { asked, ask: (...what: unknown[]) => { asked.push(what); return new Promise<Answer>((ok) => { answers.push(ok); }); }, answer: (r?: Answer) => act(async () => { answers.shift()!(r); }) };
}
const board = (over: Partial<DashboardProps> = {}, foot: HTMLElement | null = null) => draw(<PageFootContext value={foot}><Dashboard rows={[row('one'), row('two', { workspaceId: 'borealis' })]} workspaces={WORKSPACES} onOpenAgent={noop} onAddAgent={noop} {...over} /></PageFootContext>);
const waiting = (items: DeckItem[], over: Partial<DashboardWaiting> = {}): Partial<DashboardProps> => ({ waiting: { items, signals: QUIET, answering: null, onAnswer: noop, onOpenItem: noop, now: NOW, initiallyOpen: ['one', 'two'], ...over } });

describe('a broken agent’s fixes', () => {
    const broken = row('one', { state: 'broken', fixes: ['Restart', 'Terminal', 'Sign in'] });
    const fix = (name: string, id = 'one') => `[data-fix-for="${id}"][data-fix="${name}"]`;
    it('Restart works until its answer, on that agent alone', async () => {
        const h = held(), opened: string[] = [];
        await board({ rows: [broken, { ...broken, id: 'two', name: 'two' }], onFix: h.ask, onOpenAgent: (id) => opened.push(id) });
        await click(fix('Restart'));
        expect([state(fix('Restart')), state(fix('Restart', 'two')), h.asked]).toEqual([WORKS, FREE, [[{ kind: 'restart', agentId: 'one' }]]]);
        await h.answer();
        expect([state(fix('Restart')), opened]).toEqual([FREE, []]);
    });
    it('its terminal is under way for as long as the window opens it, whoever pressed', async () => {
        await board({ rows: [broken], onFix: noop, takingOver: new Set(['one']) });
        expect([state(fix('Terminal')), state(fix('Restart'))]).toEqual([WORKS, FREE]);
    });
    it('any other fix opens the agent’s page, and asks nothing', async () => {
        const pages: string[] = [], fixed: unknown[] = [];
        await board({ rows: [broken], onFix: (r) => { fixed.push(r); }, onOpenAgentPage: (id) => pages.push(id) });
        await click(fix('Sign in'));
        expect([pages, fixed, state(fix('Sign in'))]).toEqual([['one'], [], FREE]);
    });
    it('a restart whose answer is lost is over when the agent is no longer broken', () => {
        const was = { rows: [{ id: 'one', state: 'broken' }, { id: 'two', state: 'broken' }] }, is = { rows: [{ id: 'one', state: 'idle' }, { id: 'two', state: 'broken' }] };
        expect([pressOver('agent.restart', 'one', was, is), pressOver('agent.restart', 'two', was, is), pressOver('agent.restart', 'one', is, is), pressOver('agent.restart', 'one', null, is)]).toEqual([true, false, false, false]);
    });
});

describe('a folder that is not there', () => {
    const faults = { atlas: { kind: 'folder' as const, repo: '', text: 'atlas: its folder is not there' } };
    const LOCATE = '[data-action="locate-folder"]';
    it('works from the pick until the host has it, on every row of that workspace', async () => {
        const h = held(), opened: string[] = [], foot = document.createElement('div'); document.body.append(foot);
        await board({ rows: [row('one'), row('two')], faults, onLocateFolder: h.ask, onOpenAgent: (id) => opened.push(id) }, foot);
        await click(`[data-agent="one"] ${LOCATE}`);
        expect([state(`[data-agent="one"] ${LOCATE}`), state(`[data-agent="two"] ${LOCATE}`), h.asked]).toEqual([WORKS, WORKS, [['atlas', expect.any(Function)]]]);
        await h.answer(NO);
        // At the foot of the page: at the button it lay over the next agent, whose row can be pressed. Nor does pressing it open this one.
        expect([state(`[data-agent="one"] ${LOCATE}`), refusal(), foot.querySelectorAll('[data-action-refused]').length, document.querySelectorAll('[data-action-refused]').length]).toEqual([FREE, `atlas: ${NO.reason}`, 1, 1]);
        await press(document.querySelector<HTMLElement>('[data-action-refused] span'), 'the refusal');
        expect(opened).toEqual([]); foot.remove();
    });
    it('and in a workspace with no agents', async () => {
        const h = held(); await board({ rows: [], faults, onLocateFolder: h.ask });
        await click(`[data-empty-workspace="atlas"] ${LOCATE}`);
        expect(state(LOCATE)).toEqual(WORKS);
        await h.answer({ ok: true });
        expect([state(LOCATE), refusal()]).toEqual([FREE, null]);
    });
    it('there, why not is said at the foot of the page with the workspace’s name: under the button stands what is wrong', async () => {
        const h = held(), foot = document.createElement('div'); document.body.append(foot);
        await board({ rows: [], faults, onLocateFolder: h.ask }, foot);
        await click(`[data-empty-workspace="atlas"] ${LOCATE}`); await h.answer(NO);
        const said = foot.querySelector('[data-action-refused="workspace.locate"]');
        expect([said?.textContent, document.querySelectorAll('[data-action-refused]').length]).toEqual([`atlas: ${NO.reason}`, 1]);
        await press(said!.querySelector<HTMLElement>('[data-action="refusal-dismiss"]')!, 'the dismiss button');
        expect([foot.childElementCount, state(LOCATE)]).toEqual([0, FREE]); foot.remove();
    });
});

describe('a window from a row', () => {
    const MENU = (id: string) => `[data-agent="${id}"] [data-windows-menu]`, DOOR = '[data-row-tray] [data-door="terminal"]';
    const choose = async (id: string, label: string) => { await click(MENU(id)); await press([...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent?.trim() === label), label); };
    const busy = (id: string) => find(MENU(id))?.getAttribute('aria-busy') === 'true';
    it('the menu is closed by the press, so its button works, and says why it did not open', async () => {
        const h = held(); await board({ onOpenTerminalWindow: h.ask as never, onOpenFilesWindow: noop });
        await choose('one', 'Terminal');
        expect([busy('one'), busy('two'), h.asked]).toEqual([true, false, [['atlas']]]);
        await h.answer(NO);
        expect([busy('one'), refusal()]).toEqual([false, NO.reason]);
    });
    it('Files too', async () => {
        const h = held(); await board({ onOpenTerminalWindow: noop, onOpenFilesWindow: h.ask });
        await choose('two', 'Files');
        expect([busy('two'), busy('one'), h.asked]).toEqual([true, false, [['borealis']]]);
        await h.answer();
        expect(busy('two')).toBe(false);
    });
    it('the terminal opened from the row under it is the same work', async () => {
        const h = held(); await board({ onOpenTerminalWindow: h.ask as never, onOpenFilesWindow: noop, trayId: 'one' });
        await click(DOOR);
        expect([state(DOOR), busy('one'), busy('two')]).toEqual([WORKS, true, false]);
        await h.answer(NO);
        expect([state(DOOR), refusal()]).toEqual([FREE, NO.reason]);
    });
    it('of two agents in one workspace, only the row that was pressed says so', async () => {
        const h = held(); await board({ rows: [row('one'), row('two')], onOpenTerminalWindow: h.ask as never, onOpenFilesWindow: h.ask, trayId: 'two' });
        await choose('one', 'Terminal');
        expect([busy('one'), busy('two'), state(DOOR)]).toEqual([true, false, FREE]);
        await h.answer(NO);
        expect([busy('one'), refusal(), document.querySelectorAll('[data-action-refused]').length]).toEqual([false, NO.reason, 1]);
        await choose('two', 'Files');
        expect([busy('one'), busy('two'), h.asked]).toEqual([false, true, [['atlas'], ['atlas']]]);
        await h.answer();
    });
    it('a file panel that is moved is answered when it is, also when it is not', async () => {
        const over: string[] = []; let done!: () => void;
        const moving = moveFilePanel(() => new Promise<void>((ok) => { done = ok; }), noop, noop) as unknown as Promise<void> | undefined;
        void moving?.then(() => over.push('moved'));
        await Promise.resolve(); await Promise.resolve();
        expect(over).toEqual([]);
        done(); await moving;
        const refused: string[] = [];
        await moveFilePanel(() => Promise.reject(new Error('no')), noop, (why) => refused.push(why));
        expect([over, refused.length]).toEqual([['moved'], 1]);
    });
});

describe('what waits on the person', () => {
    const DISMISS = '[data-action="question-dismiss"]', SUBMIT = '[data-action="deck-submit"]';
    const answered = (id: string, kind: 'deck.answer' | 'deck.answerForm' | 'deck.dismiss') => pressOfFeature({ kind, item: { id } } as unknown as FeatureAction);
    it('a stale question’s Dismiss works until its answer', async () => {
        const h = held(), stale = item('q1', { stale: 'agent-gone' });
        await board(waiting([stale], { onDismiss: h.ask, onAnswerForm: noop }));
        await click(DISMISS);
        expect([state(DISMISS), h.asked]).toEqual([WORKS, [[stale, []]]]);
        await h.answer();
        expect(state(DISMISS)).toEqual(FREE);
    });
    it('a question’s Answer works until its answer, and it is not put aside meanwhile', async () => {
        const h = held(); await board(waiting([item('q2')], { onDismiss: noop, onAnswerForm: h.ask }));
        await click('[data-question-option="A"]');
        expect([state(SUBMIT), state(DISMISS)]).toEqual([FREE, FREE]);
        await click(SUBMIT);
        expect([state(SUBMIT), state(DISMISS), h.asked.length]).toEqual([WORKS, OFF, 1]);
        await h.answer();
        expect([state(SUBMIT), state(DISMISS)]).toEqual([FREE, FREE]);
    });
    it('put aside from its form, it is not answered meanwhile', async () => {
        const h = held(); await board(waiting([item('q3')], { onDismiss: h.ask, onAnswerForm: noop }));
        await click('[data-question-option="A"]'); await click(DISMISS);
        expect([state(DISMISS), state(SUBMIT)]).toEqual([WORKS, OFF]);
        await h.answer();
    });
    it('answered in another window, it says so here; another question is free', async () => {
        await board(waiting([item('q4'), item('q5', { agentId: 'two' })], { onDismiss: noop, onAnswerForm: noop }));
        await says(answered('q4', 'deck.answerForm'));
        const at = (id: string) => `[data-deck-item="${id}"] ${DISMISS}`;
        expect([state(`[data-deck-item="q4"] ${SUBMIT}`), state(at('q4')), state(at('q5'))]).toEqual([WORKS, OFF, FREE]);
    });
    it('no answer for 30 s is said, and it can be answered again', async () => {
        vi.useFakeTimers(); const h = held(); await board(waiting([item('q6')], { onAnswerForm: h.ask }));
        await click('[data-question-option="A"]'); await click(SUBMIT);
        await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); });
        expect([state(SUBMIT), document.querySelector('[data-deck-form] [data-question-late]')?.textContent]).toEqual([FREE, 'No answer yet']);
        await click(SUBMIT);
        expect(h.asked.length).toBe(2);
        await h.answer(); await h.answer();
    });
    it('a message’s Done works, and its other buttons wait', async () => {
        const h = held(), mail = item('m1', { source: 'unread-dm', answer: options('done', 'later') });
        await board(waiting([mail], { onAnswer: h.ask }));
        await click('[data-approval-option="done"]');
        expect([state('[data-approval-option="done"]'), state('[data-approval-option="later"]'), h.asked]).toEqual([WORKS, OFF, [[mail, 'done']]]);
        await h.answer();
        expect([state('[data-approval-option="done"]'), state('[data-approval-option="later"]')]).toEqual([FREE, FREE]);
    });
    it('two of Genie’s notices are two pieces of work, and one pressed in another window works here', async () => {
        const h = held(), a = item('genie:a', { source: 'genie', agentId: null, agentName: null, answer: options('retry', 'dismiss') }), b = { ...a, id: 'genie:b' };
        const none = new Set<string>(), view = noticeView(noticeReducer(noticeReducer(EMPTY_NOTICES, { kind: 'items', items: [a, b], onBoard: none, dnd: false }), { kind: 'expand', on: true }), [a, b], none);
        await draw(<NoticeToastStack view={view} onExpand={noop} row={{ answering: null, onAnswer: h.ask, onOpenItem: noop, formRefusal: null, focusId: null, focusRef: { current: null }, now: NOW }} />);
        const at = (id: string, option: string) => `[data-notice-toast="${id}"] [data-approval-option="${option}"]`;
        await click(at('genie:a', 'retry')); await click(at('genie:b', 'dismiss'));
        expect([state(at('genie:a', 'retry')), state(at('genie:a', 'dismiss')), state(at('genie:b', 'dismiss')), h.asked.length]).toEqual([WORKS, OFF, WORKS, 2]);
        await h.answer();
        expect([state(at('genie:a', 'retry')), state(at('genie:b', 'dismiss'))]).toEqual([FREE, WORKS]);
        await h.answer(); await says(answered('genie:a', 'deck.answer'));
        expect([state(at('genie:a', 'retry')), state(at('genie:b', 'retry'))]).toEqual([WORKS, FREE]);
    });
    it('"Dismiss all" works until its answer, and says why not where it was pressed', async () => {
        const h = held(), old = item('q7', { stale: 'agent-gone', at: NOW - 3 * DAY_MS });
        await board(waiting([old], { onDismissStale: h.ask, onDismissOlder: h.ask }));
        const STALE = '[data-action="deck-dismiss-stale"]', OLDER = '[data-action="deck-dismiss-older"]';
        await click(STALE);
        expect([state(STALE), state(OLDER), h.asked]).toEqual([WORKS, FREE, [[['q7']]]]);
        await h.answer(NO);
        expect([state(STALE), refusal()]).toEqual([FREE, NO.reason]);
        await click(OLDER);
        expect([state(OLDER), h.asked[1]]).toEqual([WORKS, [DAY_MS]]);
        await h.answer({ ok: true });
    });
    it('why not is still said when the count has changed meanwhile', async () => {
        const h = held(), old = (id: string) => item(id, { stale: 'agent-gone', at: NOW }), STALE = '[data-action="deck-dismiss-stale"]';
        await board(waiting([old('q8'), old('q9')], { onDismissStale: h.ask }));
        await click(STALE);
        await board(waiting([old('q9')], { onDismissStale: h.ask }));
        expect([state(STALE), find(STALE)?.dataset.deckStale]).toEqual([WORKS, '1']);
        await h.answer(NO);
        // Its words for a wide page, and after them the short ones for a narrow page: one of them is shown.
        expect([state(STALE), find(STALE)?.textContent, refusal()]).toEqual([FREE, 'Dismiss all stale (1) 1stale', NO.reason]);
    });
});
