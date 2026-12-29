import { createRequire, syncBuiltinESMExports } from 'node:module';

/**
 * A FAKED CLOCK BESIDE A REAL DISK (Tynn #1480). A test steps `setTimeout` by minutes in a fraction of a second, while what goes through an
 * agent's chat takes as long as the disk does. On a slow disk the limit Genie sets on one read of a chat was then over before the read
 * could answer, and the test saw a message left behind that Genie had only been given no time for.
 */
const realTimeout = setTimeout, realClear = clearTimeout;

/** `OWED_READ_MS` in session-host.ts: the longest one read of an agent's chat may take. */
export const READ_LIMIT_MS = 30_000;

/** `SessionHost`'s `readLater`: that limit in the machine's own time, as the read it is for; every other wait on the clock the test moves. */
export const readLimitInRealTime = (ms: number, fire: () => void): (() => void) => {
    if (ms !== READ_LIMIT_MS) { const timer = setTimeout(fire, ms); return () => { clearTimeout(timer); }; }
    const timer = realTimeout(fire, ms);
    timer.unref();
    return () => { realClear(timer); };
};

/** The machine's own time, whatever the clock says. */
export const disk = (ms = 5): Promise<void> => new Promise((r) => { realTimeout(r, ms); });

/**
 * Waits for something with no time of its own to keep, `within` real milliseconds at the most. The clock goes 20 s ahead beside the disk, and
 * from then on it goes with real time: a wait that only begins after that, such as a write tried again, still ends.
 */
export async function besideTheDisk(step: (ms: number) => Promise<void>, done: () => boolean, within = 10_000): Promise<void> {
    let last = Date.now(), owed = 0;
    for (let i = 0, end = last + within; !done() && Date.now() < end; i += 1) {
        const now = Date.now();
        if (i < 400) await step(50);
        else for (owed += now - last; owed >= 50 && !done(); owed -= 50) await step(50);
        last = now;
        await disk();
    }
}

const SLOWED = ['open', 'readFile', 'writeFile', 'appendFile', 'rename', 'mkdir', 'rmdir', 'unlink', 'stat', 'lstat', 'readdir'] as const;

/** Every file call of this process takes `ms` longer, whoever makes it, until what this answers is called: `calls` says how many did. */
export function slowDisk(ms: number): { calls(): number; end(): void } {
    const fsp = createRequire(import.meta.url)('node:fs/promises') as Record<string, (...args: unknown[]) => Promise<unknown>>;
    const was = SLOWED.map((name) => [name, fsp[name]!] as const);
    let calls = 0;
    for (const [name, call] of was) fsp[name] = async (...args) => { calls += 1; await disk(ms); return call(...args); };
    syncBuiltinESMExports();
    return { calls: () => calls, end: () => { for (const [name, call] of was) fsp[name] = call; syncBuiltinESMExports(); } };
}
