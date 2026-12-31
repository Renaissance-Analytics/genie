import type { DockerAvailability } from './engine-reconcile.js';

/**
 * GENIE STARTS DOCKER ITSELF (Tynn #1156, issue #843). Pure: every effect is a port.
 *
 * Docker Desktop is an app somebody has to start. When an agent's shell started it, it lived in that agent's Windows job, and
 * stopping the agent ended it with every database in it. A job cannot be left, and nothing is exempted from one: so Docker is
 * started by GENIE, outside every agent, terminal and process (main/docker-desktop.ts), and nobody else needs to.
 *
 *   - `ensure` is asked where an engine is needed: at a host's start (`boot`), by an agent or a waking workspace (`work`), by
 *     the person's own click (`person`). Down and startable → started once, however many asked, and waited for.
 *   - SAFE MODE: a boot starts nothing.
 *   - THE PERSON QUIT DOCKER: it went down with Genie running and nothing of Genie's had just ended. Genie leaves it closed:
 *     only the person's own Start opens it (or they start it themselves), so nobody is fought in a loop.
 *   - TAKEN DOWN WITH SOMETHING GENIE ENDED (an agent had started Docker all the same): Genie starts it again, outside. Once:
 *     down again within `RECOVER_ONCE_MS` is read as the person's.
 *   - BACK UP after being down, whoever started it: `cameUp`, so the engines are looked at again (a host that started before
 *     Docker did waits here, and a shared Redis gets its users back).
 */

export type DockerBy = 'boot' | 'work' | 'person';

export type DockerView =
    | { readonly state: 'starting'; readonly since: number }
    | { readonly state: 'down'; readonly why: DockerDownWhy; readonly canStart: boolean; readonly reason: string };
/** `held`: safe mode. `quit`: the person's. `taken`: ended with something Genie ended. `failed`: started, and never answered. */
export type DockerDownWhy = 'down' | 'held' | 'quit' | 'taken' | 'failed';

export interface DockerKeeperPorts {
    /** Asked of Docker now, never a kept answer. */
    readonly available: () => Promise<DockerAvailability>;
    /** Is there a Docker here that Genie can start without asking for a password? */
    readonly canStart: () => Promise<boolean>;
    /** Start it, outside every process Genie ends. Resolves once asked for, not once it answers. */
    readonly start: () => Promise<void>;
    readonly safeMode: () => boolean;
    /** Docker answers again after being down; not called for a `boot` start, whose caller goes on itself. */
    readonly cameUp: () => void;
    readonly now: () => number;
    readonly sleep: (ms: number) => Promise<void>;
    readonly log: (line: string) => void;
}

/** A cold Docker Desktop starts a virtual machine first. */
export const DOCKER_START_MS = 5 * 60_000;
export const DOCKER_POLL_MS = 2_000;
/** How long after Genie ended something Docker's end is still put down to it, and how long a loss is watched before it is judged. */
export const TAKEN_WITHIN_MS = 15_000;
export const SETTLE_MS = 10_000;
export const RECOVER_ONCE_MS = 10 * 60_000;

