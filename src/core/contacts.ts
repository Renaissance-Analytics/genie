/**
 * CONTACTS: the other people this workstation is in a relationship with, and their agents (Tynn #1059). The pure half: reading
 * what Tynn says, and what may be done between one agent here and one of theirs.
 *
 * Everything is read closed. An answer that is not one is no answer, a status Genie does not know is offline, a pause it does
 * not know is a pause, and a Knock whose state it does not know is no Knock. So a newer Tynn never opens anything by surprise.
 */

/** An agent as the other person's workstation names it: its name and its workspace. */
export interface ContactAgent { readonly name: string; readonly workspace: string }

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

function agentOf(v: unknown): ContactAgent | null {
    const a = raw(v);
    const name = text(a?.['name']);
    const workspace = text(a?.['workspace']);
    return name === null || workspace === null ? null : { name, workspace };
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

/** An agent of this workstation: `ids` name its workspace, here and in Tynn; `workspace` is null while what that is called cannot be read. */
export interface OwnAgent { readonly name: string; readonly workspace: string | null; readonly ids: readonly string[] }

/** What Tynn takes as a name; one it does not take would have it refuse the whole list. */
const NAMED = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u;
const PLACED = /^[A-Za-z0-9._:-]{1,190}$/;
export const SHOWN_MAX = 100;

/**
 * WHICH AGENTS HERE A CONTACT SEES. Where they visit this workstation: those of the workspaces they were given. Otherwise only
 * those the person showed them, less the ones that are gone. The connection of an agent that leaves this list ends, so one
 * whose workspace cannot be named now stays as it is.
 */
export function shownAgents(contact: Contact, own: readonly OwnAgent[]): ContactAgent[] {
    const kept = contact.ours.filter((a) => own.some((o) => o.name === a.name && (o.workspace ?? a.workspace) === a.workspace));
    if (contact.rights.on !== 'yours') return kept;
    const given = own.filter((o) => contact.rights.whole || contact.rights.workspaces.some((w) => o.ids.includes(w.id)));
    const unnamed = kept.filter((k) => given.some((g) => g.workspace === null && g.name === k.name));
    const all = [...unnamed, ...given.flatMap(({ name, workspace }) => (workspace !== null && NAMED.test(name) && PLACED.test(workspace) ? [{ name, workspace }] : []))];
    return all.filter((a, i) => all.findIndex((b) => sameAgent(a, b)) === i).slice(0, SHOWN_MAX);
}

export const sameAgents = (a: readonly ContactAgent[], b: readonly ContactAgent[]): boolean => a.length === b.length && a.every((x) => b.some((y) => sameAgent(x, y)));

export const sameAgent = (a: ContactAgent, b: ContactAgent): boolean => a.name === b.name && a.workspace === b.workspace;

function between(contact: Contact, ours: ContactAgent, theirs: ContactAgent): ContactKnock | null {
    const all = contact.knocks.filter((k) => sameAgent(k.ours, ours) && sameAgent(k.theirs, theirs));
    // What is going on now comes before what is over; of those that are over, the newest (Tynn lists them oldest first).
    return all.find((k) => k.state === 'connected') ?? all.find((k) => k.state === 'waiting') ?? all.at(-1) ?? null;
}

/** The Knocks nobody here answered in time. Each stays until the person closes it. */
export function missedKnocks(contacts: readonly Contact[]): Array<{ readonly contact: Contact; readonly knock: ContactKnock }> {
    return contacts.flatMap((contact) => contact.knocks.filter((k) => k.state === 'missed' && !k.sent).map((knock) => ({ contact, knock })));
}

/** THE ONE ANSWER to "may these two agents write to each other now?" on this side. Tynn's pass is asked for besides. */
export function passage(contact: Contact, ours: ContactAgent, theirs: ContactAgent): 'open' | 'paused' | 'closed' {
    const knock = between(contact, ours, theirs);
    if (!contact.stands || knock === null || knock.state !== 'connected') return 'closed';
    return contact.paused === null && knock.paused === null ? 'open' : 'paused';
}

/** Said on both sides, and to an agent whose mail still waited. */
export const ENDED_BY_GAP = 'Connection ended, not reachable for 12 hours.';
export const endedByGap = (contact: Contact, ours: ContactAgent, theirs: ContactAgent): boolean => between(contact, ours, theirs)?.state === 'unreachable';

export const mayWrite = (contact: Contact, ours: ContactAgent, theirs: ContactAgent): boolean => passage(contact, ours, theirs) === 'open';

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

export function doorOf(contact: Contact, ours: ContactAgent, theirs: ContactAgent): Door {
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
