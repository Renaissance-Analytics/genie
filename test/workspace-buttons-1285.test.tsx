// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AtWork } from '../src/core/at-work.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { pressOfFeature, workspacePress } from '../src/core/feature-press.js';
import type { RailItem } from '../src/core/rail-view.js';
import type { MovePreview, MoveStatus } from '../src/core/workspace-move.js';
import type { DashLane } from '../src/core/workspace-dashboard.js';
import { NO_FILES, NO_TERMINALS } from '../src/renderer/bridge.js';
import { NO_ANSWER_MS, hostSays } from '../src/renderer/components/HostButton.js';
import { HostPathPickerContext } from '../src/renderer/components/HostPathPicker.js';
import { MoveWorkspaceCard, forgetMoveFollows, type MoveWorkspaceOps } from '../src/renderer/components/MoveWorkspaceCard.js';
import { Sidebar } from '../src/renderer/components/Sidebar.js';
import { Workspace, type WorkspaceOpsProps, type WorkspaceProps } from '../src/renderer/components/Workspace.js';
import { WorkspaceDashboard } from '../src/renderer/components/WorkspaceDashboard.js';
import { WorkspaceRuntimeModal } from '../src/renderer/components/WorkspaceRuntimeModal.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { WORKSPACE_PALETTE } from '../src/core/workspace-color.js';

/**
 * EVERY BUTTON OF A WORKSPACE ANSWERS (Tynn #1285): its header, its settings, its repos, its move, its row in the sidebar. A press
 * works until its answer, a no is said where it was pressed, and other windows show the same work.
 */
type Answer = { ok: true } | { ok: false; reason: string } | undefined;
const NO = { ok: false, reason: 'The disk is full.' } as const, OK = { ok: true } as const;
const WS = { id: 'orbit', name: 'Orbit', path: '/w/orbit' };
const noop = () => {};

// The whole sidebar: under 1068 px it is its icons (Tynn #1306).
Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
let root: Root; let box: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; window.localStorage.clear(); box = document.createElement('div'); document.body.append(box); root = createRoot(box); });
afterEach(async () => { vi.useRealTimers(); await act(async () => { hostSays({ featuresAtWork: [], workspaces: [] }); root.unmount(); }); box.remove(); document.body.innerHTML = ''; forgetMoveFollows(); });
const draw = (node: ReactNode) => act(async () => { root.render(node); });
const says = (...asked: AtWork[]) => act(async () => { hostSays({ featuresAtWork: asked }); });
const find = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
const click = (selector: string) => { const el = find(selector); if (!el) throw new Error(`nothing to press: ${selector}`); return act(async () => { el.click(); }); };
/** [works, cannot be pressed]; `null`: it is not there. */
const state = (selector: string) => { const el = find(selector); return el === null ? null : [el.getAttribute('aria-busy') === 'true', el.disabled]; };
const WORKS = [true, true], FREE = [false, false], OFF = [false, true];
const refusal = () => document.querySelector('[data-action-refused] span')?.textContent ?? null;
const saving = () => document.querySelectorAll('[data-choice-saving]').length;
/** What was asked, and its answers, given when the test says so. Beside it a control says whose work it is: a function, not kept. */
function held() {
    const asked: unknown[][] = [], answers: ((r: Answer) => void)[] = [];
    return { asked, ask: (...what: unknown[]) => { asked.push(what.filter((x) => typeof x !== 'function')); return new Promise<Answer>((ok) => { answers.push(ok); }); }, answer: (r?: Answer) => act(async () => { answers.shift()!(r); }) };
}
const opsOf = (over: Partial<WorkspaceOpsProps> = {}): WorkspaceOpsProps => ({
    asleep: false, agentCount: 2, removePreview: false, lastOutcome: null, onHibernate: noop, onWake: noop, onPreviewRemove: noop, onConfirmRemove: noop, onCancelRemove: noop, ...over,
});
const page = (ops: Partial<WorkspaceOpsProps> = {}, over: Partial<WorkspaceProps> = {}) => draw(<Workspace view="settings" workspace={WS} terminals={NO_TERMINALS} files={NO_FILES} ops={opsOf(ops)} {...over} />);
const settings = (values: Record<string, boolean | string>, onSet: (key: string, value: boolean | string) => unknown, over: Partial<NonNullable<WorkspaceOpsProps['settings']>> = {}) => ({ settings: { values, overridden: [], onSet, onReset: noop, ...over } });
const TWO = { terminals: ['t1', 't2'].map((id) => ({ id, workspaceId: WS.id, shell: 'sh', pid: 1, exited: null })), active: 't1', output: {}, hidden: [] } as NonNullable<WorkspaceProps['initialState']>;
const choose = (selector: string, value: string) => act(async () => { const el = document.querySelector<HTMLSelectElement>(selector)!; el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); });

