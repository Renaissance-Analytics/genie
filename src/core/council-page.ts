import { COST_RULES, PRESETS, type Preset } from './council/presets.js';
import { SETTINGS, charterEditOf, workflowEditOf, type CharterEdit, type CouncilSettings, type WorkflowEdit } from './council-settings.js';
import type { Asks, Charter, DecisionMethod, Impact, ProposalState, Quorum, UnopposedRule, Verdict, Workflow } from './council/types.js';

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
    /** That weight is its own; else it is the council's, and changes with it. */
    readonly own: boolean;
    readonly steward: boolean;
    /** Why it is suspended, or null. */
    readonly suspended: string | null;
    /** What cannot start while it is, and what waits for it now. */
    readonly blocks: string | null;
    readonly waiting: readonly string[];
}

export interface ProposalRow {
    readonly ref: string;
    /** What its agent called it; null when that is held back, and `held` says why. */
    readonly title: string | null;
    readonly held: string | null;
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
    /** Newest first: every open one, and the newest of those that are finished. */
    readonly proposals: readonly ProposalRow[];
    /** How many finished ones are not in `proposals`: older than those that are. */
    readonly earlier: number;
    /** Why this caller cannot change its members here, or null. */
    readonly cannot: string | null;
    readonly settings: CouncilSettings;
}

/** How many finished proposals a council is answered with, and how many more each time a person asks. */
export const FINISHED = 20;
/** One council's finished proposals, as many of its newest as this. The other councils keep to FINISHED. */
export interface MoreFinished { readonly council: string; readonly finished: number }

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
    /** Why it was asked; absent for a round of before Tynn #1442. */
    readonly because?: string;
    /** The request has not reached it, or never did: what that is called, and why (Tynn #1442). */
    readonly waits?: { readonly label: string; readonly why: string };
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
    /** The packages it changes, new ones among them, or the whole kit, in words; null when it does not say. */
    readonly touches?: string | null;
    /** Members of the council that are not asked. */
    readonly not_asked?: readonly Face[];
    /** Why not, by the council's rule: `they do not use @kit/button`. */
    readonly not_asked_since?: string;
    /** Before a round opens: whom it would ask, as its members' files were when it was proposed. */
    readonly would?: readonly { readonly member: Face; readonly because: string }[];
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
    /** Who must vote. Absent (an older window): the host chooses by what it looks after. */
    readonly asks?: Asks | null;
}
export const NEW_COUNCIL: NewCouncil = { name: '', domain: '', subjects: [], project: '', kind: '', members: [], preset: null, start: null, asks: null };

export type CouncilAction =
    | { readonly kind: 'create'; readonly council: NewCouncil }
    /** Who should vote in a council of these members about these subjects (Tynn #1442); nothing is made. */
    | { readonly kind: 'suggest-asks'; readonly members: readonly string[]; readonly subjects: readonly string[] }
    // One kind each: TypeScript tells them from a decision only when each has its own.
    | { readonly kind: 'add-member'; readonly council: string; readonly member: string }
    | { readonly kind: 'remove-member'; readonly council: string; readonly member: string }
    | { readonly kind: CouncilDecision; readonly council: string; readonly ref: string; readonly shown: Shown; readonly acknowledged: readonly number[]; readonly reason: string }
    /** `version`: the one on screen, so a change made meanwhile is not written over; 0 for a workflow that is new. */
    | { readonly kind: 'set-charter'; readonly council: string; readonly version: number; readonly charter: CharterEdit }
    | { readonly kind: 'set-workflow'; readonly council: string; readonly version: number; readonly workflow: WorkflowEdit }
    | { readonly kind: 'set-weight'; readonly council: string; readonly member: string; readonly was: number; readonly weight: number }
    /** On a request that waits (Tynn #1288), by its card: `was`, the number on screen, so one changed meanwhile is not written over. */
    | { readonly kind: 'weigh-request'; readonly item: string; readonly member: string; readonly was: number; readonly weight: number }
    | { readonly kind: 'set-steward'; readonly council: string; readonly member: string | null }
    /** Of councils that have stopped: look at their record again, keep a copy of it, or put it aside and start with none. */
    | { readonly kind: 'check' }
    | { readonly kind: 'save-copy' }
    | { readonly kind: 'set-aside' };
/** `council`: the slug of the one that was made. `said`: what there is to say of it. */
export type CouncilAnswer = { readonly ok: true; readonly council?: string; readonly said?: string; readonly asks?: Asks } | { readonly ok: false; readonly reason: string; readonly council?: string };

