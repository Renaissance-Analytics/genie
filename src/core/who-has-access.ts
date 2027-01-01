/**
 * WHO HAS ACCESS TO THIS MACHINE (Tynn #1292; the owner, 2026-12-24: "a page in the Settings and only for the machine that genie
 * is installed on, not for managing all machines. That is in tynn only"). What Tynn says of the machine this Genie runs on:
 * its people and its share links, each with what they reach. Read here into what the page shows; nothing is guessed.
 */

export interface Reach { readonly whole: boolean; readonly workspaceIds: readonly string[] }

export interface PersonWithAccess extends Reach {
    readonly id: string;
    /** How it is taken away: a share, or an invite by email accepted before Tynn made a share of it. */
    readonly by: 'share' | 'invite';
    readonly name: string | null;
    readonly email: string | null;
    readonly onlyLooks: boolean;
    readonly since: string | null;
    /** On the list, and not let in yet: their access does not count until the owner lets them in, on Tynn (Tynn #1117). */
    readonly notLetIn: boolean;
    /** Their access names several workspaces, and Genie lets nobody in with that yet: letting them in would not help. */
    readonly several: boolean;
}

export interface LinkWithAccess extends Reach {
    readonly id: string;
    readonly onlyLooks: boolean;
    readonly endsAt: string | null;
    /** `opened`: somebody took it (a Tynn whose links last says who); `in-use`: it is being used, as far as Tynn knows. */
    readonly state: 'unopened' | 'opened' | 'in-use';
    readonly holder: string | null;
}

export interface MachineAccess {
    readonly name: string;
    /** Tynn runs it (`true`), it is somebody's own computer (`false`), or Tynn did not say (`null`): then nothing is offered that only fits one. */
    readonly cloud: boolean | null;
    readonly held: 'locked' | 'suspended' | null;
    readonly people: readonly PersonWithAccess[];
    readonly links: readonly LinkWithAccess[];
}

/** Being added again (Tynn #1790): the sign-in in the browser is waited for, or it is being added now. */
export type AddAgainStep = { readonly step: 'browser'; readonly url: string } | { readonly step: 'now' };
/** `why`: it was not added after its sign-in. `said`: the last sign-in was not taken, and another is waited for. */
export interface AddingAgain { readonly adding?: AddAgainStep; readonly why?: string; readonly said?: string }

/** One read. `tynnUrl`: this machine's page on Tynn, or its list of machines when Tynn did not name one. */
export type AccessReading =
    | { readonly state: 'signed-out' }
    | { readonly state: 'not-registered'; readonly why: string }
    /** `tooOld`: Tynn answers, but no longer this Genie. */
    | { readonly state: 'offline'; readonly why: string; readonly tooOld?: true }
    /** Taken off Tynn, here or there (Tynn #1293): it stays off until somebody adds it again. */
    | ({ readonly state: 'removed'; readonly tynnUrl: string } & AddingAgain)
    | { readonly state: 'not-shown'; readonly tynnUrl: string }
    /** A Tynn that cannot say everybody yet: its share links are all there is to show. */
    | { readonly state: 'links-only'; readonly tynnUrl: string; readonly links: readonly LinkWithAccess[] }
    | { readonly state: 'read'; readonly tynnUrl: string; readonly machine: MachineAccess };

export type AccessAnswer = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface NewLinkInput { readonly workspaceId: string | null; readonly capability: 'control' | 'readonly'; readonly expiresInDays: number }
export type NewLinkAnswer = { readonly ok: true; readonly url: string; readonly link: LinkWithAccess } | { readonly ok: false; readonly reason: string };

/** What the page asks: this machine's own window only, never another machine's, a phone's or an agent's. */
export interface WhoHasAccessApi {
    read(): Promise<AccessReading>;
    newLink(input: NewLinkInput): Promise<NewLinkAnswer>;
    endLink(linkId: string): Promise<AccessAnswer>;
    takeAway(person: Pick<PersonWithAccess, 'id' | 'by'>): Promise<AccessAnswer>;
    /** Everybody is cut off, and only Tynn unlocks it. Never a cloud machine. */
    lock(): Promise<AccessAnswer>;
    remove(): Promise<AccessAnswer>;
    /** Done, or waiting for the sign-in it opened: the next read says which. */
    addAgain(): Promise<AccessAnswer>;
    /** The sign-in page once more, while it is waited for. */
    openSignIn(): Promise<AccessAnswer>;
    cancelAddAgain(): Promise<AccessAnswer>;
}

type Row = Readonly<Record<string, unknown>>;
const rowOf = (raw: unknown): Row | null => (raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Row) : null);
const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
const reachOf = (r: Row): Reach => ({ whole: r.all_workspaces === true, workspaceIds: Array.isArray(r.workspace_ids) ? r.workspace_ids.filter((w): w is string => typeof w === 'string') : [] });
// Only what Tynn calls read-only is said to only look: anything else is never said to be less than it may be.
const onlyLooks = (r: Row): boolean => r.capability === 'readonly';

function personOf(raw: unknown, by: PersonWithAccess['by']): PersonWithAccess | null {
    const r = rowOf(raw), id = text(r?.id);
    if (!r || !id) return null;
    return { id, by, name: by === 'share' ? text(r.grantee_name) : null, email: text(by === 'share' ? r.grantee_email : r.email), onlyLooks: onlyLooks(r), since: text(r.created_at),
        // Said at all and not "no" is taken as held: nobody is said to come in who may not.
        notLetIn: r.held !== undefined && r.held !== null && r.held !== false,
        // Tynn counts the workspaces that are still on the machine.
        several: typeof r.several_workspaces === 'boolean' ? r.several_workspaces : !reachOf(r).whole && reachOf(r).workspaceIds.length > 1, ...reachOf(r) };
}