describe('the header', () => {
    const TERMINAL = '[data-action="open-scratch-terminal"]';
    it('Terminal works until the window opens, and says why not at the button', async () => {
        const h = held(); await page({}, { view: 'home', onOpenScratchTerminal: h.ask as never });
        await click(TERMINAL);
        expect(state(TERMINAL)).toEqual(WORKS);
        await h.answer(NO);
        expect([state(TERMINAL), refusal()]).toEqual([FREE, NO.reason]);
    });
    it('a repo’s lock is removed on its own row, and why not is said there', async () => {
        const h = held(), repo = (slug: string) => ({ name: slug, slug, path: `repos/${slug}`, host: false, branch: 'main', lock: { heldSince: 1, stale: true } });
        await page({ repos: { list: [repo('web'), repo('api')], onAdd: noop, onRemove: noop, onOpen: noop, onRemoveLock: h.ask } as never }, { view: 'home' });
        const FIX = (slug: string) => `[data-action="remove-stale-lock"][data-repo-slug="${slug}"]`;
        await click(FIX('web'));
        expect([state(FIX('web')), state(FIX('api')), h.asked]).toEqual([WORKS, FREE, [['web']]]);
        await h.answer(NO);
        expect([state(FIX('web')), refusal()]).toEqual([FREE, NO.reason]);
    });
    it('a file panel in its own window: Focus and Bring back each show their own work', async () => {
        const h = held(), b = held();
        await page({}, { view: 'home', panel: 'files', filesPopped: true, onPopOutFiles: h.ask as never, onBringBackFiles: b.ask as never });
        const FOCUS = '[data-action="focus-files-window"]', BACK = '[data-action="bring-back-files"]';
        await click(FOCUS);
        expect([state(FOCUS), state(BACK)]).toEqual([WORKS, FREE]);
        await click(BACK); await h.answer();
        expect([state(FOCUS), state(BACK)]).toEqual([FREE, WORKS]);
        await b.answer();
        expect(state(BACK)).toEqual(FREE);
    });
});

describe('hibernate and wake', () => {
    const HIBERNATE = '[data-action="hibernate"]', CARD = '[data-action="wake"]', BANNER = '[data-action="wake-from-banner"]';
    it('Hibernate works until its answer, takes one press, and says why not', async () => {
        const h = held(); await page({ onHibernate: h.ask });
        await click(HIBERNATE); await click(HIBERNATE);
        expect([state(HIBERNATE), h.asked.length]).toEqual([WORKS, 1]);
        await h.answer(NO);
        expect([state(HIBERNATE), refusal()]).toEqual([FREE, NO.reason]);
    });
    it('Wake is one piece of work, on the card and in the line at the top, and a no is said once', async () => {
        const h = held(); await page({ asleep: true, onWake: h.ask });
        await click(BANNER);
        expect([state(BANNER), state(CARD), h.asked.length]).toEqual([WORKS, WORKS, 1]);
        await h.answer(NO);
        expect([state(BANNER), state(CARD), document.querySelectorAll('[data-action-refused]').length]).toEqual([FREE, FREE, 1]);
    });
    it('begun in another window, it works here too; another workspace’s does not', async () => {
        await page();
        await says(workspacePress('workspace.hibernate', 'other'));
        expect(state(HIBERNATE)).toEqual(FREE);
        await says(workspacePress('workspace.hibernate', WS.id));
        expect(state(HIBERNATE)).toEqual(WORKS);
    });
});

