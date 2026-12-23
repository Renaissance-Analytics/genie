import { PRESETS, type Preset } from './council/presets.js';
import type { Charter, DecisionMethod, Impact, ProposalState, Quorum, UnopposedRule, Verdict, Workflow } from './council/types.js';

/**
 * THE COUNCILS PAGE (Tynn #867, spec §7): what the host answers a client, what a person may ask of it, and what is drawn of
 * it. Pure, and safe in a window: no digest, signature or tally is made here. main/council-page.ts answers, for every client
 * alike.
 *
 * WHAT IS DECIDED IS WHAT WAS SHOWN. A decision carries the round and digest it was made on, and the objections seen; the
 * host refuses one that is not of the proposal as it stands. Nothing the page says about who may is believed.
 */

/** An agent as the page draws it. `here`: Genie still has it. */
export interface Face { readonly id: string; readonly name: string; readonly provider: string | null; readonly here: boolean }

export interface MemberFace extends Face {
    readonly weight: number;
    readonly steward: boolean;
    /** Why it is suspended, or null. */
    readonly suspended: string | null;
    /** What cannot start while it is, and what waits for it now. */
    readonly blocks: string | null;
    readonly waiting: readonly string[];
}

export interface ProposalRow {
    readonly ref: string;
    /** What its agent called it; null when that is held back. */
    readonly title: string | null;
    readonly state: ProposalState;
    readonly by: Face;
    /** It waits for this person. */
    readonly yours: boolean;
    readonly deadline: string | null;
}

export interface CouncilCard {
    readonly id: string;
    /** Its name in an address, and what its proposals' refs start with. */
    readonly slug: string;
    readonly name: string;
    readonly domain: string;
    readonly subjects: readonly string[];
    readonly members: readonly MemberFace[];
    /** Newest first. */
    readonly proposals: readonly ProposalRow[];
    /** Why this caller cannot change its members here, or null. */
    readonly cannot: string | null;
}

export interface CouncilsView {
    /** Why the councils stand still, or null: nothing of them is shown then. */
    readonly stopped: string | null;
    /** Why this caller cannot start a council here, or null. */
    readonly cannot: string | null;
    readonly councils: readonly CouncilCard[];
    /** Who can be a member, for one who may start a council. */
    readonly agents: readonly (Face & { readonly workspace: string })[];
    /** The projects a council can be for: the workspaces, by the name in their address. */
    readonly projects: readonly string[];
}

/** What one agent wrote. `held`: why it is not shown; the rest is empty then. */
export interface Said<T> { readonly held: string | null; readonly said: T | null; /** The fields that read like instructions. */ readonly flagged: readonly string[] }
export interface ProposalSaid {
    readonly title: string; readonly summary: string; readonly approach: string;
    readonly pros: readonly string[]; readonly cons: readonly string[]; readonly links: readonly string[];
    /** Its evidence and what its kind carries, as it was sent; null when there is none. */
    readonly more: string | null;
}
export interface VoteSaid { readonly impacts: readonly Impact[]; readonly reason: string | null; readonly alternative: string | null }

export interface VoteRow {
    readonly member: Face;
    readonly tier: 'required' | 'informed';
    readonly weight: number;
    readonly verdict: Verdict | null;
    readonly ballot_id: number | null;
    readonly words: Said<VoteSaid> | null;
    /** It is one of the objections that stopped it. */
    readonly blocking: boolean;
}

export type Bar = Readonly<Record<Verdict | 'waiting', number>>;
export type CouncilDecision = 'start' | 'approve' | 'reject' | 'revoke';
/** What a decision was made on: what the page had on screen. */
export interface Shown { readonly round: number | null; readonly digest: string | null }

