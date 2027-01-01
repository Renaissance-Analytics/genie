/**
 * WHERE EACH AGENT THE LAST HOST STOPPED IS NOW (Tynn #1153, issue #840), said by the host in `engine.activity` for the
 * launcher's "Back on the version that worked": back (its session runs), starting (its start is still to come), or not
 * started (it could not start, it stopped again, or safe mode holds it). Pure.
 */
export type RestoreState = 'back' | 'starting' | 'not-started';
/**
 * WHAT THE HOST WILL DO WITH AN AGENT THAT DOES NOT RUN YET (Tynn #1164, issue #850), beside its row: it starts by itself, and
 * what it waits for; or it was to come back and could not, and why. Absent = neither: a stopped agent is stopped.
 */
/** `stopped-by-you`: only the person starts it (Tynn #1771); `ending`: its last run is not over yet; `not-ended`: it left programs running. Made of its row by `comingOf`, never sent: an older window would call it a start that failed. */
export interface ComingAgent { readonly phase: 'starting' | 'not-started' | 'stopped-by-you' | 'ending' | 'not-ended'; readonly words: string; /** Its start is under way (Tynn #1277): there is nothing to press. */ readonly now?: true }
/** Its turn is next: the starts are spaced. */
export const STARTS_SOON = 'Genie starts this agent by itself in a moment.';

/** What the host says of one agent now: its provider's hold, its last refusal, and whether that refusal is a hold (Tynn #1159). */
export interface ComingFacts { readonly held: string | null; readonly refusal: string | null; readonly refusalHeld: boolean }

export interface RestoredAgent { readonly name: string; readonly state: RestoreState }

export interface RestoreStatesPorts {
    readonly running: (agentId: string) => boolean;
    readonly name: (agentId: string) => string;
    readonly safeMode: () => boolean;
    /** Where one of them is has changed (Tynn #1146). */
    readonly changed?: () => void;
}

/** Who runs again after an update that failed once everything was stopped (Tynn #1146); `null` = no agent ran. */
export function backWords(agents: readonly RestoredAgent[]): string | null {
    const all = agents.length, back = agents.filter((a) => a.state === 'back').length, not = agents.filter((a) => a.state === 'not-started');
    if (all === 0) return null;
    if (back === all) return all === 1 ? 'Your agent runs again.' : `All ${all} agents run again.`;
    if (back === 0 && not.length === 0) return `Genie starts your ${all === 1 ? 'agent' : `${all} agents`} again by itself.`;
    const head = all === 1 ? '' : `${back} of ${all} agents ${back === 1 ? 'runs' : 'run'} again. `;
    if (not.length === 0) return `${head}Genie starts the others by itself.`;
    return `${head}Did not come back: ${not.map((a) => a.name).join(', ')}. ${not.length === 1 ? 'Start it from its page.' : 'Start them from their pages.'}`;
}

export class RestoreStates {
    readonly #ports: RestoreStatesPorts;
    #ids: readonly string[] = [];
    /** Those whose start is over, however it went: not running now is not started. */
    readonly #settled = new Set<string>();
    /** Why each that could not start did not; gone once it runs. */
    readonly #failed = new Map<string, string>();

    constructor(ports: RestoreStatesPorts) { this.#ports = ports; }

    /** The agents the last host's end recorded, read before any is started. */
    expect(ids: readonly string[]): void { this.#ids = [...new Set(ids)]; }
    started(id: string): void {
        if (this.#settled.has(id) && !this.#failed.has(id)) return;
        this.#settled.add(id); this.#failed.delete(id);
        this.#ports.changed?.();
    }
    failed(id: string, why = 'It could not start.'): void { this.#settled.add(id); this.#failed.set(id, why); this.#ports.changed?.(); }
    /** This host starts none of them: safe mode kept them, or a window restores them (boot-restore-owner.ts). */
    nothingStarts(): void { for (const id of this.#ids) this.#settled.add(id); this.#ports.changed?.(); }

    #runs(id: string): boolean {
        if (!this.#ports.running(id)) return false;
        this.started(id);
        return true;
    }

    /** What to say beside an agent's row. In safe mode nothing: its banner lists them. */
    coming(id: string, facts: ComingFacts): ComingAgent | null {
        if (this.#runs(id) || this.#ports.safeMode()) return null;
        if (facts.refusalHeld) return { phase: 'starting', words: facts.held ?? facts.refusal ?? STARTS_SOON };
        const why = this.#failed.get(id);
        if (why !== undefined) return { phase: 'not-started', words: facts.refusal ?? why };
        return this.#ids.includes(id) && !this.#settled.has(id) ? { phase: 'starting', words: facts.held ?? STARTS_SOON } : null;
    }

    now(): RestoredAgent[] {
        const safe = this.#ports.safeMode();
        return this.#ids.map((id) => ({ name: this.#ports.name(id), state: this.#runs(id) ? 'back' : safe || this.#settled.has(id) ? 'not-started' : 'starting' }));
    }
}
