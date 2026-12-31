import { LONGEST_READ_MS, MEASURE_EVERY_MS, MOST_READER_MB, type WorkbookReadEnd } from '../core/workbook-read.js';

/** A process that reads one workbook. */
export interface ReaderProcess<Port> {
    /** Its end of the channel to the page. */
    give(port: Port): void;
    onExit(listener: () => void): void;
    /** The memory it takes now, in MB; `null` when that is not known. */
    memoryMb(): number | null;
    /** At once, also in the middle of its work. */
    end(): void;
}

export interface WorkbookReadsPorts<Port> {
    readonly start: () => ReaderProcess<Port>;
}

interface Reading { readonly over: Promise<WorkbookReadEnd>; readonly settle: (end: WorkbookReadEnd) => void; reader: { end(): void } | null; cancel: () => void }

/**
 * THE PROCESSES THAT READ WORKBOOKS (Tynn #1660), kept by the window's main process. A workbook is read in a process of its
 * own, with its own limits of time and memory: one process for one file.
 */
export class WorkbookReads<Port> {
    readonly #ports: WorkbookReadsPorts<Port>;
    readonly #readings = new Map<number, Map<string, Reading>>();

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
        if (!reading || reading.reader) return;
        let reader: ReaderProcess<Port>;
        try { reader = this.#ports.start(); } catch { this.#end(owner, id, 'ended'); return; }
        reading.reader = reader;
        const late = setTimeout(() => { this.#end(owner, id, 'late'); }, LONGEST_READ_MS);
        const measured = setInterval(() => { if ((reader.memoryMb() ?? 0) > MOST_READER_MB) this.#end(owner, id, 'ended'); }, MEASURE_EVERY_MS);
        reading.cancel = () => { clearTimeout(late); clearInterval(measured); };
        reader.onExit(() => { this.#end(owner, id, 'ended'); });
        reader.give(port);
    }

    stop(owner: number, id: string): void {
        this.#end(owner, id, 'stopped');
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

    #end(owner: number, id: string, end: WorkbookReadEnd): void {
        const own = this.#readings.get(owner), reading = own?.get(id);
        if (!own || !reading) return;
        own.delete(id);
        if (own.size === 0) this.#readings.delete(owner);
        reading.cancel();
        reading.reader?.end();
        reading.settle(end);
    }
}
