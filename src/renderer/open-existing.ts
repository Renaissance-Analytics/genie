import type { Theirs } from './working.js';

/** What a folder that is added turned out to be: `R` as its set-up reads it, `P` as an older host's plan. */
export interface OpenExisting<R, P> {
    /** The host's picker; `null` = put away. */
    readonly pick: () => Promise<string | null>;
    /** Reads it for the set-up. Absent: this host has none, and gives a plan. */
    readonly read: ((path: string) => Promise<R>) | undefined;
    readonly plan: (path: string) => Promise<P | undefined>;
    readonly onRead: (read: Extract<R, { ok: true }>) => void;
    readonly onPlan: (plan: P) => void;
}

/**
 * OPEN EXISTING FOLDER (Tynn #1285): picked, read, and then its set-up opens. A folder that could not be read is answered to the card
 * that was pressed. `wanted` = the person is still at that card: if not, nothing opens over what they went on to.
 */
export async function openExistingFolder<R extends { readonly ok: boolean }, P>({ pick, read, plan, onRead, onPlan }: OpenExisting<R, P>, theirs: Theirs, wanted: () => boolean): Promise<unknown> {
    const path = await theirs(pick());
    if (path === null || !wanted()) return undefined;
    if (read === undefined) {
        const made = await plan(path);
        if (made !== undefined && wanted()) onPlan(made);
        return undefined;
    }
    const got = await read(path);
    if (!wanted()) return undefined;
    if (!got.ok) return got;
    onRead(got as Extract<R, { ok: true }>);
    return undefined;
}
