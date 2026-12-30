// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRow } from '../src/core/dashboard-view.js';
import { DAY_MS, type DeckItem, type SignalState } from '../src/core/deck.js';
import { Dashboard, type DashboardWaiting } from '../src/renderer/components/Dashboard.js';
import { PageFootContext } from '../src/renderer/components/PageRefusal.js';
import { EMPTY_NOTICES, isNoticeToast, noticeReducer, noticeView } from '../src/core/genie-notices.js';
import { NoticeToastStack } from '../src/renderer/components/NoticeToasts.js';
import { needsYouRows } from '../src/core/waiting.js';
import { sentKey } from '../src/core/sent-answers.js';

/**
 * THE DECK, MERGED INTO THE DASHBOARD (Tynn #730, the owner's option B): no separate Waiting section — each agent's row
 * carries a badge for what waits on it, opens it inline with its actions, and a "Needs you" chip filters to the agents with
 * something waiting. Items with no agent are the Genie row's. Names are RFC 2606 fixtures.
 */
const NOW = 1_760_000_000_000;
const QUIET: SignalState = { flowsRunning: 0, uncollectedMail: 0, githubBlocked: false, osAgentWorking: false };

const row = (over: Partial<AgentRow>): AgentRow => ({
    id: 'x', name: 'x', provider: 'claude', workspaceId: 'ws_atlas', fidelity: 'declared', state: 'working', duration: null, ask: null,
    reason: null, fixes: [], step: null, target: null, activity: null, delivery: null, collaborators: null,
    commsAgeSeconds: null, contextUsed: null, contextSize: null, ...over,
});
const ROWS: AgentRow[] = [
    row({ id: 'a_meridian', name: 'meridian' }),
    row({ id: 'a_ember', name: 'ember', state: 'idle' }),
    row({ id: 'a_vesper', name: 'vesper' }),
    row({ id: 'a_quill', name: 'quill', state: 'idle' }),
    row({ id: 'a_cobalt', name: 'cobalt', state: 'sleeping' }),
];
const WORKSPACES = [{ id: 'ws_atlas', path: '/w/atlas.example', name: 'atlas.example' }];

function item(id: string, over: Partial<DeckItem> = {}): DeckItem {
    return {
        id, source: 'agent-question', agentId: 'a_meridian', agentName: 'meridian', workspaceId: 'ws_atlas', workspaceName: 'atlas.example',
        title: `title of ${id}`, blocking: true, priority: 'high', at: NOW,
        answer: { kind: 'inline', options: [{ id: 'allow', label: 'Allow', tone: 'ok' }, { id: 'deny', label: 'Deny', tone: 'bad' }] },
        forwardedFrom: null, ...over,
    };
}
const questionOf = (agentId: string, name: string, id = 'q_1', over: Partial<DeckItem> = {}) => item(id, {
    agentId, agentName: name, answer: { kind: 'form', fields: 1, questions: [{ header: 'Order', question: 'Which docs order?', options: [{ label: 'A' }, { label: 'B' }] }] as never }, ...over,
});
const APPROVAL = item('appr_1');
const QUESTION = questionOf('a_ember', 'ember');
const MAIL = item('msg_1', { source: 'unread-dm', agentId: 'a_quill', agentName: 'quill', answer: { kind: 'inline', options: [{ id: 'done', label: 'Collect', tone: 'neutral' }] }, blocking: false });
const STALE = questionOf('a_cobalt', 'cobalt', 'q_stale', { stale: 'agent-gone', at: NOW - 3 * DAY_MS });
const FLOW = item('genie:flow', { source: 'genie', agentId: null, agentName: null, workspaceId: null, blocking: false, answer: { kind: 'inline', options: [{ id: 'open', label: 'Open', tone: 'neutral' }] } });
const ITEMS = [APPROVAL, QUESTION, MAIL, STALE, FLOW];

