import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseBoard, parseDetail, type BoardScope, type BoardView, type TynnBoardState } from '../src/core/tynn-board.js';
import { parseRoute } from '../src/core/route.js';
import { tabStrip } from '../src/core/workspace-tabs.js';
import { TynnBoardPanel } from '../src/renderer/components/TynnBoardPanel.js';
import { WorkspaceTabs } from '../src/renderer/components/WorkspaceTabs.js';
import { ADA, BOT, boardJson, card, HOTFIX, repoBoardJson, repoBoardWithLimit, shotCards, sliceJson } from './tynn-board-fixture.js';
import { markupText } from './helpers/markup-text.js';

/**
 * THE TYNN TAB'S PULL BOARD (workspace-ux 0.15.0, PM GC-1 Tynn #1099): five columns with their counts, proposed
 * a rail before them (a lane while it is all the board has, Tynn #1126), the WIP counter against the limit, each card's number, title (no state chip: its column says it), its release chip
 * (a hotfix in its colour, said in words), who holds it and how long it has run; lenses; Pull next; the verbs a card's
 * state has an edge for, as buttons. Nothing is dragged: a card moves only by its verbs. Titles are Tynn's text, drawn as
 * text, never as markup.
 */
const noop = () => {};
const render = (state: TynnBoardState, extra: { scope?: BoardScope; live?: 'live' } = {}) =>
    renderToStaticMarkup(<TynnBoardPanel state={state} onScope={noop} onAction={noop} {...extra} />);
const ready = (view: BoardView, more: Partial<Extract<TynnBoardState, { state: 'ready' }>> = {}): TynnBoardState => ({ state: 'ready', view, ...more });

/** The markup of one element, by an attribute's value, to the next element with that attribute or the end. */
function part(html: string, attr: string, value: string): string {
    const at = html.indexOf(`${attr}="${value}"`);
    expect(at, `${attr}=${value} is drawn`).toBeGreaterThan(-1);
    const next = html.indexOf(`${attr}="`, at + 1);
    return html.slice(at, next === -1 ? undefined : next);
}
const columnOf = (html: string, key: string) => part(html, 'data-tynn-column', key);
const cardOf = (html: string, id: string) => part(html, 'data-tynn-card', id);

const VIEW = parseBoard(boardJson([
    card('p1', 'proposed'), card('p2', 'proposed'),
    card('r1', 'ready', { title: 'Ship <the> board' }),
    card('u1', 'running', { holder: ADA, age_hours: 30, attempts: 2 }),
    card('h1', 'running', { release: HOTFIX, hotfix: true, holder: BOT, age_hours: 3 }),
    card('w1', 'awaiting_review', { evidence: { pr: 'https://gh/pr/1', merged: true, gate: true, review: false }, pr_url: 'https://gh/pr/1' }),
    card('b1', 'blocked', { blocked_reason: 'Waiting on the API' }),
]))!;

describe('the tab', () => {
    it('is in the strip only for a linked workspace, before + and Settings, and routes to its own view', () => {
        expect(tabStrip({ tabs: [] }, [], { tynn: true }).map((t) => t.kind)).toEqual(['dashboard', 'files', 'artboard', 'tynn', 'deployment', 'compliance', 'add', 'settings']);
        expect(tabStrip({ tabs: [] }, [], {}).map((t) => t.kind)).not.toContain('tynn');
        expect(parseRoute('genie://workspace/w1?view=tynn')).toMatchObject({ surface: 'workspace', view: 'tynn' });
    });

    it('shows Tynn\'s logo, named for a screen reader, not the word', () => {
        const html = renderToStaticMarkup(<WorkspaceTabs designed={{ tabs: [] }} agents={[]} current={{ kind: 'view', view: 'home' }} canDesign={false} hasSettings={false} tynn onView={noop} onAdd={noop} onOpenAgent={noop} />);
        expect(html).toMatch(/data-workspace-tab="tynn"/);
        expect(html).toMatch(/aria-label="Tynn"/);
        expect(html).toMatch(/data-tynn-logo/);
    });
});

