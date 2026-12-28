import type { Readable, Writable } from 'node:stream';
import type { LoadReader, PutAnswer } from './load-reader.js';

export interface MeterChild {
    readonly stdin: Writable | null;
    readonly stdout: Readable | null;
    kill(): boolean;
    on(event: 'exit' | 'error', listener: (arg: unknown) => void): unknown;
}

export class WindowsMeter implements LoadReader {
    readonly countsTrees = true;
    constructor(private readonly startChild: () => MeterChild) {}
    start(): void { this.startChild(); }
    put(): Promise<PutAnswer> { return Promise.resolve({ ok: false, why: null, had: 0 }); }
    own(): void { /* not yet */ }
    drop(): void { /* not yet */ }
    stop(): void { /* not yet */ }
}