const noop = () => {};
function waiting(over: Partial<DashboardWaiting> = {}): DashboardWaiting {
    return { items: ITEMS, signals: QUIET, answering: null, onAnswer: noop, onOpenItem: noop, now: NOW, ...over };
}
const ssr = (w: DashboardWaiting | null = waiting()): string => renderToStaticMarkup(
    <Dashboard rows={ROWS} workspaces={WORKSPACES} onOpenAgent={noop} onAddAgent={noop} {...(w !== null ? { waiting: w } : {})} />,
);
const count = (s: string, re: RegExp): number => s.match(re)?.length ?? 0;

it('AN APPROVAL THE HOST WOULD NOT TAKE says why on its agent’s row too, and on no other (Tynn #1255)', () => {
    const own = item('appr_2', { agentId: 'a_vesper', agentName: 'vesper' });
    const open = { items: [APPROVAL, own], initiallyOpen: ['a_meridian', 'a_vesper'] };
    expect(count(ssr(waiting(open)), /data-approval-refusal/g)).toBe(0); // CONTROL
    const html = ssr(waiting({ ...open, refusedAnswer: { key: sentKey(own), reason: 'The disk is full.', note: '' } }));
    expect(count(html, /data-approval-refusal/g)).toBe(1);
    expect(html.indexOf('The disk is full.')).toBeGreaterThan(html.indexOf('data-waiting-items="a_vesper"'));
});
/** One agent row's markup, so an assertion cannot read a sibling's. */
function rowHtml(html: string, id: string): string {
    const start = html.indexOf(`data-agent="${id}"`);
    expect(start, `row ${id} is in the markup`).toBeGreaterThan(-1);
    const root = html.lastIndexOf('<div', start);
    const tags = /<\/?div\b[^>]*>/g; tags.lastIndex = root;
    let depth = 0;
    for (let tag = tags.exec(html); tag; tag = tags.exec(html)) {
        depth += tag[0].startsWith('</') ? -1 : 1;
        if (depth === 0) return html.slice(root, tags.lastIndex);
    }
    throw new Error(`row ${id} did not close`);
}

