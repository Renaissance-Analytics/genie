import type { AgentShutdownDrain, EndedAgent } from '../core/agent-shutdown-drain.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import type { StartRefused } from '../core/start-refused.js';
import type { SessionHost } from './session-host.js';
import type { Store } from './store.js';

/**
 * WHO WAS STOPPED BECAUSE IT WAS READY FOR AN UPDATE COMES BACK (Tynn #1535): on the lists of the restart from its stop on, and started
 * here when the update is called off.
 */
export interface ComesBackPorts {
    readonly host: Pick<SessionHost, 'endForShutdown' | 'ended' | 'deliverKept'>;
    readonly lists: Pick<Store, 'addToAtQuit' | 'dropFromAtQuit'>;
    readonly drain: () => Pick<AgentShutdownDrain, 'ended'>;
    readonly find: (id: string) => AgentRecord | null;
    readonly start: (record: AgentRecord) => Promise<{ ok: true } | StartRefused>;
    /** What an agent cut in a turn is told after an update that was called off. */
    readonly goOn: string;
    readonly say: (line: string) => void;
    readonly log: (line: string) => void;
    readonly changed: () => void;
}

const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class ComesBack {
    readonly #ports: ComesBackPorts;
    #written: Promise<unknown> = Promise.resolve();

    constructor(ports: ComesBackPorts) { this.#ports = ports; }

    /** What was put on the lists so far is on disk. */
    async written(): Promise<void> { await this.#written; }

    end(id: string, interrupted: boolean): void {
        const { host, lists, log, say, changed } = this.#ports;
        // On the lists first: whoever records this shutdown finds it there, and it comes back.
        this.#written = Promise.all([this.#written, lists.addToAtQuit(id, interrupted).catch((error: unknown) => { say(`an agent stopped for the shutdown could not be recorded: ${wordsOf(error)}`); })]);
        log(`${this.#name(id)} is ready for the shutdown and stopped now`);
        host.endForShutdown(id as AgentId);
        changed();
    }

    /** Called off: each comes back as after a restart, with what was held for it; one cut in a turn is told to go on. */
    restart(ended: readonly EndedAgent[]): void {
        for (const agent of ended) void this.#back(agent).catch((error: unknown) => {
            const line = `${this.#name(agent.id)} did not start again after the shutdown was called off: ${wordsOf(error)}`;
            this.#ports.say(line); this.#ports.log(line);
        });
    }

    async #back({ id, interrupted }: EndedAgent): Promise<void> {
        const { host, lists, find, start, goOn } = this.#ports;
        const record = find(id);
        if (!record) return;
        await host.ended(record.id);
        const started = await start(record);
        if (!started.ok) throw new Error(started.reason);
        await lists.dropFromAtQuit(id);
        await host.deliverKept(record.id, interrupted ? { text: goOn, by: 'genie', turn: true } : undefined);
    }

    #name(id: string): string { return this.#ports.find(id)?.name ?? id; }
}
