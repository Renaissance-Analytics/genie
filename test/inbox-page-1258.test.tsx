// @vitest-environment happy-dom
import { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addressOf, isInternalRoute, routeOfAddress, slugsFor, type AddressContext } from '../src/core/address.js';
import type { GenieMailList, GenieMailMessage, GenieMailSetup } from '../src/core/genie-mail-inbox.js';
import { mailRoute } from '../src/core/person-inbox.js';
import { railSurfacesFor } from '../src/core/rail-view.js';
import { formatRoute, parseRoute } from '../src/core/route.js';
import { routeInScope } from '../src/core/workspace-window.js';
import { mailItemOf, mailMessageOf } from '../src/main/feature-mail.js';
import { EMPTY_SNAPSHOT, NO_FILES, SERVABLE, type GenieSnapshot } from '../src/renderer/bridge.js';
import { GenieMailPage, GenieMailPageView, type GenieMailPageViewProps } from '../src/renderer/components/PersonInbox.js';
import { EMPTY_FEATURES, type FeatureData } from '../src/renderer/features.js';
import { Shell } from '../src/renderer/Shell.js';
import { fullMessage, INBOXES, NAMES, settle, SUMMARIES } from './inbox-genie-mail-1135.fixtures.js';

/**
 * THE INBOX IS A PAGE (Tynn #1258). The owner, 2026-12-23, over the drawer it was: "the Genie Inbox should not be a flyout, it should
 * be a page like everything else". Genie Mail only: the AgentInbox stays the flyout it is (test/inbox-flyout-route.test.ts).
 */
const T = Date.parse('2026-12-18T10:06:00Z');
const noop = () => {};
const name = (id: string) => NAMES[id] ?? null;
const LIST: GenieMailList = { total: 4, items: SUMMARIES.map((s) => mailItemOf(s, INBOXES, { id: 'shared', sendApiClosed: true }, name)) };
const mail = (id: string): GenieMailMessage => ({ ...mailMessageOf(fullMessage('m4'), INBOXES, { id: 'shared', sendApiClosed: true }, name), id });
const ctx: AddressContext = {
    workstation: 'alphar',
    workspaces: [{ id: 'ws_orbit', name: 'Orbit', path: '/w/orbit' }],
    agents: [{ id: 'agent_atlas', name: 'atlas', workspaceId: 'ws_orbit' }],
};

describe('its address', () => {
    it('the list, and one mail open; both ways, with the chat riding along', () => {
        expect(mailRoute()).toBe('genie://mail');
        expect(mailRoute('m4')).toBe('genie://mail/m4');
        expect(parseRoute('genie://mail')).toEqual({ surface: 'mail', message: null, chat: null, pin: null });
        expect(parseRoute('genie://mail/m4?chat=genie&pin=right')).toEqual({ surface: 'mail', message: 'm4', chat: 'genie', pin: 'right' });
        for (const text of ['genie://mail', 'genie://mail/m4', 'genie://mail/a%2Fb%3F', 'genie://mail/m4?chat=genie&pin=right']) expect(formatRoute(parseRoute(text)), text).toBe(text);
        expect(parseRoute('genie://mail/a%2Fb%3F')).toMatchObject({ message: 'a/b?' });
    });

    it('in the title bar it names this workstation, and leads back to the same mail', () => {
        for (const [internal, address] of [['genie://mail', 'genie://alphar/mail'], ['genie://mail/m4', 'genie://alphar/mail/m4'], ['genie://mail/a%2Fb', 'genie://alphar/mail/a%2Fb']] as const) {
            expect(addressOf(internal, ctx)).toBe(address);
            expect(routeOfAddress(address, ctx)).toBe(internal);
        }
        expect(isInternalRoute('genie://mail/m4')).toBe(true);
        // A page's word is no workspace's: one that is called so gets another.
        expect(slugsFor([{ id: 'w', name: 'Mail', path: '/w/mail' }]).get('w')).toBe('mail-2');
    });

    it('an old address with the open panel in it leads to the page, whatever page it was over; its chat stays', () => {
        for (const old of ['genie://dashboard?inbox=you', 'genie://dashboard?group=workspace&inbox=you', 'genie://workspace/ws_orbit?inbox=you', 'genie://agent/agent_atlas?tab=stream&inbox=you', 'genie://inbox?inbox=you']) {
            expect(parseRoute(old), old).toEqual({ surface: 'mail', message: null, chat: null, pin: null });
        }
        expect(formatRoute(parseRoute('genie://settings?inbox=you&chat=agent_atlas'))).toBe('genie://mail?chat=agent_atlas');
        for (const old of ['genie://alphar/dashboard?inbox=you', 'genie://alphar/orbit/dashboard?inbox=you', 'genie://alphar/inbox?inbox=you']) {
            expect(addressOf(routeOfAddress(old, ctx)!, ctx), old).toBe('genie://alphar/mail');
        }
    });

    it('CONTROL: the AgentInbox keeps its own addresses, and a window that is no page keeps what it shows', () => {
        for (const inbox of ['', 'msg_1', 'human%7Cagent_atlas']) expect(parseRoute(`genie://dashboard?inbox=${inbox}`)).toMatchObject({ surface: 'dashboard', inbox: decodeURIComponent(inbox) });
        expect(parseRoute('genie://inbox')).toMatchObject({ surface: 'dashboard', inbox: '' });
        expect(parseRoute('genie://takeover/t1?inbox=you')).toMatchObject({ surface: 'takeover', terminalId: 't1' });
        expect(parseRoute('genie://files/ws_orbit?inbox=you')).toMatchObject({ surface: 'files' });
        expect(parseRoute('genie://flow/f1?inbox=you')).toMatchObject({ surface: 'flow' });
    });

    it('a window of one shared workspace has no Inbox, as before: it lands on its workspace', () => {
        const scope = { kind: 'workspace', workspaceId: 'ws_orbit', readonly: false } as const;
        for (const asked of ['genie://mail', 'genie://mail/m4', 'genie://workspace/ws_orbit?inbox=you']) expect(routeInScope(asked, scope, ctx.agents)).toBe('genie://workspace/ws_orbit');
    });
});

