// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import type { DeployPlanView } from '../src/core/deploy-view.js';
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
const corner = () => all('[data-toast-corner]').map((e) => e.getAttribute('data-toast-id'));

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
    it.each([['folded', false], ['with the list open', true]] as const)('an approval that ranks before it arrives, %s: the open card stays', (_how, listed) => {
        show([approval(5), approval(6)]);
        if (listed) more();
        const card = q('[data-approval-toast="appr_5"]');
        show([approval(5), approval(6), approval(1)]);
        expect([open(), corner()]).toEqual([['appr_5'], ['appr_5']]);
        expect(q('[data-approval-toast="appr_5"]')).toBe(card);
        // As urgent as the open one, it waits behind it like the other.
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

describe('something more urgent behind the open card', () => {
    const plan = (n: number) => approval(n, { blocking: false });
    /** The lines in the order they are seen, from the open card up. */
    const above = () => all('[data-toast-line]').map((e) => ({ id: e.getAttribute('data-toast-line'), first: e.closest('[data-toast-id]')!.classList.contains('-order-1') })).sort((a, b) => Number(b.first) - Number(a.first)).map((l) => l.id);

    it('is a line at once, never in "+N more"; it looks urgent and says so', () => {
        show([plan(1), plan(2), plan(3)]);
        show([plan(1), plan(2), plan(3), approval(9), approval(8)]);
        expect([open(), above()]).toEqual([['appr_1'], ['appr_8', 'appr_9']]);
        const line = q('[data-toast-line="appr_9"]')!;
        expect([line.hasAttribute('data-urgent'), line.textContent!.startsWith('Urgent: ')]).toEqual([true, true]);
        expect(q('[data-toast-more]')!.textContent).toContain('+2');
        openLine('appr_9');
        expect(open()).toEqual(['appr_9']);
    });

    it('stands before the lines of every other kind', () => {
        show([notice(1), notice(2)]);
        show([notice(1), notice(2), approval(9)]);
        expect([open(), above()]).toEqual([['genie:ask:1'], ['appr_9', 'genie:ask:2']]);
        // Both stacks are in the one order of the column: neither is a box of its own.
        for (const stack of ['[data-approval-toasts]', '[data-notice-toasts]']) expect(q(stack)!.classList.contains('contents'), stack).toBe(true);
    });

    it('a notice past the third is a line as well', () => {
        show([notice(1), notice(2), notice(3), notice(4)]);
        show([notice(1), notice(2), notice(3), notice(4), notice(9, { priority: 'high' }), notice(8, { priority: 'high' })]);
        expect(open()).toEqual(['genie:ask:1']);
        expect(above().slice(0, 2)).toEqual(['genie:ask:8', 'genie:ask:9']);
    });

    it('CONTROL: one that is as urgent is a line like the others, and does not say it', () => {
        show([notice(1), notice(2)]);
        expect([q('[data-toast-line="genie:ask:2"]')!.hasAttribute('data-urgent'), q('[data-toast-line="genie:ask:2"]')!.textContent]).toEqual([false, 'Genie asks number 2']);
    });
});

describe('answers that rest', () => {
    it('look it, are told so, and stand where they will be', () => {
        vi.useFakeTimers();
        show([notice(1)]);
        const at = button('genie:ask:1', 'yes'), words = at.className;
        // `disabled` is what a screen reader says, and what takes no Enter and no Space.
        expect([at.disabled, at.textContent]).toEqual([true, 'Do 1']);
        later();
        expect([button('genie:ask:1', 'yes') === at, at.disabled, at.className]).toEqual([true, false, words]);
    });
});

describe('what a person writes in a card', () => {
    const plan: DeployPlanView = { provider: 'digitalocean', account: 'Main team', service: 'web', environment: null, steps: [{ icon: 'trash-2', does: 'Destroy database', name: 'orders', detail: null, price: 'No cost', short: 'No cost', destroys: true, also: [] }], price: 'Nothing more a month', sources: [], pricesUrls: [], first: [], trial: null, why: 'The rules here.', keys: null, type: ['orders'] } as unknown as DeployPlanView;
    const write = (field: HTMLInputElement, words: string) => act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, words);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const note = () => q<HTMLInputElement>('[data-approval-toast="appr_2"] input[data-approval-note], [data-approval-toast="appr_2"] [data-approval-note] input');
    const beginNote = (words: string) => { act(() => { q('[data-approval-toast="appr_2"] [data-approval-note-open]')!.click(); }); write(note()!, words); };

    it('a note is there again after "Show fewer" put its card behind "+N more"', () => {
        show([approval(1), approval(2)]);
        more();
        openLine('appr_2');
        beginNote('only on Mondays');
        openLine('appr_1');
        act(() => { q('[data-toast-fewer]')!.click(); });
        expect(q('[data-approval-toast="appr_2"]')).toBeNull();
        more();
        openLine('appr_2');
        expect(note()!.value).toBe('only on Mondays');
    });

    it('so is a typed name; and what was written for one request is not in the next of the same agent', () => {
        const asks = (request: string) => approval(2, { id: 'approval:a_kai', request, deploy: plan } as Partial<DeckItem>), field = () => q<HTMLInputElement>('[data-approval-toast="approval:a_kai"] input[data-deploy-type], [data-approval-toast="approval:a_kai"] [data-deploy-type] input')!;
        show([approval(1), asks('r1')]);
        more();
        openLine('approval:a_kai');
        write(field(), 'orders');
        openLine('appr_1');
        act(() => { q('[data-toast-fewer]')!.click(); });
        more();
        openLine('approval:a_kai');
        expect(field().value).toBe('orders');
        openLine('appr_1');
        act(() => { q('[data-toast-fewer]')!.click(); });
        show([approval(1), asks('r2')]);
        more();
        openLine('approval:a_kai');
        expect(field().value).toBe('');
    });

    it.each([['a letter', 'a'], ['Enter', 'Enter'], ['Space', ' ']])('its card is answered elsewhere meanwhile: %s typed on goes nowhere, until the person stops or presses something', (_name, key) => {
        vi.useFakeTimers();
        const heard: string[] = [], hears = (e: KeyboardEvent) => { heard.push(e.key); };
        window.addEventListener('keydown', hears);
        try {
            const press = () => { const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }); act(() => { (document.activeElement ?? document.body).dispatchEvent(e); }); return e.defaultPrevented; };
            show([approval(2), approval(3)]);
            // What the Dashboard itself does with the key while nobody types.
            const usual = press();
            expect(heard.splice(0)).toEqual([key]);
            more();
            beginNote('and');
            act(() => { note()!.focus(); });
            later();
            show([approval(3)]);
            expect(open()).toEqual(['appr_3']);
            expect(q('[data-approval-toast="appr_3"]')!.contains(document.activeElement)).toBe(false);
            expect([press(), press(), heard, answered]).toEqual([true, true, [], []]);
            act(() => { vi.advanceTimersByTime(1_100); });
            expect([press(), heard]).toEqual([usual, [key]]);
        } finally { window.removeEventListener('keydown', hears); }
    });

    it('CONTROL: with nobody typing in it, keys are heard at once', () => {
        const heard: string[] = [], hears = (e: KeyboardEvent) => { heard.push(e.key); };
        window.addEventListener('keydown', hears);
        show([approval(2), approval(3)]);
        show([approval(3)]);
        act(() => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true })); });
        window.removeEventListener('keydown', hears);
        expect(heard).toEqual(['a']);
    });
});