describe('removing it', () => {
    const REMOVE = '[data-action="confirm-remove"]', CANCEL = '[data-action="cancel-remove"]';
    it('works until its answer; the question stays with a no, and Cancel is free the whole time', async () => {
        const h = held(); let cancelled = 0;
        await page({ removePreview: true, onConfirmRemove: h.ask, onCancelRemove: () => { cancelled += 1; } });
        await click(REMOVE);
        expect([state(REMOVE), state(CANCEL)]).toEqual([WORKS, FREE]);
        await click(CANCEL);
        await h.answer(NO);
        expect([cancelled, state(REMOVE), refusal()]).toEqual([1, FREE, NO.reason]);
    });
    it('no answer for 30 s is said, and a second is not asked: the first may still be at it', async () => {
        vi.useFakeTimers(); const h = held(); await page({ removePreview: true, onConfirmRemove: h.ask });
        await click(REMOVE); await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); });
        expect([find(REMOVE)?.textContent, state(REMOVE)]).toEqual(['No answer yet', OFF]);
    });
});

describe('its settings', () => {
    const SWITCH = '[data-ws-setting="app_inbox"] [role="switch"]', CAP = '[data-ws-setting="agent_cap"] select', RESET = '[data-action="ws-setting-reset"]';
    it('a switch says "Saving…" until the workspace shows it; the others are free', async () => {
        const h = held(); await page(settings({ app_inbox: false, agent_cap: '2' }, h.ask));
        await click(SWITCH);
        expect([saving(), state(SWITCH), find(CAP)?.disabled, h.asked]).toEqual([1, OFF, false, [['app_inbox', true]]]);
        await h.answer(OK);
        expect(saving()).toBe(1);
        await page(settings({ app_inbox: true, agent_cap: '2' }, h.ask));
        expect([saving(), state(SWITCH), find(SWITCH)?.getAttribute('aria-checked')]).toEqual([0, FREE, 'true']);
    });
    it('a no is said at the setting, which keeps what it was', async () => {
        const h = held(); await page(settings({ app_inbox: false, agent_cap: '2' }, h.ask));
        await choose(CAP, '4');
        expect(saving()).toBe(1);
        await h.answer(NO);
        expect([saving(), refusal(), document.querySelector<HTMLSelectElement>(CAP)?.value]).toEqual([0, NO.reason, '2']);
    });
    it('a switch that was not saved says why, and shows what is so', async () => {
        const h = held(); await page(settings({ app_inbox: false, agent_cap: '2' }, h.ask));
        await click(SWITCH); await h.answer(NO);
        expect([saving(), refusal(), state(SWITCH), find(SWITCH)?.getAttribute('aria-checked')]).toEqual([0, NO.reason, FREE, 'false']);
    });
    it('reset works until its answer', async () => {
        const h = held(); await page(settings({ agent_cap: '2' }, noop, { overridden: ['agent_cap'], onReset: h.ask }));
        await click(RESET);
        expect([state(RESET), saving(), h.asked]).toEqual([WORKS, 0, [['agent_cap']]]);
        await h.answer(NO);
        expect([state(RESET), refusal()]).toEqual([FREE, NO.reason]);
    });
    it('the default agent and the terminal layout say why not where they were changed', async () => {
        const h = held(); await page({ ...settings({ panel_layout: 'single' }, h.ask), defaultAgent: { agents: [{ id: 'a1', name: 'atlas' }, { id: 'a2', name: 'wren' }], current: 'a1', onSet: h.ask } });
        await choose('select[data-default-agent]', 'a2');
        expect([saving(), h.asked]).toEqual([1, [['a2']]]);
        await h.answer(NO);
        expect(document.querySelector('[data-action-refused]')?.textContent).toContain(NO.reason);
        await page(settings({ panel_layout: 'single' }, h.ask), { view: 'terminals', initialState: TWO });
        const layout = () => [...document.querySelectorAll<HTMLElement>('[data-layout-control] [role="radio"]')];
        await act(async () => { layout().find((r) => r.textContent === 'grid')!.click(); });
        expect([saving(), h.asked.at(-1)]).toEqual([1, ['panel_layout', 'grid']]);
        await h.answer(NO);
        expect([saving(), refusal()]).toEqual([0, NO.reason]);
    });
    it('a split that is dragged has no button: why it was not saved is said at the top, for this workspace', async () => {
        const at = (id: string, onSet: (key: string, value: boolean | string) => unknown) => page(settings({ panel_layout: 'columns' }, onSet), { workspace: { ...WS, id }, view: 'terminals', initialState: TWO });
        await at(WS.id, async () => NO);
        await act(async () => { document.querySelector('[data-split-handle]')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 0 })); window.dispatchEvent(new PointerEvent('pointermove', { clientX: 1 })); window.dispatchEvent(new PointerEvent('pointerup')); });
        expect(document.querySelector('[data-not-saved]')?.textContent).toBe(NO.reason);
        await at('other', noop);
        expect(document.querySelector('[data-not-saved]')).toBeNull();
    });
    it('the workspaces it governs are saved one change at a time: the list is saved whole', async () => {
        const h = held(), governs = (children: string[]) => ({ governs: { children, candidates: [{ id: 'a' }, { id: 'b' }], onSet: h.ask } });
        const CHILD = (id: string) => `[data-govern-child="${id}"]`;
        await page(governs([]));
        await click(CHILD('a'));
        expect([saving(), find(CHILD('b'))?.disabled, h.asked]).toEqual([1, true, [[['a']]]]);
        await h.answer(OK); await page(governs(['a']));
        expect([saving(), find(CHILD('b'))?.disabled]).toEqual([0, false]);
        await click(CHILD('b'));
        expect(h.asked.at(-1)).toEqual([['a', 'b']]);
        await h.answer(OK); await page(governs(['a', 'b'])); await click(CHILD('a'));
        expect(h.asked.at(-1)).toEqual([['b']]);
        await h.answer(NO);
        expect(refusal()).toBe(NO.reason);
    });
});

