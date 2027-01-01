import { unsavedOf } from './update-unsaved.js';

/** An update closes Genie, and what is typed and cannot be kept goes with it: that is asked before anything of it starts. `null`: nothing is installed. */
export async function installAsked<T>(device: { mayInstall?(): Promise<boolean>; notInstalled?(): void } | undefined, install: () => Promise<T | null>): Promise<T | null> {
    if (await device?.mayInstall?.() === false) return null;
    let started: T | null = null;
    try { started = await install(); return started; } finally { if (started === null || unsavedOf(started) > 0) device?.notInstalled?.(); }
}
