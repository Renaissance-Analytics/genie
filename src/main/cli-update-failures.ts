import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';
import { PROVIDER_TOOL } from '../core/cli-repair.js';
import { heldBack, nextFailure, retryAt, type CliUpdateFailure } from '../core/cli-update-backoff.js';
import type { RepairOutcome, ToolStatus } from '../core/toolchain.js';

/**
 * THE LAST FAILED UPDATE OF EACH PROVIDER CLI (Tynn #1155), in one small file of Genie's, so the next start knows of it
 * (core/cli-update-backoff.ts says how long it waits) and the Toolchain row can say it. Read each time: the start and the
 * toolchain are different objects over the same file. A file that cannot be read or written holds nothing back.
 */
type Outcome = RepairOutcome | { readonly kind: 'refused'; readonly reason: string };

export class CliUpdateFailures {
    readonly #file: string;
    readonly #now: () => number;
    constructor(file: string, now: () => number = Date.now) { this.#file = file; this.#now = now; }

    #read(): Record<string, CliUpdateFailure> {
        try {
            const parsed: unknown = JSON.parse(readFileSync(this.#file, 'utf8'));
            if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
            return Object.fromEntries(Object.entries(parsed as Record<string, Partial<CliUpdateFailure> | null>).filter((e): e is [string, CliUpdateFailure] =>
                typeof e[1]?.to === 'string' && typeof e[1].reason === 'string' && typeof e[1].at === 'number' && typeof e[1].times === 'number'));
        } catch { return {}; }
    }

    #write(all: Record<string, CliUpdateFailure>): void {
        try {
            mkdirSync(dirname(this.#file), { recursive: true });
            const part = `${this.#file}.${process.pid}.part`;
            writeFileSync(part, JSON.stringify(all));
            renameOverSync(part, this.#file);
        } catch { /* not kept: the next start tries again, as before */ }
    }

    latest(provider: string): CliUpdateFailure | null { return this.#read()[provider] ?? null; }

    /** The failure the start waits on for this update, and until when; `null` = try it. */
    held(provider: string, from: string | null, to: string): { readonly reason: string; readonly until: number } | null {
        const f = this.latest(provider);
        return heldBack(f, from, to, this.#now()) ? { reason: f.reason, until: retryAt(f) } : null;
    }

    failed(provider: string, update: { readonly from: string | null; readonly to: string; readonly reason: string }): void {
        const all = this.#read();
        this.#write({ ...all, [provider]: nextFailure(all[provider] ?? null, update, this.#now()) });
    }

    clear(provider: string): void {
        const { [provider]: gone, ...rest } = this.#read();
        if (gone) this.#write(rest);
    }
}

/** Run an update and keep how it ended. With no version named there is nothing a later start could match: only a success counts. */
export async function recordedCliUpdate<T extends Outcome>(failures: CliUpdateFailures, provider: string, from: string | null, version: string | null, run: () => Promise<T>): Promise<T> {
    const outcome = await run();
    if (outcome.kind === 'repaired') failures.clear(provider);
    else if (version !== null) failures.failed(provider, { from, to: version, reason: outcome.reason });
    return outcome;
}

/** The rows of CLIs whose last update failed and whose version is still the one it failed from. */
export function withUpdateFailures(statuses: readonly ToolStatus[], failures: CliUpdateFailures): ToolStatus[] {
    return statuses.map((status) => {
        const provider = Object.entries(PROVIDER_TOOL).find(([, tool]) => tool === status.tool)?.[0];
        const f = provider === undefined ? null : failures.latest(provider);
        return f !== null && status.installed !== null && f.from === status.installed ? { ...status, updateFailed: { version: f.to, reason: f.reason } } : status;
    });
}
