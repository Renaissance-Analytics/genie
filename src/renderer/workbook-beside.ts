import { LONGEST_READ_MS, WORKBOOK_PORT, type WorkbookReadEnd, type WorkbookReader, type WorkbookTurn } from '../core/workbook-read.js';
import type { OpenedWorkbook } from './plugin-documents.js';
import type { WorkbookAnswer, WorkbookQuestion } from './workbook-answer.js';

/**
 * A WORKBOOK IS READ IN A PROCESS OF ITS OWN, WITH ITS OWN LIMITS OF TIME AND MEMORY (Tynn #1660; main/workbook-reads.ts). A
 * browser has no processes to give: there it is a worker. One for one file: it is gone afterwards.
 */
export type WorkerSays = { readonly kind: 'ready' } | WorkbookAnswer;

const TOO_LONG = `This workbook takes too long to open here: Genie stopped reading it after ${LONGEST_READ_MS / 1000} seconds.`;
const TOO_MUCH = 'This workbook takes too much memory to open here: Genie stopped reading it.';
const ENDED = 'This workbook was not opened: what reads it ended before it was done. The file is as it was.';
const NOT_STARTED = 'This workbook was not opened: Genie could not start what reads it. The file is as it was.';
const WHY: Record<WorkbookReadEnd, string> = { late: TOO_LONG, memory: TOO_MUCH, crashed: ENDED, 'not-started': NOT_STARTED, stopped: 'This workbook is not being opened any more.' };

type Read = (path: string, bytes: Uint8Array) => OpenedWorkbook;

/** What comes over the channel: main says whose turn it is, then the process answers. */
type Said = WorkbookAnswer | { readonly kind: 'turn'; readonly turn: WorkbookTurn };

function inItsProcess(path: string, bytes: Uint8Array, reader: WorkbookReader, signal?: AbortSignal, onTurn?: (turn: WorkbookTurn) => void): Promise<OpenedWorkbook> {
    return new Promise((resolve, reject) => {
        const id = crypto.randomUUID(), { port1: ours, port2: theirs } = new MessageChannel();
        const over = (then: () => void, answered = false): void => {
            signal?.removeEventListener('abort', gone);
            ours.close();
            reader.stop(id, answered);
            then();
        };
        const gone = (): void => over(() => reject(new Error(WHY.stopped)));
        if (signal?.aborted) { reject(new Error(WHY.stopped)); return; }
        signal?.addEventListener('abort', gone, { once: true });
        ours.onmessage = (event: MessageEvent<Said>) => {
            const said = event.data;
            if (said.kind === 'turn') onTurn?.(said.turn);
            else over(said.kind === 'opened' ? () => resolve(said.opened) : () => reject(new Error(said.why)), true);
        };
        ours.onmessageerror = () => over(() => reject(new Error(ENDED)));
        // It settles too when it answered; by then there is nothing left to say.
        reader.over(id).then((end) => over(() => reject(new Error(WHY[end]))), () => over(() => reject(new Error(NOT_STARTED))));
        window.postMessage({ [WORKBOOK_PORT]: id }, '*', [theirs]);
        ours.postMessage({ path, bytes } satisfies WorkbookQuestion);
    });
}

/** `here` reads in the page itself: where there are no workers either, or the worker could not be started. */
export function workbookBeside(path: string, bytes: Uint8Array, here: Read, signal?: AbortSignal, reader?: WorkbookReader, onTurn?: (turn: WorkbookTurn) => void): Promise<OpenedWorkbook> {
    if (reader) return inItsProcess(path, bytes, reader, signal, onTurn);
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
        const gone = (): void => over(() => reject(new Error(WHY.stopped)));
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
            over(started ? () => reject(new Error(ENDED)) : () => { try { resolve(here(path, bytes)); } catch (error) { reject(error); } });
        });
        if (signal?.aborted) gone();
        else signal?.addEventListener('abort', gone);
    });
}
