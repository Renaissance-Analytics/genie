/**
 * WHAT A PERSON TYPED IN A PAGE AND DID NOT SAVE (Tynn #1078), asked before Genie's browser closes the pages of a machine
 * the person left. Both functions run IN THE PAGE and in every frame inside it (page-typed-text-frames.ts sends their
 * source), so each uses nothing from this file. The answer is yes or no: what was typed never leaves the page.
 *
 * A field counts when it holds something other than what it held as the person came to it, and is still on the page. A page
 * that saves without a new load and leaves the text standing is asked about too: once too often, never once too few.
 */

type Field = Element & { readonly value?: string; readonly checked?: boolean; readonly type?: string };
interface TypedText {
    /** What each field held when the person came to it. */
    readonly before: WeakMap<Element, string>;
    readonly touched: Set<Element>;
    readonly text: (field: Element) => string;
    readonly came: (event: Event) => void;
    readonly typed: (event: Event) => void;
}
type World = typeof globalThis & { genieTypedText?: TypedText };

/** From now on, hear what is typed. Sent again on every load: a listener that is there is not added twice. */
export function watchTypedText(): void {
    const world = globalThis as World;
    const make = (): TypedText => {
        const before = new WeakMap<Element, string>();
        const touched = new Set<Element>();
        const text = (element: Element): string => {
            const field = element as Field;
            if (field.type === 'checkbox' || field.type === 'radio') return String(field.checked);
            return field.value ?? field.textContent ?? '';
        };
        // A field inside a component of the page: the event names the component, its path the field.
        const fieldOf = (event: Event): Element | null => {
            const target = event.composedPath()[0];
            return target instanceof Element ? target : null;
        };
        return {
            before, touched, text,
            came: (event) => { const f = fieldOf(event); if (f && !touched.has(f)) before.set(f, text(f)); },
            typed: (event) => { const f = fieldOf(event); if (f) touched.add(f); },
        };
    };
    const seen = world.genieTypedText ??= make();
    document.addEventListener('focusin', seen.came, true);
    document.addEventListener('input', seen.typed, true);
}

/** Whether something typed on this page is still there and not what the field held before; null = it was never watched. */
export function hasTypedText(): boolean | null {
    const seen = (globalThis as World).genieTypedText;
    if (!seen) return null;
    return [...seen.touched].some((field) => field.isConnected && seen.text(field) !== (seen.before.get(field) ?? ''));
}
