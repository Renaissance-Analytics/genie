import { CouncilError, type Proposal, type TallyReason } from '../core/council/index.js';
import {
    COUNCIL_ACKNOWLEDGE, COUNCIL_APPROVE, COUNCIL_DECK_PREFIX, COUNCIL_LET_RUN, COUNCIL_REJECT, COUNCIL_REMOVE, COUNCILS_STOPPED_DISMISS, COUNCILS_STOPPED_ID, councilDeckItem, councilsStoppedItem, type CouncilAsk, type CouncilItemInput, type Words,
} from '../core/council-deck.js';
import { appSenderId, appSenderLabel, type AppSource } from '../core/app-inbox.js';
import { COUNCIL_SOURCE, type CouncilMail, type Frame, type MailRole } from '../core/council-mail.js';
import { notAskedWords, type Unasked } from '../core/council-unasked.js';
import { whyYou } from '../core/council-uses.js';
import type { DeckItem } from '../core/deck.js';
import { DECK_ITEM_GONE } from '../core/deck-answer-wire.js';
import type { AgentId } from '../core/identity.js';
import { secretIn, type EnvValues } from '../core/secret-scan.js';
import { flagsIn, heldBack, wordsIn, wordsOf } from './council-desk.js';
import type { InboxStore } from './inbox-store.js';
import type { AskedOfPerson } from './council-changes.js';
import type { CouncilOwner, CouncilStore, Found, News, Owed, SaidVote } from './council-store.js';

/**
 * WHO IS TOLD, AND WHAT THE PERSON DECIDES (Tynn #866, spec #499 §6). One pass (`tick`) ends the rounds whose time is up,
 * mails what happened since the last pass, and reads again what waits for the person.
 *
 * THE LOG IS WHAT IS TOLD FROM, never a timer or a call: an event is mailed when it is after the bookmark, and the
 * bookmark moves once all of its mail is in the inbox. A stop between the two sends it again, and the inbox drops what it
 * already has by its key. So a restart, a sleep or an error repeats nothing and skips nothing.
 *
 * TIME IS COMPARED, NEVER COUNTED: a round is over when the clock is past the time stored with it. The extension runs from
 * when Genie saw the deadline pass, so one that slept through it still leaves the silent member all of it. A round that was
 * extended keeps that, so a clock set back reminds nobody twice.
 *
 * NOTHING IS TOLD WHILE GENIE CANNOT SAY WHOSE COUNCILS THESE ARE (nobody signed in, or not confirmed yet), nor from a log
 * that does not check out. It waits, and is told after; of such a log the person is told, by a notice of Genie's own.
 *
 * ONE FAILURE STOPS NOTHING ELSE: a vote that cannot be closed or mail that cannot be sent is tried again each pass, and the
 * rest goes on. What the person owes a decision on is read in any case.
 *
 * WHAT AN AGENT WROTE is under `written_by` in mail and on a line with its name on the Deck, and is scanned for secrets
 * again here: its workspace may hold one now that it did not when it was stored.
 *
 * A MEMBER THAT WAS NOT ASKED IS NOT SILENT (Tynn #1442): each pass looks whether the requests of the open rounds reached who
 * must vote. One whose agent could not be started, since too many ran, is started when a place is free: one after another, each
 * once, so nothing is spent on trying. A look costs no turn.
 *
 * NO AGENT DECIDES. `answer` has one caller, the Deck's own answer (deck-answer.ts), given to the owner's windows alone.
 */
export interface CouncilNoticePorts {
    /** This host's councils; null while there are none. */
    store(): CouncilStore | null;
    owner(): CouncilOwner;
    /** An agent as the person knows it, or null when Genie has none by that id. */
    agent(id: string): { readonly name: string; readonly workspaceId: string } | null;
    /** Whether Genie has an entry for this agent that it cannot read: its mail waits, it is not gone. */
    unread?(id: string): boolean;
    env(workspaceId: string): Promise<EnvValues>;
    /** Puts one mail in the inbox. The same `key` twice is one mail. */
    send(mail: CouncilMail & { readonly to: string; readonly key: string }): Promise<void>;
    remove(council: string, member: string): Promise<void>;
    /** Whether a request to vote reached its member, and what to do when it did not (Tynn #1442). Absent: nobody looks. */
    readonly asking?: Asking;
    /** The councils agents ask for (council-requests.ts): on the Deck, answered and looked at with the rest. */
    readonly requests?: AskedOfPerson;
    log(line: string): void;
    now?(): number;
}