const snapshot: GenieSnapshot = { ...EMPTY_SNAPSHOT, workspaces: [{ id: 'ws_orbit', path: '/w/orbit', name: 'orbit', agentsKnown: true }] };
const features: FeatureData = { ...EMPTY_FEATURES, mail: { unread: 3, available: true, changed: 1 } };
const shell = (route: string, over: { onNavigate?: (r: string) => void; servable?: typeof SERVABLE; featureAsk?: (a: { kind: string; id?: string }) => Promise<FeatureData> } = {}) => (
    <Shell
        route={route} snapshot={snapshot} servable={over.servable ?? SERVABLE} agentDetail={null} agentResolved={false} selectedRowId={null} chatThread={null} pinned={null} files={NO_FILES}
        features={features} featureAsk={(over.featureAsk ?? (async () => features)) as never}
        onNavigate={over.onNavigate ?? noop} onOpenAgent={noop} onAddAgent={noop} onAddWorkspace={noop} onOpenPalette={noop} onSelectRow={noop}
        onSend={noop} onToggleFilesPin={noop} onCloseChat={noop} answeringApproval={null} onAnswerApproval={noop} onAnswerDeckItem={noop} onFeature={noop}
    />
);

describe('in the window', () => {
    it('it is the page: no drawer, no dimmed page behind it, no close cross; the Dashboard is not under it', () => {
        for (const route of ['genie://mail', 'genie://dashboard?inbox=you']) {
            const html = renderToStaticMarkup(shell(route));
            expect(html, route).toContain('data-surface="mail"');
            expect(html).toMatch(/<h1[^>]*>Inbox<\/h1>/);
            expect(html).not.toContain('data-person-inbox-drawer');
            expect(html).not.toContain('data-person-close');
            expect(html).not.toMatch(/data-react-fancy-drawer/);
            expect(html).not.toContain('data-surface="dashboard"');
        }
    });

    it('its row in the rail is lit there and nowhere else, one mail open included', () => {
        const lit = /data-nav="genie:\/\/mail"[^>]*data-active="true"/;
        expect(renderToStaticMarkup(shell('genie://mail'))).toMatch(lit);
        expect(renderToStaticMarkup(shell('genie://mail/m4'))).toMatch(lit);
        // An address kept from when it was a panel over the Dashboard: not the Dashboard's row.
        expect(renderToStaticMarkup(shell('genie://dashboard?inbox=you'))).toMatch(lit);
        const elsewhere = renderToStaticMarkup(shell('genie://dashboard'));
        expect(elsewhere).toContain('data-nav="genie://mail"');
        expect(elsewhere).not.toMatch(lit);
        expect(elsewhere).not.toContain('data-surface="mail"');
        expect(railSurfacesFor(SERVABLE)).toContain('mail');
    });
});

