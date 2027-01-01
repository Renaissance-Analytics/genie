/**
 * HOW MANY PEOPLE ON THIS MACHINE'S LIST ARE NOT LET IN YET (Tynn #1117), so that it is said without anybody opening the page:
 * the list is read once this machine is registered, whenever Tynn says that it changed, and about once an hour after that, should
 * that have been missed. Opening Settings or the page reads it too.
 */
const AGAIN_MS = 55 * 60_000;

export interface HeldCountPorts {
    /** This machine's id at Tynn; null = it is not registered. */
    readonly workstationId: () => string | null;
    /** Tynn's last word on whether it runs in the cloud: nobody is ever held there. */
    readonly cloud: () => boolean | null;
    /** Reads the list; true when Tynn answered with it. */
    readonly read: () => Promise<boolean>;
    readonly now: () => number;
}

/** Look whether it is time to read, and read; `now`: it is. Called as often as one likes. */
export function heldCount(ports: HeldCountPorts): (now?: true) => void {
    let last: { readonly id: string; readonly at: number } | null = null;
    return (now) => {
        const id = ports.workstationId();
        if (id === null || ports.cloud() !== false) return;
        if (now !== true && last?.id === id && ports.now() - last.at < AGAIN_MS) return;
        const mine = last = { id, at: ports.now() };
        // Not answered: asked again the next time somebody looks.
        void ports.read().catch(() => false).then((read) => { if (!read && last === mine) last = null; });
    };
}