export const DOCKER_QUIT = 'Docker was closed on this computer, so Genie leaves it closed. Start Docker in the Services tab opens it again';
const HELD = 'Docker is not running, and Genie is in safe mode, so nothing starts by itself';

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export class DockerKeeper {
    readonly #p: DockerKeeperPorts;
    readonly #listeners = new Set<() => void>();
    #view: DockerView | null = null;
    /** A start of the person's under way that this keeper does not make itself (`startedBy`). */
    #theirs: DockerView | null = null;
    #known: 'unknown' | 'up' | 'down' = 'unknown';
    #quit = false;
    #starting: Promise<DockerAvailability> | null = null;
    #endedAt: number | null = null;
    #recoveredAt: number | null = null;
    #closed = false;

    constructor(ports: DockerKeeperPorts) { this.#p = ports; }

    /** What the Services tab says of Docker; `null` = it answers, or nothing has needed it. */
    view(): DockerView | null { return this.#theirs ?? this.#view; }

    onChange(listener: () => void): () => void {
        this.#listeners.add(listener);
        return () => { this.#listeners.delete(listener); };
    }

    async ensure(by: DockerBy): Promise<DockerAvailability> {
        if (this.#starting) return this.#starting;
        const docker = await this.#p.available();
        if (docker.ok) { this.#up(by !== 'boot'); return docker; }
        const canStart = await this.#p.canStart().catch(() => false);
        // Asked for by someone else while this one looked.
        if (this.#starting) return this.#starting;
        this.#known = 'down';
        if (this.#closed) return docker;
        if (by === 'boot' && this.#p.safeMode()) return this.#down('held', canStart, HELD);
        if (by !== 'person' && this.#quit) return this.#down('quit', canStart, DOCKER_QUIT);
        if (!canStart) return this.#down('down', false, docker.reason);
        return this.#start(by !== 'boot', by);
    }

    /** Asked now, starting nothing: for work that waits for Docker instead of opening it (Tynn #1242). Down is said by `view`, up by `cameUp`. */
    async look(): Promise<DockerAvailability> {
        const starting = { ok: false, reason: 'Docker is starting' } as const;
        if (this.#starting) return starting;
        const docker = await this.#p.available();
        if (this.#starting) return starting;
        if (docker.ok) { this.#up(true); return docker; }
        // Already said to be down, with why: kept.
        if (this.#closed || this.#view?.state === 'down') return docker;
        const canStart = await this.#p.canStart().catch(() => false);
        if (this.#starting) return starting;
        return this.#quit ? this.#down('quit', canStart, DOCKER_QUIT) : this.#down('down', canStart, docker.reason);
    }

    /**
     * The person pressed Start where Docker needs a password (Linux), so the Toolchain starts it: said as starting until it
     * answers or that is over, and Docker asked at once after it. Nobody who needs an engine waits for it: it may wait for the person.
     */
    async startedBy<T>(start: () => Promise<T>): Promise<T> {
        if (this.#theirs) return start();
        this.#told(() => { this.#theirs = { state: 'starting', since: this.#p.now() }; });
        try {
            return await start();
        } finally {
            const up = (await this.#p.available().catch(() => null))?.ok === true;
            this.#told(() => { this.#theirs = null; if (up) this.#view = null; });
            // Down until now, whether or not anyone had asked: its engines are looked at.
            if (up && !this.#starting) { if (this.#known === 'unknown') this.#known = 'down'; this.#up(true); }
        }
    }

    /** Something Genie ran was ended: an agent, a terminal, a kept process that was stopped. */
    ended(): void { this.#endedAt = this.#p.now(); }

    /** Docker stopped answering with Genie running. */
    async lost(): Promise<void> {
        if (this.#closed || this.#starting || this.#known !== 'up') return;
        this.#known = 'down';
        const at = this.#p.now();
        // An agent's end is told up to several seconds after its job is gone (4.9 s on the day of #843), and Docker restarting itself is back by then.
        await this.#p.sleep(SETTLE_MS);
        const still = (): boolean => !this.#closed && !this.#starting && this.#known === 'down';
        if (!still()) return;
        if ((await this.#p.available()).ok) { this.#up(true); return; }
        const canStart = await this.#p.canStart().catch(() => false);
        if (!still()) return;
        const taken = this.#endedAt !== null && this.#endedAt >= at - TAKEN_WITHIN_MS;
        const again = this.#recoveredAt !== null && at - this.#recoveredAt < RECOVER_ONCE_MS;
        if (!taken || again) {
            this.#quit = true;
            this.#p.log(`docker: stopped answering with nothing of Genie's just ended${again ? ', again after Genie had started it' : ''}; left closed`);
            this.#down('quit', canStart, DOCKER_QUIT);
            return;
        }
        const reason = 'Docker stopped with something Genie ended: it had been started from there';
        if (this.#p.safeMode() || !canStart) { this.#down('taken', canStart, reason); return; }
        this.#recoveredAt = at;
        this.#p.log(`docker: ${reason}; starting it again outside`);
        await this.#start(true, 'recovery');
    }

    /** Docker answers: said whenever it is seen to. */
    seen(): void { if (!this.#starting && !this.#closed) this.#up(true); }

    /** Known to answer, or on its way: another look would say nothing new. */
    get up(): boolean { return this.#known === 'up' || this.#starting !== null; }

    close(): void { this.#closed = true; this.#listeners.clear(); }

    #start(tell: boolean, by: string): Promise<DockerAvailability> {
        this.#set({ state: 'starting', since: this.#p.now() });
        this.#p.log(`docker: starting it (${by})`);
        const work = (async (): Promise<DockerAvailability> => {
            const deadline = this.#p.now() + DOCKER_START_MS;
            try {
                await this.#p.start();
            } catch (error) {
                return this.#failed(`Docker could not be started: ${words(error)}`);
            }
            for (;;) {
                const docker = await this.#p.available();
                if (docker.ok) {
                    this.#p.log('docker: it answers');
                    this.#starting = null;
                    this.#up(tell);
                    return docker;
                }
                if (this.#closed) return docker;
                if (this.#p.now() >= deadline) return this.#failed(`Genie started Docker, and it did not answer within ${DOCKER_START_MS / 60_000} minutes`);
                await this.#p.sleep(DOCKER_POLL_MS);
            }
        })();
        this.#starting = work;
        return work;
    }

    #failed(reason: string): DockerAvailability {
        this.#starting = null;
        this.#p.log(`docker: ${reason}`);
        return this.#down('failed', true, reason);
    }

    #up(tell: boolean): void {
        const was = this.#known;
        this.#known = 'up';
        this.#quit = false;
        this.#told(() => { this.#view = this.#theirs = null; });
        if (tell && was === 'down' && !this.#closed) this.#p.cameUp();
    }

    #down(why: DockerDownWhy, canStart: boolean, reason: string): DockerAvailability {
        this.#known = 'down';
        this.#set({ state: 'down', why, canStart, reason });
        return { ok: false, reason };
    }

    #set(view: DockerView | null): void {
        this.#told(() => { this.#view = view; });
    }

    /** What the tab says changed: told, and only then. */
    #told(change: () => void): void {
        const before = JSON.stringify(this.view());
        change();
        if (JSON.stringify(this.view()) === before) return;
        for (const l of [...this.#listeners]) l();
    }
}
