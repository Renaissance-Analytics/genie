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
    it('the agent keeps its column only where that has 88 px for the name; under that it has a line of its own', () => {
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
            const what = drawn(width).querySelector('[data-activity-row="r0"] [data-activity-col="what"]')!;
            const line = what.querySelector('[data-activity-agent-line]')!;
            expect(line.querySelector('[data-name-end]')?.textContent).toBe('-captain');
            expect(line.querySelector('[data-activity-workspace-name]')).toBeNull();
            expect(what.querySelector('[data-activity-secondary] [data-activity-workspace-name]')?.textContent).toBe('northwind-storefront');
            expect(what.querySelector('[data-activity-secondary]')?.textContent).toContain('The settings page saves on blur.');
        }
    });
    it('a workspace gives way to the context only where both stand on one line: alone it has the whole line', () => {
        const place = (width: number) => drawn(width).querySelector('[data-activity-row="r0"] [data-activity-secondary] [data-activity-workspace-name]')!.parentElement!.className;
        expect(fitActivityColumns({ width: 702, actions: true }).folded).toEqual(['workspace']); expect(place(702)).not.toContain('max-w-');
        expect(place(471)).toContain('max-w-[40%]');
    });
    it('CONTROL: with the agent in its column there is no such line', () => {
        const root = drawn(702);
        expect(root.querySelector('[data-activity-agent-line]')).toBeNull();
        expect(root.querySelector('[data-activity-row="r0"] [data-activity-col="agent"] [data-name-end]')?.textContent).toBe('-captain');
    });
    it('at 480 px the table is no wider than the board: its four columns fit 382 px with an Answer on it', () => {
        const what = Number(/^minmax.(\d+)px/.exec(activityGridTemplate(['dot', 'when', 'what', 'actions']).split(' ')[2]!)?.[1]);
        expect(28 + 40 + what + 132 + 3 * 12 + 20).toBeLessThanOrEqual(382);
    });
});
