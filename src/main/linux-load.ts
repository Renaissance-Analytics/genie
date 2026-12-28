import type { LoadReader, PutAnswer } from './load-reader.js';

export interface LinuxPorts {
    readonly read: (path: string) => string | null;
    readonly list: (path: string) => readonly string[];
    readonly mkdir: (path: string) => void;
    readonly rmdir: (path: string) => void;
    readonly write: (path: string, text: string) => void;
    readonly now: () => number;
    /** How long a look took, for the pause after it. */
    readonly clock: () => number;
    readonly later: (fn: () => void, ms: number) => () => void;
    readonly pid: number;
    readonly uid: number;
}

export const statOf = (_text: string): { name: string } | null => null;

export class LinuxLoad implements LoadReader {
    readonly countsTrees = false;
    constructor(private readonly ports: LinuxPorts) {}
    start(on: Parameters<LoadReader['start']>[0]): void { this.ports.later(() => { on.ended('not yet'); }, 0); }
    put(): Promise<PutAnswer> { return Promise.resolve({ ok: false, why: null, had: 0 }); }
    own(): void { /* not yet */ }
    drop(): void { /* not yet */ }
    stop(): void { /* not yet */ }
}
