import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseBoard, parseDetail, type BoardView, type TynnBoardState } from '../src/core/tynn-board.js';
import { TynnBoardPanel } from '../src/renderer/components/TynnBoardPanel.js';
import { ADA, boardJson, card, sliceJson } from './tynn-board-fixture.js';
import { markupRoot, nodeText } from './helpers/markup-text.js';

/**
 * THE PULL BOARD'S LAYOUT (Tynn Slice #1126, issue #810). The owner, on Tynn's board of a release with four Proposed
 * Slices and nothing else: "this looks dumb. you can do better." Genie's board had the same habits: Proposed a loose
 * toggle above the lanes, every card repeating the state of the column it sits in.
 *
 * Now: Proposed is the first column (open while it is all the board has; else a slim rail before the lanes that opens in
 * place); each column's header is sticky; a card keeps its natural height, carries no state chip, clamps its title to
 * two lines; the open Slice's card is marked.
 */
const noop = () => {};
const render = (state: TynnBoardState) => renderToStaticMarkup(<TynnBoardPanel state={state} onScope={noop} onAction={noop} />);
const ready = (view: BoardView, more: Partial<Extract<TynnBoardState, { state: 'ready' }>> = {}): TynnBoardState => ({ state: 'ready', view, ...more });
const FLOW = ['ready', 'running', 'awaiting_review', 'blocked', 'accepted'];

/** The opening tag of the element carrying `marker`. */
function tagAt(html: string, marker: string): string {
    const at = html.indexOf(marker);
    expect(at, `${marker} is drawn`).toBeGreaterThan(-1);
    return html.slice(html.lastIndexOf('<', at), html.indexOf('>', at) + 1);
}
const classOf = (tag: string) => (/class="([^"]*)"/.exec(tag)?.[1] ?? '').split(/\s+/);
function columnOf(html: string, key: string): string {
    const at = html.indexOf(`data-tynn-column="${key}"`);
    expect(at, `column ${key}`).toBeGreaterThan(-1);
    const next = html.indexOf('data-tynn-column="', at + 1);
    return html.slice(at, next === -1 ? undefined : next);
}
const cardsIn = (html: string) => [...html.matchAll(/data-tynn-card="([^"]+)"/g)].map((m) => m[1]);

// The owner's case: four Proposed Slices, nothing else.
const OWNERS = parseBoard(boardJson([
    card('p11', 'proposed', { title: 'Go Live Streaming' }), card('p12', 'proposed', { title: 'Watch Live Streams' }),
    card('p13', 'proposed', { title: 'Virtual Gift Shop' }), card('p14', 'proposed', { title: 'Creator Earnings & Payouts' }),
]))!;
const MIXED = parseBoard(boardJson([
    card('p1', 'proposed'),
    card('r1', 'ready'),
    card('u1', 'running', { holder: ADA, age_hours: 5 }),
    card('w1', 'awaiting_review', { evidence: { pr: 'https://gh/pr/1', merged: false, gate: true, review: false }, pr_url: 'https://gh/pr/1' }),
]))!;