/** The page's address, on a council (by its slug) or one of its proposals. */
export function councilRoute(council: string | null = null, ref: string | null = null): string {
    return `genie://councils${council === null ? '' : `/${encodeURIComponent(council)}${ref === null ? '' : `/${encodeURIComponent(ref)}`}`}`;
}

export const councilSettingsRoute = (council: string): string => councilRoute(council, SETTINGS);

/** What the page puts in the box of the agent that is asked for one (Tynn #867): the person adds to it, and sends it. */
export const ASK_FOR_COUNCIL = {
    label: 'Set up a council',
    text: 'Set up a council for me. If you do not know them yet, ask me first what it decides, which agents are in it and how it decides. Then ask for it with the `council` tool, action `request`: I see all of it on my Deck and approve it there.',
} as const;

/** Whether a link goes to the councils page: such a card's Open leads there, not to an agent's chat. */
export const isCouncilRoute = (link: string | null | undefined): link is string => link != null && (link === councilRoute() || link.startsWith(`${councilRoute()}/`));

const FINAL: readonly ProposalState[] = ['approved', 'rejected', 'withdrawn', 'revoked'];
export const isOpen = (state: ProposalState): boolean => !FINAL.includes(state);
export const openCount = (council: Pick<CouncilCard, 'proposals'>): number => council.proposals.filter((p) => isOpen(p.state)).length;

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
export function barOf(votes: readonly Pick<VoteRow, 'tier' | 'weight' | 'verdict'>[]): Bar {
    const bar = { approve: 0, object: 0, abstain: 0, waiting: 0 };
    for (const { tier, weight, verdict } of votes) if (tier === 'required' || verdict === 'object') bar[verdict ?? 'waiting'] += weight;
    return bar;
}

/** Each part's share in whole percent; together 100, or all 0. */
export function barParts(bar: Bar): readonly { readonly part: keyof Bar; readonly weight: number; readonly percent: number }[] {
    const parts = (['approve', 'object', 'abstain', 'waiting'] as const).map((part) => ({ part, weight: bar[part] }));
    const total = parts.reduce((n, p) => n + p.weight, 0);
    let before = 0, drawn = 0;
    return parts.filter((p) => p.weight > 0).map((p) => {
        before += p.weight;
        const to = Math.round((before * 100) / total), percent = to - drawn;
        drawn = to;
        return { ...p, percent };
    });
}

/** The objections a person must have seen, one by one, before approving over them. */
export const toAcknowledge = ({ votes }: Pick<ProposalView, 'votes'>): readonly VoteRow[] => votes.filter((v) => v.blocking);

/** Whether this decision has to say why: one over members who objected, and one that ends what was approved. */
export const needsReason = (decision: CouncilDecision, blocking: number): boolean => decision === 'revoke' || (decision === 'approve' && blocking > 0);

/** Why this decision cannot be sent yet, or null. */
export function notYet(view: Pick<ProposalView, 'votes'>, decision: CouncilDecision, seen: ReadonlySet<number>, reason: string): string | null {
    const all = toAcknowledge(view);
    const left = decision === 'approve' ? all.filter((v) => !seen.has(v.ballot_id!)) : [];
    if (left.length) return `Confirm the objection of ${left.map((v) => v.member.name).join(', ')}`;
    return needsReason(decision, all.length) && !reason.trim() ? 'Say why' : null;
}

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
export function rulesFor(input: Pick<NewCouncil, 'preset' | 'start' | 'project' | 'kind' | 'asks'>, person: string): { readonly charter: CharterRules; readonly workflow: WorkflowRules } | null {
    const preset = PRESETS.find((p) => p.id === input.preset);
    if (!preset || input.start === null) return null;
    return {
        charter: {
            owners: [person], admission: { by: 'owner' }, default_weight: 1, default_silence_policy: preset.member_silence_policy, ballot_visibility: 'members', owner_votes: false,
            owner_step_up: { override: 'not_required', revoke: 'not_required', rules_change: 'not_required', member_change: 'not_required' }, amendment: 'owners',
        },
        workflow: { ...preset.workflow, project: input.project, kind: input.kind, initiation: input.start, escalate_to: { persons: [person] }, ...COST_RULES, asks: input.asks ?? COST_RULES.asks },
    };
}

