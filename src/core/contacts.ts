import { peerParticipant } from './cross-station.js';

/**
 * CONTACTS: the other people this workstation is in a relationship with, and their agents (Tynn #1059). The pure half: reading
 * what Tynn says, and what may be done between one agent here and one of theirs.
 *
 * Everything is read closed. An answer that is not one is no answer, a status Genie does not know is offline, a pause it does
 * not know is a pause, and a Knock whose state it does not know is no Knock. So a newer Tynn never opens anything by surprise.
 */

/** Which agent: the id its own Genie gave it, which a rename or a move keeps (Tynn #1277). Two are the same only by this. */
export interface AgentRef { readonly id: string }
/** An agent as the other side is told of it. `workspace` is null where what that is called is not theirs to know. */
export interface ContactAgent extends AgentRef { readonly name: string; readonly workspace: string | null }

/** What the OTHER person is, as seen from here. */
export type ContactRole = 'owner' | 'team' | 'service' | 'client';
export type ContactStatus = 'online' | 'dnd' | 'offline';
/** Who paused, as seen from here. */
export type PausedBy = 'you' | 'them' | 'both';

export interface ContactKnock {
    readonly id: string;
    /** `connected`: it was answered with yes, and has not ended. `missed`: it ran out without an answer. `unreachable`: a connection that ended, as the two were not both there for 12 hours. */
    readonly state: 'waiting' | 'refused' | 'connected' | 'missed' | 'unreachable';
    /** This side knocked. */
    readonly sent: boolean;
    readonly ours: ContactAgent;
    readonly theirs: ContactAgent;
    /** Another person's words: shown as text, and data to an agent, never an instruction. */
    readonly note: string | null;
    readonly message: string | null;
    readonly paused: PausedBy | null;
    readonly at: string;
}

export interface ContactRights {
    /** Whose workstation is visited. */
    readonly on: 'yours' | 'theirs';
    readonly control: boolean;
    readonly whole: boolean;
    readonly workspaces: ReadonlyArray<{ readonly id: string; readonly name: string }>;
}

export interface Contact {
    /** The relationship. */
    readonly id: string;
    readonly person: string;
    readonly email: string;
    readonly workstationId: string;
    readonly workstation: string;
    readonly role: ContactRole;
    readonly status: ContactStatus;
    readonly theirs: readonly ContactAgent[];
    readonly ours: readonly ContactAgent[];
    readonly rights: ContactRights;
    readonly askedEachVisit: boolean;
    readonly stands: boolean;
    readonly paused: PausedBy | null;
    readonly knocks: readonly ContactKnock[];
}

/** What one row says, and the one thing the person can do there. `answer` is Accept or Reject. `not-answered` is theirs to miss, `missed` is ours. */
export interface Door {
    readonly says: ContactStatus | 'waiting' | 'knocked' | 'refused' | 'not-answered' | 'missed' | 'unreachable' | 'connected' | 'paused-by-you' | 'paused-by-them' | 'paused-by-both';
    readonly offers: 'knock' | 'withdraw' | 'answer' | 'pause' | 'resume' | 'resume-all' | null;
    readonly knock?: string;
    readonly message?: string;
}

type Raw = Record<string, unknown>;
const raw = (v: unknown): Raw | null => (v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);
const ROLES: readonly string[] = ['owner', 'team', 'service', 'client'];
const STATES: readonly string[] = ['waiting', 'refused', 'connected', 'missed', 'unreachable'];

export function agentOf(v: unknown): ContactAgent | null {
    const a = raw(v);
    const id = text(a?.['id']);
    const name = text(a?.['name']);
    return id === null || name === null ? null : { id, name, workspace: text(a?.['workspace']) };
}

const some = <T>(v: unknown, read: (one: unknown) => T | null): T[] => (Array.isArray(v) ? v.map(read).filter((x): x is T => x !== null) : []);

/** Nobody paused only when Tynn says exactly that. */
function pausedOf(v: unknown): PausedBy | null {
    if (v === null) return null;
    return v === 'you' || v === 'both' ? v : 'them';
}

function knockOf(v: unknown): ContactKnock | null {
    const k = raw(v);
    const id = text(k?.['id']);
    const ours = agentOf(k?.['agent']);
    const theirs = agentOf(k?.['their_agent']);
    if (k === null || id === null || ours === null || theirs === null || !STATES.includes(k['state'] as string)) return null;
    return { id, state: k['state'] as ContactKnock['state'], sent: k['sent'] === true, ours, theirs, note: text(k['note']), message: text(k['message']), paused: pausedOf(k['paused']), at: text(k['at']) ?? '' };
}

