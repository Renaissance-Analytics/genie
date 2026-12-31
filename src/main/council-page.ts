import {
    FINISHED, charterLines, councilActionOf, isOpen, missingIn, moreFinishedOf, needsReason, barOf, ruleOf, rulesFor, silenceWords, toAcknowledge, workflowLines,
    type CouncilAction, type CouncilAnswer, type CouncilCard, type CouncilDecision, type CouncilsView, type Face, type MemberFace, type MoreFinished, type NewCouncil, type ProposalRow, type ProposalSaid, type ProposalView, type Said, type VoteRow, type VoteSaid,
} from '../core/council-page.js';
import { oneLine } from '../core/council-deck.js';
import { costOf, editOf, type CouncilSettings } from '../core/council-settings.js';
import { asksFit, touchesWords, whyIt, whyNot, type Reading } from '../core/council-uses.js';
import { canonicalize, type Charter, type Proposal } from '../core/council/index.js';
import type { PromptLine } from '../core/elevation.js';
import { hasFullControl } from '../core/full-control.js';
import { COUNCILS_METHODS, type CallContext, type CouncilsMethod, type RemoteMethod } from '../core/remote-protocol.js';
import { secretIn } from '../core/secret-scan.js';
import { flagsIn, heldBack, wordsIn, wordsOf, type CouncilDesk, type DeskPorts } from './council-desk.js';
import { makeCouncil } from './council-maker.js';
import { waitsWords } from '../core/council-unasked.js';
import { noteRefusal, reasonWords } from './council-notices.js';
import type { CannotCheck, OwnerAct, OwnerProof, OwnerProofs } from './owner-proof.js';
import type { Council, CouncilOwner, CouncilStore, Member, OwnerAsk, SaidVote } from './council-store.js';

/**
 * THE COUNCILS PAGE'S HOST SIDE (Tynn #867, spec §7): what every client is answered, and the owner's decisions.
 *
 * WHO MAY IS DECIDED HERE, from the caller the transport admitted and the person signed in: whoever has full control of the host (core/full-control.ts), not reading
 * only, and named in the charter. What a guest with full control decides is recorded as the owner's, whose sign-in it is decided with. A
 * guest of the whole host without it sees the councils and changes nothing; a guest of one workspace is
 * not shown them at all (remote-host.ts), since a council holds the votes of other workspaces' agents.
 *
 * WHAT IS DECIDED IS WHAT WAS SHOWN: the round and digest go into the store's own write, which refuses another; what was held
 * back cannot be approved.
 *
 * WHERE THE OWNER HAS TO SHOW WHO THEY ARE (Tynn #1193), because the charter asks for it or because they approve with no vote
 * (Tynn #869), they are asked after everything else that could refuse it, in the window they decided in. Where nobody can be
 * checked, `can` does not list the decision, and `cannot` says why and what is still possible.
 */
interface PageAgent { readonly id: string; readonly name: string; readonly provider: string; readonly workspaceId: string }
export interface CouncilPagePorts {
    /** This host's councils; null while there are none. Throws when they cannot be opened. */
    store(): CouncilStore | null;
    /** The same, made when there is none: only a new council asks. */
    create(): CouncilStore;
    readonly desk: Pick<CouncilDesk, 'admit' | 'remove' | 'keysFor' | 'dropKeys'>;
    readonly proofs: Pick<OwnerProofs, 'prove' | 'cannot'>;
    owner(): CouncilOwner;
    /** Why they stand still, and to look again. */
    stopped(): string | null;
    check(): Promise<void>;
    /** Of councils that have stopped: a copy of their file, or the file itself out of the way. Each answers the folder. */
    saveCopy(): string;
    setAside(): string;
    /** An agent of this host, one in a hibernated workspace too; null when Genie has none by that id. */
    agent(id: string): PageAgent | null;
    /** The agents a person can choose from. */
    agents(): readonly PageAgent[];
    /** The workspaces that are awake, by the name in their address. */
    workspaces(): readonly { readonly id: string; readonly slug: string }[];
    env: DeskPorts['env'];
    /** What the manifests and lockfiles of these agents' workspaces say (Tynn #1442). */
    uses(agents: readonly string[]): Promise<ReadonlyMap<string, Reading>>;
    /** Another vote weight on a request that waits on the Deck (council-notices.ts); thrown in words when it cannot be. */
    weigh?(item: string, member: string, was: number, weight: number): Promise<void>;
}

