import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeckItem } from '../src/core/deck.js';
import { resolveDeckForm, unansweredCount } from '../src/core/deck-resolve.js';
import { hostsFileBlock } from '../src/core/gen-router.js';
import { hostsApprovalTitle } from '../src/core/hosts-approval.js';
import { mintAgentId } from '../src/core/identity.js';
import { pageOnSite } from '../src/core/site-reach.js';
import { type ComposedServices } from '../src/main/compose.js';
import { handleFeatureAction } from '../src/main/feature-ipc.js';
import type { HostsIo } from '../src/main/hosts-file.js';
import type { PtyPort } from '../src/main/terminal-host.js';
import { HostReturning } from '../src/renderer/components/HostReturning.js';
import { questionPanel } from '../src/renderer/components/InboxFlyout.js';
import { QuestionForm } from '../src/renderer/components/QuestionForm.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { redialer } from '../src/renderer/remote-redial.js';
import { siteWebviewLayer } from '../src/renderer/site-webview-layer.js';
import { composeServices } from './helpers/compose-alone.js';
import { hostingRig, tick, type HostingRig } from './helpers/hosting-rig.js';
import { waitsForTheCopy } from './helpers/mail.js';

/** These tests start the worker that copies the mail. */
waitsForTheCopy();

registerAppIcons();

/*
 * FOUR SMALL THINGS (Tynn #1763): a site opens in the person's browser at the page they are on; the Hosting notice names
 * the approval as the screen does; an image alone answers a question; and while a host restarts, its window says so and
 * shows no form for a host and a PIN.
 */

describe('Open in your browser goes to the page the person is on', () => {
    it.each([
        ['its path and query', 'https://shop.gen/orders/7?tab=paid', 'https://shop.gen/orders/7?tab=paid'],
        ['its place on the page too', 'https://shop.gen/docs#install', 'https://shop.gen/docs#install'],
        ['the name in any case', 'https://SHOP.gen/cart', 'https://shop.gen/cart'],
    ])('%s', (_what, page, opened) => {
        expect(pageOnSite('https://shop.gen', page)).toBe(opened);
    });

    it.each([
        ['another site', 'https://evil.gen/cart'],
        ['another site that begins like it', 'https://shop.gen.evil.example/cart'],
        ['a name and password in the address', 'https://me:secret@shop.gen/cart'],
        ['another port', 'https://shop.gen:8443/cart'],
        ['not https', 'http://shop.gen/cart'],
        ['a script', 'javascript:alert(1)'],
        ['an error page', 'chrome-error://chromewebdata/'],
        ['no address', ''],
        ['nothing', undefined],
        ['not a text', { href: 'https://shop.gen/cart' }],
    ])('CONTROL: %s opens the site itself', (_what, page) => {
        expect(pageOnSite('https://shop.gen', page)).toBe('https://shop.gen');
    });

    let rig: HostingRig | null = null;
    afterEach(async () => { await rig?.close(); rig = null; });
    const opened: string[] = [];
    const shop = async () => {
        opened.length = 0;
        const hostsIo: HostsIo = { read: async () => hostsFileBlock(['shop.gen']), write: async () => {}, stage: async () => ({ command: 'cp', args: [] }) };
        const r = rig = await hostingRig({ externalOpened: opened, hosting: { hostsIo, trustStore: { has: async () => true } } });
        await r.window();
        await r.stack.envelopeSites.create({ name: 'shop', workspaceId: 'ws', repoPath: r.ws, serve: { mode: 'proxy' }, hostPort: 5175 });
        await tick(); await r.stack.frontDoorSettled(); await tick();
        return { features: await r.features(), siteId: r.stack.sites.list().find((s) => s.host === 'shop.gen')!.id };
    };

    it('through genie-host, from a site’s panel: the page it was handed', async () => {
        const { features, siteId } = await shop();
        await features.act({ kind: 'hosting.openInYourBrowser', siteId, page: 'https://shop.gen/orders/7?tab=paid' });
        await features.act({ kind: 'hosting.openInYourBrowser', host: 'shop.gen', page: 'https://shop.gen/cart' });
        expect(opened).toEqual(['https://shop.gen/orders/7?tab=paid', 'https://shop.gen/cart']);
    });

    it('CONTROL: a site’s row has no page, and a page elsewhere is not opened', async () => {
        const { features, siteId } = await shop();
        await features.act({ kind: 'hosting.openInYourBrowser', siteId });
        await features.act({ kind: 'hosting.openInYourBrowser', siteId, page: 'https://example.com/x' });
        expect(opened).toEqual(['https://shop.gen', 'https://shop.gen']);
    });

    it('a panel says which page it shows, and none once it is gone', async () => {
        const made: Array<Record<string, unknown> & { tag: string }> = [];
        const el = (tag: string) => { const e = { tag, style: {}, setAttribute: () => {}, appendChild: () => {}, remove: () => {}, addEventListener: () => {}, getURL: () => 'https://shop.gen/orders/7?tab=paid' }; made.push(e); return e; };
        const layer = siteWebviewLayer({ doc: { body: el('body'), createElement: el } as never, prepare: async () => ({ ok: true }) });
        expect(layer.pageOf('k')).toBeNull();
        await layer.show('k', 'shop.gen', { x: 0, y: 0, width: 10, height: 10 });
        expect(layer.pageOf('k')).toBe('https://shop.gen/orders/7?tab=paid');
        // Electron throws until the page is ready: then the site itself opens.
        made.find((e) => e.tag === 'webview')!.getURL = () => { throw new Error('dom-ready'); };
        expect(layer.pageOf('k')).toBeNull();
    });
});

