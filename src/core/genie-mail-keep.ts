import type { Inbox } from './mail.js';
import { routeMessage, type MailSource, type MailSummary } from './mail-routing.js';

/**
 * EMPTYING GENIE MAIL (Tynn #1431): whose mail there is, and which of it is older than it is kept. Pure: the host reads
 * Mailpit and deletes (main/feature-mail.ts), a window shows the counts and sends back the ids it was given.
 *
 * MAILPIT ITSELF KEEPS 500 MAILS IN ALL (its own default, which Genie does not change) and drops the oldest past that,
 * whichever workspace they are of. So no choice here is called "for ever".
 */
export const MAIL_KEPT_KEY = 'mail_kept_days';
/** What a new Genie Mail starts with, and what the person is asked about for one that was there before the setting. */
export const MAIL_KEPT_FIRST = 30;

/** The setting's days; `null` = nothing goes by age. Only its own choices are days: anything else deletes nothing. */
export function keptDays(value: unknown): number | null {
    return value === '7' || value === '30' || value === '90' ? Number(value) : null;
}

/** The ids of what is older than `days`, by when Mailpit took it. A date that cannot be read is not old. */
export function olderMail(mail: ReadonlyArray<{ readonly ID: string; readonly Created: string }>, days: number | null, now: number): string[] {
    if (days === null) return [];
    const before = now - days * 86_400_000;
    return mail.filter((m) => Date.parse(m.Created) < before).map((m) => m.ID);
}

/** One workspace's mail, all of it. */
export interface GenieMailOfWorkspace {
    readonly workspaceId: string;
    readonly name: string;
    readonly ids: readonly string[];
    /** How many of them are another workspace's too (sent from one to the other). */
    readonly shared: number;
}

/** Which mail is shown: `null` = all of it, a workspace's by its id, `NO_WORKSPACE` = what is no workspace's. */
export type MailShow = string | null;
export const NO_WORKSPACE = '';

/** One button over the list: a workspace that has mail, or what is no workspace's. */
export interface GenieMailGroup {
    readonly id: string;
    readonly name: string;
    readonly count: number;
    readonly unread: number;
}

/** Every mail Genie Mail holds, for the question before it is emptied: what goes is what was counted, so it carries the ids. */
export interface GenieMailWhose {
    /** All of it, what is no workspace's included. */
    readonly all: readonly string[];
    /** What is no workspace's. */
    readonly none: readonly string[];
    /** The workspaces that have any, the one with the most first. */
    readonly workspaces: readonly GenieMailOfWorkspace[];
}

/** What came of deleting, or of marking read. */
export interface GenieMailDone {
    readonly did: 'delete' | 'read';
    readonly asked: number;
    /** How many of those asked are still as they were, as Mailpit lists them after it; `null` = it does not say. */
    readonly left: number | null;
    /** Why it stopped. Absent = it did not. */
    readonly problem?: string;
}

export function whoseMail(mail: readonly MailSummary[], inboxes: readonly Inbox[], source: MailSource, name: (workspaceId: string) => string | null): GenieMailWhose {
    const workspaceOf = new Map(inboxes.map((i) => [i.id, i.workspaceId]));
    const found = new Map<string, { ids: string[]; shared: number }>(), none: string[] = [];
    for (const m of mail) {
        const route = routeMessage(m, inboxes, source);
        const of = new Set([...route.received, ...route.sent].map((id) => workspaceOf.get(id)!));
        if (of.size === 0) none.push(m.ID);
        for (const workspaceId of of) {
            const one = found.get(workspaceId) ?? { ids: [], shared: 0 };
            one.ids.push(m.ID);
            if (of.size > 1) one.shared += 1;
            found.set(workspaceId, one);
        }
    }
    return {
        all: mail.map((m) => m.ID),
        none,
        workspaces: [...found].map(([workspaceId, one]) => ({ workspaceId, name: name(workspaceId) ?? workspaceId, ...one })).sort((a, b) => b.ids.length - a.ids.length),
    };
}

/** The ids of what is shown. A workspace that has none (any more) has none: never all of it. */
export function idsShown(whose: GenieMailWhose, show: MailShow): readonly string[] {
    if (show === null) return whose.all;
    return show === NO_WORKSPACE ? whose.none : whose.workspaces.find((w) => w.workspaceId === show)?.ids ?? [];
}

/** The buttons over the list, by name: by how much each has, they would change places as mail comes. */
export function mailGroups(whose: GenieMailWhose, unread: ReadonlySet<string>, inboxes: readonly Inbox[]): GenieMailGroup[] {
    const group = (id: string, name: string, ids: readonly string[]): GenieMailGroup => ({ id, name, count: ids.length, unread: ids.filter((i) => unread.has(i)).length });
    const label = (id: string) => inboxes.find((i) => i.workspaceId === id)?.address.split('@')[1]?.replace('.mail.gen', '') ?? id;
    const groups = whose.workspaces.map((w) => group(w.workspaceId, whose.workspaces.some((o) => o !== w && o.name === w.name) ? `${w.name} (${label(w.workspaceId)})` : w.name, w.ids)).sort((a, b) => a.name.localeCompare(b.name));
    return whose.none.length > 0 ? [...groups, group(NO_WORKSPACE, 'No workspace', whose.none)] : groups;
}
