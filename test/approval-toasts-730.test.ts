import { describe, expect, it } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { EMPTY_TOASTS, TOAST_GAP, APPROVAL_LIMIT, limitStack, TOAST_WIDTH, isApprovalToast, toastBox, toastReducer, toastView, type ToastEvent, type ToastState } from '../src/core/approval-toasts.js';

/**
 * APPROVALS AS PERSISTENT LEFT TOASTS (Tynn #730; the owner, 2026-11-14): everything in the Deck waiting for an approval is
 * a toast, stacked bottom-left, one drawn plus "+N more" (Tynn #1255) that expands. It stays until answered — here, in the
 * agent's chat, or on another device — and then it leaves. Names are RFC 2606 fixtures.
 */
const T0 = 1_760_000_000_000;
const OPTIONS = [{ id: 'allow', label: 'Allow', tone: 'ok' as const }, { id: 'deny', label: 'Deny', tone: 'bad' as const }];

function approval(n: number, over: Partial<DeckItem> = {}): DeckItem {
    return {
        id: `appr_${n}`, source: 'agent-question', agentId: `a_${n}`, agentName: `agent${n}`, workspaceId: 'ws_shop', workspaceName: 'shop.example',
        title: `agent${n} wants to add a service`, blocking: true, priority: 'high', at: T0 + n * 1_000,
        answer: { kind: 'inline', options: OPTIONS }, forwardedFrom: null, ...over,
    };
}
const run = (events: ToastEvent[], from: ToastState = EMPTY_TOASTS): ToastState => events.reduce(toastReducer, from);
const items = (n: number): DeckItem[] => Array.from({ length: n }, (_, i) => approval(i + 1));

describe('which Deck items are toasts', () => {
    it('every approval — the queue’s (`appr_`), a provider’s own permission (`approval:`) — and nothing else', () => {
        const all: DeckItem[] = [
            approval(1),
            approval(2, { id: 'approval:agent_x' }),
            approval(3, { id: 'q_1', answer: { kind: 'form', fields: 1 } }),
            approval(4, { id: 'q_2' }),
            approval(5, { forwardedFrom: 'host.example' }),
            approval(6, { stale: 'agent-gone' }),
            approval(7, { id: 'msg_1', source: 'unread-dm' }),
        ];
        // COUNTED. A ForceTheQuestion (even a one-click one) has its own window; a forwarded one is answered on its host;
        // a stale one's agent no longer waits.
        expect(all.filter(isApprovalToast).map((i) => i.id)).toEqual(['appr_1', 'approval:agent_x']);
    });
});

describe('the stack: one, then "+N more" (Tynn #1255)', () => {
    it('one: drawn, nothing more; CONTROL: notices and alerts still draw three', () => {
        const view = toastView(run([{ kind: 'items', items: items(1), dnd: false }]), items(1));
        expect(APPROVAL_LIMIT).toBe(1);
        expect(limitStack(items(4), false).shown).toHaveLength(3);
        expect(view.shown).toHaveLength(1);
        expect(view.more).toBe(0);
        expect(view.total).toBe(1);
    });

    it('6 waiting: one drawn and "+5 more"; the most urgent first (blocking, priority, oldest)', () => {
        const five = [...items(5), approval(6, { blocking: false, priority: 'low', at: T0 - 1_000_000 })];
        const view = toastView(run([{ kind: 'items', items: five, dnd: false }]), five);
        expect(view.shown.map((i) => i.id)).toEqual(['appr_1']);
        expect(view.more).toBe(5);
        expect(view.total).toBe(6);
    });

    it('"+N more" expands to every toast, and collapses back; CONTROL: nothing to expand at 1', () => {
        const five = items(5);
        let state = run([{ kind: 'items', items: five, dnd: false }]);
        state = toastReducer(state, { kind: 'expand', on: true });
        let view = toastView(state, five);
        expect(view.expanded).toBe(true);
        expect(view.shown).toHaveLength(5);
        expect(view.more).toBe(0);
        state = toastReducer(state, { kind: 'expand', on: false });
        view = toastView(state, five);
        expect(view.shown).toHaveLength(1);
        expect(view.more).toBe(4);
        // Answering down to one folds the expansion away: it never reads "expanded" over a stack that fits.
        const last = items(1);
        const folded = toastReducer(toastReducer(run([{ kind: 'items', items: five, dnd: false }]), { kind: 'expand', on: true }), { kind: 'items', items: last, dnd: false });
        expect(toastView(folded, last).expanded).toBe(false);
        // And it stays folded: what comes later is one card and a count, not a list nobody opened (Tynn #1255).
        const later = toastView(toastReducer(folded, { kind: 'items', items: items(4), dnd: false }), items(4));
        expect([later.expanded, later.shown.length, later.more]).toEqual([false, 1, 3]);
    });
});