describe('the Hosting notice names the approval as the screen does', () => {
    let rig: HostingRig | null = null;
    afterEach(async () => { await rig?.close(); rig = null; });

    it('it says where it waits and which it is, and there is no Deck on the screen', async () => {
        const hostsIo: HostsIo = { read: async () => '', write: async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); }, stage: async () => ({ command: 'cp', args: [] }) };
        const r = rig = await hostingRig({ hosting: { hostsIo, trustStore: { has: async () => true } } });
        await r.window();
        await r.stack.envelopeSites.create({ name: 'shop', workspaceId: 'ws', repoPath: r.ws, serve: { mode: 'proxy' }, hostPort: 5175 });
        await tick(); await r.stack.frontDoorSettled(); await tick();
        const door = (await (await r.features()).snapshot()).hosting!.frontDoor;
        const said = door.running && door.hosts && 'error' in door.hosts ? door.hosts.error : null;
        expect(said).toBe(`waiting for your approval on the Dashboard, under “Needs you”: ${hostsApprovalTitle(['shop.gen'], [])}`);
        expect(said).not.toMatch(/Deck/);
    });
});

const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));

describe('an image alone answers a question', () => {
    const questions = [
        { header: 'Layout', question: 'Which layout?', options: [{ label: 'Cards' }, { label: 'Table' }] },
        { header: 'Colour', question: 'Which colour?', options: [{ label: 'Blue' }, { label: 'Green' }] },
    ];
    const item: DeckItem = { id: 'q_1', source: 'agent-question', agentId: 'a1', agentName: 'lark', workspaceId: 'moic', title: 'Layout', blocking: true, priority: 'normal', at: 1, answer: { kind: 'form', fields: 2, questions }, forwardedFrom: null };

    it('it counts for its own question and for no other', () => {
        expect(unansweredCount(2, [[], []], ['', ''], [{ question: 1 }])).toBe(1);
        expect(unansweredCount(2, [[], ['Blue']], ['', ''], [{ question: 0 }])).toBe(0);
        expect(unansweredCount(2, [[], []], ['', ''])).toBe(2);
    });

    it('the host takes it, and still names the question that has nothing', () => {
        expect(resolveDeckForm(item, [[], ['Blue']], ['', ''], '', [{ question: 0 }])).toMatchObject({ kind: 'answer-question', selections: [[], ['Blue']] });
        expect(resolveDeckForm(item, [[], []], ['', ''], '', [{ question: 0 }])).toEqual({ kind: 'refused', reason: 'Colour needs an option, a note or an image' });
    });

    const form = (images: readonly number[]) => renderToStaticMarkup(<QuestionForm item={item} answering={null} refusal={null} onSubmit={() => {}} initial={{ selections: [[], ['Blue']], notes: ['', ''], images: images.map((question) => ({ question, name: 'shot.png', bytes: PNG })) }} />);
    const answerButton = (html: string) => html.match(/<button[^>]*data-action="deck-submit"[^>]*>/)?.[0] ?? '';

    it('the form’s Answer can be pressed, and nothing is said to be missing', () => {
        expect(answerButton(form([0]))).not.toMatch(/ disabled=""/);
        expect(form([0])).not.toContain('data-question-remaining');
    });

    it('CONTROL: without the image, or with it under the other question, it waits and says all three ways', () => {
        for (const html of [form([]), form([1])]) {
            expect(answerButton(html)).toMatch(/ disabled=""/);
            expect(html).toMatch(/data-question-remaining="1"[^>]*>1 of 2 still needs an option, a note or an image</);
        }
    });

    const pty: PtyPort = {
        open: (o) => ({ id: 'term_x', pid: 1, shell: o.command ?? 'sh', scrollback: '' }),
        write: () => true, resize: () => true, kill: () => true, scrollback: () => '', onData: () => () => {}, onExit: () => () => {},
    };
    let dir: string;
    let services: ComposedServices;
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), 'genie2-1763-'));
        services = await composeServices({ userData: dir, pty, v1Settings: () => null, caddyBin: null, frontDoorPort: 0 });
    });
    afterEach(async () => { await services.shutdown(); await rm(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }); });
    const answered = async (images: ReadonlyArray<{ question: number; bytes: Uint8Array }>) => {
        const agent = mintAgentId();
        const asked = await services.attention.ask({ agentId: agent, agentName: 'kai', workspaceId: 'tynn', questions }, { userActive: true });
        const waiting = services.deckItems().find((i) => i.id === asked.questionId)!;
        const done = handleFeatureAction(services, { kind: 'deck.answerForm', item: waiting, selections: [[], ['Blue']], notes: ['', ''], note: '', images } as never, { toolStatuses: null, knowledgeQuery: '' });
        return { agent, questionId: asked.questionId, done };
    };

    it('the agent is told that the answer is the image, and which it is', async () => {
        const one = await answered([{ question: 0, bytes: PNG }]);
        await one.done;
        const [mail] = (await services.inbox.receive({ participant: one.agent })).messages;
        expect(mail!.text).toContain('Which layout?\n  → (no option chosen: the answer is the image)\n  Images: question-1-image-1.png');
        expect(mail!.text).not.toContain('no note)');
        expect(mail!.attachments?.map((a) => a.name)).toEqual(['question-1-image-1.png']);

        const two = await answered([{ question: 0, bytes: PNG }, { question: 0, bytes: PNG }]);
        await two.done;
        expect((await services.inbox.receive({ participant: two.agent })).messages[0]!.text).toContain('→ (no option chosen: the answer is the 2 images)');
    });

    it('what is kept of the question says so as well, without the image', async () => {
        const one = await answered([{ question: 0, bytes: PNG }]);
        await one.done;
        const record = services.attention.asked(one.questionId)!;
        expect(record.images).toEqual([1, 0]);
        expect(JSON.stringify(record).length).toBeLessThan(1_000);
        const html = renderToStaticMarkup(<>{questionPanel(record.id, { status: 'ok', record }, undefined)}</>);
        expect(html).toMatch(/data-question-item="0"[\s\S]*Answered with an image[\s\S]*data-question-item="1"/);
        expect(html.match(/Answered with/g)).toHaveLength(1);
    });

    it('CONTROL: bytes that are no image are no answer, and the question stays asked', async () => {
        const bad = await answered([{ question: 0, bytes: new TextEncoder().encode('no picture') }]);
        await expect(bad.done).rejects.toThrow(/PNG, JPEG, GIF or WebP/);
        expect(services.attention.pending().map((q) => q.id)).toContain(bad.questionId);
    });
});

