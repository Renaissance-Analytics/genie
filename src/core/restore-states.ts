/**
 * WHERE EACH AGENT THE LAST HOST STOPPED IS NOW (Tynn #1153, issue #840), said by the host in `engine.activity` for the
 * launcher's "Back on the version that worked": back (its session runs), starting (its start is still to come), or not
 * started (it could not start, it stopped again, or safe mode holds it). Pure.
 */
export type RestoreState = 'back' | 'starting' | 'not-started';
export interface RestoredAgent { readonly name: string; readonly state: RestoreState }

export interface RestoreStatesPorts {
    readonly running: (agentId: string) => boolean;
    readonly name: (agentId: string) => string;
    readonly safeMode: () => boolean;
}

export class RestoreStates {
    readonly #ports: RestoreStatesPorts;
    #ids: readonly string[] = [];
    /** Those whose start is over, however it went: not running now is not started. */
    readonly #settled = new Set<string>();

    constructor(ports: RestoreStatesPorts) { this.#ports = ports; }

    /** The agents the last host's end recorded, read before any is started. */
    expect(ids: readonly string[]): void { this.#ids = [...new Set(ids)]; }
    started(id: string): void { this.#settled.add(id); }
    failed(id: string): void { this.#settled.add(id); }

    now(): RestoredAgent[] {
        const safe = this.#ports.safeMode();
        return this.#ids.map((id) => ({ name: this.#ports.name(id), state: this.#ports.running(id) ? 'back' : safe || this.#settled.has(id) ? 'not-started' : 'starting' }));
    }
}