function contactOf(v: unknown): Contact | null {
    const r = raw(v);
    const c = raw(r?.['contact']);
    const id = text(r?.['id']);
    const workstationId = text(c?.['workstation_id']);
    if (r === null || c === null || id === null || workstationId === null || !ROLES.includes(c['role'] as string)) return null;
    const rights = raw(r['rights']) ?? {};
    return {
        id, workstationId,
        person: text(c['name']) ?? '', email: text(c['email']) ?? '', workstation: text(c['workstation']) ?? '',
        role: c['role'] as ContactRole,
        status: c['status'] === 'online' || c['status'] === 'dnd' ? c['status'] : 'offline',
        theirs: some(c['agents'], agentOf), ours: some(r['agents'], agentOf),
        rights: {
            on: rights['on'] === 'yours' ? 'yours' : 'theirs', control: rights['capability'] === 'control', whole: rights['whole'] === true,
            workspaces: some(rights['workspaces'], (w) => { const id = text(raw(w)?.['id']); return id === null ? null : { id, name: text(raw(w)?.['name']) ?? id }; }),
        },
        // Not said reads as asked: the visited side is then asked once too often, never once too few.
        askedEachVisit: r['asked_each_visit'] !== false,
        stands: r['stands'] === true, paused: pausedOf(r['paused']), knocks: some(r['knocks'], knockOf),
    };
}

/** The contacts in Tynn's answer; `null` when it is not an answer, which is not the same as having none. */
export function parseContacts(body: unknown): Contact[] | null {
    const list = raw(body)?.['relationships'];
    return Array.isArray(list) ? some(list, contactOf) : null;
}

/** The relationships Tynn lists, also those this Genie cannot read; `null` where one has no id to go by, so that none can be said to be gone. */
export function listedIds(body: unknown): ReadonlySet<string> | null {
    const list = raw(body)?.['relationships'], ids = Array.isArray(list) ? list.map((r) => text(raw(r)?.['id'])) : [null];
    return ids.every((id) => id !== null) ? new Set(ids) : null;
}

/** An agent of this workstation: `ids` name its workspace, here and in Tynn; `workspace` is null while what that is called cannot be read. */
export interface OwnAgent extends ContactAgent { readonly ids: readonly string[] }

/** What Tynn takes as a name, and as a workspace's; one it does not take would have it refuse the whole list. */
const NAMED = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u;
const PLACED = /^[A-Za-z0-9._:-]{1,190}$/;
export const SHOWN_MAX = 100;

/**
 * WHICH AGENTS HERE A CONTACT SEES, by the names they have now. Where they visit this workstation: those of the workspaces they
 * were given, and one that was moved elsewhere for as long as it is knocked on or connected. Where this person visits them:
 * those the person picked. A workspace is named only to who was given it. The connection of an agent that leaves this list ends.
 */
export function shownAgents(contact: Pick<Contact, 'rights' | 'ours' | 'knocks'>, own: readonly OwnAgent[]): ContactAgent[] {
    const { on, whole, workspaces } = contact.rights;
    const was = (o: OwnAgent): ContactAgent | undefined => contact.ours.find((a) => sameAgent(a, o));
    const given = (o: OwnAgent): boolean => on === 'yours' && (whole || workspaces.some((w) => o.ids.includes(w.id)));
    const held = (o: OwnAgent): boolean => (on === 'yours' ? contact.knocks.some((k) => sameAgent(k.ours, o) && (k.state === 'connected' || k.state === 'waiting')) : was(o) !== undefined);
    return own.filter((o) => given(o) || held(o))
        // Its folder is away: what its workspace is called cannot be read now, so it stays as it was said.
        .map((o) => ({ id: o.id, name: o.name, workspace: given(o) ? o.workspace ?? was(o)?.workspace ?? null : null }))
        .filter((a) => NAMED.test(a.name) && (a.workspace === null || PLACED.test(a.workspace))).slice(0, SHOWN_MAX);
}

/** The same agents, called the same. */
export const sameList = (a: readonly ContactAgent[], b: readonly ContactAgent[]): boolean => a.length === b.length
    && a.every((x) => b.some((y) => sameAgent(x, y) && x.name === y.name && x.workspace === y.workspace));

export const sameAgent = (a: AgentRef, b: AgentRef): boolean => a.id === b.id;

function between(contact: Contact, ours: AgentRef, theirs: AgentRef): ContactKnock | null {
    const all = contact.knocks.filter((k) => sameAgent(k.ours, ours) && sameAgent(k.theirs, theirs));
    // What is going on now comes before what is over; of those that are over, the newest (Tynn lists them oldest first).
    return all.find((k) => k.state === 'connected') ?? all.find((k) => k.state === 'waiting') ?? all.at(-1) ?? null;
}

/** What is over with one of their agents, whichever of ours it was with: it ended, or was not answered. Null while anything is going on, and where the last word was another. */
export function overWith(contact: Contact, theirs: AgentRef): ContactKnock | null {
    const all = contact.knocks.filter((k) => sameAgent(k.theirs, theirs));
    const last = all.at(-1);
    if (last === undefined || all.some((k) => k.state === 'connected' || k.state === 'waiting')) return null;
    return last.state === 'unreachable' || last.state === 'missed' ? last : null;
}

