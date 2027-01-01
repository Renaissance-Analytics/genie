import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { renameOverSync } from '../core/atomic-rename.js';

/** Why whatever is not the person does not start it. */
export const STOPPED_BY_PERSON = 'the person stopped it, and only the person starts it again';

/**
 * WHICH AGENTS THE PERSON STOPPED (Tynn #1771): nothing but the person starts one of these. Mail, a schedule and a flow each started a
 * stopped agent, so a rogue one was back within a minute. Kept over a restart of Genie, and written before the Stop is answered. An agent
 * that is not here, one stopped before there was such a list too, is started for its work as ever.
 */
export class StoppedByPerson {
    readonly #file: string;
    readonly #log: (line: string) => void;
    readonly #ids: Set<string>;

    private constructor(file: string, log: (line: string) => void) {
        this.#file = file;
        this.#log = log;
        this.#ids = new Set(this.#read());
    }

    static open(home: string, log: (line: string) => void = () => undefined): StoppedByPerson { return new StoppedByPerson(join(home, 'stopped-by-person.json'), log); }

    has(id: string): boolean { return this.#ids.has(id); }
    mark(id: string): void { if (!this.#ids.has(id)) { this.#ids.add(id); this.#write(); } }
    clear(id: string): void { if (this.#ids.delete(id)) this.#write(); }

    /** One that cannot be written holds until Genie closes, and is said. */
    #write(): void {
        const temp = `${this.#file}.${process.pid}.tmp`;
        try { writeFileSync(temp, JSON.stringify({ agents: [...this.#ids] }), { mode: 0o600 }); renameOverSync(temp, this.#file); }
        catch (error) { this.#log(`which agents the person stopped could not be written down: ${error instanceof Error ? error.message : String(error)}`); }
    }

    #read(): string[] {
        try {
            const { agents } = JSON.parse(readFileSync(this.#file, 'utf8')) as { agents?: unknown };
            if (!Array.isArray(agents)) throw new Error('it holds no list');
            return agents.filter((id): id is string => typeof id === 'string');
        } catch (error) {
            // None there is the usual start.
            if ((error as NodeJS.ErrnoException | null)?.code !== 'ENOENT') this.#log(`which agents the person stopped could not be read, so their mail starts them: ${error instanceof SyntaxError ? 'the file is damaged' : error instanceof Error ? error.message : String(error)}`);
            return [];
        }
    }
}
