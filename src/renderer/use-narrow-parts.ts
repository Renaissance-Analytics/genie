import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { closePart, openPart, partsAt, type NarrowPart, type NarrowParts } from '../core/narrow-window.js';

/** Where the focus goes once a part opened: into the chat, at an approval waiting in it, or onto the sidebar's own button. */
const INTO: Record<NarrowPart, string> = {
    chat: '[data-chat="pinned"] [data-chat-approval], [data-chat="pinned"] [data-chat-composer] [role="textbox"], [data-chat="pinned"] [data-chat-composer] textarea, [data-chat="pinned"] [aria-label="Close chat"]',
    sidebar: '[data-rail="expanded"] [data-rail-tool="collapse"]',
};
/** And once it closed: the button that opens it. */
const BACK: Record<NarrowPart, string> = { chat: '[data-chat-strip]', sidebar: '[data-rail-tool="expand"]' };
const PART: Record<NarrowPart, string> = { chat: '[data-chat="pinned"]', sidebar: '[data-rail]' };

/**
 * WHAT IS FOLDED IN A NARROW WINDOW (core/narrow-window.ts, Tynn #1306), followed on every resize. `chatInUse` is asked at the
 * moment the chat would fold: the person is typing in it, or has something in it not sent yet.
 */
export function useNarrowParts(rail: boolean, chatInUse: () => boolean): { parts: NarrowParts; open: (part: NarrowPart) => void; close: () => void } {
    const inUse = useRef(chatInUse);
    inUse.current = chatInUse;
    const [parts, setParts] = useState<NarrowParts>(() => partsAt(null, typeof window === 'undefined' ? null : window.innerWidth, { rail, chatInUse: false }));
    useEffect(() => {
        const read = (): void => {
            const using = inUse.current();
            setParts((before) => partsAt(before, window.innerWidth, { rail, chatInUse: using }));
        };
        read();
        window.addEventListener('resize', read);
        return () => window.removeEventListener('resize', read);
    }, [rail]);
    // The person's press moves the focus; a part the window folded does not.
    const [focus, setFocus] = useState<{ selectors: string } | null>(null);
    useLayoutEffect(() => {
        if (focus === null) return;
        for (const selector of focus.selectors.split(', ')) {
            const el = document.querySelector<HTMLElement>(selector);
            if (!el) continue;
            el.focus({ preventScroll: true });
            // Words kept in the chat's box: the caret goes after them, where the person goes on.
            if (el.getAttribute('role') === 'textbox') {
                const at = window.getSelection();
                at?.selectAllChildren(el);
                at?.collapseToEnd();
            }
            return;
        }
    }, [focus]);
    const { over, sidebarFolded, chatFolded } = parts;
    const open = useCallback((part: NarrowPart): void => {
        // A part that has its place beside the page is not opened, and the focus stays where it is (genie#1235).
        if (!(part === 'chat' ? chatFolded : sidebarFolded)) return;
        setParts((now) => openPart(now, part));
        setFocus({ selectors: INTO[part] });
    }, [chatFolded, sidebarFolded]);
    const close = useCallback((): void => {
        if (over === null) return;
        const at = document.activeElement;
        if (at === null || at === document.body || at.closest(PART[over]) !== null) setFocus({ selectors: BACK[over] });
        setParts(closePart);
    }, [over]);
    return { parts, open, close };
}