/** A link that opens nothing any more is not in the list of who has access. */
const OVER = new Set(['ended', 'expired', 'cancelled']);

export const linkIsOver = (state: unknown): boolean => typeof state === 'string' && OVER.has(state);

/** `state` is there on a Tynn whose links last until they expire or are cancelled (Tynn #1319); without it, only that one was opened. */
export function linkOf(raw: unknown): LinkWithAccess | null {
    const r = rowOf(raw), id = text(r?.id);
    if (!r || !id || linkIsOver(r.state)) return null;
    const by = rowOf(r.claimed_by);
    // A state this Genie does not know is not said to be "not opened" when somebody has it.
    const state = r.state === 'connected' ? 'in-use' : r.state === 'claimed' ? 'opened' : r.state === 'unclaimed' ? 'unopened' : by !== null ? 'opened' : r.claimed === true ? 'in-use' : 'unopened';
    return { id, onlyLooks: onlyLooks(r), endsAt: text(r.expires_at), state, holder: state === 'unopened' ? null : text(by?.name) ?? text(by?.email), ...reachOf(r) };
}

/** Every row can be read: one that cannot is somebody with access who would be left out without a word. */
const whole = (rows: unknown): rows is unknown[] => Array.isArray(rows) && rows.every((row) => text(rowOf(row)?.id) !== null);
const all = <T>(raw: unknown, of: (row: unknown) => T | null): T[] => (Array.isArray(raw) ? raw.map(of).filter((x): x is T => x !== null) : []);
export const linksOf = (raw: unknown): LinkWithAccess[] => all(raw, linkOf);

/** Tynn's answer about this machine, or `null` when it is not one (a page, half an answer): nobody is never said for "not read". */
export function machineAccessOf(raw: unknown): MachineAccess | null {
    const r = rowOf(raw), w = rowOf(r?.workstation), name = text(w?.name);
    if (!r || !w || !name || !whole(r.shares) || !whole(r.accepted_invites) || !whole(r.links)) return null;
    return {
        name, cloud: w.is_local === true ? false : w.is_local === false ? true : null, held: w.status === 'locked' || w.status === 'suspended' ? w.status : null,
        people: [...all(r.shares, (x) => personOf(x, 'share')), ...all(r.accepted_invites, (x) => personOf(x, 'invite'))],
        links: linksOf(r.links),
    };
}

/** Where a machine is managed on Tynn: the address Tynn gave, only when it is Tynn's own; else its list of machines. */
export function tynnUrlOf(raw: unknown, host: string): string {
    const list = `${host.replace(/\/+$/, '')}/workstations`;
    if (typeof raw !== 'string') return list;
    try { return new URL(raw).origin === new URL(host).origin ? raw : list; } catch { return list; }
}

export const nameOfPerson = (p: PersonWithAccess): string => p.name ?? p.email ?? 'Somebody Tynn does not name';

/** How many on a list are not let in yet, as the signs that lead to it say it. */
export const notLetInWords = (count: number): string => `${count} not let in`;

/** The line over a list on which somebody is not let in yet; null when nobody is. Who has access to several workspaces is told apart: they are not waiting for anybody. */
export function waitingWords(people: readonly Pick<PersonWithAccess, 'notLetIn' | 'several'>[]): { readonly words: string; readonly canLetIn: boolean } | null {
    const held = people.filter((p) => p.notLetIn).length, can = people.filter((p) => p.notLetIn && !p.several).length;
    if (held === 0) return null;
    const first = held === 1 ? '1 person on this list is not let in yet.' : `${held} people on this list are not let in yet.`;
    return { canLetIn: can > 0, words: can === held ? `${first} They cannot connect until you let them in.` : can === 0 ? first : `${first} ${can} of them can connect once you let them in.` };
}

/** Under the name of somebody with access to several workspaces, as Tynn's own page says it. */
export const severalWords = (tynn: string): string => `Access to several workspaces does not work yet, so this person cannot connect. Take it away, and give them one workspace on ${tynn} instead.`;

/** The line under a person's name: only what Tynn knows. `since` is the day in words, which the window makes (renderer/day.ts). */
export function personWords(p: PersonWithAccess, since: string): string {
    return [p.name !== null ? p.email : null, p.by === 'invite' ? 'invited by email' : null, since === '' ? null : `since ${since}`].filter((x) => x !== null).join(', ');
}

export function linkTitle(l: Pick<LinkWithAccess, 'state' | 'holder'>): string {
    if (l.state === 'unopened') return 'Not opened yet';
    const said = l.state === 'in-use' ? 'In use' : 'Opened';
    return l.holder === null ? said : `${said} by ${l.holder}`;
}

export function linkEnds(day: string): string {
    return day === '' ? 'until you end it' : `ends ${day}`;
}

/** What somebody reaches, by the names the workspaces have here. */
export function reachWords(r: Reach, nameOf: (workspaceId: string) => string | null): string {
    if (r.whole) return 'Whole machine';
    if (r.workspaceIds.length === 0) return 'Nothing';
    const names = r.workspaceIds.map(nameOf).filter((n): n is string => n !== null), gone = r.workspaceIds.length - names.length;
    if (gone === 0) return names.join(', ');
    return [...names, gone === 1 ? 'a workspace not on this machine' : `${gone} workspaces not on this machine`].join(', ').replace(/^a /, 'A ');
}
