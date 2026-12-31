import { recordDigest } from './digest.js';
import {
    CouncilError, type Ballot, type Charter, type Flags, type Fraction, type NoVote, type Outcome, type Outcomes, type Proposal, type SilencePolicy, type Weighing,
    type Workflow,
} from './types.js';
import { isInstant, validateRecord } from './validate.js';

/**
 * THE TALLY (Tynn #863, spec #499 revision 5, §2.5): what a round comes to, from its charter, workflow, seats and ballots
 * and the time. Pure: it reads nothing else, so anyone who holds the same records gets the same answer.
 *
 * Every rule is the council's. Where the spec leaves a case open, this takes the reading that sends it to the person:
 *  - a round runs its whole window unless EVERY petitioned member, informed ones included, has voted; under a workflow of
 *    the second version, unless every REQUIRED one has;
 *  - an informed member can hold a proposal back and never carry one: its objection blocks under consent and counts
 *    against a majority, its approval adds nothing;
 *  - `unanimous` and `all_required` are by head, so a required member of weight 0 is one of them;
 *  - a required member that was NEVER ASKED (Tynn #1442) is not silent, whatever counts as silence: the round is not decided
 *    without it, and when it cannot be asked by the round's first deadline the person decides;
 *  - a quorum or threshold that is a fraction is never less than 1 while there is a required member to meet it.
 */

/** A place in the round: one petition, or the owner's own ballot when the charter allows it. */
export interface Seat {
    readonly member: string;
    /** An owner is never required and never silent; its weight is the charter's `owner_votes`. */
    readonly tier: 'required' | 'informed' | 'owner';
    /** The member's own weight; the charter's `default_weight` when absent. */
    readonly weight?: number;
    /** The member's own policy; the charter's `default_silence_policy` when absent. */
    readonly silence_policy?: SilencePolicy;
    /** This petition's nonce. */
    readonly nonce: string;
    readonly delivery: 'delivered' | 'unreachable' | 'undelivered'
        /** Its request never reached it, through nothing it did. It is counted as `undelivered`. */
        | 'not_asked'
        /** Its workspace hibernates and is not woken for a vote. It is counted as `unreachable`, and decides what a silence does. */
        | 'asleep';
}

/**
 * A ballot as the host received it. ONLY direct, host-stamped ballots belong here: the host drops a relayed one before
 * the tally, and `verified` is whether the member's signature held (sign.ts `verifyRecord`).
 */
export interface CastBallot {
    readonly ballot_id: number;
    readonly member: string;
    readonly ballot_seq: number;
    readonly signed_at: string;
    readonly verified: boolean;
    readonly ballot: unknown;
}

export interface Round {
    readonly number: number;
    readonly digest: string;
    readonly closes_at: string;
    /** Until when a member can be asked; `closes_at` when absent, which moves for one that was asked late. */
    readonly ask_by?: string;
    readonly extended_until: string | null;
    /** What closed it. A closed round is never weighed again: `tally` gives this back as it is. */
    readonly result: RoundResult | null;
}

export interface TallyInput {
    readonly charter: Omit<Charter, 'key_id' | 'signature'>;
    readonly workflow: Omit<Workflow, 'key_id' | 'signature'>;
    readonly proposal: Pick<Proposal, 'ref' | 'project' | 'kind'>;
    readonly round: Round;
    readonly seats: readonly Seat[];
    /** In the order received. */
    readonly ballots: readonly CastBallot[];
    /** When each member of the council last declared its subjects; `null` for never. Read by `approve_unless_stale`. */
    readonly declarations?: readonly { readonly member: string; readonly declared_at: string | null }[];
    readonly now: string;
}

export type TallyReason =
    | 'approved' | 'unopposed' | 'stale_declarations' | 'blocking_objections' | 'not_enough_approval' | 'silence' | 'no_quorum' | 'not_asked';

export interface SeatResult {
    readonly member: string;
    readonly tier: Seat['tier'];
    readonly weight: number;
    readonly silence_policy: SilencePolicy;
    readonly outcome: Outcome;
    /** The ballot that counted. */
    readonly ballot_id: number | null;
}