/** Who must vote, by the workflow's rule. */
export const ASKS_LOOK: Readonly<Record<Asks, { readonly label: string; readonly icon: string; readonly says: string }>> = {
    users: { label: 'Members that use the package', icon: 'package', says: 'A proposal names the packages it changes. Genie reads in each member’s own manifests and lockfiles whether it uses one. The others get no mail.' },
    subject: { label: 'Members that depend on its subjects', icon: 'tag', says: 'A proposal names subjects. Each member that depends on one must vote, whether it uses the package or not.' },
    everyone: { label: 'Every member', icon: 'users', says: 'Every member must vote on every proposal.' },
};
const isAsks = (v: unknown): v is Asks => typeof v === 'string' && Object.hasOwn(ASKS_LOOK, v);
export const asksWords = (w: Pick<Workflow, 'asks'>): string => ASKS_LOOK[w.asks ?? 'subject'].label;

export interface RuleLine { readonly label: string; readonly text: string }
const row = (label: string, text: string): RuleLine => ({ label, text });
const SILENCE: Readonly<Record<Charter['default_silence_policy'], string>> = { escalate: 'You decide', proceed_and_notify: 'It goes on without that member' };
/** An agent's id is not a name; the host knows which one is its. */
type Naming = (id: string) => string;

/** One workflow's rules, none left out. `silent`: what follows, when it is said here. */
export function workflowLines(w: WorkflowRules, name: Naming = (id) => id, silent = ''): readonly RuleLine[] {
    return [
        row('Decided', ruleOf(w)),
        row('Who must vote', asksWords(w)),
        row('Starts', w.initiation === 'all_members' ? 'When a member proposes it' : w.initiation === 'owner_gate' ? 'After you allow it' : `When ${w.initiation.members.map(name).join(', ')} proposes it`),
        row('Time to vote', `${w.round_hours.map((h) => `${h} h`).join(', then ')}${w.extension_hours ? `; ${w.extension_hours} h more for who is silent` : ''}`),
        row('Rounds', w.rounds === 1 ? '1' : `${w.rounds}: a stopped proposal can be rewritten`),
        row('Quorum', quorumWords(w.quorum)),
        row('Silent', silent ? `${silent} (${w.silence_outcomes.join(', ')})` : w.silence_outcomes.join(', ') || 'Nobody is ever'),
        row('Nobody must vote', unopposedWords(w.unopposed_rule)),
        row('No decision', w.escalate_to.persons.length ? `You decide${w.escalate_to.agents?.length ? `; ${w.escalate_to.agents.map(name).join(', ')} is told` : ''}` : 'Nobody is asked'),
        row('After', w.after.length ? w.after.map((a) => ({ notify: 'Everyone on it is told', attach_to_tynn: 'It is put in Tynn', record_fact: 'It is recorded as a fact', export: 'It is exported' })[a]).join('; ') : 'Nothing'),
    ];
}

/** What a second check of the owner can be asked for. */
export const STEP_LOOK: Readonly<Record<keyof Charter['owner_step_up'], string>> = { override: 'Deciding over a vote', revoke: 'Taking back an approval', rules_change: 'Changing the rules', member_change: 'Changing the members' };

/** The council's own rules, none left out. */
export function charterLines(c: CharterRules): readonly RuleLine[] {
    const never = Object.values(c.owner_step_up).every((s) => s === 'not_required');
    return [
        row('Weight', `${c.default_weight}, for each member without its own`),
        row('Votes', c.ballot_visibility === 'members' ? 'Members see each other’s' : 'Only you see them'),
        row('Your vote', c.owner_votes === false ? 'You do not vote; you can decide over the council' : `You vote with weight ${c.owner_votes.weight}`),
        row('Members', c.admission.by === 'owner' ? 'Only you add them' : c.admission.by === 'invitation' ? 'Added by invitation' : 'Added when they apply'),
        row('Rule changes', c.amendment === 'owners' ? 'Only you' : 'You, with a vote of the council'),
        row('Second check of you', never ? 'Never' : Object.entries(c.owner_step_up).filter(([, s]) => s === 'required').map(([k]) => STEP_LOOK[k as keyof typeof STEP_LOOK]).join(', ')),
    ];
}

/** The same rules as a person reads them, none left out: nothing is set that was not on screen. */
export const ruleLines = ({ charter, workflow }: { readonly charter: CharterRules; readonly workflow: WorkflowRules }, name?: Naming): readonly RuleLine[] => [...workflowLines(workflow, name, SILENCE[charter.default_silence_policy]), ...charterLines(charter)];
export const silenceWords = (policy: Charter['default_silence_policy']): string => SILENCE[policy];

