import { describe, expect, it } from 'vitest';
import { isMailRead } from '../src/core/mail-reads.js';
import { bodiesOf, headersOf, sentHeaders, MAIL_FILE_MAX, MAIL_FILE_PIECE, MAIL_RAW_SHOWN, MAIL_TEXT_MAX } from '../src/core/mail-source.js';
import { PersonMail, type PersonMailPort } from '../src/main/feature-mail.js';
import { mailpitReader, type MailpitMessage } from '../src/main/mailpit-reader.js';
import { fakeMailpit, who } from './inbox-genie-mail-1135.fixtures.js';

/**
 * A MAIL AS AN APP SENT IT (Tynn #498), the host's half: what its source says, and what of it goes to the window.
 * What the real Mailpit keeps of one was measured first (queue item 1228-070317-deef77). The page: mail-preview-498.test.tsx.
 */
const mail = (...lines: string[]) => lines.join('\r\n');
const HEAD = ['From: Storefront <no-reply@example.test>', 'To: new.member@example.test', 'Subject: Hello'];
const both = (text: string, html: string) => mail(...HEAD, 'Content-Type: multipart/alternative;', '\tboundary="b=1"', '', 'preamble', '--b=1', 'Content-Type: text/plain; charset=utf-8', '', text, '--b=1', 'Content-Type: text/html', '', html, '--b=1--', '');

describe('its headers', () => {
    it('in the order they came, each as it was sent, one over several lines as one; the same name twice is there twice', () => {
        expect(headersOf(mail('Received: from app', '\tby mail', 'X-Twice: 1', 'Subject: =?utf-8?Q?Gr=C3=BC=C3=9Fe?=', 'x-twice: 2', 'X-Empty:', '', 'Not-A-Header: x'))).toEqual([
            { name: 'Received', value: 'from app by mail' }, { name: 'X-Twice', value: '1' }, { name: 'Subject', value: '=?utf-8?Q?Gr=C3=BC=C3=9Fe?=' }, { name: 'x-twice', value: '2' }, { name: 'X-Empty', value: '' },
        ]);
    });

    it('with bare line ends too; and none when there is none', () => {
        expect(headersOf('A: 1\nB: 2\n\nC: 3')).toEqual([{ name: 'A', value: '1' }, { name: 'B', value: '2' }]);
        expect(headersOf('\r\nbody: x')).toEqual([]);
    });
});

/** What the real Mailpit 1.30 puts over a mail that has no Message-ID and one more address in its envelope (measured). */
const OVER = ['Bcc: archive@example.test', 'Message-ID: <7DDb@mailpit>', 'Return-Path: <bounce@example.test>', 'Received: from app.example.test (app. [172.17.0.1])', '        by a23c8fb40738 (Mailpit) with SMTP', '        for <new.member@example.test>; Mon, 28 Dec 2026 08:17:58 +0000 (UTC)'];

describe('what Mailpit added on the way in', () => {
    it('is marked, up to its own Received; what the app sent under it is not, a Received of another server neither', () => {
        const added = (...lines: string[]) => headersOf(mail(...lines, '', 'x')).map((h) => [h.name, h.added === true]);
        expect(added(...OVER, 'Received: from a by relay.example.test', ...HEAD)).toEqual([['Bcc', true], ['Message-ID', true], ['Return-Path', true], ['Received', true], ['Received', false], ['From', false], ['To', false], ['Subject', false]]);
        expect(added('Received: from a by relay.example.test', ...HEAD)).toEqual([['Received', false], ['From', false], ['To', false], ['Subject', false]]);
    });

    it('so it is known which of them the app sent; and not known when nothing says where it ends', () => {
        expect(sentHeaders(mail(...OVER, ...HEAD, '', 'x'))).toEqual({ messageId: false, date: false, bcc: false });
        expect(sentHeaders(mail(...OVER.slice(2), ...HEAD, 'BCC: archive@example.test', 'Message-Id: <own@example.test>', 'Date: Sun, 27 Dec 2026 14:02:11 +0000', '', 'x'))).toEqual({ messageId: true, date: true, bcc: true });
        expect(sentHeaders(mail(...HEAD, '', 'x'))).toBeNull();
    });

    it('an opened mail says it', async () => {
        expect((await holding(mail(...OVER, ...HEAD, '', 'x')).mail.read('m2')).details?.sent).toEqual({ messageId: false, date: false, bcc: false });
    });
});

