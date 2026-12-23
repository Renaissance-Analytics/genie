import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { CouncilStore, type CouncilOwner, type CouncilPorts } from './council-store.js';
import { CouncilDesk, type CouncilsForAgents, type DeskPorts } from './council-desk.js';
import { runtimeDir } from './paths.js';

/**
 * GENIE-HOST'S COUNCILS (Tynn #864): the store, opened when something first needs it, so a workstation with no council has
 * no file and no key. `recheck` is told of each change to the registry and to the Tynn sign-in: what a member's proof is.
 */
export interface HostCouncilsOptions extends Omit<CouncilPorts, 'file' | 'log' | 'keychain'>, Omit<DeskPorts, 'store'> {
    readonly home: string;
    log(line: string): void;
}

export class HostCouncils {
    readonly #options: HostCouncilsOptions;
    readonly #file: string;
    #store: CouncilStore | null = null;
    #closed = false;
    /** Admitting and removing members, and what an owner is shown of a proposal's text. */
    readonly desk: CouncilDesk;
    /** What the `council` tool is given: an agent's seven actions, by name, and not the desk they are on. */
    readonly forAgents: CouncilsForAgents;

    constructor(options: HostCouncilsOptions) {
        this.#options = options;
        this.#file = join(runtimeDir(options.home), 'councils.db');
        const desk = this.desk = new CouncilDesk({ store: () => (this.#exists() ? this.store() : null), keychain: options.keychain, env: (workspace) => options.env(workspace) });
        this.forAgents = {
            list: (me) => desk.list(me), get: (me, what) => desk.get(me, what), propose: (me, council, input) => desk.propose(me, council, input), vote: (me, ref, vote) => desk.vote(me, ref, vote),
            revise: (me, ref, approach) => desk.revise(me, ref, approach), withdraw: (me, ref) => desk.withdraw(me, ref), ruling: (me, ref) => desk.ruling(me, ref),
        };
    }

    #exists(): boolean { return this.#store !== null || existsSync(this.#file); }

    store(): CouncilStore {
        if (this.#closed) throw new Error('Genie is shutting down');
        return (this.#store ??= CouncilStore.open({ ...this.#options, file: this.#file }));
    }

    async recheck(): Promise<void> {
        if (this.#closed || !this.#exists()) return;
        try {
            await this.store().recheck();
        } catch (error) {
            if (!this.#closed) this.#options.log(`councils: the members could not be checked: ${error instanceof Error ? error.message : String(error)}`);
        }
    }

    close(): void {
        this.#closed = true;
        this.#store?.close();
        this.#store = null;
    }
}

/** Who the councils' agents belong to: a person Tynn has confirmed. One on record and not confirmed yet is not known, never signed out. */
export function councilOwner(account: { userId(): string | null; savedUserId(): string | null } | null): CouncilOwner {
    if (!account) return { kind: 'unknown' };
    const id = account.userId();
    return id !== null ? { kind: 'person', id } : { kind: account.savedUserId() !== null ? 'unknown' : 'none' };
}
