/**
 * WHICH TABS OF A STRIP ARE NOT DRAWN (Tynn #1306, #1664). A tab is drawn whole or it is in the list at the strip's end: none is cut.
 * The list takes from the end, so the first tabs keep their place, and it never takes the one that is on screen.
 */
/** Widths are fractions of a pixel: less than this too much still fits. */
const HAIR = 1;

export interface TabWidth { readonly value: string; readonly width: number }

/** `room`: the width of the whole strip. `more`: what the list's own button takes, once there is one. */
export function hiddenTabs(room: number, more: number, tabs: readonly TabWidth[], selected: string | null): string[] {
    const all = tabs.reduce((sum, t) => sum + t.width, 0);
    if (all <= room + HAIR) return [];
    const on = tabs.find((t) => t.value === selected);
    let left = room + HAIR - more - (on?.width ?? 0), full = false;
    return tabs.filter((t) => {
        if (t === on) return false;
        if (!full && t.width <= left) { left -= t.width; return false; }
        full = true;
        return true;
    }).map((t) => t.value);
}

/** The state that most needs the person, of those given; null when none of them asks for a look. */
export function worstState(states: ReadonlyArray<string | undefined>): string | null {
    return ['broken', 'waiting', 'working'].find((state) => states.includes(state)) ?? null;
}

/** What an agent's dot means, in words: at the dot, and beside the name in the list. */
export function stateWords(state: string): string {
    return state === 'waiting' ? 'waits for you' : state === 'working' ? 'works' : state === 'stopped' ? 'not running' : state;
}
