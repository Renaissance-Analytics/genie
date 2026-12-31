import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
    COST_RULES, CouncilError, approachDigest, canonicalize, digest, keyIdOf, quorumWeight, recordDigest, signRecord, signText, tally, validateRecord, verifyRecord, verifyText, workflowRecord,
    type Asks, type Ballot, type Charter, type Impact, type Proposal, type RoundResult, type Ruling, type SignedBallot, type SilencePolicy, type TallyInput, type TallyReason, type TallyResult, type Verdict, type Workflow,
} from '../core/council/index.js';
import { CouncilLog, RecordedRefusal, type CouncilEvent, type LogCheck, type LogTables, type LogWrite } from './council-log.js';
import type { MailRole } from '../core/council-mail.js';
import type { Unasked } from '../core/council-unasked.js';
import { whoUses, type Reading, type Why } from '../core/council-uses.js';
import type { Keychain } from './keychain.js';
import { NO_OWNER_CHECK, type OwnerAct, type OwnerProof, type OwnerProofs } from './owner-proof.js';

/**
 * THIS WORKSTATION'S COUNCILS (Tynn #864, spec #499 revision 5): councils, their charters and workflows, members,
 * proposals, rounds and ballots, in SQLite. Every change is an event of the signed log (council-log.ts); the tables are
 * what the events come to, and nothing writes a table but `apply`.
 *
 * A MEMBER is an agent registered here whose owner is the person signed in to Genie. The link is its admission, signed by
 * the workstation's council key. It is asked again at each vote and whenever the registry or the sign-in changes
 * (`recheck`): one that no longer holds suspends the member at once, and its earlier votes stay. While Genie cannot tell
 * who is signed in, nobody votes and nobody is recorded as lapsed.
 *
 * A PETITION'S NONCE IS ITS MEMBER'S ALONE. A ruling publishes each ballot's signature, and anyone with the member's
 * public key can try likely ballots against it; the 64 random bits of the nonce inside each ballot are what stops them.
 * So a nonce leaves this file only through `petitionOf` for its member, and in a ballot its reader may see.
 *
 * IT TRUSTS ITS CALLER to say who is acting. council-desk.ts is that caller for agents: it takes the member from the
 * session that called, holds the ballot keys and scans for secrets.
 *
 * A BALLOT IS BELIEVED ONLY BY ITS ADMISSION. That a row says `verified` is not enough to count it: each tally, and each
 * check of a ruling, asks again whether the ballot is this council's and this member's, signed by a key an admission this
 * workstation signed binds to them. Each admission is kept, so a ballot outlives the key's member.
 *
 * WHAT IS TOLD (Tynn #866) is read from the log, event by event (`newsAfter`), and what an owner has to decide from how
 * things stand (`owed`). Sending either is council-notices.ts.
 *
 * AN OWNER MAY APPROVE ALONE what was not put to a vote yet (Tynn #869), and only with a proof of who they are
 * (owner-proof.ts), whatever the charter asks: no member had a say, so the ruling is all there is to show for it.
 *
 * WHAT ELSE THE CHARTER ASKS A SECOND CHECK FOR (Tynn #1193): deciding over a vote, taking an approval back, the rules, the
 * members. `toCheck` says what the person has to confirm, from how things stand; the same is worked out again inside the
 * write, which uses the proof up, so what changed in between is refused. Without a proof each is refused, whoever calls.
 * Switching the check itself on or off always needs one: it is never on where its owner could not pass it.
 *
 * Not here: an owner's own ballot.
 */

export type CouncilOwner = { readonly kind: 'person'; readonly id: string } | { readonly kind: 'none' } | { readonly kind: 'unknown' };

export interface CouncilPorts {
    readonly file: string;
    readonly keychain: Pick<Keychain, 'get' | 'set'>;
    /** Whether Genie has this agent; null while it cannot tell (its entry cannot be read), which proves nothing either way. */
    registered(agent: string): boolean | null;
    /** The person signed in to Genie, whose agents these are. */
    owner(): CouncilOwner;
    now?(): number;
    /** Where a proof of who the owner is, is used up. Without it nobody approves alone. */
    readonly proofs?: Pick<OwnerProofs, 'spend'>;
    log?(line: string): void;
    /** What the workspaces of these agents make and use (council-uses-host.ts, Tynn #1442). Without it Genie cannot tell of anyone. */
    uses?(agents: readonly string[]): Promise<ReadonlyMap<string, Reading>>;
    /** Told after every change that is kept. */
    changed?(): void;
}

export type NewCharter = Omit<Charter, 'schema' | 'protocol' | 'council' | 'version' | 'key_id' | 'signature'>;
export type NewWorkflow = Omit<Workflow, 'schema' | 'version' | 'key_id' | 'signature'>;
export type NewProposal = Omit<Proposal, 'schema' | 'must_understand' | 'ref' | 'council' | 'state' | 'round' | 'flags'>;
/** What a member names, per project. */
export type Subjects = Readonly<Record<string, readonly string[]>>;

export interface Council {
    readonly id: string;
    /** What its proposals' refs start with. */
    readonly slug: string;
    readonly name: string;
    readonly domain: string;
    readonly scope: 'local';
    readonly owner: string;
    readonly steward: string | null;
    readonly subjects: readonly string[];
    readonly charter_version: number;
    readonly created_at: string;
}

/** The workstation's word that this agent is this person's, and which key its ballots are signed with. */
export interface Admission {
    readonly schema: 'genie/council-admission.v1';
    readonly council: string;
    readonly member: string;
    readonly owner: string;
    /** The public half; null until the member has one, and until then it cannot vote. */
    readonly ballot_key: string | null;
    readonly admitted_at: string;
    readonly key_id: string;
    readonly signature: string;
}

export interface Member {
    readonly member: string;
    readonly owner: string;
    /** null: the charter's default. */
    readonly weight: number | null;
    readonly silence_policy: SilencePolicy | null;
    /** What it depends on: a proposal that touches one of these asks for its vote. */
    readonly subjects: Subjects;
    /** What it only watches: it is asked, and nothing waits for it. */
    readonly watches: Subjects;
    /** When it last declared its subjects. */
    readonly declared_at: string | null;
    readonly state: 'active' | 'suspended' | 'removed';
    readonly admission: Admission;
}

export interface MemberSettings { readonly weight?: number; readonly silence_policy?: SilencePolicy; readonly subjects?: Subjects; readonly watches?: Subjects }
export interface NewMember extends MemberSettings { readonly agent: string; readonly ballot_key?: string }
/** `request`: which one asked for it; `by`: the member that did. */
export interface MembersChange {
    readonly request: string; readonly by: string;
    readonly add: readonly (NewMember & Asked)[]; readonly remove: readonly string[];
    readonly change: readonly ({ readonly member: string } & Pick<MemberSettings, 'weight' | 'subjects'> & Asked)[];
    /** Who must vote from now on, on every kind the council takes (Tynn #1442). */
    readonly asks?: Asks;
}
/** What the member that asked wrote of this one, beside what was approved (Tynn #1288). */
export interface Asked { readonly asked: Pick<MemberSettings, 'weight' | 'subjects'> }

/** What an owner wants to do, as far as a check of who they are has to cover it. */
export type OwnerAsk =
    | { readonly action: 'approve' | 'reject' | 'revoke'; readonly ref: string; readonly reason: string; readonly acknowledged: readonly number[] }
    | { readonly action: 'set_charter'; readonly rules: NewCharter; readonly was?: number }
    /** `join`: the members that get the council's subjects in this project with it. */
    | { readonly action: 'set_workflow'; readonly rules: NewWorkflow; readonly was?: number; readonly join?: readonly string[] }
    | { readonly action: 'add_member'; readonly member: Omit<NewMember, 'ballot_key'> }
    | { readonly action: 'update_member'; readonly member: string; readonly change: MemberSettings; readonly was?: number }
    | { readonly action: 'remove_member'; readonly member: string }
    | { readonly action: 'set_steward'; readonly member: string | null };

type Checked = ReturnType<OwnerProofs['spend']>;

export interface PetitionSeat {
    readonly council: string;
    readonly proposal: string;
    readonly round: number;
    readonly nonce: string;
    readonly digest: string;
    readonly deadline: string;
    readonly member: string;
    readonly tier: 'required' | 'informed';
}

export interface OpenedRound { readonly number: number; readonly digest: string; readonly closes_at: string }

export interface StoredBallot {
    readonly ballot_id: number;
    readonly member: string;
    readonly received_at: string;
    /** Whether the member's own key signed it. One that is not is kept and never counted. */
    readonly verified: boolean;
    readonly signed: SignedBallot;
}

const SCHEMA = `
    CREATE TABLE IF NOT EXISTS councils (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, domain TEXT NOT NULL, scope TEXT NOT NULL CHECK (scope = 'local'),
        owner TEXT NOT NULL, steward TEXT, subjects TEXT NOT NULL, charter_version INTEGER NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS charters (council TEXT NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL, PRIMARY KEY (council, version));
    CREATE TABLE IF NOT EXISTS workflows (council TEXT NOT NULL, project TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL, PRIMARY KEY (council, project, kind, version));
    CREATE TABLE IF NOT EXISTS members (council TEXT NOT NULL, member TEXT NOT NULL, owner TEXT NOT NULL, weight INTEGER, silence_policy TEXT, subjects TEXT NOT NULL, watches TEXT NOT NULL, declared_at TEXT,
        state TEXT NOT NULL CHECK (state IN ('active', 'suspended', 'removed')), admission TEXT NOT NULL, PRIMARY KEY (council, member));
    CREATE TABLE IF NOT EXISTS admissions (council TEXT NOT NULL, member TEXT NOT NULL, hash TEXT NOT NULL, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rulings (council TEXT NOT NULL, ref TEXT NOT NULL, record TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS noted (council TEXT NOT NULL, about TEXT NOT NULL, by TEXT NOT NULL, PRIMARY KEY (council, about));
    CREATE TABLE IF NOT EXISTS proposals (council TEXT NOT NULL, ref TEXT NOT NULL, project TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY (council, ref));
    CREATE TABLE IF NOT EXISTS rounds (council TEXT NOT NULL, ref TEXT NOT NULL, number INTEGER NOT NULL, digest TEXT NOT NULL, approach TEXT NOT NULL, opened_at TEXT NOT NULL, closes_at TEXT NOT NULL,
        extended_until TEXT, charter_version INTEGER NOT NULL, workflow_version INTEGER NOT NULL, result TEXT, PRIMARY KEY (council, ref, number));
    CREATE TABLE IF NOT EXISTS petitions (council TEXT NOT NULL, nonce TEXT NOT NULL, ref TEXT NOT NULL, round INTEGER NOT NULL, member TEXT NOT NULL, tier TEXT NOT NULL,
        weight INTEGER NOT NULL, silence_policy TEXT NOT NULL, PRIMARY KEY (council, nonce), UNIQUE (council, ref, round, member));
    -- WHAT AN OLDER GENIE DOES NOT KNOW IS IN TABLES OF ITS OWN (Tynn #1442): it makes the others again from the log and compares.
    CREATE TABLE IF NOT EXISTS workflows_second (council TEXT NOT NULL, project TEXT NOT NULL, kind TEXT NOT NULL, version INTEGER NOT NULL, record TEXT NOT NULL, PRIMARY KEY (council, project, kind, version));
    CREATE TABLE IF NOT EXISTS rounds_asked (council TEXT NOT NULL, ref TEXT NOT NULL, number INTEGER NOT NULL, moved_to TEXT, asked TEXT, PRIMARY KEY (council, ref, number));
    -- Beside the log and no part of it: whom an open round has not reached yet, or late. Made again from the inbox when it is lost.
    CREATE TABLE IF NOT EXISTS asking (council TEXT NOT NULL, ref TEXT NOT NULL, round INTEGER NOT NULL, member TEXT NOT NULL, because TEXT, at TEXT, until TEXT, PRIMARY KEY (council, ref, round, member));
    CREATE TABLE IF NOT EXISTS ballots (id INTEGER PRIMARY KEY, council TEXT NOT NULL, ref TEXT NOT NULL, round INTEGER NOT NULL, member TEXT NOT NULL, message_id TEXT NOT NULL, received_at TEXT NOT NULL,
        verified INTEGER NOT NULL, record TEXT NOT NULL, UNIQUE (council, message_id));
`;

interface RoundRow {
    readonly number: number; readonly digest: string; readonly approach: string; readonly opened_at: string; readonly closes_at: string; readonly extended_until: string | null;
    readonly charter_version: number; readonly workflow_version: number; readonly result: string | null;
    /** `closes_at` as it was opened with, and where that end was moved to, as it was signed. */
    readonly first_end: string; readonly moved_to: string | null;
}
/** What decided a round that did not reach everybody in time, signed with its end: `reason` where an older Genie is given one it has words for. */
interface AskedRecord {
    readonly reason?: TallyReason; readonly ask_by: string; readonly closes_at: string;
    readonly late: readonly { readonly member: string; readonly at: string; readonly until: string }[]; readonly not_asked: readonly { readonly member: string; readonly because: Unasked }[];
}
interface AskingRow { readonly member: string; readonly because: Unasked | null; readonly at: string | null; readonly until: string | null }
interface SeatRow { readonly nonce: string; readonly member: string; readonly tier: 'required' | 'informed'; readonly weight: number; readonly silence_policy: SilencePolicy }

