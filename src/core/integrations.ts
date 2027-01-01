/**
 * TYNN, GITHUB, CONFIG SYNC (§6.9) — the pure half.
 *
 * - Tynn is the OPTIONAL identity layer: Genie works signed out.
 * - GitHub is its own module now (core/github.ts, main/github-account.ts): Genie 1's sign-in and the real status GitHub
 *   reports, not two steps the person ticked (beta.33 item 25).
 * - Config sync writes to FOUR independent targets; each reports its own result, and one failing
 *   never blocks or hides the others.
 */

import { fileNotWritten } from './file-help.js';

export interface SyncTarget {
    readonly id: string;
    readonly label: string;
    readonly write: (payload: Readonly<Record<string, string>>) => Promise<void>;
}

export interface SyncResult {
    readonly id: string;
    readonly label: string;
    readonly ok: boolean;
    readonly error?: string;
    /** Of one that was not written: what to look at, and what to do (file-help.ts). */
    readonly path?: string;
    readonly todo?: string;
    /** The file (from the workspace) that was written and could not be made the person's only. Absent = it is, or it holds no key. */
    readonly notPrivate?: string;
}

const TARGET_COUNT = 4;

/** Four independent targets, each with its own result. Never all-or-nothing. */
export async function configSync(targets: readonly SyncTarget[], payload: Readonly<Record<string, string>>): Promise<SyncResult[]> {
    if (targets.length !== TARGET_COUNT) throw new Error(`config sync writes to four independent targets; got ${targets.length}`);
    return Promise.all(
        targets.map(async (t) => {
            try {
                await t.write(payload);
                return { id: t.id, label: t.label, ok: true };
            } catch (error) {
                return { id: t.id, label: t.label, ok: false, ...fileNotWritten(t.label, error) };
            }
        }),
    );
}
