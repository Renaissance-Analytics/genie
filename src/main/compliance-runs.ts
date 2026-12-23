import type { ReviewRun, RunEnd, RunProgress } from '../core/compliance/runs.js';

/**
 * EVERY RUN OF A REVIEW ON THIS HOST (Tynn #520): who started it, how far it is, and how it ended, also when it left no report.
 * The runs are a file in Genie's home, so a run that Genie stopped under is told as that at the next start. How far one is
 * is only in memory.
 */
export interface RunsPorts {
    /** Null keeps them for this run of Genie only. */
    readonly file: string | null;
    readonly now?: () => number;
    readonly log?: (line: string) => void;
}

export class ComplianceRuns {
    constructor(_ports: RunsPorts = { file: null }) {}
    /** What changed, by its workspace. */
    onChange(_listener: (workspaceId: string) => void): () => void { return () => {}; }
    begin(_workspaceId: string, _run: Pick<ReviewRun, 'flow' | 'title' | 'by' | 'agent'>, _total: number): string { return ''; }
    progress(_id: string, _now: Partial<RunProgress>): void {}
    end(_id: string, _end: RunEnd): void {}
    /** The newest first. */
    async of(_workspaceId: string): Promise<readonly (ReviewRun & { readonly progress: RunProgress | null })[]> { return []; }
    /** Whether an earlier file could not be read, so runs of then are not here. */
    lost(): boolean { return false; }
    /** What was asked to be kept is on disk. */
    async flushed(): Promise<void> {}
}
