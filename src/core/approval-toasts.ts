import { deckBand, type DeckItem } from './deck.js';

/**
 * APPROVALS AS PERSISTENT LEFT TOASTS (Tynn #730; the owner, 2026-11-14: "everything that lands in the Deck waiting for
 * approval appears as a persistent toast on the left, with its action buttons … stays until answered or resolved
 * elsewhere, stacks when there are several, and never covers the chat input").
 *
 * Pure: what the stack holds and what each gesture does to it. The component (renderer/components/ApprovalToasts.tsx)
 * draws this and dispatches to it; nothing here touches the DOM. It supersedes the right-hand ring of 2026-10-15 (a
 * wheel-turned stack with Later); the Deck is a page no more (core/waiting.ts), so the toast is where an approval is answered.
 *
 * - WHAT TOASTS: every APPROVAL waiting on the person — the approval queue's requests (`appr_`, a gated Genie workflow),
 *   a provider's own permission request (`approval:<agent>`), and whatever approval comes next (Tynn's, #699): an agent's
 *   question with inline answers whose id is not `q_`. NOT a ForceTheQuestion (`q_`: it has its own window), a forwarded
 *   item (answered on its host), a stale one (its agent no longer waits), or mail and to-dos.
 * - ONE ACTIONABLE PLACE: the toast. The agent's page and its chat show a marker (agent-view.ts `approvalPlacement`); the
 *   Dashboard shows the item on its agent's row, as an item to open the agent, not a second set of buttons.
 * - ORDER: the Deck's own rank — blocking first, then priority, then the one waiting longest — so the first toast is the
 *   one most worth answering. ONE is drawn; the rest are "+N more", which opens the list (Tynn #1255; the owner, 2026-12-23:
 *   three council approvals covered the page).
 * - THEY NEVER EXPIRE. A toast leaves when its request leaves the snapshot: answered here, in the chat, on another device,
 *   cancelled, or swept by the queue's own timeout. Nothing here puts one off.
 * - DO NOT DISTURB (Settings → General, `do_not_disturb`): nothing pops; a request that arrives meanwhile waits on its
 *   agent's row, and turning DND off does not throw that backlog at the person — the question window's rule
 *   (main/question-window.ts), and Genie 1's.
 */

/** How many of Genie's own notices, and of its alerts, are drawn before "+N more". */
export const TOAST_LIMIT = 3;
/** How many approvals are: an approval is a card with text and buttons, and the page behind it stays usable. */
export const APPROVAL_LIMIT = 1;
/** A toast's width and its distance from the page column's left and bottom edges, in px. */
export const TOAST_WIDTH = 372;
export const TOAST_GAP = 16;

/**
 * A PAGE TOO SMALL FOR WHOLE CARDS (Tynn #1435, genie#2263): one narrower than this has next to nothing left beside a card, and
 * three cards take nearly all the height of a low one. There one card is open and the others are a line each. The page beside
 * the chat in a 1440 px window (712) is wide enough; in one of 1024, 1050 or 1280 it is not.
 */
export const TIGHT_WIDTH = 640;
export const TIGHT_HEIGHT = 560;
/** Of the page column, in px. One that was not measured is taken to be large enough. */
export const toastsTight = (width: number, height: number): boolean => width > 0 && height > 0 && (width < TIGHT_WIDTH || height < TIGHT_HEIGHT);
/**
 * The most a card is high: what the column may take, less the lines over it (components/ToastColumn.tsx). What is in it scrolls; its buttons do not.
 * One that says what it needs at the least (`--card-least`, renderer/card-least.ts) gets that, and the column scrolls.
 */
export const CARD_HEIGHT = 'max-h-[max(calc(var(--toast-room,100vh)-var(--toast-lines,0px)),var(--card-least,0px))]';

/** An approval the toasts carry. */
export function isApprovalToast(item: DeckItem): boolean {
    return item.source === 'agent-question'
        && !item.id.startsWith('q_')
        && item.answer.kind === 'inline'
        && item.forwardedFrom === null
        && item.stale === undefined;
}

/** The toastable items, most worth answering first (the Deck's rank). */
const toastable = (items: readonly DeckItem[]): DeckItem[] => deckBand(items).filter(isApprovalToast);

