import type { LoadAnswer, LoadOwner, LoadStep } from '../core/computer-load.js';
import type { RawProcess } from '../core/load-attribution.js';
import type { LoadReader } from './load-reader.js';
import type { SpawnProfile } from './spawn-relay.js';

export interface LoadHostPorts {
    readonly reader: LoadReader;
    /** An agent's name and workspace, as the person knows them. */
    readonly agent: (id: string) => { readonly name: string; readonly workspace: string } | null;
    /** Whose each terminal, kept process and site's server is now; `null`: nobody's yet, so Genie's own. */
    readonly ptyOwners: () => (pty: Pty) => LoadOwner | null;
    readonly log: (line: string) => void;
    readonly later: (fn: () => void, ms: number) => () => void;
}

export const AGAIN_MS: readonly number[] = [5_000, 30_000, 120_000, 600_000];
export const RESTARTED = 'the counter ended while this ran';
export interface Pty { readonly profile: SpawnProfile; readonly id: string; readonly pid: number }

export class ComputerLoadHost {
    constructor(private readonly ports: LoadHostPorts) {}
    start(): void { this.ports.reader.start({ reading: () => { /* not yet */ }, ended: () => { /* not yet */ } }); }
    agentStarted(_agentId: string, _run: number, _pids: readonly number[]): void { /* not yet */ }
    agentEnded(_agentId: string, _run: number): void { /* not yet */ }
    spawnHost(_profile: SpawnProfile, _pid: number): void { /* not yet */ }
    ptys(_all: readonly Pty[]): void { /* not yet */ }
    now(): LoadAnswer | null { return null; }
    history(): { readonly steps: readonly LoadStep[]; readonly names: ReadonlyMap<string, LoadOwner> } { return { steps: [], names: new Map() }; }
    stop(): void { /* not yet */ }
}
export const loadReaderHere = (_folder: string): LoadReader | null => null;
export const psRows = (_out: string, _now: number): RawProcess[] => [];

export interface PtyBooks {
    readonly terminals: ReadonlyArray<{ readonly id: string; readonly workspaceId: string; readonly shell: string }>;
    /** The supervisor's: kept processes, and what the sites and the hosting run. */
    readonly supervised: ReadonlyArray<{ readonly id: string; readonly workspaceId: string; readonly name: string; readonly pid: number | null }>;
    readonly kept: ReadonlyArray<{ readonly id: string; readonly by?: string }>;
    /** The agent that opened a terminal, or whose own terminal it is (a Take Over). */
    readonly openedBy: (terminalId: string) => string | null;
    /** A workspace's name; `null`: none of the person's (Genie's own terminals). */
    readonly workspace: (id: string) => string | null;
}

export const ptyOwnersOf = (_books: PtyBooks): (pty: Pty) => LoadOwner | null => () => null;
