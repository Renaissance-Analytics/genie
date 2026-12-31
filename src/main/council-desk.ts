import { CouncilError, generateKey, keyIdOf, publicKeyOf, type Ballot, type Charter, type Impact, type Proposal, type Ruling, type Verdict, type Workflow } from '../core/council/index.js';
import type { CouncilChangeInput } from '../core/council-change.js';
import type { CouncilAskInput } from '../core/council-request.js';
import { instructionShaped } from '../core/instruction-shape.js';
import { secretIn, type EnvValues } from '../core/secret-scan.js';
import type { AskedFor, Council, CouncilStore, Member, MembersChange, NewMember, NewProposal, PutTo, RoundView, Vote } from './council-store.js';
import { notReadBack, type Keychain, type SecretName } from './keychain.js';
import type { OwnerProof } from './owner-proof.js';

/**
 * WHO MAY DO WHAT IN A COUNCIL (Tynn #865, spec #499 §4.2 to 4.4): the one caller of council-store.ts that acts for agents.
 * The store believes who it is told is acting; here that is always `Me`, the session the host says is calling.
 *
 * A MEMBER'S BALLOT KEY is made here at its admission and kept in the OS keychain, one for each member, under the id of
 * its public half (`council/ballot/<key id>`). The admission the workstation signs binds that public half to the member.
 * The agent never has the key: its vote is signed inside the host. An entry named by the key itself is never written over
 * by another admission.
 *
 * EVERY TEXT IS SCANNED FOR SECRETS before anything is stored, against the author's own workspace env too. A hit refuses the
 * whole write and says which rule it was. An env that cannot be read refuses it as well.
 *
 * NOTHING HERE GIVES OUT A NONCE: what is read is made field by field.
 */

/** The member that is calling: from the host's session, never from what the agent sent. */
export interface Me { readonly agent: string; readonly workspaceId: string }

export interface DeskPorts {
    /** This host's store; null while there is no council here. */
    store(): CouncilStore | null;
    readonly keychain: Pick<Keychain, 'get' | 'set' | 'delete'>;
    /** Every variable of a workspace's env. Rejects when it cannot be read. */
    env(workspaceId: string): Promise<EnvValues>;
    /** Whom an open round did not reach (council-notices.ts), looked at before a round whose time is up is closed. */
    look?(council: string, ref: string): Promise<void>;
}

export type Flagged = { readonly in: 'proposal' | 'ballot'; readonly ballot_id?: number; readonly member: string; readonly field: string };
export type ProposalInput = Omit<NewProposal, 'initiator'>;

export interface Waiting {
    readonly council: string; readonly proposal: Proposal; readonly to_do: 'vote' | 'revise'; readonly tier: 'required' | 'informed' | null; readonly round: RoundView | null;
}
export interface SeenBallot extends Omit<Ballot, 'nonce' | 'schema' | 'proposal' | 'round' | 'digest'> { readonly ballot_id: number; readonly member: string }
export interface SeenProposal {
    readonly council: string; readonly proposal: Proposal; readonly round: RoundView | null;
    readonly tier: 'required' | 'informed' | null; readonly voted: Verdict | null;
    readonly ballots: readonly SeenBallot[]; readonly counts: Readonly<Record<Verdict, number>>; readonly asked_for: AskedFor | null;
}
export interface SeenCouncil { readonly council: Council; readonly charter: Charter; readonly members: readonly Member[]; readonly workflows: readonly Workflow[] }

/** `ruling` is null when what was given is not one Genie signed: it is then nobody's word. */
export interface CheckedRuling { readonly ruling: Ruling | null; readonly fault: string | null; readonly stands: boolean | null }

/** What the `council` tool is given, and all of it: nothing an owner does is here. */
export interface CouncilsForAgents {
    list(me: Me): Promise<{ readonly councils: readonly Council[]; readonly waiting: readonly Waiting[] }>;
    get(me: Me, what: { readonly council: string } | { readonly ref: string }): Promise<SeenCouncil | SeenProposal>;
    propose(me: Me, council: string | undefined, input: ProposalInput): Promise<Proposal & PutTo>;
    vote(me: Me, ref: string, vote: Vote): Promise<{ readonly ballot_id: number; readonly proposal: Proposal } & PutTo>;
    revise(me: Me, ref: string, approach: string): Promise<Proposal & PutTo>;
    withdraw(me: Me, ref: string): Promise<Proposal>;
    /** The last ruling on a proposal, or one the agent was given: `stands` says whether it is still the last. */
    ruling(me: Me, what: string | { readonly record: unknown }): Promise<CheckedRuling>;
    /** Asks the person for a new council. It makes nothing: a person approves it, or not. */
    request(me: Me, input: CouncilAskInput): Promise<{ readonly name: string }>;
    /** Asks the person to change who is in a council of mine, and with what say (Tynn #1394). It changes nothing: a person approves it, or not. */
    request_change(me: Me, input: CouncilChangeInput): Promise<{ readonly name: string }>;
}

