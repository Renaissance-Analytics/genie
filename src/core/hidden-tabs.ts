/**
 * WHICH TABS OF A STRIP ARE OUT OF VIEW (Tynn #1306). A strip with more tabs than it has room for scrolls, and nothing said so:
 * at 1440 px the last tab was gone without a trace.
 */
export interface Span { readonly left: number; readonly right: number }

/** `room` is the place of the whole strip, `view` the part of it the tabs scroll in. Tabs that fit the room are never hidden. */
export function hiddenTabs(_room: Span, _view: Span, _tabs: ReadonlyArray<Span & { readonly value: string }>): string[] {
    return [];
}

/** The state that most needs the person, of those given; null when none of them asks for a look. */
export function worstState(_states: ReadonlyArray<string | undefined>): string | null {
    return null;
}