/** One event, onto the tables. It reads nothing but the event and the tables, so a replay always comes to the same. */
function apply(db: DatabaseSync, event: CouncilEvent): void {
    const { type, council, at, body } = event;
    const b = body as Record<string, never>;
    const run = (sql: string, ...values: (string | number | null)[]): void => { db.prepare(sql).run(...values); };
    const json = (value: unknown): string => canonicalize(value);
    const proposal = (change: object): void => {
        const { record } = db.prepare('SELECT record FROM proposals WHERE council = ? AND ref = ?').get(council, b.ref!) as { record: string };
        const { round: _, ...rest } = JSON.parse(record) as Proposal;
        const next = { ...rest, ...change } as Proposal;
        run('UPDATE proposals SET state = ?, record = ? WHERE council = ? AND ref = ?', next.state, json(next), council, b.ref!);
    };
    switch (type) {
        case 'council.created':
            run('INSERT INTO councils VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 0, ?)', council, b.slug!, b.name!, b.domain!, 'local', b.owner!, json(b.subjects), at);
            break;
        case 'council.steward':
            run('UPDATE councils SET steward = ? WHERE id = ?', b.steward!, council);
            break;
        case 'charter.set': {
            const record = b.record! as Charter;
            run('INSERT INTO charters VALUES (?, ?, ?)', council, record.version, json(record));
            run('UPDATE councils SET charter_version = ? WHERE id = ?', record.version, council);
            break;
        }
        case 'workflow.set': {
            const record = b.record! as Workflow;
            run('INSERT INTO workflows VALUES (?, ?, ?, ?, ?)', council, record.project, record.kind, record.version, json(record));
            if (b.second) run('INSERT INTO workflows_second VALUES (?, ?, ?, ?, ?)', council, record.project, record.kind, record.version, json(b.second));
            break;
        }
        case 'member.admitted': {
            const admission = b.admission! as Admission;
            run('INSERT OR REPLACE INTO members VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', council, admission.member, admission.owner, b.weight!, b.silence_policy!, json(b.subjects), json(b.watches), b.declared_at!, 'active', json(admission));
            run('INSERT INTO admissions VALUES (?, ?, ?, ?)', council, admission.member, digest(json(event)), json(admission));
            break;
        }
        case 'member.updated':
            run('UPDATE members SET weight = ?, silence_policy = ?, subjects = ?, watches = ?, declared_at = ? WHERE council = ? AND member = ?', b.weight!, b.silence_policy!, json(b.subjects), json(b.watches), b.declared_at!, council, b.member!);
            break;
        case 'member.suspended': case 'member.restored': case 'member.removed':
            run('UPDATE members SET state = ? WHERE council = ? AND member = ?', type === 'member.restored' ? 'active' : type.slice('member.'.length), council, b.member!);
            if (type === 'member.removed') run('UPDATE councils SET steward = NULL WHERE id = ? AND steward = ?', council, b.member!);
            break;
        case 'proposal.created': {
            const record = b.record! as Proposal;
            run('INSERT INTO proposals VALUES (?, ?, ?, ?, ?, ?)', council, record.ref, record.project, record.kind, record.state, json(record));
            break;
        }
        case 'proposal.awaiting_owner':
            proposal({ state: 'awaiting_owner' });
            break;
        case 'proposal.withdrawn':
            proposal({ state: 'withdrawn' });
            break;
        case 'ruling.recorded': {
            const record = b.record! as Ruling;
            run('INSERT INTO rulings VALUES (?, ?, ?)', council, record.proposal.ref, json(record));
            break;
        }
        case 'proposal.decided':
            proposal({ state: b.state });
            break;
        case 'owner.noted':
            run('INSERT OR REPLACE INTO noted VALUES (?, ?, ?)', council, b.about!, b.by!);
            break;
        case 'round.opened':
            run('INSERT INTO rounds VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)', council, b.ref!, b.number!, b.digest!, b.approach!, at, b.closes_at!, b.charter_version!, b.workflow_version!);
            for (const s of b.seats! as SeatRow[]) run('INSERT INTO petitions VALUES (?, ?, ?, ?, ?, ?, ?, ?)', council, s.nonce, b.ref!, b.number!, s.member, s.tier, s.weight, s.silence_policy);
            proposal({ state: 'round_open', round: b.number, approach: b.approach });
            break;
        case 'round.extended':
            run('UPDATE rounds SET extended_until = ? WHERE council = ? AND ref = ? AND number = ?', b.until!, council, b.ref!, b.number!);
            if (b.moved) run('INSERT INTO rounds_asked VALUES (?, ?, ?, ?, NULL) ON CONFLICT DO UPDATE SET moved_to = excluded.moved_to', council, b.ref!, b.number!, b.until!);
            break;
        case 'round.closed': {
            const result = b.result! as RoundResult;
            run('UPDATE rounds SET result = ? WHERE council = ? AND ref = ? AND number = ?', json(result), council, b.ref!, b.number!);
            if (b.asked) run('INSERT INTO rounds_asked VALUES (?, ?, ?, NULL, ?) ON CONFLICT DO UPDATE SET asked = excluded.asked', council, b.ref!, b.number!, json(b.asked));
            proposal({ state: result.state, flags: result.flags });
            break;
        }
        case 'ballot.recorded': {
            const signed = b.signed! as SignedBallot;
            run('INSERT INTO ballots VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', b.ballot_id!, council, b.ref!, b.round!, signed.member, b.message_id!, at, b.verified ? 1 : 0, json(signed));
            break;
        }
        default: throw new CouncilError(`this Genie does not know the council event ${type}`);
    }
}

const TABLES: LogTables = { schema: SCHEMA, names: ['councils', 'charters', 'workflows', 'members', 'proposals', 'rounds', 'petitions', 'ballots', 'admissions', 'rulings', 'noted', 'workflows_second', 'rounds_asked'], apply };

const HOUR = 3_600_000;
const BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulid(at: number): string {
    let value = (BigInt(at) << 80n) | BigInt(`0x${randomBytes(10).toString('hex')}`);
    let out = '';
    for (let i = 0; i < 26; i += 1) { out = BASE32[Number(value & 31n)]! + out; value >>= 5n; }
    return out;
}
const slugOf = (name: string): string => name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'council';
/** What the refs of a council by this name start with, before one that is taken gets a number. */
export function councilSlug(name: string): string {
    const slug = slugOf(name);
    // change-council's refs start so; one of ours must never pass for one of its.
    if (slug === 'cc' || slug.startsWith('cc-')) throw new CouncilError('A council’s name cannot start with “cc”: those refs are change-council’s');
    return slug;
}
const instant = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');

const FINAL: readonly string[] = ['approved', 'rejected', 'withdrawn', 'revoked'];
/** A ballot as its member gives it; the host adds the rest. */
export type Vote = Omit<Ballot, 'schema' | 'proposal' | 'nonce'>;
/** Who a proposal is put to: those who must vote, and those who are only asked. `packages`: what decided it, when that was who uses them. */
export interface PutTo { readonly must_vote: readonly string[]; readonly asked: readonly string[]; readonly packages?: readonly string[] }
/** One member's request: it waits, or it arrived. */
export type Found = { readonly member: string } & ({ readonly because: Unasked } | { readonly at: string });
interface Awaited { readonly member: string; readonly waits: Unasked | null; /** It was asked late, and its time is known. */ readonly late: boolean }
interface Put { readonly member: string; readonly tier: 'required' | 'informed'; readonly because?: readonly Why[] }
/** Whom the last round asked and why, and who was not asked. A round of before Tynn #1442 says neither. */
export interface AskedFor { readonly seats: readonly { readonly member: string; readonly because: readonly Why[] }[]; readonly not_asked: readonly string[] }
/** What the members' workspaces make and use, read before the write that asks them. */
interface Look { readonly because: ReadonlyMap<string, readonly Why[]>; readonly strange: readonly string[]; readonly blind: number; /** The packages its members make, by name. */ readonly made: readonly string[] }
export interface RoundView { readonly number: number; readonly digest: string; readonly deadline: string }
/** A proposal's last round for who may see all of it: each member asked, with the vote that counts. No nonce. */
export interface Standing {
    readonly seats: readonly { readonly member: string; readonly tier: 'required' | 'informed'; readonly weight: number; readonly vote: SaidVote | null; /** The request has not reached it, and why. */ readonly waits?: Unasked }[];
    /** The rules it was opened under; of now when it had no round. */
    readonly workflow: Workflow; readonly visibility: Charter['ballot_visibility'];
    readonly blocking: readonly number[]; readonly reason: TallyReason | null; readonly silent: readonly string[]; /** Why each member that could not be asked was not, when that decided it. */ readonly not_asked: readonly Unasked[];
}

/** An approval over the members needs a round that closed: its objections are what is acknowledged. */
const DECIDED_FROM: Readonly<Record<'approve' | 'reject' | 'revoke', readonly string[]>> = {
    approve: ['awaiting_revision', 'escalated'], reject: ['awaiting_owner', 'round_open', 'awaiting_revision', 'escalated'], revoke: ['approved'],
};
const LAST_RULING = 'SELECT record FROM rulings WHERE council = ? AND ref = ? ORDER BY rowid DESC LIMIT 1';
const KEY_GONE = 'this workstation’s council key is not in its keychain';
const NO_FLAGS = { approved_unopposed: false, approved_with_notes: false, blocking_below_threshold: false };
const CHANGED = 'The council’s rules have changed since you opened them. Read them again, then change them';
const STEP_UP_WHERE = 'Do it on the council’s page, in Genie on the machine itself';
const STEP_UP_CHANGE = `This needs a second check of who you are. ${STEP_UP_WHERE}`;
const STEP_UP = `This council’s charter asks for a second check of who you are before an owner decides over it. ${STEP_UP_WHERE}`;
const same = (a: unknown, b: unknown): boolean => canonicalize(a) === canonicalize(b);
/** What was checked, kept in the event it was for. */
const beside = (checked: Checked | null): object => (checked ? { check: checked.record } : {});
/** Of a card that is not the one on screen any more (Tynn #1394). */
export const CHANGED_SINCE = 'The council has changed since you read this. Read it again, then answer. Nothing was changed.';

/** What a member said in a ballot: who, what and in which words. Not its nonce, nor the signed ballot, which holds it. */
export interface SaidVote { readonly ballot_id: number; readonly member: string; readonly verdict: Verdict; readonly impacts: readonly Impact[]; readonly reason: string | null; readonly alternative: string | null }
const voteOf = ({ ballot_id, member, signed: { ballot: b } }: StoredBallot): SaidVote => ({ ballot_id, member, verdict: b.verdict, impacts: b.impacts ?? [], reason: b.reason ?? null, alternative: b.alternative ?? null });

interface NewsOf { readonly at: string; readonly council: Council; readonly to: readonly { readonly agent: string; readonly role: MailRole }[] }
interface NewsRound { readonly number: number; readonly digest: string; readonly approach: string; readonly deadline?: string }
interface OnProposal extends NewsOf { readonly proposal: Proposal }
interface Closed extends OnProposal {
    readonly round: NewsRound; readonly reason: TallyReason;
    /** The objections, when `open`; how many there are in any case. */
    readonly votes: readonly SaidVote[]; readonly against: number; readonly open: boolean; readonly silent: readonly string[]; readonly not_asked: readonly Unasked[];
}
/** One event, for those it is told to (spec §6). */
export type News =
    | (OnProposal & { readonly kind: 'waits' })
    | (OnProposal & { readonly kind: 'noted'; readonly note: string })
    | (OnProposal & { readonly kind: 'opened'; readonly round: NewsRound; readonly because: Readonly<Record<string, readonly Why[]>> })
    | (OnProposal & { readonly kind: 'silent'; readonly round: NewsRound })
    | (OnProposal & { readonly kind: 'voted'; readonly round: NewsRound; readonly voted: number; readonly asked: number; readonly vote: SaidVote | null })
    | (Closed & { readonly kind: 'revise' | 'escalated' | 'below' })
    | (OnProposal & { readonly kind: 'ruled'; readonly state: Ruling['state']; readonly by: 'council' | 'owner'; readonly reason: string | null })
    | (NewsOf & { readonly kind: 'lapsed'; readonly member: string; readonly because: string });

interface OwedOf { readonly about: string; readonly council: Council; /** Why this person cannot decide it here, or null. */ readonly cannot: string | null; readonly at: string }
/** One thing a person has to decide or read. `about` names it for as long as it is the same thing. */
export type Owed =
    | (OwedOf & { readonly kind: 'start'; readonly proposal: Proposal })
    | (OwedOf & { readonly kind: 'escalated' | 'below'; readonly proposal: Proposal; readonly round: number; readonly reason: TallyReason; readonly silent: readonly string[]; readonly not_asked: readonly Unasked[]; readonly blocking: readonly number[]; readonly votes: readonly SaidVote[] })
    | (OwedOf & { readonly kind: 'quorum'; readonly proposal: Proposal; readonly round: number; readonly lapsed: readonly string[]; readonly deadline: string })
    | (OwedOf & { readonly kind: 'member'; readonly member: string; readonly because: string; readonly subjects: readonly (readonly [project: string, subjects: readonly string[]])[]; /** The projects that ask who uses a package, or everyone. */ readonly by_use: readonly string[]; readonly waiting: readonly string[] });

export class CouncilStore {
    readonly #db: DatabaseSync;
    readonly #log: CouncilLog;
    readonly #ports: CouncilPorts;