const NO_KEEP = 'This computer’s keychain did not keep the member’s ballot key, so';
const ballotKey = (publicKey: string): SecretName => `council/ballot/${keyIdOf(publicKey)}`;

/** The fields of what somebody wrote that read like instructions, by where they are. */
export function flagsIn(value: unknown, at = ''): string[] {
    if (typeof value === 'string') return instructionShaped(value) ? [at] : [];
    if (Array.isArray(value)) return value.flatMap((item, i) => flagsIn(item, `${at}[${i}]`));
    return typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([key, item]) => flagsIn(item, at ? `${at}.${key}` : key)) : [];
}
/** What a proposal's initiator wrote, and what a ballot's member wrote. */
export const wordsOf = ({ title, summary, approach, subjects, touches, pros, cons, evidence, links, kind_data }: Proposal) => ({ title, summary, approach, subjects, ...(touches ? { touches } : {}), pros, cons, evidence, links, kind_data });
export const wordsIn = ({ impacts, alternative, reason }: { impacts?: readonly Impact[]; alternative?: string | null; reason?: string | null }) => ({ impacts: impacts ?? [], alternative: alternative ?? null, reason: reason ?? null });

/** Why what an agent of `workspace` wrote is shown to nobody, or null: its workspace may hold a secret now that it did not when this was stored. */
export async function heldBack(workspace: string | null, said: unknown, env: DeskPorts['env']): Promise<string | null> {
    let values: EnvValues = [];
    try {
        if (workspace !== null) values = await env(workspace);
    } catch { return 'its workspace’s env could not be read, so Genie cannot tell whether this holds a secret'; }
    const rule = secretIn(said, values);
    return rule === null ? null : `it holds what looks like ${rule.replace('in your workspace’s', 'in its workspace’s')}`;
}

export class CouncilDesk implements Omit<CouncilsForAgents, 'request' | 'request_change'> {
    readonly #p: DeskPorts;
    constructor(ports: DeskPorts) { this.#p = ports; }

    // --- The owner's side --------------------------------------------------------------------------------------------

    /** A new member's ballot key, kept in the keychain: its public half. `so`: what did not happen when it is not kept. */
    async #newKey(so = 'it was not admitted'): Promise<string> {
        const key = generateKey();
        const name = ballotKey(key.public_key);
        const kept = await this.#p.keychain.set(name, key.secret_key);
        const why = kept.ok ? notReadBack(await this.#p.keychain.get(name), key.secret_key) : kept.reason;
        if (why === null) return key.public_key;
        // It may show up later: nobody votes with it.
        await this.#p.keychain.delete(name);
        throw new CouncilError(`${NO_KEEP} ${so}: ${why.replace(/[.]$/, '')}. Press the same button again.`);
    }
    /** A ballot key for each member of a council that is still to be made: all of them, or none and it throws (Tynn #1446). */
    async keysFor(count: number): Promise<string[]> {
        const made: string[] = [];
        try {
            while (made.length < count) made.push(await this.#newKey('nothing was made'));
            return made;
        } catch (error) {
            await this.dropKeys(made);
            throw error;
        }
    }
    /** Keys of a council that was not made. */
    async dropKeys(publicKeys: readonly string[]): Promise<void> {
        for (const key of publicKeys) await this.#p.keychain.delete(ballotKey(key));
    }
    /**
     * Deletes those of these keys that no member votes with. Asked of the council itself, not of how the write ended: it can
     * be kept although something after it failed. When that cannot be read they all stay: a key nobody uses harms nothing.
     */
    async #dropUnused(store: CouncilStore, council: string, publicKeys: readonly string[]): Promise<void> {
        let used: Set<string | null>;
        try { used = new Set(store.members(council).filter((m) => m.state !== 'removed').map((m) => m.admission.ballot_key)); } catch { return; }
        for (const key of publicKeys) if (!used.has(key)) await this.#p.keychain.delete(ballotKey(key));
    }
    /** The public half of a member's key; null for one that has none. */
    #keyOf(store: CouncilStore, council: string, member: string): string | null {
        return store.members(council).find((m) => m.member === member && m.state !== 'removed')?.admission.ballot_key ?? null;
    }

