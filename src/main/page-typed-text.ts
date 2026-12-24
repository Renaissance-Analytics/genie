/**
 * WHAT A PERSON TYPED IN A PAGE AND DID NOT SAVE (Tynn #1078), asked before Genie's browser closes the pages of a machine
 * the person left. Both functions run IN THE PAGE, in a world of Genie's own that the page's scripts cannot see
 * (genie-browser-electron.ts sends their source), so each uses nothing from this file. The answer is yes or no: what was
 * typed never leaves the page.
 *
 * A field counts when it holds something other than what it held as the person came to it, and is still on the page. A page
 * that saves without a new load and leaves the text standing is asked about too: once too often, never once too few. What
 * is typed in a frame of ANOTHER site inside the page is not seen.
 */

type Field = Element & { readonly value?: string; readonly checked?: boolean; readonly type?: string };
interface TypedText {
    /** What each field held when the person came to it. */
    readonly before: WeakMap<Element, string>;
    readonly touched: Set<Element>;
    readonly text: (field: Element) => string;
}
type World = typeof globalThis & { genieTypedText?: TypedText };

/** From now on, hear what is typed. Sent on every load. */
export function watchTypedText(): void {
    const world = globalThis as World;
    if (world.genieTypedText) return;
    const seen: TypedText = {
        before: new WeakMap(),
        touched: new Set(),
        text: (element) => {
            const field = element as Field;
            if (field.type === 'checkbox' || field.type === 'radio') return String(field.checked);
            return field.value ?? field.textContent ?? '';
        },
    };
    world.genieTypedText = seen;
    // A field inside a component of the page: the event names the component, its path the field.
    const fieldOf = (event: Event): Element | null => {
        const target = event.composedPath()[0];
        return target instanceof Element ? target : null;
    };
    const hear = (root: Document): void => {
        root.addEventListener('focusin', (event) => { const f = fieldOf(event); if (f && !seen.touched.has(f)) seen.before.set(f, seen.text(f)); }, true);
        root.addEventListener('input', (event) => { const f = fieldOf(event); if (f) seen.touched.add(f); }, true);
    };
    hear(document);
}

/** Whether something typed on this page is still there and not what the field held before. */
export function hasTypedText(): boolean {
    const seen = (globalThis as World).genieTypedText;
    return seen !== undefined && [...seen.touched].some((field) => field.isConnected && seen.text(field) !== (seen.before.get(field) ?? ''));
}