/**
 * A CARD HIGHER THAN ITS ROOM, as in a window of 480 at a zoom of 125 %. The column is laid out from its bottom, as the browser does it for
 * `flex-col-reverse`: at a scrollTop of 0 the END of the open card is in view.
 */
describe('a card that is higher than its room', () => {
    const room = { high: 389, card: 499, line: 0 };
    const column = () => q('[data-toast-column]')!;
    const top = () => Math.round(q('[data-toast-corner]')!.getBoundingClientRect().top);
    const byPerson = (to: number) => act(() => { column().dispatchEvent(new Event('wheel', { bubbles: true })); column().scrollTop = to; column().dispatchEvent(new Event('scroll')); });
    const drawnAgain = () => act(() => { for (const tell of [...watching]) tell(); });
    beforeEach(() => {
        Object.assign(room, { high: 389, card: 499, line: 0 });
        vi.useFakeTimers();
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            const at = (y: number, height: number) => ({ x: 0, y, left: 0, right: 300, width: 300, top: y, bottom: y + height, height, toJSON: () => null }) as DOMRect;
            const scrolled = this.closest<HTMLElement>('[data-toast-column]')?.scrollTop ?? 0;
            if (this.hasAttribute('data-toast-column')) return at(0, room.high);
            if (this.closest('[data-toast-corner]')) return at(room.high - room.card - scrolled, room.card);
            // It stays at the top edge while the card behind it is scrolled.
            if (this.hasAttribute('data-urgent')) return at(0, room.line);
            return at(0, 0);
        });
    });

    it('CONTROL: laid out as the browser does, its end is what stands in view', () => {
        show([approval(1)]);
        column().scrollTop = 0;
        expect(top()).toBe(-110);
    });
    it('opens at its top, and can be answered once it has rested', () => {
        show([approval(1)]);
        expect(top()).toBe(0);
        expect(button('appr_1', 'allow').disabled).toBe(true);
        later();
        expect(button('appr_1', 'allow').disabled).toBe(false);
    });
    it('so does the one a line opens', () => {
        show([approval(1), approval(2)]);
        byPerson(0);
        openLine('appr_2'); later();
        expect([corner(), top()]).toEqual([['appr_2'], 0]);
    });
    it('drawn higher a moment later, it is at its top again; not once the person has moved it', () => {
        room.card = 300;
        show([approval(1)]);
        room.card = 499; drawnAgain();
        expect(top()).toBe(0);
        byPerson(-50); room.card = 520; drawnAgain();
        expect(column().scrollTop).toBe(-50);
    });
    it('moved without a hand on it, as a screen reader does, it stays where it was moved to', () => {
        show([approval(1)]); later();
        act(() => { column().scrollTop = -20; column().dispatchEvent(new Event('scroll')); });
        drawnAgain();
        expect(column().scrollTop).toBe(-20);
    });
    it('what was jumped over holds the answers until it has been in view', () => {
        room.card = 1000;
        show([approval(1)]); later();
        expect([top(), button('appr_1', 'allow').disabled]).toEqual([0, false]);
        byPerson(0);
        expect(button('appr_1', 'allow').disabled).toBe(true);
        for (const to of [-611, -300, 0]) byPerson(to);
        expect([top(), button('appr_1', 'allow').disabled]).toEqual([-611, false]);
    });
    it('the keyboard reaches the answers from the title in one step: where the focus goes counts as seen', () => {
        room.card = 1000;
        show([approval(1)]); later();
        act(() => { button('appr_1', 'allow').focus(); column().scrollTop = 0; column().dispatchEvent(new Event('scroll')); });
        expect([top(), button('appr_1', 'allow').disabled, document.activeElement === button('appr_1', 'allow')]).toEqual([-611, false, true]);
        act(() => { button('appr_1', 'allow').click(); });
        expect(answered).toEqual([['appr_1', 'allow']]);
    });
    it('a focus that a mouse set does not: what it jumped over still holds the answers', () => {
        room.card = 1000;
        show([approval(1)]); later();
        act(() => { const to = button('appr_1', 'allow'); to.dispatchEvent(new Event('pointerdown', { bubbles: true })); to.focus(); column().scrollTop = 0; column().dispatchEvent(new Event('scroll')); });
        expect(button('appr_1', 'allow').disabled).toBe(true);
    });
    it('the focus on the card itself, which Genie sets when a line is pressed, says nothing of what was seen', () => {
        room.card = 1000;
        show([approval(1), approval(2)]); later();
        openLine('appr_2'); later(); byPerson(0);
        expect(button('appr_2', 'allow').disabled).toBe(true);
    });
    it('one that fits is never held, wherever the column stands', () => {
        room.card = 380;
        show([approval(1)]); later();
        for (const to of [-300, 0, 120, -20]) { byPerson(to); expect([to, button('appr_1', 'allow').disabled]).toEqual([to, false]); }
    });
    it('a line of something more urgent stays at the top edge, and the card opens below it', () => {
        show([approval(1)]); later(); byPerson(0);
        room.line = 28;
        const deploy = approval(5, { priority: 'urgent' });
        show([approval(1), deploy]);
        const line = q('[data-toast-line="appr_5"]')!;
        expect([line.hasAttribute('data-urgent'), line.closest('[data-toast-fold]')!.classList.contains('sticky'), column().scrollTop]).toEqual([true, true, 0]);
    });
    it('opened while such a line stands there, its title is not under it', () => {
        room.line = 28;
        show([approval(1), approval(2), approval(5, { priority: 'urgent' })]);
        openLine('appr_2');
        expect(q('[data-urgent]')).not.toBeNull();
        expect(top()).toBe(28);
    });
});