export interface Asking {
    /** The request, by the key it was sent under; null when it is not in the inbox. */
    receipt(key: string): { readonly readAt: string | null } | null;
    /** Why this agent cannot be started for it now; null when it runs or could be. */
    why(agent: string): Unasked | null;
    /** Starts it, when it may be; false when it was not. */
    start(agent: string): Promise<boolean>;
    /** A place for it, from a session that was started only for a vote and has voted (council-vote-starts.ts); false: there is none. */
    free?(agent: string): Promise<boolean>;
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error));
/** Why a round went to the person. */
export const REASONS: Readonly<Record<TallyReason, string>> = {
    approved: 'It was approved.', unopposed: 'Nobody has to vote on it, and this council asks you then.', stale_declarations: 'Nobody has to vote on it, and what its members said they depend on is too old to rely on.',
    blocking_objections: 'There are objections that stop it, and no round is left to answer them.', not_enough_approval: 'Too few approved it, and no round is left.',
    silence: 'A member who must vote did not, also not in the extra time.', not_asked: 'Not everyone who must vote could be asked.', no_quorum: 'Too few of those who must vote did.',
};
/** The same, with how many could not be asked and why when that was it. */
export const reasonWords = (reason: TallyReason, notAsked: readonly Unasked[]): string => (reason === 'not_asked' ? notAskedWords(notAsked) : '') || REASONS[reason];
/** A request that has not reached its member after this long waits for something. */
const ASKED_WITHIN_MS = 60_000;
const instantWords = (at: string): string => at.replace('T', ' ').replace(/:\d\dZ$/, ' UTC');

interface Asked { readonly owed: Owed; readonly input: CouncilItemInput }
/** Why the councils stand still, since when, and whether the person has put its notice away. */
interface Stop { readonly why: string; readonly at: number; readonly away: boolean }

/**
 * WHY THE OWNER'S NOTE CANNOT BE TAKEN, or null (Tynn #1199): it goes to agents, in their own workspaces, so it may hold no
 * secret of any of them. `readers`: the agents it may reach. `optional`: whether it can be left out, so nobody is told to
 * answer without words that are needed. The value is named and never said, and nor is what a failed
 * reading said, which can hold it.
 */
export async function noteRefusal(note: string, readers: readonly { readonly name: string; readonly workspaceId: string }[], env: CouncilNoticePorts['env'], optional: boolean): Promise<string | null> {
    if (!note) return null;
    const says = (rule: string): string => `Your note holds what looks like ${rule}, and agents would read it. Nothing was recorded: take it out and answer again.`;
    const shape = secretIn(note);
    if (shape !== null) return says(shape);
    const looked = new Set<string>();
    for (const { name, workspaceId } of readers) {
        if (looked.has(workspaceId)) continue;
        looked.add(workspaceId);
        let values: EnvValues;
        try { values = await env(workspaceId); } catch { return `The env of ${name}’s workspace could not be read, so Genie cannot tell whether your note holds a secret. Nothing was recorded: try again${optional ? ', or answer without a note' : ''}.`; }
        const rule = secretIn(note, values);
        if (rule !== null) return says(rule.replace('in your workspace’s env', `in the env of ${name}’s workspace`));
    }
    return null;
}

export class CouncilNotices {
    readonly #p: CouncilNoticePorts;
    #asked: readonly Asked[] = [];
    readonly #failed = new Map<string, { readonly n: number; readonly why: string }>();
    readonly #answering = new Set<string>();
    readonly #listeners = new Set<() => void>();
    #said = '[[],[],null]';
    /** Whose decisions `#asked` is all of; null while it is nobody's or not all. */
    #readFor: string | null = null;
    #stop: Stop | null = null;
    /** The members this Genie started for a round, each once. */
    readonly #started = new Set<string>();
    /** What failed in this pass, and in the one before. */
    #faults = new Set<string>();
    #before: ReadonlySet<string> = new Set();
    #checked = false;
    /** The latest reading of what waits for the owner: one begun before it shows nothing. */
    #reading = 0;
    #running: Promise<void> | null = null;
    #again = false;
    #stopped = false;

