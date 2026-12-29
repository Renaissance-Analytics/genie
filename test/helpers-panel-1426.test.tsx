// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HelperEnd, HelperView } from '../src/core/helpers.js';
import { elapsed, helperCounts, helperEndFoot, helperLine, readHelpersFolded, writeHelpersFolded } from '../src/core/helper-list.js';
import { helperWork } from '../src/core/helper-steps.js';
import { addressOf, routeOfAddress } from '../src/core/address.js';
import { formatRoute, parseRoute } from '../src/core/route.js';
import type { LiveSession } from '../src/core/roster.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import type { AgentDetail } from '../src/renderer/bridge.js';
import { AgentView } from '../src/renderer/components/AgentView.js';
import { ChatFlyout, type ChatThread } from '../src/renderer/components/ChatFlyout.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { EMPTY_SNAPSHOT, NO_FILES } from '../src/renderer/bridge.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * WHAT AN AGENT'S HELPERS ARE DOING, ABOVE THE MESSAGE BOX (Tynn #1426; the owner picked the panel, 2026-12-28): always in
 * view, folded to one line, a finished one's result in the chat with its report one click away, one that waits says what
 * for, and nothing drawn while there is none. The sizes on a real screen are the picture run's (scripts/helpers-cdp.mjs).
 */
const NOW = 1_760_000_000_000, MIN = 60_000;
const helper = (n: number, over: Partial<HelperView> = {}): HelperView => ({ id: `h${n}`, call: `call-${n}`, on: `Part ${n} of the work`, state: 'working', since: NOW - 34 * MIN, last: { words: 'Read a file', at: NOW - 20_000 }, ...over });
const some = (n: number): HelperView[] => Array.from({ length: n }, (_, i) => helper(i + 1));
const end: HelperEnd = { id: 'h9', call: 'call-9', on: 'Put the copies together', outcome: 'finished', since: NOW - 26 * MIN, at: NOW, report: 'Eleven were copies of four others.' };

