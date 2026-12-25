import { useEffect } from 'react';

/** What Tab stops at, in the order it goes. */
const STOPS = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

/**
 * WHAT LIES BEHIND THE OPEN CHAT IS NOT REACHED WITH TAB (Tynn #1316). In a narrow window the chat stands over the page, and the
 * page beside it stays in use. A control that would get the focus unseen, under the chat, is passed over: forwards to the next
 * one that can be seen and then into the chat, backwards to the one before. Only the Tab key is followed; a press and Genie's own
 * moves of the focus are left as they are.
 */
export function useTabPastChat(over: boolean): void {
    useEffect(() => {
        if (!over) return undefined;
        let way: 1 | -1 | null = null;
        const key = (e: KeyboardEvent): void => { way = e.key === 'Tab' ? (e.shiftKey ? -1 : 1) : null; };
        const ended = (): void => { way = null; };
        const moved = (e: FocusEvent): void => {
            const at = e.target, page = document.querySelector('[data-toast-region]'), chat = document.querySelector('[data-chat="pinned"]');
            if (way === null || !(at instanceof HTMLElement) || !page?.contains(at) || !chat) return;
            const left = chat.getBoundingClientRect().left;
            const seen = (el: Element): boolean => { const r = el.getBoundingClientRect(); return r.left + r.width / 2 <= left; };
            if (seen(at)) return;
            const stops = [...document.querySelectorAll<HTMLElement>(STOPS)].filter((el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !el.closest('[inert]') && (el.checkVisibility?.({ visibilityProperty: true }) ?? true));
            const rest = way === 1 ? stops.slice(stops.indexOf(at) + 1) : stops.slice(0, stops.indexOf(at)).reverse();
            const to = rest.find((el) => !page.contains(el) || seen(el));
            // The window itself never scrolls; the list the control stands in does, when it is scrolled out of view there.
            to?.focus({ preventScroll: true });
            to?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        };
        document.addEventListener('keydown', key, true);
        document.addEventListener('keyup', ended, true);
        document.addEventListener('pointerdown', ended, true);
        document.addEventListener('focusin', moved);
        return () => { document.removeEventListener('keydown', key, true); document.removeEventListener('keyup', ended, true); document.removeEventListener('pointerdown', ended, true); document.removeEventListener('focusin', moved); };
    }, [over]);
}
