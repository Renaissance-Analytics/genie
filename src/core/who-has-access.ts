import type { TynnRole } from './tynn-role.js';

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
    readonly cloud: boolean;
    readonly held: 'locked' | 'suspended' | null;
    readonly role: TynnRole | null;
    readonly people: readonly PersonWithAccess[];
    readonly links: readonly LinkWithAccess[];
}

/** One read. `tynnUrl`: this machine's page on Tynn, or its list of machines when Tynn did not name one. */
export type AccessReading =
    | { readonly state: 'signed-out' }
    | { readonly state: 'not-registered'; readonly why: string }
    | { readonly state: 'offline'; readonly why: string }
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
}

// Nothing of it is known yet: the page and what it reads come with the next commit.
export const linkIsOver = (_state: unknown): boolean => false;
export const linkOf = (_raw: unknown): LinkWithAccess | null => null;
export const linksOf = (_raw: unknown): LinkWithAccess[] => [];
export const machineAccessOf = (_raw: unknown): MachineAccess | null => null;
export const tynnUrlOf = (_raw: unknown, host: string): string => host;
export const dayWords = (_iso: string | null, _now: number): string | null => null;
export const nameOfPerson = (_p: PersonWithAccess): string => '';
export const personWords = (_p: PersonWithAccess, _now: number): string => '';
export const linkTitle = (_l: Pick<LinkWithAccess, 'state' | 'holder'>): string => '';
export const linkEnds = (_l: LinkWithAccess, _now: number): string => '';
export const reachWords = (_r: Reach, _nameOf: (workspaceId: string) => string | null): string => '';
