import type { RawReading } from '../core/load-attribution.js';

/** What a reader said about one program it was asked to count. */
export interface PutAnswer {
    /** The system counts it from now on, with everything it starts. */
    readonly ok: boolean;
    readonly why: string | null;
    /** How many programs it had started before that: they are looked at, never moved. */
    readonly had: number;
}

/** One system's way to read the machine (Tynn #1439): a job on Windows, /proc and a group on Linux, `ps` on macOS. */
export interface LoadReader {
    /** `true`: a program put in is counted with all it starts, and one that could not be has a gap to name. */
    readonly countsTrees: boolean;
    start(on: { readonly reading: (raw: RawReading) => void; readonly ended: (why: string) => void }): void;
    /** `split`: each child of it is somebody else's (a spawn host and its terminals). */
    put(key: string, pid: number, split: boolean): Promise<PutAnswer>;
    /** The child `pid` of a split one has an owner. `true`: it was with nobody's already, so what it used until now stays there. */
    own(key: string, pid: number): Promise<boolean>;
    drop(key: string): void;
    stop(): void;
}
