import type { DocumentModel } from './document-model.js';

/**
 * A LARGE DOCUMENT IS TURNED INTO BYTES IN A WORKER, so that the window goes on while somebody works in it (Tynn #1360).
 * `null` means that it was not done there: the window then does it itself, so nobody waits for an answer for ever.
 */
export interface QuestionBeside { readonly id: number; readonly path: string; readonly model: DocumentModel }
const LONGEST_MS = 10_000;
let worker: Worker | null = null, next = 0;
const waiting = new Map<number, (base64: string | null) => void>();

/** This worker is done with: nobody waits for it any longer, and the next question starts another. */
function given(up: Worker, why: string): void {
    if (worker !== up) return;
    console.error('[genie] documents are read out in the window for now:', why);
    worker = null;
    up.terminate();
    const left = [...waiting.values()];
    waiting.clear();
    for (const answer of left) answer(null);
}

function running(): Worker {
    if (worker !== null) return worker;
    const started = new Worker(new URL('./document-beside.worker.ts', import.meta.url), { type: 'module' });
    started.addEventListener('message', (event: MessageEvent<{ id: number; base64: string | null }>) => {
        const { id, base64 } = event.data;
        waiting.get(id)?.(base64);
        waiting.delete(id);
    });
    started.addEventListener('error', (event) => given(started, event.message));
    worker = started;
    return started;
}

/** The document as Save would write it, in base64. `null` at once: there is no worker here. */
export function writtenBeside(path: string, model: DocumentModel): Promise<string | null> | null {
    if (typeof Worker === 'undefined') return null;
    return new Promise((resolve) => {
        const id = next += 1;
        const late = setTimeout(() => given(asked, 'its worker does not answer'), LONGEST_MS);
        const answer = (base64: string | null) => { clearTimeout(late); resolve(base64); };
        const asked = running();
        waiting.set(id, answer);
        try {
            asked.postMessage({ id, path, model } satisfies QuestionBeside);
        } catch (error) {
            console.error('[genie] a document could not be handed to its worker:', error);
            waiting.delete(id);
            answer(null);
        }
    });
}
