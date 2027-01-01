// @vitest-environment happy-dom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TIGHT_HEIGHT, TIGHT_WIDTH, toastsTight } from '../src/core/approval-toasts.js';
import { deckApproval } from '../src/core/approval-answering.js';
import { COUNCIL_CHANGE_PREFIX } from '../src/core/council-deck.js';
import { needsYouCount, type DeckItem } from '../src/core/deck.js';
import type { RefusedAnswer } from '../src/core/sent-answers.js';
import { sentKey } from '../src/core/sent-answers.js';
import { reachDeckItems } from '../src/core/site-reach.js';
import { EMPTY_SNAPSHOT, type GenieSnapshot } from '../src/renderer/bridge.js';
import type { AlertToast } from '../src/renderer/components/AlertToasts.js';
import { ApprovalHold, ApprovalHoldContext, REST_AT_MOST_MS } from '../src/renderer/approval-hold.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';
import { QuestionForm } from '../src/renderer/components/QuestionForm.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { drawNoticeToasts } from './helpers/deck-on-dashboard.js';

/**
 * NOTICES LEAVE A NARROW WINDOW USABLE (Tynn #1435, genie#2263): at 1024 and 1050 wide with the chat open, three cards lay over
 * nearly all of the page. In a narrow or low page one card is open, in at most half its height, with its buttons in view; every
 * other is a line that opens on a click. Nothing that waits is taken away or counted less, and what is written in a card is kept.
 */
