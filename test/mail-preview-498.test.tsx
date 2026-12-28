// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenieMailDetails, GenieMailFile, GenieMailItem, GenieMailList, GenieMailMessage, GenieMailSource } from '../src/core/genie-mail-inbox.js';
import { GenieMailPage, type GenieMailPageProps } from '../src/renderer/components/PersonInbox.js';
import { mailDocument } from '../src/renderer/mail-html.js';
import { settle } from './inbox-genie-mail-1135.fixtures.js';

const copied = vi.hoisted(() => [] as string[]);
vi.mock('../src/renderer/clipboard.js', async (real) => ({ ...(await real<object>()), copyToClipboard: async (p: { plain: string }) => { copied.push(p.plain); return true; } }));

/**
 * ONE MAIL, FOR SOMEBODY WHO TESTS WHAT AN APP SENDS (Tynn #498), the page's half. What Chromium makes of it, at both widths and in
 * both themes, with a real Mailpit: scripts/mail-html-cdp.mjs.
 */
const item: GenieMailItem = { id: 'm1', from: 'no-reply@example.test', fromName: 'Storefront', to: ['new.member@example.test'], subject: 'You are invited', snippet: '', at: Date.parse('2026-12-27T14:02:11Z'), unread: false, attachments: 0, inboxes: [], workspaces: ['storefront'] };
const LIST: GenieMailList = { total: 2, items: [item, { ...item, id: 'm2', subject: 'Another' }] };
const details = (over: Partial<GenieMailDetails> = {}): GenieMailDetails => ({ bcc: [], replyTo: [], returnPath: '', messageId: '', size: 18_842, bodies: { text: 'there', html: 'there' }, sent: { messageId: true, date: true, bcc: false }, ...over });
const mail = (over: Partial<GenieMailMessage> = {}): GenieMailMessage => ({ ...item, cc: [], text: 'its text', html: '<p>its look</p>', htmlOnly: false, attachmentFiles: [], details: details(), ...over });
const source: GenieMailSource = { id: 'm1', raw: 'Subject: x\r\nX-Twice: 1\r\n\r\n<b>raw</b>', cut: false, headers: [{ name: 'Subject', value: 'x' }, { name: 'X-Twice', value: '1' }, { name: 'X-Twice', value: '2' }] };

const g = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let host: HTMLDivElement, root: Root;
beforeEach(() => { g.IS_REACT_ACT_ENVIRONMENT = true; copied.length = 0; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); });
const $ = (sel: string) => host.querySelector<HTMLElement>(sel);
const words = (sel: string) => $(sel)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
const click = (sel: string) => act(async () => { const el = $(sel); if (!el) throw new Error(`no ${sel}`); el.click(); await settle(); });
const tab = (name: string) => click(`[data-mail-as="${name}"]`);
const open = (message: GenieMailMessage | ((id: string) => GenieMailMessage), over: Partial<GenieMailPageProps> = {}) => act(async () => {
    root.render(<GenieMailPage changed={1} openId="m1" list={async () => LIST} read={async (id) => (typeof message === 'function' ? message(id) : message)} source={async () => source} onOpen={() => {}} {...over} />);
    await settle();
});

describe('its views', () => {
    it('Preview first; Text, HTML, Raw and Headers are plain text, each with a Copy of exactly that', async () => {
        await open(mail({ html: '<p>its <b>look</b></p>' }));
        expect([...host.querySelectorAll('[data-mail-as]')].map((t) => t.getAttribute('data-mail-as'))).toEqual(['look', 'text', 'html', 'raw', 'headers', 'files']);
        expect($('iframe[data-mail-html]')!.getAttribute('sandbox')).toBe('allow-popups');
        for (const [name, sel, text] of [['text', '[data-mail-text]', 'its text'], ['html', '[data-mail-source="html"]', '<p>its <b>look</b></p>'], ['raw', '[data-mail-source="raw"]', source.raw]] as const) {
            await tab(name);
            expect($('iframe'), name).toBeNull();
            expect($(sel)!.textContent, name).toBe(text);
            expect($(sel)!.children, name).toHaveLength(0);
            await click('[data-action="mail-copy"]');
            expect(copied.at(-1), name).toBe(text);
        }
        await tab('headers');
        expect([...host.querySelectorAll('[data-mail-header]')].map((h) => h.textContent)).toEqual(['Subjectx', 'X-Twice1', 'X-Twice2']);
        expect(words('[data-mail-headers-count]')).toBe('3 headers, in the order they came');
        await click('[data-action="mail-copy"]');
        expect(copied.at(-1)).toBe('Subject: x\nX-Twice: 1\nX-Twice: 2');
    });

    it('the tab and the width stay when the next mail is opened', async () => {
        const each = (id: string) => mail({ id });
        await open(each);
        await click('[data-mail-wide="phone"]');
        await open(each, { openId: 'm2' });
        expect($('[data-mail-open="m2"] [data-mail-width="phone"]')).not.toBeNull();
        await tab('text');
        await open(each, { openId: null });
        await open(each);
        expect($('[data-mail-open="m1"] [data-mail-panel="text"]')).not.toBeNull();
        await tab('look');
        expect($('[data-mail-width="phone"]')).not.toBeNull();
    });

    it('the source is asked for when it is looked at, not by opening the mail; one that does not come says why, and can be asked again', async () => {
        const asked: string[] = [];
        await open(mail(), { source: async (id) => { asked.push(id); if (asked.length === 1) throw new Error('Mailpit is away'); return source; } });
        await tab('html');
        expect(asked).toEqual([]);
        await tab('raw');
        expect(words('[data-mail-source-problem]')).toContain('Mailpit is away');
        await click('[data-action="mail-source-again"]');
        expect(asked).toEqual(['m1', 'm1']);
        expect($('[data-mail-source="raw"]')).not.toBeNull();
    });
});