describe('persistent: it leaves only when the request does', () => {
    it('the same requests, snapshot after snapshot, are the same toasts — nothing expires', () => {
        const a = items(2);
        const first = run([{ kind: 'items', items: a, dnd: false }]);
        const later = run([{ kind: 'items', items: a, dnd: false }, { kind: 'items', items: [...a], dnd: false }], first);
        expect(toastView(later, a).ids).toEqual(['appr_1', 'appr_2']);
        expect(later).toBe(first);
    });

    it('resolved ELSEWHERE (the chat, another device, the host): the next snapshot lacks it and the toast leaves; CONTROL: the other stays', () => {
        const both = items(2);
        const state = run([{ kind: 'items', items: both, dnd: false }]);
        expect(toastView(state, both).total).toBe(2);
        const after = [both[1]!];
        const next = toastReducer(state, { kind: 'items', items: after, dnd: false });
        expect(toastView(next, after).shown.map((i) => i.id)).toEqual(['appr_2']);
    });
});

describe('Do Not Disturb', () => {
    const off = (state: ToastState, list: DeckItem[]) => toastReducer(state, { kind: 'items', items: list, dnd: false });
    it('on: nothing pops, the request waits on its agent’s row; off: what came meanwhile is there, the longest waiting first, the rest behind "+N more" (Tynn #1768)', () => {
        const a = items(2), all = items(3);
        const state = run([{ kind: 'items', items: a, dnd: true }, { kind: 'items', items: all, dnd: true }]);
        expect(toastView(state, all).total).toBe(0);
        const view = toastView(off(state, all), all);
        expect(view).toMatchObject({ total: 3, more: 2, expanded: false });
        const open = toastView(toastReducer(off(state, all), { kind: 'expand', on: true }), all).shown;
        expect(view.shown).toEqual([open[0]]);
        expect(open.map((i) => i.at)).toEqual(open.map((i) => i.at).sort((x, y) => x - y));
    });
    it('one that was answered elsewhere or taken back meanwhile does not appear', () => {
        const left = items(2).slice(1);
        const state = run([{ kind: 'items', items: items(2), dnd: true }, { kind: 'items', items: left, dnd: true }]);
        expect(toastView(off(state, left), left).ids).toEqual(left.map((i) => i.id));
        expect(toastView(off(run([{ kind: 'items', items: items(2), dnd: true }]), []), []).total).toBe(0);
    });
    it('turned on again, what stands stays and only what comes then waits', () => {
        const a = items(1), all = items(2);
        const state = toastReducer(off(run([{ kind: 'items', items: a, dnd: true }]), a), { kind: 'items', items: all, dnd: true });
        expect(toastView(state, all).ids).toEqual(a.map((i) => i.id));
        expect(toastView(off(state, all), all).total).toBe(2);
    });
});

describe('where the stack sits: bottom-left, never over the chat', () => {
    it('inside the page column, from the left edge, and never wider than the column less its margins', () => {
        for (const region of [1400, 900, 500, 340, 200]) {
            const box = toastBox(region);
            expect(box.left).toBe(TOAST_GAP);
            expect(box.bottom).toBe(TOAST_GAP);
            expect(box.width).toBeLessThanOrEqual(TOAST_WIDTH);
            // The right edge stays inside the column, with the gap: a toast cannot reach the chat dock beyond it.
            expect(box.left + box.width).toBeLessThanOrEqual(Math.max(region - TOAST_GAP, box.left + 1));
        }
        // CONTROL: a wide column gets the full width, so the clamp is not a constant.
        expect(toastBox(1400).width).toBe(TOAST_WIDTH);
        expect(toastBox(340).width).toBeLessThan(TOAST_WIDTH);
    });

    it('a toast and the chat dock never overlap, for any page width and dock width', () => {
        for (const row of [1600, 1200, 900]) for (const dock of [320, 420, 560]) {
            const column = row - 220 - dock; // the page column: the row less the rail and the dock
            const box = toastBox(column);
            const toastRight = 220 + box.left + box.width;
            expect(toastRight).toBeLessThanOrEqual(row - dock);
        }
    });
});

describe('what a toast carries', () => {
    it('the view lists every id a toast carries (drawn or behind "+N more"), and not one held back by Do Not Disturb', () => {
        const five = items(5);
        const view = toastView(run([{ kind: 'items', items: five, dnd: false }]), five);
        expect(view.shown).toHaveLength(1);
        expect(view.ids).toEqual(['appr_1', 'appr_2', 'appr_3', 'appr_4', 'appr_5']);
        const held = toastView(run([{ kind: 'items', items: five, dnd: true }]), five);
        expect(held.ids).toEqual([]);
    });
});
