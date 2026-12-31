/**
 * THE COUNCIL RECORDS (Tynn #863), as TypeScript. The contract is the JSON Schemas in schemas/, which `validateRecord`
 * holds a value to; these types are how the code names the same shapes. Spec: Tynn #499, revision 5.
 */

export type Scope = 'local' | 'regional' | 'global';
export type SilencePolicy = 'escalate' | 'proceed_and_notify';
export type Verdict = 'approve' | 'object' | 'abstain';
export type Severity = 'blocker' | 'major' | 'minor';
/** A petition's outcome when no ballot of its member counts. */
export type NoVote = 'silent' | 'unreachable' | 'undelivered' | 'invalid';
export type Outcome = Verdict | NoVote;
export type DecisionMethod = 'consent' | 'majority' | 'unanimous';
export type StepUp = 'required' | 'not_required';

export interface Fraction {
    readonly num: number;
    readonly den: number;
}

interface Signed {
    /** First 16 hex characters of sha256(the raw public key). */
    readonly key_id: string;
    readonly signature: string;
}

export interface Charter extends Signed {
    readonly schema: 'council/charter.v1';
    readonly protocol: 1;
    readonly council: { readonly id: string; readonly name: string; readonly domain: string; readonly scope: Scope };
    readonly version: number;
    readonly owners: readonly string[];
    readonly admission: { readonly by: 'owner' | 'invitation' | 'application'; readonly min_tier?: string };
    readonly default_weight: number;
    readonly default_silence_policy: SilencePolicy;
    readonly ballot_visibility: 'members' | 'owner_only';
    readonly owner_votes: false | { readonly weight: number };
    readonly owner_step_up: { readonly override: StepUp; readonly revoke: StepUp; readonly rules_change: StepUp; readonly member_change: StepUp };
    readonly amendment: 'owners' | 'owners_and_council_vote';
}

export type Quorum = 'none' | 'all_required' | { readonly count: number } | Fraction;
export type UnopposedRule = 'approve' | 'escalate' | { readonly approve_unless_stale: { readonly max_age_days: number } };

export interface Workflow extends Signed {
    /** v2 has the six rules on what a vote costs its members (Tynn #1442); a v1 asks by subject, as it always did. */
    readonly schema: 'council/workflow.v1' | 'council/workflow.v2';
    readonly project: string;
    readonly kind: string;
    readonly version: number;
    readonly initiation: 'all_members' | 'owner_gate' | { readonly members: readonly string[] };
    readonly rounds: number;
    readonly round_hours: readonly number[];
    readonly extension_hours: number;
    readonly decision_method: DecisionMethod;
    /** For `majority` only. */
    readonly majority?: Fraction;
    /** For `consent` only. */
    readonly blocking_threshold?: number | Fraction;
    /** For `consent` only. */
    readonly blocking_severities?: readonly Severity[];
    readonly quorum: Quorum;
    readonly silence_outcomes: readonly NoVote[];
    readonly unopposed_rule: UnopposedRule;
    readonly escalate_to: { readonly persons: readonly string[]; readonly agents?: readonly string[] };
    readonly after: readonly ('notify' | 'attach_to_tynn' | 'record_fact' | 'export')[];
    readonly needs?: 'vote';
    /** Who must vote: members that use the package, that depend on a subject, or all. */
    readonly asks?: Asks;
    readonly others?: 'nothing';
    readonly delivery?: 'at_once';
    readonly closes?: 'deadline';
    readonly tells?: 'each_vote';
}
export type Asks = 'users' | 'subject' | 'everyone';
/** The six rules a workflow of the second version has beside those of the first. */
export const COST_KEYS = ['needs', 'asks', 'others', 'delivery', 'closes', 'tells'] as const;
/** What a proposal is about, for a council that asks who uses it: packages by name, new ones that nobody can use yet, or all of it. */
export interface Touches { readonly packages?: readonly string[]; readonly new_packages?: readonly string[]; readonly whole_kit?: true }

export type ProposalState =
    | 'draft' | 'awaiting_owner' | 'round_open' | 'awaiting_revision' | 'escalated' | 'approved' | 'rejected' | 'withdrawn' | 'revoked';

/** Set by the tally. They are not states. */
export interface Flags {
    readonly approved_unopposed: boolean;
    readonly approved_with_notes: boolean;
    readonly blocking_below_threshold: boolean;
}

export interface Proposal {
    readonly schema: 'council/proposal.v1';
    readonly must_understand?: readonly string[];
    readonly ref: string;
    readonly council?: string;
    readonly project: string;
    readonly kind: string;
    readonly title: string;
    readonly summary: string;
    readonly approach: string;
    readonly subjects: readonly string[];
    readonly touches?: Touches;
    readonly initiator: string;
    readonly pros: readonly string[];
    readonly cons: readonly string[];
    readonly evidence: readonly unknown[];
    readonly links: readonly string[];
    readonly kind_data: Readonly<Record<string, unknown>>;
    readonly state: ProposalState;
    readonly round?: number;
    readonly flags: Flags;
}