describe('its width', () => {
    it('a phone’s is 390 px of the frame itself; the desktop’s is what there is, never under 600', async () => {
        await open(mail());
        const frame = () => $('iframe[data-mail-html]')!;
        expect([frame().style.width, frame().style.minWidth]).toEqual(['100%', '600px']);
        expect(frame().getAttribute('srcdoc')).not.toContain('scrollbar-width');
        await click('[data-mail-wide="phone"]');
        expect([frame().style.width, frame().style.minWidth]).toEqual(['390px', '']);
        // A line on the frame would take its px from the 390, and so would a scroll bar.
        expect(frame().getAttribute('srcdoc')).toContain('html{scrollbar-width:none!important}');
        expect(frame().className).toContain('border-0');
        expect($('[data-mail-wide="phone"]')!.getAttribute('aria-pressed')).toBe('true');
    });

    it('is offered only where a mail is drawn', async () => {
        await open(mail());
        expect($('[data-mail-wide]')).not.toBeNull();
        await tab('text');
        expect($('[data-mail-wide]')).toBeNull();
    });
});

describe('what is missing is said', () => {
    it('no HTML part: Preview says so and shows the text; HTML says it too', async () => {
        const { html: _html, ...none } = mail({ details: details({ bodies: { text: 'there', html: 'missing' } }) });
        await open(none);
        expect(words('[data-mail-no-html]')).toBe('This mail has no HTML part. This is its text.');
        expect(words('[data-mail-text]')).toBe('its text');
        await tab('html');
        expect(words('[data-mail-no-html]')).toBe('This mail has no HTML part.');
    });

    it('no text part: marked at the tab, and said there; the text under it is Genie Mail’s own', async () => {
        await open(mail({ text: 'made from it', details: details({ bodies: { text: 'missing', html: 'there' } }) }));
        expect($('[data-mail-as="text"] [data-mail-finding]')).not.toBeNull();
        await tab('text');
        expect(words('[data-mail-no-text]')).toBe('This mail has no text part. Genie Mail made this one from its HTML.');
        expect(words('[data-mail-text]')).toBe('made from it');
    });

    it('an empty text part is said to be empty', async () => {
        await open(mail({ text: '', details: details({ bodies: { text: 'empty', html: 'there' } }) }));
        await tab('text');
        expect(words('[data-mail-no-text]')).toBe('Its text part is empty.');
    });

    it('CONTROL: with both, or when it is not known, nothing is said to be missing', async () => {
        for (const text of ['there', null] as const) {
            // Closed first: a mail that is open is not read again.
            await act(async () => { root.render(null); });
            await open(mail({ details: details({ bodies: { text, html: 'there' } }) }));
            await tab('text');
            expect($('[data-mail-finding], [data-mail-no-text]'), String(text)).toBeNull();
            await tab('look');
        }
    });

    it('a Genie before this one on the other side: no claim about its parts, and what it cannot hand out is said', async () => {
        const { details: _details, ...old } = mail({ attachmentFiles: [{ name: 'invoice.pdf', size: 2048 }] });
        await open(old, { source: async () => { throw new Error('asked'); } });
        expect($('[data-mail-finding]')).toBeNull();
        await tab('raw');
        expect(words('[data-mail-source-problem]')).toBe('The Genie on that computer is too old to show this.');
        await tab('files');
        expect(words('[data-mail-attachment]')).toContain('invoice.pdf');
        expect($('[data-action="mail-save"]')).toBeNull();
    });
});

