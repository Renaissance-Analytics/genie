import { closeSync, fsyncSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs';
import { renameOverSync } from '../core/atomic-rename.js';
import { moveRecordOf, moveToldOf, type MoveRecord, type MoveTold } from '../core/workspace-move.js';

/**
 * THE MOVES THAT HAVE NOT ENDED, ON DISK (Tynn #1778): one record per workspace, written and flushed before the step it names
 * is taken, so that no step is taken that the next host would not know of. The copied files themselves are not flushed: the
 * next host compares them again (workspace-move-same.ts). Beside them, how a move ended, until the person has read it. No file
 * while there is neither.
 */
/** The same map when it is not in it. */
function without<T>(map: ReadonlyMap<string, T>, id: string): ReadonlyMap<string, T> { if (!map.has(id)) return map; const rest = new Map(map); rest.delete(id); return rest; }
function replace<T>(map: Map<string, T>, by: ReadonlyMap<string, T>): void { if (map === by) return; map.clear(); for (const [id, one] of by) map.set(id, one); }

export class MoveRecords {
    readonly #records = new Map<string, MoveRecord>();
    readonly #told = new Map<string, MoveTold>();

    constructor(private readonly file: string, private readonly log: (line: string) => void = () => {}) {
        let raw: unknown;
        try { raw = JSON.parse(readFileSync(file, 'utf8')); } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`the moves that were under way could not be read: ${error instanceof Error ? error.message : String(error)}`);
            return;
        }
        for (const one of Array.isArray(raw) ? raw : []) {
            const record = moveRecordOf(one), told = record ? null : moveToldOf(one);
            if (record) this.#records.set(record.workspaceId, record); else if (told) this.#told.set(told.workspaceId, told);
        }
    }

    list(): readonly MoveRecord[] { return [...this.#records.values()]; }
    put(record: MoveRecord): void { this.#write(new Map(this.#records).set(record.workspaceId, record), this.#told); }
    drop(workspaceId: string): void { this.#write(without(this.#records, workspaceId), this.#told); }
    told(): readonly MoveTold[] { return [...this.#told.values()]; }
    tell(told: MoveTold): void { this.#write(this.#records, new Map(this.#told).set(told.workspaceId, told)); }
    read(workspaceId: string): void { this.#write(this.#records, without(this.#told, workspaceId)); }

    /** On disk first; only then is it what this says. */
    #write(records: ReadonlyMap<string, MoveRecord>, told: ReadonlyMap<string, MoveTold>): void {
        if (records === this.#records && told === this.#told) return;
        if (records.size + told.size === 0) rmSync(this.file, { force: true });
        else {
            const temp = `${this.file}.${process.pid}.tmp`;
            const at = openSync(temp, 'w', 0o600);
            try { writeSync(at, JSON.stringify([...records.values(), ...told.values()])); fsyncSync(at); } finally { closeSync(at); }
            renameOverSync(temp, this.file);
        }
        replace(this.#records, records); replace(this.#told, told);
    }
}
