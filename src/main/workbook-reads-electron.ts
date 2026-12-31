import { fileURLToPath } from 'node:url';
import { app, ipcMain, utilityProcess, type MessagePortMain, type WebContents } from 'electron';
import { OwnEnds } from './own-ends.js';
import { WorkbookReads } from './workbook-reads.js';

const READER = 'Genie workbook reader';
/** What `app` says of a reader that was ended here. */
export const readerEnds = new OwnEnds(READER);
/** A reader that has answered ends by itself; one that has not after this long is ended. */
const LEAVES_WITHIN_MS = 3_000;

/** The windows' workbooks, each read in a process of its own (main/workbook-process.ts, Tynn #1660). */
export function serveWorkbookReads(): void {
    const reads = new WorkbookReads<MessagePortMain>({
        start: () => {
            // It is given nothing but this number and its channel: no environment of this process, no pipe.
            const child = utilityProcess.fork(fileURLToPath(new URL('./workbook-process.js', import.meta.url)), [String(process.pid)], { serviceName: READER, stdio: 'ignore', env: {} });
            let pid: number | undefined, over = false, ended: (() => void) | null = null, outOfMemory = false, begun = false;
            const kill = (): void => {
                if (over) return;
                ended ??= readerEnds.ended();
                child.kill();
                if (pid !== undefined) { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
            };
            child.once('spawn', () => { pid = child.pid; if (ended) kill(); });
            // There is a process before its program runs, and that can fail too: it says itself that it is there.
            child.once('message', () => { begun = true; });
            // Said before it exits, when its engine gives up: with nobody listening it would be an error of this process.
            child.on('error', (_type, location) => { outOfMemory ||= /memory|heap/i.test(location); });
            return {
                give: (port) => { child.postMessage(null, [port]); },
                onExit: (listener) => { child.once('exit', () => { over = true; pid = undefined; ended?.(); listener(outOfMemory ? 'memory' : begun ? 'crashed' : 'not-started'); }); },
                memoryMb: () => { const mine = pid === undefined ? undefined : app.getAppMetrics().find((m) => m.pid === pid); return mine ? mine.memory.workingSetSize / 1024 : null; },
                end: kill,
                leave: () => { setTimeout(kill, LEAVES_WITHIN_MS).unref(); },
            };
        },
        tell: (port, turn) => { port.postMessage({ kind: 'turn', turn }); },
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
    ipcMain.handle('genie:workbook-over', (event, id: unknown) => (typeof id === 'string' ? reads.over(owner(event.sender), id) : 'not-started'));
    ipcMain.on('genie:workbook-begin', (event, id: unknown) => { const port = event.ports[0]; if (typeof id === 'string' && port) reads.begin(owner(event.sender), id, port); });
    ipcMain.on('genie:workbook-stop', (event, id: unknown, answered: unknown) => { if (typeof id === 'string') reads.stop(owner(event.sender), id, answered === true); });
}
