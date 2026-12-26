// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Approval } from '../src/core/approval.js';
import { AUTONOMY_UNTRUSTED } from '../src/core/agent-ops.js';
import type { DeckItem } from '../src/core/deck.js';
import { ApprovalHold, ApprovalHoldContext } from '../src/renderer/approval-hold.js';
import { useApprovalToasts } from '../src/renderer/components/ApprovalToasts.js';
import { ApprovalCard, type ApprovalCardProps } from '../src/renderer/components/ApprovalCard.js';

/**
 * AN APPROVAL'S BUTTONS STAY UNDER THE MOUSE (Tynn #1332): what became of an answer is said where it does not move them, and a
 * request that has just come up takes no press for its first half second. Where they stand on a real screen, before a press,
 * while it is sent and after a refusal, is measured by `scripts/approval-buttons-cdp.mjs`.
 */
const four: Approval = {
    question: 'npm test', request: 'req_a',
    options: [{ id: 'once', label: 'Allow once', tone: 'ok' }, { id: 'session', label: 'Allow for this session', tone: 'ok' }, { id: 'on', label: 'Reject and continue', tone: 'bad' }, { id: 'stop', label: 'Reject', tone: 'bad' }],
};
const next: Approval = { ...four, question: 'npm publish', request: 'req_b' };

let root: Root, host: HTMLDivElement, answered: string[], hold: ApprovalHold, frames: Map<number, FrameRequestCallback>, asked: number;
beforeEach(() => {
    vi.useFakeTimers();
    // A frame comes when a test says so: a slow computer's late, a hidden window's never.
    frames = new Map(); asked = 0;
    vi.stubGlobal('requestAnimationFrame', (then: FrameRequestCallback) => { frames.set(++asked, then); return asked; });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => { frames.delete(id); });
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); answered = []; hold = new ApprovalHold();
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); vi.useRealTimers(); });

const card = (over: Partial<ApprovalCardProps> & { approval: Approval }) => <ApprovalCard key={over.approval.request} answering={null} onAnswer={(id) => { answered.push(`${over.approval.request} ${id}`); }} {...over} />;
const show = (...cards: ReactNode[]): void => act(() => root.render(<ApprovalHoldContext.Provider value={hold}>{cards.map((c, i) => <div key={i} data-at={i}>{c}</div>)}</ApprovalHoldContext.Provider>));
const button = (id: string, at = 0) => host.querySelector<HTMLButtonElement>(`[data-at="${at}"] [data-approval-option="${id}"]`)!;
const off = (at = 0): boolean[] => four.options.map((o) => button(o.id, at).disabled);
const later = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms); }); };
const frame = (): void => { act(() => { const now = [...frames.values()]; frames.clear(); for (const then of now) then(performance.now()); }); };
/** The second frame says that the first is on the screen. */
const painted = (): void => { frame(); frame(); };
const rested = (): void => { painted(); later(500); };
const ALL = [true, true, true, true], NONE = [false, false, false, false];

