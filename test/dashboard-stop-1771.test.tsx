// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { statePill } from '../src/core/agent-view.js';
import { chatContext } from '../src/core/chat-view.js';
import { colourState, comingOf, dashboardColumns, fitColumns, statusOf, type AgentRow } from '../src/core/dashboard-view.js';
import { pressOver } from '../src/core/press-over.js';
import { agentRowFor } from '../src/core/roster.js';
import { workspaceDashboard } from '../src/core/workspace-dashboard.js';
import { Dashboard, type DashboardProps } from '../src/renderer/components/Dashboard.js';
import { setDashboardFilter } from '../src/renderer/dashboard-filter.js';
import { hostSays } from '../src/renderer/components/HostButton.js';
import { Shell } from '../src/renderer/Shell.js';
import { EMPTY_SNAPSHOT, type AgentDetail } from '../src/renderer/bridge.js';
import { MobileAgent } from '../src/renderer/components/MobileShell.js';
import { PageFootContext } from '../src/renderer/components/PageRefusal.js';
import { registerAppIcons } from '../src/renderer/icons.js';

/**
 * STOP AN AGENT FROM ITS ROW (Tynn #1771; the owner: "I need a stop agent button in the dashboard so I don't have to go to every agent's
 * settings page just to stop a rogue agent"). It ends the agent, not only its turn; the row says so from the press, and why not if it
 * does not. Its place is there on every row, so nothing moves when a Stop comes or goes. One the person stopped has Start there.
 */
registerAppIcons();
type Answer = { ok: true } | { ok: false; reason: string } | undefined;
const row = (id: string, over: Partial<AgentRow> = {}): AgentRow => ({
    id, name: id, provider: 'claude', workspaceId: 'atlas', fidelity: 'declared', state: 'working', duration: '3m', ask: null, reason: null, fixes: [], step: null, target: null, activity: null,
    delivery: null, collaborators: null, commsAgeSeconds: null, contextUsed: null, contextSize: null, runSince: 1_000, ...over,
});
const stoppedRow = (id: string, over: Partial<AgentRow> = {}): AgentRow => { const { runSince: _, ...rest } = row(id, { state: 'stopped', duration: null, ...over }); return rest; };
let root: Root, box: HTMLElement, foot: HTMLElement;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; box = document.createElement('div'); foot = document.createElement('div'); document.body.append(box, foot); root = createRoot(box); });
afterEach(async () => { vi.useRealTimers(); await act(async () => { setDashboardFilter('stopped', false); hostSays({ rows: [] }); root.unmount(); }); document.body.innerHTML = ''; });
/** Drawn as the window draws it: what the host lists ends a press too. */
const board = (rows: AgentRow[], over: Partial<DashboardProps> = {}) => act(async () => { hostSays({ rows }); root.render(<PageFootContext value={foot}><Dashboard rows={rows} workspaces={[{ id: 'atlas', path: '/w/atlas', name: 'atlas' }]} onOpenAgent={() => {}} onAddAgent={() => {}} {...over} /></PageFootContext>); });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const stop = (id: string) => $(`[data-stop-agent="${id}"]`) as HTMLButtonElement | null, start = (id: string) => $(`[data-start-agent="${id}"]`) as HTMLButtonElement | null;
const status = (id: string) => $(`[data-agent="${id}"] [data-column="status"]`)?.textContent ?? null;
const press = (el: HTMLElement | null) => { if (!el) throw new Error('nothing to press'); return act(async () => { el.click(); }); };
/** The stopped agents are listed too, as the person asks with "Stopped". */
const everyRow = () => { setDashboardFilter('stopped', true); };
function held() {
    const asked: string[] = [], answers: ((a: Answer) => void)[] = [];
    return { asked, ask: (id: string) => { asked.push(id); return new Promise<Answer>((ok) => { answers.push(ok); }); }, answer: (a?: Answer) => act(async () => { answers.shift()!(a); }) };
}