describe('a long one', () => {
    it('is drawn a part at a time, and Copy has all of it', async () => {
        const html = 'x'.repeat(640 * 1024);
        await open(mail({ html }));
        await tab('html');
        expect($('[data-mail-source="html"]')!.textContent).toHaveLength(256 * 1024);
        expect(words('[data-mail-more]')).toContain('40% is shown.');
        await click('[data-action="mail-copy"]');
        expect(copied.at(-1) === html).toBe(true);
        await click('[data-action="mail-more"]');
        await click('[data-action="mail-more"]');
        expect($('[data-mail-source="html"]')!.textContent).toHaveLength(640 * 1024);
        expect($('[data-mail-more]')).toBeNull();
    });

    it('a source that came cut says of how much, and that Copy has what is here', async () => {
        await open(mail({ details: details({ size: 5 * 1024 * 1024 }) }), { source: async () => ({ ...source, cut: true }), file: async () => { throw new Error('not asked'); } });
        await tab('raw');
        expect(words('[data-mail-cut]')).toBe('The first 1 MB of 5.0 MB is shown. The file has all of it.');
        expect(words('[data-action="mail-copy"]')).toContain('Copy what is here');
    });
});

describe('Details', () => {
    it('are closed at first, and have only what the mail has; Bcc says where it comes from', async () => {
        await open(mail({ details: details({ bcc: ['archive@example.test'], messageId: 'a1@example.test' }) }));
        expect($('[data-mail-details]')).toBeNull();
        await click('[data-action="mail-details"]');
        expect([...host.querySelectorAll('[data-mail-detail]')].map((d) => d.getAttribute('data-mail-detail'))).toEqual(['From', 'To', 'Bcc', 'Date', 'Size', 'Message-ID', 'Workspace']);
        expect(words('[data-mail-detail="From"]')).toContain('Storefront <no-reply@example.test>');
        expect(words('[data-mail-detail="Bcc"]')).toContain('archive@example.test');
        expect(words('[data-mail-detail="Size"]')).toBe('Size18 KB');
    });

    it('what the app did not send itself is said, and a Bcc header that it did', async () => {
        const has = { bcc: ['archive@example.test'], messageId: 'a1@mailpit' };
        const notes = async (sent: GenieMailDetails['sent']) => {
            await act(async () => { root.render(null); });
            await open(mail({ details: details({ ...has, sent }) }));
            await click('[data-action="mail-details"]');
            return ['Bcc', 'Date', 'Message-ID'].map((name) => words(`[data-mail-note="${name}"]`));
        };
        expect(await notes({ messageId: true, date: true, bcc: false })).toEqual(['From the envelope: whom the app sent it to, named in neither To nor Cc.', null, null]);
        expect(await notes({ messageId: false, date: false, bcc: true })).toEqual(['The app sent this as a header: everybody who gets the mail may see it.', 'The app sent no date: this is when the mail came.', 'The app sent none: Genie Mail made this one.']);
        expect(await notes(null)).toEqual(['Named in neither To nor Cc.', null, null]);
    });

    it('headers that Genie Mail added are marked, and counted in Raw too', async () => {
        const added: GenieMailSource = { ...source, headers: [{ name: 'Message-ID', value: '<x@mailpit>', added: true }, { name: 'Received', value: 'by x (Mailpit)', added: true }, ...source.headers] };
        await open(mail(), { source: async () => added });
        await tab('headers');
        expect([...host.querySelectorAll('[data-mail-header]')].map((h) => h.querySelector('[data-mail-added]') !== null)).toEqual([true, true, false, false, false]);
        expect(words('[data-mail-headers-count]')).toBe('5 headers, in the order they came. Genie Mail added the first 2.');
        await tab('raw');
        expect(words('[data-mail-added-raw]')).toBe('Genie Mail added the first 2 headers.');
    });

    it('a long list of addresses is counted over the mail, and whole in Details', async () => {
        const to = Array.from({ length: 40 }, (_, i) => `member${i}@example.test`);
        await open(mail({ to }));
        expect(words('[data-mail-who]')).toBe('Storefront to member0@example.test, member1@example.test and 38 more');
        await click('[data-action="mail-details"]');
        expect(words('[data-mail-detail="To"]')).toContain('member39@example.test');
    });
});