describe('Proposed is a column, not a loose toggle above the board', () => {
    it('the owner\'s case: Proposed is the first lane, open, its four cards in it; the old section above the lanes is gone', () => {
        const html = render(ready(OWNERS));
        const lanes = html.slice(html.indexOf('data-tynn-lanes'));
        expect([...lanes.matchAll(/data-tynn-column="([^"]+)"/g)].map((m) => m[1])).toEqual(['proposed', ...FLOW]);
        expect(cardsIn(columnOf(html, 'proposed'))).toEqual(['p11', 'p12', 'p13', 'p14']);
        expect(columnOf(html, 'proposed')).toMatch(/data-tynn-proposed-toggle=""[^>]*aria-expanded="true"/);
        expect(columnOf(html, 'proposed')).toMatch(/data-tynn-column-count="4"/);
        expect(html).not.toMatch(/data-tynn-proposed=""/);
    });

    it('with work in the flow: a slim rail just before the lanes, its count showing, its cards not drawn until opened', () => {
        const html = render(ready(MIXED));
        const rail = columnOf(html, 'proposed');
        expect(html.indexOf('data-tynn-column="proposed"')).toBeLessThan(html.indexOf('data-tynn-lanes'));
        expect(rail).toMatch(/data-tynn-proposed-toggle=""[^>]*aria-expanded="false"/);
        expect(rail).toMatch(/data-tynn-column-count="1"/);
        expect(cardsIn(rail)).toEqual([]);
        const lanes = html.slice(html.indexOf('data-tynn-lanes'));
        expect([...lanes.matchAll(/data-tynn-column="([^"]+)"/g)].map((m) => m[1])).toEqual(FLOW);
    });
});

describe('the columns', () => {
    it('each column\'s header stands over its cards, which scroll under it (Tynn #1810), with its icon, its name and its count', () => {
        const html = render(ready(MIXED));
        for (const key of FLOW) {
            const head = tagAt(columnOf(html, key), '<h3');
            expect(classOf(head), `${key}: ${head}`).toContain('shrink-0');
            expect(classOf(tagAt(columnOf(html, key), 'data-tynn-column-cards'))).toContain('overflow-y-auto');
            expect(columnOf(html, key).indexOf('<h3')).toBeLessThan(columnOf(html, key).indexOf('data-tynn-column-cards'));
            expect(columnOf(html, key)).toMatch(new RegExp(`data-tynn-column-glyph="${key}"`));
        }
    });

    it('cards stack from the top at their natural height: nothing stretches them', () => {
        const html = render(ready(OWNERS));
        for (const id of ['p11', 'p12', 'p13', 'p14']) {
            const cls = classOf(tagAt(html, `data-tynn-card="${id}"`));
            for (const stretch of ['h-full', 'flex-1', 'grow', 'self-stretch', 'min-h-full']) expect(cls, `${id} ${stretch}`).not.toContain(stretch);
        }
        expect(classOf(tagAt(html, 'data-tynn-column-cards'))).toContain('justify-start');
    });
});

describe('a card', () => {
    it('carries no chip repeating the state of the column it is in', () => {
        const html = render(ready(MIXED));
        expect(html).not.toMatch(/data-tynn-state-label=/);
        for (const [key, id, label] of [['ready', 'r1', 'Ready'], ['running', 'u1', 'Running'], ['awaiting_review', 'w1', 'Awaiting review']] as const) {
            const el = markupRoot(columnOf(html, key).slice(columnOf(html, key).indexOf(`<`))).querySelector(`[data-tynn-card="${id}"]`);
            expect(el, id).not.toBeNull();
            const body = nodeText(el!, ' ');
            expect(body, id).not.toMatch(new RegExp(`\\b${label}\\b`));
        }
    });

    it('its release chip is a visible pill, so its padding reads as the pill and not as a stray indent (outline, not a soft fill that vanishes on the dark card)', () => {
        const html = render(ready(MIXED));
        const badge = classOf(tagAt(html.slice(html.indexOf('data-tynn-card="u1"')), 'data-react-fancy-badge'));
        expect(badge).toContain('border');
        expect(badge.filter((c) => /^(?:dark:)?bg-/.test(c))).toEqual([]);
    });

    it('its title clamped to two lines', () => {
        const html = render(ready(MIXED));
        expect(classOf(tagAt(html, 'data-tynn-card-title="r1"'))).toContain('line-clamp-2');
    });

    it('the open Slice\'s card is marked', () => {
        const detail = parseDetail(sliceJson('u1'))!;
        const html = render(ready(MIXED, { detail }));
        expect(tagAt(html, 'data-tynn-card="u1"')).toMatch(/aria-current="true"/);
        expect(tagAt(html, 'data-tynn-card="r1"')).not.toMatch(/aria-current/);
    });
});
