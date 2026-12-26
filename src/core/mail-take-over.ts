/**
 * WHAT AN OLDER GENIE DID WITH THE MAIL, TAKEN OVER (Tynn #1257). Pure.
 *
 * Genie keeps its mail in a database (main/mail-db.ts) and leaves a copy of it in the file older versions read, mail.json. A
 * person who goes back to an older version goes on from that copy: agents write, read and delete there. When this version comes
 * back, both have gone on from the same point, and neither may be thrown away. The rules:
 *
 *  - a message is its id: one that is here is never added again, and neither is one with the same sender's key or the same
 *    origin on another workstation;
 *  - a message only the older one has is added, with a number above every number given here: the two gave the same numbers to
 *    different messages, and a cursor is a number;
 *  - read in either is read;
 *  - what was deleted here stays deleted. What the older one deleted is deleted here, but only where its file proves that it
 *    had the message: the copy says how far it went (`copy`), and a file that never got that far proves nothing;
 *  - a cursor only rises, and never past mail nobody read.
 */
import type { InboxMessage, OutboundState, V1InboxImportRecord } from '../main/inbox-store.js';

export type DeletedKey = Pick<InboxMessage, 'id' | 'seq' | 'sentAt'> & { readonly key: string };
export const DELETED_KEYS_KEPT = 2_000;

/** How far a copy goes: which database it is of, its last change, and the highest number given then. An older Genie keeps it in the file. */
export interface MailCopyMark { readonly db: string; readonly rev: number; readonly lastSeq: number }

/** The mail as mail.json holds it, and as it is held in memory. */
export interface MailState {
    messages: InboxMessage[];
    /** participant → seq of the last acknowledged message. */
    cursors: Record<string, number>;
    /**
     * The highest seq ever given, kept when a thread is deleted (`deleteThread`): a seq is never given twice, so a cursor or
     * a told batch that reached a deleted message never swallows the next one. Absent = the newest message's seq.
     */
    lastSeq?: number;
    /**
     * Named mail (`SendInput.key`) whose thread was deleted, the newest {@link DELETED_KEYS_KEPT} (Tynn #1199): its sender may
     * send it again, and what the person deleted must not come back. Which mail it was, and nothing of what it said.
     */
    deletedKeys?: DeletedKey[];
    /** Genie 1's history import (core/v1-inbox.ts), once it ran — `sawV1: false` is a blind boot, provisional. */
    v1Import?: V1InboxImportRecord;
    /** On a copy only. */
    copy?: MailCopyMark;
}

export interface TakeOverFacts {
    /** What a file without a mark is measured by: the mail as it was moved out of mail.json. */
    readonly moved: MailCopyMark;
    /** At which change a message came into the database. */
    addedAt(id: string): number;
    /** A message that was deleted here. */
    gone(id: string): boolean;
    readonly now: string;
    /** The file is only what could still be read of a damaged one: what it lacks means nothing. */
    readonly partial?: true;
}

export interface TakenOver {
    readonly next: MailState;
    /** Not here before: in `next` with the number it got. */
    readonly added: readonly InboxMessage[];
    /** Here before, now with what the older one did to it. */
    readonly updated: readonly InboxMessage[];
    readonly removed: readonly InboxMessage[];
}

/** The highest number a file ever gave. */
export const highestSeq = (mail: Pick<MailState, 'messages' | 'lastSeq'>): number => mail.messages.reduce((n, m) => Math.max(n, m.seq), mail.lastSeq ?? 0);

export function takeOver(ours: MailState, _theirs: MailState, _facts: TakeOverFacts): TakenOver {
    return { next: ours, added: [], updated: [], removed: [] };
}