    constructor(ports: CouncilNoticePorts) { this.#p = ports; ports.requests?.onChange(() => this.#tellListeners()); }

    onChange(listener: () => void): () => void { this.#listeners.add(listener); return () => { this.#listeners.delete(listener); }; }
    items(): DeckItem[] { return [...this.#asked.map(({ owed, input }) => councilDeckItem({ ...input, failed: this.#failed.get(this.#keyOf(owed)) })), ...(this.#p.requests?.items() ?? [])]; }
    /** Whether what is not in `items` is known not to wait (activity-log-host.ts): all of it was read, for who is signed in now. */
    isRead(): boolean {
        const owner = this.#p.owner();
        return owner.kind === 'person' && owner.id === this.#readFor;
    }
    /** Why the councils stand still, or null (council-page.ts). */
    stoppedBy(): string | null { return this.#stop?.why ?? null; }
    stop(): void { this.#stopped = true; }

    /** One pass, and one more when something changed during it. */
    tick(): Promise<void> {
        if (this.#running) { this.#again = true; return this.#running; }
        return (this.#running = (async () => {
            try {
                do {
                    this.#again = false;
                    this.#before = this.#faults;
                    this.#faults = new Set();
                    await this.#try('the councils agents asked for could not be looked at', () => this.#p.requests?.tick());
                    await this.#try('the councils could not be looked at', () => this.#pass());
                } while (this.#again && !this.#stopped);
            } finally { this.#running = null; }
        })());
    }

    /** ONE FAILURE STOPS NOTHING ELSE: what fails is said, and the pass goes on. Whether it went through. */
    async #try(what: string, run: () => unknown): Promise<boolean> {
        try { await run(); return true; } catch (error) { this.#fault(`${what}: ${words(error)}`); return false; }
    }

    /** Said once, and again only after a pass without it: a pass is every half minute. */
    #fault(line: string): void {
        if (this.#stopped) return;
        if (!this.#faults.has(line) && !this.#before.has(line)) this.#p.log(`councils: ${line}`);
        this.#faults.add(line);
    }

    async #pass(): Promise<void> {
        if (this.#stopped) return;
        const owner = this.#p.owner();
        // Not known yet: what is shown stays until it is.
        if (owner.kind === 'unknown') return;
        if (owner.kind === 'none') { this.#reading += 1; return this.#show([], null); }
        let store: CouncilStore | null;
        try { store = this.#p.store(); } catch (error) { return this.#halt(words(error)); }
        // No council here, so nothing is owed.
        if (!store) { this.#reading += 1; return this.#show([], null, owner.id); }
        if (!this.#checked || store.moved()) {
            const check = await store.verify();
            this.#checked = check.ok;
            if (!check.ok) return this.#halt(check.reason);
        }
        await this.#try('the members could not be checked', () => store.recheck());
        await this.#try('the members’ names could not be kept', () => { for (const { id } of store.councils()) for (const { member } of store.members(id)) { const now = this.#p.agent(member); if (now) store.call(member, now.name); } });
        await this.#try('the open votes could not be read', async () => {
            for (const { council, ref } of store.open()) await this.#try(`the vote on ${ref} could not be closed`, async () => {
                if (store.proposal(council, ref)!.state !== 'round_open') return;
                await this.#askThem(store, council, ref);
                await store.settle(council, ref);
            });
        });
        // THE PERSON FIRST, THEN THE MAIL (Tynn #1255): mail to a large council takes as long as it takes, and what was
        // decided or is newly asked does not wait for it. Read again after, for what happened meanwhile.
        await this.#ask(store, owner.id);
        await this.#try('what happened could not be read', () => this.#tellAll(store));
        if (this.#stopped) return;
        await this.#ask(store, owner.id);
    }

    /** The same before anybody else closes a round whose time is up: what is not known of a member is never taken for silence. */
    async look(council: string, ref: string): Promise<void> {
        const store = this.#p.store(), open = store?.awaited(council, ref);
        if (store && open && (this.#p.now ?? Date.now)() >= Date.parse(open.ask_by)) await this.#askThem(store, council, ref);
    }

    /** Whether each request of this round reached its member, written before the round is weighed; and starts who waits for a place. */
    async #askThem(store: CouncilStore, council: string, ref: string): Promise<void> {
        const asking = this.#p.asking, open = asking ? store.awaited(council, ref) : null;
        if (!asking || !open) return;
        const now = (this.#p.now ?? Date.now)(), soon = Date.parse(open.opened_at) + ASKED_WITHIN_MS, last = !open.extended && now >= Date.parse(open.ask_by), early = now < soon;
        const found: Found[] = [], receipt = (member: string) => asking.receipt(`council:${council}:${open.seq}:${member}`);
        // By the inbox alone, so it is found again when what was kept of it is lost; one that has voted keeps the time it had.
        const lateAt = ({ member, waits, late }: (typeof open.members)[number]): Found[] => { const at = receipt(member)?.readAt; return at && !late && (waits || Date.parse(at) >= soon) ? [{ member, at }] : []; };
        found.push(...open.voted.flatMap(lateAt));
        for (const one of open.members) {
            const { member } = one, mail = receipt(member);
            if (mail?.readAt) { found.push(...lateAt(one)); continue; }
            if (early && !last) continue;
            const once = `${council}/${ref}/${open.round}/${member}`, starts = mail !== null && !last && !this.#started.has(once);
            let because = asking.why(member);
            if (because === 'places' && starts && asking.free) {
                await this.#try(`no place could be made for ${this.#name(member)}`, async () => { if (await asking.free!(member)) because = asking.why(member); });
            }
            if (because === null && starts) {
                this.#started.add(once);
                let started = false;
                await this.#try(`${this.#name(member)} could not be started for its vote on ${ref}`, async () => { started = await asking.start(member); });
                if (started) continue;
                // Somebody else had the place first: it is started when the next one is free.
                because = asking.why(member);
                if (because === 'places') this.#started.delete(once);
            }
            found.push({ member, because: because ?? 'not_taken' });
        }
        if (found.some((f) => 'at' in f || open.members.find((m) => m.member === f.member)?.waits !== f.because)) await store.noteAsking(council, ref, found);
    }

    /** Reads what waits for the owner, and shows it: not when it was overtaken by an answer or a later reading. */
    async #ask(store: CouncilStore, owner: string): Promise<void> {
        const reading = ++this.#reading;
        const read = await this.#try('what waits for the owner could not be read', async () => {
            const asked: Asked[] = [];
            const all = store.owed(owner);
            for (const owed of all) await this.#try(`${owed.about} could not be shown`, async () => { asked.push({ owed, input: await this.#input(owed) }); });
            if (reading === this.#reading && !this.#stopped) this.#show(asked, null, asked.length === all.length ? owner : null);
        });
        if (!read && reading === this.#reading) this.#readFor = null;
    }

    /**
     * Everything after the bookmark. It stays before the first event whose mail could not all be sent, so that is tried again
     * each pass; what comes after goes out meanwhile, and the inbox drops it when it is sent again.
     */
    async #tellAll(store: CouncilStore): Promise<void> {
        let held = false;
        for (let next = store.newsAfter(store.told()); next && !this.#stopped; next = store.newsAfter(next.seq)) {
            const { seq, news } = next;
            const sent = await this.#try('not everyone was told', async () => { const now = news(); if (now) await this.#tell(seq, now); });
            held ||= !sent || !(await this.#try('how far everyone was told could not be kept', () => store.tell(seq)));
        }
    }

    /** The councils stand still, and their owner is told so. */
    #halt(why: string): void {
        this.#fault(`they have stopped: ${why}`);
        this.#reading += 1;
        this.#show([], this.#stop?.why === why ? this.#stop : { why, at: this.#stop?.at ?? (this.#p.now ?? Date.now)(), away: this.#stop?.away ?? false });
    }

    /** Genie's own notice that the councils stopped, until they run again or the person puts it away. */
    notices(): DeckItem[] { return this.#stop && !this.#stop.away ? [councilsStoppedItem(this.#stop)] : []; }

    /** `readFor`: whose decisions these are, when they are all of them. */
    #show(asked: readonly Asked[], stop: Stop | null, readFor: string | null = null): void {
        this.#readFor = readFor;
        this.#asked = asked;
        this.#stop = stop;
        const keys = new Set(asked.map((a) => this.#keyOf(a.owed)));
        for (const key of this.#failed.keys()) if (!keys.has(key)) this.#failed.delete(key);
        const now = JSON.stringify([this.items(), this.notices(), readFor]);
        if (now === this.#said) return;
        this.#said = now;
        this.#tellListeners();
    }
    #tellListeners(): void { for (const listener of [...this.#listeners]) { try { listener(); } catch { /* the next change says it again */ } } }

    // --- The mail ----------------------------------------------------------------------------------------------------

    async #tell(seq: number, news: News): Promise<void> {
        const mails = new Map<MailRole, CouncilMail>();
        const failed: unknown[] = [];
        for (const { agent, role } of news.to) {
            try {
                if (this.#p.unread?.(agent)) throw new Error(`Genie cannot read the entry of ${agent}`);
                if (this.#p.agent(agent) === null) { this.#fault(`${agent} is not an agent here, so it was not told`); continue; }
                // Only the round's own mail is for one member; the rest is the same for everyone.
                const mail = news.kind === 'opened' ? await this.#mail(news, role, agent) : mails.get(role) ?? await this.#mail(news, role, agent);
                mails.set(role, mail);
                await this.#p.send({ ...mail, to: agent, key: `council:${news.council.id}:${seq}:${agent}` });
            } catch (error) { failed.push(error); }
        }
        // The others have theirs. The bookmark waits for this one.
        if (failed.length) throw failed[0];
    }

    /** `who` wrote `said`: framed, and held back when it holds a secret or that cannot be told. */
    async #frame(who: string, said: Readonly<Record<string, unknown>>): Promise<Frame> {
        const held = await this.#held(who, said);
        if (held !== null) return { who, held_back: held };
        const flags = flagsIn(said);
        return { who, ...said, ...(flags.length ? { looks_like_instructions: flags } : {}) };
    }

    /** Why what `who` wrote is shown to nobody, or null. */
    async #held(who: string, said: unknown): Promise<string | null> {
        return heldBack(this.#p.agent(who)?.workspaceId ?? null, said, (workspace) => this.#p.env(workspace));
    }

    async #mail(news: News, role: MailRole, agent: string): Promise<CouncilMail> {
        const { council } = news;
        const about = { council: { id: council.id, name: council.name }, you_are: role };
        if (news.kind === 'lapsed') {
            return { subject: `${this.#name(news.member)} is suspended from ${council.name}`, level: 'failure', body: { event: 'member_lapsed', ...about, member: news.member, because: news.because, what_now: 'It cannot vote until this is put right, and no vote starts on what depends on it. The council’s owner has been asked. You need do nothing.' } };
        }
        const { proposal: p } = news;
        const on = { ...about, ref: p.ref, project: p.project, kind: p.kind };
        const read = role === 'escalate_to' ? {} : { read_it: { tool: 'council', action: 'get', ref: p.ref } };
        const start = (event: string, more: object): Readonly<Record<string, unknown>> => ({ event, ...on, ...more });
        const byInitiator = (more: object = {}) => this.#frame(p.initiator, { title: p.title, summary: p.summary, ...more });
        const byVoters = (votes: readonly SaidVote[]) => Promise.all(votes.map(async (v) => ({ ballot_id: v.ballot_id, verdict: v.verdict, written_by: await this.#frame(v.member, wordsIn(v)) })));
        switch (news.kind) {
            case 'waits': return { subject: `${p.ref} waits for an owner of ${council.name}`, level: 'info', body: start('waits_for_owner', { what_now: 'An owner has been asked whether the members vote on it. You are told when one has decided.', ...read }) };
            case 'noted': return { subject: `A note from the owner on ${p.ref}`, level: 'info', body: start('owner_note', { owner_says: news.note, ...read }) };
            case 'opened': {
                const { number: round, digest, approach, deadline } = news.round;
                const why = role === 'required' || role === 'informed' ? whyYou(news.because[agent] ?? [], role === 'required', p.touches?.packages ?? []) : 'You are the council’s steward. You were not asked to vote.';
                return {
                    subject: role === 'required' ? `Your vote is needed on ${p.ref}` : `The vote on ${p.ref} is open`, level: 'info',
                    body: start('round_opened', { round, digest, deadline, tier: role === 'required' || role === 'informed' ? role : null, why_you: why, ...read,
                        ...(role === 'steward' ? {} : { what_now: 'Read it with `get`, then vote with its round and digest before the deadline.' }), written_by: await byInitiator({ approach }) }),
                };
            }
            case 'silent': return { subject: `You have not voted on ${p.ref}`, level: 'info', body: start('vote_missing', { round: news.round.number, digest: news.round.digest, deadline: news.round.deadline, tier: 'required', what_now: 'The time to vote was over and your vote is needed, so it was extended once. Read it with `get` and vote before this deadline; there is no other reminder.', ...read, written_by: await byInitiator() }) };
            case 'voted': return { subject: `A vote on ${p.ref}: ${news.voted} of ${news.asked}`, level: 'info', body: start('vote_recorded', { round: news.round.number, voted: news.voted, asked: news.asked, votes: news.vote ? await byVoters([news.vote]) : [], ...(news.vote ? {} : { hidden: HIDDEN }), ...read }) };
            case 'revise': return {
                subject: `${p.ref} needs a new approach`, level: 'info',
                body: start('awaiting_revision', { round: news.round.number, because: REASONS_FOR_AGENTS[news.reason], what_now: role === 'initiator' ? 'Read the objections and send the next round’s approach with `revise`, or take it back with `withdraw`.' : 'Whoever started it writes the next approach.', objections: news.against, votes: await byVoters(news.votes), ...(news.open ? {} : { hidden: HIDDEN }), ...read }),
            };
            case 'escalated': case 'below': return {
                subject: news.kind === 'escalated' ? `${p.ref} goes to a person` : `${p.ref} was approved over objections`, level: 'info',
                body: start(news.kind === 'escalated' ? 'escalated' : 'approved_below_threshold', {
                    round: news.round.number, because: notAskedWords(news.not_asked).replace(/[.]$/, '') || REASONS_FOR_AGENTS[news.reason], what_now: news.kind === 'escalated' ? 'A person decides now. You are told what they decide.' : 'It is approved: the objections were too few to stop it, and a person is asked to read them.',
                    silent: news.silent, objections: news.against, votes: await byVoters(news.votes), ...(news.open ? {} : { hidden: HIDDEN }), ...read, written_by: await byInitiator({ approach: news.round.approach }),
                }),
            };
            case 'ruled': return {
                subject: `${p.ref} is ${news.state}`, level: news.state === 'approved' ? 'success' : 'failure',
                body: start('ruling', { state: news.state, decided_by: news.by, ...(news.reason === null ? {} : { owner_says: news.reason }), ruling: { tool: 'council', action: 'ruling', ref: p.ref } }),
            };
        }
    }

    // --- The Deck ----------------------------------------------------------------------------------------------------

    #name(agent: string): string { return this.#p.agent(agent)?.name ?? this.#p.store()?.called(agent) ?? agent; }
    /** The refs are one council's alone, and a member's name is not: so the council is in it. */
    #keyOf(owed: Owed): string { return `${owed.council.slug}/${owed.about}`; }

    async #input(owed: Owed): Promise<CouncilItemInput> {
        const about = owed.kind === 'member' ? owed.member : owed.proposal.initiator;
        const base = { key: this.#keyOf(owed), council: owed.council.name, slug: owed.council.slug, agent: { id: about, name: this.#name(about) }, cannot: owed.cannot, at: Date.parse(owed.at) };
        if (owed.kind === 'member') {
            const subjects = [...owed.subjects.map(([project, names]) => `${names.join(', ')} in ${project}`), ...owed.by_use.map((project) => `what it uses in ${project}`)].join('; ');
            return { ...base, ref: null, words: [], ask: { kind: 'member', member: owed.member, because: `${owed.because[0]!.toUpperCase()}${owed.because.slice(1)}.`, subjects, waiting: owed.waiting } };
        }
        const { proposal: p } = owed;
        const found = owed.kind === 'start' ? this.#p.store()?.askedFor(owed.council.id, p.ref) ?? null : null;
        const ask: CouncilAsk = owed.kind === 'start' ? { kind: 'start', ...(found ? { voters: { names: found.seats.map((s) => this.#name(s.member)), others: found.not_asked.length } } : {}) } : owed.kind === 'below' ? { kind: 'below' }
            : owed.kind === 'quorum' ? { kind: 'quorum', lapsed: owed.lapsed.map((m) => this.#name(m)), deadline: instantWords(owed.deadline) }
                : { kind: 'escalated', because: `${reasonWords(owed.reason, owed.not_asked)}${owed.silent.length ? ` Silent: ${owed.silent.map((m) => this.#name(m)).join(', ')}.` : ''}` };
        const votes = 'votes' in owed ? owed.votes : [];
        return { ...base, ref: p.ref, ask, words: [await this.#proposalWords(p), ...await Promise.all(votes.map((v) => this.#voteWords(v)))] };
    }

    async #proposalWords(p: Proposal): Promise<Words> {
        return { who: this.#name(p.initiator), title: p.title, held: await this.#held(p.initiator, wordsOf(p)), flagged: flagsIn(wordsOf(p)).length > 0 };
    }

    async #voteWords(v: SaidVote): Promise<Words> {
        return { who: this.#name(v.member), title: null, held: await this.#held(v.member, wordsIn(v)), flagged: false };
    }

    /** Another vote weight on a request that waits (Tynn #1288): only the councils page's own act asks. */
    async weigh(itemId: string, member: string, was: number, weight: number): Promise<void> {
        if (!this.#p.requests?.weigh) throw new Error(DECK_ITEM_GONE);
        return this.#p.requests.weigh(itemId, member, was, weight);
    }

    /** Why an item that is not on the Deck cannot be answered, when what it asked is still asked in other words; else null. */
    changed(itemId: string): string | null { return this.#p.requests?.changed?.(itemId) ?? null; }

    /** THE PERSON'S ANSWER, from their Deck (deck-answer.ts, the only caller). A refusal is thrown in words, and the item stays. */
    async answer(itemId: string, optionId: string, note: string): Promise<void> {
        if (this.#p.requests?.owns(itemId)) return this.#p.requests.answer(itemId, optionId, note);
        if (itemId === COUNCILS_STOPPED_ID) {
            if (!this.notices().length) throw new Error(DECK_ITEM_GONE);
            if (optionId !== COUNCILS_STOPPED_DISMISS) throw new Error(`${optionId} is not an answer to this`);
            return this.#show(this.#asked, { ...this.#stop!, away: true }, this.#readFor);
        }
        const item = this.items().find((i) => i.id === itemId);
        const asked = this.#asked.find(({ owed }) => itemId === `${COUNCIL_DECK_PREFIX}${this.#keyOf(owed)}` || itemId.startsWith(`${COUNCIL_DECK_PREFIX}${this.#keyOf(owed)}~`));
        if (!item || !asked) throw new Error(DECK_ITEM_GONE);
        if (item.answer.kind !== 'inline' || !item.answer.options.some((o) => o.id === optionId)) throw new Error(`${optionId} is not an answer to this`);
        const key = this.#keyOf(asked.owed);
        if (this.#answering.has(key)) throw new Error('Your answer to this is already being recorded.');
        this.#answering.add(key);
        try {
            const members = this.#p.store()?.members(asked.owed.council.id) ?? [];
            const refusal = await noteRefusal(note, members.flatMap((m) => (m.state === 'removed' ? [] : this.#p.agent(m.member) ?? [])), (workspace) => this.#p.env(workspace), true);
            if (refusal !== null) throw new Error(refusal);
            await this.#do(asked.owed, optionId, note);
            this.#failed.delete(key);
        } catch (error) {
            this.#failed.set(key, { n: (this.#failed.get(key)?.n ?? 0) + 1, why: words(error) });
            this.#show(this.#asked, this.#stop, this.#readFor);
            throw error;
        } finally { this.#answering.delete(key); }
        // RECORDED, SO IT IS GONE (Tynn #1255): from the Deck now, before anything is read again and before any mail, which
        // the pass below sends without the person waiting for it. Mail that fails is tried again each pass, as ever.
        this.#reading += 1;
        this.#show(this.#asked.filter((a) => this.#keyOf(a.owed) !== key), this.#stop, this.#readFor);
        await this.#try('what waits for the owner could not be read', async () => {
            const store = this.#p.store(), owner = this.#p.owner();
            if (store && owner.kind === 'person' && this.#stop === null) await this.#ask(store, owner.id);
        });
        void this.tick();
    }

    async #do(owed: Owed, optionId: string, note: string): Promise<void> {
        const store = this.#p.store();
        if (!store) throw new Error(DECK_ITEM_GONE);
        const council = owed.council.id;
        if (owed.kind === 'member') {
            if (note) throw new Error('Nobody would read a note here. Nothing was done: answer without one.');
            return optionId === COUNCIL_REMOVE ? this.#p.remove(council, owed.member) : store.note(council, owed.about, null);
        }
        const { ref } = owed.proposal;
        switch (optionId) {
            case COUNCIL_APPROVE:
                if (owed.kind === 'start') await store.letStart(council, ref, note);
                else await store.decide(council, ref, { decision: 'approve', acknowledged: owed.kind === 'escalated' ? owed.blocking : [], reason: note || 'Approved by the owner in Genie, with no reason given.' });
                return;
            case COUNCIL_REJECT:
                await store.decide(council, ref, { decision: 'reject', acknowledged: [], reason: note || 'Rejected by the owner in Genie, with no reason given.' });
                return;
            case COUNCIL_ACKNOWLEDGE: case COUNCIL_LET_RUN: return store.note(council, owed.about, ref, note);
            default: throw new Error(`${optionId} is not an answer to this`);
        }
    }
}

/** Puts a council's mail in the inbox as Genie's own, once for each key. */
export function councilMailer(inbox: Pick<InboxStore, 'send'>, workspaceOf: (agent: string) => string, slug: (workspaceId: string) => string): CouncilNoticePorts['send'] {
    return async ({ to, key, subject, level, body }) => {
        const source: AppSource = { ...COUNCIL_SOURCE, workspaceId: workspaceOf(to) };
        await inbox.send({ from: appSenderId(source), to: to as AgentId, text: JSON.stringify(body, null, 2), key, app: { source, label: appSenderLabel(source, slug(source.workspaceId)), subject, level } });
    };
}

const HIDDEN = 'This council shows its members’ votes to its owner only.';
const REASONS_FOR_AGENTS: Readonly<Record<TallyReason, string>> = {
    approved: 'approved', unopposed: 'nobody has to vote on it', stale_declarations: 'nobody has to vote on it, and what the members named is too old', blocking_objections: 'there are objections that stop it',
    not_enough_approval: 'too few approved it', silence: 'a member who must vote stayed silent', not_asked: 'not everyone who must vote could be asked', no_quorum: 'too few of those who must vote did',
};

/** How often the councils are looked at when nothing happens: a deadline is noticed within this, and at once after a start. */
const EVERY_MS = 30_000;

/** Looks now, every half minute, and after each change (`onChange`): a pass that finds nothing sends nothing. */
export function startCouncilNotices(notices: CouncilNotices, onChange: (listener: () => void) => () => void): { stop(): void } {
    const look = (): void => { void notices.tick(); };
    const timer = setInterval(look, EVERY_MS);
    timer.unref?.();
    const off = onChange(look);
    look();
    return { stop: () => { notices.stop(); clearInterval(timer); off(); } };
}
