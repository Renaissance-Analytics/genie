import type { MessagePortMain } from 'electron';
import { endsWith } from './ends-with.js';
import { workbookAnswer, type WorkbookQuestion } from '../renderer/workbook-answer.js';

/** ONE WORKBOOK, READ IN A PROCESS OF ITS OWN (Tynn #1660; started by main/workbook-reads-electron.ts, which ends it when it
 *  has to; once it has answered, the page closes the channel, and it ends by itself). */
endsWith(Number(process.argv[2]));
process.parentPort.once('message', (event: { readonly ports: readonly MessagePortMain[] }) => {
    const port = event.ports[0];
    if (!port) return;
    port.on('message', (message: { readonly data: WorkbookQuestion }) => { port.postMessage(workbookAnswer(message.data)); });
    port.on('close', () => { process.exit(0); });
    port.start();
});
process.parentPort.postMessage('here');