/**
 * THE ONE RULE for every toast stack in the left column (approvals and Genie's own alerts): `limit` are drawn, the rest are
 * "+N more", and an expansion draws them all. An expansion over a stack that fits is nothing.
 *
 * `always` are drawn whatever the limit (Tynn #1744): the card that is open, which nothing takes from under the mouse, and what is more urgent
 * than it. They count towards the limit, and the order stays the list's.
 */
export function limitStack<T>(items: readonly T[], expanded: boolean, limit = TOAST_LIMIT, always: (item: T) => boolean = () => false): { shown: readonly T[]; more: number; expanded: boolean } {
    const drawn = new Set(items.filter(always));
    for (const item of items) if (drawn.size < limit) drawn.add(item);
    const open = expanded && items.length > drawn.size;
    const shown = open ? items : items.filter((item) => drawn.has(item));
    return { shown, more: items.length - shown.length, expanded: open };
}

export interface ToastState {
    /** Every approval id seen so far, so an arrival is told from a request that was already there. */
    readonly seen: readonly string[];
    /** Arrived while Do Not Disturb was on: never toasted, waiting on its agent's row. */
    readonly held: readonly string[];
    /** "+N more" opened: every toast drawn. */
    readonly expanded: boolean;
}

export const EMPTY_TOASTS: ToastState = { seen: [], held: [], expanded: false };

export type ToastEvent =
    | { kind: 'items'; items: readonly DeckItem[]; dnd: boolean }
    | { kind: 'expand'; on: boolean };

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

export function toastReducer(state: ToastState, event: ToastEvent): ToastState {
    switch (event.kind) {
        case 'items': {
            const ids = toastable(event.items).map((i) => i.id);
            const present = new Set(ids);
            const arrivals = ids.filter((id) => !state.seen.includes(id));
            const held = [...state.held.filter((id) => present.has(id)), ...(event.dnd ? arrivals : [])];
            const shownCount = ids.filter((id) => !held.includes(id)).length;
            // An expansion over a stack that fits is nothing: it folds away, so a later arrival starts collapsed.
            const expanded = state.expanded && shownCount > APPROVAL_LIMIT;
            const next: ToastState = { seen: ids, held, expanded };
            // The same state back when nothing changed, so a re-render with an equal list is not a new state (no loop).
            return same(next.seen, state.seen) && same(next.held, state.held) && next.expanded === state.expanded ? state : next;
        }
        case 'expand':
            return event.on === state.expanded ? state : { ...state, expanded: event.on };
    }
}

/** What the stack draws. */
export interface ToastStackView {
    /** The toasts drawn, most worth answering first. */
    readonly shown: readonly DeckItem[];
    /** Every item id a toast carries (drawn, or behind "+N more"): where the agent's page and chat show a marker instead of buttons. */
    readonly ids: readonly string[];
    /** How many more are waiting behind "+N more" (0 when expanded or when everything fits). */
    readonly more: number;
    /** How many toasts there are in all. */
    readonly total: number;
    readonly expanded: boolean;
}

export function toastView(state: ToastState, items: readonly DeckItem[], always?: (item: DeckItem) => boolean): ToastStackView {
    const all = toastable(items).filter((i) => !state.held.includes(i.id));
    const { shown, more, expanded } = limitStack(all, state.expanded, APPROVAL_LIMIT, always);
    return { shown, ids: all.map((i) => i.id), more, total: all.length, expanded };
}

/**
 * Where the toast column sits INSIDE THE PAGE COLUMN (the main content, beside the rail and before the chat dock): bottom-left,
 * a margin from both edges, never wider than the column less its margins. The chat — and its input — is a column AFTER
 * the page, so a column that stays inside the page column cannot reach it, at any width. Approvals and Genie's own alerts
 * share it (renderer/components/ToastColumn.tsx): one flex column, so two toasts never overlap.
 */
export function toastBox(regionWidth: number): { left: number; bottom: number; width: number } {
    return { left: TOAST_GAP, bottom: TOAST_GAP, width: Math.max(0, Math.min(TOAST_WIDTH, regionWidth - 2 * TOAST_GAP)) };
}