describe('which bodies the app wrote', () => {
    it('both, one of them, or none', () => {
        expect(bodiesOf(both('words', '<p>x</p>'), true)).toEqual({ text: 'there', html: 'there' });
        expect(bodiesOf(mail(...HEAD, 'Content-Type: text/html; charset=utf-8', '', '<p>x</p>'), true)).toEqual({ text: 'missing', html: 'there' });
        expect(bodiesOf(mail(...HEAD, '', 'words'), true)).toEqual({ text: 'there', html: 'missing' });
        expect(bodiesOf(mail(...HEAD, 'Content-Type: application/pdf', '', 'x'), true)).toEqual({ text: 'missing', html: 'missing' });
    });

    it('one that is there with nothing in it is said to be empty', () => {
        expect(bodiesOf(both(' ', '<p>x</p>'), true)).toEqual({ text: 'empty', html: 'there' });
    });

    it('in a mail with files: found inside, and a text file that came with it is no body', () => {
        const inside = ['--in', 'Content-Type: text/html', '', '<p>x</p>', '--in--'];
        const files = (...headers: string[]) => mail(...HEAD, 'Content-Type: multipart/mixed; boundary=out', '', '--out', 'Content-Type: multipart/related; boundary="in"', '', ...inside, '--out', ...headers, '', 'a note', '--out--', '');
        expect(bodiesOf(files('Content-Type: text/plain', 'Content-Disposition: attachment; filename="notes.txt"'), true)).toEqual({ text: 'missing', html: 'there' });
        expect(bodiesOf(files('Content-Type: text/plain', 'Content-Disposition: attachment'), true)).toEqual({ text: 'missing', html: 'there' });
        expect(bodiesOf(files('Content-Type: text/plain; name="notes.txt"'), true)).toEqual({ text: 'missing', html: 'there' });
        expect(bodiesOf(files('Content-Type: text/plain'), true)).toEqual({ text: 'there', html: 'there' });
    });

    it('cut before the end: what was not found is not known, never said to be missing', () => {
        const whole = both('words', '<p>x</p>');
        expect(bodiesOf(whole.slice(0, whole.indexOf('--b=1\r\nContent-Type: text/html')), false)).toEqual({ text: 'there', html: null });
    });

    it('a source made to be read without end is given up on', () => {
        const deep = Array.from({ length: 40 }, (_, i) => `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n`).join('');
        expect(bodiesOf(deep, true)).toEqual({ text: null, html: null });
        const many = `Content-Type: multipart/mixed; boundary=b\r\n\r\n${'--b\r\nContent-Type: image/png\r\n\r\nx\r\n'.repeat(5_000)}--b--`;
        expect(bodiesOf(many, true)).toEqual({ text: null, html: null });
    });
});

/** A Mailpit whose m2 has this source and these files; what was asked of it is recorded. */
function holding(raw: string | Uint8Array, over: Partial<MailpitMessage> = {}, files: Record<string, Uint8Array> = {}) {
    const f = fakeMailpit(), bytes = typeof raw === 'string' ? Buffer.from(raw) : raw, asked: string[] = [];
    f.overrides.set('m2', over);
    const reader = {
        ...f.reader,
        raw: async (id: string, max: number) => { asked.push(`raw:${id}:${max}`); return { bytes: bytes.slice(0, max), whole: bytes.byteLength <= max }; },
        part: async (id: string, part: string) => { asked.push(`part:${id}/${part}`); return files[part]!; },
    };
    const port: PersonMailPort = { ...f.port, reader: () => reader };
    return { mail: new PersonMail(port, () => {}), asked };
}

describe('an opened mail', () => {
    it('says what it has of itself, and names its files so that they can be asked for', async () => {
        const t = holding(both('words', '<p>x</p>'), {
            Bcc: [who('archive@example.test')], ReplyTo: [who('help@example.test')], ReturnPath: 'bounce@example.test', MessageID: 'a1@example.test', Size: 18_842,
            Attachments: [{ PartID: '3', FileName: 'invoice.pdf', ContentType: 'application/pdf', ContentID: '', Size: 2048 }],
            Inline: [{ PartID: '2', FileName: 'logo.png', ContentType: 'image/png', ContentID: 'logo@x', Size: 70 }],
        });
        const m = await t.mail.read('m2');
        expect(m.details).toEqual({ bcc: ['archive@example.test'], replyTo: ['help@example.test'], returnPath: 'bounce@example.test', messageId: 'a1@example.test', size: 18_842, bodies: { text: 'there', html: 'there' }, sent: null });
        expect(m.attachmentFiles).toEqual([{ name: 'invoice.pdf', size: 2048, type: 'application/pdf', part: '3' }, { name: 'logo.png', size: 70, type: 'image/png', part: '2', inline: true }]);
        // How many the list says it has is Mailpit's own count, without what its HTML draws.
        expect(m.attachments).toBe(1);
    });

    it('a mail without a text part says so, though Mailpit wrote one', async () => {
        const m = await holding(mail(...HEAD, 'Content-Type: text/html', '', '<p>Hello</p>'), { Text: 'Hello', HTML: '<p>Hello</p>' }).mail.read('m2');
        expect(m.text).toBe('Hello');
        expect(m.details?.bodies).toEqual({ text: 'missing', html: 'there' });
    });

    it('its source not read: the mail is, and nothing is said to be missing', async () => {
        const f = fakeMailpit();
        const m = await new PersonMail({ ...f.port, reader: () => ({ ...f.reader, raw: async () => { throw new Error('500'); } }) }, () => {}).read('m2');
        expect(m.text).toContain('4821');
        expect(m.details?.bodies).toEqual({ text: null, html: null });
    });

    it('a text of some MB is cut, and that is said', async () => {
        const at = await holding(both('x', 'y'), { Text: 'x'.repeat(MAIL_TEXT_MAX) }).mail.read('m2');
        expect([at.text.length, at.textCut]).toEqual([MAIL_TEXT_MAX, undefined]);
        const over = await holding(both('x', 'y'), { Text: 'x'.repeat(MAIL_TEXT_MAX + 1) }).mail.read('m2');
        expect([over.text.length, over.textCut]).toEqual([MAIL_TEXT_MAX, true]);
    });
});