describe('Stop on the row', () => {
    it('every running agent has it, whatever it does; one that does not run has none, and a window that may not stop has no column', async () => {
        const rows = [row('works'), row('asks', { state: 'waiting', ask: 'Which?' }), row('rests', { state: 'idle' }), row('hangs', { state: 'broken', reason: 'no answer' }), stoppedRow('off'), stoppedRow('fell', { state: 'broken', reason: 'exit 1' })];
        await board(rows, { onStopAgent: () => undefined });
        expect(rows.map((r) => stop(r.id) !== null)).toEqual([true, true, true, true, false, false]);
        expect(stop('works')!.getAttribute('aria-label')).toBe('Stop works');
        await board(rows);
        expect([document.querySelectorAll('[data-column="stop"]').length, $('[data-column-header="stop"]')]).toEqual([0, null]);
    });

    it('one press asks once and opens nothing; the row says Stopping at once, then what the host says', async () => {
        const h = held(), opened: string[] = [], rows = [row('one'), row('two')];
        await board(rows, { onStopAgent: h.ask, onOpenAgent: (id) => { opened.push(id); } });
        expect(status('one')).toMatch(/^Working/);
        await press(stop('one')); await press(stop('one'));
        expect([h.asked, opened, status('one'), stop('one')!.getAttribute('aria-busy')]).toEqual([['one'], [], 'Stopping', 'true']);
        expect(status('two')).toMatch(/^Working/);
        // Answered before the list says it: still Stopping, never Working again.
        await h.answer({ ok: true });
        expect(status('one')).toBe('Stopping');
        await board([stoppedRow('one', { stoppedByYou: true }), row('two')], { onStopAgent: h.ask, onStartAgent: () => undefined });
        expect([status('one'), stop('one'), start('one')?.getAttribute('aria-label')]).toEqual([expect.stringMatching(/^Stopped by you/), null, 'Start one']);
    });

    it('it did not stop: the row says so with why, the foot names the agent, and the same button tries again', async () => {
        const h = held();
        await board([row('one')], { onStopAgent: h.ask });
        await press(stop('one')); await h.answer({ ok: false, reason: 'the connection is gone' });
        expect(status('one')).toBe('Did not stopthe connection is gone');
        expect(foot.textContent).toContain('one: the connection is gone');
        expect(stop('one')!.disabled).toBe(false);
        await press(stop('one'));
        expect([h.asked, status('one')]).toEqual([['one', 'one'], 'Stopping']);
    });

    it.each([['answered, and still on the list', { ok: true } as Answer], ['never answered', null]])('%s after a few seconds: the row says that it still runs, never Working without a word, and the button tries again', async (_what, answer) => {
        vi.useFakeTimers();
        const h = held();
        await board([row('one')], { onStopAgent: h.ask });
        await press(stop('one'));
        if (answer !== null) await h.answer(answer);
        await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
        expect(status('one')).toBe('Stopping');
        await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
        expect(status('one')).toBe('Did not stopIt still runs. Press Stop to try again.');
        await press(stop('one'));
        expect([h.asked, status('one')]).toEqual([['one', 'one'], 'Stopping']);
    });

    it('it stays in its place with the stopped agents hidden, counted at once, until the person presses Stopped', async () => {
        const over = { onStopAgent: () => undefined, onStartAgent: () => undefined }, names = () => [...document.querySelectorAll('[role="row"][data-agent]')].map((r) => r.getAttribute('data-agent'));
        await board([row('a'), row('b'), row('c'), stoppedRow('old', { stoppedByYou: true })], over);
        await press(stop('b'));
        await board([row('a'), stoppedRow('b', { stoppedByYou: true }), row('c'), stoppedRow('old', { stoppedByYou: true })], over);
        expect([names(), $('[data-dashboard-filter="stopped"]')!.textContent]).toEqual([['a', 'b', 'c'], 'Stopped 2']);
        await press($('[data-dashboard-filter="stopped"]'));
        expect(names()).toEqual(['a', 'b', 'c', 'old']);
        await press($('[data-dashboard-filter="stopped"]'));
        expect(names()).toEqual(['a', 'c']);
    });

    it('two stopped one right after the other: each its own, and both stay', async () => {
        const h = held(), over = { onStopAgent: h.ask, onStartAgent: () => undefined };
        await board([row('a'), row('b'), row('c')], over);
        await press(stop('a')); await press(stop('b'));
        expect([h.asked, ['a', 'b', 'c'].map((id) => status(id)?.slice(0, 7))]).toEqual([['a', 'b'], ['Stoppin', 'Stoppin', 'Working']]);
        await board([row('a'), stoppedRow('b', { stoppedByYou: true }), row('c')], over);
        await h.answer({ ok: true }); await h.answer({ ok: true });
        expect(['a', 'b', 'c'].map((id) => status(id)?.slice(0, 7))).toEqual(['Stoppin', 'Stopped', 'Working']);
        await board([stoppedRow('a', { stoppedByYou: true }), stoppedRow('b', { stoppedByYou: true }), row('c')], over);
        expect([start('a') !== null, start('b') !== null, stop('c') !== null]).toEqual([true, true, true]);
    });

    it('its programs still end: Stopping and nothing to press; some are left: it did not stop, which ones, and Stop again, behind no filter', async () => {
        const h = held(), over = { onStopAgent: h.ask, onStartAgent: () => undefined };
        await board([row('one')], over); await press(stop('one'));
        await board([stoppedRow('one', { stoppedByYou: true, ending: {} })], over);
        expect([status('one'), stop('one'), start('one')]).toEqual([expect.stringMatching(/^Stopping/), null, null]);
        await act(async () => { root.render(null); });
        await board([stoppedRow('two', { stoppedByYou: true, ending: { left: 'node (41)' } })], over);
        expect([status('two'), start('two')]).toEqual(['Did not stopStill running: node (41). Press Stop to try again.', null]);
        await press(stop('two'));
        expect(h.asked).toEqual(['one', 'two']);
    });

    it('a second click on the same spot does not start it: Start takes one after half a second, or once the pointer has left; the keyboard needs neither', async () => {
        const asked: string[] = [], over = { onStopAgent: () => undefined, onStartAgent: (id: string) => { asked.push(id); }, onOpenAgent: (id: string) => { asked.push(`page ${id}`); } };
        const click = (id: string) => act(async () => { start(id)!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
        vi.useFakeTimers();
        const stoppedOf = async (id: string) => { await board([row(id)], over); await press(stop(id)); await board([stoppedRow(id, { stoppedByYou: true })], over); };
        await stoppedOf('late'); await click('late');
        await act(async () => { await vi.advanceTimersByTimeAsync(300); }); await click('late');
        expect(asked).toEqual([]);
        await act(async () => { await vi.advanceTimersByTimeAsync(250); }); await click('late');
        expect(asked).toEqual(['late']);
        await stoppedOf('left');
        await act(async () => { start('left')!.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); }); await click('left');
        await stoppedOf('keys');
        await press(start('keys'));
        expect(asked).toEqual(['late', 'left', 'keys']);
    });

    it('its place is on every row, so nothing moves when it comes or goes, and it is the last thing a narrow board gives up', async () => {
        everyRow(); await board([row('one'), stoppedRow('two')], { onStopAgent: () => undefined });
        const cells = () => [...document.querySelectorAll('[data-column="stop"]')].map((c) => [c.className, c.children.length, c.children[0]!.getAttribute('data-stop-slot') !== null]);
        expect(cells()).toEqual([[expect.any(String), 1, false], [expect.any(String), 1, true]]);
        expect(cells()[0]![0]).toBe(cells()[1]![0]);
        const all = dashboardColumns([row('one')], { windows: true, stop: true });
        expect(all.slice(-2)).toEqual(['windows', 'stop']);
        expect(fitColumns(all, { width: 200, names: ['one'] })).toEqual(['agent', 'status', 'stop']);
    });

    it('one whose turn alone was stopped still runs: it has Stop, no Start, says Stopping, and is over once it does not run', async () => {
        const h = held(), over = { onStopAgent: h.ask, onStartAgent: () => undefined }, turn = row('turn', { state: 'stopped' });
        everyRow(); await board([turn], over);
        expect([stop('turn') !== null, start('turn'), status('turn')]).toEqual([true, null, 'Stopped']);
        await press(stop('turn')); await h.answer({ ok: true });
        await board([turn], over);
        expect([h.asked, status('turn')]).toEqual([['turn'], 'Stopping']);
        await board([stoppedRow('turn', { stoppedByYou: true })], over);
        expect([stop('turn'), start('turn') !== null, status('turn')?.startsWith('Stopped by you')]).toEqual([null, true, true]);
    });

    it('its turn ends before it does: the row goes on saying Stopping until the agent is gone', async () => {
        const over = { onStopAgent: () => ({ ok: true }), onStartAgent: () => undefined };
        everyRow(); await board([row('one')], over); await press(stop('one'));
        await board([row('one', { state: 'stopped' })], over);
        expect([status('one'), start('one')]).toEqual(['Stopping', null]);
        await board([stoppedRow('one', { stoppedByYou: true })], over);
        expect([status('one')?.startsWith('Stopped by you'), start('one') !== null]).toEqual([true, true]);
    });

    it('the answer is lost: a row that does not run any more ends the press', () => {
        const runs = { rows: [{ id: 'one', state: 'working' }] }, gone = { rows: [{ id: 'one', state: 'stopped' }] };
        expect([pressOver('agent.stop', 'one', runs, gone), pressOver('agent.stop', 'one', runs, runs), pressOver('agent.stop', 'one', gone, gone)]).toEqual([true, false, false]);
    });
});

describe('Stopped by you', () => {
    const mine = stoppedRow('one', { stoppedByYou: true });
    it('Start is right there, on the row; one stopped otherwise reads as before', async () => {
        const h = held(), opened: string[] = [];
        everyRow(); await board([mine, stoppedRow('two')], { onStopAgent: () => undefined, onStartAgent: h.ask, onOpenAgent: (id) => { opened.push(id); } });
        expect(status('two')).toBe('Stopped');
        await press(start('one'));
        expect([h.asked, opened, start('one')!.getAttribute('aria-busy')]).toEqual([['one'], [], 'true']);
        await h.answer();
    });

    it('it is calm and grey: red is for one that failed, or that ended by itself', async () => {
        everyRow();
        await board([mine, stoppedRow('ended'), row('failed', { state: 'broken', reason: 'exit 1' }), stoppedRow('left', { stoppedByYou: true, ending: { left: 'node (41)' } })], { onStopAgent: () => undefined, onStartAgent: () => undefined });
        const colours = (id: string) => [$(`[role="row"][data-agent="${id}"]`)!, $(`[data-agent="${id}"] [data-fidelity]`)!].map((el) => el.style.getPropertyValue('--agent-status'));
        expect(['one', 'ended', 'failed', 'left'].map(colours)).toEqual([['var(--fg-4)', 'var(--fg-4)'], ...Array.from({ length: 3 }, () => ['var(--danger)', 'var(--danger)'])]);
    });

    it('one that ended by itself, or never started, has the same Start, with the same guard; not one that runs, is starting now or still ends', async () => {
        const h = held(), all = [stoppedRow('ended'), stoppedRow('fresh', { notStarted: true }), stoppedRow('soon', { coming: { phase: 'starting', words: 'Soon.' } }), stoppedRow('now', { coming: { phase: 'starting', words: 'Now.', now: true } }), stoppedRow('ending', { ending: {} }), row('turn', { state: 'stopped' })];
        everyRow(); await board(all, { onStopAgent: () => undefined, onStartAgent: h.ask });
        expect(all.map((r) => start(r.id) !== null)).toEqual([true, true, true, false, false, false]);
        // It ends under the pointer that was on its Stop: that click is not for Start.
        vi.useFakeTimers();
        await board([row('dies')], { onStopAgent: () => undefined, onStartAgent: h.ask });
        await board([stoppedRow('dies')], { onStopAgent: () => undefined, onStartAgent: h.ask });
        const click = () => act(async () => { start('dies')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })); });
        const drawn = () => [box.textContent, foot.textContent];
        const quiet = drawn();
        await click();
        await act(async () => { await vi.advanceTimersByTimeAsync(499); }); await click();
        // Up to the edge: nothing is asked, and nothing is said.
        expect([h.asked, drawn()]).toEqual([[], quiet]);
        await act(async () => { await vi.advanceTimersByTimeAsync(1); }); await click(); await click();
        expect(h.asked).toEqual(['dies']);
        await h.answer();
    });

    it('never started is "Not started" and grey, as its chat says; one whose turn alone was stopped is grey too; the count and the filter stay', async () => {
        const record = { id: 'fresh', name: 'fresh', provider: 'claude', workspaceId: 'atlas' } as Parameters<typeof agentRowFor>[0];
        const fresh = agentRowFor(record, null, () => 1), turn = row('turn', { state: 'stopped' }), older = stoppedRow('older');
        expect([statusOf(fresh), statusOf(turn), statusOf(older)]).toEqual([{ word: 'Not started', detail: null, tone: 'muted' }, { word: 'Stopped', detail: null, tone: 'muted' }, { word: 'Stopped', detail: null, tone: 'bad' }]);
        expect([fresh, turn, older].map(colourState)).toEqual(['sleeping', 'sleeping', 'stopped']);
        expect(statusOf({ ...fresh, coming: { phase: 'not-started', words: 'Claude Code is not installed.' } }).tone).toBe('bad');
        await board([fresh, turn, older], { onStartAgent: () => undefined });
        expect([status('fresh'), $('[data-dashboard-filter="stopped"]')?.textContent]).toEqual([null, 'Stopped 3']);
        const feed = { running: false, since: null, lastAt: null, beats: [], items: [], plan: null } as never;
        expect(workspaceDashboard({ workspaceId: 'atlas', rows: [fresh, older], deckItems: [], feeds: { fresh: feed, older: feed }, now: 1 }).lanes.map((l) => [l.word, l.stopped])).toEqual([['Not started', true], ['Stopped', true]]);
    });

    it('the column has a name for a screen reader, and no sign that reads as a box to tick', async () => {
        await board([row('one')], { onStopAgent: () => undefined });
        const head = $('[data-column-header="stop"]')!;
        expect([head.textContent, head.querySelector('.sr-only')?.textContent, head.querySelector('svg')]).toEqual(['Stop or start', 'Stop or start', null]);
        // It begins where the buttons begin, which are wider than their track.
        expect([head, $('[data-column="stop"]')!].map((el) => el.classList.contains('-ml-2'))).toEqual([true, true]);
    });

    it('why nothing happens there is on its page and on the phone in full, where nothing can be pointed at', () => {
        const detail = { agent: { id: 'one', name: 'one', provider: 'claude', fidelity: 'declared', cwd: '/w', workspaceId: 'atlas' }, session: null, rows: [], turns: 3, cost: null, refusal: null } as AgentDetail, nothing = () => {};
        const words = /Its mail and flows wait until you start it or write to it[.]/;
        const page = <Shell route="genie://agent/one?tab=stream" snapshot={{ ...EMPTY_SNAPSHOT, agents: [mine], workspaces: [{ id: 'atlas', path: '/w', agentsKnown: true }] }} servable={['dashboard', 'agent']}
            agentDetail={detail} agentResolved selectedRowId={null} chatThread={null} pinned={null} onNavigate={nothing} onOpenAgent={nothing} onAddAgent={nothing} onAddWorkspace={nothing} onStartAgent={nothing}
            onOpenPalette={nothing} onSelectRow={nothing} onSend={nothing} onCloseChat={nothing} answeringApproval={null} onAnswerApproval={nothing} onAnswerDeckItem={nothing} />;
        const phone = <MobileAgent detail={detail} coming={mine.coming ?? comingOf({ agents: [mine] }, 'one')} sending={false} onBack={nothing} onSend={nothing} onStart={nothing} onResumeLimit={nothing} needs={[]} answering={null} onAnswer={nothing} />;
        for (const drawn of [page, phone]) {
            const at = document.createElement('div'); at.innerHTML = renderToStaticMarkup(drawn);
            expect(at.querySelector('[data-start-held]')?.textContent).toMatch(words);
        }
    });

    it('its page, its chat and the phone say the same words; a start under way, or one that failed, is said before it', () => {
        const at = (r: AgentRow) => comingOf({ agents: [r] }, 'one');
        const words = statusOf(mine);
        expect(words).toEqual({ word: 'Stopped by you', detail: expect.stringMatching(/wait/), tone: 'muted' });
        expect(statePill(null, () => 0, { turns: 3, coming: at(mine) } as never)).toMatchObject({ word: 'Stopped by you', tone: 'muted' });
        expect(chatContext({ agent: { id: 'one', name: 'one', provider: 'claude', fidelity: 'declared' }, session: null, rows: [] }, at(mine)).text).toMatch(/^Stopped by you · /);
        expect(statusOf({ ...mine, coming: { phase: 'not-started', words: 'Claude Code is not installed.' } }).word).toBe('Could not start');
        expect([at(stoppedRow('one')), at(row('one', { stoppedByYou: true }))]).toEqual([null, null]);
    });
});