export interface ProposalView {
    readonly council: { readonly id: string; readonly slug: string; readonly name: string };
    readonly ref: string;
    readonly state: ProposalState;
    readonly project: string;
    readonly kind: string;
    readonly subjects: readonly string[];
    readonly by: Face;
    readonly words: Said<ProposalSaid>;
    readonly round: (Shown & { readonly round: number; readonly digest: string; readonly of: number; readonly deadline: string }) | null;
    readonly votes: readonly VoteRow[];
    /** Its votes are the owner's to see: who voted what is not in `votes`. */
    readonly hidden: boolean;
    readonly bar: Bar;
    readonly rule: string;
    /** Why it is the person's now, or null. */
    readonly because: string | null;
    readonly outcome: { readonly by: 'council' | 'owner'; readonly at: string; readonly reason: string | null; /** What about the signed ruling does not check out. */ readonly fault: string | null } | null;
    readonly can: readonly CouncilDecision[];
    readonly cannot: string | null;
}

export type StartRule = 'all_members' | 'owner_gate';
export interface NewCouncil {
    readonly name: string;
    readonly domain: string;
    readonly subjects: readonly string[];
    readonly project: string;
    readonly kind: string;
    readonly members: readonly string[];
    readonly preset: Preset['id'] | null;
    readonly start: StartRule | null;
}
export const NEW_COUNCIL: NewCouncil = { name: '', domain: '', subjects: [], project: '', kind: '', members: [], preset: null, start: null };

export type CouncilAction =
    | { readonly kind: 'create'; readonly council: NewCouncil }
    | { readonly kind: 'add-member' | 'remove-member'; readonly council: string; readonly member: string }
    | { readonly kind: CouncilDecision; readonly council: string; readonly ref: string; readonly shown: Shown; readonly acknowledged: readonly number[]; readonly reason: string }
    /** Look at a stopped record again. */
    | { readonly kind: 'check' };
/** `council`: the slug of the one that was made. */
export type CouncilAnswer = { readonly ok: true; readonly council?: string } | { readonly ok: false; readonly reason: string; readonly council?: string };

/** The page's address, on a council (by its slug) or one of its proposals. */
export function councilRoute(council: string | null = null, ref: string | null = null): string {
    void council; void ref;
    return 'genie://councils';
}

/** Whether a link goes to the councils page: such a card's Open leads there, not to an agent's chat. */
export const isCouncilRoute = (link: string | null | undefined): link is string => link === '';

const FINAL: readonly ProposalState[] = ['approved', 'rejected', 'withdrawn', 'revoked'];
export const isOpen = (state: ProposalState): boolean => !FINAL.includes(state);
export const openCount = (council: Pick<CouncilCard, 'proposals'>): number => council.proposals.length;

export const STATE_LOOK: Readonly<Record<ProposalState, { readonly label: string; readonly icon: string; readonly tone: 'neutral' | 'ok' | 'bad' | 'warn' }>> = {
    draft: { label: 'Draft', icon: 'file-text', tone: 'neutral' },
    awaiting_owner: { label: 'Waits to be started', icon: 'hand', tone: 'warn' },
    round_open: { label: 'Voting', icon: 'circle-play', tone: 'neutral' },
    awaiting_revision: { label: 'Being rewritten', icon: 'pencil', tone: 'neutral' },
    escalated: { label: 'The owner decides', icon: 'hand', tone: 'warn' },
    approved: { label: 'Approved', icon: 'circle-check', tone: 'ok' },
    rejected: { label: 'Rejected', icon: 'ban', tone: 'bad' },
    withdrawn: { label: 'Taken back', icon: 'undo-2', tone: 'neutral' },
    revoked: { label: 'Revoked', icon: 'ban', tone: 'bad' },
};

/**
 * THE VOTE, BY WEIGHT. Of those who must vote, all of it; of those only asked, an objection, since that is all that counts of
 * theirs (tally.ts). A member with weight 0 is in the list and not in the bar.
 */
export function barOf(votes: readonly Pick<VoteRow, 'tier' | 'weight' | 'verdict'>[]): Bar { void votes; return { approve: 0, object: 0, abstain: 0, waiting: 0 }; }

