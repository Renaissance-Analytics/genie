import { randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
    CouncilError, approachDigest, canonicalize, keyIdOf, signRecord, signText, tally, validateRecord, verifyRecord, verifyText,
    type Charter, type Proposal, type RoundResult, type SignedBallot, type SilencePolicy, type TallyResult, type Verdict, type Workflow,
} from '../core/council/index.js';
import { CouncilLog, RecordedRefusal, type CouncilEvent, type LogCheck, type LogTables, type LogWrite } from './council-log.js';
import type { Keychain } from './keychain.js';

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
 * Not here: signing a ballot as its member and scanning for secrets (#865), telling anyone (#866), an owner's ballot and
 * decision (#867).
 */

export type CouncilOwner = { readonly kind: 'person'; readonly id: string } | { readonly kind: 'none' } | { readonly kind: 'unknown' };

export interface CouncilPorts {
    readonly file: string;
    readonly keychain: Pick<Keychain, 'get' | 'set'>;
    /** Whether Genie has this agent. */
    registered(agent: string): boolean;
    /** The person signed in to Genie, whose agents these are. */
    owner(): CouncilOwner;
    now?(): number;
    log?(line: string): void;
}

export type NewCharter = Omit<Charter, 'schema' | 'protocol' | 'council' | 'version' | 'key_id' | 'signature'>;
export type NewWorkflow = Omit<Workflow, 'schema' | 'version' | 'key_id' | 'signature'>;
export type NewProposal = Omit<Proposal, 'schema' | 'must_understand' | 'ref' | 'council' | 'state' | 'round' | 'flags'>;
/** What a member declares it depends on, per project. */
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
    readonly subjects: Subjects;
    /** When it last declared its subjects. */
    readonly declared_at: string | null;
    readonly state: 'active' | 'suspended' | 'removed';
    readonly admission: Admission;
}

interface MemberSettings { readonly weight?: number; readonly silence_policy?: SilencePolicy; readonly subjects?: Subjects }
export interface NewMember extends MemberSettings { readonly agent: string; readonly ballot_key?: string }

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
    CREATE TABLE IF NOT EXISTS members (council TEXT NOT NULL, member TEXT NOT NULL, owner TEXT NOT NULL, weight INTEGER, silence_policy TEXT, subjects TEXT NOT NULL, declared_at TEXT,
        state TEXT NOT NULL CHECK (state IN ('active', 'suspended', 'removed')), admission TEXT NOT NULL, PRIMARY KEY (council, member));
    CREATE TABLE IF NOT EXISTS proposals (council TEXT NOT NULL, ref TEXT NOT NULL, project TEXT NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY (council, ref));
    CREATE TABLE IF NOT EXISTS rounds (council TEXT NOT NULL, ref TEXT NOT NULL, number INTEGER NOT NULL, digest TEXT NOT NULL, approach TEXT NOT NULL, opened_at TEXT NOT NULL, closes_at TEXT NOT NULL,
        extended_until TEXT, charter_version INTEGER NOT NULL, workflow_version INTEGER NOT NULL, result TEXT, PRIMARY KEY (council, ref, number));
    CREATE TABLE IF NOT EXISTS petitions (council TEXT NOT NULL, nonce TEXT NOT NULL, ref TEXT NOT NULL, round INTEGER NOT NULL, member TEXT NOT NULL, tier TEXT NOT NULL,
        weight INTEGER NOT NULL, silence_policy TEXT NOT NULL, PRIMARY KEY (council, nonce), UNIQUE (council, ref, round, member));
    CREATE TABLE IF NOT EXISTS ballots (id INTEGER PRIMARY KEY, council TEXT NOT NULL, ref TEXT NOT NULL, round INTEGER NOT NULL, member TEXT NOT NULL, message_id TEXT NOT NULL, received_at TEXT NOT NULL,
        verified INTEGER NOT NULL, record TEXT NOT NULL, UNIQUE (council, message_id));
`;

interface RoundRow {
    readonly number: number; readonly digest: string; readonly closes_at: string; readonly extended_until: string | null;
    readonly charter_version: number; readonly workflow_version: number; readonly result: string | null;
}
interface SeatRow { readonly nonce: string; readonly member: string; readonly tier: 'required' | 'informed'; readonly weight: number; readonly silence_policy: SilencePolicy }

/** One event, onto the tables. It reads nothing but the event and the tables, so a replay always comes to the same. */
function apply(db: DatabaseSync, { type, council, at, body }: CouncilEvent): void {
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
            break;
        }
        case 'member.admitted': {
            const admission = b.admission! as Admission;
            run('INSERT OR REPLACE INTO members VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', council, admission.member, admission.owner, b.weight!, b.silence_policy!, json(b.subjects), b.declared_at!, 'active', json(admission));
            break;
        }
        case 'member.updated':
            run('UPDATE members SET weight = ?, silence_policy = ?, subjects = ?, declared_at = ? WHERE council = ? AND member = ?', b.weight!, b.silence_policy!, json(b.subjects), b.declared_at!, council, b.member!);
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
        case 'round.opened':
            run('INSERT INTO rounds VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, NULL)', council, b.ref!, b.number!, b.digest!, b.approach!, at, b.closes_at!, b.charter_version!, b.workflow_version!);
            for (const s of b.seats! as SeatRow[]) run('INSERT INTO petitions VALUES (?, ?, ?, ?, ?, ?, ?, ?)', council, s.nonce, b.ref!, b.number!, s.member, s.tier, s.weight, s.silence_policy);
            proposal({ state: 'round_open', round: b.number, approach: b.approach });
            break;
        case 'round.extended':
            run('UPDATE rounds SET extended_until = ? WHERE council = ? AND ref = ? AND number = ?', b.until!, council, b.ref!, b.number!);
            break;
        case 'round.closed': {
            const result = b.result! as RoundResult;
            run('UPDATE rounds SET result = ? WHERE council = ? AND ref = ? AND number = ?', json(result), council, b.ref!, b.number!);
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

const TABLES: LogTables = { schema: SCHEMA, names: ['councils', 'charters', 'workflows', 'members', 'proposals', 'rounds', 'petitions', 'ballots'], apply };

const HOUR = 3_600_000;
const BASE32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
function ulid(at: number): string {
    let value = (BigInt(at) << 80n) | BigInt(`0x${randomBytes(10).toString('hex')}`);
    let out = '';
    for (let i = 0; i < 26; i += 1) { out = BASE32[Number(value & 31n)]! + out; value >>= 5n; }
    return out;
}
const slugOf = (name: string): string => name.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'council';
const instant = (ms: number): string => new Date(ms).toISOString().replace('.000Z', 'Z');

export class CouncilStore {
    readonly #db: DatabaseSync;
    readonly #log: CouncilLog;
    readonly #ports: CouncilPorts;

    private constructor(db: DatabaseSync, ports: CouncilPorts) {
        this.#db = db;
        this.#ports = ports;
        this.#log = new CouncilLog(db, { keychain: ports.keychain, tables: TABLES, now: () => (ports.now ?? Date.now)(), log: ports.log ?? (() => {}) });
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
    publicKey(): Promise<string | null> { return this.#log.publicKey(); }
    events(): ReturnType<CouncilLog['headers']> { return this.#log.headers(); }

    // --- What is kept ------------------------------------------------------------------------------------------------

    councils(): readonly Council[] {
        return this.#all<Council & { subjects: string }>('SELECT * FROM councils ORDER BY rowid').map((row) => ({ ...row, subjects: JSON.parse(row.subjects) as string[] }));
    }

    council(id: string): Council | null { return this.councils().find((c) => c.id === id) ?? null; }

    /** One version of a council's charter; the current one without `version`. */
    charter(council: string, version?: number): Charter | null {
        return this.#record<Charter>('SELECT record FROM charters WHERE council = ? AND version = coalesce(?, (SELECT max(version) FROM charters WHERE council = ?))', council, version ?? null, council);
    }

    workflow(council: string, project: string, kind: string, version?: number): Workflow | null {
        return this.#record<Workflow>('SELECT record FROM workflows WHERE council = ? AND project = ? AND kind = ? AND (? IS NULL OR version = ?) ORDER BY version DESC LIMIT 1', council, project, kind, version ?? null, version ?? null);
    }

    /** Its members, and those who were: see `state`. */
    members(council: string): readonly Member[] {
        return this.#all<Member & { council: string; subjects: string; admission: string }>('SELECT * FROM members WHERE council = ? ORDER BY rowid', council)
            .map(({ council: _, ...row }) => ({ ...row, subjects: JSON.parse(row.subjects) as Subjects, admission: JSON.parse(row.admission) as Admission }));
    }

    proposal(council: string, ref: string): Proposal | null {
        return this.#record<Proposal>('SELECT record FROM proposals WHERE council = ? AND ref = ?', council, ref);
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
            const base = slugOf(input.name);
            // change-council's refs start so; one of ours must never pass for one of its.
            if (base === 'cc' || base.startsWith('cc-')) throw new CouncilError('A council’s name cannot start with “cc”: those refs are change-council’s');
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

    amendCharter(council: string, rules: NewCharter): Promise<Charter> {
        return this.#log.write((w) => {
            const { person, charter } = this.#asOwner(council);
            refuseWithoutVote(charter);
            const record = this.#charterRecord(w, charter.council, charter.version + 1, rules, person);
            w.emit('charter.set', council, { record });
            return record;
        });
    }

    /** How one project runs one kind of proposal. A new version each time; a round keeps the one it opened under. */
    setWorkflow(council: string, rules: NewWorkflow): Promise<Workflow> {
        return this.#log.write((w) => {
            const { charter } = this.#asOwner(council);
            const now = this.workflow(council, rules.project, rules.kind);
            if (now) refuseWithoutVote(charter);
            const record = signRecord('workflow', { ...rules, schema: 'council/workflow.v1', version: (now?.version ?? 0) + 1 }, w.secretKey);
            w.emit('workflow.set', council, { record });
            return record;
        });
    }

    setSteward(council: string, member: string | null): Promise<void> {
        return this.#log.write((w) => {
            this.#asOwner(council);
            if (member !== null) this.#standing(w, council, member);
            w.emit('council.steward', council, { steward: member });
        });
    }

    admit(council: string, input: NewMember): Promise<Member> {
        return this.#log.write((w) => {
            const { person } = this.#asOwner(council);
            const { agent } = input;
            if (!this.#ports.registered(agent)) throw new CouncilError(`${agent} is not an agent registered in Genie on this workstation`);
            if (this.members(council).some((m) => m.member === agent && m.state !== 'removed')) throw new CouncilError(`${agent} is already a member`);
            if (input.ballot_key !== undefined) keyIdOf(input.ballot_key);
            const body = {
                schema: 'genie/council-admission.v1' as const, council, member: agent, owner: person, ballot_key: input.ballot_key ?? null, admitted_at: w.at, key_id: keyIdOf(w.publicKey),
            };
            const admission: Admission = { ...body, signature: signText(canonicalize(body), w.secretKey) };
            w.emit('member.admitted', council, { admission, ...settings(input, null, w.at) });
            return this.#member(council, agent)!;
        });
    }

    updateMember(council: string, member: string, change: MemberSettings): Promise<Member> {
        return this.#log.write((w) => {
            this.#asOwner(council);
            const now = this.#member(council, member);
            if (!now) throw new CouncilError(`${member} is not a member of this council`);
            w.emit('member.updated', council, { member, ...settings(change, now, w.at) });
            return this.#member(council, member)!;
        });
    }

    removeMember(council: string, member: string): Promise<void> {
        return this.#log.write((w) => {
            this.#asOwner(council);
            if (!this.#member(council, member)) throw new CouncilError(`${member} is not a member of this council`);
            w.emit('member.removed', council, { member });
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
        return this.#log.write((w) => {
            const { slug, charter } = this.#council(council);
            const person = this.#ports.owner();
            if (!(person.kind === 'person' && person.id === input.initiator && charter.owners.includes(person.id))) this.#standing(w, council, input.initiator);
            if (!this.workflow(council, input.project, input.kind)) throw new CouncilError(`this council has no workflow for ${input.kind} in ${input.project}`);
            const n = this.#all('SELECT 1 FROM proposals WHERE council = ?', council).length + 1;
            const record: Proposal = {
                ...input, schema: 'council/proposal.v1', council, ref: `${slug}-${String(n).padStart(4, '0')}`, state: 'draft',
                flags: { approved_unopposed: false, approved_with_notes: false, blocking_below_threshold: false },
            };
            const problems = validateRecord('proposal', record);
            if (problems.length) throw new CouncilError('this proposal cannot be kept', problems);
            w.emit('proposal.created', council, { record });
            return record;
        });
    }

    /**
     * Opens the next round: the approach frozen by its digest, a nonce for each member asked, and the charter, workflow,
     * weights and silence policies of this moment, which no later change reaches. A round after the first needs the
     * initiator's new approach.
     */
    openRound(council: string, ref: string, input: { readonly approach?: string; readonly members: readonly { readonly member: string; readonly tier: 'required' | 'informed' }[] }): Promise<OpenedRound> {
        return this.#log.write((w) => {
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
                seats: members.map(({ member, tier, is }) => ({
                    member, tier, nonce: randomBytes(8).toString('hex'), weight: is.weight ?? charter.default_weight, silence_policy: is.silence_policy ?? charter.default_silence_policy,
                })),
            });
            return opened;
        });
    }

    /**
     * A ballot the host received DIRECTLY from its member and signed with the member's key; the caller answers for that.
     * One whose signature does not hold is kept, marked, and never counted, as is one for another round (the tally says so).
     */
    recordBallot(input: { readonly message_id: string; readonly signed: SignedBallot }): Promise<{ readonly ballot_id: number; readonly verified: boolean }> {
        return this.#log.write((w) => {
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
        });
    }

    /** What the open round comes to now, recorded when it is extended or closes. A closed round is given back as it was. */
    settle(council: string, ref: string): Promise<TallyResult> {
        return this.#log.write((w) => {
            const proposal = this.#proposal(council, ref);
            const round = this.#round(council, ref);
            if (!round) throw new CouncilError(`${ref} has had no round`);
            const result = tally({
                charter: this.charter(council, round.charter_version)!, workflow: this.workflow(council, proposal.project, proposal.kind, round.workflow_version)!, proposal,
                round: { number: round.number, digest: round.digest, closes_at: round.closes_at, extended_until: round.extended_until, result: round.result === null ? null : (JSON.parse(round.result) as RoundResult) },
                seats: this.#seats(council, ref, round.number).map((s) => ({ ...s, delivery: 'delivered' })),
                ballots: this.#ballots(council, ref, round.number).map(({ ballot_id, member, verified, signed }) => ({ ballot_id, member, verified, ballot_seq: signed.ballot_seq, signed_at: signed.signed_at, ballot: signed.ballot })),
                declarations: this.members(council).filter((m) => m.state === 'active').map(({ member, declared_at }) => ({ member, declared_at })),
                now: w.at,
            });
            if (result.status === 'extended') w.emit('round.extended', council, { ref, number: round.number, until: result.until });
            if (result.status === 'closed' && round.result === null) w.emit('round.closed', council, { ref, number: round.number, result: result.result });
            return result;
        });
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
        if (!this.#ports.registered(member.member)) return 'it is no longer registered in Genie';
        return owner.kind === 'person' && owner.id === member.owner ? null : 'its owner is not signed in to Genie';
    }

    /** Records a member's suspension or return, if its proof says otherwise than its state does; gives why it is suspended. */
    #settleStanding(w: LogWrite, council: string, m: Member): string | null {
        const { signature, ...body } = m.admission;
        const signed = body.council === council && body.member === m.member && body.owner === m.owner && verifyText(canonicalize(body), signature, w.publicKey);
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

    #record<T>(sql: string, ...values: (string | number | null)[]): T | null {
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

    #round(council: string, ref: string): RoundRow | null {
        return this.#all<RoundRow>('SELECT * FROM rounds WHERE council = ? AND ref = ? ORDER BY number DESC LIMIT 1', council, ref)[0] ?? null;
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

/** Refused rather than done without the vote the charter asks for. */
function refuseWithoutVote(charter: Charter): void {
    if (charter.amendment === 'owners_and_council_vote') throw new CouncilError('This council’s charter asks for a council vote on a change of its rules, and Genie cannot take one yet');
}

/** A member's own settings as an event holds them: what is not given stays as it was. */
function settings(change: MemberSettings, now: Member | null, at: string) {
    const { weight = now?.weight ?? null, silence_policy = now?.silence_policy ?? null } = change;
    if (weight !== null && !(Number.isInteger(weight) && weight >= 0 && weight <= 1_000_000)) throw new CouncilError('a weight is a whole number from 0 to 1000000');
    if (silence_policy !== null && silence_policy !== 'escalate' && silence_policy !== 'proceed_and_notify') throw new CouncilError('a silence policy is escalate or proceed_and_notify');
    return { weight, silence_policy, subjects: change.subjects ?? now?.subjects ?? {}, declared_at: change.subjects ? at : now?.declared_at ?? null };
}
