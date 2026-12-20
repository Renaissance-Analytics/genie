// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import type { DeckItem, SignalState } from '../src/core/deck.js';
import { OS_WORKSPACE } from '../src/core/os-agent.js';
import { addCue, NO_CUES, type NewCue, type SoundCues } from '../src/core/sound-cues.js';
import { Dashboard, type DashboardWaiting } from '../src/renderer/components/Dashboard.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { SoundCuesContext, type SoundCuesView } from '../src/renderer/sound-cues-context.js';
import { markupRoot } from './helpers/markup-text.js';

/**
 * THE ACTIVITY TAB, DRAWN AT THE DASHBOARD'S NARROWEST (Tynn Slice #1141, issue #828). In the #2282 Windows picture
 * (1280 px window, Genie's chat open: a ~552 px board) "What happened" and "Context" were cut to a few letters, and
 * Genie's own Deck rows said `__gen…` for their workspace. Here: the same board at 552 px folds Workspace and Context
 * into a second line under the event, the event keeps its words, and no internal id is anywhere a person can read it
 * (text, tooltip or accessible name). Wide, the table is mockup A as it was. Fixtures name no person.
 */
registerAppIcons();

const NOW = new Date(2026, 11, 19, 9, 42).getTime();
const at = (minutesAgo: number) => NOW - minutesAgo * 60_000;
const row = (over: Partial<AgentRow>): AgentRow => ({ id: 'a1', name: 'atlas', provider: 'claude', workspaceId: 'orbitapi', fidelity: 'declared', state: 'waiting', duration: '1m', ask: null, reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: 0, commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over } as AgentRow);
const ROWS: AgentRow[] = [row({}), row({ id: 'g0', name: 'Genie', workspaceId: OS_WORKSPACE, state: 'idle' })];
const WORKSPACES = [{ id: 'orbitapi', path: '/w/orbit-api', name: 'orbit-api', color: '#60a5fa' }];
const NAMES = { agents: { a1: 'atlas', g0: 'Genie' }, workspaces: { orbitapi: 'orbit-api' } };

/** Genie's own ask, as the #2282 run raised it: a Deck item in Genie's own workspace. */
const OPEN_SITE: DeckItem = { id: 'genie:open-site:storefront', source: 'genie', agentId: 'g0', agentName: 'Genie', workspaceId: OS_WORKSPACE, title: 'Open storefront.gen in your browser', blocking: false, priority: 'normal', at: at(1), answer: { kind: 'inline', options: [{ id: 'open', label: 'Open', tone: 'neutral' }] }, forwardedFrom: null, notice: 'action' } as DeckItem;
const EVENTS: NewCue[] = [
    { id: 'g1', kind: 'genieneeds', workspaceId: OS_WORKSPACE, agentId: 'g0', who: 'Genie', detail: OPEN_SITE.title, deckId: OPEN_SITE.id, at: at(1) },
    { id: 'r1', kind: 'replied', workspaceId: 'orbitapi', agentId: 'a1', who: 'atlas', detail: 'Replied', context: 'Done: the settings page now saves on blur. 14 tests added, all green.', at: at(3) },
    { id: 'c1', kind: 'ghci', workspaceId: 'orbitapi', agentId: null, who: null, detail: 'CI failed: orbit-api main', at: at(60) },
];
const cuesOf = (list: readonly NewCue[]): SoundCues => [...list].sort((a, b) => a.at - b.at).reduce<SoundCues>((s, c) => addCue(s, c), NO_CUES);
const SIGNALS = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false } as SignalState;
const waiting: DashboardWaiting = { items: [OPEN_SITE], signals: SIGNALS, answering: null, onAnswer: () => {}, onOpenItem: () => {}, now: NOW };

const within = (el: ReactElement, view: Partial<SoundCuesView> = {}) => <SoundCuesContext.Provider value={{ cues: cuesOf(EVENTS), osAgentId: 'g0', names: NAMES, ...view }}>{el}</SoundCuesContext.Provider>;
const tab = (boardWidth?: number) => markupRoot(renderToStaticMarkup(within(
    <Dashboard rows={ROWS.slice(0, 1)} genie={ROWS[1]} workspaces={WORKSPACES} onOpenAgent={() => {}} onAddAgent={() => {}} waiting={waiting} activityNow={NOW} initialTab="activity" {...(boardWidth === undefined ? {} : { boardWidth })} />,
)));
const text = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
const headers = (root: Element) => [...root.querySelectorAll('[data-activity] [role="columnheader"]')].map((h) => h.getAttribute('data-activity-col'));
/** Everything a person can read: the text, and every tooltip and accessible name. */
const readable = (root: Element) => [text(root), ...[...root.querySelectorAll('[title],[aria-label]')].flatMap((el) => [el.getAttribute('title') ?? '', el.getAttribute('aria-label') ?? ''])].join('\n');