describe('the words', () => {
    it('counts them by what they do', () => {
        expect(helperCounts(some(5))).toBe('5 helpers at work');
        expect(helperCounts(some(1))).toBe('1 helper at work');
        expect(helperCounts([...some(4), helper(5, { state: 'waits', waitsFor: 'command' })])).toBe('5 helpers · 4 at work, 1 waits');
        expect(helperCounts([helper(1, { state: 'waits', waitsFor: 'helper' })])).toBe('1 helper waits');
        expect(helperCounts([helper(1), helper(2, { state: 'stopped' }), helper(3, { state: 'stopped', ended: 'failed', failedAt: NOW }), helper(4, { state: 'stopped', ended: 'finished' })])).toBe('4 helpers · 1 at work, 1 finished, 1 failed, 1 stopped');
    });

    it('says how long in one unit, or in hours and minutes', () => {
        expect([0, 20_000, 60_000, 34 * MIN, 60 * MIN, 125 * MIN, 50 * 60 * MIN].map(elapsed)).toEqual(['0 s', '20 s', '1 min', '34 min', '1 h', '2 h 5 min', '2 d 2 h']);
    });

    it('says what each did last, what one waits for, and never a failure as nothing', () => {
        const line = (over: Partial<HelperView>) => helperLine(helper(1, over), NOW);
        expect(line({})).toEqual({ mark: 'works', bad: false, words: 'Read a file · 20 s ago', since: '34 min' });
        expect(line({ last: null }).words).toBe('Just started');
        // Another machine's clock can be ahead.
        expect(line({ last: { words: 'Read a file', at: NOW + 5_000 } }).words).toBe('Read a file · just now');
        expect(line({ state: 'waits', waitsFor: 'command', last: { words: 'Read a file', at: NOW - 6 * MIN } })).toEqual({ mark: 'waits', bad: false, words: 'Waits for a command it started · 6 min', since: '34 min' });
        expect(line({ state: 'waits', waitsFor: 'helper', last: null }).words).toBe('Waits for a helper it started');
        expect(line({ state: 'stopped' })).toEqual({ mark: 'stopped', bad: false, words: 'Stopped', since: null });
        expect(line({ state: 'stopped', ended: 'finished' })).toMatchObject({ mark: 'done', words: 'Finished' });
        expect(line({ state: 'stopped', ended: 'finished', report: 'All links work.' }).words).toBe('Finished · All links work.');
        expect(line({ state: 'stopped', ended: 'failed', failedAt: NOW - 2 * MIN, report: 'It could not be done.' }).words).toBe('Failed 2 min ago · It could not be done.');
        expect(line({ state: 'stopped', ended: 'failed', failedAt: NOW - 12 * MIN })).toMatchObject({ mark: 'failed', bad: true, words: 'Failed 12 min ago' });
        expect(line({ failedAt: NOW - 12 * MIN })).toMatchObject({ mark: 'works', bad: true, words: 'Failed 12 min ago, at work again · Read a file · 20 s ago' });
        expect(line({ state: 'stopped', ended: 'finished', failedAt: NOW - 12 * MIN })).toMatchObject({ mark: 'done', bad: true, words: 'Finished, after it failed 12 min ago' });
        expect(line({ state: 'waits', waitsFor: 'command', ended: 'failed', failedAt: NOW - 12 * MIN })).toMatchObject({ mark: 'failed', bad: true, words: 'Failed 12 min ago, a command it started still runs' });
    });

    it('says how it ended', () => {
        expect(helperEndFoot(end)).toBe('Helper finished after 26 min');
        expect(helperEndFoot({ ...end, outcome: 'failed' })).toBe('Helper failed after 26 min');
        expect(helperEndFoot({ ...end, failedAt: NOW - MIN })).toBe('Helper finished after 26 min, and after a failure');
    });

    it('remembers a fold for its agent alone, and goes on without a storage', () => {
        const kept = new Map<string, string>();
        const storage = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); }, removeItem: (k: string) => { kept.delete(k); } };
        writeHelpersFolded(storage, 'a1', true);
        expect([readHelpersFolded(storage, 'a1'), readHelpersFolded(storage, 'a2')]).toEqual([true, false]);
        writeHelpersFolded(storage, 'a1', false);
        expect([readHelpersFolded(storage, 'a1'), kept.size]).toEqual([false, 0]);
        const refuses = { getItem: () => { throw new Error('refused'); }, setItem: () => { throw new Error('refused'); }, removeItem: () => { throw new Error('refused'); } };
        expect(() => writeHelpersFolded(refuses, 'a1', true)).not.toThrow();
        expect(readHelpersFolded(refuses, 'a1')).toBe(false);
        expect(readHelpersFolded(null, 'a1')).toBe(false);
    });
});

const at = (id: string, event: Record<string, unknown>): TimedEvent => ({ id, at: NOW, event: event as unknown as StreamEvent });
const tool = (id: string, call: string, parent?: string) => at(id, { kind: 'tool', toolCallId: call, name: 'Bash', title: null, status: 'completed', toolKind: 'execute', rawInput: { command: `run ${call}` }, ...(parent ? { parentToolCallId: parent } : {}) });
const task = (id: string, over: Record<string, unknown>) => at(id, { kind: 'notice', level: 'debug', message: 'task', task: { taskId: 'h1', toolUseId: null, taskType: 'local_agent', description: 'Part 1', ambient: false, status: null, summary: null, outputFile: null, endTime: null, ...over } });
const LONG = `The whole report. ${'One more thing was looked at. '.repeat(40)}The last word.`;
const LEDGER: TimedEvent[] = [
    tool('r1', 'call-1'), task('r2', { event: 'started', toolUseId: 'call-1' }),
    tool('r3', 'call-2'), tool('r4', 'step-a', 'call-1'), tool('r5', 'step-b', 'call-2'), tool('r6', 'step-c', 'step-a'), tool('r7', 'mine'),
    task('r8', { event: 'ended', status: 'completed', summary: LONG }),
];

