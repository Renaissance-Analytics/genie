import { CHAT_DOCK_KEEP } from './chat-width.js';

/** What the page keeps beside the sidebar and the chat: room for a form. */
export const PAGE_MIN = 480;
export const RAIL_WIDTH = 208;
export const RAIL_FOLDED = 48;
export const CHAT_FOLDED = 40;
/** How much wider than its limit the window gets before a folded part comes back. */
export const FOLD_GAP = 24;

export type NarrowPart = 'sidebar' | 'chat';

export interface NarrowParts {
    readonly sidebarFolded: boolean;
    readonly chatFolded: boolean;
    /** The folded part that stands over the page. */
    readonly over: NarrowPart | null;
}

export const NOTHING_FOLDED: NarrowParts = { sidebarFolded: false, chatFolded: false, over: null };

export function partsAt(_before: NarrowParts | null, _width: number | null, _at: { readonly rail: boolean; readonly chatInUse: boolean }): NarrowParts {
    return NOTHING_FOLDED;
}

export function openPart(parts: NarrowParts, _part: NarrowPart): NarrowParts {
    return parts;
}

export function closePart(parts: NarrowParts): NarrowParts {
    return parts;
}

/** What the view beside the chat keeps, the sidebar in it. */
export function chatKeep(_rail: number): number {
    return CHAT_DOCK_KEEP;
}

export function chatStripWords(_strip: { readonly name: string; readonly approvals: number; readonly waits: boolean; readonly unread: number; readonly working: boolean }): string {
    return '';
}
