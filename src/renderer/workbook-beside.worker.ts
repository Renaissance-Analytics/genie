import { workbookAnswer, type WorkbookQuestion } from './workbook-answer.js';
import type { WorkerSays } from './workbook-beside.js';

/** One workbook, read in a worker (Tynn #1660), where the page has no processes to give it: a browser. */
const say = (value: WorkerSays): void => self.postMessage(value);

self.addEventListener('message', (event: MessageEvent<WorkbookQuestion>) => { say(workbookAnswer(event.data)); });
say({ kind: 'ready' });
