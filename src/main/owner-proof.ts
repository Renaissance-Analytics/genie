import { randomBytes } from 'node:crypto';
import { CouncilError, canonicalize, digest } from '../core/council/index.js';
import type { CallContext } from '../core/remote-protocol.js';

/**
 * THE ONE PLACE A CHECKED PROOF COMES IN (Tynn #869, spec #499 §2.6): that the person at this Genie is who they say, for one
 * act. How a person is checked is `OwnerCheck`, which is Tynn #1193 and not here: while Genie has none, `prove` refuses, and
 * with it everything that needs a proof.
 *
 * A PROOF IS GOOD ONCE, FOR FIVE MINUTES, FOR THE ACT IT WAS ASKED FOR: that person, action, council, proposal, round,
 * address and parameters. It is an object this file made and still knows. Nothing that was sent, stored or copied is one, so
 * it never crosses to a window, an agent or a file.
 */

export type OwnerAction = 'approve_alone' | 'approve' | 'reject' | 'revoke' | 'set_charter' | 'set_workflow' | 'add_member' | 'update_member' | 'remove_member' | 'set_steward';
export interface OwnerAct {
    readonly person: string;
    readonly action: OwnerAction;
    readonly council: string;
    /** The proposal, or null: it is about the council itself. */
    readonly ref: string | null;
    /** null: it was never put to a vote. */
    readonly round: number | null;
    /** The member it is about, or null. */
    readonly address: string | null;
    /** What else it says, as digests: another proposal text or another reason is another act. */
    readonly params: Readonly<Record<string, string>>;
}

/** The connection the act came from, as the transport admitted it: the host's word for it, never the caller's. */
export type AskedFrom = Pick<CallContext, 'connectionId' | 'origin' | 'isOwner' | 'readonly'>;
/** Why nobody can be checked here. `elsewhere`: they can be, in Genie's own window on the machine. */
export interface CannotCheck { readonly why: string; readonly elsewhere: boolean }

/** Asks the person to show who they are. What it answers is believed, so nothing an agent, a flow or an app reaches may be one. */
export interface OwnerCheck {
    /** Why this machine cannot check anybody, or null. */
    cannot(): Promise<string | null>;
    /** `challenge` is of this act and this one time; what the person confirms has to cover it. null: they did not confirm. */
    ask(asked: { readonly act: OwnerAct; readonly challenge: string; readonly by: AskedFrom; /** The act, for the person. */ readonly says: string }): Promise<{ readonly method: string; readonly evidence: Readonly<Record<string, unknown>> } | null>;
}

/** What was checked, kept beside the ruling. The ruling carries its digest. */
export interface CheckRecord {
    readonly schema: 'genie/owner-check.v1';
    readonly act: OwnerAct;
    readonly nonce: string;
    readonly checked_at: string;
    readonly method: string;
    readonly evidence: Readonly<Record<string, unknown>>;
}
declare const PROOF: unique symbol;
export interface OwnerProof { readonly [PROOF]: true }

export const PROOF_MS = 5 * 60_000;
export const NO_OWNER_CHECK = 'Genie cannot check yet that it is you who approves, so you cannot approve this without the members. Let them vote on it, or reject it';

export class OwnerProofs {
    readonly #check: OwnerCheck | null;
    readonly #now: () => number;
    readonly #open = new WeakMap<object, { readonly act: string; readonly at: number; readonly record: CheckRecord }>();

    constructor(check: OwnerCheck | null, now: () => number = Date.now) { this.#check = check; this.#now = now; }

    async cannot(_by: AskedFrom): Promise<CannotCheck | null> { return null; }

    /** Asks the person, for this act. */
    async prove(asked: OwnerAct, by: AskedFrom, says: string): Promise<OwnerProof> {
        if (!this.#check) throw new CouncilError(NO_OWNER_CHECK);
        const text = canonicalize(asked), nonce = randomBytes(16).toString('hex');
        const act = (): OwnerAct => JSON.parse(text) as OwnerAct;
        const passed = await this.#check.ask({ act: act(), challenge: digest(canonicalize({ schema: 'genie/owner-challenge.v1', act: act(), nonce })), by, says });
        if (!passed) throw new CouncilError('It was not confirmed that it is you, so nothing was decided');
        const at = this.#now();
        const record: CheckRecord = { schema: 'genie/owner-check.v1', act: act(), nonce, checked_at: new Date(at).toISOString(), method: passed.method, evidence: passed.evidence };
        const proof = Object.freeze({}) as OwnerProof;
        // Copied as it is now, and refused here when it could not be written down.
        this.#open.set(proof, { act: text, at, record: JSON.parse(canonicalize(record)) as CheckRecord });
        return proof;
    }

    /** Uses the proof up, whatever comes of it. Throws unless it is for exactly this act, now. */
    spend(proof: OwnerProof, act: OwnerAct): { readonly hash: string; readonly record: CheckRecord } {
        const held = this.#open.get(proof);
        this.#open.delete(proof);
        if (!held) throw new CouncilError('This check of who you are is not one Genie made, or it was used already. Approve again to be asked again');
        const age = this.#now() - held.at;
        if (!(age >= 0 && age <= PROOF_MS)) throw new CouncilError('It is more than five minutes since Genie checked who you are. Approve again to be asked again');
        if (held.act !== canonicalize(act)) throw new CouncilError('What you confirmed is not what is decided here. Read it again, then approve it');
        return { hash: digest(canonicalize(held.record)), record: held.record };
    }
}
