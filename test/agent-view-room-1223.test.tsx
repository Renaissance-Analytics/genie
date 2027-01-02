// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { agentColumns, WORK_KEEP } from '../src/core/agent-columns.js';
import { INDEX_COLLAPSED_KEY, INDEX_NUMBERS_WIDTH } from '../src/core/index-column.js';
import { PLAN_WIDTH_KEY, PLAN_WIDTH_MIN } from '../src/core/plan-column.js';
import type { LiveSession } from '../src/core/roster.js';
import type { StreamEvent } from '../src/core/stream-event.js';
import type { TimedEvent } from '../src/core/stream-view.js';
import { AgentView } from '../src/renderer/components/AgentView.js';

/**
 * THE AGENT VIEW STAYS USABLE AT 1280 PX WITH THE CHAT AND THE PLAN OPEN (Tynn #1223). The window's 1280 less the app's
 * sidebar (208) and the chat (520) is 552 px of view: 1440 gives 712, 1920 gives 1192.
 */
const AT_1280 = 552, AT_1440 = 712, AT_1920 = 1192;

describe('who gives way', () => {
    const at = (view: number | null, over: { turns?: boolean; plan?: boolean; strip?: number } = {}) => agentColumns({ view, turns: true, plan: true, strip: 0, ...over });
    /** What the work gets, with the plan at the width it was designed at. */
    const work = (view: number) => { const c = at(view); return view - (c.turns === 'full' ? 216 : INDEX_NUMBERS_WIDTH) - Math.min(260, c.planRoom ?? 260); };

    it('at 1280 the turns are their numbers and the plan is at its floor: the work has 304 px, not 76', () => {
        expect(at(AT_1280)).toEqual({ turns: 'numbers', planRoom: PLAN_WIDTH_MIN });
        expect(work(AT_1280)).toBe(304);
    });

    it('at 1280 with the room of the page’s scroll bar (10) and the closed right column’s strip (32) taken, the work still has 260 px', () => {
        const view = AT_1280 - 10, c = at(view, { strip: 32 });
        expect(view - 32 - INDEX_NUMBERS_WIDTH - c.planRoom!).toBeGreaterThanOrEqual(260);
    });

    it('at 1440 the numbers alone are enough: the plan keeps its width and the work has at least its 400 px', () => {
        expect(at(AT_1440)).toEqual({ turns: 'numbers', planRoom: 264 });
        expect(work(AT_1440)).toBe(WORK_KEEP + 4);
    });

    it('at 1920 nothing gives way', () => {
        expect(at(AT_1920).turns).toBe('full');
        expect(work(AT_1920)).toBe(716);
    });

    it('with the plan closed the turns are whole as soon as the work keeps its room beside them', () => {
        expect(at(616, { plan: false }).turns).toBe('full');
        expect(at(615, { plan: false }).turns).toBe('numbers');
    });

    it('a view too narrow for the plan does not count it, and the closed right column’s strip is counted', () => {
        expect(at(519, { strip: 0 }).planRoom).toBe(PLAN_WIDTH_MIN);
        expect(at(876).turns).toBe('full');
        expect(at(876, { strip: 32 }).turns).toBe('numbers');
    });

    it('unmeasured, nothing gives way', () => {
        expect(at(null)).toEqual({ turns: 'full', planRoom: null });
        expect(at(0)).toEqual({ turns: 'full', planRoom: null });
    });
});

describe('on screen', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    const memory = (initial: Record<string, string> = {}) => {
        const data = new Map(Object.entries(initial));
        return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v); } };
    };
    const agent = { id: 'a1', name: 'sable', provider: 'claude', fidelity: 'declared' as const, cwd: '/w/docs', instructions: null };
    const session = { running: true, turnState: 'working', startedAt: 1, pendingApproval: null, failure: null, contextUsed: null, contextSize: null, lastDelivery: null, collaborators: null, commsAgeSeconds: null, plan: null } as unknown as LiveSession;
    const t = (id: string, event: StreamEvent): TimedEvent => ({ id, event, at: 1_000 });
    const rows: TimedEvent[] = [t('a1:0', { kind: 'turn', n: 1, by: 'you' }), t('a1:1', { kind: 'turn', n: 2, by: 'you' })];
    const draw = (width: number, over: { index?: ReturnType<typeof memory>; plan?: ReturnType<typeof memory>; went?: string[] } = {}) => act(() => root.render(
        <AgentView agent={agent} session={session} rows={rows} tab="stream" lanes={null} at={null} selectedId={null} turns={2} cost={null} onNavigate={(route) => { over.went?.push(route); }} onSelect={() => {}} now={() => 2_000}
            workspace={{ id: 'docs', name: 'docs', path: '/w/docs' }} planOpen width={width} indexStorage={over.index ?? memory()} planStorage={over.plan ?? memory()} />,
    ));
    const column = () => host.querySelector('[data-index-column]')?.getAttribute('data-index-column');
    const planWidth = () => (host.querySelector('[data-plan-column]') as HTMLElement | null)?.style.width;
    const press = (selector: string) => act(() => { (host.querySelector(selector) as HTMLElement).click(); });

    it('at 1280 with the plan open: the numbers, and a plan of 200 px', () => {
        draw(AT_1280);
        expect(column()).toBe('collapsed');
        expect(host.querySelectorAll('[data-index-number]')).toHaveLength(2);
        expect(planWidth()).toBe('200px');
    });

    it('with more room again, both are as the person left them, and nothing was written', () => {
        const index = memory(), plan = memory({ [PLAN_WIDTH_KEY]: '420' });
        draw(AT_1280, { index, plan });
        expect(planWidth()).toBe('200px');
        draw(AT_1920, { index, plan });
        expect(column()).toBe('');
        expect(planWidth()).toBe('420px');
        expect(index.data.size).toBe(0);
        expect(plan.data.get(PLAN_WIDTH_KEY)).toBe('420');
    });

    it('Expand in a narrow view opens the turns over the work, saves nothing, and a turn picked there closes them', () => {
        const index = memory(), went: string[] = [];
        draw(AT_1280, { index, went });
        press('[data-index-toggle="expand"]');
        expect(column()).toBe('');
        expect(host.querySelector('[data-index-over]')?.className).toContain('w-[48px]');
        expect(host.querySelector('[data-index-over] > [data-index-column]')?.className).toContain('absolute');
        press('[data-index-item="turn:1"]');
        expect(went).toEqual(['genie://agent/a1?tab=stream&at=a1:0']);
        expect(column()).toBe('collapsed');
        expect(index.data.size).toBe(0);
    });

    it('CONTROL: with room, Expand and Collapse are the person’s choice, and it is kept', () => {
        const index = memory({ [INDEX_COLLAPSED_KEY]: '1' });
        draw(AT_1920, { index });
        expect(column()).toBe('collapsed');
        press('[data-index-toggle="expand"]');
        expect(column()).toBe('');
        expect(host.querySelector('[data-index-over]')).toBeNull();
        expect(index.data.get(INDEX_COLLAPSED_KEY)).toBe('0');
    });

    it('a press on the narrowed plan’s edge does not save the narrowed width as the person’s', () => {
        const plan = memory({ [PLAN_WIDTH_KEY]: '420' });
        draw(AT_1280, { plan });
        const edge = host.querySelector('[data-plan-resize]')!;
        act(() => { edge.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, clientX: 300 })); });
        act(() => { window.dispatchEvent(new MouseEvent('pointerup', { clientX: 300 })); });
        act(() => { edge.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowLeft' })); });
        expect(plan.data.get(PLAN_WIDTH_KEY)).toBe('420');
        expect(planWidth()).toBe('200px');
    });
});