describe('a helper’s own work', () => {
    it('is every step under the call that started it, and its whole report; not that call, which says its heading again', () => {
        const work = helperWork(LEDGER, 'h1', null);
        expect([...work.steps]).toEqual(['step-a', 'step-c']);
        expect(work).toMatchObject({ on: 'Part 1', report: LONG, outcome: 'finished', known: true });
    });

    it('is found by its first call when the ledger no longer holds its start, and by a later one that resumed it', () => {
        expect([...helperWork(LEDGER.slice(2), 'h1', { call: 'call-1', on: 'Said now' }).steps]).toEqual(['step-a', 'step-c']);
        expect(helperWork(LEDGER.slice(2), 'h1', { call: 'call-1', on: 'Said now' }).on).toBe('Said now');
        const told = at('r12', { kind: 'notice', level: 'info', message: 'x', helper: { ...end, id: 'h1', call: 'call-1', on: 'Said at its end' } });
        expect(helperWork([...LEDGER.slice(2, 7), told], 'h1', null)).toMatchObject({ on: 'Said at its end', report: end.report, steps: new Set(['step-a', 'step-c']) });
        const again = helperWork([...LEDGER, tool('r9', 'send-1'), task('r10', { event: 'started', toolUseId: 'send-1' }), tool('r11', 'step-d', 'send-1')], 'h1', null);
        expect([...again.steps]).toEqual(['step-a', 'step-c', 'step-d']);
        // At work again: how it ended before is no longer so, and what it reported then is still there to read.
        expect(again).toMatchObject({ outcome: null, report: LONG });
    });

    it('claims nothing of one it does not know', () => {
        expect(helperWork(LEDGER, 'nobody', null)).toEqual({ on: '', report: null, outcome: null, known: false, steps: new Set() });
    });

    it('is known from its start on, before its first step', () => {
        expect(helperWork(LEDGER.slice(0, 2), 'h1', null)).toMatchObject({ on: 'Part 1', known: true, steps: new Set() });
    });

    it('has an address of its own', () => {
        const route = 'genie://agent/a1?tab=stream&helper=h1';
        expect(parseRoute(route)).toMatchObject({ surface: 'agent', agentId: 'a1', helper: 'h1' });
        expect(formatRoute(parseRoute(route))).toBe(route);
        expect(parseRoute('genie://agent/a1?tab=stream')).not.toHaveProperty('helper');
        const place = { workstation: 'desk', workspaces: [{ id: 'w1', path: '/w/shop', name: 'Shop' }], agents: [{ id: 'a1', name: 'builder', workspaceId: 'w1' }] };
        expect(addressOf(route, place)).toBe('genie://desk/shop/builder?helper=h1');
        expect(routeOfAddress('genie://desk/shop/builder?helper=h1', place)).toBe(route);
    });
});

