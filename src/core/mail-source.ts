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

/** `added`: by Mailpit when the mail came in, not by the app. */
export interface MailHeader { readonly name: string; readonly value: string; readonly added?: true }
/** Which of these headers the app sent itself: Mailpit makes a Message-ID, a date and a Bcc of its own and does not say so. */
export interface MailSent { readonly messageId: boolean; readonly date: boolean; readonly bcc: boolean }
/** `empty`: the part is there, with nothing in it. */
export type MailBody = 'there' | 'empty' | 'missing';
/** `null` = not known: the source goes on past what was looked at. */
export interface MailBodies { readonly text: MailBody | null; readonly html: MailBody | null }

const PARTS_MAX = 500;
const DEPTH_MAX = 10;
const HEADERS_MAX = 256 * 1024;

/** The headers from `from` on, and where what is under them begins. */
function split(raw: string, from: number, to: number): { head: string; body: number } {
    const area = raw.slice(from, Math.min(to, from + HEADERS_MAX));
    // None at all: it starts with the empty line.
    const none = /^\r?\n/.exec(area);
    if (none) return { head: '', body: from + none[0].length };
    const end = /\r?\n\r?\n/.exec(area);
    return end ? { head: area.slice(0, end.index), body: from + end.index + end[0].length } : { head: area, body: to };
}

function headersIn(head: string): MailHeader[] {
    const out: Array<{ name: string; value: string }> = [];
    for (const line of head.split(/\r?\n/)) {
        const last = out.at(-1), at = line.indexOf(':');
        if (/^[ \t]/.test(line)) { if (last) last.value = `${last.value} ${line.trim()}`.trim(); }
        else if (at > 0) out.push({ name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() });
    }
    return out;
}

/** Mailpit's own `Received:`. What it adds stands over it and what the app sent under it (measured with 1.30, queue item 1228-070317-deef77). */
const addedEnd = (headers: readonly MailHeader[]): number => headers.findIndex((h) => h.name.toLowerCase() === 'received' && /\bby \S+ \(Mailpit\)/.test(h.value));

/** The headers, in the order they came, each on one line, as it was sent: nothing is decoded. */
export function headersOf(raw: string): MailHeader[] {
    const headers = headersIn(split(raw, 0, raw.length).head), end = addedEnd(headers);
    return headers.map((h, i) => (i <= end ? { ...h, added: true } : h));
}

/** `null` = not known: nothing in the source says where what Mailpit added ends. */
export function sentHeaders(raw: string): MailSent | null {
    const headers = headersIn(split(raw, 0, raw.length).head), end = addedEnd(headers);
    if (end === -1) return null;
    const own = new Set(headers.slice(end + 1).map((h) => h.name.toLowerCase()));
    return { messageId: own.has('message-id'), date: own.has('date'), bcc: own.has('bcc') };
}

/** Which bodies the app wrote. A file that came with it is none, whatever its type. */
export function bodiesOf(raw: string, whole: boolean): MailBodies {
    const found: { text: MailBody | null; html: MailBody | null } = { text: null, html: null };
    let parts = 0, unread = !whole;
    const look = (from: number, to: number, depth: number): void => {
        if (++parts > PARTS_MAX || depth > DEPTH_MAX) { unread = true; return; }
        const { head, body } = split(raw, from, to), headers = headersIn(head);
        const of = (name: string): string => headers.find((h) => h.name.toLowerCase() === name)?.value ?? '';
        const written = of('content-type'), placed = of('content-disposition');
        const type = (written.split(';')[0] ?? '').trim().toLowerCase() || 'text/plain';
        const boundary = /;\s*boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(written);
        if (type.startsWith('multipart/') && boundary) {
            const mark = `--${boundary[1] ?? boundary[2]}`;
            // Each mark stands at the start of a line; the last one ends in `--`.
            const next = (from: number): number => {
                for (let i = raw.indexOf(mark, from); i !== -1 && i < to; i = raw.indexOf(mark, i + mark.length)) if (i === body || raw[i - 1] === '\n') return i;
                return -1;
            };
            for (let at = next(body); at !== -1 && !raw.startsWith('--', at + mark.length);) {
                const line = raw.indexOf('\n', at + mark.length);
                if (line === -1 || line >= to) return;
                const end = next(line + 1);
                look(line + 1, end === -1 ? to : end, depth + 1);
                at = end;
            }
            return;
        }
        if (type !== 'text/plain' && type !== 'text/html') return;
        if (/^attachment\b/i.test(placed) || /;\s*(?:file)?name\*?\d*\*?\s*=/i.test(`${placed}${written.slice(written.indexOf(';'))}`)) return;
        const kind = type === 'text/plain' ? 'text' : 'html';
        if (found[kind] !== 'there') found[kind] = /\S/.test(raw.slice(body, to)) ? 'there' : 'empty';
    };
    look(0, raw.length, 0);
    const none = unread ? null : 'missing';
    return { text: found.text ?? none, html: found.html ?? none };
}
