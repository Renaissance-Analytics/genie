import { randomUUID } from 'node:crypto';
import { rename } from 'node:fs/promises';
import { KEPT_RUNS, keptRuns, keptRunsOf, type ReviewRun, type RunEnd, type RunProgress } from '../core/compliance/runs.js';
import { readJson, writeJsonAtomic } from './store.js';

/**
 * EVERY RUN OF A REVIEW ON THIS HOST (Tynn #520): who started it, how far it is, and how it ended, also when it left no report.
 * The runs are a file in Genie's home, so a run that Genie stopped under is told as that at the next start. How far one is
 * is only in memory. That a run cannot be kept never stops it: it is known until Genie stops.
 */
export interface RunsPorts {
    /** Null keeps them for this run of Genie only. */
    readonly file: string | null;
    readonly now?: () => number;
    readonly log?: (line: string) => void;
}

export type SeenRun = ReviewRun & { readonly progress: RunProgress | null };

const UNDER_WAY = 'Genie stopped while it was under way, so there is no report.';
const WAITED = 'Genie stopped while its report waited for a person, so it was not saved.';
const ANSWERS_WAITED = 'Genie stopped while that waited for a person, so it was not saved.';
/** As the next start finds it: what was not over then is over. */
function afterRestart(run: ReviewRun): ReviewRun {
    const { end } = run;
    if (end?.kind === 'answers' && end.waits) return { ...run, end: { kind: 'answers', found: end.found, asked: end.asked, not_saved: ANSWERS_WAITED } };
    return end === null || end.kind === 'waits' ? { ...run, end: { kind: 'interrupted', reason: end === null ? UNDER_WAY : WAITED } } : run;
}

export class ComplianceRuns {
    readonly #ports: RunsPorts;
    readonly #listeners = new Set<(workspaceId: string) => void>();
    /** The newest first. Those of earlier starts come in behind once the file is read. */
    readonly #runs = new Map<string, ReviewRun[]>();
    readonly #progress = new Map<string, RunProgress>();
    readonly #read: Promise<void>;
    #saving: Promise<void> = Promise.resolve();
    #lost = false;
    #writes: boolean;

    constructor(ports: RunsPorts = { file: null }) {
        this.#ports = ports;
        this.#writes = ports.file !== null;
        this.#read = this.#open();
    }

    /** What changed, by its workspace. */
    onChange(listener: (workspaceId: string) => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

    begin(workspaceId: string, run: Pick<ReviewRun, 'flow' | 'title' | 'by' | 'agent'>, total: number): string {
        const id = randomUUID();
        this.#runs.set(workspaceId, [{ id, ...run, started: new Date(this.#now()).toISOString(), end: null }, ...(this.#runs.get(workspaceId) ?? [])]);
        this.#progress.set(id, { done: 0, total, stopping: false });
        this.#changed(workspaceId, true);
        return id;
    }

    progress(id: string, now: Partial<RunProgress>): void {
        const was = this.#progress.get(id), workspaceId = this.#workspaceOf(id);
        if (!was || workspaceId === null) return;
        const next = { ...was, ...now };
        if (JSON.stringify(next) === JSON.stringify(was)) return;
        this.#progress.set(id, next);
        this.#changed(workspaceId, false);
    }

    end(id: string, end: RunEnd): void {
        const workspaceId = this.#workspaceOf(id);
        if (workspaceId === null) return;
        this.#progress.delete(id);
        this.#runs.set(workspaceId, kept(this.#runs.get(workspaceId)!.map((r) => (r.id === id ? { ...r, end } : r))));
        this.#changed(workspaceId, true);
    }

    /** The newest first. */
    async of(workspaceId: string): Promise<readonly SeenRun[]> {
        await this.#read;
        return (this.#runs.get(workspaceId) ?? []).map((r) => ({ ...r, progress: this.#progress.get(r.id) ?? null }));
    }

    /** Whether an earlier file could not be read, so runs of then are not here. */
    lost(): boolean { return this.#lost; }

    /** What was asked to be kept is on disk. */
    async flushed(): Promise<void> { await this.#read; await this.#saving; }

    async #open(): Promise<void> {
        const { file } = this.#ports;
        if (file === null) return;
        let raw: unknown = null, why: string | null = null;
        try { raw = await readJson<unknown>(file, null); } catch (error) { why = error instanceof Error ? error.name : 'an error'; }
        const found = raw === null ? null : keptRunsOf(raw);
        if (why !== null || (raw !== null && found === null)) {
            this.#lost = true;
            const aside = `${file}.corrupt-${this.#now()}`;
            // One that cannot be moved is left as it is and not written over.
            const moved = await rename(file, aside).then(() => true, () => false);
            this.#writes = moved;
            this.#ports.log?.(`compliance runs: the file could not be read${moved ? ' and was moved aside' : ', and this start keeps its runs in memory'}`);
            return;
        }
        let over = false;
        for (const [workspaceId, runs] of found ?? []) {
            const then = runs.map(afterRestart);
            over ||= then.some((r, i) => r !== runs[i]);
            this.#runs.set(workspaceId, kept([...(this.#runs.get(workspaceId) ?? []), ...then]));
        }
        if (over) this.#save();
    }

    #workspaceOf(id: string): string | null { return [...this.#runs].find(([, runs]) => runs.some((r) => r.id === id))?.[0] ?? null; }
    #now(): number { return (this.#ports.now ?? Date.now)(); }

    #changed(workspaceId: string, keep: boolean): void {
        if (keep) this.#save();
        for (const listener of [...this.#listeners]) { try { listener(workspaceId); } catch { /* the next change says it again */ } }
    }

    #save(): void {
        this.#saving = this.#saving.then(async () => {
            await this.#read;
            if (this.#writes && this.#ports.file !== null) await writeJsonAtomic(this.#ports.file, keptRuns(this.#runs));
        }).catch((error: unknown) => { this.#ports.log?.(`compliance runs: could not be kept: ${error instanceof Error ? error.name : 'an error'}`); });
    }
}

/** The last ones. One that is not over is never dropped. */
function kept(runs: readonly ReviewRun[]): ReviewRun[] {
    let n = 0;
    return runs.filter((r) => r.end === null || ++n <= KEPT_RUNS);
}