/** The chat of one agent, docked beside another page. */
const beside = (route: string, go: (to: string) => void) => {
    const nothing = (): void => {};
    const agents = [['a1', 'builder'], ['a2', 'reader']].map(([id, name]) => ({ id, name, provider: 'claude', workspaceId: 'w1', fidelity: 'declared', state: 'working', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null }));
    const snapshot = { ...EMPTY_SNAPSHOT, agents, workspaces: [{ id: 'w1', path: '/w/shop.example', name: 'shop.example', agentsKnown: true }] } as never;
    const other = { agent: { id: 'a2', name: 'reader', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session, rows: [], turns: 1, cost: null, refusal: null } as unknown as AgentDetail;
    const said: ChatThread = { ...thread, messages: [...thread.messages, { id: 'a1:7', who: 'system', from: '', text: 'x', delivered: true, at: NOW, helper: end }] };
    return <Shell route={route} snapshot={snapshot} servable={['dashboard', 'agent', 'workspace', 'settings']} agentDetail={route.includes('agent/a2') ? other : null} agentResolved selectedRowId={null}
        chatThread={said} chatSession={{ ...session, helpers: some(2) } as LiveSession} pinned={null} files={NO_FILES} features={EMPTY_FEATURES}
        onNavigate={go} onOpenAgent={nothing} onChatAgent={nothing} onAddAgent={nothing} onAddWorkspace={nothing} onOpenPalette={nothing} onSelectRow={nothing} onSend={nothing} onToggleFilesPin={nothing} onCloseChat={nothing} onAnswerApproval={nothing} onAnswerDeckItem={nothing} answeringApproval={null} />;
};

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; localStorage.clear(); vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] }); host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.useRealTimers(); g.IS_REACT_ACT_ENVIRONMENT = false; });
const mount = (el: ReactElement) => act(() => root.render(el));
const q = <T extends HTMLElement = HTMLElement>(sel: string) => host.querySelector<T>(sel);
const all = (sel: string) => [...host.querySelectorAll<HTMLElement>(sel)];
const press = (sel: string) => act(() => { q(sel)!.click(); });
const classes = (el: Element | null) => (el?.getAttribute('class') ?? '').split(/\s+/);

const thread: ChatThread = { agentId: 'a1', name: 'builder', fidelity: 'declared', unread: null, loaded: true, context: null, messages: [{ id: 'm1', who: 'you', from: 'you', text: 'Go on.', delivered: true, at: NOW }] };
const opened = vi.fn();
const chat = (helpers: readonly HelperView[] | undefined, over: Partial<ChatThread> = {}) => <ChatFlyout thread={{ ...thread, ...over }} helpers={helpers} onOpenHelper={opened} onSend={() => {}} />;
beforeEach(() => opened.mockClear());

describe('the panel above the message box', () => {
    it('stands right above the box, a line for each, changed in place', () => {
        mount(chat(some(5)));
        const panel = q('[data-chat-helpers]')!;
        expect(panel.nextElementSibling!.querySelector('[data-chat-composer]')).not.toBeNull();
        expect(q('[data-helpers-count]')!.textContent).toBe('5 helpers at work');
        expect(all('[data-helper]').map((r) => r.dataset.helper)).toEqual(['h1', 'h2', 'h3', 'h4', 'h5']);
        expect(q('[data-helper="h1"]')!.textContent).toContain('Part 1 of the work');
        expect(q('[data-helper="h1"]')!.textContent).toContain('Read a file · 20 s ago');
        const line = q('[data-helper="h1"]');
        mount(chat([helper(1, { last: { words: 'Changed a file', at: NOW } }), ...some(5).slice(1)]));
        expect(q('[data-helper="h1"]')).toBe(line);
        expect(line!.textContent).toContain('Changed a file · just now');
        act(() => { vi.advanceTimersByTime(60_000); });
        expect(line!.textContent).toContain('Changed a file · 1 min ago');
    });

    it('draws nothing at all without helpers', () => {
        for (const none of [undefined, []]) { mount(chat(none)); expect(q('[data-chat-helpers]')).toBeNull(); expect(q('[data-chat-composer]')).not.toBeNull(); }
    });

    it('scrolls inside itself, so twelve leave the box and the chat their room', () => {
        mount(chat(some(12)));
        expect(all('[data-helper]')).toHaveLength(12);
        const list = q('[data-helpers-list]');
        expect(classes(list)).toEqual(expect.arrayContaining(['overflow-y-auto', 'overscroll-contain']));
        expect(classes(list).some((c) => c.startsWith('max-h-['))).toBe(true);
        expect(classes(q('[data-chat-helpers]'))).toContain('shrink-0');
    });

    it('folds to its one line, and stays folded for that agent when one is added or the page is changed', () => {
        mount(chat(some(2)));
        press('[data-action="fold-helpers"]');
        expect(q('[data-helpers-list]')).toBeNull();
        expect(q('[data-helpers-count]')!.textContent).toBe('2 helpers at work');
        expect(q('[data-action="fold-helpers"]')!.getAttribute('aria-expanded')).toBe('false');
        mount(chat(some(3)));
        expect(q('[data-helpers-list]')).toBeNull();
        expect(q('[data-helpers-count]')!.textContent).toBe('3 helpers at work');
        // Another agent's chat has its own.
        mount(chat(some(2), { agentId: 'a2', name: 'reader' }));
        expect(q('[data-helpers-list]')).not.toBeNull();
        mount(chat(undefined));
        mount(chat(some(3)));
        expect(q('[data-helpers-list]')).toBeNull();
        mount(<div />);
        mount(chat(some(3)));
        expect(q('[data-helpers-list]')).toBeNull();
        press('[data-action="fold-helpers"]');
        expect(q('[data-helpers-list]')).not.toBeNull();
    });

    it('says a result on one line', () => {
        mount(chat([helper(1, { state: 'stopped', ended: 'finished', report: 'All links work.' })]));
        const said = [...q('[data-helper="h1"]')!.querySelectorAll('span')].find((s) => s.textContent === 'Finished · All links work.');
        expect(classes(said!)).toContain('truncate');
        expect(said!.getAttribute('title')).toBe('Finished · All links work.');
    });

    it('opens one with a click, and offers no click where there is nowhere to open it', () => {
        mount(chat(some(2)));
        press('[data-helper="h2"]');
        expect(opened.mock.calls).toEqual([['a1', 'h2']]);
        mount(<ChatFlyout thread={thread} helpers={some(2)} onSend={() => {}} />);
        expect(q('[data-helper="h2"]')!.closest('button')).toBeNull();
        expect(q('[data-helper="h2"]')!.querySelector('button')).toBeNull();
    });

    it('keeps the newest message in view when it appears or grows', () => {
        mount(chat(undefined));
        const scroller = q('[data-chat-scroll]')!;
        Object.defineProperty(scroller, 'scrollHeight', { configurable: true, get: () => 3_000 });
        scroller.scrollTop = 0;
        mount(chat(some(3)));
        expect(scroller.scrollTop).toBe(3_000);
    });
});

