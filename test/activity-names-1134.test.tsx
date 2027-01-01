import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { activityGridTemplate, fitActivityColumns } from '../src/core/activity.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { addCue, NO_CUES, type NewCue, type SoundCues } from '../src/core/sound-cues.js';
import { ActivityTab } from '../src/renderer/components/ActivityTab.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { SoundCuesContext } from '../src/renderer/sound-cues-context.js';
import { markupRoot } from './helpers/markup-text.js';

/**
 * TWO AGENTS ARE TOLD APART BY THEIR NAMES (Tynn #1134). On a real day the agents of one piece of work begin alike:
 * "storefront-release-captain", "-checker", "-notes" all stood there as "storef…" at 1440 with the chat open, and as "st…" at 480.
 */
registerAppIcons();
const NOW = new Date(2026, 11, 19, 9, 42).getTime();
const LONG = ['storefront-release-captain', 'storefront-release-checker'] as const;
const EVENTS: NewCue[] = LONG.map((name, i) => ({ id: `r${i}`, kind: 'replied', workspaceId: 'w1', agentId: `a${i}`, who: name, detail: 'Replied', context: 'The settings page saves on blur.', at: NOW - (i + 1) * 60_000 }));
const NAMES = { agents: { a0: LONG[0], a1: LONG[1] }, workspaces: { w1: 'northwind-storefront' } };
const cues = [...EVENTS].reverse().reduce<SoundCues>((s, c) => addCue(s, c), NO_CUES);
const drawn = (width: number) => markupRoot(renderToStaticMarkup(
    <SoundCuesContext.Provider value={{ cues, osAgentId: 'g0', names: NAMES }}><ActivityTab rows={[] as AgentRow[]} now={NOW} width={width} /></SoundCuesContext.Provider>,
));

describe('the room for it', () => {
    it('the agent keeps its column only where the longest name stands in it whole; under that it has a line of its own, before the context gives its column up', () => {
        // 26 letters. With the chat open at 1440 (702 px), at 1280 (542 px), and at 480 (382 px).
        const long = (width: number) => fitActivityColumns({ width, actions: true, longest: 26 }).folded;
        expect(long(1190)).toEqual([]);
        expect(long(702)).toEqual(['workspace', 'agent']);
        expect(long(542)).toEqual(['workspace', 'agent', 'context']);
        expect(long(382)).toEqual(['workspace', 'agent', 'context']);
        // Its column is never narrower than that name, and its own line has the room for it beside the context.
        expect(activityGridTemplate(['dot', 'when', 'agent', 'workspace', 'what', 'context', 'actions'], true, 26).split(' ')[2]).toBe('minmax(224px,3fr)');
        expect(activityGridTemplate(['dot', 'when', 'what', 'context', 'actions'], true, 26).split(' ')[2]).toBe('minmax(200px,5fr)');
        // One name without an end does not take the columns from all the others.
        expect(fitActivityColumns({ width: 1190, actions: true, longest: 200 }).folded).toEqual([]);
    });
    it('short names keep the columns as they were: the agent is the last to give its column up', () => {
        expect(fitActivityColumns({ width: 552, actions: true }).folded).toEqual(['workspace', 'context']);
        expect(fitActivityColumns({ width: 542, actions: true }).folded).toEqual(['workspace', 'context', 'agent']);
        expect(activityGridTemplate(['dot', 'when', 'agent', 'what', 'actions']).split(' ')[2]).toBe('minmax(124px,3fr)');
        // With the chat open at 1440 (702 px) the workspace has folded, and the name shares with the context as its equal.
        expect(activityGridTemplate(['dot', 'when', 'agent', 'what', 'context', 'actions']).split(' ').slice(2, 5)).toEqual(['minmax(124px,5fr)', 'minmax(150px,4fr)', 'minmax(100px,5fr)']);
        // With an Answer on the list its column is as wide whether a row that has one is shown or not.
        expect(activityGridTemplate(['dot', 'when', 'what', 'actions'], true).split(' ')[3]).toBe('minmax(152px,auto)');
    });
    it('a row with nothing to press has its context up to its two icons; one with a press keeps to its column', () => {
        const root = drawn(702), cell = (col: string) => root.querySelector(`[data-activity-row="r0"] [data-activity-col="${col}"]`)!.className;
        expect(cell('context')).toContain('[grid-column:-3/-1]'); expect(cell('actions')).toContain('[grid-column:-2/-1]');
    });
    it('folded, the name shares its line with nobody, and the workspace and the context stand under it', () => {
        // Without an Answer on the board the agent keeps its column down to 472 px.
        for (const width of [471, 382]) {
            const row = drawn(width).querySelector('[data-activity-row="r0"]')!, what = row.querySelector('[data-activity-col="what"]')!;
            const line = what.querySelector('[data-activity-agent-line]')!;
            // Whole, over two lines if need be: nothing of it is left out.
            expect(line.querySelector('[data-activity-name]')?.textContent).toBe(LONG[0]); expect(line.querySelector('[data-name-end]')).toBeNull();
            // With nothing to press its line goes on to the two icons.
            expect(what.className).toContain('[grid-column:-3/-1]');
            expect(line.querySelector('[data-activity-workspace-name]')).toBeNull();
            expect(what.querySelector('[data-activity-secondary] [data-activity-workspace-name]')?.textContent).toBe('northwind-storefront');
            expect(what.querySelector('[data-activity-secondary]')?.textContent).toContain('The settings page saves on blur.');
        }
    });
    it('a workspace gives way to the context only where both stand on one line: alone it has the whole line', () => {
        const place = (width: number) => drawn(width).querySelector('[data-activity-row="r0"] [data-activity-secondary] [data-activity-workspace-name]')!.parentElement!.className;
        expect(fitActivityColumns({ width: 702, actions: true, longest: 26 }).folded).toEqual(['workspace', 'agent']); expect(place(702)).not.toContain('max-w-');
        expect(place(471)).toContain('max-w-[40%]');
    });
    it('CONTROL: with the agent in its column there is no such line', () => {
        const root = drawn(1190);
        expect(root.querySelector('[data-activity-agent-line]')).toBeNull();
        expect(root.querySelector('[data-activity-row="r0"] [data-activity-col="agent"] [data-name-end]')?.textContent).toBe('-captain');
    });
    it('at 480 px the table is no wider than the board: its four columns fit 382 px with an Answer on it', () => {
        const what = Number(/^minmax.(\d+)px/.exec(activityGridTemplate(['dot', 'when', 'what', 'actions']).split(' ')[2]!)?.[1]);
        // Less the 10 px the list keeps for its scrollbar: it never scrolls sideways.
        expect(28 + 40 + what + 132 + 3 * 12 + 20).toBeLessThanOrEqual(382 - 10);
    });
});
