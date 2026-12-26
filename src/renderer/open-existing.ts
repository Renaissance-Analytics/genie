import type { Theirs } from './working.js';

/** What a folder that is added turned out to be: `R` as its set-up reads it, `P` as an older host's plan. */
export interface OpenExisting<R, P> {
    /** The host's picker; `null` = put away. */
    readonly pick: () => Promise<string | null>;
    /** Reads it for the set-up. Absent: this host has none, and gives a plan. */
    readonly read: ((path: string) => Promise<R>) | undefined;
    readonly plan: (path: string) => Promise<P | undefined>;
    readonly onRead: (read: R) => void;
    readonly onPlan: (plan: P) => void;
}

export async function openExistingFolder<R, P>(_ports: OpenExisting<R, P>, _theirs: Theirs, _wanted: () => boolean): Promise<unknown> {
    return undefined;
}
