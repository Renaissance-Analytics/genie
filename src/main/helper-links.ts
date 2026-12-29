import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HelperMemo } from '../core/helpers.js';
import { runtimeDir } from './paths.js';
import { writeJsonAtomic } from './store.js';

/**
 * WHAT IS KEPT OF THE AGENTS' HELPERS ACROSS A RESTART (Tynn #1426): one small link each, so a helper the agent resumes comes
 * back under its own name and its steps are found, and an end the chat was not told yet is told once. Never that one is
 * running: after a restart none is.
 */
export class HelperLinks {
    readonly #file: string;
    readonly #log: (line: string) => void;
    readonly #kept: Map<string, readonly HelperMemo[]>;

    constructor(home: string, log: (line: string) => void) {
        this.#file = join(runtimeDir(home), 'helpers.json');
        this.#log = log;
        this.#kept = new Map(this.#read());
    }

    load(agentId: string): readonly HelperMemo[] { return this.#kept.get(agentId) ?? []; }

    /** Kept at once here, and written behind it: the file is a help after a restart, never something an agent waits for. */
    save(agentId: string, memos: readonly HelperMemo[]): Promise<void> {
        this.#kept.set(agentId, memos);
        return this.#write();
    }

    /** The links go with their agents: now, and at each write of the list. `gone` = off this computer's list for good; one asleep is not. */
    async follow(gone: (agentId: string) => boolean, onListWritten: (listener: () => Promise<void>) => void): Promise<void> {
        const drop = async (): Promise<void> => {
            const ids = [...this.#kept.keys()].filter(gone);
            if (ids.length === 0) return;
            for (const id of ids) this.#kept.delete(id);
            await this.#write();
        };
        onListWritten(drop);
        await drop();
    }

    #write(): Promise<void> {
        return writeJsonAtomic(this.#file, Object.fromEntries(this.#kept)).catch((error: unknown) => { this.#log(`the links to the agents’ helpers could not be kept: ${words(error)}`); });
    }

    #read(): [string, readonly HelperMemo[]][] {
        let text: string;
        try { text = readFileSync(this.#file, 'utf8'); } catch { return []; }
        try {
            const kept: unknown = JSON.parse(text);
            if (typeof kept !== 'object' || kept === null || Array.isArray(kept)) return [];
            return Object.entries(kept).flatMap(([id, memos]) => (Array.isArray(memos) ? [[id, memos.filter(isMemo)] as [string, HelperMemo[]]] : []));
        } catch (error) { this.#log(`the links to the agents’ helpers could not be read, so a helper that is resumed gets a new one: ${words(error)}`); return []; }
    }
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

function isMemo(v: unknown): v is HelperMemo {
    if (typeof v !== 'object' || v === null) return false;
    const m = v as Record<string, unknown>, end = m['ended'];
    return typeof m['id'] === 'string' && (m['call'] === null || typeof m['call'] === 'string') && typeof m['on'] === 'string' && typeof m['since'] === 'number'
        && (m['failedAt'] === undefined || typeof m['failedAt'] === 'number')
        && (end === undefined || (typeof end === 'object' && end !== null && typeof (end as Record<string, unknown>)['at'] === 'number'
            && ['finished', 'failed'].includes(String((end as Record<string, unknown>)['outcome'])) && typeof (end as Record<string, unknown>)['report'] === 'string'));
}
