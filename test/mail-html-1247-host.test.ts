import { EventEmitter } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ request: vi.fn(), agent: vi.fn(), lookup: vi.fn() }));
vi.mock('node:https', async (real) => ({ ...(await real<typeof import('node:https')>()), request: native.request, Agent: class { constructor(options: unknown) { native.agent(options); } } }));
vi.mock('node:dns', async (real) => ({ ...(await real<typeof import('node:dns')>()), lookup: native.lookup }));

import { MAIL_HTML_MAX, MAIL_PICTURE_LIMITS } from '../src/core/genie-mail-inbox.js';
import type { CallContext } from '../src/core/remote-protocol.js';
import { AttentionStore } from '../src/main/attention-store.js';
import { PersonMail, type PersonMailPort } from '../src/main/feature-mail.js';
import { HostFeatures } from '../src/main/features-host.js';
import { FlowStore } from '../src/main/flow-store.js';
import { InboxStore } from '../src/main/inbox-store.js';
import { KnowledgeStore } from '../src/main/knowledge-store.js';
import { pictureFetch } from '../src/main/mail-pictures.js';
import { mailpitReader, type MailpitMessage } from '../src/main/mailpit-reader.js';
import { isPublicAddress, publicLookup, refusedHost } from '../src/main/public-address.js';
import { SettingsStore } from '../src/main/settings-store.js';
import { fakeMailpit } from './inbox-genie-mail-1135.fixtures.js';
import { rmHome } from './helpers/mail.js';

/**
 * A MAIL WITH HTML IS READ AS IT LOOKS (Tynn #1247): the host's half. Measured on the real Mailpit 1.30 (queue item
 * 1224-003142-8f3cf3): it writes a text of its own from a mail with only HTML, and none when that HTML has no words.
 *
 *  1. an opened mail carries its HTML as the mail has it, and its own pictures (cid:), and nothing of it is fetched;
 *  2. its remote pictures are fetched when asked, by the host, only those the mail names, over https, from the public internet;
 *  3. the frame it is drawn in, and what is left of the HTML there: mail-html-1247.test.tsx.
 */
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const PNG_URL = `data:image/png;base64,${Buffer.from(PNG).toString('base64')}`;
const inlinePart = (over: Partial<MailpitMessage['Inline'][number]> = {}) => ({ PartID: '2', FileName: 'logo.png', ContentType: 'image/png', ContentID: 'logo@x', Size: PNG.byteLength, ...over });

/** A Mailpit holding one mail, m2, with this HTML; every part and every remote picture asked for is recorded. */
function mailWith(over: Partial<MailpitMessage>, answers: { part?: (id: string) => Promise<Uint8Array>; picture?: (url: string) => Promise<Uint8Array> } = {}) {
    const f = fakeMailpit();
    f.overrides.set('m2', { Text: '', ...over });
    const parts: string[] = [], fetched: string[] = [];
    const reader = { ...f.reader, part: async (id: string, part: string) => { parts.push(`${id}/${part}`); return answers.part ? answers.part(part) : PNG; } };
    const port: PersonMailPort = { ...f.port, reader: () => reader, fetchPicture: async (url) => { fetched.push(url); return answers.picture ? answers.picture(url) : PNG; } };
    return { mail: new PersonMail(port, () => {}), port, parts, fetched };
}