describe('Genie\'s Deck rows say "Genie", never its internal workspace id', () => {
    for (const width of [552, 1180]) {
        it(`at ${width} px: no "__gen" in any text, tooltip or accessible name of the tab; Genie's row says Genie where its workspace goes`, () => {
            const root = tab(width);
            const genie = root.querySelector('[data-activity-row="g1"]');
            expect(genie).not.toBeNull();
            expect(readable(root.querySelector('[data-activity]')!)).not.toContain('__gen');
            // Wide, its Workspace cell says Genie; narrow, the second line leaves out what the Agent cell already says (below).
            if (width === 1180) expect(text(genie!.querySelector('[data-activity-workspace-name]'))).toBe('Genie');
        });
    }
});

describe('at ~552 px (a 1280 px window with the chat open) the table stays readable', () => {
    const root = tab(552);

    it('Workspace and Context are not columns; the event, the agent, the time and the actions are', () => {
        expect(headers(root)).toEqual(['dot', 'when', 'agent', 'what', 'actions']);
        // Each row draws only those cells: a cell for a folded column would take a track it does not have.
        const cells = [...root.querySelectorAll('[data-activity-row="r1"] > [data-activity-col]')].map((c) => c.getAttribute('data-activity-col'));
        expect(cells).toEqual(['dot', 'when', 'agent', 'what', 'actions']);
    });

    it('what they said folds into a second line under the event text: the context and the workspace, the badge with them', () => {
        const reply = root.querySelector('[data-activity-row="r1"] [data-activity-col="what"]');
        expect(text(reply?.querySelector('[data-activity-event]'))).toBe('Replied');
        const second = reply?.querySelector('[data-activity-secondary]');
        expect(text(second)).toContain('Done: the settings page now saves on blur.');
        expect(text(second?.querySelector('[data-activity-workspace-name]'))).toBe('orbit-api');
        const genie = root.querySelector('[data-activity-row="g1"] [data-activity-secondary]');
        expect(genie?.querySelector('[data-activity-badge]')).not.toBeNull();
    });

    it('the second line does not repeat the agent: Genie\'s own row says "Genie" once, then what it asks', () => {
        const genie = root.querySelector('[data-activity-row="g1"]');
        expect(text(genie?.querySelector('[data-activity-col="agent"]'))).toBe('Genie');
        const second = genie?.querySelector('[data-activity-secondary]');
        expect(second?.querySelector('[data-activity-workspace-name]')).toBeNull();
        expect(text(second)).toContain('Open storefront.gen in your browser');
        // CONTROL: a row whose agent is not its workspace keeps the workspace on its second line.
        expect(text(root.querySelector('[data-activity-row="r1"] [data-activity-secondary] [data-activity-workspace-name]'))).toBe('orbit-api');
    });

    it('the grid gives the event text a floor, so it is never cut to a few letters', () => {
        const grid = root.querySelector('[data-activity] [role="table"]');
        const template = (/grid-template-columns:\s*([^;]+)/.exec(grid?.getAttribute('style') ?? '')?.[1] ?? '').trim();
        expect(template.split(' ')).toHaveLength(5);
        expect(template).toMatch(/minmax\(1[4-9]\dpx,/);
    });
});

describe('wide (1180 px, the chat closed): mockup A as it was', () => {
    const root = tab(1180);
    it('every column, one line per row, nothing folded', () => {
        expect(headers(root)).toEqual(['dot', 'when', 'agent', 'workspace', 'what', 'context', 'actions']);
        expect(root.querySelector('[data-activity-secondary]')).toBeNull();
        expect(text(root.querySelector('[data-activity-row="r1"] [data-activity-col="workspace"]'))).toBe('orbit-api');
        expect(text(root.querySelector('[data-activity-row="r1"] [data-activity-col="context"]'))).toContain('Done: the settings page');
    });

    it('CONTROL: not measured (no width given) is the same full table', () => {
        expect(headers(tab())).toEqual(['dot', 'when', 'agent', 'workspace', 'what', 'context', 'actions']);
    });
});