describe('the badges on each agent’s row', () => {
    it('an agent with something waiting carries a badge per kind, counted; one with nothing carries none', () => {
        const html = ssr();
        expect(rowHtml(html, 'a_meridian')).toMatch(/data-waiting-badge="approval"[^>]*>[\s\S]*?1 approval/);
        expect(rowHtml(html, 'a_ember')).toMatch(/data-waiting-badge="question"[^>]*>[\s\S]*?1 question/);
        expect(rowHtml(html, 'a_quill')).toMatch(/data-waiting-badge="mail"[^>]*>[\s\S]*?1 mail/);
        // CONTROL: vesper has nothing waiting.
        expect(rowHtml(html, 'a_vesper')).not.toContain('data-waiting-badge');
        // COUNTED over the board: three badges on the three shown agents (cobalt sleeps, hidden by default).
        // No Genie row any more (Tynn #1068): what had no row to sit on is a toast, so exactly the three agents' badges.
        expect(count(html, /data-waiting-badge="/g)).toBe(3);
    });

    it('no Deck handed in, no badges, no chip, no Genie row — the board as it was', () => {
        const html = ssr(null);
        expect(html).not.toContain('data-waiting-badge');
        expect(html).not.toContain('data-dashboard-filter="needsYou"');
        expect(html).not.toContain('data-waiting-genie');
    });

    it('the badges are real buttons, and a click on one does not open the agent’s chat', () => {
        // The row's own click opens the chat; the badge stops it (proved in the interaction block below).
        expect(rowHtml(ssr(), 'a_meridian')).toMatch(/<button[^>]*data-waiting-badge="approval"/);
    });
});

describe('opening a row shows its items with their own actions', () => {
    it('closed by default: no items under any row, and there is no Genie row to open (Tynn #1068: its items are toasts)', () => {
        const html = ssr();
        expect([...html.matchAll(/data-waiting-items="([^"]+)"/g)].map((m) => m[1])).toEqual([]);
        expect(html).not.toContain('data-waiting-genie');
    });

    it('a question: its form in place, with Answer and Dismiss', () => {
        const html = ssr(waiting({ initiallyOpen: ['a_ember'], onDismiss: noop, onAnswerForm: noop }));
        expect(html).toContain('data-waiting-items="a_ember"');
        expect(html).toContain('data-deck-item="q_1"');
        expect(html).toContain('Which docs order?');
        expect(html).toContain('data-action="question-dismiss"');
    });

    it('an approval a toast carries: a marker, and no second set of buttons; CONTROL: not carried, its own card answers', () => {
        const carried = ssr(waiting({ initiallyOpen: ['a_meridian'], toastIds: new Set(['appr_1']) }));
        expect(carried).toContain('data-approval-marker');
        // Its own Allow / Deny are not drawn (the Genie row, open since Tynn issue #770, draws the flow item's own Open).
        expect(carried).not.toMatch(/data-approval-option="(allow|deny)"/);
        const own = ssr(waiting({ initiallyOpen: ['a_meridian'] }));
        expect(own).not.toContain('data-approval-marker');
        expect(own).toContain('data-approval-option="allow"');
    });

    it('mail: Collect, in place', () => {
        const html = ssr(waiting({ initiallyOpen: ['a_quill'] }));
        expect(html).toContain('data-waiting-items="a_quill"');
        expect(html).toMatch(/data-approval-option="done"[\s\S]*?Collect/);
    });

    it('stale: kept, said, with Dismiss and "Answer" — on its agent’s row once that row is on screen', () => {
        const html = ssr(waiting({ initiallyOpen: ['a_cobalt'], onDismiss: noop }));
        // cobalt sleeps and is hidden by default, so its item is not on the board: it is a notice toast (Tynn #1068), where
        // it is kept, said stale, with its Dismiss (nothing is unreachable).
        expect(html).not.toContain('data-waiting-items="a_cobalt"');
        expect(html).not.toContain('data-deck-item="q_stale"');
        const onBoard = new Set(['a_meridian', 'a_ember', 'a_quill', 'a_vesper']);
        expect(isNoticeToast(STALE, onBoard)).toBe(true);
        const view = noticeView(noticeReducer(EMPTY_NOTICES, { kind: 'items', items: [STALE], onBoard, dnd: false }), [STALE], onBoard);
        const toast = renderToStaticMarkup(<NoticeToastStack view={view} onExpand={noop} row={{ answering: null, onAnswer: noop, onOpenItem: noop, formRefusal: null, focusId: null, focusRef: { current: null }, onDismiss: noop, now: NOW }} />);
        expect(toast).toContain('data-notice-toast="q_stale"');
        expect(toast).toContain('data-deck-item-stale="agent-gone"');
        expect(toast).toContain('data-deck-dismiss="q_stale"');
    });

    it('the item the reader was sent to (`?item=`) opens its agent’s row, marked', () => {
        const html = ssr(waiting({ focusItemId: 'q_1' }));
        expect(html).toContain('data-waiting-items="a_ember"');
        expect(html).toContain('data-deck-focus="true"');
        // CONTROL: the other rows stay closed.
        expect(html).not.toContain('data-waiting-items="a_meridian"');
    });
});

describe('no Genie row (Tynn #1068): nothing is folded into a row he has to find', () => {
    it('an item with no agent is not on the board: it is a notice toast (core/genie-notices.ts), never dropped', () => {
        const html = ssr(waiting({ initiallyOpen: ['genie:'] }));
        expect(html).not.toContain('data-waiting-genie');
        expect(html).not.toContain('data-deck-item="genie:flow"');
        const shownAgents = new Set(['a_meridian', 'a_ember', 'a_quill', 'a_vesper', 'a_cobalt']);
        expect(isNoticeToast(FLOW, shownAgents)).toBe(true);
    });

    it('an item whose agent a filter hides is still reachable: Needs you shows that agent’s row, whatever the filters say', () => {
        expect(needsYouRows(ROWS, ITEMS).map((r) => r.id)).toContain('a_cobalt');
        // CONTROL: an agent with nothing waiting is not among them.
        expect(needsYouRows(ROWS, ITEMS).map((r) => r.id)).not.toContain('a_vesper');
    });
});

describe('the Deck’s other doors, still here', () => {
    it('"Dismiss all older than 1 day" and "Dismiss all stale" appear with their counts, only when there are such, and only when offered', () => {
        const html = ssr(waiting({ onDismissOlder: noop, onDismissStale: noop }));
        expect(html).toMatch(/data-action="deck-dismiss-older"[^>]*data-deck-older="1"/);
        expect(html).toMatch(/data-action="deck-dismiss-stale"[^>]*data-deck-stale="1"/);
        // CONTROL: not offered without the handlers, and absent when nothing is old or stale.
        expect(ssr(waiting())).not.toContain('deck-dismiss-older');
        const quiet = ssr(waiting({ items: [APPROVAL, QUESTION], onDismissOlder: noop, onDismissStale: noop }));
        expect(quiet).not.toContain('deck-dismiss-older');
        expect(quiet).not.toContain('deck-dismiss-stale');
    });

    it('the signal strip: silent unless something is true, and every signal a door', () => {
        expect(ssr()).not.toContain('data-signal-strip');
        const html = ssr(waiting({ signals: { ...QUIET, flowsRunning: 2 } }));
        expect(html).toContain('data-signal-strip');
        expect(html).toContain('data-signal="flows"');
    });

    it('the answers: a question’s form submits through the Deck’s own handler', () => {
        const html = ssr(waiting({ initiallyOpen: ['a_ember'], onAnswerForm: noop }));
        expect(html).toContain('data-deck-item="q_1"');
    });
});

// ---- the interactions: a real DOM -------------------------------------------------------------------------------------

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    window.localStorage.clear();
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    document.body.innerHTML = '';
    window.localStorage.clear();
});
function draw(w: DashboardWaiting, extra: { onOpenAgent?: (id: string) => void } = {}): void {
    act(() => root.render(<Dashboard rows={ROWS} workspaces={WORKSPACES} onOpenAgent={extra.onOpenAgent ?? noop} onAddAgent={noop} waiting={w} />));
}
const click = (el: Element | null): void => { expect(el).not.toBeNull(); act(() => { (el as HTMLElement).click(); }); };
const agents = (): string[] => [...host.querySelectorAll('[data-agent]')].map((el) => el.getAttribute('data-agent')!);

describe('the badge expands the row in place', () => {
    it('one click on a badge opens its items; one more folds them; the agent’s chat is not opened by it', () => {
        const opened: string[] = [];
        draw(waiting(), { onOpenAgent: (id) => opened.push(id) });
        expect(host.querySelector('[data-waiting-items="a_ember"]')).toBeNull();
        click(host.querySelector('[data-agent="a_ember"] [data-waiting-badge="question"]'));
        expect(host.querySelector('[data-waiting-items="a_ember"]')).not.toBeNull();
        click(host.querySelector('[data-agent="a_ember"] [data-waiting-badge="question"]'));
        expect(host.querySelector('[data-waiting-items="a_ember"]')).toBeNull();
        expect(opened).toEqual([]);
        // CONTROL: the row itself still opens the chat.
        click(host.querySelector('[data-agent="a_ember"]'));
        expect(opened).toEqual(['a_ember']);
    });

    it('Collect on opened mail answers THAT item with its option, once', () => {
        const answered: string[][] = [];
        draw(waiting({ onAnswer: (i, o) => answered.push([i.id, o]) }));
        click(host.querySelector('[data-agent="a_quill"] [data-waiting-badge="mail"]'));
        click(host.querySelector('[data-waiting-items="a_quill"] [data-approval-option="done"]'));
        expect(answered).toEqual([['msg_1', 'done']]);
    });

    it('bulk dismiss: "older than 1 day" asks for a day, exactly', () => {
        const asked: number[] = [];
        draw(waiting({ onDismissOlder: (ms) => asked.push(ms) }));
        click(host.querySelector('[data-action="deck-dismiss-older"]'));
        expect(asked).toEqual([DAY_MS]);
    });

    it('bulk dismiss: "all stale" sends exactly the ids shown stale', () => {
        const sent: string[][] = [];
        draw(waiting({ onDismissStale: (ids) => sent.push(ids) }));
        click(host.querySelector('[data-action="deck-dismiss-stale"]'));
        expect(sent).toEqual([['q_stale']]);
    });
});

describe('nothing that comes or goes above the rows moves them (Tynn #1525; the pixels: scripts/dashboard-still-cdp.mjs)', () => {
    const refused = { itemId: 'deck:stale', reason: 'the host refused' };
    const said = () => host.querySelector('[data-deck-refusal]');
    /** What stands in the way of the table: the parts of the page before it that take room. */
    const before = () => { const page = host.querySelector('[data-surface="dashboard"]')!, table = host.querySelector('[data-dashboard-table]')!; return [...page.children].slice(0, [...page.children].indexOf(table)).filter((e) => !e.classList.contains('h-0')).map((e) => [...e.attributes].find((a) => a.name.startsWith('data-'))?.name); };

    it('a refused "Dismiss all" is said over the page, also when its button is gone by then, and stays until it is put away', () => {
        draw(waiting({ onDismissStale: noop }));
        const without = before();
        const quiet = { items: [APPROVAL], onDismissStale: noop };
        draw(waiting({ ...quiet, formRefusal: refused }));
        expect(host.querySelector('[data-action="deck-dismiss-stale"]'), 'its question is not there any more').toBeNull();
        expect(said()?.textContent).toBe('the host refused');
        expect(said()!.closest('[role="alert"]')).not.toBeNull();
        expect(before()).toEqual(without);
        draw(waiting({ ...quiet, formRefusal: refused, now: NOW + 60_000 }));
        expect(said(), 'it does not go by itself').not.toBeNull();
        click(host.querySelector('[data-action="deck-refusal-dismiss"]'));
        expect(said()).toBeNull();
        draw(waiting({ ...quiet, formRefusal: refused, now: NOW + 120_000 }));
        expect(said(), 'nor come back by itself').toBeNull();
        draw(waiting({ ...quiet, formRefusal: { ...refused } }));
        expect(said(), 'the next refusal is said again, with the same words').not.toBeNull();
    });

    it('the window keeps the refusal of both for that card: their button may be gone by then', () => {
        const shell = readFileSync('src/renderer/Shell.tsx', 'utf8');
        expect(shell).toContain("onDismissStale: (ids) => deckAct('deck:stale', {");
        expect(shell).toContain("(olderThanMs) => deckAct('deck:older', {");
    });

    it('it is at the foot of the page, where the Toolchain says its own, and lies on no row and no button', () => {
        const foot = document.createElement('div'); document.body.append(foot);
        act(() => root.render(<PageFootContext.Provider value={foot}><Dashboard rows={ROWS} workspaces={WORKSPACES} onOpenAgent={noop} onAddAgent={noop} waiting={waiting({ items: [APPROVAL], onDismissStale: noop, formRefusal: refused })} /></PageFootContext.Provider>));
        expect(said()).toBeNull();
        expect(foot.querySelector('[role="alert"] [data-deck-refusal="deck:stale"]')?.textContent).toBe('the host refused');
        click(foot.querySelector('[data-action="deck-refusal-dismiss"]'));
        expect(foot.childElementCount).toBe(0);
        // With no window around it, it is the last of the page and in its flow.
        draw(waiting({ items: [APPROVAL], onDismissStale: noop, formRefusal: { ...refused } }));
        expect(host.querySelector('[data-surface="dashboard"]')!.lastElementChild!.contains(said())).toBe(true);
        expect(said()!.closest('.absolute, .fixed')).toBeNull();
    });

    it('CONTROL: a refusal of one question is said at that question, not here', () => {
        draw(waiting({ formRefusal: { itemId: 'q_1', reason: 'the host refused' } }));
        expect(host.querySelector('[data-deck-refusal="q_1"]')).toBeNull();
        expect(said()).toBeNull();
    });

    it('the legend of the marks stands under the rows', () => {
        draw(waiting());
        const without = before();
        act(() => root.render(<Dashboard rows={[...ROWS, row({ id: 'a_moth', name: 'moth', fidelity: 'observed', activity: [1, 2, 3] })]} workspaces={WORKSPACES} onOpenAgent={noop} onAddAgent={noop} waiting={waiting()} />));
        const legend = host.querySelector('[data-legend]')!, table = host.querySelector('[data-dashboard-table]')!;
        expect(table.compareDocumentPosition(legend) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(before()).toEqual(without);
    });

    it('the two "Dismiss all" say what they do and how many, also where only the number has room', () => {
        draw(waiting({ onDismissStale: noop, onDismissOlder: noop }));
        for (const [name, words] of [['deck-dismiss-stale', 'Dismiss all stale (1)'], ['deck-dismiss-older', 'Dismiss all older than 1 day (1)']] as const) expect(host.querySelector(`[data-action="${name}"]`)?.getAttribute('aria-label')).toBe(words);
    });
});

describe('the Needs you filter', () => {
    it('the chip counts what waits (not a stale item) and sits beside the status chips', () => {
        draw(waiting());
        const chip = host.querySelector('[data-dashboard-filter="needsYou"]');
        expect(chip?.textContent).toContain('Needs you 4');
        // approval, question, mail and the flow signal wait on the person; the stale question does not.
        expect(chip?.getAttribute('aria-pressed')).toBe('false');
        expect(host.querySelector('[data-dashboard-filter="sleeping"]')).not.toBeNull();
    });

    it('off: every shown agent; on: only the agents with something waiting, items open — and the choice is remembered', () => {
        draw(waiting());
        expect(agents()).toEqual(['a_ember', 'a_meridian', 'a_quill', 'a_vesper']);
        click(host.querySelector('[data-dashboard-filter="needsYou"]'));
        // vesper has nothing waiting and is gone; cobalt SLEEPS and has a stale item, so it is shown though Sleeping is off.
        expect(agents()).toEqual(['a_cobalt', 'a_ember', 'a_meridian', 'a_quill']);
        expect(host.querySelector('[data-dashboard-filter="needsYou"]')?.getAttribute('aria-pressed')).toBe('true');
        expect(host.querySelector('[data-waiting-items="a_ember"]')).not.toBeNull();
        expect(window.localStorage.getItem('genie.dashboard.needsYou')).toBe('1');
        click(host.querySelector('[data-dashboard-filter="needsYou"]'));
        expect(agents()).toEqual(['a_ember', 'a_meridian', 'a_quill', 'a_vesper']);
        expect(window.localStorage.getItem('genie.dashboard.needsYou')).toBe('0');
    });

    it('nothing waiting and the filter on: it says so', () => {
        window.localStorage.setItem('genie.dashboard.needsYou', '1');
        draw(waiting({ items: [] }));
        expect(agents()).toEqual([]);
        expect(host.querySelector('[data-needs-you="empty"]')?.textContent).toContain('Nothing needs you');
    });

    it('it shares the Sleeping / Stopped filters’ store: setting it elsewhere shows here at once', () => {
        draw(waiting());
        act(() => { window.localStorage.setItem('genie.dashboard.needsYou', '1'); window.dispatchEvent(new StorageEvent('storage', { key: 'genie.dashboard.needsYou' })); });
        expect(host.querySelector('[data-dashboard-filter="needsYou"]')?.getAttribute('aria-pressed')).toBe('true');
    });
});