describe('the columns', () => {
    const html = render(ready(VIEW));

    it('draws the five columns in order after Proposed (Tynn #1126), each heading its label and count; no drag surface', () => {
        const order = [...html.matchAll(/data-tynn-column="([^"]+)"/g)].map((m) => m[1]);
        expect(order).toEqual(['proposed', 'ready', 'running', 'awaiting_review', 'blocked', 'accepted']);
        expect(columnOf(html, 'running')).toMatch(/<h3[^>]*>.*Running.*data-tynn-column-count="2"[^>]*>2</s);
        expect(columnOf(html, 'ready')).toMatch(/data-tynn-column-count="1"/);
        expect(html).not.toMatch(/data-react-fancy-kanban|draggable="true"/);
    });

    it('a column with no cards says so', () => {
        expect(columnOf(html, 'accepted')).toMatch(/data-tynn-empty="accepted"[^>]*>No Slice was accepted in the last 14 days</);
    });

    it('a counted column says it counts toward WIP; one that does not, does not', () => {
        expect(columnOf(html, 'running')).toMatch(/data-tynn-counted=""/);
        expect(columnOf(html, 'ready')).not.toMatch(/data-tynn-counted=/);
    });

    it('proposed, with work in the flow, is a collapsed rail with its count: its cards are not drawn until it is opened', () => {
        expect(columnOf(html, 'proposed')).toMatch(/data-tynn-proposed-toggle=""[^>]*aria-expanded="false"[\s\S]*?data-tynn-column-count="2"[\s\S]*?>Proposed</);
        expect(html).not.toMatch(/data-tynn-card="p1"/);
    });
});

