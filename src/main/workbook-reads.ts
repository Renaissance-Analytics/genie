import { LONGEST_READ_MS, MEASURE_EVERY_MS, MOST_READER_MB, READ_AT_ONCE, type WorkbookReadEnd, type WorkbookTurn } from '../core/workbook-read.js';

/** Why it is gone, where nobody ended it. */
export type ReaderEnd = 'crashed' | 'not-started';

/** A process that reads one workbook. */
export interface ReaderProcess<Port> {
    /** Its end of the channel to the page. */
    give(port: Port): void;
    onExit(listener: (why: ReaderEnd) => void): void;
    /** The memory it takes now, in MB; `null` when that is not known. */
    memoryMb(): number | null;
    /** At once, also in the middle of its work. */
    end(): void;
    /** It has answered and ends by itself; it is ended when it does not. */
    leave(): void;
}

/** How the process is started, beside its program and the number of the process it ends with: no pipe, and
 *  an environment of one entry. With none at all, Electron gives it the one of this process. */
export const READER_OPTIONS = { serviceName: 'Genie workbook reader', stdio: 'ignore', env: { GENIE_PROCESS: 'workbook-reader' } } as const;

export interface WorkbookReadsPorts<Port> {
    readonly start: () => ReaderProcess<Port>;
    /** To the page, over the channel of its workbook. */
    readonly tell: (port: Port, turn: WorkbookTurn) => void;
}

interface Reading { readonly over: Promise<WorkbookReadEnd>; readonly settle: (end: WorkbookReadEnd) => void; reader: { end(): void; leave(): void } | null; cancel: () => void }

/**
 * THE PROCESSES THAT READ WORKBOOKS (Tynn #1660), kept by the window's main process. A workbook is read in a process of its
 * own, with its own limits of time and memory: one process for one file, {@link READ_AT_ONCE} at once.
 */
export class WorkbookReads<Port> {
    readonly #ports: WorkbookReadsPorts<Port>;
    readonly #readings = new Map<number, Map<string, Reading>>();
    readonly #waiting: { readonly owner: number; readonly id: string; readonly port: Port }[] = [];
    /** Processes that are not gone yet, whether or not anybody waits for them. */
    #running = 0;

    constructor(ports: WorkbookReadsPorts<Port>) {
        this.#ports = ports;
    }

    /** `owner`: the window that asks. */
    over(owner: number, id: string): Promise<WorkbookReadEnd> {
        return this.#reading(owner, id).over;
    }

    begin(owner: number, id: string, port: Port): void {
        // Nobody waits for it: the tab was closed before its port came.
        const reading = this.#readings.get(owner)?.get(id);
        if (!reading || reading.reader || this.#waiting.some((w) => w.owner === owner && w.id === id)) return;
        if (this.#running < READ_AT_ONCE) { this.#start(reading, owner, id, port); return; }
        this.#waiting.push({ owner, id, port });
        this.#ports.tell(port, 'waiting');
    }

    #start(reading: Reading, owner: number, id: string, port: Port): void {
        let reader: ReaderProcess<Port>;
        try { reader = this.#ports.start(); } catch { this.#end(owner, id, 'not-started'); return; }
        reading.reader = reader;
        this.#running += 1;
        const late = setTimeout(() => { this.#end(owner, id, 'late'); }, LONGEST_READ_MS);
        const measured = setInterval(() => { if ((reader.memoryMb() ?? 0) > MOST_READER_MB) this.#end(owner, id, 'memory'); }, MEASURE_EVERY_MS);
        reading.cancel = () => { clearTimeout(late); clearInterval(measured); };
        reader.onExit((why) => {
            this.#running -= 1;
            this.#end(owner, id, why);
            this.#next();
        });
        reader.give(port);
    }

    /** `answered`: the page has what it asked for. */
    stop(owner: number, id: string, answered = false): void {
        this.#end(owner, id, 'stopped', answered);
    }

    /** The window is gone, and with it everybody who waited. */
    gone(owner: number): void {
        for (const id of [...(this.#readings.get(owner)?.keys() ?? [])]) this.stop(owner, id);
    }

    #reading(owner: number, id: string): Reading {
        const own = this.#readings.get(owner) ?? new Map<string, Reading>();
        this.#readings.set(owner, own);
        const was = own.get(id);
        if (was) return was;
        let settle: (end: WorkbookReadEnd) => void = () => {};
        const over = new Promise<WorkbookReadEnd>((resolve) => { settle = resolve; });
        const made: Reading = { over, settle, reader: null, cancel: () => {} };
        own.set(id, made);
        return made;
    }

    #end(owner: number, id: string, end: WorkbookReadEnd, answered = false): void {
        const own = this.#readings.get(owner), reading = own?.get(id);
        if (!own || !reading) return;
        own.delete(id);
        if (own.size === 0) this.#readings.delete(owner);
        reading.cancel();
        reading.settle(end);
        if (reading.reader === null) return;
        if (answered) reading.reader.leave(); else reading.reader.end();
    }

    #next(): void {
        while (this.#running < READ_AT_ONCE) {
            const next = this.#waiting.shift();
            if (!next) return;
            // Closed while it waited: the next one.
            const its = this.#readings.get(next.owner)?.get(next.id);
            if (!its) continue;
            this.#ports.tell(next.port, 'reading');
            this.#start(its, next.owner, next.id, next.port);
        }
    }
}
