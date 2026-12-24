import { CHAT_DOCK_KEEP, CHAT_DOCK_MIN } from './chat-width.js';

/**
 * A NARROW WINDOW (Tynn #1306). The sidebar and the chat are always there, and in a window of 720 px they left the page 132.
 * The page now keeps room for a form: when it would get less, the sidebar folds to its icons, and when that is not enough the
 * chat folds to a strip at the right edge. A folded part is opened over the page, one at a time, and widening the window puts
 * both back. None of it is remembered: the sidebar the person collapsed and the chat's width stay as they were saved.
 */

/** What the page keeps beside the sidebar and the chat: room for a form. */
export const PAGE_MIN = 480;
/** The sidebar, whole and as its icons (Tailwind's w-52 and w-12, components/Sidebar.tsx). */
export const RAIL_WIDTH = 208;
export const RAIL_FOLDED = 48;
export const CHAT_FOLDED = 40;
/** How much wider than its limit the window gets before a folded part comes back: a drag along the limit moves nothing. */
export const FOLD_GAP = 24;

export type NarrowPart = 'sidebar' | 'chat';

export interface NarrowParts {
    readonly sidebarFolded: boolean;
    readonly chatFolded: boolean;
    /** The folded part that stands over the page. */
    readonly over: NarrowPart | null;
}

export const NOTHING_FOLDED: NarrowParts = { sidebarFolded: false, chatFolded: false, over: null };

const folds = (was: boolean, width: number, limit: number): boolean => width < limit + (was ? FOLD_GAP : 0);

/**
 * What is folded at this width (`null` = not measured: a server render), after what was. `before` itself when nothing changed.
 * A chat the person is in when it folds stands over the page instead of leaving it.
 */
export function partsAt(before: NarrowParts | null, width: number | null, at: { readonly rail: boolean; readonly chatInUse: boolean }): NarrowParts {
    const was = before ?? NOTHING_FOLDED;
    if (width === null) return was;
    const sidebarFolded = at.rail && folds(was.sidebarFolded, width, RAIL_WIDTH + CHAT_DOCK_MIN + PAGE_MIN);
    const chatFolded = folds(was.chatFolded, width, (at.rail ? RAIL_FOLDED : 0) + CHAT_DOCK_MIN + PAGE_MIN);
    const stays = (was.over === 'sidebar' && sidebarFolded) || (was.over === 'chat' && chatFolded) ? was.over : null;
    const over = chatFolded && !was.chatFolded && at.chatInUse ? 'chat' : stays;
    return sidebarFolded === was.sidebarFolded && chatFolded === was.chatFolded && over === was.over ? was : { sidebarFolded, chatFolded, over };
}

/** Stands a folded part over the page, in the other's place. */
export function openPart(parts: NarrowParts, part: NarrowPart): NarrowParts {
    const folded = part === 'chat' ? parts.chatFolded : parts.sidebarFolded;
    return !folded || parts.over === part ? parts : { ...parts, over: part };
}

export function closePart(parts: NarrowParts): NarrowParts {
    return parts.over === null ? parts : { ...parts, over: null };
}

/** What the view beside the chat keeps, the sidebar in it: the chat gives way down to its minimum before the page does. */
export function chatKeep(rail: number): number {
    return Math.max(CHAT_DOCK_KEEP, rail + PAGE_MIN);
}

export interface ChatStripView {
    readonly name: string;
    /** Approvals waiting in this chat. */
    readonly approvals: number;
    /** Something else in it needs the person: a login, an account, a start. */
    readonly waits: boolean;
    readonly unread: number;
    readonly working: boolean;
}

/** The strip's button, in words: whose chat it opens and what waits there. */
export function chatStripWords({ name, approvals, waits, unread, working }: ChatStripView): string {
    const said = [
        ...(approvals > 0 ? [approvals === 1 ? '1 approval waits for you' : `${approvals} approvals wait for you`] : []),
        ...(waits ? ['something waits for you'] : []),
        ...(unread > 0 ? [`${unread} unread`] : []),
        ...(working ? ['working'] : []),
    ];
    return `Open the chat with ${name}${said.length > 0 ? `: ${said.join(', ')}` : ''}`;
}