/** Why this council cannot be made yet, or null. */
export function missingIn(input: NewCouncil): string | null {
    if (!input.name.trim()) return 'Give it a name';
    if (!input.domain.trim()) return 'Say what it decides';
    if (!input.subjects.length) return 'Name what its proposals touch';
    if (!input.project) return 'Choose a project';
    if (!input.kind.trim()) return 'Name the kind of proposal it takes';
    if (!input.members.length) return 'Choose its members';
    if (input.preset === null) return 'Choose how it decides';
    if (input.start === null) return 'Choose who starts a vote';
    if (!input.asks) return 'Choose who must vote';
    return null;
}

export const subjectsOf = (text: string): string[] => [...new Set(text.split(/[,\n]/).map((s) => s.trim()).filter((s) => s !== ''))];

// --- What a client sent --------------------------------------------------------------------------------------------------

const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 4000): v is string => typeof v === 'string' && v.length <= max;
const texts = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 200 && v.every((x) => text(x, 200) && x.trim() !== '');

/** How far back a client asked to see one council, when it is exactly that; null otherwise. */
export function moreFinishedOf(value: unknown): MoreFinished | null {
    if (!record(value) || !text(value.council, 200) || !Number.isSafeInteger(value.finished)) return null;
    return { council: value.council, finished: Math.max(FINISHED, value.finished as number) };
}

/** What was asked, when it is exactly an action; null otherwise. */
export function councilActionOf(value: unknown): CouncilAction | null {
    if (!record(value)) return null;
    const { kind, council } = value;
    switch (kind) {
        case 'check': case 'save-copy': case 'set-aside': return { kind };
        case 'set-charter': case 'set-workflow': {
            const version = value.version, charter = charterEditOf(value.charter), workflow = workflowEditOf(value.workflow);
            if (!text(council, 200) || !Number.isSafeInteger(version)) return null;
            return kind === 'set-charter' ? (charter && { kind, council, version: version as number, charter }) : workflow && { kind, council, version: version as number, workflow };
        }
        case 'set-weight': {
            const { member, was, weight } = value;
            return text(council, 200) && text(member, 200) && Number.isSafeInteger(was) && Number.isSafeInteger(weight) ? { kind, council, member, was: was as number, weight: weight as number } : null;
        }
        case 'weigh-request': {
            const { item, member, was, weight } = value;
            return text(item, 300) && text(member, 200) && Number.isSafeInteger(was) && Number.isSafeInteger(weight) ? { kind, item, member, was: was as number, weight: weight as number } : null;
        }
        case 'set-steward': return text(council, 200) && (value.member === null || text(value.member, 200)) ? { kind, council, member: value.member } : null;
        case 'create': {
            if (!record(council)) return null;
            const { name, domain, subjects, project, kind: takes, members, preset, start, asks } = council;
            if (!text(name, 200) || !text(domain) || !texts(subjects) || !text(project, 200) || !text(takes, 200) || !texts(members)) return null;
            if (!PRESETS.some((p) => p.id === preset) || (start !== 'all_members' && start !== 'owner_gate')) return null;
            if (asks !== undefined && asks !== null && !isAsks(asks)) return null;
            return { kind, council: { name: name.trim(), domain: domain.trim(), subjects, project, kind: takes.trim(), members, preset: preset as Preset['id'], start, ...(asks ? { asks } : {}) } };
        }
        case 'suggest-asks': return texts(value.members) && texts(value.subjects) ? { kind, members: value.members, subjects: value.subjects } : null;
        case 'add-member': case 'remove-member':
            return text(council, 200) && text(value.member, 200) ? { kind, council, member: value.member } : null;
        case 'start': case 'approve': case 'reject': case 'revoke': {
            const { ref, shown, acknowledged, reason } = value;
            if (!text(council, 200) || !text(ref, 200) || !record(shown) || !text(reason) || !Array.isArray(acknowledged) || !acknowledged.every((n) => Number.isSafeInteger(n))) return null;
            const { round, digest } = shown;
            if (!(round === null ? digest === null : Number.isSafeInteger(round) && text(digest, 200))) return null;
            return { kind, council, ref, shown: { round: round as number | null, digest: digest as string | null }, acknowledged: acknowledged as number[], reason };
        }
        default: return null;
    }
}