    private constructor(db: DatabaseSync, ports: CouncilPorts) {
        this.#db = db;
        this.#ports = ports;
        this.#log = new CouncilLog(db, { keychain: ports.keychain, tables: TABLES, now: () => (ports.now ?? Date.now)(), log: ports.log ?? (() => {}), changed: () => ports.changed?.() });
    }

    static open(ports: CouncilPorts): CouncilStore {
        mkdirSync(dirname(ports.file), { recursive: true });
        const db = new DatabaseSync(ports.file);
        try {
            return new CouncilStore(db, ports);
        } catch (error) {
            // Nobody else would close it, and an open handle keeps the file locked on Windows.
            try { db.close(); } catch { /* already closed */ }
            throw error;
        }
    }

    close(): void { this.#db.close(); }
    verify(): Promise<LogCheck> { return this.#log.verify(); }
    moved(): boolean { return this.#log.moved(); }
    publicKey(): Promise<string | null> { return this.#log.publicKey(); }
    events(): ReturnType<CouncilLog['headers']> { return this.#log.headers(); }

    // --- What is kept ------------------------------------------------------------------------------------------------

    councils(): readonly Council[] {
        return this.#all<Council & { subjects: string }>('SELECT * FROM councils ORDER BY rowid').map((row) => ({ ...row, subjects: JSON.parse(row.subjects) as string[] }));
    }

    council(id: string): Council | null { return this.councils().find((c) => c.id === id) ?? null; }

    /** One version of a council's charter; the current one without `version`. */
    charter(council: string, version?: number): Charter | null {
        return this.#read<Charter>('SELECT record FROM charters WHERE council = ? AND version = coalesce(?, (SELECT max(version) FROM charters WHERE council = ?))', council, version ?? null, council);
    }

    workflow(council: string, project: string, kind: string, version?: number): Workflow | null {
        const first = this.#first(council, project, kind, version);
        return first && (this.#second(council, first) ?? first);
    }
    /** As an older Genie has it: without the six rules on what a vote costs, which are in the second of the same version. */
    #first(council: string, project: string, kind: string, version?: number): Workflow | null {
        return this.#read<Workflow>('SELECT record FROM workflows WHERE council = ? AND project = ? AND kind = ? AND (? IS NULL OR version = ?) ORDER BY version DESC LIMIT 1', council, project, kind, version ?? null, version ?? null);
    }

    #second(council: string, { project, kind, version }: Workflow): Workflow | null {
        return this.#read<Workflow>('SELECT record FROM workflows_second WHERE council = ? AND project = ? AND kind = ? AND version = ?', council, project, kind, version);
    }

    /** Its members, and those who were: see `state`. */
    members(council: string): readonly Member[] {
        return this.#all<Member & { council: string; subjects: string; watches: string; admission: string }>('SELECT * FROM members WHERE council = ? ORDER BY rowid', council)
            .map(({ council: _, ...row }) => ({ ...row, subjects: JSON.parse(row.subjects) as Subjects, watches: JSON.parse(row.watches) as Subjects, admission: JSON.parse(row.admission) as Admission }));
    }

    proposal(council: string, ref: string): Proposal | null {
        return this.#read<Proposal>('SELECT record FROM proposals WHERE council = ? AND ref = ?', council, ref);
    }

    proposals(council: string): readonly Proposal[] {
        return this.#all<{ record: string }>('SELECT record FROM proposals WHERE council = ? ORDER BY rowid', council).map((r) => JSON.parse(r.record) as Proposal);
    }

    /** The current workflow of each project and kind. */
    workflows(council: string): readonly Workflow[] {
        return this.#all<{ record: string }>('SELECT record FROM workflows w WHERE council = ? AND version = (SELECT max(version) FROM workflows WHERE council = w.council AND project = w.project AND kind = w.kind) ORDER BY rowid', council)
            .map((r) => { const first = JSON.parse(r.record) as Workflow; return this.#second(council, first) ?? first; });
    }

    /** The proposal's last round. */
    round(council: string, ref: string): RoundView | null {
        const round = this.#round(council, ref);
        return round && { number: round.number, digest: round.digest, deadline: round.extended_until ?? round.closes_at };
    }

    /** Everyone's votes: the caller answers for who is shown them. */
    standing(council: string, ref: string): Standing {
        const { project, kind } = this.#proposal(council, ref);
        const round = this.#round(council, ref);
        const result = round?.result ? (JSON.parse(round.result) as RoundResult) : null;
        const cast = round ? this.#ballots(council, ref, round.number).filter((b) => b.verified) : [], waits = round ? this.#waits(council, ref, round.number) : null;
        return {
            seats: (round ? this.#seats(council, ref, round.number) : []).map(({ member, tier, weight, nonce }) => {
                const last = cast.filter((b) => b.member === member && b.signed.ballot.nonce === nonce).at(-1);
                const because = last ? undefined : waits?.get(member);
                return { member, tier, weight, vote: last ? voteOf(last) : null, ...(because ? { waits: because } : {}) };
            }),
            workflow: this.workflow(council, project, kind, round?.workflow_version)!, visibility: this.charter(council, round?.charter_version)!.ballot_visibility,
            blocking: result?.blocking ?? [], reason: result?.reason ?? null, silent: result?.escalate ?? [], not_asked: this.#notAsked(council, ref, round?.number ?? 0, result),
        };
    }

    /** What an owner last decided on it, and why. */
    ownerDecision(council: string, ref: string): { readonly at: string; readonly reason: string } | null {
        const event = this.#log.lastAt('proposal.decided', council, { ref });
        return event && { at: event.at, reason: String(event.body.reason) };
    }

    /** Who the open round asks; before a round opens, whom it would ask as the members stand now. */
    putTo(council: string, ref: string): PutTo {
        const proposal = this.#proposal(council, ref);
        const asked: readonly { member: string; tier: string }[] = proposal.state === 'round_open' ? this.#seats(council, ref, proposal.round!) : this.#would(council, proposal);
        const names = (tier: string): string[] => asked.filter((m) => m.tier === tier).map((m) => m.member);
        const { packages, new_packages } = proposal.touches ?? {}, by = this.#asksOf(council, proposal) === 'users' && !new_packages ? packages : undefined;
        return { must_vote: names('required'), asked: names('informed'), ...(by ? { packages: by } : {}) };
    }

    /** Why each member of the last round was asked, as it was written when the round opened; before the first, who was found when it was proposed. */
    askedFor(council: string, ref: string): AskedFor | null {
        const round = this.#round(council, ref), body = round && this.#log.lastAt('round.opened', council, { ref, number: round.number })?.body;
        const seats = (list: unknown): AskedFor['seats'] => (list as readonly Put[]).map(({ member, because }) => ({ member, because: because ?? [] }));
        if (body && Array.isArray(body.not_asked)) return { seats: seats(body.seats), not_asked: body.not_asked as string[] };
        const would = round ? undefined : this.#log.lastAt('proposal.awaiting_owner', council, { ref })?.body.would;
        if (!Array.isArray(would)) return null;
        const found = seats(would);
        return { seats: found, not_asked: this.members(council).filter((m) => m.state !== 'removed' && !found.some((s) => s.member === m.member)).map((m) => m.member) };
    }

    /** Whether this agent is a member whose proof holds now. Throws while Genie cannot tell who is signed in. */
    isMember(council: string, agent: string): boolean {
        if (this.#ports.owner().kind === 'unknown') throw new CouncilError(UNCONFIRMED);
        const m = this.#member(council, agent);
        return m !== null && m.state === 'active' && this.#lapse(m) === null;
    }

    /** What this member was last asked on this proposal. FOR THAT MEMBER ONLY: it holds the nonce. */
    petitionOf(council: string, ref: string, member: string): PetitionSeat | null {
        const round = this.#round(council, ref);
        const seat = round && this.#seats(council, ref, round.number).find((s) => s.member === member);
        return seat ? { council, proposal: ref, round: round.number, nonce: seat.nonce, digest: round.digest, deadline: round.extended_until ?? round.closes_at, member, tier: seat.tier } : null;
    }

    /** The `ballot_seq` this member's next ballot on this proposal takes. */
    nextBallotSeq(council: string, ref: string, member: string): number {
        return 1 + Math.max(0, ...this.#all<{ record: string }>('SELECT record FROM ballots WHERE council = ? AND ref = ? AND member = ?', council, ref, member).map((r) => (JSON.parse(r.record) as SignedBallot).ballot_seq));
    }

    /**
     * The ballots of the proposal's last round, as `viewer` may see them. By the charter THAT ROUND opened under: with
     * `owner_only` a member sees the counts and its own ballots, and an owner sees all.
     */
    ballotsFor(council: string, ref: string, viewer: string): { readonly ballots: readonly StoredBallot[]; readonly counts: Readonly<Record<Verdict, number>> } {
        const round = this.#round(council, ref);
        const charter = this.charter(council, round?.charter_version);
        const owner = charter?.owners.includes(viewer) === true;
        if (!owner && !this.members(council).some((m) => m.member === viewer && m.state !== 'removed')) throw new CouncilError(`${viewer} is not a member of this council`);
        const all = round ? this.#ballots(council, ref, round.number) : [];
        const nonces = new Map(round ? this.#seats(council, ref, round.number).map((s) => [s.member, s.nonce]) : []);
        const last = new Map(all.filter((b) => b.verified && b.signed.ballot.nonce === nonces.get(b.member)).map((b) => [b.member, b.signed.ballot.verdict]));
        const counts: Record<Verdict, number> = { approve: 0, object: 0, abstain: 0 };
        for (const verdict of last.values()) counts[verdict] += 1;
        return { ballots: owner || charter?.ballot_visibility === 'members' ? all : all.filter((b) => b.member === viewer), counts };
    }

    // --- The owner's changes -----------------------------------------------------------------------------------------

    createCouncil(input: { readonly name: string; readonly domain: string; readonly subjects: readonly string[]; readonly charter: NewCharter }): Promise<Council> {
        return this.#log.write((w) => {
            const person = this.#person();
            const base = councilSlug(input.name);
            const taken = new Set(this.councils().map((c) => c.slug));
            let slug = base;
            for (let n = 2; taken.has(slug); n += 1) slug = `${base}-${n}`;
            const id = `cnc_${ulid(Date.parse(w.at))}`;
            const record = this.#charterRecord(w, { id, name: input.name, domain: input.domain, scope: 'local' }, 1, input.charter, person);
            w.emit('council.created', id, { slug, name: input.name, domain: input.domain, owner: person, subjects: [...input.subjects] });
            w.emit('charter.set', id, { record });
            return this.council(id)!;
        });
    }

    /** `was`: the version this changes. */
    amendCharter(council: string, rules: NewCharter, was?: number, proof?: OwnerProof): Promise<Charter> {
        return this.#log.write((w) => {
            const { person, charter } = this.#asOwner(council);
            const checked = this.#checked(council, { action: 'set_charter', rules, ...(was === undefined ? {} : { was }) }, proof);
            const record = this.#charterRecord(w, charter.council, charter.version + 1, rules, person);
            w.emit('charter.set', council, { record, ...beside(checked) });
            return record;
        });
    }

    /** How one project runs one kind of proposal. A new version each time; a round keeps the one it opened under. `join`: see `OwnerAsk`. */
    setWorkflow(council: string, rules: NewWorkflow, was?: number, { proof, join = [] }: { readonly proof?: OwnerProof | undefined; readonly join?: readonly string[] } = {}): Promise<Workflow> {
        return this.#log.write((w) => {
            const now = this.workflow(council, rules.project, rules.kind);
            const checked = this.#checked(council, { action: 'set_workflow', rules, join, ...(was === undefined ? {} : { was }) }, proof);
            const record = this.#setRules(w, council, rules, (now?.version ?? 0) + 1, beside(checked));
            const { subjects } = this.council(council)!;
            for (const member of join) {
                const m = this.#named(council, member);
                w.emit('member.updated', council, { member, ...settings({ subjects: { ...m.subjects, [rules.project]: subjects } }, m, w.at) });
            }
            return record;
        });
    }

    /**
     * Rules with those on what a vote costs are signed twice in one event: as an older Genie reads them, which asks by subject and
     * is stopped by a record it does not know, and whole beside it.
     */
    #setRules(w: LogWrite, council: string, rules: Parameters<typeof workflowRecord>[0], version: number, more: object): Workflow {
        const { needs: _n, asks: _a, others: _o, delivery: _d, closes: _c, tells: _t, ...first } = rules, whole = signRecord('workflow', workflowRecord(rules, version), w.secretKey);
        const second = whole.schema === 'council/workflow.v2';
        w.emit('workflow.set', council, { record: second ? signRecord('workflow', workflowRecord(first, version), w.secretKey) : whole, ...(second ? { second: whole } : {}), ...more });
        return whole;
    }

    setSteward(council: string, member: string | null, proof?: OwnerProof): Promise<void> {
        return this.#log.write((w) => {
            const checked = this.#checked(council, { action: 'set_steward', member }, proof);
            if (member !== null) this.#standing(w, council, member);
            w.emit('council.steward', council, { steward: member, ...beside(checked) });
        });
    }

    /** `asked`: who asked for it and with what weight, when an agent did. */
    admit(council: string, input: NewMember, asked?: { readonly by: string; readonly weight: number }, proof?: OwnerProof): Promise<Member> {
        return this.#log.write((w) => {
            const { person } = this.#asOwner(council);
            const { ballot_key: _, ...member } = input;
            const checked = this.#checked(council, { action: 'add_member', member }, proof);
            this.#admits(w, council, person, input, { ...beside(checked), ...(asked ? { asked } : {}) });
            return this.#member(council, input.agent)!;
        });
    }

    /** `more`: what else its event says, of who asked for it. */
    #admits(w: LogWrite, council: string, person: string, input: NewMember, more: object = {}): void {
        const { agent } = input;
        if (!this.#ports.registered(agent)) throw new CouncilError(`${agent} is not an agent registered in Genie on this workstation`);
        if (this.members(council).some((m) => m.member === agent && m.state !== 'removed')) throw new CouncilError(`${agent} is already a member`);
        if (input.ballot_key !== undefined) keyIdOf(input.ballot_key);
        const body = {
            schema: 'genie/council-admission.v1' as const, council, member: agent, owner: person, ballot_key: input.ballot_key ?? null, admitted_at: w.at, key_id: keyIdOf(w.publicKey),
        };
        const admission: Admission = { ...body, signature: signText(canonicalize(body), w.secretKey) };
        w.emit('member.admitted', council, { admission, ...settings(input, null, w.at), ...more });
    }

    /**
     * WHAT A MEMBER ASKED FOR AND THE PERSON APPROVED (Tynn #1394): all of it in one write, or none. `still` is asked inside the
     * write whether the council is as it was shown. Each event is one an older Genie knows, and says besides which request
     * it came of and what was asked.
     */
    changeMembers(council: string, change: MembersChange, still: () => boolean): Promise<void> {
        return this.#log.write((w) => {
            const { person, charter } = this.#asOwner(council);
            // Asked by a member and answered on the Deck, where nobody is checked.
            const members = change.add.length + change.remove.length + change.change.length > 0;
            if (members && charter.owner_step_up.member_change === 'required') throw new CouncilError(STEP_UP_CHANGE);
            if (!still()) throw new CouncilError(CHANGED_SINCE);
            const more = (asked: object) => ({ request: change.request, asked: { by: change.by, ...asked } });
            const member = (id: string): Member => {
                const m = this.#member(council, id);
                if (!m) throw new CouncilError(`${id} is not a member of this council`);
                return m;
            };
            for (const id of change.remove) w.emit('member.removed', council, { member: member(id).member, ...more({}) });
            for (const { member: id, asked, ...to } of change.change) w.emit('member.updated', council, { member: id, ...settings(to, member(id), w.at), ...more(asked) });
            for (const { asked, ...input } of change.add) this.#admits(w, council, person, input, more(asked));
            if (change.asks === undefined) return;
            if (charter.owner_step_up.rules_change === 'required') throw new CouncilError(STEP_UP_CHANGE);
            refuseWithoutVote(charter);
            for (const now of this.workflows(council)) {
                if ((now.asks ?? 'subject') === change.asks) continue;
                const { schema: _s, version, key_id: _k, signature: _g, ...rules } = now;
                this.#setRules(w, council, { ...COST_RULES, ...rules, asks: change.asks }, version + 1, more({ asks: change.asks }));
            }
        });
    }

    /** Whether that request was done, also when Genie stopped before it could say so. */
    changedBy(council: string, request: string): boolean {
        return (['member.removed', 'member.updated', 'member.admitted', 'workflow.set'] as const).some((type) => this.#log.lastAt(type, council, { request }) !== null);
    }

    /**
     * WHAT AN OPEN ROUND COMES TO WITHOUT SOME OF WHO MUST VOTE (Tynn #1394), by the tally that closes it: everyone else who has
     * not voted approves. `gone`: those of them who have not voted. `then`: why it is not approved, when it would have been
     * with them; null when their silence changes nothing. A forecast: nothing is recorded.
     */
    without(council: string, ref: string, leaving: readonly string[]): { readonly gone: readonly string[]; readonly then: TallyReason | null } {
        const proposal = this.#proposal(council, ref), round = this.#round(council, ref);
        if (proposal.state !== 'round_open' || !round) return { gone: [], then: null };
        const seats = this.#seats(council, ref, round.number), cast = this.#ballots(council, ref, round.number);
        const voted = new Set(cast.filter((b) => b.verified && b.signed.ballot.nonce === seats.find((s) => s.member === b.member)?.nonce).map((b) => b.member));
        const gone = seats.filter((s) => s.tier === 'required' && leaving.includes(s.member) && !voted.has(s.member)).map((s) => s.member);
        if (!gone.length) return { gone, then: null };
        const input = this.#tallyInput(null, proposal, council, round, round.extended_until ?? round.closes_at), first = Math.max(0, ...cast.map((b) => b.ballot_id)) + 1;
        const ends = (silent: readonly string[]): TallyReason | null => {
            const result = tally({
                ...input, round: { ...input.round, extended_until: round.extended_until ?? round.closes_at },
                ballots: [...input.ballots, ...seats.filter((s) => !voted.has(s.member) && !silent.includes(s.member)).map((s, i) => ({
                    ballot_id: first + i, member: s.member, verified: true, ballot_seq: this.nextBallotSeq(council, ref, s.member), signed_at: instant(Date.parse(round.closes_at) - HOUR),
                    ballot: { schema: 'council/ballot.v1', proposal: ref, round: round.number, digest: round.digest, nonce: s.nonce, verdict: 'approve' },
                }))],
            });
            return result.status === 'closed' && result.result.state !== 'approved' ? result.result.reason : null;
        };
        return { gone, then: ends([]) === null ? ends(gone) : null };
    }

    /** `was`: the weight this changes. */
    updateMember(council: string, member: string, change: MemberSettings, was?: number, proof?: OwnerProof): Promise<Member> {
        return this.#log.write((w) => {
            const checked = this.#checked(council, { action: 'update_member', member, change, ...(was === undefined ? {} : { was }) }, proof);
            w.emit('member.updated', council, { member, ...settings(change, this.#named(council, member), w.at), ...beside(checked) });
            return this.#member(council, member)!;
        });
    }

    removeMember(council: string, member: string, proof?: OwnerProof): Promise<void> {
        return this.#log.write((w) => {
            const checked = this.#checked(council, { action: 'remove_member', member }, proof);
            w.emit('member.removed', council, { member, ...beside(checked) });
        });
    }

    /** Suspends every member whose proof no longer holds, and brings back those whose does again. Writes only when there is one. */
    async recheck(): Promise<void> {
        const due = (): { council: string; member: Member }[] => this.councils().flatMap(({ id }) => this.members(id)
            .filter((m) => (m.state === 'active' && this.#lapse(m) !== null) || (m.state === 'suspended' && this.#lapse(m) === null)).map((member) => ({ council: id, member })));
        if (this.#ports.owner().kind === 'unknown' || !due().length) return;
        await this.#log.write((w) => {
            if (this.#ports.owner().kind === 'unknown') return;
            for (const { council, member } of due()) this.#settleStanding(w, council, member);
        });
    }

    // --- Proposals and votes -----------------------------------------------------------------------------------------

    /** A draft. Its round is opened by `openRound`, once whoever the workflow asks has let it start. */
    propose(council: string, input: NewProposal): Promise<Proposal> {
        return this.#log.write((w) => this.#draft(w, council, input, null));
    }

    /**
     * A member's proposal, as its workflow has it start: its round opens at once, or it waits for an owner. All of it or
     * none, so there is never a draft nobody can start.
     */
    async initiate(council: string, input: NewProposal): Promise<Proposal> {
        const look = await this.#look(council, input);
        return this.#log.write((w) => {
            this.#standing(w, council, input.initiator);
            this.#knownPackages(input, look);
            const initiation = this.workflow(council, input.project, input.kind)?.initiation;
            const free = initiation === 'all_members' || (typeof initiation === 'object' && initiation.members.includes(input.initiator));
            const members = free ? this.#asked(w, council, input, look) : [];
            const { ref } = this.#draft(w, council, input, look);
            if (free) this.#open(w, council, ref, { members });
            else w.emit('proposal.awaiting_owner', council, { ref, would: this.#touched(council, input, look).map(({ is, tier, because }) => ({ member: is.member, tier, because })) });
            return this.#proposal(council, ref);
        });
    }

    /** The initiator's approach for the next round. */
    async revise(council: string, ref: string, member: string, approach: string): Promise<Proposal> {
        const look = await this.#look(council, this.#proposal(council, ref));
        return this.#log.write((w) => {
            const proposal = this.#ownProposal(w, council, ref, member);
            if (proposal.state !== 'awaiting_revision') throw new CouncilError(`${ref} is ${proposal.state}, so there is no next round to write for`);
            this.#open(w, council, ref, { approach, members: this.#asked(w, council, proposal, look) });
            return this.#proposal(council, ref);
        });
    }

    withdraw(council: string, ref: string, member: string): Promise<Proposal> {
        return this.#log.write((w) => {
            const { state } = this.#ownProposal(w, council, ref, member);
            if (FINAL.includes(state)) throw new CouncilError(`${ref} is already ${state}`);
            w.emit('proposal.withdrawn', council, { ref, by: member });
            return this.#proposal(council, ref);
        });
    }

    #draft(w: LogWrite, council: string, input: NewProposal, look: Look | null): Proposal {
        const { slug, charter } = this.#council(council);
        const person = this.#ports.owner();
        if (!(person.kind === 'person' && person.id === input.initiator && charter.owners.includes(person.id))) this.#standing(w, council, input.initiator);
        if (!this.workflow(council, input.project, input.kind)) throw new CouncilError(`this council has no workflow for ${input.kind} in ${input.project}`);
        this.#knownSubjects(council, input);
        if (this.#asksOf(council, input) === 'users' && !input.touches) throw new CouncilError(`This council asks who uses what a proposal touches: name them in \`packages\`, those that do not exist yet in \`new_packages\`, or say \`whole_kit\`: true when it concerns everyone.${madeBy(look)} Nothing was stored`);
        const n = this.#all('SELECT 1 FROM proposals WHERE council = ?', council).length + 1;
        const record: Proposal = {
            ...input, schema: 'council/proposal.v1', council, ref: `${slug}-${String(n).padStart(4, '0')}`, state: 'draft',
            flags: { approved_unopposed: false, approved_with_notes: false, blocking_below_threshold: false },
        };
        const problems = validateRecord('proposal', record);
        if (problems.length) throw new CouncilError('this proposal cannot be kept', problems);
        w.emit('proposal.created', council, { record });
        return record;
    }

    /**
     * Opens the next round: the approach frozen by its digest, a nonce for each member asked, and the charter, workflow,
     * weights and silence policies of this moment, which no later change reaches. A round after the first needs the
     * initiator's new approach.
     */
    openRound(council: string, ref: string, input: { readonly approach?: string; readonly members: readonly Put[] }): Promise<OpenedRound> {
        return this.#log.write((w) => this.#open(w, council, ref, input));
    }

    #open(w: LogWrite, council: string, ref: string, input: Parameters<CouncilStore['openRound']>[2]): OpenedRound {
        const { charter } = this.#council(council);
        const proposal = this.#proposal(council, ref);
        if (!['draft', 'awaiting_owner', 'awaiting_revision'].includes(proposal.state)) throw new CouncilError(`${ref} is ${proposal.state}, so no round can open`);
        if (proposal.state === 'awaiting_revision' && input.approach === undefined) throw new CouncilError('the next round needs a new approach');
        const workflow = this.workflow(council, proposal.project, proposal.kind)!;
        const number = (this.#round(council, ref)?.number ?? 0) + 1;
        const hours = workflow.round_hours[number - 1];
        if (hours === undefined) throw new CouncilError(`this workflow has ${workflow.rounds} rounds, and they are over`);
        const approach = input.approach ?? proposal.approach;
        const problems = validateRecord('proposal', { ...proposal, approach });
        if (problems.length) throw new CouncilError('this approach cannot be kept', problems);
        const members = input.members.map((m) => ({ ...m, is: this.#standing(w, council, m.member) }));
        if (new Set(members.map((m) => m.member)).size < members.length) throw new CouncilError('a member is asked twice');
        const opened: OpenedRound = { number, digest: approachDigest(approach), closes_at: instant(Date.parse(w.at) + hours * HOUR) };
        w.emit('round.opened', council, {
            ref, approach, ...opened, charter_version: charter.version, workflow_version: workflow.version,
            seats: members.map(({ member, tier, is, because }) => ({
                member, tier, nonce: randomBytes(8).toString('hex'), weight: is.weight ?? charter.default_weight, silence_policy: is.silence_policy ?? charter.default_silence_policy, ...(because ? { because } : {}),
            })),
            not_asked: this.members(council).filter((m) => m.state !== 'removed' && !members.some((x) => x.member === m.member)).map((m) => m.member),
        });
        return opened;
    }

    /**
     * A ballot the host received DIRECTLY from its member and signed with the member's key; the caller answers for that.
     * One whose signature does not hold is kept, marked, and never counted, as is one for another round (the tally says so).
     */
    recordBallot(input: { readonly message_id: string; readonly signed: SignedBallot }): Promise<{ readonly ballot_id: number; readonly verified: boolean }> {
        return this.#log.write((w) => this.#record(w, input));
    }

    /**
     * A member's own vote: `member` is who the host says is calling. Signed here, inside the write, so that two votes sent
     * together get two numbers. A vote on anything but the open round as it stands is refused.
     */
    vote(input: { readonly council: string; readonly ref: string; readonly member: string; readonly secret_key: string; readonly vote: Vote }): Promise<{ readonly ballot_id: number }> {
        return this.#log.write((w) => {
            const { council, ref, member, vote } = input;
            const { state } = this.#proposal(council, ref);
            if (state !== 'round_open') throw new CouncilError(`${ref} is ${state}, so there is nothing to vote on`);
            const petition = this.petitionOf(council, ref, member);
            if (!petition) throw new CouncilError(`You were not asked about ${ref}: it touches nothing you named in this council`);
            if (vote.round !== petition.round || vote.digest !== petition.digest) throw new CouncilError(`That is not the open round of ${ref} as it stands. Read it with \`get\` and vote with its round and digest`);
            const signed = signRecord('signed-ballot', {
                schema: 'council/signed-ballot.v1', council, member, ballot_seq: this.nextBallotSeq(council, ref, member), signed_at: w.at,
                ballot: { ...vote, schema: 'council/ballot.v1', proposal: ref, nonce: petition.nonce },
            }, input.secret_key);
            const { ballot_id, verified } = this.#record(w, { message_id: `tool:${randomUUID()}`, signed });
            if (!verified) throw new CouncilError('Genie could not sign this vote with your ballot key, so it was not recorded');
            return { ballot_id };
        });
    }

    #record(w: LogWrite, input: Parameters<CouncilStore['recordBallot']>[0]): { readonly ballot_id: number; readonly verified: boolean } {
        const { signed, message_id } = input;
        const problems = validateRecord('signed-ballot', signed);
        if (problems.length) throw new CouncilError('this ballot cannot be kept', problems);
        const { council, member, ballot: { proposal: ref } } = signed;
        this.#council(council);
        if (this.#proposal(council, ref).state !== 'round_open') throw new CouncilError(`${ref} has no open round`);
        if (this.#all('SELECT 1 FROM ballots WHERE council = ? AND message_id = ?', council, message_id).length) throw new CouncilError('this message has already been recorded as a ballot');
        const { admission } = this.#standing(w, council, member);
        if (admission.ballot_key === null) throw new CouncilError(`${member} has no ballot key, so it cannot vote`);
        const verified = verifyRecord('signed-ballot', signed, [admission.ballot_key]).ok;
        const ballot_id = this.#all<{ n: number }>('SELECT coalesce(max(id), 0) + 1 AS n FROM ballots')[0]!.n;
        w.emit('ballot.recorded', council, { ballot_id, ref, round: this.#round(council, ref)!.number, message_id, verified, signed });
        return { ballot_id, verified };
    }

    /** What the open round comes to now, recorded when it is extended or closes. A closed round is given back as it was. */
    settle(council: string, ref: string): Promise<TallyResult> {
        return this.#log.write((w) => {
            const proposal = this.#proposal(council, ref);
            const round = this.#round(council, ref);
            if (!round) throw new CouncilError(`${ref} has had no round`);
            if (round.result === null && proposal.state !== 'round_open') throw new CouncilError(`${ref} is ${proposal.state}`);
            // The end that really applies, for one that was asked late: signed once the first one has passed, and followed by an older Genie too.
            const moved = (until: string): void => { w.emit('round.extended', council, { ref, number: round.number, until, silent: [], moved: true }); };
            const still = round.result === null && round.moved_to === null && round.extended_until === null, first = Date.parse(round.first_end);
            if (still && round.closes_at > round.first_end && Date.parse(w.at) >= first) moved(round.closes_at);
            const result = tally(this.#tallyInput(w.publicKey, proposal, council, round, w.at));
            if (result.status === 'extended') w.emit('round.extended', council, { ref, number: round.number, until: result.until, silent: result.silent });
            if (result.status === 'closed' && round.result === null) {
                // Nobody waited for one that only watches: an older Genie would, and would not find the round closed at that time.
                if (still && Date.parse(w.at) < first && result.result.seats.some((s) => s.tier !== 'required' && s.ballot_id === null)) moved(instant(Date.parse(w.at) + 1000));
                const asked = this.#askedRecord(council, ref, round, result.result);
                w.emit('round.closed', council, { ref, number: round.number, result: asked?.reason ? { ...result.result, reason: 'no_quorum' } : result.result, ...(asked ? { asked } : {}) });
                if (result.result.state === 'approved') w.emit('ruling.recorded', council, { record: this.#ruling(w, council, ref, { state: 'approved', flags: result.result.flags, decided_by: 'tally', decided_at: result.result.closed_at, override: null }) });
            }
            return result;
        });
    }

    /** Whom this round did not reach, or late, and what followed from it; null when everybody was asked in time. */
    #askedRecord(council: string, ref: string, round: RoundRow, result: RoundResult): AskedRecord | null {
        const rows = this.#asking(council, ref, round.number), voted = new Set(result.seats.filter((s) => s.ballot_id !== null).map((s) => s.member));
        const late = rows.flatMap(({ member, at, until }) => (at !== null && until !== null ? [{ member, at, until }] : [])), not_asked = rows.flatMap(({ member, because }) => (because !== null && !voted.has(member) ? [{ member, because }] : []));
        return late.length || not_asked.length || round.closes_at > round.first_end
            ? { ...(result.reason === 'not_asked' ? { reason: 'not_asked' } : {}), ask_by: this.#askBy(council, ref, round), closes_at: round.closes_at, late, not_asked } : null;
    }

    /**
     * What was found of the requests of the open round (Tynn #1442). `because`: why one has not reached its member; `at`: when it did,
     * after all. Kept beside the log, since an older Genie stops at an event it does not know; what it came to is signed with the round's end.
     */
    async noteAsking(council: string, ref: string, found: readonly Found[]): Promise<void> {
        const changed = await this.#log.beside((now) => {
            const round = this.#round(council, ref);
            if (!round || round.result !== null || this.#proposal(council, ref).state !== 'round_open') return false;
            const waits = this.#waits(council, ref, round.number), seats = this.#seats(council, ref, round.number);
            let any = false;
            for (const f of found) {
                if (!seats.some((s) => s.member === f.member)) continue;
                const keep = (because: Unasked | null, at: string | null, until: string | null): void => { any = true; this.#db.prepare('INSERT OR REPLACE INTO asking VALUES (?, ?, ?, ?, ?, ?, ?)').run(council, ref, round.number, f.member, because, at, until); };
                if ('because' in f) {
                    if (waits.get(f.member) !== f.because) keep(f.because, null, null);
                    continue;
                }
                const arrived = Math.floor(Math.min(now, Math.max(Date.parse(round.opened_at), Date.parse(f.at))) / 1000) * 1000;
                const askBy = this.#askBy(council, ref, round);
                keep(null, instant(arrived), arrived < Date.parse(askBy) ? instant(arrived + Date.parse(askBy) - Date.parse(round.opened_at)) : askBy);
            }
            return any;
        });
        if (changed) this.#ports.changed?.();
    }

    /**
     * Those who must vote in the open round and have not, for whoever looks whether their request reached them. `seq`: the event
     * it was sent for. `waits`: what is written of it now.
     */
    awaited(council: string, ref: string): { readonly seq: number; readonly round: number; readonly opened_at: string; readonly ask_by: string; readonly extended: boolean; readonly members: readonly Awaited[]; /** Those that have voted. */ readonly voted: readonly Awaited[] } | null {
        const round = this.#round(council, ref);
        if (!round || round.result !== null || this.#proposal(council, ref).state !== 'round_open') return null;
        const waits = this.#waits(council, ref, round.number), cast = this.#ballots(council, ref, round.number);
        const late = new Set(this.#asking(council, ref, round.number).filter((a) => a.at !== null).map((a) => a.member)), required = this.#seats(council, ref, round.number).filter((s) => s.tier === 'required');
        const has = (s: SeatRow): boolean => cast.some((b) => b.verified && b.member === s.member && b.signed.ballot.nonce === s.nonce), row = ({ member }: SeatRow): Awaited => ({ member, waits: waits.get(member) ?? null, late: late.has(member) });
        const members = required.filter((s) => !has(s)).map(row), voted = required.filter(has).map(row);
        return { seq: this.#log.lastAt('round.opened', council, { ref, number: round.number })!.seq, round: round.number, opened_at: round.opened_at, ask_by: this.#askBy(council, ref, round), extended: round.extended_until !== null, members, voted };
    }

    /** The round's first deadline: until then a member can be asked. */
    #askBy(council: string, ref: string, round: RoundRow): string {
        const { project, kind } = this.#proposal(council, ref);
        return instant(Date.parse(round.opened_at) + this.workflow(council, project, kind, round.workflow_version)!.round_hours[round.number - 1]! * HOUR);
    }

    #waits(council: string, ref: string, round: number): ReadonlyMap<string, Unasked> {
        // As it was signed with the round's end; while it is open, as it is now.
        const row = this.#all<{ result: string | null; asked: string | null }>('SELECT r.result, a.asked FROM rounds r LEFT JOIN rounds_asked a USING (council, ref, number) WHERE council = ? AND ref = ? AND number = ?', council, ref, round)[0];
        const rows = row?.asked ? (JSON.parse(row.asked) as AskedRecord).not_asked : row?.result ? [] : this.#asking(council, ref, round);
        return new Map(rows.flatMap(({ member, because }) => (because === null ? [] : [[member, because] as const])));
    }
    #asking(council: string, ref: string, round: number): AskingRow[] {
        return this.#all<AskingRow>('SELECT member, because, at, until FROM asking WHERE council = ? AND ref = ? AND round = ? ORDER BY rowid', council, ref, round);
    }

    /** Why, for each member that could not be asked, in a round that went to the person for that. */
    #notAsked(council: string, ref: string, round: number, result: RoundResult | null): readonly Unasked[] {
        if (result?.reason !== 'not_asked') return [];
        const without = new Set(result.seats.filter((s) => s.tier === 'required' && s.ballot_id === null).map((s) => s.member));
        return [...this.#waits(council, ref, round)].filter(([member, because]) => without.has(member) && because !== 'asleep').map(([, because]) => because);
    }

    /** `publicKey` null: for a forecast, which takes a ballot's own mark for it. */
    #tallyInput(publicKey: string | null, proposal: Proposal, council: string, round: RoundRow, now: string): TallyInput {
        const waits = this.#waits(council, proposal.ref, round.number);
        return {
            charter: this.charter(council, round.charter_version)!, workflow: this.workflow(council, proposal.project, proposal.kind, round.workflow_version)!, proposal,
            round: { number: round.number, digest: round.digest, closes_at: round.closes_at, ask_by: this.#askBy(council, proposal.ref, round), extended_until: round.extended_until, result: round.result === null ? null : (JSON.parse(round.result) as RoundResult) },
            seats: this.#seats(council, proposal.ref, round.number).map((s) => { const because = waits.get(s.member); return { ...s, delivery: because === undefined ? 'delivered' : because === 'asleep' ? 'asleep' : 'not_asked' }; }),
            ballots: this.#ballots(council, proposal.ref, round.number).map((b) => ({
                ballot_id: b.ballot_id, member: b.member, verified: b.verified && (publicKey === null || this.#admitted(publicKey, council, b) !== null), ballot_seq: b.signed.ballot_seq, signed_at: b.signed.signed_at, ballot: b.signed.ballot,
            })),
            declarations: this.members(council).filter((m) => m.state === 'active').map(({ member, declared_at }) => ({ member, declared_at })),
            now,
        };
    }

    /** The hash of the event that admitted this ballot's member with the key that signed it; null when the ballot is not this council's and this member's. */
    #admitted(publicKey: string, council: string, { member, signed }: Pick<StoredBallot, 'member' | 'signed'>): string | null {
        if (signed.council !== council || signed.member !== member) return null;
        return this.#all<{ hash: string; record: string }>('SELECT hash, record FROM admissions WHERE council = ? AND member = ?', council, member).find((row) => {
            const admission = JSON.parse(row.record) as Admission;
            return admission.ballot_key !== null && boundBy(admission, council, member, publicKey) && verifyRecord('signed-ballot', signed, [admission.ballot_key]).ok;
        })?.hash ?? null;
    }

    // --- The ruling --------------------------------------------------------------------------------------------------

    /**
     * What a decision is signed as (spec §3.3): counts, references and signatures. An owner's decision on a proposal that
     * never had a round, or during one, stands on the rules of now or of that round, and lists the rounds that closed.
     */
    #ruling(w: LogWrite, council: string, ref: string, decided: Pick<Ruling, 'state' | 'flags' | 'decided_by' | 'decided_at' | 'override'>): Ruling {
        const proposal = this.#proposal(council, ref);
        const round = this.#round(council, ref);
        const charter = this.charter(council, round?.charter_version)!;
        const workflow = this.workflow(council, proposal.project, proposal.kind, round?.workflow_version)!;
        const result = round?.result ? (JSON.parse(round.result) as RoundResult) : null;
        const ballots = new Map(round ? this.#ballots(council, ref, round.number).map((b) => [b.ballot_id, b]) : []);
        const rounds = this.#rounds(council, ref).filter((r) => r.result !== null).map((r) => {
            const { outcomes, weighing } = JSON.parse(r.result!) as RoundResult;
            return { number: r.number, digest: r.digest, outcomes, weighing };
        });
        return signRecord('ruling', {
            schema: 'council/ruling.v1',
            council: { id: council, scope: charter.council.scope, charter_version: charter.version, charter_digest: recordDigest(charter) },
            project: proposal.project, workflow: { kind: proposal.kind, version: workflow.version, digest: recordDigest(this.#first(council, proposal.project, proposal.kind, workflow.version)!), ...(workflow.schema === 'council/workflow.v2' ? { second: recordDigest(workflow) } : {}) }, proposal: { ref, kind: proposal.kind, ...(rounds.length ? {} : { digest: approachDigest(proposal.approach) }) },
            ...decided,
            rounds,
            voters: (result?.seats ?? []).flatMap(({ ballot_id }) => {
                const b = ballot_id === null ? undefined : ballots.get(ballot_id);
                return b ? [this.#voter(w.publicKey, council, charter, b)!] : [];
            }),
            kind_data: proposal.kind_data, ledger_head: w.head(),
        }, w.secretKey);
    }

    /** One ballot as a ruling lists it, by the visibility of the charter it was cast under; null for one its member did not cast. */
    #voter(publicKey: string, council: string, charter: Charter, b: StoredBallot): Ruling['voters'][number] | null {
        const { ballot_id, member, signed } = b;
        const coa = this.#admitted(publicKey, council, b);
        if (coa === null) return null;
        return charter.ballot_visibility === 'members'
            ? { ballot_id, member, coa, verdict: signed.ballot.verdict, ballot_sig: signed.ballot_sig }
            : { ballot_id, ballot_hash: digest(canonicalize(signed)), ballot_sig: signed.ballot_sig };
    }

    /** The proposal's last ruling, and what about it does not check out: null when all of it does. */
    async ruling(council: string, ref: string): Promise<{ readonly ruling: Ruling; readonly fault: string | null } | null> {
        const ruling = this.#read<Ruling>(LAST_RULING, council, ref);
        if (!ruling) return null;
        const key = await this.publicKey();
        return { ruling, fault: key === null ? KEY_GONE : this.#rulingFault(key, council, ref, ruling) };
    }

    /**
     * A ruling somebody was given, checked with this workstation's key alone: nothing is asked of anyone. `stands`: whether it
     * is the last one on its proposal, which whoever can show one Genie signed is told. The key is these councils' own: when a
     * person has set councils aside (host-councils.ts), what those signed is not taken any more.
     */
    async check(record: unknown): Promise<{ readonly ruling: Ruling | null; readonly fault: string | null; readonly stands: boolean | null }> {
        const no = (fault: string) => ({ ruling: null, fault, stands: null });
        const key = await this.publicKey();
        if (key === null) return no(KEY_GONE);
        const checked = verifyRecord('ruling', record, [key]);
        if (!checked.ok) return no(checked.reason === 'invalid' ? 'it is not a whole ruling' : checked.reason === 'unknown_key' ? 'the key it was signed with is not in Genie’s key list' : 'it is not what was signed');
        const ruling = checked.record, { council: { id }, proposal: { ref } } = ruling;
        if (!this.council(id) || !this.proposal(id, ref)) return no('Genie does not have the proposal it is on');
        const last = this.#read<Ruling>(LAST_RULING, id, ref);
        return { ruling, fault: this.#rulingFault(key, id, ref, ruling), stands: last?.signature === ruling.signature };
    }

    #rulingFault(key: string, council: string, ref: string, ruling: Ruling): string | null {
        if (!verifyRecord('ruling', ruling, [key]).ok) return 'its signature is not this workstation’s';
        if (ruling.council.id !== council || ruling.proposal.ref !== ref) return 'it is for another proposal';
        const proposal = this.#proposal(council, ref);
        const charter = this.charter(council, ruling.council.charter_version);
        const workflow = this.#first(council, proposal.project, proposal.kind, ruling.workflow.version), second = workflow && this.#second(council, workflow);
        if (!charter || !verifyRecord('charter', charter, [key]).ok || recordDigest(charter) !== ruling.council.charter_digest) return 'the charter it was decided under is not the one kept here';
        if (!workflow || !verifyRecord('workflow', workflow, [key]).ok || recordDigest(workflow) !== ruling.workflow.digest) return 'the workflow it was decided under is not the one kept here';
        // One an older Genie decided names the first alone.
        if (ruling.workflow.second !== undefined && (!second || !verifyRecord('workflow', second, [key]).ok || recordDigest(second) !== ruling.workflow.second)) return 'the workflow it was decided under is not the one kept here';
        if (ruling.proposal.digest !== undefined && ruling.proposal.digest !== approachDigest(proposal.approach)) return 'it is for another approach than the one kept here';
        const round = this.#round(council, ref);
        const decided = ruling.rounds.at(-1);
        if (ruling.decided_by !== 'tally') {
            const { override } = ruling;
            if (!charter.owners.includes(ruling.decided_by.slice('owner:'.length))) return 'who decided it is not an owner its charter names';
            const closed = this.#rounds(council, ref).flatMap((r) => (r.result === null ? [] : [JSON.parse(r.result) as RoundResult]));
            if (canonicalize(closed.map((r) => [r.outcomes, r.weighing])) !== canonicalize(ruling.rounds.map((r) => [r.outcomes, r.weighing]))) return 'the rounds it lists are not the ones that were held';
            const last = closed.at(-1);
            if (ruling.state === 'approved' && !last && !(ruling.proposal.digest && override?.step_up_evidence_hash)) return 'it was approved without the members, and does not say what was approved or how its owner was checked';
            if (ruling.state === 'approved' && last && canonicalize(override?.acknowledged ?? []) !== canonicalize(last.blocking)) return 'it does not acknowledge the objections it was approved over';
        }
        if (!round || !decided) return null;
        const kept = new Map(this.#ballots(council, ref, round.number).map((b) => [b.ballot_id, b]));
        for (const voter of ruling.voters) {
            const b = kept.get(voter.ballot_id);
            const again = b ? this.#voter(key, council, charter, b) : null;
            if (!again || canonicalize(again) !== canonicalize(voter)) return `ballot ${voter.ballot_id} is not one its member cast here`;
        }
        if (ruling.decided_by !== 'tally') return null;
        // The declarations were fresh when it was decided: a ruling that needed them says no more about them.
        const input = { ...this.#tallyInput(key, proposal, council, round, ruling.decided_at), declarations: [{ member: 'any', declared_at: ruling.decided_at }] };
        const result = tally({ ...input, round: { ...input.round, result: null } });
        const says = (r: { state: string; flags: object; outcomes: object; weighing: object }): string => canonicalize([r.state, r.flags, r.outcomes, r.weighing]);
        return result.status === 'closed' && says(result.result) === says({ ...ruling, ...decided }) ? null : 'the tally of its ballots does not come to it';
    }

    // --- An owner's decisions ----------------------------------------------------------------------------------------

    /** An owner lets a proposal that waits for one go to its members. */
    async letStart(council: string, ref: string, note = ''): Promise<Proposal> {
        // By the files as they are now, not as they were when it was proposed.
        const look = await this.#look(council, this.#proposal(council, ref));
        return this.#log.write((w) => {
            const { person } = this.#asOwner(council);
            const proposal = this.#proposal(council, ref);
            if (proposal.state !== 'awaiting_owner') throw new CouncilError(`${ref} is ${proposal.state}, so it does not wait to be started`);
            this.#open(w, council, ref, { members: this.#asked(w, council, proposal, look) });
            if (note) w.emit('owner.noted', council, { about: `${ref}/start`, ref, by: person, note });
            return this.#proposal(council, ref);
        });
    }

    /**
     * An owner decides over the members (spec §2.6), and the ruling says so. Approving takes the ids of exactly the
     * objections that stopped it, so nobody approves over one they were not shown. `shown`: the round it was decided on;
     * another one by now is refused. Revoking ends what was approved, by the members or an owner, and nothing else.
     */
    decide(council: string, ref: string, input: { readonly decision: 'approve' | 'reject' | 'revoke'; readonly acknowledged: readonly number[]; readonly reason: string; readonly shown?: { readonly round: number | null; readonly digest: string | null }; readonly proof?: OwnerProof | undefined }): Promise<Ruling> {
        return this.#log.write((w) => {
            const { person } = this.#asOwner(council);
            const { decision, acknowledged, shown, reason, proof } = input;
            const { round, result } = this.#decidable(council, ref, decision);
            if (shown && (shown.round !== (round?.number ?? null) || shown.digest !== (round?.digest ?? null))) throw new CouncilError(`${ref} has changed since you opened it. Read it again, then decide`);
            const checked = this.#checked(council, { action: decision, ref, reason, acknowledged }, proof);
            const now = ({ approve: 'approved', reject: 'rejected', revoke: 'revoked' } as const)[decision];
            // Revoking takes back a ruling, it does not decide over a round: the first ruling keeps its own override. Its own is there to hold what was checked.
            const override = checked || (round && decision !== 'revoke') ? { by: `owner:${person}`, decision, reason_digest: digest(reason), acknowledged: decision === 'revoke' ? [] : [...acknowledged], step_up_evidence_hash: checked?.hash ?? null } : null;
            return this.#decided(w, council, ref, person, reason, { state: now, flags: result?.flags ?? NO_FLAGS, override }, beside(checked));
        });
    }

    #decided(w: LogWrite, council: string, ref: string, person: string, reason: string, decided: Pick<Ruling, 'state' | 'flags' | 'override'>, more: object = {}): Ruling {
        w.emit('proposal.decided', council, { ref, state: decided.state, by: person, reason });
        const record = this.#ruling(w, council, ref, { ...decided, decided_by: `owner:${person}`, decided_at: w.at });
        w.emit('ruling.recorded', council, { record, reason, ...more });
        return record;
    }

    /** The last round of a proposal this can be decided on. */
    #decidable(council: string, ref: string, decision: keyof typeof DECIDED_FROM): { readonly round: RoundRow | null; readonly result: RoundResult | null } {
        const { state } = this.#proposal(council, ref);
        if (!DECIDED_FROM[decision].includes(state)) throw new CouncilError(`${ref} is ${state}, so there is nothing to ${decision}`);
        const round = this.#round(council, ref);
        return { round, result: round?.result ? (JSON.parse(round.result) as RoundResult) : null };
    }

    /**
     * What the person has to be checked for before this, as things stand now; null when no check is asked for. Throws what
     * would refuse it anyway, so that nobody is asked for nothing.
     */
    toCheck(council: string, ask: OwnerAsk): OwnerAct | null {
        const { person, charter } = this.#asOwner(council);
        const step = charter.owner_step_up;
        const act = (needed: boolean, about: Partial<Pick<OwnerAct, 'ref' | 'round' | 'address'>>, params: Readonly<Record<string, unknown>>): OwnerAct | null => (needed ? {
            person, action: ask.action, council, ref: null, round: null, address: null, ...about, params: Object.fromEntries(Object.entries(params).map(([name, value]) => [name, digest(typeof value === 'string' ? value : canonicalize(value))])),
        } : null);
        const changed = (now: number): void => { if ('was' in ask && ask.was !== undefined && ask.was !== now) throw new CouncilError(CHANGED); };
        switch (ask.action) {
            case 'approve': case 'reject': case 'revoke': {
                const { ref, reason, acknowledged } = ask, { round, result } = this.#decidable(council, ref, ask.action);
                if (ask.action === 'approve' && !same(acknowledged, result?.blocking ?? [])) throw new CouncilError(`The objections to ${ref} are not the ones you were shown`);
                return act(ask.action === 'revoke' ? step.revoke === 'required' : round !== null && step.override === 'required', { ref, round: round?.number ?? null }, { proposal: this.#proposal(council, ref), round: round?.digest ?? '', reason, acknowledged });
            }
            case 'set_charter':
                refuseWithoutVote(charter);
                changed(charter.version);
                return act(step.rules_change === 'required' || !same(step, ask.rules.owner_step_up), {}, { rules: ask.rules, was: recordDigest(charter) });
            case 'set_workflow': {
                const { rules, join = [] } = ask, now = this.workflow(council, rules.project, rules.kind);
                changed(now?.version ?? 0);
                for (const member of join) this.#named(council, member);
                // Its first one is part of making the council. Each one after that is a change of its rules, a new kind too.
                const made = this.workflows(council).length > 0;
                if (made) refuseWithoutVote(charter);
                return act((made && step.rules_change === 'required') || (join.length > 0 && step.member_change === 'required'), {}, { rules, was: now ? recordDigest(now) : '', join });
            }
            case 'add_member': {
                const { agent } = ask.member;
                if (!this.#ports.registered(agent)) throw new CouncilError(`${agent} is not an agent registered in Genie on this workstation`);
                if (this.#member(council, agent)) throw new CouncilError(`${agent} is already a member`);
                return act(step.member_change === 'required', { address: agent }, { settings: ask.member });
            }
            case 'update_member': {
                const { weight, silence_policy, subjects, watches } = this.#named(council, ask.member);
                changed(weight ?? charter.default_weight);
                return act(step.member_change === 'required', { address: ask.member }, { change: ask.change, was: { weight, silence_policy, subjects, watches } });
            }
            case 'remove_member':
                this.#named(council, ask.member);
                return act(step.member_change === 'required', { address: ask.member }, {});
            case 'set_steward':
                if (ask.member !== null) this.#named(council, ask.member);
                return act(step.member_change === 'required', { address: ask.member }, { was: this.council(council)!.steward ?? '' });
        }
    }

    /** Uses up the proof for this, inside the write; null when none is asked for. */
    #checked(council: string, ask: OwnerAsk, proof: OwnerProof | undefined): Checked | null {
        const act = this.toCheck(council, ask);
        if (!act) return null;
        if (!proof) throw new CouncilError(ask.action === 'approve' || ask.action === 'reject' || ask.action === 'revoke' ? STEP_UP : STEP_UP_CHANGE);
        if (!this.#ports.proofs) throw new CouncilError(NO_OWNER_CHECK);
        return this.#ports.proofs.spend(proof, act);
    }

    /** What an owner proves to approve this alone, as it stands now: the whole proposal, and the reason. */
    aloneAct(council: string, ref: string, reason: string): OwnerAct {
        const { person } = this.#asOwner(council);
        const proposal = this.#proposal(council, ref);
        if (proposal.state !== 'awaiting_owner') throw new CouncilError(`${ref} is ${proposal.state}, so it does not wait for an owner to approve it alone`);
        return { person, action: 'approve_alone', council, ref, round: null, address: null, params: { proposal: digest(canonicalize(proposal)), reason: digest(reason) } };
    }

    /** An owner approves what was not put to a vote (Tynn #869): a ruling with no rounds, and what was checked is kept beside it. */
    approveAlone(council: string, ref: string, { reason, proof }: { readonly reason: string; readonly proof: OwnerProof }): Promise<Ruling> {
        return this.#log.write((w) => {
            const act = this.aloneAct(council, ref, reason);
            if (!this.#ports.proofs) throw new CouncilError(NO_OWNER_CHECK);
            const { hash, record } = this.#ports.proofs.spend(proof, act);
            return this.#decided(w, council, ref, act.person, reason, {
                state: 'approved', flags: NO_FLAGS, override: { by: `owner:${act.person}`, decision: 'approve', reason_digest: digest(reason), acknowledged: [], step_up_evidence_hash: hash },
            }, { check: record });
        });
    }

    /** The person has read this, or puts it away: `about` is what `owed` named. */
    note(council: string, about: string, ref: string | null, note = ''): Promise<void> {
        return this.#log.write((w) => {
            this.#council(council);
            const person = this.#person();
            if (!this.owed(person).some((o) => o.council.id === council && o.about === about)) throw new CouncilError('This is not waiting for you any more');
            w.emit('owner.noted', council, { about, by: person, ...(ref === null ? {} : { ref }), ...(note ? { note } : {}) });
        });
    }

    // --- What is told ------------------------------------------------------------------------------------------------

    told(): number { return this.#log.told(); }
    tell(seq: number): void { this.#log.tell(seq); }

    /** What a member is called, kept for when Genie no longer has it. */
    called(agent: string): string | null { return this.#log.kept(`name/${agent}`); }
    call(agent: string, name: string): void { if (this.called(agent) !== name) this.#log.keep(`name/${agent}`, name); }

    /**
     * The next event after `seq`, and `news`: who is told of it (spec §6), or null when nobody is. Its texts carry who wrote
     * them; NO NONCE IS IN IT, and with `owner_only` no other member's vote. Only a member who may read the council now
     * is told, and the agents its workflow names for an escalation.
     */
    newsAfter(seq: number): { readonly seq: number; readonly news: () => News | null } | null {
        const event = this.#log.after(seq);
        return event && { seq: event.seq, news: () => this.#news(event) };
    }

    #news(event: CouncilEvent): News | null {
        const { type, council: id, at } = event;
        const b = event.body as Record<string, never>;
        const council = this.council(id)!;
        const may = (agent: string | null): agent is string => agent !== null && this.isMember(id, agent);
        const base = { at, council };
        const to = (...rows: (readonly [string | null, MailRole])[]): News['to'] => {
            const out = new Map<string, MailRole>();
            // Once each, by the first reason given.
            for (const [agent, role] of rows) if (agent !== null && !out.has(agent) && (role === 'escalate_to' || may(agent))) out.set(agent, role);
            return [...out].map(([agent, role]) => ({ agent, role }));
        };
        if (type === 'member.suspended') {
            // One that is over before it could be told has nothing left to say.
            const still = this.#member(id, b.member!)?.state === 'suspended';
            return still ? { ...base, kind: 'lapsed', member: b.member!, because: b.because!, to: to([council.steward, 'steward']) } : null;
        }
        const ref = (b.ref ?? (b.record as Ruling | undefined)?.proposal?.ref) as string | undefined;
        if (ref === undefined || type === 'proposal.created') return null;
        const proposal = this.#proposal(id, ref), { initiator } = proposal;
        const steward = [council.steward, 'steward'] as const, starter = [initiator, 'initiator'] as const;
        const on = { ...base, proposal };
        if (type === 'proposal.awaiting_owner') return { ...on, kind: 'waits', to: to(starter) };
        if (type === 'owner.noted') return b.note ? { ...on, kind: 'noted', note: b.note, to: to(starter) } : null;
        const rounds = this.#rounds(id, ref), number = b.number ?? b.round ?? null, row = (number === null ? rounds.at(-1) : rounds.find((r) => r.number === number)) ?? null;
        const seats = row ? this.#seats(id, ref, row.number) : [];
        const all = [starter, ...seats.map((s) => [s.member, s.tier] as const)];
        if (type === 'ruling.recorded') {
            const { state, decided_by } = b.record! as Ruling;
            return { ...on, kind: 'ruled', state, by: decided_by === 'tally' ? 'council' : 'owner', reason: b.reason ?? null, to: to(...all) };
        }
        if (!row) return null;
        const round = { number: row.number, digest: row.digest, approach: row.approach };
        const open = this.charter(id, row.charter_version)!.ballot_visibility === 'members';
        switch (type) {
            case 'round.opened': return {
                ...on, kind: 'opened', round: { ...round, deadline: row.closes_at }, to: to(...seats.map((s) => [s.member, s.tier] as const), steward),
                because: Object.fromEntries(seats.map((s): [string, readonly Why[]] => {
                    const said = ((b.seats ?? []) as readonly Put[]).find((x) => x.member === s.member)?.because, m = this.#member(id, s.member), required = s.tier === 'required';
                    // A round of before Tynn #1442 does not say it.
                    return [s.member, said ?? (m ? [{ kind: required ? 'subject' : 'watches', subjects: namedIn(required ? m.subjects : m.watches, proposal.project).filter((x) => proposal.subjects.includes(x)) }] : [])];
                })),
            };
            // Where only the round's end was moved, for one asked late, `silent` is empty: nobody is reminded.
            case 'round.extended': return { ...on, kind: 'silent', round: { ...round, deadline: b.until! }, to: to(...((b.silent ?? []) as string[]).map((m) => [m, 'required'] as const)) };
            case 'ballot.recorded': {
                if (!b.verified) return null;
                const cast = this.#ballots(id, ref, row.number), now = cast.find((c) => c.ballot_id === b.ballot_id)!;
                const voted = new Set(cast.filter((c) => c.verified && c.ballot_id <= now.ballot_id).map((c) => c.member)).size;
                return { ...on, kind: 'voted', round, voted, asked: seats.length, vote: open ? voteOf(now) : null, to: to(starter, steward) };
            }
            case 'round.closed': {
                const result = JSON.parse(row.result!) as RoundResult;
                const against = [...new Set([...result.blocking, ...result.notes])];
                const votes = open ? this.#ballots(id, ref, row.number).filter((c) => against.includes(c.ballot_id)).map(voteOf) : [];
                const closed = { ...on, round, votes, against: against.length, open, reason: result.reason, silent: open ? result.escalate : [], not_asked: this.#notAsked(id, ref, row.number, result) };
                if (result.state === 'awaiting_revision') return { ...closed, kind: 'revise', to: to(starter, steward) };
                if (result.state !== 'escalated' && !result.flags.blocking_below_threshold) return null;
                const named = this.workflow(id, proposal.project, proposal.kind, row.workflow_version)!.escalate_to.agents ?? [];
                return { ...closed, kind: result.state === 'escalated' ? 'escalated' : 'below', to: to(...all, ...named.map((a) => [a, 'escalate_to'] as const)) };
            }
            default: return null;
        }
    }

    // --- What a person has to decide ---------------------------------------------------------------------------------

    /** What waits for this person, from how things stand now: decided anywhere, it is no longer here. */
    owed(person: string): readonly Owed[] {
        return this.councils().flatMap((council) => {
            const charter = this.charter(council.id)!;
            const owner = charter.owners.includes(person);
            const noted = new Set(this.#all<{ about: string }>('SELECT about FROM noted WHERE council = ?', council.id).map((r) => r.about));
            const cannot = !owner ? 'Only an owner its charter names can decide it, and you are not one.' : charter.owner_step_up.override === 'required' ? `${STEP_UP}.` : null;
            const members = this.members(council.id);
            const down = new Map(members.filter((m) => m.state === 'suspended').map((m) => [m.member, m]));
            const at = (type: string, body: Record<string, string | number>): CouncilEvent | null => this.#log.lastAt(type, council.id, body);
            const waits = this.proposals(council.id).filter((p) => !FINAL.includes(p.state));
            const lapses = owner ? [...down.values()].flatMap((m): Owed[] => {
                const { subjects, by_use } = this.asksFor(council.id, m);
                if (!subjects.length && !by_use.length) return [];
                const event = at('member.suspended', { member: m.member });
                const about = `member/${m.member}/${event?.seq ?? 0}`;
                const waiting = waits.filter((p) => p.state !== 'round_open' && this.#would(council.id, p).some((x) => x.member === m.member && x.tier === 'required')).map((p) => p.ref);
                return [{ kind: 'member', about, council, member: m.member, because: String(event?.body.because ?? 'its proof no longer holds'), subjects, by_use, waiting, cannot: charter.owner_step_up.member_change === 'required' ? `${STEP_UP_CHANGE}.` : null, at: event?.at ?? council.created_at }];
            }) : [];
            const asks = this.proposals(council.id).flatMap((proposal): Owed[] => {
                const { ref, state } = proposal, on = { council, proposal };
                if (state === 'awaiting_owner') return owner ? [{ ...on, kind: 'start', about: `${ref}/start`, cannot: null, at: at('proposal.awaiting_owner', { ref })!.at }] : [];
                const round = this.#round(council.id, ref);
                if (!round) return [];
                const workflow = this.workflow(council.id, proposal.project, proposal.kind, round.workflow_version)!;
                if (!workflow.escalate_to.persons.includes(person)) return [];
                const result = round.result ? (JSON.parse(round.result) as RoundResult) : null;
                const votes = (ids: readonly number[]) => this.#ballots(council.id, ref, round.number).filter((b) => ids.includes(b.ballot_id)).map(voteOf);
                const about = (what: string): string => `${ref}/${round.number}/${what}`;
                if (result && (state === 'escalated' || (result.state === 'approved' && state === 'approved' && result.flags.blocking_below_threshold))) {
                    const kind = state === 'escalated' ? 'escalated' : 'below';
                    return noted.has(about(kind)) ? [] : [{ ...on, kind, about: about(kind), round: round.number, reason: result.reason, silent: result.escalate, not_asked: this.#notAsked(council.id, ref, round.number, result), blocking: result.blocking, votes: votes([...new Set([...result.blocking, ...result.notes])]), cannot: kind === 'below' ? null : cannot, at: result.closed_at }];
                }
                if (state !== 'round_open' || noted.has(about('quorum'))) return [];
                const required = this.#seats(council.id, ref, round.number).filter((s) => s.tier === 'required');
                const nonces = new Map(required.map((s) => [s.member, s.nonce]));
                const voted = new Set(this.#ballots(council.id, ref, round.number).filter((b) => b.verified && b.signed.ballot.nonce === nonces.get(b.member)).map((b) => b.member));
                const active = new Set(members.filter((m) => m.state === 'active').map((m) => m.member));
                const lapsed = required.filter((s) => down.has(s.member) && !voted.has(s.member)).map((s) => s.member);
                const quorum = quorumWeight(workflow.quorum, required);
                const left = required.filter((s) => voted.has(s.member) || active.has(s.member));
                if (!lapsed.length || quorum === null || (left.reduce((n, s) => n + s.weight, 0) >= quorum && (workflow.quorum !== 'all_required' || left.length === required.length))) return [];
                return [{ ...on, kind: 'quorum', about: about('quorum'), round: round.number, lapsed, deadline: round.extended_until ?? round.closes_at, cannot, at: lapsed.map((member) => at('member.suspended', { member })?.at ?? '').sort().at(-1)! }];
            });
            return [...asks, ...lapses].filter((o) => !noted.has(o.about));
        });
    }

    /** What can ask for this member's vote: subjects it depends on, by project, and the projects that ask who uses a package or everyone. */
    asksFor(council: string, m: Pick<Member, 'subjects'>): { readonly subjects: readonly (readonly [project: string, subjects: readonly string[]])[]; readonly by_use: readonly string[] } {
        const all = this.workflows(council), by_use = [...new Set(all.filter((w) => (w.asks ?? 'subject') !== 'subject').map((w) => w.project))];
        return { subjects: Object.entries(m.subjects).filter(([project, names]) => names.length && !(by_use.includes(project) && all.every((w) => w.project !== project || (w.asks ?? 'subject') !== 'subject'))), by_use };
    }

    /** The open rounds. */
    open(): readonly { readonly council: string; readonly ref: string }[] {
        return this.#all<{ council: string; ref: string }>("SELECT council, ref FROM proposals WHERE state = 'round_open' ORDER BY rowid");
    }

    // --- Who may ------------------------------------------------------------------------------------------------------

    #person(): string {
        const owner = this.#ports.owner();
        if (owner.kind === 'none') throw new CouncilError('Sign in to Tynn first: a council belongs to a person');
        if (owner.kind === 'unknown') throw new CouncilError(UNCONFIRMED);
        return owner.id;
    }

    #asOwner(council: string): { person: string; charter: Charter } {
        const { charter } = this.#council(council);
        const person = this.#person();
        if (!charter.owners.includes(person)) throw new CouncilError('Only an owner named in the charter can do this');
        return { person, charter };
    }

    /** Why this member's proof no longer holds, or null. Only when Genie knows who is signed in. */
    #lapse(member: Member): string | null {
        const owner = this.#ports.owner();
        const here = this.#ports.registered(member.member);
        // It stays what it is until Genie can tell.
        if (here === null) return member.state === 'suspended' ? 'Genie cannot read its entry' : null;
        if (!here) return 'it is no longer registered in Genie';
        return owner.kind === 'person' && owner.id === member.owner ? null : 'its owner is not signed in to Genie';
    }

    /** Records a member's suspension or return, if its proof says otherwise than its state does; gives why it is suspended. */
    #settleStanding(w: LogWrite, council: string, m: Member): string | null {
        const signed = m.admission.owner === m.owner && boundBy(m.admission, council, m.member, w.publicKey);
        const because = this.#lapse(m) ?? (signed ? null : 'this workstation did not sign its admission');
        if (because !== null && m.state === 'active') w.emit('member.suspended', council, { member: m.member, because });
        if (because === null && m.state === 'suspended') w.emit('member.restored', council, { member: m.member });
        return because;
    }

    /** The member, when it may act now; its suspension is recorded when it may not. */
    #standing(w: LogWrite, council: string, member: string): Member {
        const m = this.#member(council, member);
        if (!m) throw new CouncilError(`${member} is not a member of this council`);
        if (this.#ports.owner().kind === 'unknown') throw new CouncilError(UNCONFIRMED);
        const because = this.#settleStanding(w, council, m);
        if (because !== null) throw new RecordedRefusal(`${member} is suspended: ${because}`);
        return m;
    }

    /** A proposal, for the member who started it. */
    #ownProposal(w: LogWrite, council: string, ref: string, member: string): Proposal {
        const proposal = this.#proposal(council, ref);
        this.#standing(w, council, member);
        if (proposal.initiator !== member) throw new CouncilError(`Only the member who started ${ref} can do this`);
        return proposal;
    }

    /**
     * Who a proposal is put to: those its workflow's rule names must vote, those who watch a subject it touches are asked.
     * While one who must vote is suspended no round opens, rather than one decided without it.
     */
    #asked(w: LogWrite, council: string, about: About, look: Look | null): Put[] {
        return this.#touched(council, about, look).flatMap(({ is, tier, because }): Put[] => {
            if (tier === 'required') return [{ member: this.#standing(w, council, is.member).member, tier, because }];
            return this.#settleStanding(w, council, is) === null ? [{ member: is.member, tier, because }] : [];
        });
    }

    #asksOf(council: string, { project, kind }: Pick<About, 'project' | 'kind'>): Asks { return this.workflow(council, project, kind)?.asks ?? 'subject'; }

    /**
     * WHO USES THE PACKAGES IT NAMES (Tynn #1442), from the files of the members' workspaces as they are this moment. Read before
     * the write, which waits for nothing. Null where the council's rule needs no files.
     */
    async #look(council: string, { project, kind, touches }: About): Promise<Look | null> {
        const packages = [...(touches?.packages ?? []), ...(touches?.new_packages ?? [])];
        if (touches?.whole_kit || this.#asksOf(council, { project, kind }) !== 'users') return null;
        const members = this.members(council).filter((m) => m.state !== 'removed').map((m) => m.member), read = await this.#ports.uses?.(members);
        const readings = new Map(members.map((m): [string, Reading] => [m, read?.get(m) ?? { makes: [], uses: [], unread: [UNSEEN] }]));
        const { strange } = whoUses(readings, packages), { because } = whoUses(readings, touches?.packages ?? []);
        const all = [...readings.values()];
        return { because, strange, blind: all.filter((r) => r.unread.length).length, made: [...new Set(all.flatMap((r) => r.makes.map((m) => m.name)))].sort() };
    }

    /** The members a proposal touches, and why, whether or not they may vote now. */
    #touched(council: string, about: About, look: Look | null): Touched[] {
        const { project, subjects, touches } = about, asks = this.#asksOf(council, about);
        const named = (of: Subjects): string[] => namedIn(of, project).filter((s) => subjects.includes(s));
        const must = (m: Member): readonly Why[] => {
            const depends = named(m.subjects), bySubject: readonly Why[] = depends.length ? [{ kind: 'subject', subjects: depends }] : [];
            if (asks === 'everyone') return [{ kind: 'everyone' }];
            if (asks === 'subject') return bySubject;
            if (touches?.whole_kit) return [{ kind: 'whole_kit' }];
            // Not in what was read: it came in since, or the rule changed. Not known is not "does not use it".
            const uses = touches?.packages ? look?.because.get(m.member) ?? [{ kind: 'unread' as const, ...UNSEEN }] : [];
            // Nobody can use yet what is not there yet; and one of before this rule names no package.
            return uses.length ? uses : !touches?.packages || touches.new_packages ? bySubject : [];
        };
        return this.members(council).filter((m) => m.state !== 'removed').flatMap((is): Touched[] => {
            const because = must(is), watches = named(is.watches);
            return because.length ? [{ is, tier: 'required', because }] : watches.length ? [{ is, tier: 'informed', because: [{ kind: 'watches', subjects: watches }] }] : [];
        });
    }

    /** Whom a proposal without an open round would ask: by use, those found when it was last looked at; else as the members stand now. */
    #would(council: string, proposal: Proposal): readonly Put[] {
        if (this.#asksOf(council, proposal) === 'users' && proposal.touches?.packages) {
            const round = this.#round(council, proposal.ref);
            const found = round ? this.#seats(council, proposal.ref, round.number) : this.#log.lastAt('proposal.awaiting_owner', council, { ref: proposal.ref })?.body.would as readonly Put[] | undefined;
            if (found) return found;
        }
        return this.#touched(council, proposal, null).map(({ is, tier, because }) => ({ member: is.member, tier, because }));
    }

    /** Refuses a package no member's files name, for the same reason as a subject nobody has heard of; and a new one that is there. */
    #knownPackages({ touches }: About, look: Look | null): void {
        if (!look) return;
        const quoted = (names: readonly string[]): string => names.map((n) => `“${n}”`).join(', ');
        const there = (touches?.new_packages ?? []).filter((n) => !look.strange.includes(n)), strange = (touches?.packages ?? []).filter((n) => look.strange.includes(n));
        if (there.length) throw new CouncilError(`Not new: ${quoted(there)}. Members of this council make or use it, so name it in \`packages\`. Nothing was stored`);
        if (!strange.length) return;
        const blind = look.blind ? ` Genie could not read every file of ${look.blind} of them.` : '';
        throw new CouncilError(`${quoted(strange)}: no manifest or lockfile of this council’s members names it, so nobody would be asked about it.${blind}${madeBy(look)} Check the name; one that does not exist yet goes in \`new_packages\`, and \`whole_kit\`: true asks everyone. Nothing was stored`);
    }

    /**
     * Refuses a subject nobody has heard of: it would seat nobody, and an unopposed rule could then approve what those it
     * touches never saw. Known are the council's own list and what its members name for this project, since those are what
     * decides who is asked (spec §2.1).
     */
    #knownSubjects(council: string, { project, subjects }: Pick<Proposal, 'project' | 'subjects'>): void {
        const members = this.members(council).filter((m) => m.state !== 'removed');
        const known = new Set([...this.council(council)!.subjects, ...members.flatMap((m) => [...namedIn(m.subjects, project), ...namedIn(m.watches, project)])]);
        const strange = subjects.filter((s) => !known.has(s));
        if (!strange.length) return;
        const those = known.size ? `It knows ${[...known].join(', ')} for ${project}` : 'It knows none yet: its owner has to list them, or give its members some';
        throw new CouncilError(`This council does not know the subject ${strange.map((s) => `“${s}”`).join(', ')}, so nobody would be asked about it. ${those}`);
    }

    #charterRecord(w: LogWrite, council: Charter['council'], version: number, rules: NewCharter, person: string): Charter {
        const record = signRecord('charter', { ...rules, schema: 'council/charter.v1', protocol: 1, council, version }, w.secretKey);
        if (!record.owners.includes(person)) throw new CouncilError('The charter’s owners must include you');
        return record;
    }

    // --- Reading -----------------------------------------------------------------------------------------------------

    #all<T>(sql: string, ...values: (string | number | null)[]): T[] {
        // node:sqlite's rows have no prototype; a plain object is what the canonical form and a comparison know.
        return this.#db.prepare(sql).all(...values).map((row) => ({ ...row })) as T[];
    }

    #read<T>(sql: string, ...values: (string | number | null)[]): T | null {
        const row = this.#all<{ record: string }>(sql, ...values)[0];
        return row ? (JSON.parse(row.record) as T) : null;
    }

    #council(id: string): { slug: string; charter: Charter } {
        const council = this.council(id);
        if (!council) throw new CouncilError(`there is no council ${id} here`);
        return { slug: council.slug, charter: this.charter(id)! };
    }

    #proposal(council: string, ref: string): Proposal {
        const proposal = this.proposal(council, ref);
        if (!proposal) throw new CouncilError(`this council has no proposal ${ref}`);
        return proposal;
    }

    #member(council: string, member: string): Member | null { return this.members(council).find((m) => m.member === member && m.state !== 'removed') ?? null; }

    #named(council: string, member: string): Member {
        const m = this.#member(council, member);
        if (!m) throw new CouncilError(`${member} is not a member of this council`);
        return m;
    }

    #round(council: string, ref: string): RoundRow | null {
        return this.#rounds(council, ref).at(-1) ?? null;
    }

    /** Its rounds, with the end that really applies and the reason that really was, where an older Genie is given others (`AskedRecord`). */
    #rounds(council: string, ref: string): RoundRow[] {
        return this.#all<RoundRow & { asked: string | null; late: string | null }>(`SELECT r.*, a.moved_to, a.asked, (SELECT max(until) FROM asking WHERE council = r.council AND ref = r.ref AND round = r.number) AS late
            FROM rounds r LEFT JOIN rounds_asked a USING (council, ref, number) WHERE council = ? AND ref = ? ORDER BY number`, council, ref).map(({ asked: text, late, ...r }) => {
            const asked = text === null ? null : (JSON.parse(text) as AskedRecord), first_end = r.closes_at;
            return {
                ...r, first_end, closes_at: asked?.closes_at ?? r.moved_to ?? (r.result === null && late !== null && late > first_end ? late : first_end),
                extended_until: r.extended_until === r.moved_to ? null : r.extended_until, result: r.result !== null && asked?.reason ? JSON.stringify({ ...(JSON.parse(r.result) as RoundResult), reason: asked.reason }) : r.result,
            };
        });
    }

    #seats(council: string, ref: string, round: number): SeatRow[] {
        return this.#all<SeatRow>('SELECT nonce, member, tier, weight, silence_policy FROM petitions WHERE council = ? AND ref = ? AND round = ? ORDER BY rowid', council, ref, round);
    }

    #ballots(council: string, ref: string, round: number): StoredBallot[] {
        return this.#all<{ id: number; member: string; received_at: string; verified: number; record: string }>('SELECT * FROM ballots WHERE council = ? AND ref = ? AND round = ? ORDER BY id', council, ref, round)
            .map((r) => ({ ballot_id: r.id, member: r.member, received_at: r.received_at, verified: r.verified === 1, signed: JSON.parse(r.record) as SignedBallot }));
    }
}

const UNCONFIRMED = 'Genie cannot confirm who is signed in to Tynn right now, so this has to wait';

const namedIn = (named: Subjects, project: string): readonly string[] => (Object.hasOwn(named, project) ? named[project]! : []);

/** Whether this workstation signed that this member of this council is who it says, with the ballot key it says. */
function boundBy({ signature, ...body }: Admission, council: string, member: string, publicKey: string): boolean {
    return body.council === council && body.member === member && verifyText(canonicalize(body), signature, publicKey);
}

/** What the rule on who is asked looks at. */
type About = Pick<Proposal, 'project' | 'kind' | 'subjects' | 'touches'>;
interface Touched { readonly is: Member; readonly tier: 'required' | 'informed'; readonly because: readonly Why[] }
/** The names a proposer can pick from, in a line that stays short in a council with hundreds. */
const madeBy = (look: Look | null): string => {
    const made = look?.made ?? [], more = made.length - NAMED;
    return made.length ? ` Its members make: ${made.slice(0, NAMED).join(', ')}${more > 0 ? ` and ${more} more` : ''}.` : '';
};
const NAMED = 40;
const UNSEEN = { file: 'its workspace', why: 'could not be read' } as const;

/** Refused rather than done without the vote the charter asks for. */
function refuseWithoutVote(charter: Charter): void {
    if (charter.amendment === 'owners_and_council_vote') throw new CouncilError('This council’s charter asks for a council vote on a change of its rules, and Genie cannot take one yet');
}

/** A member's own settings as an event holds them: what is not given stays as it was. */
function settings(change: MemberSettings, now: Member | null, at: string) {
    const { weight = now?.weight ?? null, silence_policy = now?.silence_policy ?? null } = change;
    if (weight !== null && !(Number.isInteger(weight) && weight >= 0 && weight <= 1_000_000)) throw new CouncilError('a weight is a whole number from 0 to 1000000');
    if (silence_policy !== null && silence_policy !== 'escalate' && silence_policy !== 'proceed_and_notify') throw new CouncilError('a silence policy is escalate or proceed_and_notify');
    return { weight, silence_policy, subjects: change.subjects ?? now?.subjects ?? {}, watches: change.watches ?? now?.watches ?? {}, declared_at: change.subjects || change.watches ? at : now?.declared_at ?? null };
}
