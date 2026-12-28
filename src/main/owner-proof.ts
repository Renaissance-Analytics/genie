import { randomBytes } from 'node:crypto';
import { CouncilError, canonicalize, digest } from '../core/council/index.js';
import type { PromptLine } from '../core/elevation.js';
import type { CallContext } from '../core/remote-protocol.js';

/**
 * THE ONE PLACE A CHECKED PROOF COMES IN (Tynn #869, spec #499 §2.6): that the person at this Genie is who they say, for one
 * act. How a person is checked is `OwnerCheck` (owner-check.ts, Tynn #1193): where there is none, `prove` refuses, and with
 * it everything that needs a proof.
 *
 * ONLY IN THIS MACHINE'S OWN WINDOW, as the host knows it from the connection: the check is of who sits at this machine, and a
 * password typed for it goes to no other. Everywhere else it is refused, and says where it can be done.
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
export type AskedFrom = Pick<CallContext, 'connectionId' | 'origin' | 'isOwner' | 'workspaceId' | 'readonly'>;
/** Why nobody can be checked here. `elsewhere`: they can be, in Genie's own window on the machine. */
export interface CannotCheck { readonly why: string; readonly elsewhere: boolean }

/** Asks the person to show who they are. What it answers is believed, so nothing an agent, a flow or an app reaches may be one. */
export interface OwnerCheck {
    /** Why this machine cannot check anybody, or null. */
    cannot(): Promise<string | null>;
    /** `challenge` is of this act and this one time; what the person confirms has to cover it. null: they did not confirm. */
    ask(asked: { readonly act: OwnerAct; readonly challenge: string; readonly by: AskedFrom; /** The act, for the person. */ readonly says: string; /** What the act's digests are of, for the person to read before they confirm. */ readonly shows: readonly PromptLine[] }): Promise<{ readonly method: string; readonly evidence: Readonly<Record<string, unknown>> } | null>;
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
export const NO_OWNER_CHECK = 'Genie has no way to check who you are on this machine';
const ONLY_HERE = 'Do it in Genie on the machine itself';

export class OwnerProofs {
    readonly #check: OwnerCheck | null;
    readonly #now: () => number;
    #asking = false;
    readonly #open = new WeakMap<object, { readonly act: string; readonly at: number; readonly record: CheckRecord }>();

    constructor(check: OwnerCheck | null, now: () => number = Date.now) { this.#check = check; this.#now = now; }

    /** Why this caller cannot be checked now, or null. What the machine lacks comes first: going there would not help. */
    async cannot(by: AskedFrom): Promise<CannotCheck | null> {
        let why: string | null = NO_OWNER_CHECK;
        try { if (this.#check) why = await this.#check.cannot(); } catch { /* it cannot tell: none */ }
        if (why !== null) return { why, elsewhere: false };
        return by.isOwner && !by.readonly && by.origin === 'local-window' ? null : { why: ONLY_HERE, elsewhere: true };
    }

    /** Asks the person, for this act. `shows` is what its digests are of: a person confirms what they read, so with nothing to read nobody is asked. */
    async prove(asked: OwnerAct, by: AskedFrom, says: string, shows: readonly PromptLine[]): Promise<OwnerProof> {
        const cannot = await this.cannot(by);
        if (!this.#check || cannot) throw new CouncilError(cannot?.why ?? NO_OWNER_CHECK);
        if (!shows.length) throw new CouncilError('Genie cannot show you what you would confirm, so it does not ask');
        // Two prompts at once would leave the person guessing which one they answer.
        if (this.#asking) throw new CouncilError('Genie is already asking you to show who you are. Answer that first');
        this.#asking = true;
        try { return await this.#ask(this.#check, asked, by, says, shows); } finally { this.#asking = false; }
    }

    async #ask(check: OwnerCheck, asked: OwnerAct, by: AskedFrom, says: string, shows: readonly PromptLine[]): Promise<OwnerProof> {
        const text = canonicalize(asked), nonce = randomBytes(16).toString('hex');
        const act = (): OwnerAct => JSON.parse(text) as OwnerAct;
        const passed = await check.ask({ act: act(), challenge: digest(canonicalize({ schema: 'genie/owner-challenge.v1', act: act(), nonce })), by, says, shows });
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
        if (!held) throw new CouncilError('This check of who you are is not one Genie made, or it was used already. Do it again to be asked again');
        const age = this.#now() - held.at;
        if (!(age >= 0 && age <= PROOF_MS)) throw new CouncilError('It is more than five minutes since Genie checked who you are. Do it again to be asked again');
        if (held.act !== canonicalize(act)) throw new CouncilError('What you confirmed is not what is decided here. Read it again, then decide');
        return { hash: digest(canonicalize(held.record)), record: held.record };
    }
}
