import type { QuestionBeside } from './document-beside.js';
import { bytesOf } from './document-model.js';
import * as docs from './plugin-documents.js';

/** A document written as Save would write it, off the window's thread (Tynn #1360). `null`: it cannot be. */
self.addEventListener('message', (event: MessageEvent<QuestionBeside>) => {
    const { id, path, model } = event.data;
    let base64: string | null = null;
    try { base64 = docs.bytesToBase64(bytesOf(docs, path, model).bytes); } catch (error) { console.error('[genie] a document could not be read out of its editor:', error); }
    self.postMessage({ id, base64 });
});
