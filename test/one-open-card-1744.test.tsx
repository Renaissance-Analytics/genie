// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { sentKey, type RefusedAnswer } from '../src/core/sent-answers.js';
import { EMPTY_SNAPSHOT, type GenieSnapshot } from '../src/renderer/bridge.js';
import type { AlertToast } from '../src/renderer/components/AlertToasts.js';
import { ApprovalHold, ApprovalHoldContext, REST_AT_MOST_MS } from '../src/renderer/approval-hold.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';

/**
 * THE ANSWERS OF A WAITING CARD NEVER STAND IN VIEW WITHOUT WHAT THEY ANSWER (Tynn #1744). In a large page too, one of the cards that wait for
 * the person is open, in the corner, and the others are a line each above it. What arrives or is answered elsewhere never takes the place of
 * the open card, and the answers of a card that comes up rest for a moment, whatever kind it is.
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

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
/** The page column's size, and what tells of a change. */
const page = { width: 900, height: 900 };
let watching: (() => void)[] = [];
beforeEach(() => {
    g.IS_REACT_ACT_ENVIRONMENT = true;
    Object.assign(page, { width: 900, height: 900 });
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
const q = <T extends HTMLElement = HTMLElement>(s: string) => host.querySelector<T>(s);
const all = (s: string) => [...host.querySelectorAll<HTMLElement>(s)];
const lines = () => all('[data-toast-line]').map((e) => e.getAttribute('data-toast-line'));
const seen = (e: Element | null): boolean => { for (let at = e; at; at = at.parentElement) if (at.classList.contains('hidden')) return false; return e !== null; };
/** The cards a person sees whole. */
const open = () => all('[data-approval-toast], [data-notice-toast], [data-alert-toast]').filter(seen).map((e) => e.getAttribute('data-approval-toast') ?? e.getAttribute('data-notice-toast') ?? e.getAttribute('data-alert-toast'));
const openLine = (id: string) => act(() => { q(`[data-toast-line="${id}"]`)!.click(); });
const more = () => act(() => { q('[data-toast-more]')!.click(); });
const later = () => act(() => { vi.advanceTimersByTime(REST_AT_MOST_MS + 100); });
const button = (id: string, option: string) => q<HTMLButtonElement>(`[data-toast-id="${id}"] [data-approval-option="${option}"]`)!;
/** The card in the corner: the one its stack, and its stack in the column, puts first. */
const corner = () => all('[data-toast-open]').map((e) => e.getAttribute('data-toast-id'));

describe('one waiting card is open in a large page', () => {
    it('of three notices that wait, two are lines; one press opens another and folds the first', () => {
        show([notice(1), notice(2), notice(3)]);
        expect([open(), lines(), corner()]).toEqual([['genie:ask:1'], ['genie:ask:2', 'genie:ask:3'], ['genie:ask:1']]);
        openLine('genie:ask:3');
        expect([open(), lines(), corner()]).toEqual([['genie:ask:3'], ['genie:ask:1', 'genie:ask:2'], ['genie:ask:3']]);
    });

    it('of all kinds together; the line says what it is for', () => {
        show([approval(1), notice(1), notice(2)]);
        expect([open(), lines()]).toEqual([['appr_1'], ['genie:ask:1', 'genie:ask:2']]);
        expect(q('[data-toast-line="genie:ask:2"]')!.textContent).toContain('Genie asks number 2');
    });

    it('behind "+N more" as well, and "Show fewer" leaves the open one where it is', () => {
        show([approval(1), approval(2), approval(3)]);
        more();
        expect([open(), [...lines()].sort()]).toEqual([['appr_1'], ['appr_2', 'appr_3']]);
        openLine('appr_3');
        act(() => { q('[data-toast-fewer]')!.click(); });
        expect([open(), lines()]).toEqual([['appr_3'], []]);
    });

    it('CONTROL: what only tells stays a whole card beside it, and one alone is a card', () => {
        show([approval(1), notice(2, { notice: 'info' })], { alerts: [{ id: 'alert_1', title: 'kai', body: 'Finished' }] });
        expect([open(), lines()]).toEqual([['appr_1', 'genie:ask:2', 'alert_1'], []]);
        show([notice(1)]);
        expect([open(), lines()]).toEqual([['genie:ask:1'], []]);
    });
});

describe('what happens meanwhile does not put another card under the mouse', () => {
    it.each([['folded', false], ['with the list open', true]] as const)('a more urgent approval arrives, %s: the open card stays', (_how, listed) => {
        show([approval(5), approval(6)]);
        if (listed) more();
        const card = q('[data-approval-toast="appr_5"]');
        show([approval(5), approval(6), approval(1)]);
        expect([open(), corner()]).toEqual([['appr_5'], ['appr_5']]);
        expect(q('[data-approval-toast="appr_5"]')).toBe(card);
        if (!listed) expect(q('[data-toast-more]')!.textContent).toContain('+2');
    });

    it('a notice that ranks first arrives where three are drawn already: the open one stays', () => {
        show([notice(5), notice(6), notice(7)]);
        openLine('genie:ask:7');
        show([notice(5), notice(6), notice(7), notice(1, { priority: 'high' })]);
        expect(open()).toEqual(['genie:ask:7']);
    });

    it('another one is answered elsewhere: the open one stays', () => {
        show([approval(1), approval(2), notice(1)]);
        more();
        openLine('appr_2');
        show([approval(2)]);
        expect([open(), lines()]).toEqual([['appr_2'], []]);
    });

    it.each([['an approval', approval(2), 'allow'], ['a notice of Genie’s', notice(2), 'yes']] as const)('the open one is answered elsewhere: %s that comes up in its place takes no press at first, also where it was open before', (_what, next, option) => {
        vi.useFakeTimers();
        show([approval(1), next]);
        if (q('[data-toast-more]')) more();
        openLine(next.id); later();
        expect(button(next.id, option).disabled).toBe(false);
        openLine('appr_1'); later();
        show([next]);
        expect(open()).toEqual([next.id]);
        expect(button(next.id, option).disabled).toBe(true);
        act(() => { button(next.id, option).click(); });
        expect(answered).toEqual([]);
        later();
        act(() => { button(next.id, option).click(); });
        expect(answered).toEqual([[next.id, option]]);
    });

    it('a question with a form rests as well', () => {
        vi.useFakeTimers();
        const form: DeckItem = { ...approval(1, { id: 'q_form', agentId: 'a_gone', agentName: 'wren', title: 'Region' }), answer: { kind: 'form', fields: 1, questions: [{ header: 'Region', question: 'Which region?', options: [{ label: 'The first' }, { label: 'The second' }] }] } };
        show([form]);
        const submit = () => q<HTMLButtonElement>('[data-action="deck-submit"]')!;
        act(() => { q('[data-toast-id="q_form"] button[data-question-option]')!.click(); });
        expect(submit().disabled).toBe(true);
        later();
        expect(submit().disabled).toBe(false);
    });

    it('an answer the host refused opens its card, also behind "+N more"', () => {
        const items = [approval(1), approval(2)];
        show([items[1]!]);
        show(items, { refused: { key: sentKey(items[0]!), reason: 'The disk is full.', note: '' } });
        expect(open()).toEqual(['appr_1']);
        expect(q('[data-approval-refusal]')!.textContent).toContain('The disk is full.');
    });
});
