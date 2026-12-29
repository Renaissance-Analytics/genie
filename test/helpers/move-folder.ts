import { renameSync } from 'node:fs';
import { vi } from 'vitest';

/**
 * Moves a folder as a person does. Windows refuses that while anybody has something in it open, so it is tried again for 4 seconds;
 * one that is held for good still fails the test. A move that did not go at once says how long it took and what the system said.
 */
export async function moveFolder(from: string, to: string): Promise<void> {
    const begun = performance.now();
    let refused = 0, why = '';
    try {
        await vi.waitFor(() => { try { renameSync(from, to); } catch (error) { refused += 1; why = String((error as NodeJS.ErrnoException).code ?? error); throw error; } }, { timeout: 4_000, interval: 50 });
    } finally {
        if (refused > 0) console.log(`MOVE refused ${refused} times (${why}), ${Math.round(performance.now() - begun)} ms`);
    }
}
