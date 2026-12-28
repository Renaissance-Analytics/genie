import { readFileSync } from 'node:fs';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SharedSitesAnswer } from '../src/core/shared-sites.js';
import { inMemoryPair, parseMessage } from '../src/core/remote-protocol.js';
import type { SiteInfo } from '../src/main/site-manager.js';
import { HostingSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { siteActions, type SiteGuest } from '../src/renderer/components/hosting-rows.js';
import { WorkspaceRuntimeModal } from '../src/renderer/components/WorkspaceRuntimeModal.js';
import { EMPTY_FEATURES, type FeatureData, type HostedSite } from '../src/renderer/features.js';
import { connectRemote } from '../src/renderer/remote-bridge.js';
import { openSiteHere, sharedSiteRow, siteGuestOf } from '../src/renderer/shared-sites-view.js';
import { SiteActions } from '../src/renderer/site-actions.js';
import { markupRoot, nodeText } from './helpers/markup-text.js';

/*
 * THE SITES WINDOW OF SOMEBODY ON A SHARE LINK (Tynn #1261): Open, which opens the site in this machine's Genie browser, and
 * no button the other machine can only refuse. The owner's window keeps every button.
 */

const site = (over: Partial<SiteInfo> & Pick<SiteInfo, 'id' | 'host' | 'state'>): HostedSite =>
    ({ name: over.host.replace(/\.gen$/, ''), workspaceId: 'shared', repoPath: '/w/shared', serve: { mode: 'proxy' }, port: null, processIds: [], problem: null, ...over }) as HostedSite;
const STATES: readonly HostedSite[] = [
    site({ id: 'up', host: 'up.gen', state: 'running', port: 1, processIds: ['up'] }),
    site({ id: 'outside', host: 'outside.gen', state: 'external', port: 2 }),
    site({ id: 'back', host: 'back.gen', state: 'restarting', processIds: ['back'] }),
    site({ id: 'going', host: 'going.gen', state: 'starting', step: 'slow', processIds: ['going'] }),
    site({ id: 'broke', host: 'broke.gen', state: 'failed', processIds: ['broke'], problem: 'it stopped after exit code 1' }),
    site({ id: 'down', host: 'down.gen', state: 'stopped' }),
    site({ id: 'first', host: 'first.gen', state: 'stopped', firstStart: { runs: 'npm run dev', folder: '/w/shared', changed: false } }),
    site({ id: 'none', host: 'none.gen', state: 'unservable', serve: null, problem: 'Genie cannot serve it' }),
];
const offered = (s: HostedSite, guest?: SiteGuest) => { const a = siteActions(s, { editing: false, guest }); return [...a.primary, ...a.menu].map((x) => x.id); };
const buttons = (html: string) => [...markupRoot(html).querySelectorAll('button')].map((b) => b.getAttribute('aria-label') ?? nodeText(b).trim());

describe('what a row offers a guest', () => {
    it('Open for a site that runs, and nothing else for any site in any state', () => {
        expect(STATES.map((s) => offered(s, 'open'))).toEqual([['open'], ['open'], [], [], [], [], [], []]);
    });

    it('nothing at all while the guest may only look', () => {
        expect(STATES.flatMap((s) => offered(s, 'look'))).toEqual([]);
    });

    it('CONTROL: the owner’s rows are as they were', () => {
        expect(offered(STATES[0]!)).toEqual(['open', 'open-in-your-browser', 'stop', 'restart', 'edit', 'remove']);
        expect(offered(STATES[5]!)).toEqual(['start', 'edit', 'remove']);
    });
});

const data = (sites: readonly HostedSite[]) => ({ ...EMPTY_FEATURES, hosting: { sites, processes: [], adding: null, frontDoor: { running: false, reason: 'port 443 is taken', blocked: true } } }) as unknown as FeatureData;
/** The window's own content: a Modal draws into the page's body, which static markup does not have. */
function inside(node: ReactNode): string {
    if (Array.isArray(node)) return node.map(inside).join('');
    if (!isValidElement(node)) return typeof node === 'string' ? node : '';
    const el = node as ReactElement<Record<string, unknown>>;
    return el.props['data-workspace-runtime'] !== undefined ? renderToStaticMarkup(el) : inside(el.props.children as ReactNode);
}
const modal = (o: { guest?: SiteGuest; shared?: { sites: readonly HostedSite[]; refusal: string | null }; sites?: readonly HostedSite[] }) =>
    inside(WorkspaceRuntimeModal({ kind: 'sites', workspace: { id: 'shared', path: '/w/shared', name: 'shared' }, data: o.sites ? data(o.sites) : EMPTY_FEATURES, onAction: () => {}, onClose: () => {}, guest: o.guest, shared: o.shared }));
const page = (guest?: SiteGuest) => renderToStaticMarkup(<HostingSurface data={data(STATES)} onAction={() => {}} onNavigate={() => {}} workspaces={[{ id: 'shared', path: '/w/shared' }]} guest={guest} />);

describe('the Sites window and page of a guest', () => {
    it('a link to one workspace: the sites it shares, Open on each that runs, and no Add', () => {
        const html = modal({ guest: 'open', shared: { sites: STATES, refusal: null } });
        expect(html).toContain('up.gen');
        expect(buttons(html).filter((b) => b !== 'Close' && b !== '')).toEqual(['Open', 'Open']);
        expect(html).not.toContain('data-action="add-site"');
        // What a Start would run is for the person who can press it.
        expect(html).not.toContain('npm run dev');
    });

    it('a guest who may only look: the sites, no button, and why', () => {
        const html = modal({ guest: 'look', shared: { sites: STATES, refusal: 'studio set wren to view only' } });
        expect(html).toContain('up.gen');
        expect(buttons(html).filter((b) => b !== 'Close' && b !== '')).toEqual([]);
        expect(html).toContain('studio set wren to view only');
    });

    it('no site says so, and offers nothing', () => {
        expect(modal({ guest: 'open', shared: { sites: [], refusal: null } })).toContain('No sites in shared yet.');
    });

    it('a link that only sees the whole workstation: the Hosting page’s Sites, with no Add, no front door button and no other action', () => {
        const html = page('look');
        expect(html).toContain('up.gen');
        expect(html).not.toContain('Add a site');
        expect(html).not.toContain('Try again');
        const names = buttons(html);
        expect(names.filter((b) => ['Stop', 'Start', 'Retry', 'More actions', 'Open in your browser'].includes(b))).toEqual([]);
        expect(names).not.toContain('Open');
    });

    it('CONTROL: the owner’s page has them', () => {
        const html = page();
        for (const words of ['Add a site', 'Try again', 'Stop', 'Start']) expect(html).toContain(words);
    });
});

describe('who is a guest', () => {
    it('read from what the host said, never this machine’s own window', () => {
        expect(siteGuestOf(null)).toBeUndefined();
        expect(siteGuestOf({ connected: false, isOwner: false, workspaceId: 'shared' })).toBeUndefined();
        const owner = { connected: true, isOwner: true, workspaceId: null };
        expect(siteGuestOf(owner)).toBeUndefined();
        // The owner's own device on a read-only link, or put on View at that machine, is refused there as anybody is (core/full-control.ts).
        expect([siteGuestOf({ ...owner, readonly: true }), siteGuestOf({ ...owner, viewOnly: true })]).toEqual(['look', 'look']);
        const one = { connected: true, isOwner: false, workspaceId: 'shared' };
        expect(siteGuestOf(one)).toBe('open');
        expect([siteGuestOf({ ...one, readonly: true }), siteGuestOf({ ...one, viewOnly: true }), siteGuestOf({ ...one, locked: true })]).toEqual(['look', 'look', 'look']);
        // Control of the whole workstation is full control: the owner's own buttons.
        const whole = { ...one, workspaceId: null };
        expect(siteGuestOf(whole)).toBeUndefined();
        expect([siteGuestOf({ ...whole, readonly: true }), siteGuestOf({ ...whole, viewOnly: true }), siteGuestOf({ ...whole, locked: true })]).toEqual(['look', 'look', 'look']);
        expect(siteGuestOf({ ...whole, isOwner: true, locked: true }), 'its sites still open for the owner; nothing else is offered').toBe('open');
    });
});

const SITES = [{ id: 's1', host: 'tracker.gen' }];
describe('Open, in a window onto another machine', () => {
    it('opens the site’s address in this machine’s Genie browser; the other machine is not asked to', async () => {
        const asked: unknown[] = [];
        const browser = { open: async (a?: string) => { asked.push(a); return { ok: true as const }; } };
        expect(await openSiteHere({ kind: 'hosting.openSite', siteId: 's1' }, SITES, browser)).toEqual({ ok: true });
        expect(asked).toEqual(['https://tracker.gen/']);
    });

    it('a browser that could not open says why; a site that is gone is said too', async () => {
        const browser = { open: async () => ({ ok: false as const, error: 'This window is not connected' }) };
        expect(await openSiteHere({ kind: 'hosting.openSite', siteId: 's1' }, SITES, browser)).toEqual({ ok: false, reason: 'This window is not connected' });
        expect(await openSiteHere({ kind: 'hosting.openSite', siteId: 'gone' }, SITES, browser)).toEqual({ ok: false, reason: 'That site is not there any more.' });
    });

    it('any other action, and a window with no browser, go on as before', () => {
        expect(openSiteHere({ kind: 'hosting.stopSite', siteId: 's1' }, SITES, { open: async () => ({ ok: true }) })).toBeNull();
        expect(openSiteHere({ kind: 'hosting.openSite', siteId: 's1' }, SITES, undefined)).toBeNull();
    });

    it('a refused Open is shown on its row, as a refused Start is', async () => {
        const actions = new SiteActions(async () => ({ ok: false, reason: 'This window is not connected' }));
        actions.click({ kind: 'hosting.openSite', siteId: 's1' });
        await new Promise((r) => setTimeout(r, 0));
        expect(actions.refusal('s1')?.reason).toBe('This window is not connected');
        expect(actions.pending('s1')).toBeNull();
    });
});

/** A host that answers `sites.shared` with `answer`, or, older, knows no such call. */
function guestOf(answer: SharedSitesAnswer | 'older', o: { workspaceId: string | null; isOwner?: boolean } = { workspaceId: 'shared' }) {
    const { client, server } = inMemoryPair();
    server.onMessage((text) => {
        const m = JSON.parse(text) as { kind: string; id: number; method: string };
        if (m.kind === 'hello') { server.send(JSON.stringify({ kind: 'welcome', connectionId: 'c1', host: 'studio', isOwner: o.isOwner === true, workspaceId: o.workspaceId, readonly: false, protocol: 1 })); return; }
        methods.push(m.method);
        const say = (body: object) => server.send(JSON.stringify({ kind: 'result', id: m.id, ...body }));
        if (m.method === 'sites.shared') say(answer === 'older' ? { ok: false, reason: 'this Genie does not know sites.shared', code: 'unsupported' } : { ok: true, value: answer });
        else if (m.method === 'features.snapshot' && o.workspaceId === null) say({ ok: true, value: { browser: { routes: [{ host: 'tracker.gen', target: 't' }, { host: 'mail.gen', target: 't' }] } } });
        else say({ ok: false, reason: `${m.method} is not part of the workspace this link shares` });
    });
    const methods: string[] = [];
    const asked: Array<{ address: string | undefined; hosts: readonly string[]; about: unknown }> = [];
    const remote = connectRemote(client, { kind: 'relay' }, 'viewer', { browse: async (address, hosts, about) => { asked.push({ address, hosts, about }); return { ok: true }; } });
    return { remote, asked, server, methods };
}
const ANSWER: SharedSitesAnswer = { refusal: null, sites: [
    { id: 's1', name: 'tracker', host: 'tracker.gen', workspaceId: 'shared', state: 'running', open: true },
    { id: 's3', name: 'asleep', host: 'asleep.gen', workspaceId: 'shared', state: 'stopped', open: false },
] };

describe('the guest’s window asks for its sites', () => {
    it('reads them, and hears that they changed', async () => {
        const g = guestOf(ANSWER);
        await g.remote.ready;
        expect(await g.remote.bridge.sharedSites!.read()).toEqual(ANSWER);
        let changed = 0;
        g.remote.bridge.sharedSites!.onChange(() => { changed++; });
        g.server.send(JSON.stringify({ kind: 'event', channel: 'shared-sites', payload: {} }));
        await new Promise((r) => setTimeout(r, 0));
        expect(changed).toBe(1);
    });

    it('the browser is given the sites this link opens, and the machine’s name', async () => {
        const g = guestOf(ANSWER);
        await g.remote.ready;
        await g.remote.bridge.browserWindow!.open('https://tracker.gen/');
        expect(g.asked).toEqual([{ address: 'https://tracker.gen/', hosts: ['tracker.gen'], about: { machine: 'studio' } }]);
    });

    it('one who may open none is told why, in the browser', async () => {
        const g = guestOf({ sites: ANSWER.sites.map((s) => ({ ...s, open: false })), refusal: 'wren has read-only access to studio' });
        await g.remote.ready;
        await g.remote.bridge.browserWindow!.open();
        expect(g.asked[0]).toEqual({ address: undefined, hosts: [], about: { machine: 'studio', notice: 'wren has read-only access to studio' } });
    });

    it('a machine whose Genie is older: the browser says what to update; the window says so too', async () => {
        const g = guestOf('older');
        await g.remote.ready;
        expect(await g.remote.bridge.sharedSites!.read()).toEqual({ sites: [], refusal: 'The Genie on studio needs the update before its sites open here.', tooOld: true });
        await g.remote.bridge.browserWindow!.open();
        expect(g.asked[0]).toEqual({ address: undefined, hosts: [], about: { machine: 'studio', notice: 'The Genie on studio needs the update before its sites open here.' } });
    });

    it('a machine shared whole names every site, so opening one on an older machine gives that machine’s own words', async () => {
        const g = guestOf('older', { workspaceId: null });
        await g.remote.ready;
        await g.remote.bridge.browserWindow!.open('https://tracker.gen/');
        expect(g.asked[0]!.hosts).toEqual(['tracker.gen', 'mail.gen']);
    });

    it('the owner over the relay, and a link with control of the whole workstation: Open opens in this machine’s browser, and the other machine is not asked to open it', async () => {
        for (const isOwner of [true, false]) {
            const g = guestOf(ANSWER, { workspaceId: null, isOwner });
            await g.remote.ready;
            expect(await openSiteHere({ kind: 'hosting.openSite', siteId: 's1' }, SITES, g.remote.bridge.browserWindow)).toEqual({ ok: true });
            expect(g.asked).toEqual([{ address: 'https://tracker.gen/', hosts: ['tracker.gen', 'mail.gen'], about: { machine: 'studio' } }]);
            expect(g.methods).not.toContain('features.act');
        }
    });

    it('a shared site is drawn with no port, folder or command', () => {
        expect(sharedSiteRow(ANSWER.sites[0]!)).toMatchObject({ host: 'tracker.gen', state: 'running', port: null, repoPath: '', processIds: [] });
    });
});

describe('the window is wired', () => {
    const src = (f: string) => readFileSync(new URL(`../src/renderer/${f}`, import.meta.url), 'utf8');
    it('App asks the browser here first, and gives the Shell who is a guest', () => {
        expect(src('App.tsx')).toMatch(/openSiteHere\(action, /);
        expect(src('App.tsx')).toMatch(/siteGuest=\{siteGuestOf\(remote\.state\)\}/);
    });
    it('the Shell gives the page and the window the guest’s rule, and a one-workspace guest the way to its sites', () => {
        const shell = src('Shell.tsx');
        expect(shell.match(/guest=\{siteGuest\}/g) ?? []).toHaveLength(2);
        expect(shell).toMatch(/sitesOnly=\{scoped !== null\}/);
    });
    it('parseMessage knows the new question', () => {
        expect(parseMessage(JSON.stringify({ kind: 'call', id: 1, method: 'sites.shared', args: [] })).ok).toBe(true);
    });
});
