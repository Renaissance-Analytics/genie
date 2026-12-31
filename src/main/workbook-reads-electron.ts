import { fileURLToPath } from 'node:url';
import { app, ipcMain, utilityProcess, type MessagePortMain, type WebContents } from 'electron';
import { WorkbookReads } from './workbook-reads.js';

/** The windows' workbooks, each read in a process of its own (main/workbook-process.ts, Tynn #1660). */
export function serveWorkbookReads(): void {
    const reads = new WorkbookReads<MessagePortMain>({
        start: () => {
            const child = utilityProcess.fork(fileURLToPath(new URL('./workbook-process.js', import.meta.url)), [String(process.pid)], { serviceName: 'Genie workbook reader', stdio: 'ignore' });
            let pid: number | undefined, over = false;
            child.once('spawn', () => { pid = child.pid; if (over) kill(); });
            // Asked to end, and ended.
            const kill = (): void => { child.kill(); if (pid !== undefined) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } };
            return {
                give: (port) => { child.postMessage(null, [port]); },
                onExit: (listener) => { child.once('exit', () => { over = true; pid = undefined; listener(); }); },
                memoryMb: () => { const mine = pid === undefined ? undefined : app.getAppMetrics().find((m) => m.pid === pid); return mine ? mine.memory.workingSetSize / 1024 : null; },
                end: () => { over = true; kill(); },
            };
        },
    });
    const known = new WeakSet<WebContents>();
    const owner = (contents: WebContents): number => {
        const id = contents.id;
        if (!known.has(contents)) {
            known.add(contents);
            contents.once('destroyed', () => { reads.gone(id); });
            contents.on('render-process-gone', () => { reads.gone(id); });
        }
        return id;
    };
    ipcMain.handle('genie:workbook-over', (event, id: unknown) => (typeof id === 'string' ? reads.over(owner(event.sender), id) : 'ended'));
    ipcMain.on('genie:workbook-begin', (event, id: unknown) => { const port = event.ports[0]; if (typeof id === 'string' && port) reads.begin(owner(event.sender), id, port); });
    ipcMain.on('genie:workbook-stop', (event, id: unknown) => { if (typeof id === 'string') reads.stop(owner(event.sender), id); });
}
