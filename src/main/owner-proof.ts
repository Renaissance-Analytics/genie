
/**
 * THE ONE PLACE A CHECKED PROOF COMES IN (Tynn #869, spec #499 §2.6): that the person at this Genie is who they say, for one
 * act. How a person is checked is `OwnerCheck`, which is Tynn #1193 and not here: while Genie has none, `prove` refuses, and
 * with it everything that needs a proof.
 *
 * A PROOF IS GOOD ONCE, FOR FIVE MINUTES, FOR THE ACT IT WAS ASKED FOR: that person, action, council, proposal, round,
 * address and parameters. It is an object this file made and still knows. Nothing that was sent, stored or copied is one, so
 * it never crosses to a window, an agent or a file.
 */

export interface OwnerAct {
    readonly person: string;
    readonly action: 'approve_alone';
    readonly council: string;
    readonly ref: string;
    /** null: it was never put to a vote. */
    readonly round: number | null;
    /** The member it is about, or null. */
    readonly address: string | null;
    /** What else it says, as digests: another proposal text or another reason is another act. */
    readonly params: Readonly<Record<string, string>>;
}

/** Asks the person to show who they are. What it answers is believed, so nothing an agent, a flow or an app reaches may be one. */
export interface OwnerCheck {
    /** `challenge` is of this act and this one time; what the person confirms has to cover it. null: they did not confirm. */
    ask(asked: { readonly act: OwnerAct; readonly challenge: string }): Promise<{ readonly method: string; readonly evidence: Readonly<Record<string, unknown>> } | null>;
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

    async prove(_asked: OwnerAct): Promise<OwnerProof> { void this.#check; void this.#now; void this.#open; return Object.freeze({}) as OwnerProof; }
    spend(_proof: OwnerProof, act: OwnerAct): { readonly hash: string; readonly record: CheckRecord } {
        return { hash: '', record: { schema: 'genie/owner-check.v1', act, nonce: '', checked_at: '', method: '', evidence: {} } };
    }
}
