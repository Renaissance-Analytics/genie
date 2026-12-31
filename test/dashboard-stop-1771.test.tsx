// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { statePill } from '../src/core/agent-view.js';
import { chatContext } from '../src/core/chat-view.js';
import { comingOf, dashboardColumns, fitColumns, statusOf, type AgentRow } from '../src/core/dashboard-view.js';
import { pressOver } from '../src/core/press-over.js';
import { Dashboard, type DashboardProps } from '../src/renderer/components/Dashboard.js';
import { hostSays } from '../src/renderer/components/HostButton.js';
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
afterEach(async () => { await act(async () => { hostSays({ rows: [] }); root.unmount(); }); document.body.innerHTML = ''; });
const board = (rows: AgentRow[], over: Partial<DashboardProps> = {}) => act(async () => { root.render(<PageFootContext value={foot}><Dashboard rows={rows} workspaces={[{ id: 'atlas', path: '/w/atlas', name: 'atlas' }]} onOpenAgent={() => {}} onAddAgent={() => {}} {...over} /></PageFootContext>); });
const $ = (sel: string) => document.querySelector<HTMLElement>(sel);
const stop = (id: string) => $(`[data-stop-agent="${id}"]`) as HTMLButtonElement | null, start = (id: string) => $(`[data-start-agent="${id}"]`) as HTMLButtonElement | null;
const status = (id: string) => $(`[data-agent="${id}"] [data-column="status"]`)?.textContent ?? null;
const press = (el: HTMLElement | null) => { if (!el) throw new Error('nothing to press'); return act(async () => { el.click(); }); };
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
        await board([stoppedRow('one', { stoppedByYou: true }), row('two')], { onStopAgent: h.ask, onStartAgent: () => undefined });
        await h.answer({ ok: true });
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
        await h.answer({ ok: true });
        expect(status('one')).toMatch(/^Working/);
    });

    it('its place is on every row, so nothing moves when it comes or goes, and it is the last thing a narrow board gives up', async () => {
        await board([row('one'), stoppedRow('two')], { onStopAgent: () => undefined });
        const cells = () => [...document.querySelectorAll('[data-column="stop"]')].map((c) => [c.className, c.children.length, c.children[0]!.getAttribute('data-stop-slot') !== null]);
        expect(cells()).toEqual([[expect.any(String), 1, false], [expect.any(String), 1, true]]);
        expect(cells()[0]![0]).toBe(cells()[1]![0]);
        const all = dashboardColumns([row('one')], { windows: true, stop: true });
        expect(all.slice(-2)).toEqual(['windows', 'stop']);
        expect(fitColumns(all, { width: 200, names: ['one'] })).toEqual(['agent', 'status', 'stop']);
    });

    it('the answer is lost: a row that does not run any more ends the press', () => {
        const runs = { rows: [{ id: 'one', state: 'working' }] }, gone = { rows: [{ id: 'one', state: 'stopped' }] };
        expect([pressOver('agent.stop', 'one', runs, gone), pressOver('agent.stop', 'one', runs, runs), pressOver('agent.stop', 'one', gone, gone)]).toEqual([true, false, false]);
    });
});

describe('Stopped by you', () => {
    const mine = stoppedRow('one', { stoppedByYou: true });
    it('Start is right there, on the row; one stopped otherwise has none there, and reads as before', async () => {
        const h = held(), opened: string[] = [];
        await board([mine, stoppedRow('two')], { onStopAgent: () => undefined, onStartAgent: h.ask, onOpenAgent: (id) => { opened.push(id); } });
        expect([start('two'), status('two')]).toEqual([null, statusOf(stoppedRow('two')).word]);
        await press(start('one'));
        expect([h.asked, opened, start('one')!.getAttribute('aria-busy')]).toEqual([['one'], [], 'true']);
        await h.answer();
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
