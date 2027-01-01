import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { activityGridTemplate, fitActivityColumns } from '../src/core/activity.js';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { addCue, NO_CUES, type NewCue, type SoundCues } from '../src/core/sound-cues.js';
import { ActivityTab } from '../src/renderer/components/ActivityTab.js';
import { NameWithEnd } from '../src/renderer/components/NameWithEnd.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { SoundCuesContext } from '../src/renderer/sound-cues-context.js';
import { markupRoot } from './helpers/markup-root.js';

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

describe('a name that is too long for its room', () => {
    const root = (name: string) => markupRoot(renderToStaticMarkup(<NameWithEnd name={name} />));
    it('is cut in the middle: its end stays, and only what is before it gives way', () => {
        const parts = LONG.map((n) => { const r = root(n); return [r.querySelector('[data-name-start]')!, r.querySelector('[data-name-end]')!] as const; });
        expect(parts.map(([start, end]) => [start.textContent, end.textContent])).toEqual([['storefront-release', '-captain'], ['storefront-release', '-checker']]);
        for (const [start, end] of parts) { expect(start.className).toContain('truncate'); expect(end.className).toContain('shrink-0'); }
    });
    it('is read out and copied whole, once, and its tooltip is the whole name', () => {
        const r = root(LONG[0]);
        expect([...r.querySelectorAll('[aria-hidden="true"]')].map((e) => e.textContent).join('')).toBe(LONG[0]);
        expect(r.querySelector('.sr-only')?.textContent).toBe(LONG[0]);
        expect(r.querySelector(`[title="${LONG[0]}"]`)).not.toBeNull();
    });
    it('CONTROL: a short one is one piece', () => {
        const r = root('atlas');
        expect([r.querySelector('[data-name-end]'), r.querySelector('.sr-only'), r.textContent]).toEqual([null, null, 'atlas']);
    });
});

describe('the room for it', () => {
    it('the agent keeps its column only where that has 88 px for the name; under that it has a line of its own', () => {
        expect(fitActivityColumns({ width: 552, actions: true }).folded).toEqual(['workspace', 'context']);
        expect(fitActivityColumns({ width: 542, actions: true }).folded).toEqual(['workspace', 'context', 'agent']);
        expect(activityGridTemplate(['dot', 'when', 'agent', 'what', 'actions']).split(' ')[2]).toBe('minmax(124px,3fr)');
    });
    it('folded, the name shares its line with nobody, and the workspace and the context stand under it', () => {
        for (const width of [542, 382]) {
            const what = drawn(width).querySelector('[data-activity-row="r0"] [data-activity-col="what"]')!;
            const line = what.querySelector('[data-activity-agent-line]')!;
            expect(line.querySelector('[data-name-end]')?.textContent).toBe('-captain');
            expect(line.querySelector('[data-activity-workspace-name]')).toBeNull();
            expect(what.querySelector('[data-activity-secondary] [data-activity-workspace-name]')?.textContent).toBe('northwind-storefront');
            expect(what.querySelector('[data-activity-secondary]')?.textContent).toContain('The settings page saves on blur.');
        }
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