describe('what became of an answer', () => {
    const order = (): string[] => [...host.querySelectorAll('[data-approval-sending], [data-approval-refusal], [data-approval-note], [data-approval-actions]')]
        .map((el) => (el.hasAttribute('data-approval-actions') ? 'buttons' : el.hasAttribute('data-approval-note') ? 'note' : 'said')).filter((x, i, all) => x !== all[i - 1]);
    for (const [what, state] of [['on its way', { answering: 'once' }], ['refused', { refusal: 'Not answered: the disk is full.' }]] as const) {
        it(`${what}: above the note and the buttons of a card that grows upwards, below those of any other`, () => {
            show(card({ approval: four, growsUp: true, ...state }));
            expect(order()).toEqual(['said', 'note', 'buttons']);
            show(card({ approval: four, ...state }));
            expect(order()).toEqual(['note', 'buttons', 'said']);
        });
    }

    it('the button that turns has all it had before, and what turns takes no room in it', () => {
        show(card({ approval: four }));
        const before = button('once').textContent;
        show(card({ approval: four, answering: 'once' }));
        expect(button('once').textContent).toBe(before);
        expect(button('once').getAttribute('aria-busy')).toBe('true');
        const turns = button('once').querySelector('.animate-spin');
        expect(turns?.parentElement).toBe(button('once'));
        expect(button('once').className).toContain('[&>.animate-spin]:absolute');
    });

    it('and it keeps its name for a screen reader: the word is only not seen while it turns', () => {
        // `hidden`, `aria-hidden`, `invisible` and the like would unname the button; no opacity does.
        const unnames = new Set(['hidden', 'invisible', 'collapse']);
        const unnamed = (): boolean => [button('once'), ...button('once').querySelectorAll('*')].filter((el) => el.textContent !== '')
            .some((el) => el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' || [...el.classList].some((c) => unnames.has(c)));
        const word = () => [...button('once').querySelectorAll('span')].find((el) => el.children.length === 0 && el.textContent === 'Allow once')!;
        show(card({ approval: four }));
        expect([unnamed(), word().className]).toEqual([false, '']); // CONTROL
        show(card({ approval: four, answering: 'once' }));
        expect([unnamed(), button('once').textContent, word().className]).toEqual([false, 'Allow onceA', 'opacity-0']);
    });
});

describe('the letters', () => {
    const letters = (): (string | null)[] => four.options.map((o) => button(o.id).querySelector('[data-key-hint]')?.textContent ?? null);
    it('stand on the one button each presses', () => {
        show(card({ approval: four }));
        expect(letters()).toEqual(['A', null, 'D', null]);
    });
    it('and on none where no letter answers: a notice, a row, a card told so', () => {
        for (const where of [{ flat: true }, { compact: true }, { keys: false }]) {
            show(card({ approval: four, ...where }));
            expect(letters()).toEqual([null, null, null, null]);
        }
    });
});

describe('a request that comes while Do Not Disturb is on', () => {
    it('is never drawn as a notice, not for one draw: its card in the chat and on the page would go and come back', () => {
        const asks: DeckItem = { id: 'approval:kai', source: 'agent-question', agentId: 'kai', agentName: 'kai', workspaceId: null, title: 'npm test', request: 'req_a', blocking: true, priority: 'normal', at: 1, answer: { kind: 'inline', options: four.options }, forwardedFrom: null };
        const drawn = (quiet: boolean): (readonly string[])[] => {
            const views: (readonly string[])[] = [];
            const Stack = ({ items }: { items: readonly DeckItem[] }) => { views.push(useApprovalToasts(items, quiet).view.ids); return null; };
            const none: readonly DeckItem[] = [], one: readonly DeckItem[] = [asks];
            act(() => root.render(<Stack key={String(quiet)} items={none} />));
            act(() => root.render(<Stack key={String(quiet)} items={one} />));
            return views;
        };
        expect(drawn(true).filter((ids) => ids.length > 0)).toEqual([]);
        expect(drawn(false).at(-1)).toEqual(['approval:kai']); // CONTROL
    });
});

describe('a press is for what the person saw', () => {
    it('a request that has just come up takes no answer for half a second, and then does', () => {
        show(card({ approval: four }));
        rested();
        expect(off()).toEqual(NONE); // CONTROL
        show(card({ approval: next }));
        expect(off()).toEqual(ALL);
        act(() => { button('once').click(); });
        painted();
        later(499);
        expect([off(), answered]).toEqual([ALL, []]);
        later(1);
        expect(off()).toEqual(NONE);
        act(() => { button('once').click(); });
        expect(answered).toEqual(['req_b once']);
    });

    it('the half second begins when it is on the screen: a slow first frame takes none of it', () => {
        show(card({ approval: four }));
        later(300);
        frame(); // It is about to be painted.
        later(300);
        frame(); // It has been.
        later(499);
        expect(off()).toEqual(ALL);
        later(1);
        expect(off()).toEqual(NONE);
    });

    it('and it begins again when another card of it comes up before it is over, for both', () => {
        show(card({ approval: four }));
        painted();
        later(400);
        show(card({ approval: four }), card({ approval: four, compact: true, heldAs: 'request:req_a' }));
        painted();
        later(499);
        expect([off(0), off(1)]).toEqual([ALL, ALL]);
        later(1);
        expect([off(0), off(1)]).toEqual([NONE, NONE]);
    });

    it('but a card that keeps coming back is live a second and a half after it first came up, and stays so', () => {
        for (let at = 0; at < 1_400; at += 200) {
            show(card({ approval: four }));
            painted();
            later(100);
            show(null);
            later(100);
        }
        show(card({ approval: four }));
        painted();
        later(99);
        expect(off()).toEqual(ALL);
        later(1);
        expect(off()).toEqual(NONE);
        show(null);
        show(card({ approval: four }));
        expect(off()).toEqual(NONE);
    });

    it('a window that is not seen draws no frame: there it is live after that second and a half', () => {
        show(card({ approval: four }));
        later(1_499);
        expect(off()).toEqual(ALL);
        later(1);
        expect(off()).toEqual(NONE);
        painted();
        later(2_000);
        expect(off()).toEqual(NONE);
    });

    it('once live it is live: a button held down stays on while cards of it, and of another request, come up', () => {
        show(card({ approval: four }));
        rested();
        const held = button('once');
        act(() => { held.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
        const stays = (): void => expect([button('once') === held, off(0)]).toEqual([true, NONE]);
        show(card({ approval: four }), card({ approval: four, compact: true, heldAs: 'request:req_a' }));
        stays();
        expect(off(1)).toEqual(NONE);
        show(card({ approval: four }), card({ approval: next }));
        stays();
        painted(); later(200);
        show(card({ approval: four }), null, card({ approval: next }));
        stays();
        painted(); later(200);
        stays();
        act(() => { held.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); held.click(); });
        expect(answered).toEqual(['req_a once']);
        // And what was taken stays taken while the next one comes back.
        show(card({ approval: four, answering: 'once' }), card({ approval: next }));
        rested();
        expect([answered, off(0), off(1)]).toEqual([['req_a once'], ALL, NONE]);
    });

    it('it rests once: drawn again, or in a second place, it is live at once', () => {
        show(card({ approval: four }));
        rested();
        show(null);
        show(card({ approval: four }), card({ approval: four, compact: true, heldAs: 'request:req_a' }));
        expect([off(0), off(1)]).toEqual([NONE, NONE]);
    });

    it('an answer pressed on one, every other one takes none for half a second: it may have moved under the mouse', () => {
        show(card({ approval: four }), card({ approval: next }));
        rested();
        expect([off(0), off(1)]).toEqual([NONE, NONE]); // CONTROL
        act(() => { button('once', 0).click(); });
        expect(off(1)).toEqual(ALL);
        act(() => { button('stop', 1).click(); });
        expect(answered).toEqual(['req_a once']);
        later(500);
        expect(off(1)).toEqual(NONE);
    });

    it('nor is a workspace trusted by that press', () => {
        const trusted = vi.fn(() => Promise.resolve({ ok: true }));
        show(card({ approval: { ...four, why: AUTONOMY_UNTRUSTED }, onTrustWorkspace: trusted }));
        const trust = () => host.querySelector<HTMLButtonElement>('[data-action="approval-trust-workspace"]')!;
        expect(trust().disabled).toBe(true);
        rested();
        expect(trust().disabled).toBe(false);
    });
});