/** Everything the round was decided on, recorded so that a later change of rules or weights never re-decides it. */
export interface RoundResult {
    readonly state: 'approved' | 'awaiting_revision' | 'escalated';
    readonly reason: TallyReason;
    readonly closed_at: string;
    readonly charter: { readonly version: number; readonly digest: string };
    readonly workflow: { readonly version: number; readonly digest: string };
    readonly flags: Flags;
    readonly outcomes: Outcomes;
    readonly weighing: Weighing;
    readonly seats: readonly SeatResult[];
    /** Ballot ids of the objections that stopped it: what an owner must acknowledge to approve over them. */
    readonly blocking: readonly number[];
    readonly below_threshold: readonly number[];
    readonly advisory: readonly number[];
    /** Every other objection, `below_threshold` and `advisory` among them. */
    readonly notes: readonly number[];
    /** Silent required members whose policy sends the proposal to the person. */
    readonly escalate: readonly string[];
    /** Silent required members the round went on without. */
    readonly catch_up: readonly string[];
    readonly ignored: readonly { readonly ballot_id: number; readonly because: 'invalid' | 'unsolicited' | 'mismatched' | 'late' | 'replayed' | 'superseded' }[];
}

export type TallyResult =
    | { readonly status: 'waiting' }
    /** Set the round's `extended_until` to `until`; `silent` are the members to remind, once. */
    | { readonly status: 'extended'; readonly until: string; readonly silent: readonly string[] }
    | { readonly status: 'closed'; readonly result: RoundResult };

const HOUR = 3_600_000;
const MAX_WEIGHT = 1_000_000;
const ms = (time: string): number => Date.parse(time);
const instant = (time: number): string => new Date(time).toISOString().replace('.000Z', 'Z');
const sum = (rows: readonly Row[]): number => rows.reduce((total, r) => total + r.weight, 0);
const idsOf = (rows: readonly Row[]): number[] => rows.map((r) => r.vote!.ballot_id).sort((a, b) => a - b);

/** num/den of `weight`, rounded up, in whole numbers throughout. */
function share({ num, den }: Fraction, weight: number): number {
    const product = num * weight;
    const rest = product % den;
    return (product - rest) / den + (rest > 0 ? 1 : 0);
}

interface Row extends Seat {
    readonly weight: number;
    readonly silence_policy: SilencePolicy;
    /** The ballot that counts: the last valid one in time. */
    vote: { readonly ballot_id: number; readonly seq: number; readonly ballot: Ballot } | null;
    invalid: boolean;
}