describe('its colour', () => {
    const [ONE, TWO] = WORKSPACE_PALETTE as readonly [string, string], AT = (c: string) => `[data-ws-color-option="${c}"]`, OWN = '[data-ws-color-custom]';
    const color = (h: ReturnType<typeof held>, current = ONE) => page({ ...settings({}, noop), color: { current, onSet: h.ask } });
    it('one is saved at a time, and shows when the workspace has it', async () => {
        const h = held(); await color(h);
        await click(AT(TWO));
        expect([saving(), find(AT(ONE))?.disabled, find(OWN)?.disabled, h.asked]).toEqual([1, true, true, [[TWO]]]);
        await h.answer(OK); await color(h, TWO);
        expect([saving(), find(AT(ONE))?.disabled, find(AT(TWO))?.getAttribute('aria-pressed')]).toEqual([0, false, 'true']);
    });
    it('a custom one is sent once, when the picker is closed, not for every shade on the way', async () => {
        const h = held(); await color(h);
        const el = document.querySelector<HTMLInputElement>(OWN)!, to = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
        for (const shade of ['#111111', '#222222', '#333333']) await act(async () => { to.call(el, shade); el.dispatchEvent(new Event('input', { bubbles: true })); });
        expect(h.asked).toEqual([]);
        await act(async () => { el.dispatchEvent(new Event('change', { bubbles: true })); });
        expect([h.asked, saving()]).toEqual([[['#333333']], 1]);
        await h.answer(NO);
        expect(refusal()).toBe(NO.reason);
    });
    it('a custom one that was not saved is not shown: the box holds the workspace’s own again', async () => {
        const h = held(); await color(h);
        await act(async () => { const el = document.querySelector<HTMLInputElement>(OWN)!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, '#333333'); el.dispatchEvent(new Event('change', { bubbles: true })); });
        await h.answer(NO);
        expect([h.asked, refusal(), document.querySelector<HTMLInputElement>(OWN)!.value]).toEqual([[['#333333']], NO.reason, ONE]);
    });
});

describe('its tabs', () => {
    const ADD = '[data-workspace-tab="add"]';
    it('a new tab opens once it is saved', async () => {
        const h = held(), views: string[] = []; await page(settings({ workspace_tabs: '{"tabs":[]}' }, h.ask), { view: 'home', onViewChange: (v) => { views.push(v); } });
        await click(ADD);
        expect([state(ADD), views, h.asked[0]?.[0]]).toEqual([WORKS, [], 'workspace_tabs']);
        await h.answer(OK);
        expect([state(ADD), views]).toEqual([FREE, [expect.stringMatching(/^tab:/)]]);
    });
    it('one that was not saved is not opened, and says why', async () => {
        const h = held(), views: string[] = []; await page(settings({ workspace_tabs: '{"tabs":[]}' }, h.ask), { view: 'home', onViewChange: (v) => { views.push(v); } });
        await click(ADD); await h.answer(NO);
        expect([state(ADD), views, refusal()]).toEqual([FREE, [], NO.reason]);
    });
});