describe('its result in the chat', () => {
    const said = (h: HelperEnd) => chat(undefined, { messages: [...thread.messages, { id: 'a1:7', who: 'system', from: '', text: 'x', delivered: true, at: NOW, helper: h }] });
    it('says what it did, for how long, and opens its report', () => {
        mount(said(end));
        const row = q('[data-helper-end="finished"]')!;
        for (const words of [end.on, end.report, 'Helper finished after 26 min']) expect(row.textContent).toContain(words);
        expect(row.querySelector('[data-chat-time]')).not.toBeNull();
        press('[data-action="open-helper-report"]');
        expect(opened.mock.calls).toEqual([['a1', 'h9']]);
    });

    it('a failure is not drawn as a finish, and one without a report says no empty line', () => {
        mount(said({ ...end, outcome: 'failed', report: '' }));
        expect(q('[data-helper-end="failed"]')!.textContent).toContain('Helper failed after 26 min');
        expect(q('[data-helper-end="finished"]')).toBeNull();
        expect(q('[data-helper-report]')).toBeNull();
    });
});

const session = { running: true, turnState: 'working', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null } as unknown as LiveSession;
describe('its report and its steps in the Agent view', () => {
    const go = vi.fn();
    const page = (shown: string | null) => <AgentView agent={{ id: 'a1', name: 'builder', provider: 'claude', fidelity: 'declared', cwd: '/w' }} session={session} rows={LEDGER} tab="stream" lanes={null} at={null} helper={shown} selectedId={null} turns={1} cost={null} onNavigate={go} onSelect={() => {}} now={() => NOW} width={1200} />;
    it('shows the whole report above its own steps, and the way back to everything', () => {
        mount(page('h1'));
        const head = q('[data-helper-work="h1"]')!;
        expect(head.textContent).toContain('Part 1');
        expect(head.textContent).toContain('The last word.');
        expect(head.textContent).toContain('2 steps');
        press('[data-action="leave-helper"]');
        expect(go).toHaveBeenLastCalledWith('genie://agent/a1?tab=stream');
        mount(page(null));
        expect(q('[data-helper-work]')).toBeNull();
    });

    it('draws its own steps alone, and everybody’s without it', () => {
        const rows = (shown: string | null) => [...renderToStaticMarkup(page(shown)).matchAll(/data-stream-row="([^"]+)"/g)].map((m) => m[1]);
        expect(rows('h1')).toEqual(['r4', 'r6']);
        expect(rows(null)).toEqual(['r1', 'r3', 'r4', 'r5', 'r6', 'r7']);
        expect(rows('nobody')).toEqual([]);
        expect(renderToStaticMarkup(page('nobody'))).toContain('Nothing of this helper is in what Genie has loaded here.');
    });
});