describe('list and mail (live)', () => {
    let host: HTMLDivElement;
    let root: Root;
    beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
    afterEach(() => { act(() => root.unmount()); host.remove(); });
    const click = async (sel: string) => {
        const el = host.querySelector<HTMLElement>(sel);
        if (!el) throw new Error(`no ${sel}`);
        await act(async () => { el.click(); await settle(); });
    };

    it('in the window: the row opens the page, a mail opens by its address, and the page asks the host', async () => {
        const went: string[] = [], asked: string[] = [];
        const featureAsk = async (a: { kind: string; id?: string }): Promise<FeatureData> => {
            asked.push(a.id ? `${a.kind} ${a.id}` : a.kind);
            return { ...features, mail: { ...features.mail!, ...(a.kind === 'mail.list' ? { list: LIST } : {}), ...(a.kind === 'mail.read' ? { message: mail(a.id!) } : {}) } };
        };
        const draw = (route: string) => act(async () => { root.render(shell(route, { onNavigate: (r) => { went.push(r); }, featureAsk })); await settle(); });
        await draw('genie://dashboard');
        expect(asked.filter((a) => a.startsWith('mail'))).toEqual([]);
        await click('[data-nav="genie://mail"]');
        expect(went).toEqual(['genie://mail']);
        await draw('genie://mail');
        expect(asked).toContain('mail.list');
        await click('[data-mail-item="m3"]');
        expect(went.at(-1)).toBe('genie://mail/m3');
        await draw('genie://mail/m3');
        expect(asked).toContain('mail.read m3');
        expect(host.querySelector('[data-mail-open="m3"]')?.textContent).toContain('your code is 4821');
    });

    const page = (over: Partial<Parameters<typeof GenieMailPage>[0]> = {}) => act(async () => {
        root.render(<GenieMailPage changed={1} openId={null} list={async () => LIST} read={async (id) => mail(id)} onOpen={noop} now={T} {...over} />);
        await settle();
    });

    it('opened at a mail’s address it reads that one, though the list has it no more; Back to the list is there for a narrow page', async () => {
        const opened: (string | null)[] = [], read: string[] = [];
        await page({ openId: 'm_old', read: async (id) => { read.push(id); return mail(id); }, onOpen: (id) => { opened.push(id); } });
        expect(read).toEqual(['m_old']);
        expect(host.querySelector('[data-mail-open="m_old"]')).not.toBeNull();
        expect(host.querySelectorAll('[data-mail-item]')).toHaveLength(4);
        await click('[data-mail-back]');
        expect(opened).toEqual([null]);
    });

    it('the mail open is marked in the list and its unread mark goes; one chosen after it is read in its place, and a late answer does not come over it', async () => {
        const late: Array<() => void> = [];
        const read = (id: string): Promise<GenieMailMessage> => (id === 'm4' ? new Promise((r) => { late.push(() => { r(mail('m4')); }); }) : Promise.resolve(mail(id)));
        await page({ openId: 'm4', read });
        await page({ openId: 'm3', read });
        expect(host.querySelector('[data-mail-open="m3"]')).not.toBeNull();
        await act(async () => { late[0]!(); await settle(); });
        expect(host.querySelector('[data-mail-open="m3"]')).not.toBeNull();
        expect(host.querySelector('[data-mail-open="m4"]')).toBeNull();
        expect(host.querySelector('[data-mail-item="m3"]')!.getAttribute('aria-pressed')).toBe('true');
        expect(host.querySelector('[data-mail-item="m4"]')!.getAttribute('aria-pressed')).toBe('false');
        await page({ openId: 'm2', read });
        await page({ openId: 'm4', read: async (id) => mail(id) });
        expect(host.querySelector('[data-mail-item="m4"]')!.getAttribute('data-unread')).toBe('false');
    });

    it('new mail is listed by itself, and the mail being read stays', async () => {
        let listed = 0;
        const list = async () => { listed += 1; return LIST; };
        const read: string[] = [];
        const readOne = async (id: string) => { read.push(id); return mail(id); };
        await page({ openId: 'm4', list, read: readOne });
        await page({ openId: 'm4', list, read: readOne, changed: 2 });
        expect(listed).toBe(2);
        expect(read).toEqual(['m4']);
        expect(host.querySelector('[data-mail-open="m4"]')).not.toBeNull();
    });

    it('opened at a mail while Genie Mail is set up: the set-up is shown, and then the mail, with nothing pressed', async () => {
        const WORKING: GenieMailSetup = { state: 'working', step: 'start', since: 0 };
        const read: string[] = [];
        let ready = false;
        const list = async (): Promise<GenieMailList> => (ready ? LIST : { items: [], total: 0, problem: 'old words', setup: WORKING });
        const readOne = async (id: string) => { read.push(id); return mail(id); };
        await page({ openId: 'm4', list, read: readOne, setup: WORKING });
        expect(host.querySelector('[data-mail-setup="working"]')).not.toBeNull();
        expect(read).toEqual([]);
        ready = true;
        await page({ openId: 'm4', list, read: readOne, setup: null, changed: 2 });
        expect(read).toEqual(['m4']);
        expect(host.querySelector('[data-mail-open="m4"]')).not.toBeNull();
    });

    it('not running, with nothing Genie can say of why: a button that looks again, and shows that it does', async () => {
        const answers: Array<(l: GenieMailList) => void> = [];
        await page({ list: () => new Promise((r) => { answers.push(r); }) });
        await act(async () => { answers[0]!({ items: [], total: 0, problem: 'Genie Mail is not running here.' }); await settle(); });
        expect(host.querySelector('[data-mail-problem]')?.textContent).toContain('Genie Mail is not running here.');
        await click('[data-action="mail-again"]');
        expect(answers).toHaveLength(2);
        expect(host.querySelector<HTMLButtonElement>('[data-action="mail-again"]')!.disabled).toBe(true);
        await act(async () => { answers[1]!(LIST); await settle(); });
        expect(host.querySelector('[data-mail-problem]')).toBeNull();
        expect(host.querySelectorAll('[data-mail-item]')).toHaveLength(4);
    });
});