describe('its repos and sites', () => {
    it('Remove works on its own row', async () => {
        const h = held(), repo = (slug: string) => ({ name: slug, slug, path: `repos/${slug}`, host: false, branch: 'main' });
        await page({ repos: { list: [repo('web'), repo('api')], onAdd: noop, onRemove: h.ask, onOpen: noop } as never });
        const REMOVE = (slug: string) => `[data-action="remove-repo"][data-repo-slug="${slug}"]`;
        await click(REMOVE('api'));
        expect([state(REMOVE('api')), state(REMOVE('web')), h.asked]).toEqual([WORKS, FREE, [['api']]]);
        await h.answer(NO);
        expect([state(REMOVE('api')), refusal()]).toEqual([FREE, NO.reason]);
    });
    it('"Add a site" works until the form is there', async () => {
        const h = held(), ask = { kind: 'hosting.addSite', workspaceId: WS.id, repoPath: WS.path } as const;
        await draw(<WorkspaceRuntimeModal kind="sites" workspace={WS} data={EMPTY_FEATURES} onAction={h.ask as never} onClose={noop} />);
        const ADD = '[data-action="add-site"]';
        await click(ADD);
        expect([state(ADD), h.asked]).toEqual([WORKS, [[ask]]]);
        await h.answer(NO);
        expect([state(ADD), refusal()]).toEqual([FREE, NO.reason]);
        await says(pressOfFeature(ask));
        expect(state(ADD)).toEqual(WORKS);
    });
});

describe('a stopped agent on its dashboard', () => {
    const lane = (id: string): DashLane => ({ id, name: id, provider: 'claude', fidelity: 'declared', state: 'idle', word: 'Stopped', tone: 'muted', stopped: true, inState: null, lastActive: '2h', detail: null, heartbeat: null, beats: 0, plan: null, now: null, waiting: [], feed: [] });
    it('Start works on its own lane; what is said there does not open the agent', async () => {
        const h = held(), opened: string[] = [];
        await draw(<WorkspaceDashboard name="Orbit" workspaceId={WS.id} view={{ strip: [], lanes: [lane('one'), lane('two')], waiting: [], noAgents: false }} onOpenAgent={(id) => { opened.push(id); }} onAddAgent={undefined} onStartAgent={h.ask} />);
        const START = (id: string) => `[data-lane-start="${id}"]`;
        await click(START('one'));
        expect([state(START('one')), state(START('two')), h.asked]).toEqual([WORKS, FREE, [['one']]]);
        await h.answer(NO); await click('[data-action-refused] span');
        expect([state(START('one')), refusal(), opened]).toEqual([FREE, NO.reason, []]);
        // Beside the button, still in Start's own place; then the lane itself, which does open it.
        await click('[data-dash-lane="two"] [data-lane-own]');
        expect(opened).toEqual([]);
        await click('[data-dash-lane="two"]');
        expect(opened).toEqual(['two']);
    });
});

