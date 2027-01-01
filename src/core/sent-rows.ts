import type { ChatMessage } from './chat-view.js';
import type { HeldSend, SendSeen } from './send-grace.js';

/**
 * ONE ROW, FROM THE PRESS TO THE END (Tynn #1718; the owner: "why does my msg keep disappearing for a minute"). The window drew what was sent
 * until the host's bare answer, and the host's own row came with the next picture of the agent: between the two the message was nowhere,
 * for as long as that picture took. Now the window's copy stays until the host's row of the same message is in the very list drawn, and
 * that row takes its place, under the same key.
 *
 * THE SAME MESSAGE is told by the id the window gave the send (`HeldSend.id`), which the host writes into its row. A host from before that
 * writes none: there it is the person's next row with the same words, one that was not there when it was sent. Never two rows for good.
 *
 * PURE: the thread in, the thread drawn out.
 */
type Row = Pick<ChatMessage, 'id' | 'from' | 'text' | 'delivered'> & Partial<Pick<ChatMessage, 'who' | 'at' | 'sendId' | 'send'>>;
/** What of a thread is read here. `taken`: sends the host has in a row the chat does not draw (a command it ran). */
export interface SentThread<M extends Row> {
    readonly messages: readonly M[];
    readonly earlier?: boolean | undefined;
    readonly taken?: readonly string[] | undefined;
}

const isYours = (m: Row): boolean => (m.who ?? (m.from === 'you' ? 'you' : 'agent')) === 'you' || (m.who === 'mail' && m.from.startsWith('you →'));
const isMail = (m: Row): boolean => m.who === 'mail' || m.who === 'delivery';
const sameWords = (a: string, b: string): boolean => a.trim() === b.trim();

/** What the thread shows as a message goes: where the copy is drawn, and which rows with its words are older than it. */
export function seenNow(thread: SentThread<Row> | null, text: string): SendSeen {
    const messages = thread?.messages ?? [];
    // Mail has its sender's clock, which may be another machine's: no measure for a row of this host.
    return { last: messages.at(-1)?.id ?? null, at: messages.findLast((m) => m.at != null && !isMail(m))?.at ?? null, same: messages.filter((m) => isYours(m) && sameWords(m.text, text)).map((m) => m.id) };
}

/** The same for one that was sent where its chat was not on the screen, once it is: a row from about then on may be it. */
export function seenLate(thread: SentThread<Row>, send: HeldSend): SendSeen {
    const now = seenNow(thread, send.text), from = (send.pressedAt ?? 0) - 5_000;
    const recent = new Set(thread.messages.filter((m) => m.at != null && m.at >= from).map((m) => m.id));
    return { last: now.last, at: null, same: now.same.filter((id) => !recent.has(id)) };
}

/** The row the host has of each of these sends, by the send's id: its place in the thread, or -1 for one that the chat does not draw. */
export function sentRows(thread: SentThread<Row>, sends: readonly HeldSend[]): Map<string, number> {
    const { messages } = thread, rows = new Map<string, number>(), gone = sends.filter((s) => s.sending || s.stage !== undefined);
    if (gone.length === 0) return rows;
    const used = new Set<number>();
    for (const s of gone) {
        const at = messages.findLastIndex((m) => m.sendId === s.id);
        if (at >= 0) { rows.set(s.id, at); used.add(at); }
        else if (thread.taken?.includes(s.id)) rows.set(s.id, -1);
    }
    // By the words: one that was refused only when no other wants the row.
    for (const s of [...gone.filter((x) => x.stage !== 'refused'), ...gone.filter((x) => x.stage === 'refused')]) {
        if (rows.has(s.id) || !s.seen) continue;
        const { same, at: after } = s.seen;
        const at = messages.findIndex((m, i) => !used.has(i) && m.sendId === undefined && isYours(m) && sameWords(m.text, s.text) && !same.includes(m.id) && (m.at == null || after === null || isMail(m) || m.at > after));
        if (at >= 0) { rows.set(s.id, at); used.add(at); }
        else if (beginsAfter(thread, s) && messages.filter((m) => !isMail(m)).length >= LONG_GONE) rows.set(s.id, -1);
    }
    return rows;
}

/**
 * The host has it, and this list begins after it. So it is for a moment when an agent starts: the first rows of its new run are there
 * before the older ones are read again, and the row of the message with them. The copy stays until then, before what came after it.
 */
function beginsAfter(thread: SentThread<Row>, s: HeldSend): boolean {
    const first = thread.messages.find((m) => m.at != null && !isMail(m))?.at ?? null, since = s.seen?.at ?? (thread.earlier === true ? s.pressedAt ?? null : null);
    return s.stage === 'sent' && s.seen !== undefined && first !== null && since !== null && first > since;
}
/** So many messages after it, and its row is further back than the chat reads: that is no moment, and there is nothing to keep it for. */
const LONG_GONE = 50;

/** The thread with this window's own copies in it, each until the host's row is there. The same list when there is none to draw. */
export function withSends<M extends Row>(thread: SentThread<M>, sends: readonly HeldSend[]): readonly (M | ChatMessage)[] {
    const rows = sentRows(thread, sends), own = new Set(thread.messages.map((m) => m.id));
    const copies = sends.filter((s) => !rows.has(s.id) && !own.has(s.id));
    if (copies.length === 0) return thread.messages;
    const { messages } = thread;
    /** Copies to draw after the message at this place. */
    const after = new Map<number, ChatMessage[]>();
    let least = -1;
    for (const s of sends) {
        const here = rows.get(s.id);
        // What was sent first stays first.
        if (here !== undefined) { least = Math.max(least, here); continue; }
        if (!copies.includes(s)) continue;
        // The newest thing said, until the host's row has its own time. One that was refused stays where it was said, and the chat goes on under it.
        const last = s.stage !== 'refused' || !s.seen ? -1 : s.seen.last === null ? -2 : messages.findIndex((m) => m.id === s.seen!.last);
        const place = last === -2 || beginsAfter(thread, s) ? -1 : last < 0 ? messages.length - 1 : last;
        least = Math.max(least, place);
        const list = after.get(least) ?? [];
        list.push(copyOf(s));
        after.set(least, list);
    }
    const out: (M | ChatMessage)[] = [...(after.get(-1) ?? [])];
    messages.forEach((m, i) => { out.push(m, ...(after.get(i) ?? [])); });
    return out;
}

function copyOf(s: HeldSend): ChatMessage {
    return {
        id: s.id, sendId: s.id, who: 'you', from: 'you', text: s.text, delivered: false, at: s.pressedAt ?? null, send: s,
        ...(s.attachments && s.attachments.length > 0 ? { attachments: s.attachments.map((a) => a.name) } : {}),
    };
}
