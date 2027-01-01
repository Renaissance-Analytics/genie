import type { AgentShutdownDrain, EndedAgent } from '../core/agent-shutdown-drain.js';
import type { AgentId, AgentRecord } from '../core/identity.js';
import type { StartRefused } from '../core/start-refused.js';
import { askedFor, type StartWhy } from '../core/start-why.js';
import type { SessionHost } from './session-host.js';
import { STOPPED_BY_PERSON, type StoppedByPerson } from './stopped-by-person.js';
import type { Store } from './store.js';

/**
 * WHO WAS STOPPED BECAUSE IT WAS READY FOR AN UPDATE COMES BACK (Tynn #1535): on the lists of the restart from its stop on, and started
 * here when the update is called off. A Stop of the person's in between takes it off again, and a start after that puts it back.
 * One a restart could not start stays on the lists for the next, until the person starts it by hand or stops it (Tynn #1602).
 */
export interface ComesBackPorts {
    readonly host: Pick<SessionHost, 'endForShutdown' | 'endedForShutdown' | 'ended' | 'startedIds' | 'deliverKept' | 'notComingBack' | 'setReturns' | 'stop'>;
    readonly lists: Pick<Store, 'addToAtQuit' | 'dropFromAtQuit' | 'startedByHand'>;
    readonly drain: () => Pick<AgentShutdownDrain, 'add' | 'drop'>;
    readonly find: (id: string) => AgentRecord | null;
    readonly start: (record: AgentRecord) => Promise<{ ok: true } | StartRefused>;
    /** What an agent cut in a turn is told after an update that was called off. */
    readonly goOn: string;
    readonly say: (line: string) => void;
    readonly log: (line: string) => void;
    readonly changed: () => void;
    /** Who the person stopped (Tynn #1771). */
    readonly marks?: Pick<StoppedByPerson, 'has' | 'mark' | 'clear'>;
    /** Told of each Stop of the person's. */
    readonly stopped?: (id: AgentId) => void;
}

const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class ComesBack {
    readonly #ports: ComesBackPorts;
    #written: Promise<unknown> = Promise.resolve();

    constructor(ports: ComesBackPorts) {
        this.#ports = ports;
        ports.host.setReturns((id, comes, cut = false, untold = false) => {
            // Stopped by the person: no turn of it is to go on. `cut` by a move or a setting: called off, this Genie tells it so with what those
            // ended; one nobody tells yet (`untold`) is told to go on.
            if (comes) { ports.drain().add({ id, interrupted: cut && untold }); this.#write(() => ports.lists.addToAtQuit(id, cut)); }
            else { ports.drain().drop(id); this.#write(() => ports.lists.dropFromAtQuit(id)); }
            ports.changed();
        });
    }

    /** The list is changed at once; a failure is said, and stops nothing. */
    #write(change: () => Promise<void>): void {
        this.#written = Promise.all([this.#written, change().catch((error: unknown) => { this.#ports.say(`who comes back after the shutdown could not be recorded: ${wordsOf(error)}`); })]);
    }

    /** What was put on the lists so far is on disk. */
    async written(): Promise<void> { await this.#written; }

    /** The person's own Stop, whatever the agent does now: no restart brings it back, and nothing else does but the person (Tynn #1771). */
    stopForPerson(id: AgentId): boolean {
        // Marked first: nothing that comes for it meanwhile starts it, and its row says who stopped it from the moment it is down.
        this.#ports.marks?.mark(id);
        const stopped = this.#ports.host.stop(id);
        this.#ports.stopped?.(id);
        this.#write(() => this.#ports.lists.dropFromAtQuit(id));
        return stopped;
    }

    /** A start of its session, by whoever asked. One by hand takes it off the lists once it runs; a restart's own start does that itself. */
    startedHere(id: AgentId, why: StartWhy | undefined, start: () => { ok: true } | StartRefused): { ok: true } | StartRefused {
        const { host, lists, marks } = this.#ports, ran = host.startedIds().includes(id);
        // Genie's own reasons do not bring back one that the person stopped. Work that came for it was told no before it got here.
        if (!ran && !askedFor(why) && marks?.has(id) === true) return { ok: false, reason: STOPPED_BY_PERSON };
        const answer = start();
        if (answer.ok && askedFor(why)) marks?.clear(id);
        // Answered well and not running: it waits for an update, and comes back with the others.
        if (!ran && answer.ok && askedFor(why) && host.startedIds().includes(id)) this.#write(() => lists.startedByHand(id));
        return answer;
    }

    end(id: string, interrupted: boolean): void {
        const { host, lists, log, changed } = this.#ports;
        // On the lists first: whoever records this shutdown finds it there, and it comes back.
        this.#write(() => lists.addToAtQuit(id, interrupted));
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
        const { host, lists, drain, find, start, goOn } = this.#ports;
        const record = find(id);
        if (!record) return;
        const then = interrupted ? { text: goOn, by: 'genie', turn: true as const } : undefined;
        // The host has the words before it is off the lists: a sudden end in between loses neither (Tynn #1745).
        const told = () => Promise.all([host.deliverKept(record.id, then), lists.dropFromAtQuit(id)]);
        await host.ended(record.id);
        // Stopped by the person meanwhile.
        if (!host.endedForShutdown(record.id) && !host.startedIds().includes(record.id)) return;
        // One that fails is a refusal too: the person is told.
        const started = await start(record).catch((error: unknown): StartRefused => ({ ok: false, reason: wordsOf(error) }));
        if (!host.startedIds().includes(record.id)) {
            if (!host.endedForShutdown(record.id)) return;
            // Another update began before it was up: it comes back with that one.
            if (started.ok) { drain().add({ id, interrupted }); return; }
            // It waits for something short, and starts by itself then, with what waited (`launchUnblocked`).
            if (started.held) { await told(); return; }
            host.notComingBack(record.id, started.reason);
            throw new Error(started.reason);
        }
        await told();
    }

    #name(id: string): string { return this.#ports.find(id)?.name ?? id; }
}
