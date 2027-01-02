import { isTypingTarget } from '../core/keys.js';

/** How long nobody has typed before keys count again. */
export const TYPING_OVER_MS = 1_000;
let stop: (() => void) | null = null;

/**
 * THE FIELD THAT WAS TYPED IN WENT AWAY, for its card was answered elsewhere (Tynn #1744). What the person types on was meant for it: it reaches no
 * other card and none of the letters that answer one, until they pause, press something or are in another field.
 */
export function typingLost(): void {
    stop?.();
    let over = setTimeout(end, TYPING_OVER_MS);
    function end(): void {
        clearTimeout(over);
        window.removeEventListener('keydown', key, true);
        window.removeEventListener('pointerdown', end, true);
        window.removeEventListener('focusin', field, true);
        stop = null;
    }
    function field(e: Event): void { if (isTypingTarget(e.target as never)) end(); }
    function key(e: KeyboardEvent): void {
        // A shortcut, and what moves about, is no text.
        if (e.ctrlKey || e.metaKey || e.altKey || (e.key.length > 1 && e.key !== 'Enter' && e.key !== 'Backspace' && e.key !== 'Delete')) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        clearTimeout(over);
        over = setTimeout(end, TYPING_OVER_MS);
    }
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', end, true);
    window.addEventListener('focusin', field, true);
    stop = end;
}

/** The field inside `box` that is typed in now. */
export function typedInside(box: Element | null): HTMLElement | null {
    const at = document.activeElement;
    return at instanceof HTMLElement && box !== null && box.contains(at) && isTypingTarget(at as never) ? at : null;
}
