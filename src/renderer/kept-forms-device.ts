import { formsToWrite, putForm, readForms, type FormWords } from '../core/form-drafts.js';
import type { FormsPort } from './kept-forms.js';

/**
 * WHERE A FORM'S WORDS ARE KEPT (Tynn #1287): on this device, never on the host. Genie's own window hands them to its main process
 * (main/form-draft-store.ts); a browser has its own storage.
 */
export const FORMS_KEY = 'genie.form-drafts';

/** A browser's own storage. `flush` when the page goes. */
export function browserForms(storage: Storage, delayMs = 300): FormsPort & { flush(): void } {
    let kept = new Map<string, Map<string, FormWords>>();
    try { kept = readForms(JSON.parse(storage.getItem(FORMS_KEY) ?? '{}')); }
    catch (error) { console.warn('[genie] what was typed in forms could not be read:', error); }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = (): void => {
        if (timer === null) return;
        clearTimeout(timer); timer = null;
        try { storage.setItem(FORMS_KEY, JSON.stringify(formsToWrite(kept))); }
        catch (error) { console.warn('[genie] what is typed in a form could not be kept:', error); }
    };
    return {
        load: async () => formsToWrite(kept),
        save: (host, key, words) => { putForm(kept, host, key, words); timer ??= setTimeout(flush, delayMs); },
        flush,
    };
}

/** This device's port: Genie's own window's, else the browser's storage; `null` where there is neither. */
export function deviceForms(): FormsPort | null {
    if (typeof window === 'undefined') return null;
    if (window.genie) return window.genie.formDrafts ?? null;
    try {
        const port = browserForms(window.localStorage);
        window.addEventListener('pagehide', () => port.flush());
        return port;
    } catch { return null; } // Storage refused by the browser: what is typed lives as long as the page.
}