describe('a chat docked beside another page', () => {
    it('opens its own agent’s helper, whatever page is beside it', () => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1_400 });
        for (const route of ['genie://settings', 'genie://agent/a2?tab=stream']) {
            const go = vi.fn();
            mount(beside(route, go));
            press('[data-action="open-helper-report"]');
            press('[data-helper="h2"]');
            expect(go.mock.calls.map(([to]) => to as string), route).toEqual(['genie://agent/a1?tab=stream&helper=h9', 'genie://agent/a1?tab=stream&helper=h2']);
        }
    });
});

describe('the phone', () => {
    const detail = (helpers: readonly HelperView[], id = 'a1'): AgentDetail => ({
        agent: { id, name: 'builder', provider: 'claude', fidelity: 'declared', cwd: '/w' }, session: { ...session, ...(helpers.length > 0 ? { helpers } : {}) }, turns: 1, cost: null, refusal: null,
        rows: [at('m1', { kind: 'message', speaker: 'you', peerName: null, text: 'Go on.' }), ...LEDGER],
    } as unknown as AgentDetail);
    const phone = (helpers: readonly HelperView[], id?: string) => <MobileAgent detail={detail(helpers, id)} sending={false} onBack={() => {}} onSend={() => {}} onStart={() => {}} onResumeLimit={() => {}} />;
    it('has the same panel right above its box, bounded too', () => {
        mount(phone(some(12)));
        expect(q('[data-chat-helpers]')!.nextElementSibling!.querySelector('[data-mobile-composer]')).not.toBeNull();
        expect(all('[data-helper]')).toHaveLength(12);
        expect(classes(q('[data-helpers-list]')).some((c) => c.startsWith('max-h-['))).toBe(true);
        mount(phone([]));
        expect(q('[data-chat-helpers]')).toBeNull();
    });

    it('never shows one agent’s helper on another agent’s page', () => {
        mount(phone(some(2)));
        press('[data-helper="h1"]');
        // Helper ids are the provider's: another agent's own h1 is another helper.
        mount(phone(some(2), 'a2'));
        expect(q('[data-mobile-agent-view="a2"]')).not.toBeNull();
        expect(q('[data-helper-work]')).toBeNull();
    });

    it('opens one on its work page, with its report, and goes back to all the work', () => {
        mount(phone(some(2)));
        press('[data-helper="h1"]');
        expect(q('[data-mobile-panel="work"] [data-helper-work="h1"]')!.textContent).toContain('The last word.');
        expect(q('[data-helper-work="h1"]')!.textContent).toContain('2 steps');
        expect(all('[data-mobile-panel="work"] [data-stream-row]').map((r) => r.getAttribute('data-stream-row'))).toEqual(['r4', 'r6']);
        expect(q('[data-chat-helpers]')).toBeNull();
        press('[data-action="leave-helper"]');
        expect(q('[data-mobile-panel="work"]')).not.toBeNull();
        expect(q('[data-helper-work]')).toBeNull();
    });
});