describe('while a host restarts its window says so, with no form', () => {
    /** A clock the redial waits on. */
    const run = (outcomes: Array<boolean | 'needs-person'>) => {
        let at = 0;
        const lifted: number[] = [];
        const due: Array<{ at: number; fn: () => void }> = [];
        const dial = vi.fn(async () => outcomes.shift() ?? false);
        const r = redialer({ dial, schedule: (ms, fn) => { const e = { at: at + ms, fn }; due.push(e); return () => { due.splice(due.indexOf(e), 1); }; }, delay: () => 10_000, now: () => at, onLift: () => { lifted.push(at); } });
        const until = async (ms: number) => { while (due[0] && due[0].at <= ms) { const e = due.shift()!; at = e.at; e.fn(); await tick(); } at = ms; };
        return { r, dial, lifted, until };
    };

    it('until it is connected again', async () => {
        const w = run([false, false, true]);
        w.r.dropped();
        await w.until(20_000);
        expect(w.lifted).toEqual([]);
        await w.until(30_000);
        expect(w.lifted).toEqual([30_000]);
        await w.until(900_000);
        expect(w.dial).toHaveBeenCalledTimes(3);
    });

    it('for five minutes at most: then the form is there, once, and the window still tries', async () => {
        const w = run([]);
        w.r.dropped();
        await w.until(290_000);
        expect(w.lifted).toEqual([]);
        await w.until(600_000);
        expect(w.lifted).toEqual([300_000]);
        expect(w.dial.mock.calls.length).toBeGreaterThan(50);
    });

    it('not when only the person can help, such as a PIN that is asked for: at once', async () => {
        const w = run([false, 'needs-person']);
        w.r.dropped();
        await w.until(20_000);
        expect(w.lifted).toEqual([20_000]);
    });

    it('a second restart starts over', async () => {
        const w = run([true]);
        w.r.dropped();
        await w.until(10_000);
        w.r.dropped();
        await w.until(200_000);
        expect(w.lifted).toEqual([10_000]);
    });

    it('it names the machine and what goes on, and has no field to fill in', () => {
        const html = renderToStaticMarkup(<HostReturning name="studio" reason="The connection dropped." />);
        expect(html).toContain('The connection to studio was lost. Connecting again…');
        expect(html).not.toContain('restarting');
        // Only where it is known, as while this window has it updated (Tynn #1736).
        expect(renderToStaticMarkup(<HostReturning name="studio" reason="The connection dropped." restarts />)).toContain('studio is restarting, reconnecting…');
        expect(html).toMatch(/role="status"/);
        expect(html).not.toMatch(/<input|<form/);
    });

    it('an end that is no restart is said as what it is', () => {
        const html = renderToStaticMarkup(<HostReturning name="studio" reason="Remote access was turned off on that machine" />);
        expect(html).toContain('The connection to studio ended: Remote access was turned off on that machine. Genie keeps trying.');
        expect(html).not.toContain('restarting');
    });
});