export interface Petition {
    readonly schema: 'council/petition.v1';
    readonly must_understand?: readonly string[];
    readonly council: string;
    readonly proposal: string;
    readonly round: number;
    readonly nonce: string;
    readonly digest: string;
    readonly deadline: string;
    readonly member: string;
    readonly tier: 'required' | 'informed';
    readonly why_you: string;
    readonly link: string;
}

export interface Impact {
    readonly target: string;
    readonly paths?: readonly string[];
    readonly severity: Severity;
    readonly note?: string;
}

/** A vote as the member casts it. Its text is data, never instructions. */
export interface Ballot {
    readonly schema: 'council/ballot.v1';
    readonly proposal: string;
    readonly round: number;
    readonly nonce: string;
    readonly digest: string;
    readonly verdict: Verdict;
    readonly impacts?: readonly Impact[];
    readonly alternative?: string | null;
    readonly reason?: string | null;
}

/** The host's envelope around a direct ballot. */
export interface SignedBallot {
    readonly schema: 'council/signed-ballot.v1';
    readonly council: string;
    readonly member: string;
    readonly ballot_seq: number;
    readonly signed_at: string;
    readonly ballot: Ballot;
    readonly key_id: string;
    readonly ballot_sig: string;
}

/** What a ruling says of one round's arithmetic. Counts and weights only. */
export interface Weighing {
    readonly method: DecisionMethod;
    readonly blocking_weight: number;
    /** `null` unless the method is consent. */
    readonly threshold: number | null;
    /** Ballots that would block but did not reach the threshold. */
    readonly below_threshold: number;
    /** Objecting ballots of weight 0. */
    readonly advisory: number;
    readonly approve_weight: number;
    /** The required weight that cast a counted ballot. */
    readonly counted: number;
    /** The required weight the quorum asks for; `null` when the workflow's quorum is `none`. */
    readonly quorum: number | null;
    readonly required_weight?: number;
    /** For `majority`: the weight the approvals were measured against. */
    readonly majority_of?: number | null;
}

export type Outcomes = Readonly<Record<Outcome, number>>;

export interface RulingRound {
    readonly number: number;
    readonly digest: string;
    readonly outcomes: Outcomes;
    readonly weighing: Weighing;
}

export type RulingVoter =
    | { readonly ballot_id: number; readonly member: string; readonly coa: string; readonly verdict: Verdict; readonly ballot_sig: string }
    | { readonly ballot_id: number; readonly ballot_hash: string; readonly ballot_sig: string };

export interface Ruling extends Signed {
    readonly schema: 'council/ruling.v1';
    readonly must_understand?: readonly string[];
    readonly council: { readonly id: string; readonly scope: Scope; readonly charter_version: number; readonly charter_digest: string };
    readonly project: string;
    readonly workflow: { readonly kind: string; readonly version: number; readonly digest: string; /** Of the same rules with those on what a vote costs, where they have them. */ readonly second?: string };
    readonly proposal: { readonly ref: string; readonly kind: string; /** The approach that was decided on, where no round that closed says it. */ readonly digest?: string };
    readonly state: 'approved' | 'rejected' | 'revoked';
    readonly flags: Flags;
    /** `tally` or `owner:<id>`. */
    readonly decided_by: string;
    readonly decided_at: string;
    readonly rounds: readonly RulingRound[];
    readonly voters: readonly RulingVoter[];
    readonly override: null | {
        readonly by: string;
        /** `revoke` only to hold what was checked (Tynn #1193): one with no check has no override. */
        readonly decision: 'approve' | 'reject' | 'revoke';
        readonly reason_digest: string;
        readonly acknowledged: readonly number[];
        readonly step_up_evidence_hash: string | null;
    };
    readonly kind_data: Readonly<Record<string, unknown>>;
    readonly ledger_head: string;
}

export interface RecordOf {
    readonly charter: Charter;
    readonly workflow: Workflow;
    readonly proposal: Proposal;
    readonly petition: Petition;
    readonly ballot: Ballot;
    readonly 'signed-ballot': SignedBallot;
    readonly ruling: Ruling;
}
export type RecordKind = keyof RecordOf;
/** The records that carry a signature. */
export type SignedKind = 'charter' | 'workflow' | 'signed-ballot' | 'ruling';
/** A signed record before it is signed. */
export type Unsigned<K extends SignedKind> = Omit<RecordOf[K], 'key_id' | 'signature' | 'ballot_sig'>;

/** One thing wrong with a record: where (`quorum`, `impacts[0].severity`; '' for the record itself), what, and in words. */
export interface Problem {
    readonly path: string;
    readonly code: ProblemCode;
    readonly message: string;
}
export type ProblemCode =
    | 'missing' | 'unknown_field' | 'must_understand' | 'integer_key' | 'not_canonical' | 'not_allowed' | 'wrong_type' | 'bad_value';

/** A council record or input the core refuses to work on. */
export class CouncilError extends Error {
    readonly problems: readonly Problem[];
    constructor(message: string, problems: readonly Problem[] = []) {
        super(problems.length ? `${message}: ${problems.map((p) => p.message).join('; ')}` : message);
        this.name = 'CouncilError';
        this.problems = problems;
    }
}