/** Each part's share in whole percent; together 100, or all 0. */
export function barParts(bar: Bar): readonly { readonly part: keyof Bar; readonly weight: number; readonly percent: number }[]  { void bar; return []; }

/** The objections a person must have seen, one by one, before approving over them. */
export const toAcknowledge = ({ votes }: Pick<ProposalView, 'votes'>): readonly VoteRow[] => votes.filter((v) => v.blocking);

/** Whether this decision has to say why: one over members who objected, and one that ends what was approved. */
export const needsReason = (decision: CouncilDecision, blocking: number): boolean => decision === 'start' && blocking < 0;

/** Why this decision cannot be sent yet, or null. */
export function notYet(view: Pick<ProposalView, 'votes'>, decision: CouncilDecision, seen: ReadonlySet<number>, reason: string): string | null { void view; void decision; void seen; void reason; return null; }

// --- The rules, in words -------------------------------------------------------------------------------------------------

const part = (f: { readonly num: number; readonly den: number }): string => (f.num === 1 && f.den === 2 ? 'half' : `${f.num}/${f.den}`);
const sharing = (n: number | { readonly num: number; readonly den: number }): string => (typeof n === 'number' ? `${n}` : `${part(n)} of the weight`);
const METHOD: Readonly<Record<DecisionMethod, (w: Pick<Workflow, 'majority' | 'blocking_threshold' | 'blocking_severities'>) => string>> = {
    consent: (w) => `Approved unless ${(w.blocking_severities ?? []).join(' or ')} objections weigh ${sharing(w.blocking_threshold ?? 1)} or more`,
    majority: (w) => `Approved by more than ${part(w.majority ?? { num: 1, den: 2 })} of the votes`,
    unanimous: () => 'Approved only when everyone who must vote approves',
};
export const ruleOf = (w: Pick<Workflow, 'decision_method' | 'majority' | 'blocking_threshold' | 'blocking_severities'>): string => METHOD[w.decision_method](w);

const quorumWords = (q: Quorum): string => (q === 'none' ? 'None' : q === 'all_required' ? 'Everyone who must vote' : 'count' in q ? `Weight ${q.count}` : `${part(q)} of the weight`);
const unopposedWords = (r: UnopposedRule): string => (r === 'approve' ? 'It is approved' : r === 'escalate' ? 'You decide' : `It is approved, unless what a member depends on was named over ${r.approve_unless_stale.max_age_days} days ago`);

export const PRESET_LOOK: Readonly<Record<Preset['id'], { readonly label: string; readonly icon: string }>> = {
    consent: { label: 'Consent', icon: 'handshake' }, majority: { label: 'Majority', icon: 'vote' }, unanimous: { label: 'Unanimous', icon: 'users' },
};

export type CharterRules = Omit<Charter, 'schema' | 'protocol' | 'council' | 'version' | 'key_id' | 'signature'>;
export type WorkflowRules = Omit<Workflow, 'schema' | 'version' | 'key_id' | 'signature'>;

/** Every rule a new council gets from what was chosen, for the person it belongs to; null until all of it is chosen. */
export function rulesFor(input: Pick<NewCouncil, 'preset' | 'start' | 'project' | 'kind'>, person: string): { readonly charter: CharterRules; readonly workflow: WorkflowRules } | null { return null; }

/** The same rules as a person reads them, none left out: nothing is set that was not on screen. */
export function ruleLines({ charter: c, workflow: w }: { readonly charter: CharterRules; readonly workflow: WorkflowRules }): readonly { readonly label: string; readonly text: string }[] { return []; }

/** Why this council cannot be made yet, or null. */
export function missingIn(input: NewCouncil): string | null { return null; }

export const subjectsOf = (text: string): string[] => [text];

// --- What a client sent --------------------------------------------------------------------------------------------------

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 4000): v is string => typeof v === 'string' && v.length <= max;
const texts = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 200 && v.every((x) => text(x, 200) && x.trim() !== '');

/** What was asked, when it is exactly an action; null otherwise. */
export function councilActionOf(value: unknown): CouncilAction | null { return null; }
