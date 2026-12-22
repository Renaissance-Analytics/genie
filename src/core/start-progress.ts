import { join } from 'node:path';

/**
 * THE HOST'S START, SAID AS IT GOES (Tynn #1153, issue #840), as its stop is (stop-progress.ts). The launcher waits for a new
 * host for as long as its start moves and ends one that stands still: the host writes `<runtime>/host-starting.json` as it
 * begins and at the end of each step of its boot, with its own pid, and removes it once it serves (host.json says the rest).
 */
export const START_PROGRESS_FILE = 'host-starting.json';

export interface StartProgressPorts {
    readonly pid: number;
    readonly now: () => number;
    /** Writes the file whole (a temporary file renamed over it). */
    readonly write: (file: string, text: string) => void;
    readonly remove: (file: string) => void;
}

export interface StartProgress {
    /** The step that has just ended (`begin`: the host holds its endpoint). */
    step(step: string): void;
    served(): void;
}

export function startProgress(runtimeDir: string, ports: StartProgressPorts): StartProgress {
    const file = join(runtimeDir, START_PROGRESS_FILE);
    return {
        step(step) { try { ports.write(file, JSON.stringify({ pid: ports.pid, step, at: ports.now() })); } catch { /* a start is never held by its own progress note */ } },
        served() { try { ports.remove(file); } catch { /* as above */ } },
    };
}
