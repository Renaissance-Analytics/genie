import type { MailLike } from './chat-view.js';

/**
 * AN AGENT'S MAIL CROSSES ONCE (Tynn #1718). Its detail carries its last fifty mails with their whole text, and every change of the agent,
 * a chunk of a reply or a message just sent, sent all of them again: 163 of 165 KB with mails of 3,000 characters. A picture that large does
 * not go in the push itself but is fetched by the page, and what the person sent waited behind it.
 *
 * So the mail travels as its rows do (core/agent-push-wire.ts): whole with the first picture, then only what changed, on what the reader
 * holds. The reader puts the whole list in its place again, and an unchanged mail stays the same object, so nothing that reads the field
 * goes empty and nothing is drawn anew. Only to a reader that says it can (`CAP_MAIL_ONCE`): any other is sent all of it, as before.
 */
export interface MailPatch {
    /** Every mail of the list now, by id and in order. Absent = the list is as it was. */
    readonly ids?: readonly string[];
    /** Those the reader has not, or has otherwise. */
    readonly put: readonly MailLike[];
}

type Comms = readonly MailLike[] | null | undefined;

function sameMail(a: MailLike, b: MailLike): boolean {
    if (a === b) return true;
    const x = a as unknown as Record<string, unknown>, y = b as unknown as Record<string, unknown>;
    const keys = Object.keys(x);
    return keys.length === Object.keys(y).length && keys.every((k) => x[k] === y[k] || (typeof x[k] === 'object' && JSON.stringify(x[k]) === JSON.stringify(y[k])));
}

/** What is sent for `next` to a reader that holds `held`: a patch, or `next` whole where there is nothing to patch. */
export function mailOnce(held: Comms, next: Comms): Comms | MailPatch {
    if (!Array.isArray(held) || !Array.isArray(next)) return next;
    const before = new Map<string, MailLike>((held as readonly MailLike[]).map((m) => [m.id, m]));
    // An id twice names no one mail.
    if (before.size !== held.length || new Set(next.map((m: MailLike) => m.id)).size !== next.length) return next;
    const put = (next as readonly MailLike[]).filter((m) => { const was = before.get(m.id); return was === undefined || !sameMail(was, m); });
    const moved = next.length !== held.length || next.some((m: MailLike, i: number) => m.id !== held[i].id);
    return moved ? { ids: next.map((m: MailLike) => m.id), put } : { put };
}

const isPatch = (value: unknown): value is MailPatch => typeof value === 'object' && value !== null && !Array.isArray(value) && Array.isArray((value as { put?: unknown }).put);

/** The list as it is now, from what came and what is held; `false` = it is on a list this reader does not hold. */
export function mailNow(held: Comms, came: unknown): Comms | false {
    if (!isPatch(came)) return came as Comms;
    if (!Array.isArray(held)) return false;
    if (came.ids === undefined && came.put.length === 0) return held;
    const now = new Map<string, MailLike>((held as readonly MailLike[]).map((m) => [m.id, m]));
    for (const m of came.put) now.set(m.id, m);
    const list = (came.ids ?? held.map((m: MailLike) => m.id)).map((id: string) => now.get(id));
    return list.includes(undefined) ? false : list as MailLike[];
}

/** A detail with its mail as this reader holds it; `undefined` = it cannot be put together here, and is to be asked for whole. */
export function withMail<D extends object>(held: Comms, detail: D): D | undefined {
    if (!('comms' in detail) || !isPatch(detail.comms)) return detail;
    const comms = mailNow(held, detail.comms);
    return comms === false ? undefined : { ...detail, comms };
}

/** The mail a detail carries. */
export const mailOf = (detail: object | null): Comms => (detail as { comms?: Comms } | null)?.comms;
