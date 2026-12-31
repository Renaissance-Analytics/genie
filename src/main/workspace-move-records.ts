import { closeSync, fsyncSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { renameOverSync } from '../core/atomic-rename.js';
import { moveRecordOf, type MoveRecord } from '../core/workspace-move.js';

/**
 * THE MOVES THAT HAVE NOT ENDED, ON DISK (Tynn #1778): one record per workspace, written and flushed before the step it names
 * is taken, so that what a power cut leaves is never ahead of it. No file while nothing moves.
 */
export class MoveRecords {
    readonly #records = new Map<string, MoveRecord>();

    constructor(private readonly file: string, private readonly log: (line: string) => void = () => {}) {
        let raw: unknown;
        try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`the moves that were under way could not be read: ${error instanceof Error ? error.message : String(error)}`);
            return;
        }
        for (const one of Array.isArray(raw) ? raw : []) { const record = moveRecordOf(one); if (record) this.#records.set(record.workspaceId, record); }
    }

    list(): readonly MoveRecord[] { return [...this.#records.values()]; }
    put(record: MoveRecord): void { this.#write(new Map(this.#records).set(record.workspaceId, record)); }
    drop(workspaceId: string): void { if (!this.#records.has(workspaceId)) return; const rest = new Map(this.#records); rest.delete(workspaceId); this.#write(rest); }

    /** On disk first; only then is it what this says. */
    #write(records: Map<string, MoveRecord>): void {
        if (records.size === 0) rmSync(this.file, { force: true });
        else {
            const temp = `${this.file}.${process.pid}.tmp`;
            const at = openSync(temp, 'w', 0o600);
            try { writeSync(at, JSON.stringify([...records.values()])); fsyncSync(at); } finally { closeSync(at); }
            renameOverSync(temp, this.file);
        }
        this.#records.clear();
        for (const [id, record] of records) this.#records.set(id, record);
    }
}
