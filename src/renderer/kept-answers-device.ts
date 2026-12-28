import { readQuestionDraft } from '../core/kept-question-draft.js';
import type { QuestionDraft, QuestionDrafts } from '../core/question-drafts.js';
import type { AnswersPort } from './kept-answers.js';

/**
 * WHERE THE DASHBOARD'S AND THE PHONE'S DRAFTS ARE KEPT (Tynn #1250): on this device, never on the host. Genie's own window hands
 * them to its main process (main/question-draft-store.ts); a browser has its own storage, which holds the images too as
 * long as they fit, and the words alone when they do not.
 */
export const ANSWERS_KEY = 'genie.question-answers';
export const ANSWERS_DELAY_MS = 300;

const toText = (bytes: Uint8Array): string => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
const toBytes = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

function read(storage: Storage): Record<string, Record<string, QuestionDraft>> {
    const kept: Record<string, Record<string, QuestionDraft>> = {};
    try {
        const raw = JSON.parse(storage.getItem(ANSWERS_KEY) ?? '{}') as Record<string, Record<string, { images?: Array<{ question: number; name: string; bytes: string }> }>>;
        for (const [host, of] of Object.entries(raw)) for (const [id, one] of Object.entries(of)) {
            const draft = readQuestionDraft(id, one.images ? { ...one, images: one.images.map((i) => ({ ...i, bytes: toBytes(i.bytes) })) } : one);
            if (draft) (kept[host] ??= {})[id] = draft;
        }
    } catch (error) { console.warn('[genie] what was written in questions could not be read:', error); }
    return kept;
}

/** A browser's own storage. `flush` when the page goes. */
export function browserAnswers(storage: Storage, delayMs = ANSWERS_DELAY_MS): AnswersPort & { flush(): void } {
    const kept = read(storage);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const text = (images: boolean): string => JSON.stringify(Object.fromEntries(Object.entries(kept).map(([host, of]) => [host, Object.fromEntries(Object.entries(of).map(([id, { images: had, ...words }]) =>
        [id, images && had && had.length > 0 ? { ...words, images: had.map((i) => ({ ...i, bytes: toText(i.bytes) })) } : words]))])));
    const flush = (): void => {
        if (timer === null) return;
        clearTimeout(timer); timer = null;
        try { storage.setItem(ANSWERS_KEY, text(true)); }
        catch { try { storage.setItem(ANSWERS_KEY, text(false)); } catch (error) { console.warn('[genie] what is written in a question could not be kept:', error); } }
    };
    return {
        load: async () => structuredClone(kept) as Record<string, QuestionDrafts>,
        save: (host, id, draft) => {
            const of = (kept[host] ??= {});
            const had = of[id]?.images;
            if (draft) of[id] = draft.images === undefined && had ? { ...draft, images: had } : draft;
            else delete of[id];
            timer ??= setTimeout(flush, delayMs);
        },
        flush,
    };
}

/** This device's port: Genie's own window's, else the browser's storage; `null` where there is neither. */
export function deviceAnswers(): AnswersPort | null {
    if (typeof window === 'undefined') return null;
    if (window.genie) return window.genie.questionAnswers ?? null;
    try {
        const port = browserAnswers(window.localStorage);
        window.addEventListener('pagehide', () => port.flush());
        return port;
    } catch { return null; } // Storage refused by the browser: what is written lives as long as the page.
}
