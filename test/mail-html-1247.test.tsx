// @vitest-environment happy-dom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GenieMailList, GenieMailMessage } from '../src/core/genie-mail-inbox.js';
import { mailItemOf, mailMessageOf } from '../src/main/feature-mail.js';
import { GenieMailPage, GenieMailPageView } from '../src/renderer/components/PersonInbox.js';
import { mailDocument } from '../src/renderer/mail-html.js';
import { fullMessage, INBOXES, NAMES, settle, SUMMARIES } from './inbox-genie-mail-1135.fixtures.js';

/**
 * A MAIL WITH HTML IS READ AS IT LOOKS (Tynn #1247): the window's half.
 *  1. what is drawn is built anew from an allow-list: no script, no handler, no frame, no form, nothing that loads by itself;
 *  2. it is drawn in a frame with no script and no part in Genie's page, whose own policy lets nothing remote in;
 *  3. remote pictures come only after the person asks, and what did not come is said;
 *  4. a link leaves the frame for the person's browser, on a click, and says where it goes.
 * What Chromium makes of it: scripts/mail-html-cdp.mjs, in the real app.
 */
const PIC = 'data:image/png;base64,iVBORw0KGgo=';
const REMOTE = 'https://pictures.example.test/a.png';
const PLAIN = 'http://pictures.example.test/c.png';
/** The document as the frame reads it. */
const drawn = (html: string, options?: Parameters<typeof mailDocument>[1]) => {
    const made = mailDocument(html, options);
    return { ...made, page: new DOMParser().parseFromString(made.doc, 'text/html') };
};

describe('1. what is drawn', () => {
    it('keeps what a mail looks like: its words, tables, colours, styles and its own style sheet', () => {
        const { page, doc } = drawn('<html><head><title>T</title><style>.code { color: red }</style></head><body bgcolor="#eeeeee" style="margin:0"><table width="600" cellpadding="8"><tr><td align="center" class="code" style="font-size:20px"><b>4821</b> &lt;ok&gt; &amp;</td></tr></table></body></html>');
        const cell = page.querySelector('table[width="600"][cellpadding="8"] td')!;
        expect(cell.getAttribute('align')).toBe('center');
        expect(cell.getAttribute('style')).toBe('font-size:20px');
        expect(cell.textContent).toBe('4821 <ok> &');
        expect(doc).toContain('.code { color: red }');
        expect(doc).toContain('#eeeeee');
        expect(page.body.textContent).not.toContain('T');
    });

    it.each([
        ['a script', '<script>steal()</script>'], ['an SVG', '<svg><a href="javascript:steal()"><text>steal()</text></a></svg>'], ['a handler', '<p onclick="steal()" ONMOUSEOVER="steal()">x</p>'], ['a picture’s handler', '<img src="x" onerror="steal()">'],
        ['a javascript link', '<a href="javascript:steal()">x</a>'], ['one hidden by entities', '<a href="java&#115;cript&colon;steal()">x</a>'], ['one split by a tab', '<a href="java\tscript:steal()">x</a>'],
        ['a frame', '<iframe srcdoc="<script>steal()</script>"></iframe>'], ['a plugin', '<object data="steal()"></object><embed src="steal()">'], ['a refresh', '<meta http-equiv="refresh" content="0;url=https://steal()/">'],
        ['a base', '<base href="https://steal()/">'], ['a style sheet', '<link rel="stylesheet" href="https://steal()/x.css">'], ['a form', '<form action="https://steal()/"><input name="steal()"><button formaction="https://steal()/">Go</button></form>'],
        ['a template', '<template><script>steal()</script></template>'], ['a comment', '<!--[if mso]><script>steal()</script><![endif]-->'], ['a video', '<video src="https://steal()/v.mp4" autoplay></video>'],
    ])('leaves out %s', (_what, html) => {
        const { doc, page } = drawn(`<p>before</p>${html}<p>after</p>`);
        expect(doc).not.toContain('steal()');
        expect(page.querySelector('script, iframe, object, embed, form, input, button, base, link, template, svg, video, [srcdoc]')).toBeNull();
        expect(page.body.textContent).toContain('before');
        expect(page.body.textContent).toContain('after');
    });

    it('leaves out a script in an SVG', () => {
        // happy-dom's parser loses everything after such a script by itself (measured), so the words after it are held in Chromium: scripts/mail-html-cdp.mjs, 2b.
        const { doc, page } = drawn('<p>before</p><svg><script>steal()</script></svg>');
        expect(doc).not.toContain('steal()');
        expect(page.querySelector('svg, script')).toBeNull();
        expect(page.body.textContent).toBe('before');
    });

    it('a mail cannot close its style sheet early, nor an attribute, to write markup of its own', () => {
        const { page } = drawn('<style>a{} <\\/style><img src=x></style><p title="&quot;&gt;&lt;img src=x&gt;" style="font-family:&quot;A&quot;">x</p>');
        expect(page.querySelector('img')).toBeNull();
        expect(page.querySelector('p')!.getAttribute('title')).toBe('"><img src=x>');
        const joined = drawn('<style></st@import "x";yle><img id="out" src="x"></style>');
        expect(joined.page.querySelector('#out')).toBeNull();
    });

    it('old comment marks in a style sheet go, whichever way they are nested, and its first rule stays', () => {
        for (const css of ['<!-- .code { color: red } -->', '<!<!---- .code { color: red } -->', '<!-- .code { color: red } --!>']) {
            const sheet = drawn(`<style>${css}</style><p class="code">x</p>`).doc.split('<style>').at(-1)!.split('</style>')[0]!;
            expect(sheet).toContain('.code { color: red }');
            expect(sheet).not.toContain('<');
        }
        expect(drawn('<style><!-- .code { color: red } --></style>').doc).toContain('<style> .code { color: red } </style>');
    });

    it('a style sheet loads nothing: no import, no address; a picture that is in it stays', () => {
        const { doc } = drawn(`<style>@import url("https://css.example.test/x.css"); @IMPORT 'https://css.example.test/y.css'; b { background: URL( "${REMOTE}" ) } i { background: url(${PIC}) }</style><p style="background:url('${REMOTE}');color:red">x</p>`);
        expect(doc).not.toContain('example.test');
        expect(doc).toContain(PIC);
        expect(doc).toContain('color:red');
    });
});

