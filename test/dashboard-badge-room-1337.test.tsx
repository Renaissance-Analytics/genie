import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import * as view from '../src/core/dashboard-view.js';
import type { WaitingBadge } from '../src/core/waiting.js';
import { DeckOnDashboard, type DeckOnDashboardProps } from './helpers/deck-on-dashboard.js';
import { markupRoot } from './helpers/markup-text.js';

/**
 * WHAT WAITS HAS ITS OWN ROOM ON THE ROW (Tynn #1337): "Waiting on you" and "1 approval" are wider than the Status column's
 * share on a narrow board, and the badge lay over the current target. Where they stand on a real screen, at 1024, 1280 and
 * 1440 px with the chat open and closed, is measured by `scripts/dashboard-badge-cdp.mjs`.
 */
const approval: WaitingBadge = { kind: 'approval', count: 1, label: '1 approval' };
const questions: WaitingBadge = { kind: 'question', count: 2, label: '2 questions' };
const DRAWN = ['agent', 'workspace', 'status', 'target', 'windows'] as const;
const names = ['wren', 'atlas'];
const waits = [{ word: 'Waiting on you', badges: [approval] }, { word: 'Stopped', badges: [] }];

describe('the columns that fit, with what waits', () => {
    it('a wide board: every column, and the badges in words', () => {
        expect(view.fitBoard(DRAWN, { width: 1_000, names, status: waits })).toEqual({ columns: DRAWN, short: false });
    });
    it('a narrower one: the badge shows its count before a column is given up for its word', () => {
        expect(view.fitBoard(DRAWN, { width: 552, names, status: waits })).toEqual({ columns: DRAWN, short: true });
    });
    it('and narrower still, columns go, for the Status column needs its room', () => {
        const fit = view.fitBoard(DRAWN, { width: 402, names, status: [{ word: 'Waiting on you', badges: [approval, questions] }] });
        expect(fit.short).toBe(true);
        expect(fit.columns).toContain('status');
        expect(fit.columns.length).toBeLessThan(view.fitColumns(DRAWN, { width: 402, names }).length);
    });
    it('CONTROL: where nothing waits the board is as it was, and an unmeasured one draws all', () => {
        const none = [{ word: 'Working', badges: [] }];
        for (const width of [1_000, 552, 402, 200]) expect(view.fitBoard(DRAWN, { width, names, status: none })).toEqual({ columns: view.fitColumns(DRAWN, { width, names }), short: false });
        expect(view.fitBoard(DRAWN, { width: null, names, status: waits })).toEqual({ columns: DRAWN, short: false });
    });
    it('the Status column is never narrower than what it must show whole', () => {
        expect(view.dashboardGridTemplate(DRAWN).split(/\s+(?![^(]*\))/)[2]).toBe('minmax(max-content,1fr)');
    });
});

describe('the row', () => {
    const asks: DeckItem = { id: 'approval:kai', source: 'agent-question', agentId: 'kai', agentName: 'kai', workspaceId: 'ws', title: 'npm test', blocking: true, priority: 'normal', at: 1, answer: { kind: 'inline', options: [{ id: 'allow', label: 'Allow', tone: 'ok' }] }, forwardedFrom: null };
    const draw = (boardWidth?: number) => markupRoot(renderToStaticMarkup(<DeckOnDashboard items={[asks]} signals={{ flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false } as DeckOnDashboardProps['signals']} answering={null} onAnswer={() => {}} onOpenItem={() => {}} boardWidth={boardWidth} />)).querySelector('[data-waiting-badge="approval"]')!;
    it('a badge that shows its count is still named, and says what it is on hover', () => {
        const badge = draw(250);
        expect([badge.textContent, badge.getAttribute('aria-label')]).toEqual(['1', '1 approval']);
        expect(badge.getAttribute('title')).toContain('1 approval');
    });
    it('and it is the same button, in the same colour', () => {
        const as = (badge: Element) => [badge.className, badge.getAttribute('aria-expanded'), badge.tagName];
        expect(as(draw(250))).toEqual(as(draw(1_200)));
        expect(draw(250).className).toContain('text-[var(--warning-text)]');
    });
    it('what opens under it is as wide as the board, and says nothing of how wide the columns are', () => {
        const opened = markupRoot(renderToStaticMarkup(<DeckOnDashboard items={[asks]} signals={{ flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false } as DeckOnDashboardProps['signals']} answering={null} onAnswer={() => {}} onOpenItem={() => {}} boardWidth={250} />)).querySelector('[data-waiting-items="kai"]')!;
        expect(opened.querySelector('[data-approval]')).not.toBeNull();
        expect([...opened.classList]).toEqual(expect.arrayContaining(['col-span-full', 'contain-inline-size']));
    });
    it('CONTROL: with room it is in words', () => {
        expect(draw(1_200).textContent).toBe('1 approval');
        expect(draw().textContent).toBe('1 approval');
    });
});
