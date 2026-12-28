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

const readIn = (mail: MailState, m: InboxMessage): boolean => m.readAt !== null || m.seq <= (mail.cursors[m.to] ?? 0);
const originOf = (m: InboxMessage): string | null => (m.origin ? `${m.origin.station}|${m.origin.id}` : null);

/** The further of the two: what was settled stays settled. */
function furtherOutbound(ours: OutboundState, theirs: OutboundState): OutboundState {
    if (ours.state !== 'queued') return ours;
    return theirs.state !== 'queued' || theirs.attempts > ours.attempts ? theirs : ours;
}

export function takeOver(ours: MailState, theirs: MailState, facts: TakeOverFacts): TakenOver {
    const byId = new Map(ours.messages.map((m) => [m.id, m]));
    const byKey = new Map(ours.messages.flatMap((m) => (m.key === undefined ? [] : [[m.key, m.id] as const])));
    const byOrigin = new Map(ours.messages.flatMap((m) => { const o = originOf(m); return o === null ? [] : [[o, m.id] as const]; }));
    const deleted = new Set((ours.deletedKeys ?? []).map((d) => d.key));
    const had = new Set<string>();
    const updated = new Map<string, InboxMessage>();
    const added: InboxMessage[] = [];
    let last = highestSeq(ours);

    for (const t of [...theirs.messages].sort((a, b) => a.seq - b.seq)) {
        const read = readIn(theirs, t);
        const twin = byId.has(t.id) ? t.id : (t.key !== undefined ? byKey.get(t.key) : undefined) ?? byOrigin.get(originOf(t) ?? '');
        if (twin === undefined) {
            if (facts.gone(t.id) || (t.key !== undefined && deleted.has(t.key))) continue;
            last = Math.max(last + 1, t.seq);
            const { deliveryRefusal, ...plain } = t;
            const message: InboxMessage = { ...plain, seq: last, readAt: t.readAt ?? (read ? facts.now : null), ...(deliveryRefusal && !read ? { deliveryRefusal } : {}) };
            added.push(message);
            byId.set(message.id, message);
            if (message.key !== undefined) byKey.set(message.key, message.id);
            const origin = originOf(message);
            if (origin !== null) byOrigin.set(origin, message.id);
            continue;
        }
        had.add(twin);
        const mine = updated.get(twin) ?? byId.get(twin)!;
        const mineRead = readIn(ours, mine);
        let next = mine;
        if (mine.readAt === null && read && !mineRead) {
            const { deliveryRefusal: _over, ...rest } = next;
            next = { ...rest, readAt: t.readAt ?? facts.now };
        } else if (!mineRead && t.deliveryRefusal && !mine.deliveryRefusal) next = { ...next, deliveryRefusal: t.deliveryRefusal };
        if (mine.outbound && t.outbound && furtherOutbound(mine.outbound, t.outbound) !== mine.outbound) next = { ...next, outbound: t.outbound };
        // A receipt for mail to another workstation comes with no cursor of anybody's here.
        if (next.outbound && next.readAt === null && t.readAt !== null) next = { ...next, readAt: t.readAt };
        if (mine.origin && t.origin?.receiptSent && !mine.origin.receiptSent) next = { ...next, origin: { ...mine.origin, receiptSent: true } };
        if (next !== mine) {
            const at = added.findIndex((m) => m.id === twin);
            if (at >= 0) added[at] = next; else updated.set(twin, next);
            byId.set(twin, next);
        }
    }

    const mark = theirs.copy ?? facts.moved;
    const proves = facts.partial !== true && mark.db === facts.moved.db && highestSeq(theirs) >= mark.lastSeq;
    const removed = proves ? ours.messages.filter((m) => !had.has(m.id) && facts.addedAt(m.id) <= mark.rev) : [];
    const out = new Set(removed.map((m) => m.id));
    for (const id of out) updated.delete(id);
    const messages = [...ours.messages.flatMap((m) => (out.has(m.id) ? [] : [updated.get(m.id) ?? m])), ...added];

    const cursors = { ...ours.cursors };
    for (const who of new Set([...updated.values(), ...added].map((m) => m.to))) {
        const cursor = cursors[who] ?? 0;
        let to = 0, unread = Infinity;
        for (const m of messages) if (m.to === who) { to = m.seq; if (m.readAt === null && m.seq > cursor) unread = Math.min(unread, m.seq); }
        const next = unread === Infinity ? to : unread - 1;
        if (next > cursor) cursors[who] = next;
    }

    const keys = [...(ours.deletedKeys ?? [])];
    for (const d of theirs.deletedKeys ?? []) if (!deleted.has(d.key) && !byKey.has(d.key)) keys.push(d);
    for (const m of removed) if (m.key !== undefined && !keys.some((k) => k.key === m.key)) keys.push({ key: m.key, id: m.id, seq: m.seq, sentAt: m.sentAt });
    const v1Import = ours.v1Import?.sawV1 ? ours.v1Import : theirs.v1Import?.sawV1 ? theirs.v1Import : ours.v1Import ?? theirs.v1Import;
    return {
        next: { messages, cursors, lastSeq: Math.max(last, theirs.lastSeq ?? 0), ...(keys.length > 0 ? { deletedKeys: keys.slice(-DELETED_KEYS_KEPT) } : {}), ...(v1Import ? { v1Import } : {}) },
        added, updated: [...updated.values()], removed,
    };
}
