import { isApprovalToast, limitStack, TOAST_LIMIT } from './approval-toasts.js';
import { deckBand, noticeClass, ranOut, type DeckItem } from './deck.js';
import { HOST_ERROR_DECK_PREFIX } from './host-errors.js';

/**
 * GENIE'S OWN NOTICES COME TO THE PERSON (Tynn #1068; the owner, 2026-11-26: "these genie notifications are still showing at
 * the bottom of the dashboard … Something like this should be a toast"; 2026-12-16, on a hosts-file permission ask found
 * folded in the Dashboard's Genie row: "Anything I need to act on should never be buried in a notice I have to hunt for").
 *
 * Pure: what the notice stack holds and what each event does to it. The component (renderer/components/NoticeToasts.tsx)
 * draws this; the Shell places it in the one bottom-left toast column, beside the approvals (Tynn #730).
 *
 * - WHAT TOASTS: every item of Genie's own (`source: 'genie'`), and every item with no agent row on the Dashboard to sit on
 *   (it belongs to no agent, or its agent is not on the board) — the Dashboard's "Genie · items that belong to no agent"
 *   row is gone, so this is where they are. Never an approval: those have their own toast (core/approval-toasts.ts).
 * - TWO CLASSES (core/deck.ts `noticeClass`, declared by every producer):
 *   - ACTION NEEDED stays until it is answered — its own buttons, the Deck's one answer path — and counts on the Needs-you
 *     badge and sounds `genieneeds` (core/alert-diff.ts). It never expires.
 *   - INFO is drawn for NOTICE_INFO_MS, then the window puts it away (its Dismiss answered, so it leaves the host too and
 *     no row is left behind). It never counts as waiting.
 * - ORDER: action first, then the Deck's own rank. Three drawn, the rest "+N more" (`limitStack`, the column's one rule).
 * - DO NOT DISTURB: nothing pops. An ACTION arrival is held behind "+N more" — still counted, one click away; an INFO
 *   arrival waits, not drawn and not counted. When it goes off, both are drawn as if they had just come (Tynn #1768), and only
 *   then does an INFO one's time start (Tynn #1342).
 */

/** How long an INFO notice is drawn before the window puts it away. */
export const NOTICE_INFO_MS = 12_000;

/**
 * Whether the window also answers its Dismiss then, which takes it from the host. Not an error the host survived (Tynn #1362):
 * everyone with full control is shown it, and one window's time says nothing of what the others saw. A person's Dismiss clears it.
 */
export function dismissedByTime(item: DeckItem): boolean {
    return !item.id.startsWith(HOST_ERROR_DECK_PREFIX) && item.answer.kind === 'inline' && item.answer.options.some((o) => o.id === 'dismiss');
}

export interface NoticeState {
    /** Every notice id seen so far, so an arrival is told from one that was already there. */
    readonly seen: readonly string[];
    /** ACTION arrivals while Do Not Disturb is on: until it goes off, behind "+N more", not drawn as cards. */
    readonly held: readonly string[];
    /** INFO arrivals while Do Not Disturb is on: not drawn and not counted until it goes off, so their time has not started. */
    readonly waiting: readonly string[];
    /** INFO notices whose time is up: never drawn again. */
    readonly expired: readonly string[];
    /** "+N more" opened: every live notice drawn, the held ones too. */
    readonly expanded: boolean;
}

export const EMPTY_NOTICES: NoticeState = { seen: [], held: [], waiting: [], expired: [], expanded: false };

export type NoticeEvent =
    | { kind: 'items'; items: readonly DeckItem[]; onBoard: ReadonlySet<string>; dnd: boolean }
    | { kind: 'expand'; on: boolean }
    | { kind: 'expire'; id: string };

/** A notice toast: Genie's own, or with no agent row to sit on; never an approval (it has its own toast), nor what is only listed. */
export function isNoticeToast(item: DeckItem, onBoard: ReadonlySet<string>): boolean {
    if (isApprovalToast(item) || item.listed !== undefined) return false;
    return item.source === 'genie' || item.agentId === null || !onBoard.has(item.agentId);
}

/** The notices, action first, then the Deck's rank. */
function notices(items: readonly DeckItem[], onBoard: ReadonlySet<string>): DeckItem[] {
    const ranked = deckBand(items).filter((i) => isNoticeToast(i, onBoard));
    return [...ranked.filter((i) => noticeClass(i) === 'action'), ...ranked.filter((i) => noticeClass(i) === 'info')];
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

export function noticeReducer(state: NoticeState, event: NoticeEvent): NoticeState {
    switch (event.kind) {
        case 'items': {
            const list = notices(event.items, event.onBoard);
            const ids = list.map((i) => i.id);
            const present = new Set(ids);
            const arrivals = list.filter((i) => !state.seen.includes(i.id));
            const held = event.dnd ? [...state.held.filter((id) => present.has(id)), ...arrivals.filter((i) => noticeClass(i) === 'action').map((i) => i.id)] : [];
            const waiting = event.dnd ? [...state.waiting.filter((id) => present.has(id)), ...arrivals.filter((i) => noticeClass(i) === 'info').map((i) => i.id)] : [];
            const expired = state.expired.filter((id) => present.has(id));
            const next: NoticeState = { seen: ids, held, waiting, expired, expanded: state.expanded };
            const folded = { ...next, expanded: next.expanded && noticeView(next, event.items, event.onBoard).total > 0 };
            // The same state back when nothing changed, so a re-render with an equal list is not a new state (no loop).
            return same(folded.seen, state.seen) && same(folded.held, state.held) && same(folded.waiting, state.waiting) && same(folded.expired, state.expired) && folded.expanded === state.expanded ? state : folded;
        }
        case 'expand':
            return event.on === state.expanded ? state : { ...state, expanded: event.on };
        case 'expire':
            return state.expired.includes(event.id) ? state : { ...state, expired: [...state.expired, event.id] };
    }
}

/** What the stack draws. */
export interface NoticeStackView {
    /** The cards drawn: action first, then the Deck's rank. */
    readonly shown: readonly DeckItem[];
    /** How many more wait behind "+N more" (the held ones included). 0 when expanded or when everything fits. */
    readonly more: number;
    /** How many live notices there are in all. */
    readonly total: number;
    readonly expanded: boolean;
    /** The INFO cards drawn now: the ones the window times out. Not a request that ran out: that stays until it is dismissed. */
    readonly timed: readonly string[];
}

export function noticeView(state: NoticeState, items: readonly DeckItem[], onBoard: ReadonlySet<string>, always?: (item: DeckItem) => boolean): NoticeStackView {
    // An INFO notice that action never expires: `expire` on an action id is ignored here.
    const live = notices(items, onBoard).filter((i) => !(noticeClass(i) === 'info' && (state.expired.includes(i.id) || state.waiting.includes(i.id))));
    const drawable = state.expanded ? live : live.filter((i) => !state.held.includes(i.id));
    const { shown, expanded } = limitStack(drawable, state.expanded, TOAST_LIMIT, always);
    return {
        shown,
        more: live.length - shown.length,
        total: live.length,
        expanded,
        timed: shown.filter((i) => noticeClass(i) === 'info' && !ranOut(i)).map((i) => i.id),
    };
}