describe('how it is laid out', () => {
    const view = (over: Partial<GenieMailPageViewProps> = {}) => {
        const el = document.createElement('div');
        el.innerHTML = renderToStaticMarkup(<GenieMailPageView list={LIST} openId={null} message={null} now={T} onOpen={noop} {...over} />);
        return el;
    };

    it('by the page’s own width: list and mail beside each other where the mail gets about 600 px, and on a narrower one the list, then the mail', () => {
        const none = view(), open = view({ openId: 'm4', message: mail('m4') });
        expect(none.querySelector('[data-surface="mail"]')!.className).toContain('@container');
        const parts = (el: HTMLElement) => ['[data-mail-list]', '[data-mail-reading]'].map((sel) => el.querySelector(sel)!.className.split(' '));
        const [list, reading] = parts(none), [listOpen, readingOpen] = parts(open);
        expect([list!.includes('hidden'), reading!.includes('hidden')]).toEqual([false, true]);
        expect([listOpen!.includes('hidden'), readingOpen!.includes('hidden')]).toEqual([true, false]);
        // Wide enough for both (Tynn #1247: 1020 px, the list's 380 and about 600 for the mail): whichever is hidden on a narrow page shows.
        for (const c of [reading!, listOpen!]) expect(c).toContain('@[1020px]:flex');
        expect(open.querySelector('[data-mail-back]')!.className).toContain('@[1020px]:hidden');
        for (const c of ['w-[40%]', 'max-w-[380px]', 'shrink-0', 'border-r']) for (const l of [list!, listOpen!]) expect(l).toContain(`@[1020px]:${c}`);
        // All of it changes at that one width: at any other, one part would show without the other.
        const marks = [none, open].flatMap((el) => [...el.innerHTML.matchAll(/@\[\d+px\]/g)].map((m) => m[0]));
        expect([...new Set(marks)]).toEqual(['@[1020px]']);
    });

    it('the open mail says what it is about and when, with its text escaped and its files', () => {
        const el = view({ openId: 'm4', message: mail('m4') });
        const reading = el.querySelector('[data-mail-reading]')!;
        expect(reading.querySelector('h2')?.textContent).toBe('Confirm your address');
        expect(reading.textContent).toContain('your code is 4821');
        expect(reading.querySelector('[data-mail-as="files"]')?.textContent).toBe('Attachments1');
        expect(reading.querySelector('script')).toBeNull();
        expect(el.querySelector('[data-mail-list] [data-mail-open]')).toBeNull();
    });

    it('nothing caught, being set up, stopped: one thing over the whole page, with no empty half beside it', () => {
        for (const [over, sel] of [
            [{ list: { items: [], total: 0 } }, '[data-mail-empty]'],
            [{ setup: { state: 'stopped' } as const, onSetup: noop }, '[data-mail-setup="stopped"] [data-action="mail-setup"]'],
            [{ setup: { state: 'working', step: 'download', since: 0 } as const }, '[data-mail-setup="working"] [data-mail-elapsed]'],
            [{ list: null }, '[data-mail-loading]'],
        ] as const) {
            const el = view(over);
            expect(el.querySelector(sel), sel).not.toBeNull();
            expect(el.querySelector('[data-mail-reading]'), sel).toBeNull();
        }
    });
});