describe('2. the frame', () => {
    it('its own policy lets nothing in but the pictures and styles written into it, looks no name up early, and comes before the mail', () => {
        const { doc, page } = drawn('<style>p{}</style><p>x</p>');
        const policy = page.querySelector('meta[http-equiv="Content-Security-Policy"]')!;
        expect(policy.getAttribute('content')).toBe("default-src 'none'; img-src data:; style-src 'unsafe-inline'");
        expect(page.querySelector('meta[http-equiv="x-dns-prefetch-control"]')!.getAttribute('content')).toBe('off');
        expect(doc.indexOf('Content-Security-Policy')).toBeLessThan(doc.indexOf('<style'));
        expect(doc.startsWith('<!doctype html>')).toBe(true);
    });
});

const name = (id: string) => NAMES[id] ?? null;
const LIST: GenieMailList = { total: 4, items: SUMMARIES.map((s) => mailItemOf(s, INBOXES, { id: 'shared', sendApiClosed: true }, name)) };
const mail = (over: Partial<GenieMailMessage>): GenieMailMessage => ({ ...mailMessageOf(fullMessage('m4'), INBOXES, { id: 'shared', sendApiClosed: true }, name), ...over });

describe('3. pictures', () => {
    it('a remote one is left out and named, once; its words stand in for it', () => {
        const { page, remote, doc } = drawn(`<img src="${REMOTE}" alt="Our shop" width="40" srcset="https://pictures.example.test/b.png 2x"><img src=" ${REMOTE} "><img src="http://pictures.example.test/c.png">`);
        expect(remote).toEqual([REMOTE, 'http://pictures.example.test/c.png']);
        expect(doc).not.toContain('pictures.example.test');
        expect([...page.querySelectorAll('img')].map((i) => [i.getAttribute('src'), i.getAttribute('alt')])).toEqual([[null, 'Our shop'], [null, null], [null, null]]);
    });

    it('once it is there it is drawn from the data, and no longer named', () => {
        const { page, remote, doc } = drawn(`<img src="${REMOTE}" width="40">`, { pictures: { [REMOTE]: PIC } });
        expect(page.querySelector('img')!.getAttribute('src')).toBe(PIC);
        expect(remote).toEqual([]);
        expect(doc).not.toContain(REMOTE);
    });

    it('one in the mail itself is drawn, by its content id; one that is written in it too; nothing else has a source', () => {
        const { page, remote } = drawn(`<img src="cid:logo%40x"><img src="${PIC}"><img src="cid:gone"><img src="/a.png"><img src="data:image/svg+xml,<svg/>"><img src="data:text/html,x">`, { inline: { 'logo@x': PIC } });
        expect([...page.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual([PIC, PIC, null, null, null, null]);
        expect(remote).toEqual([]);
    });

    it('what a host answers is drawn only when it is a picture', () => {
        const { page, remote } = drawn(`<img src="${REMOTE}"><img src="cid:a">`, { pictures: { [REMOTE]: 'https://elsewhere.example.test/x.png' }, inline: { a: 'https://elsewhere.example.test/y.png' } });
        expect([...page.querySelectorAll('img')].map((i) => i.getAttribute('src'))).toEqual([null, null]);
        expect(remote).toEqual([REMOTE]);
    });
});

describe('4. links', () => {
    it('one to the web opens outside the frame, and its address shows; any other is words', () => {
        const { page } = drawn('<a href="https://example.test/go?a=1&amp;b=2" title="Your bank" target="_top" ping="https://ping.example.test/">Confirm</a><a href="mailto:x@example.test">Write</a><a href="/local">Here</a><a href="file:///x">File</a>');
        const [web, ...rest] = [...page.querySelectorAll('a')];
        expect(Object.fromEntries([...web!.attributes].map((a) => [a.name, a.value]))).toEqual({ href: 'https://example.test/go?a=1&b=2', target: '_blank', rel: 'noopener noreferrer' });
        expect(web!.querySelector('genie-address')!.textContent).toBe('https://example.test/go?a=1&b=2');
        expect(rest.map((a) => [a.textContent, a.hasAttribute('href')])).toEqual([['Write', false], ['Here', false], ['File', false]]);
    });
});

describe('the open mail', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    const $ = (sel: string) => host.querySelector<HTMLElement>(sel);
    const click = async (sel: string) => { const el = $(sel); if (!el) throw new Error(`no ${sel}`); await act(async () => { el.click(); await settle(); }); };
    const open = (message: GenieMailMessage, pictures?: (id: string, urls: readonly string[]) => Promise<Readonly<Record<string, string>>>) => act(async () => {
        root.render(<GenieMailPage changed={1} openId="m4" list={async () => LIST} read={async () => message} pictures={pictures} onOpen={() => {}} />);
        await settle();
    });
    const page = () => new DOMParser().parseFromString($('iframe[data-mail-html]')!.getAttribute('srcdoc')!, 'text/html');

    it('is drawn in a frame that runs no script and has no part in this page; only its links may open outside it', async () => {
        await open(mail({ html: '<p>Your <b>code</b></p><script>steal()</script>', text: '', htmlOnly: true }));
        const frame = $('iframe[data-mail-html]')!;
        expect(frame.getAttribute('sandbox')).toBe('allow-popups');
        expect(frame.hasAttribute('src')).toBe(false);
        expect(page().body.textContent).toContain('Your code');
        expect(frame.getAttribute('srcdoc')).not.toContain('steal()');
        expect($('[data-mail-html-only]')).toBeNull();
    });

    it('with a text as well: it opens as it looks, and its text is one press away, and back', async () => {
        await open(mail({ html: '<p>Your <b>code</b></p>', text: 'Your *code*' }));
        expect($('iframe[data-mail-html]')).not.toBeNull();
        expect($('[data-mail-as="look"]')!.getAttribute('aria-selected')).toBe('true');
        await click('[data-mail-as="text"]');
        expect($('iframe[data-mail-html]')).toBeNull();
        expect($('[data-mail-text]')!.textContent).toBe('Your *code*');
        expect($('[data-mail-as="text"]')!.getAttribute('aria-selected')).toBe('true');
        await click('[data-mail-as="look"]');
        expect($('iframe[data-mail-html]')).not.toBeNull();
    });

    it('asks for its remote pictures only when the person presses, for exactly those, and then draws them', async () => {
        const asked: Array<[string, readonly string[]]> = [];
        let answer: (p: Record<string, string>) => void = () => {};
        await open(mail({ html: `<p>Hi</p><img src="${REMOTE}">` }), (id, urls) => { asked.push([id, urls]); return new Promise((r) => { answer = r; }); });
        expect(asked).toEqual([]);
        expect(page().querySelector('img')!.hasAttribute('src')).toBe(false);
        await click('[data-action="mail-pictures"]');
        expect(asked).toEqual([['m4', [REMOTE]]]);
        expect($('[data-action="mail-pictures"]')!.hasAttribute('disabled')).toBe(true);
        await act(async () => { answer({ [REMOTE]: PIC }); await settle(); });
        expect(page().querySelector('img')!.getAttribute('src')).toBe(PIC);
        expect($('[data-mail-pictures]')).toBeNull();
    });

    it('its button says how many it would load; a mail with none has no button (Tynn #1530)', async () => {
        const ask = async () => ({});
        await open(mail({ html: `<img src="${REMOTE}"><img src="${REMOTE}"><img src="https://pictures.example.test/c.png"><img src="${PLAIN}">` }), ask);
        expect($('[data-action="mail-pictures"]')!.textContent).toBe('Show images (2)');
        // Another page: this one has read its mail.
        act(() => root.unmount()); root = createRoot(host);
        await open(mail({ html: '<p>Hi</p>' }), ask);
        expect($('iframe[data-mail-html]')).not.toBeNull();
        expect($('[data-action="mail-pictures"]')).toBeNull();
    });

    it('says how many did not come, and can be asked again', async () => {
        await open(mail({ html: `<img src="${REMOTE}"><img src="https://pictures.example.test/c.png">` }), async () => ({ [REMOTE]: PIC }));
        await click('[data-action="mail-pictures"]');
        expect($('[data-mail-pictures]')!.textContent).toContain('1 image could not be loaded');
        expect($('[data-action="mail-pictures"]')!.textContent).toContain('Try again');
    });

    it('one over plain http is never asked for: once only such are left, that is said, with nothing to press', async () => {
        const asked: Array<readonly string[]> = [];
        await open(mail({ html: `<img src="${REMOTE}"><img src="${PLAIN}"><img src="HTTP://pictures.example.test/d.png">` }), async (_id, urls) => { asked.push(urls); return { [REMOTE]: PIC }; });
        await click('[data-action="mail-pictures"]');
        expect(asked).toEqual([[REMOTE]]);
        expect($('[data-mail-pictures]')!.textContent).toBe('2 images could not be loaded.');
        expect($('[data-action="mail-pictures"]')).toBeNull();
    });

    it('with only plain http ones from the start: the same words, and no Show images that could bring nothing', async () => {
        await open(mail({ html: `<img src="${PLAIN}">` }), async () => { throw new Error('asked'); });
        expect($('[data-mail-pictures]')!.textContent).toBe('1 image could not be loaded.');
        expect($('[data-action="mail-pictures"]')).toBeNull();
    });

    it('asked again, only what can still come is asked for, and all that is missing is counted', async () => {
        const asked: Array<readonly string[]> = [];
        await open(mail({ html: `<img src="${REMOTE}"><img src="${PLAIN}">` }), async (_id, urls) => { asked.push(urls); return asked.length === 1 ? {} : { [REMOTE]: PIC }; });
        await click('[data-action="mail-pictures"]');
        expect($('[data-mail-pictures]')!.textContent).toContain('2 images could not be loaded');
        await click('[data-action="mail-pictures"]');
        expect(asked).toEqual([[REMOTE], [REMOTE]]);
        expect($('[data-mail-pictures]')!.textContent).toBe('1 image could not be loaded.');
    });

    it('a failed ask says why', async () => {
        await open(mail({ html: `<img src="${REMOTE}">` }), async () => { throw new Error('the host is away'); });
        await click('[data-action="mail-pictures"]');
        expect($('[data-mail-pictures]')!.textContent).toContain('the host is away');
        expect($('[data-action="mail-pictures"]')!.hasAttribute('disabled')).toBe(false);
    });

    it('nothing of it is remembered: opened again, or another mail opened, its pictures are off until pressed', async () => {
        const asked: string[] = [];
        const draw = (openId: string | null) => act(async () => {
            root.render(<GenieMailPage changed={1} openId={openId} list={async () => LIST} read={async (id) => ({ ...mail({ html: `<img src="${REMOTE}">` }), id })} pictures={async (id) => { asked.push(id); return { [REMOTE]: PIC }; }} onOpen={() => {}} />);
            await settle();
        });
        await draw('m4');
        await click('[data-action="mail-pictures"]');
        expect(page().querySelector('img')!.getAttribute('src')).toBe(PIC);
        for (const id of ['m3', 'm4']) {
            await draw(id);
            expect(page().querySelector('img')!.hasAttribute('src'), id).toBe(false);
        }
        expect(asked).toEqual(['m4']);
    });

    it('CONTROL: a mail with no remote picture offers none', async () => {
        await open(mail({ html: '<p>Hi</p>' }));
        expect($('[data-mail-pictures]')).toBeNull();
    });

    it('too large to draw: said, with its text when it has one', async () => {
        await open(mail({ htmlTooLarge: true, text: '', htmlOnly: true }));
        expect($('[data-mail-html-only]')!.textContent).toBe('This mail is too large to show here.');
        const html = renderToStaticMarkup(<GenieMailPageView list={LIST} openId="m4" message={mail({ htmlTooLarge: true, text: 'its words' })} now={0} onOpen={() => {}} />);
        expect(html).toContain('its words');
    });
});