describe('its files', () => {
    const files = [{ name: 'invoice.pdf', size: 5, type: 'application/pdf', part: '3' }, { name: 'logo.png', size: 70, type: 'image/png', part: '2', inline: true }, { name: 'film.mov', size: 40 * 1024 * 1024, type: 'video/quicktime', part: '4' }];
    /** What was saved: its name and its bytes. */
    function saves() {
        const saved: Array<{ name: string; blob: Blob }> = [], blobs: Blob[] = [];
        vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => { blobs.push(b as Blob); return 'blob:x'; });
        vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { saved.push({ name: this.download, blob: blobs.at(-1)! }); });
        return saved;
    }

    it('name, type and size, counted at the tab; Save puts the pieces together, and nothing was fetched before', async () => {
        const saved = saves(), asked: unknown[] = [];
        const file = async (id: string, part: string | null, from: number): Promise<GenieMailFile> => { asked.push([id, part, from]); return from === 0 ? { id, part, base64: btoa('abc'), next: 3 } : { id, part, base64: btoa('de'), next: null }; };
        await open(mail({ attachmentFiles: files }), { file });
        expect(words('[data-mail-as="files"]')).toBe('Attachments3');
        await tab('files');
        expect([...host.querySelectorAll('[data-mail-attachment]')].map((a) => a.textContent)).toEqual(['invoice.pdfapplication/pdf · 5 BSave', 'logo.pngimage/png · 70 B · inside the mailSave', 'film.movvideo/quicktime · 40.0 MBToo large to save here']);
        expect(asked).toEqual([]);
        await click('[data-mail-part="3"]');
        expect(asked).toEqual([['m1', '3', 0], ['m1', '3', 3]]);
        expect(saved.map((s) => s.name)).toEqual(['invoice.pdf']);
        expect(await saved[0]!.blob.text()).toBe('abcde');
    });

    it('the mail itself, as a file named after its subject', async () => {
        const saved = saves(), asked: unknown[] = [];
        await open(mail({ subject: 'Invoice 7/2026: "paid"?' }), { file: async (id, part, from) => { asked.push([id, part, from]); return { id, part, base64: btoa('raw'), next: null }; } });
        await tab('raw');
        await click('[data-action="mail-save"]');
        expect(asked).toEqual([['m1', null, 0]]);
        expect(saved.map((s) => s.name)).toEqual(['Invoice 7 2026 paid.eml']);
    });

    it('one that does not come says why, and saves nothing', async () => {
        const saved = saves();
        await open(mail({ attachmentFiles: files }), { file: async () => { throw new Error('Mailpit is away'); } });
        await tab('files');
        await click('[data-mail-part="3"]');
        expect(host.textContent + document.body.textContent!).toContain('Mailpit is away');
        expect(saved).toEqual([]);
    });
});

describe('the open mail in the list', () => {
    it('is marked by more than its colour, and only that one', async () => {
        await open(mail());
        expect([...host.querySelectorAll('[data-mail-item]')].map((r) => [r.getAttribute('data-mail-item'), r.querySelector('[data-mail-here]') !== null])).toEqual([['m1', true], ['m2', false]]);
    });
});

describe('its age', () => {
    const DAY = 86_400_000;
    const age = () => $('[data-mail-subject] + span')?.textContent ?? null;
    it('over the mail is when it came, as in the list; the date the app wrote into it is under Details', async () => {
        const wrote = item.at - DAY;
        await open(mail({ at: wrote }), { now: item.at + 24_000 });
        expect($('[data-mail-item="m1"]')!.textContent).toContain('24s');
        expect(age()).toBe('24s');
        await click('[data-action="mail-details"]');
        expect($('[data-mail-detail="Date"]')!.textContent).toBe(`Date${new Date(wrote).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' })}`);
    });

    it('is not shown while the list has no row for it: when it came is not known', async () => {
        await open(mail({ id: 'm9', at: item.at - DAY }), { openId: 'm9', now: item.at + 24_000 });
        expect($('[data-mail-open="m9"]')).not.toBeNull();
        expect(age()).toBeNull();
    });
});

describe('a link’s address', () => {
    const page = (html: string) => { const { doc } = mailDocument(html); return { doc, page: new DOMParser().parseFromString(doc, 'text/html') }; };

    it('stands at the bottom edge while the mouse is on it, and no tip covers the mail', () => {
        const { page: p } = page('<a href="https://example.test/go?a=1&amp;b=2" title="Your bank">Confirm</a><a href="mailto:x@example.test">Write</a>');
        const [web, other] = [...p.querySelectorAll('a')];
        expect(web!.hasAttribute('title')).toBe(false);
        expect(web!.querySelector('genie-address')!.textContent).toBe('https://example.test/go?a=1&b=2');
        expect(other!.querySelector('genie-address')).toBeNull();
    });

    it('the mail can neither write one nor restyle it: the rules for it are in a layer without a name, before the mail’s', () => {
        const { doc, page: p } = page('<style>genie-address{display:none!important}</style><genie-address>https://bank.example.test</genie-address>');
        expect(p.querySelector('genie-address')).toBeNull();
        const ours = doc.indexOf('@layer{');
        expect(ours).toBeGreaterThan(0);
        expect(ours).toBeLessThan(doc.indexOf('genie-address{display:none!important}</style>'));
        expect(doc.slice(ours, doc.indexOf('</style>', ours))).toMatch(/a:hover>genie-address[^}]*position:fixed!important[^}]*bottom:0!important/);
    });
});