    /** Admits an agent, with a ballot key of its own: made now, or one of `keysFor`. */
    async admit(council: string, member: Omit<NewMember, 'ballot_key'>, made?: string, asked?: Parameters<CouncilStore['admit']>[2], proof?: OwnerProof): Promise<Member> {
        const store = this.#store(), key = made ?? await this.#newKey();
        try {
            return await store.admit(council, { ...member, ballot_key: key }, asked, proof);
        } finally {
            await this.#dropUnused(store, council, [key]);
        }
    }

    async remove(council: string, member: string, proof?: OwnerProof): Promise<void> {
        const store = this.#store(), publicKey = this.#keyOf(store, council, member);
        await store.removeMember(council, member, proof);
        if (publicKey !== null) await this.#p.keychain.delete(ballotKey(publicKey));
    }

    /** What a member asked for and the person approved (Tynn #1394): all of it at once, or none. `still`: whether the council is as it was shown. */
    async change(council: string, change: MembersChange, still: () => boolean): Promise<void> {
        const store = this.#store(), made: string[] = [];
        const left = change.remove.map((member) => this.#keyOf(store, council, member)).filter((key) => key !== null);
        try {
            const add: MembersChange['add'][number][] = [];
            for (const member of change.add) {
                const key = await this.#newKey();
                made.push(key);
                add.push({ ...member, ballot_key: key });
            }
            await store.changeMembers(council, { ...change, add }, still);
        } finally {
            await this.#dropUnused(store, council, [...made, ...left]);
        }
    }

    /** For the owner: what in a proposal and its last round's ballots reads like instructions to an agent. */
    async flagged(council: string, ref: string): Promise<readonly Flagged[]> {
        const store = this.#store();
        const proposal = store.proposal(council, ref);
        const owner = store.charter(council)?.owners[0];
        if (!proposal || owner === undefined) return [];
        return [
            ...flagsIn(wordsOf(proposal)).map((field): Flagged => ({ in: 'proposal', member: proposal.initiator, field })),
            ...store.ballotsFor(council, ref, owner).ballots.flatMap((b) => flagsIn(wordsIn(b.signed.ballot)).map((field): Flagged => ({ in: 'ballot', ballot_id: b.ballot_id, member: b.member, field }))),
        ];
    }

    // --- An agent's side ---------------------------------------------------------------------------------------------

    async list(me: Me) {
        const store = this.#p.store();
        const councils = store?.councils().filter((c) => store.isMember(c.id, me.agent)) ?? [];
        const waiting: Waiting[] = [];
        for (const { id } of councils) {
            for (const { ref } of store!.proposals(id)) {
                const proposal = await this.#settled(store!, id, ref);
                const round = store!.round(id, ref);
                if (proposal.state === 'awaiting_revision' && proposal.initiator === me.agent) waiting.push({ council: id, proposal, to_do: 'revise', tier: null, round });
                const seen = proposal.state === 'round_open' ? this.#mine(store!, id, ref, me) : null;
                if (seen?.tier && seen.voted === null) waiting.push({ council: id, proposal, to_do: 'vote', tier: seen.tier, round });
            }
        }
        return { councils, waiting };
    }

    async get(me: Me, what: { readonly council: string } | { readonly ref: string }): Promise<SeenCouncil | SeenProposal> {
        if ('council' in what) {
            const { store, council } = this.#council(me, what.council);
            return { council, charter: store.charter(council.id)!, members: store.members(council.id).filter((m) => m.state !== 'removed'), workflows: store.workflows(council.id) };
        }
        const { store, council, ref } = this.#find(me, what.ref);
        const proposal = await this.#settled(store, council, ref);
        const { ballots, counts } = store.ballotsFor(council, ref, me.agent);
        return {
            council, proposal, round: store.round(council, ref), ...this.#mine(store, council, ref, me), counts, asked_for: store.askedFor(council, ref),
            ballots: ballots.filter((b) => b.verified).map(({ ballot_id, member, signed: { ballot } }) => ({ ballot_id, member, verdict: ballot.verdict, ...wordsIn(ballot) })),
        };
    }

    async propose(me: Me, council: string | undefined, input: ProposalInput): Promise<Proposal & PutTo> {
        const id = council ?? this.#only(me, input);
        const { store } = this.#council(me, id);
        await this.#clean(me, input);
        const proposal = await store.initiate(id, { ...input, initiator: me.agent });
        return { ...proposal, ...store.putTo(id, proposal.ref) };
    }

    async vote(me: Me, ref: string, vote: Vote) {
        const { store, council } = this.#find(me, ref);
        await this.#clean(me, vote);
        await this.#settled(store, council, ref);
        const secret_key = await this.#key(store, council, me);
        // Read while the round is open: this vote may close it.
        const put = store.putTo(council, ref);
        const { ballot_id } = await store.vote({ council, ref, member: me.agent, secret_key, vote });
        return { ballot_id, proposal: await this.#settled(store, council, ref), ...put };
    }

    async revise(me: Me, ref: string, approach: string): Promise<Proposal & PutTo> {
        const { store, council } = this.#find(me, ref);
        await this.#clean(me, approach);
        await this.#settled(store, council, ref);
        return { ...(await store.revise(council, ref, me.agent, approach)), ...store.putTo(council, ref) };
    }

    async withdraw(me: Me, ref: string): Promise<Proposal> {
        const { store, council } = this.#find(me, ref);
        await this.#settled(store, council, ref);
        return store.withdraw(council, ref, me.agent);
    }

    async ruling(me: Me, what: string | { readonly record: unknown }): Promise<CheckedRuling> {
        if (typeof what !== 'string') return this.#store().check(what.record);
        const ref = what, { store, council } = this.#find(me, ref);
        const { state } = await this.#settled(store, council, ref);
        const found = await store.ruling(council, ref);
        if (!found) throw new CouncilError(`${ref} is ${state}, so there is no ruling on it`);
        return { ...found, stands: true };
    }

    // -----------------------------------------------------------------------------------------------------------------

    #store(): CouncilStore {
        const store = this.#p.store();
        if (!store) throw new CouncilError('There is no council on this workstation');
        return store;
    }

    #council(me: Me, id: string): { store: CouncilStore; council: Council } {
        const store = this.#p.store();
        const council = store?.council(id);
        if (!store || !council || !store.isMember(id, me.agent)) throw new CouncilError(`You are not a member of a council ${id} here`);
        return { store, council };
    }

