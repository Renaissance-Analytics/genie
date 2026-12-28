/**
 * A MAIL AS IT WAS SENT (Tynn #498), for somebody who tests what an app sends: its headers in the order they came, and which of the
 * two bodies the app wrote. Mailpit writes a text of its own from the HTML and does not say so, so that is read from the source.
 * `raw` is one character for one byte (latin1) for `bodiesOf`, and may be cut: `whole` says whether it is.
 */

/** The most of the source that is shown, in bytes. All of it is one press away, as a file. */
export const MAIL_RAW_SHOWN = 1024 * 1024;
/** How far into the source it is looked which bodies there are. */
export const MAIL_RAW_LOOKED_AT = 4 * 1024 * 1024;
/** The most of a mail's text that is sent, in characters. */
export const MAIL_TEXT_MAX = 1024 * 1024;
/** A file of a mail, or the mail as a file, comes in pieces of this many bytes; one over the other is not handed out. */
export const MAIL_FILE_PIECE = 4 * 1024 * 1024;
export const MAIL_FILE_MAX = 32 * 1024 * 1024;

export interface MailHeader { readonly name: string; readonly value: string }
/** `empty`: the part is there, with nothing in it. */
export type MailBody = 'there' | 'empty' | 'missing';
/** `null` = not known: the source goes on past what was looked at. */
export interface MailBodies { readonly text: MailBody | null; readonly html: MailBody | null }

export function headersOf(raw: string): MailHeader[] { void raw; return []; }
export function bodiesOf(raw: string, whole: boolean): MailBodies { void raw; void whole; return { text: null, html: null }; }