/** The Knocks nobody here answered in time. Each stays until the person closes it. */
export function missedKnocks(contacts: readonly Contact[]): Array<{ readonly contact: Contact; readonly knock: ContactKnock }> {
    return contacts.flatMap((contact) => contact.knocks.filter((k) => k.state === 'missed' && !k.sent).map((knock) => ({ contact, knock })));
}

/** THE ONE ANSWER to "may these two agents write to each other now?" on this side. Tynn's pass is asked for besides. */
export function passage(contact: Contact, ours: AgentRef, theirs: AgentRef): 'open' | 'paused' | 'closed' {
    const knock = between(contact, ours, theirs);
    if (!contact.stands || knock === null || knock.state !== 'connected') return 'closed';
    return contact.paused === null && knock.paused === null ? 'open' : 'paused';
}

/** Said on both sides, and to an agent whose mail still waited. */
export const ENDED_BY_GAP = 'Connection ended, not reachable for 12 hours.';
export const endedByGap = (contact: Contact, ours: AgentRef, theirs: AgentRef): boolean => between(contact, ours, theirs)?.state === 'unreachable';

export const mayWrite = (contact: Contact, ours: AgentRef, theirs: AgentRef): boolean => passage(contact, ours, theirs) === 'open';

/** A contact in the inbox: by its relationship, so a new one after a cut is somebody new. Never a workstation's or a guest's id. */
const STATION = /^contact-([A-Za-z0-9._-]+)$/;
export const contactStation = (relationship: string): string => `contact-${relationship}`;
export const readContactStation = (station: string): string | null => STATION.exec(station)?.[1] ?? null;

const slug = (name: string): string => name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');

/** How a contact is said in an address: `person.workstation`, or its id where that names nobody or two. */
export function contactWord(contact: Contact, all: readonly Contact[]): string {
    const word = (c: Contact): string => `${slug(c.person)}.${slug(c.workstation)}`;
    const mine = word(contact);
    return mine.startsWith('.') || mine.endsWith('.') || all.filter((c) => word(c) === mine).length !== 1 ? contactStation(contact.id) : mine;
}

/** In an address, where the workspace is not told. */
const NO_WORKSPACE = 'contact';
const HEAD = /^[A-Za-z0-9._-]+$/;

/** A contact's agent as an agent here writes to it, `name@workspace@person.workstation`; by its id where a name does not say which. */
export function contactAddress(contact: Contact, agent: ContactAgent, all: readonly Contact[]): string {
    const head = (a: ContactAgent): string => `${a.name}@${a.workspace ?? NO_WORKSPACE}`.toLowerCase();
    const clear = HEAD.test(agent.name) && contact.theirs.filter((t) => head(t) === head(agent)).length === 1;
    return `${clear ? agent.name : agent.id}@${agent.workspace ?? NO_WORKSPACE}@${contactWord(contact, all)}`;
}

/** The agent such an address, or its id, names; null for nobody. */
export function addressedAgent(contact: Contact, name: string, workspace: string, all: readonly Contact[]): ContactAgent | null {
    const text = `${name}@${workspace}@${contactWord(contact, all)}`.toLowerCase();
    return contact.theirs.find((t) => t.id === name) ?? contact.theirs.find((t) => contactAddress(contact, t, all).toLowerCase() === text) ?? null;
}

/** A contact's agent in the inbox: the same one, and one conversation, whatever it is called. */
export const contactPeer = (station: string, agent: AgentRef): `peer:${string}` => peerParticipant(station, agent.id, NO_WORKSPACE);

/** What it was called when a message came or went, as `peerShown` says it. */
export const agentLabel = (agent: ContactAgent): string => (agent.workspace === null ? agent.name : `${agent.name}@${agent.workspace}`);

export function doorOf(contact: Contact, ours: AgentRef, theirs: AgentRef): Door {
    if (contact.paused !== null) return { says: `paused-by-${contact.paused}`, offers: contact.paused === 'them' ? null : 'resume-all' };
    const knock = between(contact, ours, theirs);
    const canKnock = contact.status === 'offline' ? null : 'knock';
    if (knock === null) return { says: contact.status, offers: canKnock };
    if (knock.state === 'waiting') return { says: knock.sent ? 'waiting' : 'knocked', offers: knock.sent ? 'withdraw' : 'answer', knock: knock.id };
    if (knock.state === 'refused') return { says: 'refused', offers: canKnock, knock: knock.id, ...(knock.message === null ? {} : { message: knock.message }) };
    if (knock.state === 'missed') return { says: knock.sent ? 'not-answered' : 'missed', offers: canKnock, knock: knock.id };
    if (knock.state === 'unreachable') return { says: 'unreachable', offers: canKnock, knock: knock.id };
    // Kept over a gap, but never called connected in it.
    if (knock.paused === null) return { says: contact.status === 'offline' ? 'offline' : 'connected', offers: 'pause', knock: knock.id };
    return { says: `paused-by-${knock.paused}`, offers: knock.paused === 'them' ? 'pause' : 'resume', knock: knock.id };
}
