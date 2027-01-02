// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { answersAtOnce } from '../src/core/at-once.js';
import type { DeckItem } from '../src/core/deck.js';
import type { DeployPlanView } from '../src/core/deploy-view.js';
import { KEPT_DISK_OPEN_OPTION } from '../src/core/kept-files.js';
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
// A field that was typed in as its card went keeps the keys until something is pressed: not into the next test.
afterEach(() => { act(() => root.unmount()); window.dispatchEvent(new Event('pointerdown')); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.useRealTimers(); });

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

    it('a line says first whose it is, and not twice; both are whole on hover', () => {
        show([approval(1), approval(2, { title: 'node scripts/import.mjs', agentName: 'release-and-migrations' }), approval(3), { ...notice(1), agentName: 'wren', title: 'Label' } as DeckItem, notice(2)]);
        more();
        const line = (id: string) => q(`[data-toast-line="${id}"]`)!, whose = (id: string) => line(id).querySelector('[data-toast-line-who]')?.textContent ?? null;
        expect([line('appr_2').textContent, line('appr_2').title, whose('appr_2')]).toEqual(['release-and-migrations: node scripts/import.mjs', 'release-and-migrations: node scripts/import.mjs', 'release-and-migrations']);
        expect([line('genie:ask:1').title, whose('genie:ask:1')]).toEqual(['wren: Label', 'wren']);
        // It begins with the name already; and nobody but Genie asks.
        expect([line('appr_3').textContent, line('appr_3').title, whose('appr_3')]).toEqual(['kai wants to add service 3', 'kai wants to add service 3', null]);
        expect([line('genie:ask:2').textContent, whose('genie:ask:2')]).toEqual(['Genie asks number 2', null]);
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
        // The kit's button has a fill of its own under the mouse, one for each theme: the last word here is the line's.
        const fills = [...line.classList].filter((c) => /(^|:)bg-/.test(c)), of = (state: string) => fills.filter((c) => c.replace(/bg-.*$/, '') === state).map((c) => c.slice(state.length));
        for (const state of ['', 'dark:', 'hover:', 'dark:hover:']) expect([state, of(state).every((c) => c.includes('--warning')), of(state).length]).toEqual([state, true, 1]);
        expect([...line.classList].filter((c) => /hover:border-/.test(c))).toEqual(['hover:border-[var(--warning)]']);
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

    it('so is the choice that Genie manages the service from now on (Tynn #883)', () => {
        vi.useFakeTimers();
        const manage = { now: 'Deploy 4f2a91c to “web”', on: 'From now on Genie manages “web”', means: 'Agents deploy again.' };
        const asks = (request: string) => approval(2, { id: 'approval:a_kai', request, deploy: { ...plan, type: [], manage } } as Partial<DeckItem>), its = () => q('[data-approval-toast="approval:a_kai"] [data-deploy-manage]')!;
        const away = () => { openLine('appr_1'); act(() => { q('[data-toast-fewer]')!.click(); }); }, back = () => { more(); openLine('approval:a_kai'); };
        show([approval(1), asks('r1')]);
        back(); later();
        act(() => { its().querySelector<HTMLElement>('[role="switch"]')!.click(); });
        expect(its().getAttribute('data-deploy-manage')).toBe('on');
        away(); back();
        expect(its().getAttribute('data-deploy-manage')).toBe('on');
        // CONTROL: another request of the same agent starts with "once".
        away(); show([approval(1), asks('r2')]); back();
        expect(its().getAttribute('data-deploy-manage')).toBe('once');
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
 * THE COLUMN IS THE ONE THING THAT SCROLLS, and the answers stay at its lower edge. It is laid out from its bottom, as the browser does it for
 * `flex-col-reverse`: at a scrollTop of 0 the END of the open card is in view, and the answers stand where they belong. The layout is stated
 * here; that the browser makes it so is measured in the row.
 */
describe('a card that is higher than its room', () => {
    const room = { at: 0, high: 389, card: 499, foot: 60, line: 0, page: 0, step: 0, below: 0, alert: 0 };
    const column = () => q('[data-toast-column]')!;
    const card = () => q('[data-toast-corner]')!.querySelector<HTMLElement>(':scope > div')!;
    const top = () => Math.round(q('[data-toast-corner]')!.getBoundingClientRect().top) - room.at;
    const foot = () => Math.round(q('[data-toast-corner] [data-card-foot]')!.getBoundingClientRect().top);
    const allow = (id = 'appr_1') => button(id, 'allow').disabled;
    const allowOf = (option: string) => button('genie:ask:1', option).disabled;
    const onward = () => q<HTMLButtonElement>('[data-toast-corner] [data-action="card-read-on"]');
    const scrollTo = (to: number) => act(() => { column().scrollTop = to; column().dispatchEvent(new Event('scroll')); });
    const byPerson = (to: number) => { act(() => { column().dispatchEvent(new Event('wheel', { bubbles: true })); }); scrollTo(to); };
    /** A whole press: down and let go of. */
    const pressOn = (el: Element) => act(() => { for (const name of ['pointerdown', 'pointerup']) el.dispatchEvent(new Event(name, { bubbles: true })); });
    const drawnAgain = () => act(() => { for (const tell of [...watching]) tell(); });
    beforeEach(() => {
        Object.assign(room, { at: 0, high: 389, card: 499, foot: 60, line: 0, page: 0, step: 0, below: 0, alert: 0 });
        vi.useFakeTimers();
        vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
            const at = (y: number, height: number) => ({ x: 0, y, left: 0, right: 300, width: 300, top: y, bottom: y + height, height, toJSON: () => null }) as DOMRect;
            const cardTop = room.at + room.high - room.card - (this.closest<HTMLElement>('[data-toast-column]')?.scrollTop ?? 0);
            if (this.hasAttribute('data-toast-region')) return at(0, room.page);
            if (this.hasAttribute('data-toast-column')) return at(room.at, room.high);
            if (this.closest('[data-toast-corner]')) {
                if (this.hasAttribute('data-test-below')) return at(cardTop + room.below, 20);
                if (this.closest('[data-card-foot],[data-question-foot]')) { const own = cardTop + room.card - room.foot; return at(card().hasAttribute('data-foot-flows') ? own : Math.min(own, room.at + room.high - room.foot), room.foot); }
                return this.hasAttribute('data-read-end') ? at(cardTop, room.step) : at(cardTop, room.card);
            }
            // They stay at the top edge while the card behind them is scrolled.
            if (this.hasAttribute('data-toast-holds')) return at(room.at, room.alert);
            if (this.hasAttribute('data-urgent')) return at(room.at, room.line);
            return at(0, 0);
        });
    });

    it('CONTROL: laid out as the browser does, its end is what stands in view', () => {
        show([approval(1)]);
        column().scrollTop = 0;
        expect([top(), foot()]).toEqual([-110, 329]);
    });
    it('opens at its top with its answers at the lower edge; they are held, and say why, until all above them was in view', () => {
        show([approval(1)]); later();
        expect([top(), foot(), allow(), onward()?.textContent]).toEqual([0, 329, true, 'More to read']);
        byPerson(-60);
        expect([foot(), allow()]).toEqual([329, true]);
        byPerson(0);
        expect([foot(), allow(), onward()]).toEqual([329, false, null]);
        // Read once, they stay usable wherever it is scrolled to.
        byPerson(-110);
        expect([top(), allow()]).toEqual([0, false]);
    });
    it('a click on "More to read" goes on by one view, and that click does not count as having read', () => {
        room.card = 1000;
        show([approval(1)]); later();
        const press = () => act(() => { const b = onward()!; b.dispatchEvent(new Event('pointerdown', { bubbles: true })); b.focus(); b.click(); column().dispatchEvent(new Event('scroll')); });
        press();
        // 329 in view, less a line that is seen twice.
        expect([top(), allow()]).toEqual([-305, true]);
        press(); press();
        expect([top() <= -611, allow()]).toEqual([true, false]);
    });
    it('pressed with the mouse it goes once all was read; under the keyboard it keeps its place', () => {
        for (const detail of [1, 0]) {
            act(() => root.render(<></>)); room.card = 700;
            show([approval(1)]); later();
            const on = () => onward()!;
            act(() => { on().focus(); on().dispatchEvent(new MouseEvent('click', { bubbles: true, detail })); });
            byPerson(0);
            expect([detail, allow(), onward() !== null]).toEqual([detail, false, detail === 0]);
        }
    });
    it('so does the one a line opens', () => {
        show([approval(1), approval(2)]);
        byPerson(0);
        more(); openLine('appr_2'); later();
        expect([corner(), top(), allow('appr_2')]).toEqual([['appr_2'], 0, true]);
    });
    it('of a plan the first step is what has to be in view: nobody goes through every step', () => {
        const step = (name: string) => ({ icon: 'plus', does: 'Make service', name, detail: null, price: 'No cost', short: 'No cost', destroys: false, also: [] });
        const deploy = { provider: 'digitalocean', account: 'Main team', service: 'web', environment: null, steps: ['a', 'b', 'c'].map(step), price: 'Nothing more a month', sources: [], pricesUrls: [], first: [], trial: null, why: 'The rules here.', type: [] } as unknown as DeployPlanView;
        const plan = { ...approval(1), deploy } as DeckItem, approve = () => button('appr_1', 'approve').disabled;
        Object.assign(room, { card: 1000, step: 120 });
        show([plan]); later();
        expect([top(), approve(), onward()]).toEqual([0, false, null]);
        expect(q('[data-card-foot] [data-deploy-count]')!.textContent).toMatch(/^3 steps, [123] more below$/);
        // CONTROL: with the first step out of view they are held.
        act(() => root.render(<></>)); room.step = 400;
        show([plan]); later();
        expect([approve(), onward() !== null]).toEqual([true, true]);
    });
    it('more stands before the first step than there is room for: the answers are in view from the start, and held until that was read', () => {
        const step = { icon: 'plus', does: 'Make service', name: 'a', detail: null, price: 'No cost', short: 'No cost', destroys: false, also: [] };
        const lines = ['23 places look like a key:', ...Array.from({ length: 23 }, (_, i) => `line ${i + 1}`)];
        const deploy = { provider: 'digitalocean', account: 'Main team', service: 'web', environment: null, steps: [step], price: 'Nothing more a month', sources: [], pricesUrls: [], first: [], trial: null, why: 'The rules here.', type: [], keys: { looked: true, found: true, lines } } as unknown as DeployPlanView;
        Object.assign(room, { card: 1285, step: 900, page: 533 });
        show([{ ...approval(1), deploy } as DeckItem]); later();
        const held = () => [card().hasAttribute('data-foot-flows'), foot(), button('appr_1', 'approve').disabled];
        expect([top(), ...held()]).toEqual([0, false, 329, true]);
        byPerson(-600);
        expect(held()).toEqual([false, 329, true]);
        byPerson(-300);
        expect(held()).toEqual([false, 329, false]);
    });
    it('of two that are more urgent the nearer one stays at the edge, and the keyboard never comes to one that lies under it', () => {
        room.line = 28;
        show([approval(1)]); later();
        show([approval(1), approval(5, { priority: 'urgent' }), approval(6, { priority: 'urgent' })]); later();
        const lines = [...host.querySelectorAll<HTMLElement>('[data-urgent]')], stays = (line: HTMLElement) => line.closest('[data-toast-fold]')!.classList.contains('sticky');
        expect(lines.map(stays)).toEqual([true, false]);
        expect(lines.map((line) => line.classList.contains('scroll-mt-9'))).toEqual([false, true]);
    });
    it('what comes in or goes above it moves neither the card nor its answers', () => {
        room.card = 1000;
        show([approval(1), approval(2)]); later(); byPerson(-300);
        const was = [column().scrollTop, foot(), allow()];
        show([approval(1), approval(2), approval(3)]); drawnAgain();
        expect([column().scrollTop, foot(), allow()]).toEqual(was);
        room.line = 28;
        show([approval(1), approval(2), approval(3), approval(9, { priority: 'urgent' })]); drawnAgain();
        expect(q('[data-urgent]')).not.toBeNull();
        expect([column().scrollTop, foot(), allow()]).toEqual(was);
        show([approval(1)]); drawnAgain();
        expect([column().scrollTop, foot(), allow()]).toEqual(was);
    });
    it('the same when nobody has moved it yet', () => {
        room.card = 1000;
        show([approval(1)]); later();
        const was = column().scrollTop;
        room.line = 28;
        show([approval(1), approval(9, { priority: 'urgent' })]); drawnAgain();
        expect(column().scrollTop).toBe(was);
    });
    it('drawn higher, what the person reads stays where it is', () => {
        room.card = 300;
        show([approval(1)]);
        room.card = 499; drawnAgain();
        expect(top()).toBe(0);
        byPerson(-50); room.card = 520; drawnAgain();
        expect(top()).toBe(-60);
    });
    it('while the mouse is down on something, that stays under it, whatever is said above it meanwhile; else a press is lost', () => {
        show([approval(1)]); later(); byPerson(-50);
        const below = document.createElement('button'), at = () => Math.round(below.getBoundingClientRect().top), says = () => { room.card += 16; room.below += 16; drawnAgain(); };
        below.setAttribute('data-test-below', ''); room.below = 400; card().appendChild(below);
        const was = at();
        act(() => { below.dispatchEvent(new Event('pointerdown', { bubbles: true })); });
        says();
        expect(at()).toBe(was);
        // CONTROL: let go of, what is read stays where it is, and what is below gives way.
        act(() => { window.dispatchEvent(new Event('pointerup')); });
        const read = top();
        says();
        expect([top(), at()]).toEqual([read, was + 16]);
    });
    it('the window is made larger or smaller: what stood at the top edge still does, and no line of it is cut', () => {
        show([approval(1)]); later();
        pressOn(q('[data-approval-question]')!);
        Object.assign(room, { at: 40, high: 399 }); drawnAgain();
        expect(top()).toBe(0);
        byPerson(-50);
        const was = top();
        Object.assign(room, { at: 10, high: 389 }); drawnAgain();
        expect([was < 0, top()]).toEqual([true, was]);
    });
    it('a line that the keyboard comes to is not left under the one that stays at the top edge', () => {
        show([approval(1)]); show([approval(1), approval(2), approval(5, { priority: 'urgent' })]); more();
        expect([q('[data-toast-line="appr_2"]')!.className.includes('scroll-mt-9'), q('[data-urgent]')!.className.includes('scroll-mt-9')]).toEqual([true, false]);
    });
    it('one that fits is opened while the column stands scrolled: it is brought in view whole, its answers too', () => {
        const brought: (Element | null)[] = [];
        HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) { brought.push(this); };
        try {
            show([approval(1), approval(2), approval(3)]); later(); more();
            Object.assign(room, { high: 327, card: 238 });
            scrollTo(-160); openLine('appr_2');
            expect([top(), brought.length, brought[0] === card()]).toEqual([249, 1, true]);
            // CONTROL: in view whole already, it is not moved.
            brought.length = 0; scrollTo(0); openLine('appr_3');
            expect([top(), brought]).toEqual([89, []]);
        } finally { delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView; }
    });
    describe('a notice that only tells is answered at once, opened or not', () => {
        const says = (...options: { id: string; label: string; link?: string }[]) => notice(1, { answer: { kind: 'inline', options: options.map((o) => ({ tone: 'neutral' as const, ...o })) } });
        const DISMISS = { id: 'dismiss', label: 'Dismiss' };
        it('put it away, open the log, try again: no answer waits for what stands below', () => {
            room.card = 1000;
            show([says({ id: 'retry', label: 'Try again' }, { id: 'open-log', label: 'Open the log' }, DISMISS)]); later();
            expect([top(), ...all('[data-toast-corner] [data-approval-option]').map((b) => (b as HTMLButtonElement).disabled), onward()]).toEqual([0, false, false, false, null]);
            act(() => { button('genie:ask:1', 'dismiss').click(); });
            expect(answered).toEqual([['genie:ask:1', 'dismiss']]);
        });
        it('one whose button changes something is held, with all its buttons', () => {
            room.card = 1000;
            show([says({ id: 'trust', label: 'Trust' }, { id: 'not-now', label: 'Not now' })]); later();
            expect([allowOf('trust'), allowOf('not-now'), onward() !== null]).toEqual([true, true, true]);
            byPerson(-611); byPerson(-300); byPerson(0);
            expect([allowOf('trust'), allowOf('not-now')]).toEqual([false, false]);
        });
        it('the button decides, and one that nobody named is held', () => {
            const atOnce = (...options: { id: string; label: string; link?: string }[]) => answersAtOnce(says(...options)), one = (id: string, link?: string) => atOnce({ id, label: id, ...(link ? { link } : {}) }, DISMISS);
            expect(['dismiss', 'later', 'not-now', 'open-log', 'open-update-log', 'open-updates', 'report', KEPT_DISK_OPEN_OPTION, 'show', 'copy-detail', 'retry'].filter((id) => !one(id))).toEqual([]);
            expect(['approve', 'allow', 'trust', 'stop', 'restart', 'empty', 'runtime', 'untrack', 'write', 'save-chat', 'remove', 'tynn-sign-in', 'another'].filter((id) => one(id))).toEqual([]);
            // A page on GitHub; a site that is set up on the computer first.
            expect([one('open', 'https://github.com/acme/web/security/1'), one('open')]).toEqual([true, false]);
            // Nothing that an agent asks, whatever its button is called.
            expect(answersAtOnce({ ...approval(1), answer: { kind: 'inline', options: [{ ...DISMISS, tone: 'neutral' }] } })).toBe(false);
        });
    });
    it('a refused action of a notice is said with its buttons, over them, where it stays in view and moves none', () => {
        show([notice(1)], { formRefused: 'Genie still could not make the copy.' });
        const said = q('[data-deck-refusal="genie:ask:1"]')!, answers = q('[data-toast-corner] [data-approval-option]')!;
        expect([said.textContent, said.closest('[data-card-foot]') !== null, all('[data-deck-refusal]').length]).toEqual(['Genie still could not make the copy.', true, 1]);
        expect(said.compareDocumentPosition(answers) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    it('"Show all" in one that fitted shows it from its top', () => {
        room.card = 300;
        show([approval(1)]); later();
        pressOn(q('[data-approval-question]')!);
        room.card = 700; drawnAgain();
        expect([top(), foot(), allow()]).toEqual([0, 329, true]);
    });
    it('moved without a hand on it, as a screen reader does, it stays where it was moved to', () => {
        show([approval(1)]); later();
        scrollTo(-20); drawnAgain();
        expect(column().scrollTop).toBe(-20);
    });
    it('what was jumped over holds the answers until it has been in view', () => {
        room.card = 1000;
        show([approval(1)]); later();
        byPerson(0);
        expect(allow()).toBe(true);
        for (const to of [-611, -300, 0]) byPerson(to);
        expect([top(), allow()]).toEqual([-611, false]);
    });
    it('"More to read" goes back up to what was jumped over', () => {
        room.card = 1000;
        show([approval(1)]); later();
        byPerson(0);
        enter(onward()!);
        // The last line that was in view stands at the top once more.
        expect([top(), allow()]).toEqual([-305, true]);
        enter(onward()!);
        expect([top(), allow()]).toEqual([-610, false]);
    });
    /** As Enter does it on the button that has the focus. */
    const enter = (on: HTMLElement) => act(() => { on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); on.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); column().dispatchEvent(new Event('scroll')); });
    /** What a screen reader says of an answer besides its name. */
    const whyHeld = (answer: Element) => { const id = answer.getAttribute('aria-describedby'); return id === null ? null : document.getElementById(id)?.textContent ?? 'nothing there'; };
    it('the keyboard comes to "More to read" before the answers: the focus frees nothing, each press goes on by one view and keeps it, then they are free', () => {
        room.card = 1000;
        show([approval(1)]); later();
        const on = onward()!;
        expect(on.compareDocumentPosition(button('appr_1', 'allow')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        act(() => { on.focus(); });
        expect([allow(), document.activeElement === on, top()]).toEqual([true, true, 0]);
        const went: number[] = [];
        for (let i = 0; i < 9 && allow(); i += 1) { enter(on); went.push(top()); }
        expect([went, allow(), document.activeElement === on]).toEqual([[-305, -610], false, true]);
        act(() => { button('appr_1', 'allow').focus(); });
        expect([onward(), document.activeElement === button('appr_1', 'allow')]).toEqual([null, true]);
        act(() => { button('appr_1', 'allow').click(); });
        expect(answered).toEqual([['appr_1', 'allow']]);
    });
    it('the keyboard comes to a link far down in it: what was jumped over is not read', () => {
        room.card = 1000;
        show([approval(1)]); later();
        const link = document.createElement('button'); link.setAttribute('data-test-below', ''); room.below = 900; card().insertBefore(link, card().firstChild);
        act(() => { link.focus(); });
        scrollTo(0);
        expect([allow(), onward() !== null]).toEqual([true, true]);
    });
    it('the window that comes back gives the focus again to where it was, and that is no reading', () => {
        room.card = 1000;
        show([approval(1)]); later();
        const on = onward()!;
        act(() => { for (const name of ['pointerdown', 'pointerup']) on.dispatchEvent(new Event(name, { bubbles: true })); on.focus(); on.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); column().dispatchEvent(new Event('scroll')); });
        later();
        act(() => { window.dispatchEvent(new Event('blur')); });
        later();
        act(() => { window.dispatchEvent(new Event('focus')); on.dispatchEvent(new FocusEvent('focusin', { bubbles: true })); });
        expect([top(), allow()]).toEqual([-305, true]);
    });
    describe('a held answer says what was not in view yet', () => {
        const step = { icon: 'plus', does: 'Make service', name: 'a', detail: null, price: 'No cost', short: 'No cost', destroys: false, also: [] };
        const deploy = { provider: 'digitalocean', account: 'Main team', service: 'web', environment: null, steps: [step], price: 'Nothing more a month', sources: [], pricesUrls: [], first: [], trial: null, why: 'The rules here.', type: [] } as unknown as DeployPlanView;
        const question: DeckItem = { ...approval(1, { id: 'q_form', agentId: 'a_gone', agentName: 'wren', title: 'Region' }), answer: { kind: 'form', fields: 1, questions: [{ header: 'Region', question: 'Which region?', options: [{ label: 'The first' }, { label: 'The second' }] }] } };
        it.each([
            ['a request', approval(1), '[data-approval-option]', 'all of it', 1000],
            ['a notice of Genie’s', notice(1), '[data-approval-option]', 'all of it', 1000],
            ['a plan', { ...approval(1), deploy } as DeckItem, '[data-approval-option]', 'the first step', 400],
            ['a question', question, '[data-action="deck-submit"]', 'the first question', 400],
        ] as const)('%s', (_what, item, answers, what, step_) => {
            Object.assign(room, { card: 1000, step: step_ });
            show([item]); later();
            const all_ = all(`[data-toast-corner] ${answers}`);
            expect(all_.length).toBeGreaterThan(0);
            for (const one of all_) expect(whyHeld(one)).toBe(`You have not seen ${what} yet. Press “More to read”.`);
            for (const to of [-611, -300, 0]) byPerson(to);
            for (const one of all_) expect(whyHeld(one)).toBeNull();
        });
    });
    describe('the next request of the same agent', () => {
        const asks = (request: string, over: Partial<DeckItem> = {}) => approval(1, { id: 'approval:a_kai', request, ...over } as Partial<DeckItem>), off = () => allow('approval:a_kai');
        const readDown = () => { for (const to of [-611, -300, 0]) byPerson(to); };
        it('in the place of one that was read starts unread, at its top', () => {
            room.card = 1000;
            show([asks('r1')]); later(); readDown();
            expect([off(), top()]).toEqual([false, -611]);
            show([asks('r2')]);
            expect([off(), top()]).toEqual([true, 0]);
            later();
            expect([off(), top(), onward() !== null]).toEqual([true, 0, true]);
            readDown();
            expect(off()).toBe(false);
        });
        it('CONTROL: the same request drawn again stays read, where it was', () => {
            room.card = 1000;
            show([asks('r1')]); later(); readDown();
            show([asks('r1', { blocking: false })]); drawnAgain();
            expect([off(), top()]).toEqual([false, -611]);
        });
        it('a notice that says something else under the same name as well', () => {
            room.card = 1000;
            show([notice(1)]); later(); readDown();
            expect(allowOf('yes')).toBe(false);
            show([notice(1, { title: 'Genie asks something else', at: NOW + 99 })]); later();
            expect([allowOf('yes'), top()]).toEqual([true, 0]);
        });
    });
    it('the focus on the card itself, which Genie sets when a line is pressed, says nothing of what was seen', () => {
        room.card = 1000;
        show([approval(1), approval(2)]); later();
        more(); openLine('appr_2'); later(); byPerson(0);
        expect(allow('appr_2')).toBe(true);
    });
    it('one that fits is never held, wherever the column stands', () => {
        room.card = 380;
        show([approval(1)]); later();
        for (const to of [-300, 0, 120, -20]) { byPerson(to); expect([to, allow(), onward()]).toEqual([to, false, null]); }
    });
    it('neither A nor D answers it in the chat while its answers are held here', () => {
        const asked = { question: 'x', options: [], request: 'r1' } as unknown as Parameters<ApprovalHold['answers']>[0], item = approval(1, { id: 'approval:a_kai', request: 'r1' } as Partial<DeckItem>);
        room.card = 1000;
        show([item]); later();
        expect([hold.onScreen(asked), hold.answers(asked)]).toEqual([false, false]);
        for (const to of [-611, -300, 0]) byPerson(to);
        expect([hold.onScreen(asked), hold.answers(asked)]).toEqual([true, true]);
    });
    it('a line of something more urgent stays at the top edge, and a card opens below it', () => {
        room.line = 28;
        show([approval(1), approval(2), approval(5, { priority: 'urgent' })]);
        more(); openLine('appr_2');
        const line = q('[data-urgent]')!;
        expect([line.closest('[data-toast-fold]')!.classList.contains('sticky'), top()]).toEqual([true, 28]);
    });
    // What Genie says beside a card that waits is not pushed out of view by it, however the column is scrolled (Tynn #1768).
    const told = (id: string): AlertToast => ({ id, title: `atlas broke ${id}`, body: 'Codex is not installed' });
    const held = () => [column().hasAttribute('data-alert-held'), column().style.getPropertyValue('--toast-alert')];
    it('of Genie’s alerts the newest stays at the top edge, above a line of something more urgent, and a card opens below both', () => {
        Object.assign(room, { page: 900, line: 28, alert: 90, high: 584 });
        show([approval(1), approval(2), approval(5, { priority: 'urgent' })], { alerts: [told('t1'), told('t2')] });
        more(); openLine('appr_2');
        expect([held(), top()]).toEqual([[true, '98px'], 126]);
        expect(all('[data-toast-holds]').map((e) => e.getAttribute('data-toast-id'))).toEqual(['t2']);
        expect(q('[data-toast-holds]')!.className).toContain('[[data-alert-held]_&]:sticky');
        expect(q('[data-urgent]')!.closest('[data-toast-fold]')!.className).toContain('sticky top-[var(--toast-alert,0px)]');
        // The keyboard brings nothing under it.
        expect(column().style.scrollPaddingTop).toBe('98px');
    });
    it('nothing that lies under what stays at the top edge shows at its round corners', () => {
        Object.assign(room, { page: 900, line: 28, alert: 90, high: 584 });
        show([approval(1)]); show([approval(1), approval(5, { priority: 'urgent' }), approval(6, { priority: 'urgent' })], { alerts: [told('t1'), told('t2')] });
        const stays = [...host.querySelectorAll<HTMLElement>('[data-urgent]')].map((e) => e.closest<HTMLElement>('[data-toast-fold]')!);
        // As the page under them, in the corners alone: the box behind is as large as what is drawn in it.
        expect([q('[data-toast-holds]')!, ...stays].map((e) => e.className.split(' ').some((name) => name.endsWith('bg-[var(--bg-0)]')))).toEqual([true, true, false]);
    });
    it('what lies under that alert was not in view', () => {
        Object.assign(room, { page: 900, alert: 90, high: 487, card: 1000 });
        show([approval(1)], { alerts: [told('t1')] }); later();
        // Scrolled on so far that the lines after those read lie under the alert: they were jumped over.
        for (const to of [-271, 0]) byPerson(to);
        expect(allow()).toBe(true);
        // CONTROL: 20 px less far none is.
        for (const to of [-513, -291, -100, 0]) byPerson(to);
        expect(allow()).toBe(false);
    });
    it('it comes and goes, and nothing moves: the column is higher by as much, at its top', () => {
        Object.assign(room, { page: 900, card: 1000 });
        show([approval(1)]); later(); byPerson(-300);
        const was = [column().scrollTop, foot(), allow()];
        Object.assign(room, { alert: 90, at: -98, high: 487 });
        show([approval(1)], { alerts: [told('t1')] }); drawnAgain();
        expect([held()[0], column().scrollTop, foot(), allow()]).toEqual([true, ...was]);
        expect(column().className).toContain('50%+var(--toast-alert,0px)');
        Object.assign(room, { alert: 0, at: 0, high: 389 });
        show([approval(1)]); drawnAgain();
        expect([held(), column().scrollTop, foot(), allow()]).toEqual([[false, ''], ...was]);
    });
    it('the same where the person scrolled up to the lines over the card', () => {
        Object.assign(room, { page: 900, card: 1000 });
        show([approval(1)]); later(); byPerson(-700);
        const was = [column().scrollTop, top()];
        Object.assign(room, { alert: 90, at: -98, high: 487 });
        show([approval(1)], { alerts: [told('t1')] }); drawnAgain();
        expect([held()[0], column().scrollTop, top() - 98]).toEqual([true, ...was]);
    });
    it('in a window that has no room to be higher it scrolls with the rest and covers nothing', () => {
        Object.assign(room, { page: 540, alert: 90 });
        show([approval(1)], { alerts: [told('t1')] }); drawnAgain();
        expect([held(), top()]).toEqual([[false, ''], 0]);
        // CONTROL: one with room.
        room.page = 560; drawnAgain();
        expect(held()).toEqual([true, '98px']);
    });
    it('an alert, a line of something more urgent and high answers leave room to read, or the alert scrolls with the rest', () => {
        const step = { icon: 'plus', does: 'Make service', name: 'a', detail: null, price: 'No cost', short: 'No cost', destroys: false, also: [] };
        const deploy = { provider: 'digitalocean', account: 'Main team', service: 'web', environment: null, steps: [step], price: 'Nothing more a month', sources: [], pricesUrls: [], first: [], trial: null, why: 'The rules here.', type: [] } as unknown as DeployPlanView;
        // 456 px is the most the column takes of a page of 600: 120 of the alert, 36 of the line and 220 of the answers would leave 80.
        Object.assign(room, { page: 600, high: 456, line: 28, alert: 112, foot: 220, card: 1000, step: 400 });
        const plan = [{ ...approval(1), deploy } as DeckItem, approval(5, { priority: 'urgent' })], flows = () => card().hasAttribute('data-foot-flows');
        show(plan, { alerts: [told('t1')] }); more(); openLine('appr_1'); later();
        expect([held()[0], flows(), foot() - top() >= 200]).toEqual([false, false, true]);
        // Answers so high that the alert is not what takes the room stand after the text.
        room.foot = 300; drawnAgain();
        expect([held()[0], flows()]).toEqual([false, true]);
        // CONTROL: in a higher page all of it has its place.
        Object.assign(room, { page: 900, high: 756, foot: 220 }); drawnAgain();
        expect([held()[0], flows()]).toEqual([true, false]);
    });
    it('the column is as high as the answers with the least of the text need, six lines, also where half the page is less', () => {
        show([approval(1)]); drawnAgain();
        expect(column().style.getPropertyValue('--toast-least')).toBe('180px');
        expect(column().className).toContain('min-h-[round(down,min(100%-9rem,var(--toast-least,0px)),var(--toast-px,1px))]');
    });
    it('in a window with no room for both, the answers stand after the text and are pressed once it was read down to them', () => {
        Object.assign(room, { high: 150, page: 280, card: 499, foot: 60 });
        show([approval(1)]); later();
        expect([card().hasAttribute('data-foot-flows'), top(), foot() > 150]).toEqual([true, 0, true]);
        byPerson(0);
        expect([foot(), allow()]).toEqual([90, true]);
        for (const to of [-349, -230, -110, 0]) byPerson(to);
        expect(allow()).toBe(false);
        // CONTROL: with room for them they are at the edge.
        room.page = 900; drawnAgain();
        expect(card().hasAttribute('data-foot-flows')).toBe(false);
    });
    it('there no letter answers it either before its answers were in view', () => {
        const asked = { question: 'x', options: [], request: 'r1' } as unknown as Parameters<ApprovalHold['answers']>[0];
        Object.assign(room, { high: 150, page: 280, card: 499, foot: 60 });
        show([approval(1, { id: 'approval:a_kai', request: 'r1' } as Partial<DeckItem>)]); later();
        expect([foot() > 150, hold.answers(asked)]).toEqual([true, false]);
        // Its text is read to the end; what is said beside the answers is still below.
        for (const to of [-349, -230, -110, -60]) byPerson(to);
        expect(hold.answers(asked)).toBe(false);
        byPerson(0);
        expect(hold.answers(asked)).toBe(true);
    });
});

/**
 * THE ANSWERS STAND AT ONE PLACE, held at the column's edge or at the card's own end: then nothing of the card may be under them, no line of its
 * edge either. What the browser makes of it is measured in the rows, to a hundredth of a pixel.
 */
describe('nothing of a card is under its answers', () => {
    const classes = (el: Element) => el.className.split(' ');
    it('its edge is drawn over it and takes no room', () => {
        vi.useFakeTimers();
        show([approval(1)]); later();
        const box = q('[data-approval-toast]')!;
        expect(classes(box).filter((c) => /^border/.test(c))).toEqual([]);
        expect(classes(box)).toEqual(expect.arrayContaining(['relative', 'after:absolute', 'after:inset-0', 'after:border', 'after:pointer-events-none', 'p-3']));
        expect(classes(q('[data-card-foot]')!)).toEqual(expect.arrayContaining(['-mb-3', 'pb-3']));
    });
});

/** Never two scroll areas in each other (the reviewer, reading #1255): a card has none, whatever kind it is. */
describe('no card scrolls in the column', () => {
    const LONG = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join('\n');
    const form: DeckItem = { ...approval(1, { id: 'q_form', agentId: 'a_gone', agentName: 'wren', title: 'Region' }), answer: { kind: 'form', fields: 1, questions: [{ header: 'Region', question: LONG, options: [{ label: 'The first' }, { label: 'The second' }] }] } };
    const deploy = { provider: 'digitalocean', account: 'Main team', service: 'web', environment: null, steps: [{ icon: 'plus', does: 'Make service', name: 'a', detail: null, price: 'No cost', short: 'No cost', destroys: false, also: [] }], price: 'Nothing more a month', sources: ['x'], pricesUrls: [], first: [], trial: null, why: 'The rules here.', type: ['a'] } as unknown as DeployPlanView;
    it.each([
        ['a long command', [approval(1, { title: LONG })], []],
        ['a deployment plan', [{ ...approval(1), deploy } as DeckItem], []],
        ['a notice of Genie’s', [notice(1, { why: LONG, detail: LONG } as Partial<DeckItem>)], []],
        ['a question', [form], []],
        ['an alert that stays', [], [{ id: 'alert_1', title: 'kai', body: LONG, stays: true }]],
    ] as const)('%s', (_what, items, alerts) => {
        show(items, { alerts: alerts as readonly AlertToast[] });
        for (const open_ of all('[data-approval-show-all], [data-action="deck-expand"]')) act(() => { open_.click(); });
        const column = q('[data-toast-column]')!, scrolls = [column, ...column.querySelectorAll('*')].filter((e) => /(^|\s)overflow(-y)?-(auto|scroll)(\s|$)/.test(e.getAttribute('class') ?? ''));
        expect(open()).toHaveLength(1);
        expect(scrolls).toEqual([column]);
        // Its answers stay at the lower edge; an alert has its button beside its words.
        if (items.length > 0) expect(q('[data-toast-corner]')!.querySelector('[data-card-foot], [data-question-foot]')!.classList.contains('sticky')).toBe(true);
    });
});