describe('1. an opened mail', () => {
    it('carries its HTML, with or without a text, and nothing remote is fetched by reading it', async () => {
        const html = '<p>Hello</p><img src="https://pictures.example.test/a.png">';
        for (const Text of ['', 'Hello']) {
            const t = mailWith({ HTML: html, Text });
            const m = await t.mail.read('m2');
            expect(m.html).toBe(html);
            expect(m.text).toBe(Text);
            expect(m.htmlOnly).toBe(Text === '');
            expect(t.fetched).toEqual([]);
        }
    });

    it('CONTROL: a mail with no HTML has none', async () => {
        const m = await mailWith({ HTML: '', Text: 'Hello' }).mail.read('m2');
        expect(m).not.toHaveProperty('html');
        expect(m.text).toBe('Hello');
    });

    it('HTML over the cap is not sent, and that is said; its text still is', async () => {
        const at = await mailWith({ HTML: 'x'.repeat(MAIL_HTML_MAX), Text: 'words' }).mail.read('m2');
        expect(at.html).toHaveLength(MAIL_HTML_MAX);
        expect(at.htmlTooLarge).toBeUndefined();
        const over = await mailWith({ HTML: 'x'.repeat(MAIL_HTML_MAX + 1), Text: 'words' }).mail.read('m2');
        expect(over.html).toBeUndefined();
        expect(over).toMatchObject({ htmlTooLarge: true, text: 'words' });
    });

    it('brings the pictures that are in the mail itself, by their content id: only the ones it draws, only pictures by their bytes', async () => {
        const t = mailWith({
            HTML: '<img src="cid:logo@x"><img src="cid:fake"><img src="cid:big">',
            Inline: [inlinePart(), inlinePart({ PartID: '3', ContentID: 'unused' }), inlinePart({ PartID: '4', ContentID: 'fake' }), inlinePart({ PartID: '5', ContentID: 'big', Size: MAIL_PICTURE_LIMITS.each + 1 })],
        }, { part: async (id) => (id === '4' ? new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') : PNG) });
        const m = await t.mail.read('m2');
        expect(m.inline).toEqual({ 'logo@x': PNG_URL });
        expect(t.parts.sort()).toEqual(['m2/2', 'm2/4']);
    });

    it('a picture Mailpit does not hand over leaves the mail readable without it', async () => {
        const t = mailWith({ HTML: '<p>Hi</p><img src="cid:logo@x">', Inline: [inlinePart()] }, { part: async () => { throw new Error('404'); } });
        const m = await t.mail.read('m2');
        expect(m.html).toContain('<p>Hi</p>');
        expect(m.inline ?? {}).toEqual({});
    });

    it('a part is read from Mailpit by the mail’s id and its own', async () => {
        const asked: string[] = [];
        const reader = mailpitReader('http://127.0.0.1:1/', (async (url: string) => { asked.push(url); return new Response(PNG); }) as unknown as typeof fetch);
        expect(Buffer.from(await reader.part!('a/b', '2.1'))).toEqual(Buffer.from(PNG));
        expect(asked).toEqual(['http://127.0.0.1:1/api/v1/message/a%2Fb/part/2.1']);
    });
});

describe('2. its remote pictures, when asked', () => {
    it('are fetched by the host and answered as data, under the address the mail names them by', async () => {
        const t = mailWith({ HTML: '<img src="https://pictures.example.test/a.png?x=1&amp;y=2">' });
        const url = 'https://pictures.example.test/a.png?x=1&y=2';
        expect(await t.mail.pictures('m2', [url, url])).toEqual({ id: 'm2', pictures: { [url]: PNG_URL } });
        expect(t.fetched).toEqual([url]);
    });

    it('one the mail does not name is never fetched, nor one that is not https', async () => {
        const t = mailWith({ HTML: '<img src="https://pictures.example.test/a.png"><img src="http://pictures.example.test/b.png"><img src="file:///etc/passwd">' });
        const asked = ['https://elsewhere.example.test/c.png', 'http://pictures.example.test/b.png', 'file:///etc/passwd', 'nonsense', 7 as never];
        expect(await t.mail.pictures('m2', asked)).toEqual({ id: 'm2', pictures: {} });
        expect(t.fetched).toEqual([]);
    });

    it('what is not a picture by its bytes, or does not come, is left out; the others come', async () => {
        const u = (n: string) => `https://pictures.example.test/${n}`;
        const names = ['ok', 'page', 'svg', 'down'];
        const t = mailWith({ HTML: names.map((n) => `<img src="${u(n)}">`).join('') }, {
            picture: async (url) => {
                if (url === u('page')) return new TextEncoder().encode('<html></html>');
                if (url === u('svg')) return new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
                if (url === u('down')) throw new Error('no route');
                return PNG;
            },
        });
        expect((await t.mail.pictures('m2', names.map(u))).pictures).toEqual({ [u('ok')]: PNG_URL });
    });

    it('no more than the cap of them, and no more bytes than the cap together', async () => {
        const urls = Array.from({ length: MAIL_PICTURE_LIMITS.count + 5 }, (_, i) => `https://pictures.example.test/${i}.png`);
        const html = urls.map((x) => `<img src="${x}">`).join('');
        const many = mailWith({ HTML: html });
        expect(Object.keys((await many.mail.pictures('m2', urls)).pictures)).toHaveLength(MAIL_PICTURE_LIMITS.count);
        const large = new Uint8Array(MAIL_PICTURE_LIMITS.each);
        large.set(PNG);
        const heavy = mailWith({ HTML: html }, { picture: async () => large });
        expect(Object.keys((await heavy.mail.pictures('m2', urls)).pictures)).toHaveLength(Math.floor(MAIL_PICTURE_LIMITS.total / MAIL_PICTURE_LIMITS.each));
    });
});

describe('only the public internet', () => {
    it.each(['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255', '::1', '::', '::ffff:127.0.0.1', 'fe80::1', 'fc00::1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'nonsense', ''])('%s is not public', (a) => { expect(isPublicAddress(a)).toBe(false); });
    it.each(['1.1.1.1', '93.184.216.34', '172.32.0.1', '2606:4700::1111'])('CONTROL: %s is', (a) => { expect(isPublicAddress(a)).toBe(true); });

    it.each(['localhost', 'a.localhost', 'localhost.', 'orbit.gen', 'mail.gen.', '127.0.0.1', '2130706433', '0x7f.1', '[::1]', '[::ffff:127.0.0.1]', '192.168.1.1'])('%s is refused by its name alone', (host) => { expect(refusedHost(new URL(`https://${host}/`))).toBe(true); });
    it.each(['pictures.example.test', '1.1.1.1', 'gen.example.test'])('CONTROL: %s is not', (host) => { expect(refusedHost(new URL(`https://${host}/`))).toBe(false); });

    const at = (...addresses: string[]) => async () => addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    it('a name is as public as every address it has, and what is answered is what was checked', async () => {
        const ask = (lookup: () => Promise<Array<{ address: string; family: number }>>, options: object) => new Promise((resolve) => { publicLookup(lookup)('x.example.test', options, (error, address, family) => { resolve(error ? error.message : [address, family]); }); });
        for (const all of [['127.0.0.1'], ['1.1.1.1', '127.0.0.1'], ['1.1.1.1', '::ffff:10.0.0.1'], []]) expect(await ask(at(...all), {}), all.join()).toMatch(/public internet/);
        expect(await ask(async () => { throw new Error('ENOTFOUND'); }, {})).toBe('ENOTFOUND');
        expect(await ask(at('1.1.1.1'), {})).toEqual(['1.1.1.1', 4]);
        expect(await ask(at('1.1.1.1', '2606:4700::1111'), { family: 6 })).toEqual(['2606:4700::1111', 6]);
        expect(await ask(at('1.1.1.1'), { all: true })).toEqual([[{ address: '1.1.1.1', family: 4 }], undefined]);
    });

    describe('in the fetch the host makes', () => {
        beforeEach(() => { for (const f of Object.values(native)) f.mockReset(); });
        type Answer = { status: number; headers?: Record<string, string>; body?: Uint8Array };
        /** Node's request, down to the lookup it is given: it connects to what that lookup answers, or fails with its error. */
        const web = (names: Record<string, string | string[]>, answer: (url: URL) => Answer) => {
            const connected: string[] = [];
            native.lookup.mockImplementation((host: string, _o: unknown, done: (e: Error | null, a?: unknown) => void) => { const all = names[host], address = Array.isArray(all) ? all.shift() : all; if (address) done(null, [{ address, family: 4 }]); else done(new Error('ENOTFOUND')); });
            native.request.mockImplementation((url: URL, options: { lookup: ReturnType<typeof publicLookup> }, received: (r: unknown) => void) => {
                const asking = new EventEmitter();
                return Object.assign(asking, { destroy: () => {}, end: () => {
                    options.lookup(url.hostname, {}, (error, address) => {
                        if (error) { asking.emit('error', error); return; }
                        connected.push(String(address));
                        const a = answer(url);
                        received(Object.assign(Readable.from([Buffer.from(a.body ?? PNG)]), { statusCode: a.status, headers: a.headers ?? {} }));
                    });
                } });
            });
            return connected;
        };
        const direct = () => pictureFetch({ proxyRoutes: () => [{ kind: 'direct' }], env: {} });

        it('connects to the address it looked up, once, and says no word of Genie', async () => {
            const connected = web({ 'public.example.test': '1.1.1.1' }, () => ({ status: 200 }));
            expect(Buffer.from(await direct()('https://public.example.test/x'))).toEqual(Buffer.from(PNG));
            expect(connected).toEqual(['1.1.1.1']);
            expect(native.lookup).toHaveBeenCalledTimes(1);
            const options = native.request.mock.calls[0]![1] as { headers: object };
            expect(options).toMatchObject({ method: 'GET', rejectUnauthorized: true, signal: expect.any(AbortSignal) });
            expect(options.headers).toEqual({ 'User-Agent': 'Mozilla/5.0', Accept: 'image/*', 'Accept-Encoding': 'identity' });
        });

        it('a name that leads to a private address is never connected to, nor is a redirect to one or to a .gen name', async () => {
            const names = { 'private.example.test': '192.168.1.1', 'public.example.test': '1.1.1.1' };
            const refusedFirst = web(names, () => ({ status: 200 }));
            await expect(direct()('https://private.example.test/x')).rejects.toThrow(/public internet/);
            expect(refusedFirst).toEqual([]);
            for (const location of ['https://private.example.test/x', 'https://orbit.gen/x', 'https://127.0.0.1/x']) {
                const connected = web(names, () => ({ status: 302, headers: { location } }));
                await expect(direct()('https://public.example.test/x'), location).rejects.toThrow(/public internet/);
                expect(connected, location).toEqual(['1.1.1.1']);
            }
        });

        it('a name that answers a public address first and a private one on the redirect is not connected to the second time', async () => {
            for (const second of ['127.0.0.1', '169.254.169.254', '::ffff:10.0.0.1']) {
                const connected = web({ 'turns.example.test': ['1.1.1.1', second] }, () => ({ status: 302, headers: { location: '/again' } }));
                await expect(direct()('https://turns.example.test/x'), second).rejects.toThrow(/public internet/);
                expect(connected, second).toEqual(['1.1.1.1']);
            }
            // CONTROL: the same name with a public address both times is followed.
            const connected = web({ 'turns.example.test': ['1.1.1.1', '1.0.0.1'] }, (url) => (url.pathname === '/again' ? { status: 200 } : { status: 302, headers: { location: '/again' } }));
            expect((await direct()('https://turns.example.test/x')).byteLength).toBe(PNG.byteLength);
            expect(connected).toEqual(['1.1.1.1', '1.0.0.1']);
        });

        it('a redirect from https to http is not followed, to the same name either', async () => {
            const connected = web({ 'public.example.test': '1.1.1.1' }, () => ({ status: 301, headers: { location: 'http://public.example.test/x' } }));
            await expect(direct()('https://public.example.test/x')).rejects.toThrow(/https only/);
            expect(connected).toEqual(['1.1.1.1']);
        });

        it('a redirect to a public one is followed, but not for ever', async () => {
            const names = { 'public.example.test': '1.1.1.1', 'cdn.example.test': '1.0.0.1' };
            const connected = web(names, (url) => (url.hostname === 'cdn.example.test' ? { status: 200 } : { status: 302, headers: { location: 'https://cdn.example.test/x' } }));
            expect((await direct()('https://public.example.test/x')).byteLength).toBe(PNG.byteLength);
            expect(connected).toEqual(['1.1.1.1', '1.0.0.1']);
            const round = web(names, () => ({ status: 302, headers: { location: 'https://cdn.example.test/x' } }));
            await expect(direct()('https://public.example.test/x')).rejects.toThrow(/redirect/);
            expect(round.length).toBeLessThanOrEqual(5);
        });

        it('one that is not there, or is larger than the cap whatever it said, is an error', async () => {
            const names = { 'public.example.test': '1.1.1.1' };
            web(names, () => ({ status: 404 }));
            await expect(direct()('https://public.example.test/x')).rejects.toThrow(/404/);
            web(names, () => ({ status: 200, headers: { 'content-length': '10' }, body: new Uint8Array(MAIL_PICTURE_LIMITS.each + 1) }));
            await expect(direct()('https://public.example.test/x')).rejects.toThrow(/large/);
        });

        it('behind a proxy nothing is asked for: the proxy, not Genie, would choose the address', async () => {
            web({ 'public.example.test': '1.1.1.1' }, () => ({ status: 200 }));
            const url = 'https://public.example.test/x';
            await expect(pictureFetch({ proxyRoutes: () => [{ kind: 'proxy', scheme: 'http', host: 'proxy.example.test', port: 8080 }, { kind: 'direct' }], env: {} })(url)).rejects.toThrow(/proxy/);
            await expect(pictureFetch({ proxyRoutes: () => [{ kind: 'direct' }], env: { https_proxy: 'http://proxy.example.test:8080' } })(url)).rejects.toThrow(/proxy/);
            expect(native.request).not.toHaveBeenCalled();
        });
    });
});

describe('through the host’s feature service', () => {
    const context: CallContext = Object.freeze({ connectionId: 'mail-owner', origin: 'local-window', profile: 'desktop', isOwner: true, workspaceId: null, readonly: false, label: 'fixture owner' });
    let dir: string, knowledge: KnowledgeStore, service: HostFeatures;
    beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'genie-mail-1247-')); });
    afterEach(async () => { service?.close(); knowledge?.close(); await rmHome(dir, { recursive: true, force: true }); });

    it('`mail.pictures` answers the window that asked, and nobody after', async () => {
        const url = 'https://pictures.example.test/a.png';
        const t = mailWith({ HTML: `<img src="${url}">` });
        const inbox = await InboxStore.open(dir);
        knowledge = KnowledgeStore.open(dir);
        service = new HostFeatures({ settings: await SettingsStore.open(dir), knowledge, flows: await FlowStore.open(dir), inbox, attention: await AttentionStore.open(dir, inbox), roster: () => [],
            resolveAddress: () => null, mailRefusal: () => null, workspaceIds: () => ['ws-orbit'], runFlow: async () => {}, refreshPlugins: async () => {}, applyRemote: async () => {}, mail: t.port } as never);
        const read = await service.act({ kind: 'mail.read', id: 'm2' }, context);
        expect(read.mail?.message?.html).toContain(url);
        const answer = await service.act({ kind: 'mail.pictures', id: 'm2', urls: [url] }, context);
        expect(answer.mail?.pictures).toEqual({ id: 'm2', pictures: { [url]: PNG_URL } });
        const later = await service.snapshot(context);
        expect(later.mail?.pictures ?? null).toBeNull();
        expect(later.mail?.message ?? null).toBeNull();
    });
});
