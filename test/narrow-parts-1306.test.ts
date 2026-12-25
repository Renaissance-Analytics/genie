import { describe, expect, it } from 'vitest';
import { CHAT_DOCK_KEEP, chatDockDrawnWidth } from '../src/core/chat-width.js';
import { CHAT_FOLDED, FOLD_GAP, NOTHING_FOLDED, PAGE_MIN, RAIL_FOLDED, RAIL_WIDTH, chatKeep, chatStripWords, closePart, openPart, partsAt, type NarrowParts } from '../src/core/narrow-window.js';

/**
 * A NARROW WINDOW (Tynn #1306): the page keeps room for a form. The sidebar folds to its icons first, then the chat to a strip at
 * the right edge; each stands over the page after one click, and widening the window puts both back.
 */
const at = (width: number, before: NarrowParts | null = null, chatInUse = false, rail = true): NarrowParts => partsAt(before, width, { rail, chatInUse });
/** What the page is left with, as the Shell draws it. */
const page = (width: number, parts: NarrowParts): number => {
    const rail = parts.sidebarFolded ? RAIL_FOLDED : RAIL_WIDTH;
    return width - rail - (parts.chatFolded ? CHAT_FOLDED : chatDockDrawnWidth(520, width, chatKeep(rail)));
};

describe('which part folds, and when', () => {
    it('nothing folds in a wide window, and an unmeasured one is wide', () => {
        expect(at(1280)).toEqual(NOTHING_FOLDED);
        expect(at(1068)).toEqual(NOTHING_FOLDED);
        expect(partsAt(null, null, { rail: true, chatInUse: false })).toEqual(NOTHING_FOLDED);
    });

    it('the sidebar folds first, then the chat', () => {
        expect(at(1067)).toEqual({ sidebarFolded: true, chatFolded: false, over: null });
        expect(at(908)).toEqual({ sidebarFolded: true, chatFolded: false, over: null });
        expect(at(907)).toEqual({ sidebarFolded: true, chatFolded: true, over: null });
    });

    it('the page has room for a form at every width from 568, and all but the two strips at the smallest window', () => {
        for (let width = 568; width <= 1920; width += 1) expect({ width, room: page(width, at(width)) >= PAGE_MIN }).toEqual({ width, room: true });
        expect(page(480, at(480))).toBe(480 - RAIL_FOLDED - CHAT_FOLDED);
    });

    it('a window with no sidebar folds only its chat, later', () => {
        expect(at(860, null, false, false)).toEqual(NOTHING_FOLDED);
        expect(at(859, null, false, false)).toEqual({ sidebarFolded: false, chatFolded: true, over: null });
    });

    it('going back and forth over a limit does not make a part jump in and out', () => {
        for (const limit of [1068, 908]) {
            let parts = at(limit + 100), changes = 0;
            for (let turn = 0; turn < 10; turn += 1) for (const width of [limit + 3, limit, limit - 1, limit - 4, limit - 1, limit, limit + FOLD_GAP - 1]) {
                const next = at(width, parts);
                if (next !== parts) changes += 1;
                parts = next;
            }
            expect({ limit, changes }).toEqual({ limit, changes: 1 });
        }
    });

    it('widening puts both back', () => {
        const small = at(720, at(1400));
        expect(at(908 + FOLD_GAP, small)).toEqual({ sidebarFolded: true, chatFolded: false, over: null });
        expect(at(1068 + FOLD_GAP, small)).toEqual(NOTHING_FOLDED);
        expect(at(1400, openPart(small, 'chat'))).toEqual(NOTHING_FOLDED);
        expect(at(1400, openPart(small, 'sidebar'))).toEqual(NOTHING_FOLDED);
    });
});

describe('a folded part stands over the page', () => {
    it('one at a time, and only a folded one', () => {
        const small = at(720);
        expect(openPart(small, 'chat').over).toBe('chat');
        expect(openPart(openPart(small, 'chat'), 'sidebar').over).toBe('sidebar');
        expect(closePart(openPart(small, 'chat')).over).toBe(null);
        expect(openPart(NOTHING_FOLDED, 'chat')).toBe(NOTHING_FOLDED);
        expect(openPart(at(1000), 'chat').over).toBe(null);
        expect(openPart(at(1000), 'sidebar').over).toBe('sidebar');
    });

    it('stays open while the window changes and it is still folded', () => {
        expect(at(600, openPart(at(720), 'chat')).over).toBe('chat');
    });

    it('a chat the person is in stands over the page when the window gets too narrow for it', () => {
        expect(at(800, at(1000), true)).toEqual({ sidebarFolded: true, chatFolded: true, over: 'chat' });
        expect(at(800, openPart(at(1000), 'sidebar'), true).over).toBe('chat');
        // One closed by the person stays closed, whatever is still in it.
        expect(at(700, closePart(at(800, at(1000), true)), true).over).toBe(null);
    });
});

describe('the chat gives way before the page does', () => {
    it('beside the whole sidebar the page keeps its room; beside the icons nothing changes', () => {
        expect(chatKeep(RAIL_WIDTH)).toBe(RAIL_WIDTH + PAGE_MIN);
        expect(chatKeep(RAIL_FOLDED)).toBe(CHAT_DOCK_KEEP);
        expect(chatDockDrawnWidth(520, 1280, chatKeep(RAIL_WIDTH))).toBe(520);
        expect(chatDockDrawnWidth(520, 1100, chatKeep(RAIL_WIDTH))).toBe(412);
    });
});

describe('what the strip says', () => {
    const strip = { name: 'atlas', approvals: 0, waits: false, unread: 0, working: false };
    it('its name says whose chat it opens and what waits there', () => {
        expect(chatStripWords(strip)).toBe('Open the chat with atlas');
        expect(chatStripWords({ ...strip, approvals: 1 })).toBe('Open the chat with atlas: 1 approval waits for you');
        expect(chatStripWords({ ...strip, approvals: 2, unread: 3 })).toBe('Open the chat with atlas: 2 approvals wait for you, 3 unread');
        expect(chatStripWords({ ...strip, waits: true, working: true })).toBe('Open the chat with atlas: something waits for you, working');
    });
});