    /** The council a proposal belongs to, for its members. The same words when there is none: a ref tells an outsider nothing. */
    #find(me: Me, ref: string): { store: CouncilStore; council: string; ref: string } {
        const store = this.#p.store();
        const council = store?.councils().find((c) => store.proposal(c.id, ref) !== null && store.isMember(c.id, me.agent));
        if (!store || !council) throw new CouncilError(`There is no proposal ${ref} in a council you are a member of`);
        return { store, council: council.id, ref };
    }

    /** The one council of mine that takes this project and kind. */
    #only(me: Me, { project, kind }: ProposalInput): string {
        const store = this.#p.store();
        const mine = store?.councils().filter((c) => store.isMember(c.id, me.agent) && store.workflow(c.id, project, kind) !== null) ?? [];
        if (mine.length !== 1) throw new CouncilError(mine.length ? 'More than one of your councils takes this: say which with `council`' : `No council you are a member of takes ${kind} for ${project}`);
        return mine[0]!.id;
    }

    /** The proposal as it stands now: a round whose time is up is closed by whoever looks first. */
    async #settled(store: CouncilStore, council: string, ref: string): Promise<Proposal> {
        if (store.proposal(council, ref)!.state === 'round_open') {
            await this.#p.look?.(council, ref);
            if (store.proposal(council, ref)!.state === 'round_open') await store.settle(council, ref);
        }
        return store.proposal(council, ref)!;
    }

    /** This member's own part in the last round. */
    #mine(store: CouncilStore, council: string, ref: string, me: Me): { tier: 'required' | 'informed' | null; voted: Verdict | null } {
        const petition = store.petitionOf(council, ref, me.agent);
        const own = store.ballotsFor(council, ref, me.agent).ballots.filter((b) => b.member === me.agent && b.verified && b.signed.ballot.nonce === petition?.nonce);
        return { tier: petition?.tier ?? null, voted: own.at(-1)?.signed.ballot.verdict ?? null };
    }

    async #clean(me: Me, value: unknown): Promise<void> {
        let env: EnvValues;
        try {
            env = await this.#p.env(me.workspaceId);
        } catch {
            // Not its message: that can hold what was being read.
            throw new CouncilError('Your workspace’s env could not be read, so Genie cannot tell whether this holds a secret. Nothing was stored');
        }
        const rule = secretIn(value, env);
        if (rule !== null) throw new CouncilError(`This holds what looks like ${rule}. Nothing was stored: take it out and send it again`);
    }

    async #key(store: CouncilStore, council: string, me: Me): Promise<string> {
        const publicKey = store.members(council).find((m) => m.member === me.agent && m.state !== 'removed')?.admission.ballot_key ?? null;
        const read = publicKey === null ? null : await this.#p.keychain.get(ballotKey(publicKey));
        if (read?.kind === 'unavailable') throw new CouncilError('This computer’s keychain did not answer, so your vote cannot be signed now. Nothing was recorded');
        if (read?.kind !== 'value' || publicKeyOf(read.value) !== publicKey) throw new CouncilError('Your ballot key is not in this computer’s keychain, so you cannot vote: the council’s owner has to remove your agent and admit it again');
        return read.value;
    }
}
