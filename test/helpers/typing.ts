import { act } from 'react';

/** Types into a field the way keys do: one character at a time, at the cursor, each its own input event. */
export function typeKeys(field: HTMLTextAreaElement, text: string): void {
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    for (const key of text) {
        // A field that lost the focus gets no keys: they go nowhere, as they would for a person.
        if (document.activeElement !== field) return;
        const at = field.selectionStart, end = field.selectionEnd;
        const next = field.value.slice(0, at) + key + field.value.slice(end);
        act(() => {
            field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
            set.call(field, next);
            field.setSelectionRange(at + 1, at + 1);
            field.dispatchEvent(new Event('input', { bubbles: true }));
        });
    }
}

/** Takes everything out of a field in one go, as select all and Delete do. */
export function clearField(field: HTMLTextAreaElement): void {
    if (document.activeElement !== field) return;
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
    act(() => {
        set.call(field, '');
        field.setSelectionRange(0, 0);
        field.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

export const pressOn = (el: Element | null): void => { act(() => { el!.dispatchEvent(new MouseEvent('click', { bubbles: true })); }); };