describe('its source', () => {
    it('comes with its headers; one of some MB is cut, and that is said', async () => {
        const small = holding(both('grüße', '<p>x</p>')), s = await small.mail.source('m2');
        expect(s).toMatchObject({ id: 'm2', raw: both('grüße', '<p>x</p>'), cut: false });
        expect(s.headers.map((h) => h.name)).toEqual(['From', 'To', 'Subject', 'Content-Type']);
        expect(small.asked).toEqual([`raw:m2:${MAIL_RAW_SHOWN}`]);
        const large = await holding(mail(...HEAD, '', 'x'.repeat(3 * MAIL_RAW_SHOWN))).mail.source('m2');
        expect([large.raw.length, large.cut]).toEqual([MAIL_RAW_SHOWN, true]);
    });

    it('is read from Mailpit no further than is wanted', async () => {
        let given = 0, stopped = false;
        const asked: string[] = [];
        const reader = mailpitReader('http://127.0.0.1:1/', (async (url: string) => {
            asked.push(url);
            return new Response(new ReadableStream({ pull(c) { if (given >= 100) c.close(); else { given++; c.enqueue(new Uint8Array(1000)); } }, cancel() { stopped = true; } }));
        }) as unknown as typeof fetch);
        const cut = await reader.raw!('a/b', 2_500);
        expect([cut.bytes.byteLength, cut.whole, stopped]).toEqual([2_500, false, true]);
        expect(given).toBeLessThan(10);
        expect(asked).toEqual(['http://127.0.0.1:1/api/v1/message/a%2Fb/raw']);
        given = 98;
        const all = await reader.raw!('a/b', 2_500);
        expect([all.bytes.byteLength, all.whole]).toEqual([2_000, true]);
    });
});

describe('a file of it', () => {
    const bytes = (n: number) => Uint8Array.from({ length: n }, (_, i) => i % 251);
    const pdf = (Size: number) => ({ Attachments: [{ PartID: '3', FileName: 'invoice.pdf', ContentType: 'application/pdf', ContentID: '', Size }] });
    /** All of it, as the window puts it together. */
    const whole = async (t: ReturnType<typeof holding>, part: string | null) => {
        const pieces: Buffer[] = [];
        for (let next: number | null = 0; next !== null;) { const f = await t.mail.file('m2', part, next); expect([f.id, f.part]).toEqual(['m2', part]); pieces.push(Buffer.from(f.base64, 'base64')); next = f.next; }
        return pieces;
    };

    it('comes byte for byte, a large one in pieces', async () => {
        const small = await whole(holding('x', pdf(5), { 3: bytes(5) }), '3');
        expect(small.map((p) => [...p])).toEqual([[0, 1, 2, 3, 4]]);
        const large = await whole(holding('x', pdf(2 * MAIL_FILE_PIECE + 1), { 3: bytes(2 * MAIL_FILE_PIECE + 1) }), '3');
        expect(large.map((p) => p.byteLength)).toEqual([MAIL_FILE_PIECE, MAIL_FILE_PIECE, 1]);
        expect(Buffer.concat(large).equals(Buffer.from(bytes(2 * MAIL_FILE_PIECE + 1)))).toBe(true);
    });

    it('the mail itself, byte for byte, whatever its letters are', async () => {
        const raw = Buffer.concat([Buffer.from(mail(...HEAD, '', '')), Buffer.from([0xe9, 0xff, 0x00, 0x0a])]);
        expect(Buffer.concat(await whole(holding(raw), null)).equals(raw)).toBe(true);
    });

    it('only one the mail has, only from a place in it, and none that is too large', async () => {
        const t = holding('x', pdf(5), { 3: bytes(5) });
        for (const part of ['9', '../3', '', 7 as never]) await expect(t.mail.file('m2', part, 0), String(part)).rejects.toThrow(/no such file/);
        for (const from of [-1, 0.5, 6, Number.NaN, '0' as never]) await expect(t.mail.file('m2', '3', from), String(from)).rejects.toThrow(/no such place/);
        expect(t.asked.filter((a) => a.startsWith('part:m2/') && a !== 'part:m2/3')).toEqual([]);
        await expect(holding('x', pdf(MAIL_FILE_MAX + 1)).mail.file('m2', '3', 0)).rejects.toThrow(/larger than 32 MB/);
        await expect(holding(new Uint8Array(MAIL_FILE_MAX + 1)).mail.file('m2', null, 0)).rejects.toThrow(/larger than 32 MB/);
    });
});

it('both are reads: answered beside whatever else the window has asked for', () => {
    for (const kind of ['mail.source', 'mail.file']) expect(isMailRead({ kind } as never), kind).toBe(true);
});