export function tally(input: TallyInput): TallyResult {
    const { charter, workflow, proposal, round, seats, now } = input;
    if (round.result) return { status: 'closed', result: round.result };
    refuse(input);

    const rows = seats.map((seat): Row => ({
        ...seat, weight: seat.tier === 'owner' ? (charter.owner_votes as { weight: number }).weight : seat.weight ?? charter.default_weight,
        silence_policy: seat.silence_policy ?? charter.default_silence_policy, vote: null, invalid: false,
    }));
    const ignored = count(rows, input);
    const outcomeOf = (r: Row): Outcome =>
        r.vote ? r.vote.ballot.verdict : r.delivery === 'not_asked' ? 'undelivered' : r.delivery === 'asleep' ? 'unreachable' : r.delivery !== 'delivered' ? r.delivery : r.invalid ? 'invalid' : 'silent';
    const required = rows.filter((r) => r.tier === 'required');
    const unasked = required.filter((r) => !r.vote && r.delivery === 'not_asked');
    const silent = required.filter((r) => !r.vote && !unasked.includes(r) && workflow.silence_outcomes.includes(r.delivery === 'asleep' ? 'silent' : (outcomeOf(r) as NoVote)));
    const tooLate = unasked.length > 0 && ms(now) >= ms(round.ask_by ?? round.closes_at);

    if (round.extended_until !== null) {
        if (ms(now) < ms(round.extended_until) && silent.length && !tooLate) return { status: 'waiting' };
    } else if (ms(now) < ms(round.closes_at)) {
        // Under a workflow of the second version nobody waits for one who only watches (Tynn #1442).
        const awaited = workflow.schema === 'council/workflow.v2' && required.length ? required : rows;
        if (!tooLate && (!awaited.length || awaited.some((r) => !r.vote))) return { status: 'waiting' };
    } else if (silent.length && !unasked.length && workflow.extension_hours > 0) {
        return { status: 'extended', until: instant(ms(now) + workflow.extension_hours * HOUR), silent: silent.map((r) => r.member) };
    }

    const weighed = weigh(rows, required, workflow);
    const escalate = silent.filter((r) => r.silence_policy === 'escalate');
    const [state, reason] = decide();
    const outcomes: Record<Outcome, number> = { approve: 0, object: 0, abstain: 0, silent: 0, unreachable: 0, undelivered: 0, invalid: 0 };
    for (const r of rows) outcomes[outcomeOf(r)] += 1;
    return {
        status: 'closed',
        result: {
            state, reason, closed_at: now,
            charter: { version: charter.version, digest: recordDigest(charter) }, workflow: { version: workflow.version, digest: recordDigest(workflow) },
            flags: {
                approved_unopposed: reason === 'unopposed' && state === 'approved',
                approved_with_notes: state === 'approved' && weighed.notes.length > 0,
                blocking_below_threshold: workflow.decision_method === 'consent' && weighed.below_threshold.length + weighed.advisory.length > 0,
            },
            outcomes, weighing: weighed.weighing,
            seats: rows.map((r) => ({ member: r.member, tier: r.tier, weight: r.weight, silence_policy: r.silence_policy, outcome: outcomeOf(r), ballot_id: r.vote?.ballot_id ?? null })),
            blocking: weighed.blocking, below_threshold: weighed.below_threshold, advisory: weighed.advisory, notes: weighed.notes,
            escalate: escalate.map((r) => r.member), catch_up: silent.filter((r) => r.silence_policy === 'proceed_and_notify').map((r) => r.member),
            ignored,
        },
    };

    /** The decision, in the spec's order. */
    function decide(): [RoundResult['state'], TallyReason] {
        // Under a majority the missing votes can still turn it; an objection that stops it alone does not wait for them.
        if (weighed.stopped && (!unasked.length || (workflow.decision_method !== 'majority' && weighed.against))) {
            return [round.number < workflow.rounds ? 'awaiting_revision' : 'escalated', workflow.decision_method === 'consent' ? 'blocking_objections' : 'not_enough_approval'];
        }
        if (unasked.length) return ['escalated', 'not_asked'];
        if (escalate.length) return ['escalated', 'silence'];
        if (!required.length) {
            if (workflow.unopposed_rule === 'escalate') return ['escalated', 'unopposed'];
            if (workflow.unopposed_rule !== 'approve' && stale(workflow.unopposed_rule.approve_unless_stale.max_age_days)) return ['escalated', 'stale_declarations'];
        }
        const { counted, quorum } = weighed.weighing;
        if ((quorum !== null && counted < quorum) || (workflow.quorum === 'all_required' && required.some((r) => !r.vote))) return ['escalated', 'no_quorum'];
        return ['approved', required.length ? 'approved' : 'unopposed'];
    }

    /** Whether any member's declaration of its subjects is too old, or missing. None given at all is not evidence of fresh ones. */
    function stale(days: number): boolean {
        const declared = input.declarations ?? [];
        return !declared.length || declared.some((d) => d.declared_at === null || ms(d.declared_at) < ms(now) - days * 24 * HOUR);
    }
}

/** The required weight this workflow's quorum asks for; null when it has none. */
export function quorumWeight(q: Workflow['quorum'], required: readonly { readonly weight: number }[]): number | null {
    const weight = required.reduce((total, r) => total + r.weight, 0);
    return q === 'none' ? null : q === 'all_required' ? weight : 'count' in q ? q.count : required.length ? Math.max(1, share(q, weight)) : 0;
}

function weigh(rows: readonly Row[], required: readonly Row[], workflow: TallyInput['workflow']) {
    const voted = rows.filter((r) => r.vote);
    const objections = voted.filter((r) => r.vote!.ballot.verdict === 'object');
    // An owner's ballot weighs as a required member's does; an informed member's only when it objects.
    const approve = sum(voted.filter((r) => r.vote!.ballot.verdict === 'approve' && r.tier !== 'informed'));
    const requiredWeight = sum(required);

    let threshold: number | null = null;
    let majorityOf: number | null = null;
    let against: Row[];
    let stopped: boolean;
    if (workflow.decision_method === 'consent') {
        const severities = workflow.blocking_severities!;
        const t = workflow.blocking_threshold!;
        threshold = typeof t === 'number' ? t : Math.max(1, share(t, requiredWeight));
        against = objections.filter((r) => r.vote!.ballot.impacts!.some((i) => severities.includes(i.severity)));
        stopped = sum(against) >= threshold;
    } else if (workflow.decision_method === 'majority') {
        const { num, den } = workflow.majority!;
        against = objections;
        majorityOf = sum(voted.filter((r) => r.tier !== 'informed' || r.vote!.ballot.verdict === 'object'));
        stopped = majorityOf > 0 ? approve * den <= num * majorityOf : required.length > 0;
    } else {
        // By head for required members; the owner's objection, or an informed one with nobody required, is opposition too.
        against = objections.filter((r) => r.tier === 'required' || (r.weight > 0 && (r.tier === 'owner' || !required.length)));
        stopped = against.length > 0 || required.some((r) => r.vote?.ballot.verdict !== 'approve');
    }
    const byHead = workflow.decision_method === 'unanimous';
    const blocking = stopped ? against.filter((r) => byHead || r.weight > 0) : [];
    const notes = objections.filter((r) => !blocking.includes(r));
    const below = workflow.decision_method === 'consent' && !stopped ? against.filter((r) => r.weight > 0) : [];
    const advisory = (workflow.decision_method === 'consent' ? against : notes).filter((r) => r.weight === 0);

    const quorum = quorumWeight(workflow.quorum, required);
    const weighing: Weighing = {
        method: workflow.decision_method, blocking_weight: workflow.decision_method === 'consent' ? sum(against) : sum(blocking), threshold,
        below_threshold: below.length, advisory: advisory.length, approve_weight: approve, counted: sum(required.filter((r) => r.vote)), quorum,
        required_weight: requiredWeight, majority_of: majorityOf,
    };
    return { stopped, against: against.length > 0, weighing, blocking: idsOf(blocking), below_threshold: idsOf(below), advisory: idsOf(advisory), notes: idsOf(notes) };
}

