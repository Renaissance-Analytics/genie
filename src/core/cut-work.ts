import type { TimedEvent } from './stream-view.js';

/** Tynn #1119: what a run would lose if its process ended now. (Stub: the test is written first.) */
export interface CutWork {
    readonly subagents: readonly { readonly id: string; readonly description: string | null }[];
    readonly jobs: readonly { readonly id: string | null; readonly cron: string; readonly recurring: boolean; readonly prompt: string }[];
}

export function cutWork(_rows: readonly TimedEvent[], _nowMs: number): CutWork {
    return { subagents: [], jobs: [] };
}