describe('the sidebar', () => {
    const rail = (over: Partial<RailItem> & { id: string }): RailItem => ({ path: `/w/${over.id}`, name: over.id, count: 1, alert: null, working: 0, ...over } as RailItem);
    const agent = (id: string, workspaceId: string): AgentRow => ({ id, name: id, provider: 'claude', workspaceId, fidelity: 'declared', state: 'idle', duration: null, ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null });
    const side = (over: Partial<Parameters<typeof Sidebar>[0]>, view = 'workspaces', collapsed = false) => { for (const [key, value] of [['showHibernated', '1'], ['view', view], ['collapsed', collapsed ? '1' : '0']] as const) window.localStorage.setItem(`genie.rail.${key}`, value); return draw(<Sidebar route="genie://dashboard" deckCount={0} workspaces={[rail({ id: 'awake' }), rail({ id: 'one', asleep: true }), rail({ id: 'two', asleep: true })]} available={['dashboard', 'workspace', 'browser']} onNavigate={noop} {...over} />); };
    const ROW = (id: string) => `[data-workspace="${id}"]`, busy = (selector: string) => find(selector)?.getAttribute('aria-busy') === 'true';
    it.each([['whole', false], ['as icons', true]] as const)('%s: a hibernated workspace says it is being woken, on its row alone, takes one press, and says why not there', async (_how, collapsed) => {
        const h = held(), went: string[] = []; await side({ onWakeWorkspace: h.ask, onNavigate: (r) => { went.push(r); } }, 'workspaces', collapsed);
        await click(ROW('one')); await click(ROW('one'));
        expect([busy(ROW('one')), busy(ROW('two')), h.asked, went]).toEqual([true, false, [['one']], []]);
        await h.answer(NO);
        expect([busy(ROW('one')), refusal()]).toEqual([false, NO.reason]);
        await click(ROW('awake'));
        expect(went).toEqual(['genie://workspace/awake']);
    });
    it('one woken in another window says so here', async () => {
        await side({ onWakeWorkspace: noop }); await says(workspacePress('workspace.wake', 'two'));
        expect([busy(ROW('one')), busy(ROW('two'))]).toEqual([false, true]);
    });
    it('the browser’s window works until it opens, and a no is said at its row', async () => {
        const h = held(), DOOR = '[data-open-browser-window]'; await side({ onOpenBrowser: h.ask });
        await click(DOOR);
        expect(busy(DOOR)).toBe(true);
        await h.answer(NO);
        expect([busy(DOOR), refusal()]).toEqual([false, NO.reason]);
    });
    it('Terminal and Files work on the row that was pressed, not on every agent of that workspace', async () => {
        const t = held(), f = held(); await side({ agents: [agent('a', 'awake'), agent('b', 'awake')], onChatAgent: noop, onOpenWorkspaceTerminal: t.ask as never, onOpenWorkspaceFiles: f.ask }, 'agents');
        const T = (id: string) => `[data-agent-open-terminal="${id}"]`, F = (id: string) => `[data-rail-agent="${id}"]`;
        await click(T('a'));
        expect([state(T('a')), state(T('b')), t.asked, document.querySelector(F('a')) !== null]).toEqual([WORKS, FREE, [['awake']], true]);
        await t.answer(NO);
        expect([state(T('a')), refusal()]).toEqual([FREE, NO.reason]);
        await click('[data-agent-open-workspace="awake"]');
        expect([...document.querySelectorAll<HTMLButtonElement>('[data-agent-open-workspace="awake"]')].map((b) => b.disabled)).toEqual([true, false]);
        await f.answer();
    });
});