describe('the WIP meter: once, in the board header (review of shot 02)', () => {
    // The photographed board: running 2 (one a hotfix), awaiting review 1, blocked 1 → 3 count toward WIP.
    const shot = (limit: number | null) => parseBoard(repoBoardWithLimit(shotCards(), limit))!;
    const meters = (html: string) => [...html.matchAll(/data-tynn-wip-meter="/g)].length;

    it('counts what Tynn counts on the photographed board: 3 (the running hotfix does not count)', () => {
        expect(shot(4).wip?.count).toBe(3);
    });

    it('is drawn exactly once, beside the lenses, as "WIP 3/4"; no column repeats it', () => {
        const html = render(ready(shot(4)));
        expect(meters(html)).toBe(1);
        expect(html).toMatch(/aria-label="Lens"[\s\S]*?data-tynn-wip-meter="under"[^>]*>WIP 3\/4</);
        expect(html).not.toMatch(/data-tynn-wip-counter/);
        for (const key of ['ready', 'running', 'awaiting_review', 'blocked', 'accepted']) expect(columnOf(html, key)).not.toMatch(/\d+\/4</);
    });

    it('says which columns count, and that hotfix Slices do not', () => {
        const html = render(ready(shot(4)));
        expect(html).toMatch(/data-tynn-wip-meter="under"[^>]*title="Work in progress: 3 of 4\. Counts Running, Blocked and Awaiting review; hotfix Slices do not count\."/);
    });

    it('turns at the limit and again over it', () => {
        expect(render(ready(shot(3)))).toMatch(/data-tynn-wip-meter="at"[^>]*>WIP 3\/3</);
        expect(render(ready(shot(2)))).toMatch(/data-tynn-wip-meter="over"[^>]*>WIP 3\/2</);
    });

    it('no limit: no meter', () => {
        expect(meters(render(ready(shot(null))))).toBe(0);
        expect(meters(render(ready(VIEW)))).toBe(0);
    });
});

describe('every icon-only control is named (a screen reader says it; a pointer shows it)', () => {
    it('each button with no visible text, on the photographed board and on a claim-required one, has an aria-label and a title', () => {
        const claimRequired = parseBoard(repoBoardWithLimit(shotCards(), 4, { claims: { mode: 'required', policy: 'any', can_assign: true } }))!;
        for (const view of [parseBoard(repoBoardWithLimit(shotCards(), 4))!, claimRequired]) {
            const html = render(ready(view));
            const bare = [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].filter((m) => markupText(m[2]!).trim() === '');
            expect(bare.length).toBeGreaterThan(10);
            for (const [, attrs] of bare) {
                expect(attrs, attrs).toMatch(/aria-label="[^"]+"/);
                expect(attrs, attrs).toMatch(/title="[^"]+"/);
            }
            expect(bare.filter((m) => /data-tynn-verb=/.test(m[1]!)).length).toBeGreaterThan(5);
        }
    });
});

describe('a card', () => {
    const html = render(ready(VIEW));

    it('its number on its own line, cut short with its whole text as a tooltip; its title as text, never markup', () => {
        const r = cardOf(html, 'r1');
        expect(r).toMatch(/data-tynn-card-label="" title="#\d+"/);
        expect(r).toContain('Ship &lt;the&gt; board');
        expect(html).not.toContain('<the>');
    });

    it('no chip for its state: the column it sits in says it (Tynn #1126); the state rides on the card for tests and tools', () => {
        expect(cardOf(html, 'w1')).not.toMatch(/data-tynn-state-label=|>Awaiting review</);
        expect(cardOf(html, 'w1')).toMatch(/data-tynn-card-state="awaiting_review"/);
    });

    it('its release chip: a roadmap release in its colour; a hotfix in its colour, said in words', () => {
        // A Fancy Button holding a Fancy Badge in Tynn's colour token (no palette class in Genie's source: tokens-not-palette).
        expect(cardOf(html, 'u1')).toMatch(/data-tynn-release="roadmap" data-tynn-release-colour="blue"[^>]*>(?:<span[^>]*>)*0\.4\.0</);
        expect(cardOf(html, 'u1')).not.toMatch(/Hotfix/);
        expect(cardOf(html, 'h1')).toMatch(/data-tynn-release="hotfix" data-tynn-release-colour="red"/);
        expect(cardOf(html, 'h1')).toMatch(/Hotfix/);
    });

    it('who holds it: a person\'s initials, an agent\'s mark, the name on hover; and how long it has run', () => {
        expect(cardOf(html, 'u1')).toMatch(/data-tynn-claimant="u1" data-tynn-claimant-kind="user" title="Claimed by Ada Lovelace"[^>]*>AL</);
        expect(cardOf(html, 'h1')).toMatch(/data-tynn-claimant-kind="agent" title="Claimed by Builder Bot \(agent\)"/);
        expect(cardOf(html, 'u1')).toMatch(/data-tynn-age="30"[^>]*>1d 6h</);
        expect(cardOf(html, 'h1')).toMatch(/data-tynn-age="3"[^>]*>3h</);
        expect(cardOf(html, 'r1')).not.toMatch(/data-tynn-age=/);
    });

    it('a blocked card says why; a card awaiting review shows its evidence', () => {
        expect(cardOf(html, 'b1')).toContain('Waiting on the API');
        expect(cardOf(html, 'w1')).toMatch(/data-tynn-evidence="merged"[^>]*data-met="true"/);
        expect(cardOf(html, 'w1')).toMatch(/data-tynn-evidence="review"[^>]*data-met="false"/);
    });

    it('offers the verbs its state has an edge for, as buttons named for what they do; never accept or reject (GC-2)', () => {
        const verbs = (id: string) => [...cardOf(html, id).matchAll(/data-tynn-verb="([^"]+)"/g)].map((m) => m[1]);
        expect(verbs('u1')).toEqual(['slice.submit', 'slice.abandon', 'slice.fail', 'slice.block', 'slice.cancel']);
        expect(verbs('b1')).toEqual(['slice.unblock', 'slice.cancel']);
        expect(verbs('w1')).toEqual(['slice.block', 'slice.cancel']);
        expect(cardOf(html, 'u1')).toMatch(/data-tynn-verb="slice.submit"[^>]*aria-label="Submit for review"/);
        expect(html).not.toMatch(/slice\.accept|slice\.reject/);
    });

    it('a verb Tynn wants a reason for asks for it before it is sent', () => {
        expect(cardOf(html, 'u1')).toMatch(/data-tynn-verb="slice.block"[^>]*data-tynn-needs-reason=""/);
        expect(cardOf(html, 'u1')).not.toMatch(/data-tynn-verb="slice.submit"[^>]*data-tynn-needs-reason/);
    });

    it('a ready card\'s Run follows the claim mode: optional opens a choice; required is one "Claim and run"; off is a plain Run', () => {
        const withMode = (mode: string) => render(ready(parseBoard(boardJson([card('r1', 'ready')], { claims: { mode, policy: 'any', can_assign: false } }))!));
        expect(cardOf(withMode('optional'), 'r1')).toMatch(/data-tynn-start-choice="r1"[^>]*aria-haspopup="menu"|aria-haspopup="menu"[^>]*data-tynn-start-choice="r1"/);
        expect(cardOf(withMode('required'), 'r1')).toMatch(/data-tynn-verb="slice.claim-start"[^>]*aria-label="Claim and run"/);
        expect(cardOf(withMode('off'), 'r1')).toMatch(/data-tynn-verb="slice.run"[^>]*aria-label="Run"/);
    });

    it('Assign is offered only to a person who may manage the project', () => {
        expect(cardOf(html, 'u1')).toMatch(/data-tynn-assign="u1"/);
        const noAssign = render(ready(parseBoard(boardJson([card('u1', 'running')], { claims: { mode: 'optional', policy: 'any', can_assign: false } }))!));
        expect(noAssign).not.toMatch(/data-tynn-assign=/);
    });

    it('the holder can release a card Tynn says is theirs', () => {
        const mine = render(ready(parseBoard(boardJson([card('u1', 'running', { holder: ADA, claimed_by_me: true })]))!));
        expect(cardOf(mine, 'u1')).toMatch(/data-tynn-verb="slice.unclaim"/);
        expect(cardOf(html, 'u1')).not.toMatch(/slice\.unclaim/);
    });
});

describe('the board\'s controls', () => {
    it('the lenses: all, mine, needs attention, blocked — the one in force pressed', () => {
        const html = render(ready(VIEW), { scope: { lens: 'attention' } });
        expect([...html.matchAll(/data-tynn-lens="([^"]+)"/g)].map((m) => m[1])).toEqual(['all', 'mine', 'attention', 'blocked']);
        expect(html).toMatch(/data-tynn-lens="attention"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-tynn-lens="attention"/);
        expect(html).toMatch(/data-tynn-lens="all"[^>]*aria-pressed="false"|aria-pressed="false"[^>]*data-tynn-lens="all"/);
    });

    it('Pull next names the Slice it will run; with nothing to pull it says so', () => {
        const next = card('r2', 'ready', { title: 'Oldest ready' });
        const html = render(ready(parseBoard(repoBoardJson([next], { next }))!));
        expect(html).toMatch(/data-tynn-pull-next="r2"[^>]*>.*Pull next.*Oldest ready/s);
        const none = render(ready(parseBoard(repoBoardJson([]))!));
        expect(none).toMatch(/data-tynn-pull-none=""[^>]*>Nothing to pull</);
    });

    it('the whole project\'s board has no Pull next (it runs within one repository) and names itself; one repository\'s names it', () => {
        expect(render(ready(VIEW))).not.toMatch(/data-tynn-pull-/);
        expect(render(ready(VIEW))).toMatch(/data-tynn-repo="all"[^>]*>All repositories</);
        const one = render(ready(parseBoard(repoBoardJson([]))!));
        expect(one).toMatch(/data-tynn-repo="repo1"[^>]*>genie</);
        expect(one).toMatch(/data-tynn-repo-all=""/);
    });

    it('New proposes a Slice', () => {
        expect(render(ready(VIEW))).toMatch(/aria-label="Propose a Slice"[^>]*data-tynn-new="slice"/);
    });

    it('a release the board is narrowed to is named in the picker, and can be edited', () => {
        const field = (html: string) => /<input[^>]*role="combobox"[^>]*>/.exec(html)?.[0] ?? '', edit = (html: string) => /<button[^>]*data-tynn-release-edit=""[^>]*>/.exec(html)?.[0] ?? '';
        const one = render(ready(VIEW), { scope: { release: 'r1' } }), all = render(ready(VIEW));
        expect([field(all).includes('value="All releases"'), field(one).includes('value="All releases"')]).toEqual([true, false]);
        expect([/ disabled=""/.test(edit(all)), / disabled=""/.test(edit(one))]).toEqual([true, false]);
    });

    it('read-only: no verbs, no Pull next, no New, no Assign — the board is still read', () => {
        const next = card('r2', 'ready');
        const view = parseBoard(repoBoardJson([next, card('u1', 'running', { holder: ADA })], { next: null, pull_url: null, repository: { id: 'repo1', name: 'genie', rules_url: null } }))!;
        const html = render(ready(view));
        expect(html).toMatch(/data-tynn-read-only=""/);
        expect(html).toMatch(/data-tynn-card="u1"/);
        expect(html).not.toMatch(/data-tynn-verb=|data-tynn-pull-|data-tynn-new=|data-tynn-assign=/);
    });

    it('a refused verb shows Tynn\'s words', () => {
        // Tynn's words in their own span, so its rule (GC-2) can sit beside them; with no rule given, none is drawn.
        const html = render(ready(VIEW, { refused: 'genie is at its WIP limit (3 of 3).' }));
        expect(html).toMatch(/data-tynn-board-refused=""[^>]*><span>genie is at its WIP limit \(3 of 3\)\.<\/span><\/p>/);
        expect(html).not.toMatch(/data-tynn-board-refused-rule/);
    });

    it('nothing to show says why: loading, not linked, signed out, an error', () => {
        expect(render({ state: 'loading' })).toMatch(/data-tynn-board-state="loading"/);
        expect(render({ state: 'not-linked' })).toMatch(/This workspace has no Tynn project/);
        expect(render({ state: 'signed-out', reason: 'Sign in' })).toMatch(/data-tynn-board-state="signed-out"[^>]*>Sign in</);
        expect(render({ state: 'error', reason: 'Boom' })).toMatch(/Boom/);
    });
});

describe('a card\'s detail: its Slice, in the Slice evidence panel (GC-2; its review, evidence and forms: tynn-slice-panel-gc2)', () => {
    it('its number, title as text, state, description, criteria and tasks, and a Close', () => {
        const detail = parseDetail(sliceJson('s1', { acceptance_criteria: ['It pulls'] }))!;
        const html = render(ready(VIEW, { detail }));
        const aside = part(html, 'data-tynn-detail', 's1');
        expect(aside).toContain('Pull &lt;the&gt; board');
        expect(aside).toMatch(/data-tynn-detail-state="running"><span [^>]*><span [^>]*data-react-fancy-icon[^>]*><\/span> Running<\/span>/);
        expect(aside).toContain('The board, pulled.');
        expect(aside).toContain('It pulls');
        expect(aside).toMatch(/data-tynn-task="t1"[^>]*>.*#1.*Columns/s);
        expect(aside).toMatch(/data-tynn-detail-close=""/);
    });

    it('a detail Tynn would not show says why, beside the board', () => {
        expect(render(ready(VIEW, { detail: null, detailRefused: 'Tynn did not show this Slice.' }))).toMatch(/data-tynn-detail-refused=""[^>]*>Tynn did not show this Slice\.</);
    });
});