/** Gives each seat the ballot that counts, and says why each other ballot does not. */
function count(rows: readonly Row[], { ballots, proposal, round }: TallyInput): RoundResult['ignored'] {
    const seatOf = new Map(rows.map((r) => [r.member, r]));
    const deadline = ms(round.extended_until ?? round.closes_at);
    const ignored: { ballot_id: number; because: RoundResult['ignored'][number]['because'] }[] = [];
    for (const cast of ballots) {
        const because = place(cast, seatOf.get(cast.member));
        if (because) ignored.push({ ballot_id: cast.ballot_id, because });
    }
    return ignored.sort((a, b) => a.ballot_id - b.ballot_id);

    function place(cast: CastBallot, seat: Row | undefined): RoundResult['ignored'][number]['because'] | null {
        if (!seat) return 'unsolicited';
        const timed = isInstant(cast.signed_at);
        if (timed && ms(cast.signed_at) >= deadline) return 'late';
        if (!cast.verified || !timed || !Number.isSafeInteger(cast.ballot_seq) || validateRecord('ballot', cast.ballot).length) {
            seat.invalid = true;
            return 'invalid';
        }
        const ballot = cast.ballot as Ballot;
        if (ballot.nonce !== seat.nonce) return 'unsolicited';
        if (ballot.proposal !== proposal.ref || ballot.round !== round.number || ballot.digest !== round.digest) return 'mismatched';
        if (seat.vote && cast.ballot_seq <= seat.vote.seq) return 'replayed';
        if (seat.vote) ignored.push({ ballot_id: seat.vote.ballot_id, because: 'superseded' });
        seat.vote = { ballot_id: cast.ballot_id, seq: cast.ballot_seq, ballot };
        return null;
    }
}

/** Throws rather than decide on rules that are incomplete or are not this proposal's. */
function refuse({ charter, workflow, proposal, round, seats, ballots, declarations, now }: TallyInput): void {
    for (const [kind, record] of [['charter', charter], ['workflow', workflow]] as const) {
        const problems = validateRecord(kind, record, { unsigned: true });
        if (problems.length) throw new CouncilError(`the ${kind} cannot be tallied by`, problems);
    }
    if (workflow.project !== proposal.project || workflow.kind !== proposal.kind) throw new CouncilError('the workflow is not for this proposal\'s project and kind');
    const times = [now, round.closes_at, round.extended_until, ...(declarations ?? []).map((d) => d.declared_at)];
    for (const time of times) if (time !== null && !isInstant(time)) throw new CouncilError(`${JSON.stringify(time)} is not a time`);
    if (new Set(seats.map((s) => s.member)).size < seats.length) throw new CouncilError('a member is seated twice');
    if (new Set(ballots.map((b) => b.ballot_id)).size < ballots.length) throw new CouncilError('a ballot id is used twice');
    for (const seat of seats) {
        if (seat.tier === 'owner' && (charter.owner_votes === false || !charter.owners.includes(seat.member))) throw new CouncilError(`${seat.member} is not an owner who votes`);
        if (seat.weight !== undefined && !(Number.isInteger(seat.weight) && seat.weight >= 0 && seat.weight <= MAX_WEIGHT)) throw new CouncilError(`the weight of ${seat.member} is not a whole number from 0 to ${MAX_WEIGHT}`);
    }
}
