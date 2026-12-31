import { copyFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { CouncilError } from '../core/council/index.js';
import { CouncilStore, type CouncilOwner, type CouncilPorts } from './council-store.js';
import { CouncilDesk, type CouncilsForAgents, type DeskPorts } from './council-desk.js';
import { OwnerProofs, type OwnerCheck } from './owner-proof.js';
import { runtimeDir } from './paths.js';

/**
 * GENIE-HOST'S COUNCILS (Tynn #864): the store, opened when something first needs it, so a workstation with no council has
 * no file and no key. `recheck` is told of each change to the registry and to the Tynn sign-in: what a member's proof is.
 */
export interface HostCouncilsOptions extends Omit<CouncilPorts, 'file' | 'log' | 'keychain' | 'changed' | 'proofs'>, Omit<DeskPorts, 'store'> {
    readonly home: string;
    /** How the person is checked (owner-check.ts, Tynn #1193). Without it nothing that needs a proof can be done. */
    readonly ownerCheck?: OwnerCheck;
    log(line: string): void;
}

export class HostCouncils {
    readonly #options: HostCouncilsOptions;
    readonly #file: string;
    #store: CouncilStore | null = null;
    #closed = false;
    #failed: string | null = null;
    readonly #listeners = new Set<() => void>();
    /** Admitting and removing members, and what an owner is shown of a proposal's text. */
    readonly desk: CouncilDesk;
    /** A proof of who the owner is: asked for by the councils page alone, used up by the store. */
    readonly proofs: OwnerProofs;
    /** Where an agent's request for a new council goes (council-requests.ts); null until genie-host has it. */
    asks: CouncilsForAgents['request'] | null = null;
    /** The same of a request to change a council's members (council-changes.ts). */
    asksChange: CouncilsForAgents['request_change'] | null = null;
    /** Whom an open round did not reach (council-notices.ts); null until genie-host has it. */
    looks: ((council: string, ref: string) => Promise<void>) | null = null;
    /** What the `council` tool is given: an agent's nine actions, by name, and not the desk they are on. */
    readonly forAgents: CouncilsForAgents;

    constructor(options: HostCouncilsOptions) {
        this.#options = options;
        this.proofs = new OwnerProofs(options.ownerCheck ?? null, options.now);
        this.#file = join(runtimeDir(options.home), 'councils.db');
        const desk = this.desk = new CouncilDesk({ store: () => this.existing(), keychain: options.keychain, env: (workspace) => options.env(workspace), look: async (council, ref) => { await this.looks?.(council, ref); } });
        this.forAgents = {
            list: (me) => desk.list(me), get: (me, what) => desk.get(me, what), propose: (me, council, input) => desk.propose(me, council, input), vote: (me, ref, vote) => desk.vote(me, ref, vote),
            revise: (me, ref, approach) => desk.revise(me, ref, approach), withdraw: (me, ref) => desk.withdraw(me, ref), ruling: (me, what) => desk.ruling(me, what),
            request: async (me, input) => { if (!this.asks) throw new CouncilError('Genie’s councils are still starting; try again in a moment'); return this.asks(me, input); },
            request_change: async (me, input) => { if (!this.asksChange) throw new CouncilError('Genie’s councils are still starting; try again in a moment'); return this.asksChange(me, input); },
        };
    }

    /** Every variable of a workspace's env, for the scan; rejects when it cannot be read. */
    env(workspaceId: string): ReturnType<DeskPorts['env']> { return this.#options.env(workspaceId); }

    #exists(): boolean { return this.#store !== null || existsSync(this.#file); }

    /** The store when there is a council here; asking makes no file. */
    existing(): CouncilStore | null { return !this.#closed && this.#exists() ? this.store() : null; }

    /** Told after each change to a council that is kept. */
    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }

    store(): CouncilStore {
        if (this.#closed) throw new Error('Genie is shutting down');
        return (this.#store ??= CouncilStore.open({ ...this.#options, file: this.#file, proofs: this.proofs, changed: () => { for (const listener of [...this.#listeners]) listener(); } }));
    }

    async recheck(): Promise<void> {
        if (this.#closed || !this.#exists()) return;
        try {
            await this.store().recheck();
            this.#failed = null;
        } catch (error) {
            const why = error instanceof Error ? error.message : String(error);
            // Asked at each change to the registry: the same reason is said once.
            if (!this.#closed && this.#failed !== why) this.#options.log(`councils: the members could not be checked: ${why}`);
            this.#failed = why;
        }
    }

    /**
     * WHAT A PERSON DOES WITH COUNCILS THAT STOPPED (Tynn #867). The copy and what is set aside are the files as they are:
     * nothing is repaired, and its key stays in the keychain. Answers the folder.
     */
    #keep(ends: readonly string[], put: (from: string, to: string) => void, back?: (from: string, to: string) => void): string {
        if (this.#closed) throw new Error('Genie is shutting down');
        const from = ends.map((end) => `councils.db${end}`).filter((name) => existsSync(join(runtimeDir(this.#options.home), name)));
        if (!existsSync(this.#file)) throw new Error('There is no council file here.');
        const stamp = new Date((this.#options.now ?? Date.now)()).toISOString().replace(/[:.]/g, '-'), all = join(runtimeDir(this.#options.home), 'councils-kept');
        let folder = join(all, stamp);
        for (let n = 2; existsSync(folder); n += 1) folder = join(all, `${stamp}-${n}`);
        mkdirSync(folder, { recursive: true });
        const done: string[] = [];
        try {
            for (const name of from) { put(join(runtimeDir(this.#options.home), name), join(folder, name)); done.push(name); }
        } catch (error) {
            // Never half of it in each place.
            if (back) for (const name of done) back(join(folder, name), join(runtimeDir(this.#options.home), name));
            throw error;
        }
        return folder;
    }

    /**
     * The database and its log, which holds what is not in the database yet. `-shm` is no record: it is SQLite's index of the
     * log, mapped and locked by whoever has it open, and made again from the log when the copy is opened.
     */
    saveCopy(): string { return this.#keep(['', '-wal'], copyFileSync); }

    /** Puts them away and starts with none. */
    setAside(): string {
        // Open, the file cannot be moved on Windows.
        this.#store?.close();
        this.#store = null;
        try { return this.#keep(['', '-wal', '-shm'], renameSync, renameSync); } finally { this.#failed = null; for (const listener of [...this.#listeners]) listener(); }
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