/** Each workspace's env, read at most once for the ONE answer this is made for; never kept past it, so a changed secret counts in the next. */
function readOnce(env: DeskPorts['env']): DeskPorts['env'] {
    const read = new Map<string, ReturnType<DeskPorts['env']>>();
    return (workspace) => {
        const values = read.get(workspace) ?? env(workspace);
        read.set(workspace, values);
        return values;
    };
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const NOT_YOURS = 'Only someone with full control of this Genie decides here; you can read.';
const SIGN_IN = 'Sign in to Tynn first: a council belongs to a person.';
const UNSURE = 'Genie cannot confirm who is signed in to Tynn right now.';
const NOT_NAMED = 'Only an owner its charter names decides here, and you are not one.';
const NO_VOTE = 'This council’s charter asks for a council vote on a change of its rules, and Genie cannot take one yet.';
/** Of a council whose charter asks for a check nobody can pass here. Each of the ways it names is one that works. */
const locked = ({ why, elsewhere }: CannotCheck): string => `This council asks for a second check of who you are first. ${why}.${elsewhere ? '' : ' You can still start a vote, reject what was never voted on, and let the members decide; or make a new council without the check.'}`;
const alone = ({ why }: CannotCheck): string => `Approving it without a vote needs a check of who you are. ${why}.`;
/** What nobody may do with words they were not shown; null when nothing that is left to decide needs them. */
const refusedUnseen = (possible: readonly CouncilDecision[]): string | null => (possible.includes('start') ? 'It can be neither put to a vote nor approved while part of it is not shown.' : possible.includes('approve') ? 'It cannot be approved while part of it is not shown.' : null);

/** What a change of the rules changes, and nothing else; all of it where there was none. */
function changedLines(was: readonly PromptLine[], now: readonly PromptLine[]): readonly PromptLine[] {
    const before = new Map(was.map((l) => [l.label, l.text]));
    const lines = now.filter((l) => before.get(l.label) !== l.text).map(({ label, text }) => ({ label, text: before.has(label) ? `${before.get(label)} → ${text}` : text }));
    return lines.length ? lines : [{ label: 'Rules', text: 'They stay as they are' }];
}
const allOfCharter = (c: Parameters<typeof charterLines>[0]): readonly PromptLine[] => [{ label: 'Silent', text: silenceWords(c.default_silence_policy) }, ...charterLines(c)];

/** What a person confirms with a decision, as the page shows it: what its agents wrote, by name, and the person's own reason. */
function decisionLines(view: ProposalView, decision: CouncilDecision, reason: string): readonly PromptLine[] {
    const who = view.by.name, { said, held, flagged } = view.words;
    const line = (label: string, text: string | null): PromptLine[] => (text ? [{ label, text }] : []);
    return [
        ...(said === null ? line(`${who} wrote`, `Not shown: ${held}`) : [
            ...line(`${who} wrote, title`, said.title), ...line(`${who} wrote, summary`, said.summary), ...line(`${who} wrote, approach`, said.approach), ...line(`${who} wrote, for it`, said.pros.join('\n')),
            ...line(`${who} wrote, against it`, said.cons.join('\n')), ...line(`${who} wrote, links`, said.links.join('\n')), ...line(`${who} wrote, more`, said.more),
        ]),
        ...(flagged.length ? line('Careful', `Some of this reads like instructions. It is only what ${who} wrote.`) : []),
        ...line('It is about', `${view.kind} in ${view.project}: ${view.subjects.join(', ')}`),
        ...(decision === 'approve' ? toAcknowledge(view) : []).flatMap((v) => line(`${v.member.name} objects`, v.words?.said
            ? [...v.words.said.impacts.map((i) => `${i.severity}, ${i.target}: ${i.note}`), v.words.said.reason, v.words.said.alternative && `Instead: ${v.words.said.alternative}`].filter(Boolean).join('\n')
            : `Not shown: ${v.words?.held ?? 'it gave no words'}`)),
        ...line('Your reason', reason),
    ];
}

export class CouncilPage {
    readonly #p: CouncilPagePorts;
    constructor(ports: CouncilPagePorts) { this.#p = ports; }

    async overview(context: CallContext, more: MoreFinished | null = null): Promise<CouncilsView> {
        const cannot = this.#mayNot(context);
        const mine = cannot === null;
        const read = this.#open(), env = readOnce((id) => this.#p.env(id)), unable = mine && read.store !== null ? await this.#p.proofs.cannot(context) : null;
        return {
            stopped: read.stopped, cannot,
            councils: read.store === null ? [] : await Promise.all(read.store.councils().map((c) => this.#card(read.store!, c, context, more?.council === c.slug ? more.finished : FINISHED, env, unable))),
            agents: mine ? this.#p.agents().map((a) => ({ ...this.#face(null, a.id), workspace: this.#p.workspaces().find((w) => w.id === a.workspaceId)?.slug ?? '' })).filter((a) => a.workspace !== '') : [],
            projects: mine ? this.#p.workspaces().map((w) => w.slug) : [],
        };
    }

    /** One proposal; null when there is none by that name. */
    async proposal(context: CallContext, council: string, ref: string): Promise<ProposalView | null> {
        const { store } = this.#open();
        const of = store?.councils().find((c) => c.slug === council || c.id === council), p = of ? store!.proposal(of.id, ref) : null;
        return store && of && p ? this.#view(store, of, p, context) : null;
    }

    async act(context: CallContext, asked: unknown): Promise<CouncilAnswer> {
        const no = (reason: string): CouncilAnswer => ({ ok: false, reason });
        const action = councilActionOf(asked);
        if (!action) return no('Genie does not know that action.');
        if (!hasFullControl(context)) return no(NOT_YOURS);
        try {
            if (action.kind === 'check') { await this.#p.check(); return { ok: true }; }
            const cannot = this.#mayNot(context);
            if (cannot !== null) return no(cannot);
            const { store, stopped } = this.#open();
            if (action.kind === 'save-copy' || action.kind === 'set-aside') {
                if (stopped === null) return no('The councils have not stopped, so there is nothing to put away.');
                const folder = action.kind === 'save-copy' ? this.#p.saveCopy() : this.#p.setAside();
                if (action.kind === 'set-aside') await this.#p.check();
                return { ok: true, said: action.kind === 'save-copy' ? `A copy is in ${folder}` : `The councils that stopped are in ${folder}. You start with none.` };
            }
            if (stopped !== null) return no(`The councils have stopped: ${stopped}`);
            if (action.kind === 'weigh-request') {
                if (!this.#p.weigh) return no('Genie does not know that action.');
                await this.#p.weigh(action.item, action.member, action.was, action.weight);
                return { ok: true };
            }
            if (action.kind === 'suggest-asks') { const { asks, because } = asksFit(await this.#p.uses(this.#known(action.members)), action.subjects); return { ok: true, asks, said: because }; }
            if (action.kind === 'create') return await this.#create(action.council.asks ? action.council : { ...action.council, asks: asksFit(await this.#p.uses(this.#known(action.council.members)), action.council.subjects).asks });
            const council = store?.council(action.council);
            if (!store || !council) return no('That council is not here any more.');
            return await this.#on(store, council, action, context);
        } catch (error) { return no(words(error)); }
    }

    // -----------------------------------------------------------------------------------------------------------------

    /** The store, or why nothing of it is shown. */
    #open(): { readonly store: CouncilStore | null; readonly stopped: string | null } {
        const stopped = this.#p.stopped();
        if (stopped !== null) return { store: null, stopped };
        try { return { store: this.#p.store(), stopped: null }; } catch (error) { return { store: null, stopped: words(error) }; }
    }

    /** Why this caller may not start a council, or null. */
    #mayNot(context: CallContext): string | null {
        if (!hasFullControl(context)) return NOT_YOURS;
        const owner = this.#p.owner();
        return owner.kind === 'person' ? null : owner.kind === 'none' ? SIGN_IN : UNSURE;
    }

    /** Why this caller may not decide in this council, or null. */
    #mayNotIn(store: CouncilStore, council: string, context: CallContext): string | null {
        const owner = this.#p.owner();
        return this.#mayNot(context) ?? (owner.kind === 'person' && store.charter(council)!.owners.includes(owner.id) ? null : NOT_NAMED);
    }

    /** Whether this caller may see each member's vote. */
    #mayRead(store: CouncilStore, council: string, visibility: 'members' | 'owner_only', context: CallContext): boolean {
        const owner = this.#p.owner();
        return visibility === 'members' || ((context.isOwner || hasFullControl(context)) && owner.kind === 'person' && store.charter(council)!.owners.includes(owner.id));
    }

    #face(store: CouncilStore | null, id: string): Face {
        const agent = this.#p.agent(id);
        return { id, name: agent?.name ?? store?.called(id) ?? id, provider: agent?.provider ?? null, here: agent !== null };
    }

    async #said<T>(who: string, raw: unknown, said: T, env: DeskPorts['env']): Promise<Said<T>> {
        const held = await heldBack(this.#p.agent(who)?.workspaceId ?? null, raw, env);
        return { held, said: held === null ? said : null, flagged: held === null ? flagsIn(raw) : [] };
    }

    async #card(store: CouncilStore, council: Council, context: CallContext, finished: number, env: DeskPorts['env'], unable: CannotCheck | null): Promise<CouncilCard> {
        const cannot = this.#mayNotIn(store, council.id, context);
        const charter = store.charter(council.id)!;
        const owner = this.#p.owner();
        const owed = owner.kind === 'person' ? store.owed(owner.id).filter((o) => o.council.id === council.id) : [];
        const yours = new Set(cannot === null ? owed.flatMap((o) => (o.kind === 'start' || o.kind === 'escalated' ? [o.proposal.ref] : [])) : []);
        const newest = [...store.proposals(council.id)].reverse(), done = newest.filter((p) => !isOpen(p.state)), shown = new Set(done.slice(0, finished));
        return {
            id: council.id, slug: council.slug, name: council.name, domain: council.domain, subjects: council.subjects,
            members: store.members(council.id).filter((m) => m.state !== 'removed').map((m) => this.#member(store, council, m, charter.default_weight, owed)),
            proposals: await Promise.all(newest.filter((p) => isOpen(p.state) || shown.has(p)).map(async (p): Promise<ProposalRow> => {
                const { said, held } = await this.#said(p.initiator, p.title, oneLine(p.title), env);
                return { ref: p.ref, title: said, held, state: p.state, by: this.#face(store, p.initiator), yours: yours.has(p.ref), deadline: p.state === 'round_open' ? store.round(council.id, p.ref)!.deadline : null };
            })),
            earlier: done.length - shown.size,
            cannot: cannot ?? (unable && charter.owner_step_up.member_change === 'required' ? locked(unable) : null),
            settings: this.#settings(store, council, charter, cannot, unable),
        };
    }

    /** Whose council it is, by Tynn id, is in no part of this: a guest reads it too. */
    #settings(store: CouncilStore, council: Council, charter: Charter, cannot: string | null, unable: CannotCheck | null): CouncilSettings {
        return {
            cannot: cannot ?? this.#mayNotChange(charter, unable), version: charter.version, check: unable && `${unable.why}.`,
            charter: { default_weight: charter.default_weight, default_silence_policy: charter.default_silence_policy, ballot_visibility: charter.ballot_visibility, owner_step_up: charter.owner_step_up },
            lines: [{ label: 'Silent', text: silenceWords(charter.default_silence_policy) }, ...charterLines(charter)],
            workflows: store.workflows(council.id).map((w) => ({ version: w.version, rules: editOf(w), lines: workflowLines(w, (id) => this.#face(store, id).name) })),
        };
    }
    #mayNotChange(charter: Charter, unable: CannotCheck | null): string | null { return unable && charter.owner_step_up.rules_change === 'required' ? locked(unable) : charter.amendment !== 'owners' ? NO_VOTE : null; }

    #member(store: CouncilStore, council: Council, m: Member, weight: number, owed: ReturnType<CouncilStore['owed']>): MemberFace {
        const lapse = owed.find((o) => o.kind === 'member' && o.member === m.member);
        const down = m.state === 'suspended';
        const { subjects, by_use } = store.asksFor(council.id, m), blocked = [...subjects.map(([project, names]) => `${names.join(', ')} in ${project}`), ...by_use.map((project) => `what it uses in ${project}`)].join('; ');
        return {
            ...this.#face(store, m.member), weight: m.weight ?? weight, own: m.weight != null, steward: council.steward === m.member,
            suspended: down ? (lapse?.kind === 'member' ? lapse.because : 'its proof does not hold') : null, blocks: down && blocked ? blocked : null, waiting: lapse?.kind === 'member' ? lapse.waiting : [],
        };
    }

    async #view(store: CouncilStore, council: Council, p: Proposal, context: CallContext): Promise<ProposalView> {
        const { seats, workflow, visibility, blocking, reason, silent, not_asked: unasked } = store.standing(council.id, p.ref);
        const round = store.round(council.id, p.ref), charter = store.charter(council.id)!;
        const open = this.#mayRead(store, council.id, visibility, context);
        const asked = store.askedFor(council.id, p.ref), whyOf = new Map(asked?.seats.map((s) => [s.member, whyIt(s.because)]));
        const since = asked ? whyNot(workflow.asks ?? 'subject', p.touches, p.subjects, asked.not_asked.length === 1) : null;
        const more = { ...(p.evidence.length ? { evidence: p.evidence } : {}), ...p.kind_data };
        const raw = wordsOf(p), env = readOnce((id) => this.#p.env(id));
        const said: ProposalSaid = { title: oneLine(p.title), summary: p.summary, approach: p.approach, pros: p.pros, cons: p.cons, links: p.links, more: Object.keys(more).length ? JSON.stringify(more, null, 2) : null };
        const votes = await Promise.all(seats.map(async ({ member, tier, weight, vote, waits }): Promise<VoteRow> => ({
            member: this.#face(store, member), tier, weight, verdict: vote?.verdict ?? null, ballot_id: vote?.ballot_id ?? null,
            words: vote && this.#spoke(vote) ? await this.#said(member, wordsIn(vote), { impacts: vote.impacts, reason: vote.reason, alternative: vote.alternative } satisfies VoteSaid, env) : null,
            blocking: vote !== null && blocking.includes(vote.ballot_id), ...(whyOf.get(member) ? { because: whyOf.get(member)! } : {}), ...(waits ? { waits: waitsWords(waits, p.state === 'round_open') } : {}),
        })));
        const found = isOpen(p.state) || p.state === 'withdrawn' ? null : await store.ruling(council.id, p.ref);
        const byOwner = found !== null && found.ruling.decided_by !== 'tally';
        const mayNot = this.#mayNotIn(store, council.id, context);
        const wrote = await this.#said(p.initiator, raw, said, env);
        const unseen = wrote.held !== null || votes.some((v) => v.blocking && v.words?.held != null);
        const possible: readonly CouncilDecision[] = p.state === 'awaiting_owner' ? ['start', 'approve', 'reject'] : p.state === 'round_open' ? ['reject'] : p.state === 'awaiting_revision' || p.state === 'escalated' ? ['approve', 'reject'] : p.state === 'approved' ? ['revoke'] : [];
        const step = charter.owner_step_up[p.state === 'approved' ? 'revoke' : 'override'] === 'required' && (round !== null || p.state === 'approved');
        const solo = p.state === 'awaiting_owner', unable = mayNot === null && (step || solo) ? await this.#p.proofs.cannot(context) : null;
        const cannot = !possible.length ? null : mayNot ?? (step && unable ? locked(unable) : unseen ? refusedUnseen(possible) : unable ? alone(unable) : null);
        return {
            council: { id: council.id, slug: council.slug, name: council.name }, ref: p.ref, state: p.state, project: p.project, kind: p.kind, subjects: p.subjects, by: this.#face(store, p.initiator),
            touches: wrote.held === null ? touchesWords(p.touches) : null, ...(asked ? { not_asked: asked.not_asked.map((m) => this.#face(store, m)), ...(since ? { not_asked_since: since } : {}) } : {}),
            ...(asked && p.state === 'awaiting_owner' ? { would: asked.seats.map((s) => ({ member: this.#face(store, s.member), because: whyIt(s.because) })) } : {}),
            words: wrote, round: round && { round: round.number, digest: round.digest, of: workflow.rounds, deadline: round.deadline },
            // With its votes the owner's to see, another reader has the bar and who was asked.
            votes: open ? votes : votes.map(({ waits: _, ...v }) => ({ ...v, verdict: null, ballot_id: null, words: null, blocking: false })), hidden: !open && round !== null, bar: barOf(votes), rule: ruleOf(workflow),
            because: p.state === 'escalated' && reason ? `${reasonWords(reason, unasked)}${open && silent.length ? ` Silent: ${silent.map((m) => this.#face(store, m).name).join(', ')}.` : ''}` : null,
            outcome: found && { by: byOwner ? 'owner' : 'council', at: found.ruling.decided_at, reason: byOwner ? store.ownerDecision(council.id, p.ref)?.reason ?? null : null, fault: found.fault },
            can: mayNot !== null || (step && unable) ? [] : possible.filter((d) => !(unseen && (d === 'approve' || d === 'start')) && !(solo && unable && d === 'approve')), cannot,
        };
    }

    #spoke(v: SaidVote): boolean { return v.impacts.length > 0 || v.reason !== null || v.alternative !== null; }

    /** Those of them that are agents here: nobody else's files are read. */
    #known(members: readonly string[]): string[] { return members.filter((id) => this.#p.agents().some((a) => a.id === id)); }

    async #create(input: NewCouncil): Promise<CouncilAnswer> {
        const missing = missingIn(input);
        if (missing !== null) return { ok: false, reason: `${missing}.` };
        const owner = this.#p.owner();
        const rules = owner.kind === 'person' ? rulesFor(input, owner.id) : null;
        if (!rules) return { ok: false, reason: UNSURE };
        if (!this.#p.workspaces().some((w) => w.slug === input.project)) return { ok: false, reason: `There is no workspace ${input.project} here.` };
        const strange = input.members.filter((id) => !this.#p.agents().some((a) => a.id === id));
        if (strange.length) return { ok: false, reason: 'One of these agents is not in Genie any more. Choose its members again.' };
        const rule = secretIn([input.name, input.domain, input.subjects, input.kind]);
        if (rule !== null) return { ok: false, reason: `This holds what looks like ${rule}, and agents would read it. Nothing was made.` };
        const store = this.#p.create();
        const { council, failed } = await makeCouncil(store, this.#p.desk, { name: input.name, domain: input.domain, subjects: input.subjects, members: input.members.map((id) => ({ id })), ...rules }, (id) => this.#face(store, id).name);
        return failed.length ? { ok: false, reason: `${council.name} was made, but ${failed.join('; ')}`, council: council.slug } : { ok: true, council: council.slug };
    }

    /** The proof that has to come with this, from the person at this window; undefined when none is asked for. */
    async #prove(store: CouncilStore, council: Council, ask: OwnerAsk, context: CallContext, says: string, shows: readonly PromptLine[]): Promise<OwnerProof | undefined> {
        const act: OwnerAct | null = store.toCheck(council.id, ask);
        return act ? this.#p.proofs.prove(act, context, `${says} ${council.name}`, shows) : undefined;
    }

    async #setWorkflow(store: CouncilStore, council: Council, charter: Charter, { version, workflow }: Extract<CouncilAction, { kind: 'set-workflow' }>, context: CallContext): Promise<CouncilAnswer> {
        const no = (reason: string): CouncilAnswer => ({ ok: false, reason });
        const all = store.workflows(council.id), now = all.find((w) => w.project === workflow.project && w.kind === workflow.kind);
        if (!now && !this.#p.workspaces().some((w) => w.slug === workflow.project)) return no(`There is no workspace ${workflow.project} here.`);
        const rule = secretIn(workflow.kind);
        if (rule !== null) return no(`The kind holds what looks like ${rule}, and agents would read it. Nothing was changed.`);
        const members = store.members(council.id).filter((m) => m.state !== 'removed'), named = typeof workflow.initiation === 'string' ? [] : workflow.initiation.members;
        if (named.some((id) => !members.some((m) => m.member === id))) return no('Only a member can start a vote. Choose again.');
        // Who it goes to and what follows a ruling are not on the page to change: they stay, or are what a new council gets.
        const rules = { ...costOf(workflow, now), escalate_to: now?.escalate_to ?? { persons: charter.owners }, after: now?.after ?? ['notify' as const] };
        // The first of this project: who must vote elsewhere must vote here too, or nobody would be asked.
        const join = all.some((w) => w.project === workflow.project) ? [] : members.filter((x) => !x.subjects[workflow.project] && Object.values(x.subjects).some((s) => s.length)).map((m) => m.member);
        const proof = await this.#prove(store, council, { action: 'set_workflow', rules, was: version, join }, context, `Change how ${workflow.kind} is decided in`, [
            { label: 'Kind', text: `${workflow.kind} in ${workflow.project}` },
            ...changedLines(now ? workflowLines(now, (id) => this.#face(store, id).name) : [], workflowLines(rules, (id) => this.#face(store, id).name)),
            ...(join.length ? [{ label: 'Must vote on it from now on', text: join.map((id) => this.#face(store, id).name).join(', ') }] : []),
        ]);
        await store.setWorkflow(council.id, rules, version, { proof, join });
        return { ok: true };
    }

    async #on(store: CouncilStore, council: Council, action: Exclude<CouncilAction, { kind: 'create' | 'suggest-asks' | 'check' | 'save-copy' | 'set-aside' | 'weigh-request' }>, context: CallContext): Promise<CouncilAnswer> {
        const no = (reason: string): CouncilAnswer => ({ ok: false, reason });
        const charter = store.charter(council.id)!, notMine = this.#mayNotIn(store, council.id, context);
        if (action.kind === 'set-charter' || action.kind === 'set-workflow') {
            const cannot = notMine ?? this.#mayNotChange(charter, await this.#p.proofs.cannot(context));
            if (cannot !== null) return no(cannot);
            if (action.kind === 'set-workflow') return this.#setWorkflow(store, council, charter, action, context);
            const { schema: _s, protocol: _p, council: _c, version: _v, key_id: _k, signature: _g, ...now } = charter, rules = { ...now, ...action.charter };
            await store.amendCharter(council.id, rules, action.version, await this.#prove(store, council, { action: 'set_charter', rules, was: action.version }, context, 'Change the rules of', changedLines(allOfCharter(charter), allOfCharter(rules))));
            return { ok: true };
        }
        if (action.kind === 'add-member' || action.kind === 'remove-member' || action.kind === 'set-weight' || action.kind === 'set-steward') {
            const unable = charter.owner_step_up.member_change === 'required' ? await this.#p.proofs.cannot(context) : null, cannot = notMine ?? (unable && locked(unable));
            if (cannot !== null) return no(cannot);
            const name = action.member === null ? '' : this.#face(store, action.member).name;
            const prove = (ask: OwnerAsk, says: string, label: string, text: string) => this.#prove(store, council, ask, context, says, [{ label, text }]);
            if (action.kind === 'set-weight') {
                const { member, was } = action, change = { weight: action.weight };
                await store.updateMember(council.id, member, change, was, await prove({ action: 'update_member', member, change, was }, `Give ${name} the weight ${action.weight} in`, `The weight of ${name}`, `${was} → ${action.weight}`));
            } else if (action.kind === 'set-steward') {
                await store.setSteward(council.id, action.member, await prove({ action: 'set_steward', member: action.member }, action.member === null ? 'Have no steward in' : `Make ${name} the steward of`, 'Steward', name || 'Nobody'));
            } else if (action.kind === 'add-member') {
                // It must vote on all the council's subjects, in each project the council works for.
                const projects = [...new Set(store.workflows(council.id).map((w) => w.project))], member = { agent: action.member, subjects: Object.fromEntries(projects.map((p) => [p, council.subjects])) };
                await this.#p.desk.admit(council.id, member, undefined, undefined, await prove({ action: 'add_member', member }, `Add ${name} to`, `${name} must vote on`, `${council.subjects.join(', ')}, in ${projects.join(', ')}`));
            } else await this.#p.desk.remove(council.id, action.member, await prove({ action: 'remove_member', member: action.member }, `Remove ${name} from`, 'It leaves', name));
            return { ok: true };
        }
        const p = store.proposal(council.id, action.ref);
        if (!p) return no(`There is no proposal ${action.ref} in ${council.name}.`);
        const view = await this.#view(store, council, p, context);
        if (!view.can.includes(action.kind)) return no(view.cannot ?? `${p.ref} has moved on, so there is nothing to ${action.kind} here now.`);
        const reason = action.reason.trim();
        if (needsReason(action.kind, toAcknowledge(view).length) && !reason) return no('Say why.');
        // The members read these words, as they read a note on the Deck: the same check (Tynn #1199).
        const refusal = await noteRefusal(reason, store.members(council.id).flatMap((m) => (m.state === 'removed' ? [] : this.#p.agent(m.member) ?? [])), (workspace) => this.#p.env(workspace), false);
        if (refusal !== null) return no(refusal);
        const { shown } = action;
        if (shown.round !== (view.round?.round ?? null) || shown.digest !== (view.round?.digest ?? null)) return no(`${p.ref} has changed since you opened it. Read it again, then decide.`);
        // What is confirmed below is digests of the proposal as it is kept, so it has to be the one the view was made from.
        const now = store.proposal(council.id, p.ref);
        if (!now || canonicalize(now) !== canonicalize(p)) return no(`${p.ref} has changed since you opened it. Read it again, then decide.`);
        if (action.kind === 'start') await store.letStart(council.id, p.ref, reason);
        else if (action.kind === 'approve' && p.state === 'awaiting_owner') {
            const why = reason || 'Approved by the owner in Genie, without a vote and with no reason given.';
            await store.approveAlone(council.id, p.ref, { reason: why, proof: await this.#p.proofs.prove(store.aloneAct(council.id, p.ref, why), context, `Approve ${p.ref} in ${council.name} without a vote`, decisionLines(view, 'approve', why)) });
        } else {
            const decision = action.kind, decided = { acknowledged: decision === 'approve' ? [...action.acknowledged].sort((a, b) => a - b) : [], reason: reason || `${decision === 'approve' ? 'Approved' : 'Rejected'} by the owner in Genie, with no reason given.` };
            const proof = await this.#prove(store, council, { action: decision, ref: p.ref, ...decided }, context, `${{ approve: 'Approve', reject: 'Reject', revoke: 'Revoke' }[decision]} ${p.ref} in`, decisionLines(view, decision, decided.reason));
            await store.decide(council.id, p.ref, { decision, ...decided, shown, proof });
        }
        return { ok: true };
    }
}

export const isCouncilsMethod = (method: string): method is CouncilsMethod => (COUNCILS_METHODS as readonly string[]).includes(method);

/** genie-host's own answers for the family. A host without councils (a test's) answers none. */
export function councilsOwnAnswers(page: () => CouncilPage | null): Partial<Record<RemoteMethod, (args: unknown[], context?: CallContext) => Promise<unknown>>> {
    return {
        'councils.overview': async ([more], context) => (context ? page()?.overview(context, moreFinishedOf(more)) ?? null : null),
        'councils.proposal': async ([council, ref], context) => (context && typeof council === 'string' && typeof ref === 'string' ? page()?.proposal(context, council, ref) ?? null : null),
        'councils.act': async ([action], context) => (context && page() ? page()!.act(context, action) : { ok: false, reason: 'Genie’s councils are still starting; try again in a moment.' }),
    };
}
