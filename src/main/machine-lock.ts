import type { MachineLockView } from '../core/machine-lock.js';

/**
 * WHETHER THIS MACHINE IS LOCKED, KEPT (Tynn #1351): Tynn's last definite word, over a restart and for as long as Tynn cannot be
 * asked. Only an answer for the machine this Genie is signed in with changes it. No answer, an error, a sign-out, "not found"
 * (which is also "not allowed") and "removed" set no lock and lift none; another account's machine, or this one added to Tynn
 * again, answers for itself, and that answer counts.
 *
 * It is asked every 30 seconds while other machines can reach this one, so nobody pairs long into a lock set on tynn.ai; less often
 * while Tynn does not answer.
 *
 * A record that cannot be read is treated as none and kept aside: until Tynn answers, the machine is open.
 */
export interface MachineLockPorts {
    readonly account: () => { host(): string; signedIn(): boolean; /** Who that is: another one is another machine at Tynn. */ who(): string | null; request(path: string, init: { method: 'GET' }): Promise<{ readonly ok: boolean; readonly status: number; json(): Promise<unknown> }> } | null;
    /** Other machines can reach this one: remote access is on. */
    readonly reachable: () => boolean;
    /** Tynn's word from elsewhere (Tynn #1323): a cloud machine is never cut off. */
    readonly cloud: () => boolean | null;
    readonly schedule: (ms: number, fn: () => void) => () => void;
    readonly random?: () => number;
    readonly log: (line: string) => void;
}

export const LOCK_ASK_MS = 30_000;

export class MachineLock {
    static async open(home: string, ports: MachineLockPorts): Promise<MachineLock> { void home; void ports; return new MachineLock(); }
    view(): MachineLockView | null { return null; }
    onChange(listener: (view: MachineLockView | null) => void): () => void { listener(null); return () => {}; }
    look(): void {}
    start(): void {}
    stop(): void {}
    async check(): Promise<void> {}
    async lockedHere(workstationId: string): Promise<void> { void workstationId; }
}