describe('moving it', () => {
    const GB = 1024 ** 3, CHECK = '[data-action="move-check"]', BROWSE = '[data-action="move-browse"]', MOVE = '[data-action="move-confirm"]', STOP = '[data-action="move-abort"]';
    const PREVIEW: MovePreview = { ok: true, source: '/w/orbit', target: '/mnt/big/orbit', sizeBytes: GB, files: 10, truncated: false, freeBytes: 9 * GB, problem: null, sameDisk: null };
    const COPYING = { workspaceId: WS.id, phase: 'copying', source: '/w/orbit', target: '/mnt/big/orbit', total: { files: 10, bytes: GB }, copied: { files: 1, bytes: 1 }, error: null, trashedTo: null, notes: [], startedAt: 0, endedAt: null, cancellable: true, method: 'copy' } as unknown as MoveStatus;
    const type = (value: string) => act(async () => { const el = document.querySelector<HTMLInputElement>('[data-move-destination]')!; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(el, value); el.dispatchEvent(new Event('input', { bubbles: true })); });
    const enter = () => act(async () => { document.querySelector('[data-move-destination]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    async function dialog(over: Partial<Record<keyof MoveWorkspaceOps, unknown>> = {}, pick: unknown = null) {
        const ops = { preview: async () => PREVIEW, start: async () => OK, status: async () => null, ...over } as unknown as MoveWorkspaceOps;
        await draw(<HostPathPickerContext.Provider value={pick as never}><MoveWorkspaceCard workspaceId={WS.id} workspaceName="Orbit" path="/w/orbit" ops={ops} pollMs={5} /></HostPathPickerContext.Provider>);
        await click('[data-action="ws-move-open"]');
    }
    it('Enter is the press of Check: it works there until the folder was looked at, once', async () => {
        const h = held(); await dialog({ preview: h.ask }); await type('/mnt/big'); await enter(); await enter();
        expect([state(CHECK), h.asked]).toEqual([WORKS, [['/mnt/big']]]);
        await h.answer(PREVIEW as never);
        expect([state(CHECK), document.querySelector('[data-move-target]')?.textContent]).toEqual([FREE, '/mnt/big/orbit']);
    });
    it('Browse only picks: the folder that was picked is the one Check looks at', async () => {
        const h = held(), p = held(); await dialog({ preview: h.ask }, p.ask);
        await click(BROWSE);
        expect([find(BROWSE)?.getAttribute('aria-busy'), h.asked]).toEqual([null, []]);
        await p.answer('/mnt/big' as never);
        expect([state(BROWSE), state(CHECK), h.asked]).toEqual([FREE, WORKS, [['/mnt/big']]]);
        await h.answer(PREVIEW as never);
        expect([state(CHECK), document.querySelector('[data-move-target]')?.textContent]).toEqual([FREE, '/mnt/big/orbit']);
    });
    it('another folder typed while the first is still looked at: Check and Enter work at once, and the late answer changes nothing', async () => {
        const h = held(), found = () => document.querySelector('[data-move-target]')?.textContent; await dialog({ preview: h.ask });
        await type('/mnt/big'); await click(CHECK); await type('/mnt/small');
        expect(state(CHECK)).toEqual(FREE);
        await enter();
        expect([state(CHECK), h.asked]).toEqual([WORKS, [['/mnt/big'], ['/mnt/small']]]);
        await h.answer(PREVIEW as never);
        expect([state(CHECK), found()]).toEqual([WORKS, undefined]);
        await h.answer({ ...PREVIEW, target: '/mnt/small/orbit' } as never);
        expect([state(CHECK), found()]).toEqual([FREE, '/mnt/small/orbit']);
    });
    it('typed back to the folder still looked at, its answer is the one shown', async () => {
        const h = held(); await dialog({ preview: h.ask }); await type('/mnt/big'); await click(CHECK); await type('/mnt/bigger'); await type('/mnt/big');
        expect([state(CHECK), h.asked.length]).toEqual([WORKS, 1]);
        await h.answer(PREVIEW as never);
        expect([state(CHECK), document.querySelector('[data-move-target]')?.textContent]).toEqual([FREE, '/mnt/big/orbit']);
    });
    it('no answer for 30 s: Check can be pressed again', async () => {
        vi.useFakeTimers(); const h = held(); await dialog({ preview: h.ask }); await type('/mnt/big'); await click(CHECK);
        await act(async () => { vi.advanceTimersByTime(NO_ANSWER_MS); });
        expect([find(CHECK)?.textContent, state(CHECK)]).toEqual(['No answer yet', FREE]);
        await click(CHECK);
        expect([state(CHECK), h.asked.length]).toEqual([WORKS, 2]);
        // Both answered: a check still under way would be so in the next test's window.
        await h.answer(PREVIEW as never); await h.answer(PREVIEW as never);
    });
    it('what was found about one folder is not said of another typed since', async () => {
        const h = held(); await dialog({ preview: h.ask }); await type('/mnt/big'); await click(CHECK); await type('/mnt/small'); await h.answer(PREVIEW as never);
        expect([document.querySelector('[data-move-target]'), state(MOVE)]).toEqual([null, OFF]);
    });
    it('Move works until the host has begun', async () => {
        const h = held(); await dialog({ start: h.ask }); await type('/mnt/big'); await click(CHECK); await click(MOVE);
        expect([state(MOVE), h.asked]).toEqual([WORKS, [['/mnt/big']]]);
        await h.answer(NO);
        expect([state(MOVE), document.querySelector('[data-move-problem]')?.textContent]).toEqual([FREE, NO.reason]);
    });
    it('Cancel move says "Cancelling…" from its press, and is free again with a no', async () => {
        const h = held(); await dialog({ status: async () => COPYING, cancel: h.ask });
        // It is being copied already: the dialog opens on that.
        await act(async () => { await vi.waitFor(() => { if (!find(STOP)) throw new Error('not yet'); }); });
        await click(STOP);
        expect([state(STOP), find(STOP)?.textContent, h.asked.length]).toEqual([WORKS, 'Cancelling…', 1]);
        await h.answer(NO);
        expect([state(STOP), find(STOP)?.textContent, document.querySelector('[data-move-problem]')?.textContent]).toEqual([FREE, 'Cancel move', NO.reason]);
        await click(STOP); await h.answer(OK);
        expect([state(STOP), find(STOP)?.textContent]).toEqual([WORKS, 'Cancelling…']);
    });
});