const NOW = 1_760_000_000_000;
const notice = (n: number, over: Partial<DeckItem> = {}): DeckItem => ({
    id: `genie:ask:${n}`, source: 'genie', notice: 'action', agentId: null, agentName: null, workspaceId: null, title: `Genie asks number ${n}`, blocking: false, priority: 'normal', at: NOW + n,
    answer: { kind: 'inline', options: [{ id: 'yes', label: `Do ${n}`, tone: 'ok' }] }, forwardedFrom: null, ...over,
});
const approval = (n: number, over: Partial<DeckItem> = {}): DeckItem => ({
    id: `appr_${n}`, source: 'agent-question', agentId: 'a_kai', agentName: 'kai', workspaceId: 'ws_shop', workspaceName: 'shop.example', title: `kai wants to add service ${n}`, blocking: true, priority: 'high', at: NOW + n,
    answer: { kind: 'inline', options: [{ id: 'allow', label: 'Allow', tone: 'ok' }, { id: 'deny', label: 'Deny', tone: 'bad' }] }, forwardedFrom: null, ...over,
});
const THREE = [notice(1), notice(2), notice(3)];
/** One that waits and two that only tell: of those that wait one is open in a wide page too (Tynn #1744). */
const TELLS = [notice(1), notice(2, { notice: 'info' }), notice(3, { notice: 'info' })];

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
/** The page column's size, and what tells of a change. */
const page = { width: 512, height: 732 };
let watching: (() => void)[] = [];
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    Object.assign(page, { width: 512, height: 732 });
    watching = [];
    hold = new ApprovalHold();
    // As the browser does: each is told the size of what it watches.
    vi.stubGlobal('ResizeObserver', class {
        readonly #tell: () => void; #of: Element[] = [];
        constructor(say: (entries: unknown[]) => void) { this.#tell = () => { if (this.#of.length > 0) say(this.#of.map((target) => ({ target, contentRect: { width: page.width, height: page.height } }))); }; watching.push(this.#tell); }
        observe(el: Element) { this.#of.push(el); this.#tell(); }
        unobserve(el: Element) { this.#of = this.#of.filter((x) => x !== el); }
        disconnect() { this.#of = []; }
    });
    const size = (side: 'width' | 'height') => function (this: HTMLElement): number { return this.hasAttribute('data-toast-region') ? page[side] : 0; };
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(size('width'));
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(size('height'));
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

let answered: [string, string][] = [];
/** The window's own: which cards are on the screen, and how long a new one rests. */
let hold = new ApprovalHold();
const window_ = (items: readonly DeckItem[], over: { route?: string; alerts?: readonly AlertToast[]; refused?: RefusedAnswer | null; formRefused?: string } = {}) => {
    const snapshot: GenieSnapshot = { ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_shop', path: '/w/shop.example', name: 'shop.example' }] as never, deckItems: [...items] };
    return (
        <Shell
            route={over.route ?? 'genie://dashboard'} snapshot={snapshot} features={EMPTY_FEATURES} servable={['dashboard', 'agent', 'settings']} agentDetail={null} agentResolved selectedRowId={null}
            chatThread={null} pinned={null} onNavigate={() => {}} onOpenAgent={() => {}} onAddAgent={() => {}} onAddWorkspace={() => {}} onOpenPalette={() => {}}
            onSelectRow={() => {}} onSend={() => {}} onCloseChat={() => {}} answeringApproval={null} onAnswerApproval={() => {}} onAnswerDeckItem={(item, option) => { answered.push([item.id, option]); }}
            onAnswerDeckForm={() => {}} deckFormRefusal={over.formRefused ? { itemId: items[0]!.id, reason: over.formRefused } : null}
            refusedAnswer={over.refused ?? null} alertToasts={over.alerts ?? []} onDismissAlert={() => {}}
        />
    );
};
const show = (...args: Parameters<typeof window_>) => { answered = []; act(() => root.render(<ApprovalHoldContext.Provider value={hold}>{window_(...args)}</ApprovalHoldContext.Provider>)); };
const resize = (width: number, height: number) => { Object.assign(page, { width, height }); act(() => { for (const say of watching) say(); }); };
const q = <T extends HTMLElement = HTMLElement>(s: string) => host.querySelector<T>(s);
const all = (s: string) => [...host.querySelectorAll<HTMLElement>(s)];
const lines = () => all('[data-toast-line]').map((e) => e.getAttribute('data-toast-line'));
const seen = (e: Element | null): boolean => { for (let at = e; at; at = at.parentElement) if (at.classList.contains('hidden')) return false; return e !== null; };
/** The cards a person sees whole. */
const open = () => all('[data-approval-toast], [data-notice-toast], [data-alert-toast]').filter(seen).map((e) => e.getAttribute('data-approval-toast') ?? e.getAttribute('data-notice-toast') ?? e.getAttribute('data-alert-toast'));
const openLine = (id: string) => act(() => { q(`[data-toast-line="${id}"]`)!.click(); });
const type = (selector: string, words: string) => act(() => {
    const field = q<HTMLInputElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, words);
    field.dispatchEvent(new Event('input', { bubbles: true }));
});
const NOTE = 'input[data-approval-note], [data-approval-note] input';

describe('when a page is too small for whole cards', () => {
    it('a narrow one and a low one are; the page of a 1440x900 window with the chat open is not; one not measured is not', () => {
        for (const [width, height] of [[512, 732], [512, 684], [TIGHT_WIDTH - 1, 2000], [2000, TIGHT_HEIGHT - 1]] as const) expect(toastsTight(width, height), `${width}x${height}`).toBe(true);
        for (const [width, height] of [[712, 864], [TIGHT_WIDTH, TIGHT_HEIGHT], [0, 0], [0, 732], [512, 0]] as const) expect(toastsTight(width, height), `${width}x${height}`).toBe(false);
    });
});

describe('in a narrow page', () => {
    it('three notices are one card and two lines, each line saying what it is; a click opens it and folds the other', () => {
        show(THREE);
        expect(open()).toEqual(['genie:ask:1']);
        expect(lines()).toEqual(['genie:ask:2', 'genie:ask:3']);
        expect(q('[data-toast-line="genie:ask:2"]')!.textContent).toContain('Genie asks number 2');
        expect(q('[data-toast-line="genie:ask:2"]')!.getAttribute('aria-expanded')).toBe('false');
        openLine('genie:ask:3');
        expect(open()).toEqual(['genie:ask:3']);
        expect(lines()).toEqual(['genie:ask:1', 'genie:ask:2']);
        // The keyboard goes with it.
        expect(document.activeElement!.closest('[data-toast-fold]')!.getAttribute('data-toast-id')).toBe('genie:ask:3');
    });

    it('CONTROL: in a wide page what only tells is a card beside the one that waits, and there is no line', () => {
        Object.assign(page, { width: 712, height: 864 });
        show(TELLS);
        expect(open()).toEqual(['genie:ask:1', 'genie:ask:2', 'genie:ask:3']);
        expect(lines()).toEqual([]);
        expect(q('[data-toast-column]')!.className).not.toContain('max-h-[round(down,calc(50%+var(--toast-alert,0px)),var(--toast-px,1px))]');
    });

    it('it follows the window: made smaller, one card; made larger, all of them again', () => {
        Object.assign(page, { width: 712, height: 864 });
        show(TELLS);
        resize(512, 864);
        expect(open()).toEqual(['genie:ask:1']);
        resize(712, 864);
        expect(open()).toHaveLength(3);
        resize(712, 400);
        expect(open()).toEqual(['genie:ask:1']);
    });

    it('one card over all kinds: an approval first, then Genie’s notices, then what only tells', () => {
        show([...THREE, approval(1)], { alerts: [{ id: 'alert_1', title: 'kai@shop.example', body: 'Finished' }] });
        expect(open()).toEqual(['appr_1']);
        expect(lines()).toEqual(['genie:ask:1', 'genie:ask:2', 'genie:ask:3', 'alert_1']);
        expect(q('[data-toast-line="alert_1"]')!.textContent).toContain('kai@shop.example');
        openLine('alert_1');
        expect(open()).toEqual(['alert_1']);
        expect(q('[data-toast-line="appr_1"]')!.textContent).toContain('kai wants to add service 1');
    });

    it('nothing that waits is counted less, and it stays: only an answer takes it away', () => {
        vi.useFakeTimers();
        const items = [...THREE, approval(1)];
        show(items);
        act(() => { vi.advanceTimersByTime(3_600_000); });
        expect([...open(), ...lines()].sort()).toEqual(['appr_1', 'genie:ask:1', 'genie:ask:2', 'genie:ask:3']);
        // The sidebar is folded in this window: its count is the dot's words (Tynn #1306).
        expect(q('[data-nav="genie://dashboard"] [data-react-fancy-sidebar-dot-label]')?.textContent?.trim()).toBe(`${needsYouCount(items)} waiting`);
        show([THREE[0]!, THREE[2]!]);
        expect([...open(), ...lines()].sort()).toEqual(['genie:ask:1', 'genie:ask:3']);
    });

    it('a notice that only tells still leaves by itself, as a line too', () => {
        vi.useFakeTimers();
        show([notice(1), notice(2, { notice: 'info' })]);
        expect(lines()).toEqual(['genie:ask:2']);
        act(() => { vi.advanceTimersByTime(12_100); });
        expect(lines()).toEqual([]);
        expect(open()).toEqual(['genie:ask:1']);
    });

    it('the column takes half the page at most, on every page; a wide page keeps it below the row of numbers', () => {
        for (const route of ['genie://dashboard', 'genie://settings']) {
            show(THREE, { route });
            expect(q('[data-toast-column]')!.className, route).toContain('max-h-[round(down,calc(50%+var(--toast-alert,0px)),var(--toast-px,1px))]');
        }
        resize(712, 864);
        expect(q('[data-toast-column]')!.className).toContain('max-h-[round(down,calc(100%-9rem),var(--toast-px,1px))]');
    });
});

describe('the card a person is in', () => {
    it('stays open when something else arrives, however urgent', () => {
        show([notice(2)]);
        show([notice(2), approval(1), notice(1, { priority: 'high' })]);
        expect(open()).toEqual(['genie:ask:2']);
        expect(lines()).toContain('appr_1');
    });

    it('a council’s request stays the open one, with its note, when it says something else (a vote weight changed on it, Tynn #1288)', () => {
        const asks = (says: string) => approval(2, { id: `${COUNCIL_CHANGE_PREFIX}req_1:${says}`, title: 'kai asks to change the council' });
        show([approval(1), asks('one')]);
        // One approval is drawn; the rest at "+N more".
        act(() => { q('[data-toast-more]')!.click(); });
        openLine(asks('one').id);
        expect(open()).toEqual([asks('one').id]);
        const card = q(`[data-approval-toast="${asks('one').id}"]`)!;
        show([approval(1), asks('two')]);
        expect(open()).toEqual([asks('two').id]);
        expect(q(`[data-approval-toast="${asks('two').id}"]`)).toBe(card);
        // And its line opens it, whatever it says by then.
        openLine('appr_1');
        show([approval(1), asks('three')]);
        expect(open()).toEqual(['appr_1']);
        expect(q('[data-toast-line]')!.textContent).toContain('kai asks to change the council');
        act(() => { q('[data-toast-line]')!.click(); });
        expect(open()).toEqual([asks('three').id]);
    });

    it('keeps what is written in it when another is opened, and when the window gets smaller', () => {
        show([approval(1), notice(1)]);
        act(() => { q('[data-approval-note-open]')!.click(); });
        type(NOTE, 'only on Mondays');
        openLine('genie:ask:1');
        expect(open()).toEqual(['genie:ask:1']);
        openLine('appr_1');
        expect(q<HTMLInputElement>(NOTE)!.value).toBe('only on Mondays');
        resize(900, 900);
        expect(q<HTMLInputElement>(NOTE)!.value).toBe('only on Mondays');
    });

    it('the window made smaller around what is being typed in leaves that one open', () => {
        Object.assign(page, { width: 900, height: 900 });
        show([notice(1), approval(1), approval(2)]);
        act(() => { q('[data-toast-more]')!.click(); });
        openLine('appr_2');
        const second = q('[data-approval-toast="appr_2"]')!;
        act(() => { second.querySelector<HTMLElement>('[data-approval-note-open]')!.click(); });
        act(() => { second.querySelector<HTMLInputElement>('input')!.focus(); });
        resize(512, 732);
        expect(open()).toEqual(['appr_2']);
    });

    it('an answer the host refused comes back open, with why', () => {
        const items = [approval(1), notice(1)];
        show(items);
        show([notice(1)]);
        expect(open()).toEqual(['genie:ask:1']);
        show(items, { refused: { key: sentKey(items[0]!), reason: 'The disk is full.', note: '' } });
        expect(open()).toEqual(['appr_1']);
        expect(q('[data-approval-refusal]')!.textContent).toContain('The disk is full.');
        // And the person may open another all the same.
        openLine('genie:ask:1');
        expect(open()).toEqual(['genie:ask:1']);
    });

    it('a link to one notice opens it', () => {
        show(THREE, { route: 'genie://dashboard?item=genie%3Aask%3A2' });
        expect(open()).toEqual(['genie:ask:2']);
    });
});

describe('a press is for what the person saw', () => {
    it('a folded approval counts as not on the screen, so no key answers it, and its buttons rest once it is opened', () => {
        vi.useFakeTimers();
        const asked = deckApproval(approval(1, { request: 'r1' }))!;
        show([notice(1)]);
        show([notice(1), approval(1, { request: 'r1' })]);
        expect(hold.onScreen(asked)).toBe(false);
        act(() => { vi.advanceTimersByTime(REST_AT_MOST_MS + 100); });
        const allow = () => q<HTMLButtonElement>('[data-approval-toast="appr_1"] [data-approval-option="allow"]')!;
        expect(seen(allow())).toBe(false);
        openLine('appr_1');
        expect(hold.onScreen(asked)).toBe(true);
        expect(allow().disabled).toBe(true);
        act(() => { vi.advanceTimersByTime(REST_AT_MOST_MS + 100); });
        expect(allow().disabled).toBe(false);
        act(() => { allow().click(); });
        expect(answered).toEqual([['appr_1', 'allow']]);
    });
});

describe('an opened card has its buttons in view', () => {
    const LONG = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n');
    /** Whether `e` lies in something of its card that scrolls: the column alone does (Tynn #1744). */
    const scrolls = (e: Element, card: Element): boolean => { for (let at = e.parentElement; at && at !== card; at = at.parentElement) if (/overflow-y-auto/.test(at.className)) return true; return false; };

    it('an approval, all of it shown: what is asked scrolls with the column, and the answers stay at its lower edge', () => {
        show([approval(1, { title: LONG })]);
        act(() => { q('[data-approval-show-all]')!.click(); });
        const card = q('[data-approval-toast]')!;
        expect(card.className).not.toMatch(/max-h-|overflow/);
        expect(scrolls(q('[data-approval-question]')!, card)).toBe(false);
        const foot = q('[data-approval-option="allow"]')!.closest('.sticky')!;
        expect([foot.classList.contains('bottom-0'), foot.contains(q('[data-approval-question]'))]).toEqual([true, false]);
    });

    it('a notice of Genie’s, opened: why, its lines and its detail scroll with the column; its buttons come after them and stay', () => {
        show([notice(1, { why: 'Because.', detail: LONG, lines: [{ label: 'One', text: 'thing' }] })]);
        act(() => { q('[data-action="deck-expand"]')!.click(); });
        const card = q('[data-notice-toast]')!, button = q('[data-notice-toast] [data-approval-option="yes"]')!;
        const foot = button.closest('.sticky')!;
        expect(card.className).not.toMatch(/max-h-|overflow/);
        for (const part of ['[data-deck-why]', '[data-deck-line]', '[data-deck-detail]']) {
            const at = q(part)!;
            expect([scrolls(at, card), foot.contains(at)], part).toEqual([false, false]);
            expect(at.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING, part).toBeTruthy();
        }
        expect(foot.classList.contains('bottom-0')).toBe(true);
    });
});

describe('a question with a form, in a card', () => {
    const ask = (header: string) => ({ header, question: `Which ${header}?`, options: [{ label: 'The first' }, { label: 'The second' }] });
    /** Its agent is on no board, so it is a card. */
    const form: DeckItem = { ...approval(1, { id: 'q_form', agentId: 'a_gone', agentName: 'wren', title: 'Region + 1 more' }), answer: { kind: 'form', fields: 2, questions: [ask('Region'), ask('Size')] } };
    const foot = () => q('[data-notice-toast="q_form"] [data-question-foot]');

    it('Answer, what is still missing and why it was refused stay at the card’s lower edge while the questions scroll', () => {
        show([form], { formRefused: 'The disk is full.' });
        expect(foot()).not.toBeNull();
        expect(foot()!.className).toMatch(/(^| )sticky( |$)/);
        // Its box is the card's whole width and ends with it: no edge of its own, and nothing of the card under the answers.
        const box = q('[data-notice-toast="q_form"] [data-deck-question-max]')!;
        expect(box.className).toMatch(/(^| )-mb-3( |$)/);
        expect(box.className).not.toMatch(/(^| )(border|pb-[^ ]+|py-[^ ]+|rounded-lg)( |$)/);
        expect(q('[data-notice-toast="q_form"]')!.className).not.toMatch(/(^| )border( |$)/);
        expect(foot()!.className).toMatch(/(^| )bottom-0( |$)/);
        // What scrolls under it is not seen through it.
        expect(foot()!.className).toContain('bg-[var(--bg-1)]');
        for (const part of ['[data-action="deck-submit"]', '[data-question-remaining="2"]', '[data-question-refusal]']) expect(foot()!.querySelector(part), part).not.toBeNull();
        expect(foot()!.querySelector('[data-deck-question]')).toBeNull();
        // A field reached with the keyboard is not left under it.
        expect(q('[data-toast-column]')!.style.scrollPaddingBottom).toMatch(/px$/);
    });

    it('CONTROL: where a form has the page to itself its buttons follow the questions', () => {
        const box = document.createElement('div');
        box.innerHTML = renderToStaticMarkup(<QuestionForm item={form} answering={null} onSubmit={() => {}} />);
        expect(box.querySelector('[data-action="deck-submit"]')).not.toBeNull();
        expect(box.querySelector('[data-action="deck-submit"]')!.closest('.sticky')).toBeNull();
    });
});

describe('Settings under the cards', () => {
    it.each(['general', 'toolchain'] as const)('%s: its menu and its page can each be scrolled clear of them', (section) => {
        const box = document.createElement('div');
        box.innerHTML = renderToStaticMarkup(<SettingsSurface data={EMPTY_FEATURES} onAction={() => {}} onNavigate={() => {}} section={section} />);
        for (const scroller of [box.querySelector('[data-settings-sidebar]')!, box.querySelector('[data-settings-page]')!.parentElement!.closest('.overflow-auto')!]) {
            // Each scrolls by itself, so each is given the room (toast-scrollers-1435).
            expect(scroller.className).toMatch(/(^| )overflow-auto( |$)/);
        }
    });
});

describe('a title never looks like a button', () => {
    const [reach] = reachDeckItems({ trust: { trusted: true, sites: 1, host: 'shop.gen', deferredFor: null, thumbprint: 't', at: NOW }, hosts: { added: ['shop.gen'], removed: [], manualBlock: '127.0.0.1 shop.gen', at: NOW } });

    it('the site’s ask: its title is plain words; only its answers look like buttons, and Show all is a quiet one', () => {
        const box = document.createElement('div');
        box.innerHTML = drawNoticeToasts([reach!], NOW);
        const card = box.querySelector('[data-notice-toast]')!, title = card.querySelector('[data-deck-title]')!;
        expect(title.textContent).toContain('shop.gen');
        const buttons = [...card.querySelectorAll('button')].map((b) => b.textContent!.trim());
        expect(buttons).toEqual(['Show all', 'Open in browser', 'Not now', 'Copy the block']);
        const words = card.querySelector('[data-deck-preview]')!;
        expect(words.tagName).toBe('SPAN');
        expect(words.closest('button')).toBeNull();
        expect(words.className).toContain('line-clamp-2');
    });
});
