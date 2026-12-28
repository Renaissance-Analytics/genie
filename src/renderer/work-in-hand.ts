/** A dialog, whatever step it is at, and a file with unsaved edits (FilesPanel.tsx). */
const OPEN = '[aria-modal="true"], [data-dirty-dot]';
const FIELD = 'input, textarea, select, [contenteditable="true"]';
const EVENTS = ['focusin', 'beforeinput'];

function valueOf(field: Element): string {
    if (field instanceof HTMLInputElement && (field.type === 'checkbox' || field.type === 'radio')) return String(field.checked);
    if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) return field.value;
    return field.textContent ?? '';
}

/**
 * WHAT THE PERSON HAS BEGUN ON THIS WINDOW'S PAGE (Tynn #1312): a field that says something else than when they came to it, or a
 * dialog that is open. Asked before Genie goes to another page by itself, which would drop it. The chat's box is not counted, since
 * every chat keeps its own text (core/chat-drafts.ts), nor is a search.
 */
export class WorkInHand {
    readonly #page: Document;
    /** Each field the person came to, by what it said then. */
    readonly #fields = new Map<Element, string>();
    readonly #came = (event: Event): void => {
        const field = event.target instanceof Element ? event.target.closest(FIELD) : null;
        for (const old of this.#fields.keys()) if (!old.isConnected) this.#fields.delete(old);
        if (field && !this.#fields.has(field) && !field.matches('[type="search"], [data-chat-draft] *')) this.#fields.set(field, valueOf(field));
    };

    constructor(page: Document) {
        this.#page = page;
        // The second for a field that had the focus before this began: it is told before what is typed is in it.
        for (const event of EVENTS) page.addEventListener(event, this.#came, true);
    }

    /** Whether going to another page would lose something. */
    held(): boolean {
        if (this.#page.querySelector(OPEN) !== null) return true;
        for (const [field, was] of this.#fields) if (field.isConnected && valueOf(field) !== was) return true;
        return false;
    }

    stop(): void {
        for (const event of EVENTS) this.#page.removeEventListener(event, this.#came, true);
        this.#fields.clear();
    }
}
