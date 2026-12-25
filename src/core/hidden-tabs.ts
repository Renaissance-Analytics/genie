/**
 * WHICH TABS OF A STRIP ARE OUT OF VIEW (Tynn #1306). A strip with more tabs than it has room for scrolls, and nothing said so:
 * at 1440 px the last tab was gone without a trace.
 */
/** Widths are fractions of a pixel: less than this over an edge is in view. */
const HAIR = 1;

export interface Span { readonly left: number; readonly right: number }

/** `room` is the place of the whole strip, `view` the part of it the tabs scroll in. Tabs that fit the room are never hidden. */
export function hiddenTabs(room: Span, view: Span, tabs: ReadonlyArray<Span & { readonly value: string }>): string[] {
    const first = tabs[0], last = tabs[tabs.length - 1];
    if (!first || !last || last.right - first.left <= room.right - room.left + HAIR) return [];
    return tabs.filter((t) => t.left < view.left - HAIR || t.right > view.right + HAIR).map((t) => t.value);
}

/** The state that most needs the person, of those given; null when none of them asks for a look. */
export function worstState(states: ReadonlyArray<string | undefined>): string | null {
    return ['broken', 'waiting', 'working'].find((state) => states.includes(state)) ?? null;
}
