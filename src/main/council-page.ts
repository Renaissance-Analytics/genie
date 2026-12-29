import {
    FINISHED, charterLines, councilActionOf, isOpen, missingIn, moreFinishedOf, needsReason, barOf, ruleOf, rulesFor, silenceWords, toAcknowledge, workflowLines,
    type CouncilAction, type CouncilAnswer, type CouncilCard, type CouncilDecision, type CouncilsView, type Face, type MemberFace, type MoreFinished, type NewCouncil, type ProposalRow, type ProposalSaid, type ProposalView, type Said, type VoteRow, type VoteSaid,
} from '../core/council-page.js';
import { oneLine } from '../core/council-deck.js';
import { editOf, type CouncilSettings } from '../core/council-settings.js';
import type { Charter, Proposal } from '../core/council/index.js';
import { hasFullControl } from '../core/full-control.js';
import { COUNCILS_METHODS, type CallContext, type CouncilsMethod, type RemoteMethod } from '../core/remote-protocol.js';
import { secretIn } from '../core/secret-scan.js';
import { flagsIn, heldBack, wordsIn, wordsOf, type CouncilDesk, type DeskPorts } from './council-desk.js';
import { makeCouncil } from './council-maker.js';
import { noteRefusal, REASONS } from './council-notices.js';
import type { OwnerProofs } from './owner-proof.js';
import type { Council, CouncilOwner, CouncilStore, Member, SaidVote } from './council-store.js';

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
 * AN OWNER WHO APPROVES ALONE, with no vote (Tynn #869), is asked to show who they are, after everything else that could refuse
 * it. No screen offers it while Genie has no such check (Tynn #1193): `can` does not list it.
 */
interface PageAgent { readonly id: string; readonly name: string; readonly provider: string; readonly workspaceId: string }
export interface CouncilPagePorts {
    /** This host's councils; null while there are none. Throws when they cannot be opened. */
    store(): CouncilStore | null;
    /** The same, made when there is none: only a new council asks. */
    create(): CouncilStore;
    readonly desk: Pick<CouncilDesk, 'admit' | 'remove' | 'keysFor' | 'dropKeys'>;
    readonly proofs: Pick<OwnerProofs, 'prove'>;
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
/** What nobody may do with words they were not shown; null when nothing that is left to decide needs them. */
const refusedUnseen = (possible: readonly CouncilDecision[]): string | null => (possible.includes('approve') ? 'It cannot be approved while part of it is not shown.' : possible.includes('start') ? 'It cannot be put to a vote while part of it is not shown.' : null);
const NO_CHECK = 'This council’s charter asks for a second check of who you are, and Genie cannot do that yet.';

export class CouncilPage {
    readonly #p: CouncilPagePorts;
    constructor(ports: CouncilPagePorts) { this.#p = ports; }

    async overview(context: CallContext, more: MoreFinished | null = null): Promise<CouncilsView> {
        const cannot = this.#mayNot(context);
        const mine = cannot === null;
        const read = this.#open(), env = readOnce((id) => this.#p.env(id));
        return {
            stopped: read.stopped, cannot,
            councils: read.store === null ? [] : await Promise.all(read.store.councils().map((c) => this.#card(read.store!, c, context, more?.council === c.slug ? more.finished : FINISHED, env))),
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
            if (action.kind === 'create') return await this.#create(action.council);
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

    async #card(store: CouncilStore, council: Council, context: CallContext, finished: number, env: DeskPorts['env']): Promise<CouncilCard> {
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
            cannot: cannot ?? (charter.owner_step_up.member_change === 'required' ? NO_CHECK : null),
            settings: this.#settings(store, council, charter, cannot),
        };
    }

    /** Whose council it is, by Tynn id, is in no part of this: a guest reads it too. */
    #settings(store: CouncilStore, council: Council, charter: Charter, cannot: string | null): CouncilSettings {
        return {
            cannot: cannot ?? this.#mayNotChange(charter), version: charter.version,
            charter: { default_weight: charter.default_weight, default_silence_policy: charter.default_silence_policy, ballot_visibility: charter.ballot_visibility },
            lines: [{ label: 'Silent', text: silenceWords(charter.default_silence_policy) }, ...charterLines(charter)],
            workflows: store.workflows(council.id).map((w) => ({ version: w.version, rules: editOf(w), lines: workflowLines(w, (id) => this.#face(store, id).name) })),
        };
    }
    #mayNotChange(charter: Charter): string | null { return charter.owner_step_up.rules_change === 'required' ? NO_CHECK : charter.amendment !== 'owners' ? NO_VOTE : null; }

    #member(store: CouncilStore, council: Council, m: Member, weight: number, owed: ReturnType<CouncilStore['owed']>): MemberFace {
        const lapse = owed.find((o) => o.kind === 'member' && o.member === m.member);
        const down = m.state === 'suspended';
        const blocked = Object.entries(m.subjects).filter(([, names]) => names.length).map(([project, names]) => `${names.join(', ')} in ${project}`).join('; ');
        return {
            ...this.#face(store, m.member), weight: m.weight ?? weight, own: m.weight != null, steward: council.steward === m.member,
            suspended: down ? (lapse?.kind === 'member' ? lapse.because : 'its proof does not hold') : null, blocks: down && blocked ? blocked : null, waiting: lapse?.kind === 'member' ? lapse.waiting : [],
        };
    }

    async #view(store: CouncilStore, council: Council, p: Proposal, context: CallContext): Promise<ProposalView> {
        const { seats, workflow, visibility, blocking, reason, silent } = store.standing(council.id, p.ref);
        const round = store.round(council.id, p.ref), charter = store.charter(council.id)!;
        const open = this.#mayRead(store, council.id, visibility, context);
        const more = { ...(p.evidence.length ? { evidence: p.evidence } : {}), ...p.kind_data };
        const raw = wordsOf(p), env = readOnce((id) => this.#p.env(id));
        const said: ProposalSaid = { title: oneLine(p.title), summary: p.summary, approach: p.approach, pros: p.pros, cons: p.cons, links: p.links, more: Object.keys(more).length ? JSON.stringify(more, null, 2) : null };
        const votes = await Promise.all(seats.map(async ({ member, tier, weight, vote }): Promise<VoteRow> => ({
            member: this.#face(store, member), tier, weight, verdict: vote?.verdict ?? null, ballot_id: vote?.ballot_id ?? null,
            words: vote && this.#spoke(vote) ? await this.#said(member, wordsIn(vote), { impacts: vote.impacts, reason: vote.reason, alternative: vote.alternative } satisfies VoteSaid, env) : null,
            blocking: vote !== null && blocking.includes(vote.ballot_id),
        })));
        const found = isOpen(p.state) || p.state === 'withdrawn' ? null : await store.ruling(council.id, p.ref);
        const byOwner = found !== null && found.ruling.decided_by !== 'tally';
        const mayNot = this.#mayNotIn(store, council.id, context);
        const wrote = await this.#said(p.initiator, raw, said, env);
        const unseen = wrote.held !== null || votes.some((v) => v.blocking && v.words?.held != null);
        const possible: readonly CouncilDecision[] = p.state === 'awaiting_owner' ? ['start', 'reject'] : p.state === 'round_open' ? ['reject'] : p.state === 'awaiting_revision' || p.state === 'escalated' ? ['approve', 'reject'] : p.state === 'approved' ? ['revoke'] : [];
        const step = charter.owner_step_up[p.state === 'approved' ? 'revoke' : 'override'] === 'required' && (round !== null || p.state === 'approved');
        const cannot = !possible.length ? null : mayNot ?? (step ? NO_CHECK : unseen ? refusedUnseen(possible) : null);
        return {
            council: { id: council.id, slug: council.slug, name: council.name }, ref: p.ref, state: p.state, project: p.project, kind: p.kind, subjects: p.subjects, by: this.#face(store, p.initiator),
            words: wrote, round: round && { round: round.number, digest: round.digest, of: workflow.rounds, deadline: round.deadline },
            // With its votes the owner's to see, another reader has the bar and who was asked.
            votes: open ? votes : votes.map((v) => ({ ...v, verdict: null, ballot_id: null, words: null, blocking: false })), hidden: !open && round !== null, bar: barOf(votes), rule: ruleOf(workflow),
            because: p.state === 'escalated' && reason ? `${REASONS[reason]}${open && silent.length ? ` Silent: ${silent.map((m) => this.#face(store, m).name).join(', ')}.` : ''}` : null,
            outcome: found && { by: byOwner ? 'owner' : 'council', at: found.ruling.decided_at, reason: byOwner ? store.ownerDecision(council.id, p.ref)?.reason ?? null : null, fault: found.fault },
            can: mayNot !== null || step ? [] : possible.filter((d) => !(unseen && (d === 'approve' || d === 'start'))), cannot,
        };
    }

    #spoke(v: SaidVote): boolean { return v.impacts.length > 0 || v.reason !== null || v.alternative !== null; }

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

    /** A member that must vote on all the council's subjects, in each project the council works for. */
    async #admit(store: CouncilStore, council: Council, agent: string): Promise<void> {
        const projects = [...new Set(store.workflows(council.id).map((w) => w.project))];
        await this.#p.desk.admit(council.id, { agent, subjects: Object.fromEntries(projects.map((p) => [p, council.subjects])) });
    }

    async #setWorkflow(store: CouncilStore, council: Council, charter: Charter, { version, workflow }: Extract<CouncilAction, { kind: 'set-workflow' }>): Promise<CouncilAnswer> {
        const no = (reason: string): CouncilAnswer => ({ ok: false, reason });
        const all = store.workflows(council.id), now = all.find((w) => w.project === workflow.project && w.kind === workflow.kind);
        if (!now && !this.#p.workspaces().some((w) => w.slug === workflow.project)) return no(`There is no workspace ${workflow.project} here.`);
        const rule = secretIn(workflow.kind);
        if (rule !== null) return no(`The kind holds what looks like ${rule}, and agents would read it. Nothing was changed.`);
        const members = store.members(council.id).filter((m) => m.state !== 'removed'), named = typeof workflow.initiation === 'string' ? [] : workflow.initiation.members;
        if (named.some((id) => !members.some((m) => m.member === id))) return no('Only a member can start a vote. Choose again.');
        // Who it goes to and what follows a ruling are not on the page to change: they stay, or are what a new council gets.
        await store.setWorkflow(council.id, { ...workflow, escalate_to: now?.escalate_to ?? { persons: charter.owners }, after: now?.after ?? ['notify'] }, version);
        if (all.some((w) => w.project === workflow.project)) return { ok: true };
        // The first of this project: who must vote elsewhere must vote here too, or nobody would be asked.
        const failed: string[] = [];
        for (const m of members.filter((x) => !x.subjects[workflow.project] && Object.values(x.subjects).some((s) => s.length))) {
            try { await store.updateMember(council.id, m.member, { subjects: { ...m.subjects, [workflow.project]: council.subjects } }); } catch (error) { failed.push(`${this.#face(store, m.member).name}: ${words(error)}`); }
        }
        return failed.length ? no(`The rules are kept, but these are not asked in ${workflow.project} yet: ${failed.join('; ')}`) : { ok: true };
    }

    async #on(store: CouncilStore, council: Council, action: Exclude<CouncilAction, { kind: 'create' | 'check' | 'save-copy' | 'set-aside' | 'weigh-request' }>, context: CallContext): Promise<CouncilAnswer> {
        const no = (reason: string): CouncilAnswer => ({ ok: false, reason });
        const charter = store.charter(council.id)!, notMine = this.#mayNotIn(store, council.id, context);
        if (action.kind === 'set-charter' || action.kind === 'set-workflow') {
            const cannot = notMine ?? this.#mayNotChange(charter);
            if (cannot !== null) return no(cannot);
            if (action.kind === 'set-workflow') return this.#setWorkflow(store, council, charter, action);
            const { schema: _s, protocol: _p, council: _c, version: _v, key_id: _k, signature: _g, ...rules } = charter;
            await store.amendCharter(council.id, { ...rules, ...action.charter }, action.version);
            return { ok: true };
        }
        if (action.kind === 'add-member' || action.kind === 'remove-member' || action.kind === 'set-weight' || action.kind === 'set-steward') {
            const cannot = notMine ?? (charter.owner_step_up.member_change === 'required' ? NO_CHECK : null);
            if (cannot !== null) return no(cannot);
            if (action.kind === 'set-weight') { await store.updateMember(council.id, action.member, { weight: action.weight }, action.was); return { ok: true }; }
            if (action.kind === 'set-steward') { await store.setSteward(council.id, action.member); return { ok: true }; }
            await (action.kind === 'add-member' ? this.#admit(store, council, action.member) : this.#p.desk.remove(council.id, action.member));
            return { ok: true };
        }
        const p = store.proposal(council.id, action.ref);
        if (!p) return no(`There is no proposal ${action.ref} in ${council.name}.`);
        const view = await this.#view(store, council, p, context);
        const alone = action.kind === 'approve' && p.state === 'awaiting_owner';
        if (alone ? view.cannot !== null : !view.can.includes(action.kind)) return no(view.cannot ?? `${p.ref} has moved on, so there is nothing to ${action.kind} here now.`);
        const reason = action.reason.trim();
        if (needsReason(action.kind, toAcknowledge(view).length) && !reason) return no('Say why.');
        // The members read these words, as they read a note on the Deck: the same check (Tynn #1199).
        const refusal = await noteRefusal(reason, store.members(council.id).flatMap((m) => (m.state === 'removed' ? [] : this.#p.agent(m.member) ?? [])), (workspace) => this.#p.env(workspace), false);
        if (refusal !== null) return no(refusal);
        const { shown } = action;
        if (shown.round !== (view.round?.round ?? null) || shown.digest !== (view.round?.digest ?? null)) return no(`${p.ref} has changed since you opened it. Read it again, then decide.`);
        if (action.kind === 'start') await store.letStart(council.id, p.ref, reason);
        else if (alone) {
            const why = reason || 'Approved by the owner in Genie, without a vote and with no reason given.';
            await store.approveAlone(council.id, p.ref, { reason: why, proof: await this.#p.proofs.prove(store.aloneAct(council.id, p.ref, why)) });
        } else {
            await store.decide(council.id, p.ref, {
                decision: action.kind, acknowledged: action.kind === 'approve' ? [...action.acknowledged].sort((a, b) => a - b) : [], shown,
                reason: reason || `${action.kind === 'approve' ? 'Approved' : 'Rejected'} by the owner in Genie, with no reason given.`,
            });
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
