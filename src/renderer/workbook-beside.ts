import { LONGEST_READ_MS, WORKBOOK_PORT, type WorkbookReader } from '../core/workbook-read.js';
import type { OpenedWorkbook } from './plugin-documents.js';
import type { WorkbookAnswer, WorkbookQuestion } from './workbook-answer.js';

/**
 * A WORKBOOK IS READ IN A PROCESS OF ITS OWN, WITH ITS OWN LIMITS OF TIME AND MEMORY (Tynn #1660; main/workbook-reads.ts). A
 * browser has no processes to give: there it is a worker. One for one file: it is gone afterwards.
 */
export type WorkerSays = { readonly kind: 'ready' } | WorkbookAnswer;

const TOO_LONG = `This workbook takes too long to open here: Genie stopped reading it after ${LONGEST_READ_MS / 1000} seconds.`;
const TOO_MUCH = 'This workbook takes too much memory to open here: Genie stopped reading it.';

type Read = (path: string, bytes: Uint8Array) => OpenedWorkbook;

const NOT_WAITED = 'This workbook is not being opened any more.';

function inItsProcess(path: string, bytes: Uint8Array, reader: WorkbookReader, signal?: AbortSignal): Promise<OpenedWorkbook> {
    return new Promise((resolve, reject) => {
        const id = crypto.randomUUID(), { port1: ours, port2: theirs } = new MessageChannel();
        const over = (then: () => void): void => {
            signal?.removeEventListener('abort', gone);
            ours.close();
            reader.stop(id);
            then();
        };
        const gone = (): void => over(() => reject(new Error(NOT_WAITED)));
        if (signal?.aborted) { reject(new Error(NOT_WAITED)); return; }
        signal?.addEventListener('abort', gone, { once: true });
        ours.onmessage = (event: MessageEvent<WorkbookAnswer>) => {
            const answer = event.data;
            over(answer.kind === 'opened' ? () => resolve(answer.opened) : () => reject(new Error(answer.why)));
        };
        ours.onmessageerror = () => over(() => reject(new Error(TOO_MUCH)));
        // It settles too when it answered; by then there is nothing left to say.
        reader.over(id).then((end) => over(() => reject(new Error(end === 'late' ? TOO_LONG : TOO_MUCH))), () => over(() => reject(new Error(TOO_MUCH))));
        window.postMessage({ [WORKBOOK_PORT]: id }, '*', [theirs]);
        ours.postMessage({ path, bytes } satisfies WorkbookQuestion);
    });
}

/** `here` reads in the page itself: where there are no workers either, or the worker could not be started. */
export function workbookBeside(path: string, bytes: Uint8Array, here: Read, signal?: AbortSignal, reader?: WorkbookReader): Promise<OpenedWorkbook> {
    if (reader) return inItsProcess(path, bytes, reader, signal);
    if (typeof Worker === 'undefined') return Promise.resolve().then(() => here(path, bytes));
    return new Promise((resolve, reject) => {
        const worker = new Worker(new URL('./workbook-beside.worker.ts', import.meta.url), { type: 'module' });
        let started = false;
        const over = (then: () => void): void => {
            clearTimeout(late);
            signal?.removeEventListener('abort', gone);
            worker.terminate();
            then();
        };
        const late = setTimeout(() => over(() => reject(new Error(TOO_LONG))), LONGEST_READ_MS);
        const gone = (): void => over(() => reject(new Error(NOT_WAITED)));
        worker.addEventListener('message', (event: MessageEvent<WorkerSays>) => {
            const answer = event.data;
            if (answer.kind === 'ready') {
                started = true;
                worker.postMessage({ path, bytes } satisfies WorkbookQuestion);
            } else if (answer.kind === 'opened') over(() => resolve(answer.opened));
            else over(() => reject(new Error(answer.why)));
        });
        worker.addEventListener('error', (event) => {
            console.error('[genie] a workbook could not be read in its worker:', event.message);
            // Read here only when the worker never began.
            over(started ? () => reject(new Error(TOO_MUCH)) : () => { try { resolve(here(path, bytes)); } catch (error) { reject(error); } });
        });
        if (signal?.aborted) gone();
        else signal?.addEventListener('abort', gone);
    });
}
