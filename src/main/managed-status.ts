import { writeTextPrivate } from './store.js';
import type { Schedule } from './managed-machine.js';

/**
 * HOW A CLOUD WORKSTATION IS, FOR THE PROGRAM THAT KEEPS IT (Tynn #1567): `<runtime>/workstation-status.json`, written by its host every
 * {@link MACHINE_STATUS_MS}, so that a host that hangs is seen by the file's age. It says nothing an agent wrote and no name.
 * `machine.json` there is something else: the mark of which machine the files were made on (data-root.ts).
 * A person's own computer writes none: there the launcher and the window ask the host itself.
 */
export const MACHINE_STATUS_MS = 10_000;

export interface MachineStatusNow {
    /** The link to its owner's other machines (tynn-network.ts `RelayHostStatus`). */
    readonly relay: string;
    readonly signedIn: boolean;
    /** Why it is not signed in to Tynn, in words. */
    readonly why: string | null;
    /** What a restart now would cut off. */
    readonly agentsWorking: number;
    readonly terminals: number;
    /** Its last run did not end as it should, so its agents wait for a person (Tynn #386). */
    readonly safeMode: boolean;
}

export function startMachineStatus(p: {
    readonly file: string; readonly pid: number; readonly version: string | null; readonly read: () => MachineStatusNow;
    readonly schedule: Schedule; readonly log: (line: string) => void; readonly now?: () => number; readonly write?: (file: string, text: string) => Promise<void>;
}): () => void {
    let stopped = false, failed = false, cancel: () => void = () => {};
    const write = async (): Promise<void> => {
        try {
            await (p.write ?? writeTextPrivate)(p.file, JSON.stringify({ v: 1, pid: p.pid, version: p.version, at: (p.now ?? Date.now)(), ...p.read() }));
            failed = false;
        } catch (error) {
            if (!failed) p.log(`machine status: could not be written: ${error instanceof Error ? error.message : String(error)}`);
            failed = true;
        }
        if (!stopped) cancel = p.schedule(MACHINE_STATUS_MS, () => { void write(); });
    };
    void write();
    return () => { stopped = true; cancel(); };
}
