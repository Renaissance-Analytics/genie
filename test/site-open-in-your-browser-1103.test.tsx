import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { hostsFileBlock } from '../src/core/gen-router.js';
import { siteReach, SITE_REACH_DECK_PREFIX } from '../src/core/site-reach.js';
import { answerDeck, type DeckAnswerPorts } from '../src/main/deck-answer.js';
import type { ElevationOutcome, PrivilegedStep } from '../src/main/elevate.js';
import { BrowserService } from '../src/main/browser-service.js';
import { HOSTS_STEP_ID, type HostsIo } from '../src/main/hosts-file.js';
import type { BrowserSnapshot } from '../src/main/genie-browser-window.js';
import { SiteRow } from '../src/renderer/components/FeatureSurfaces.js';
import { GenieBrowserChrome } from '../src/renderer/components/GenieBrowserChrome.js';
import { SingleSiteBar } from '../src/renderer/components/SingleSiteBar.js';
import { siteActions } from '../src/renderer/components/hosting-rows.js';
import type { FeatureData, HostedSite } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';
import { hostingRig, tick, type HostingRig } from './helpers/hosting-rig.js';

registerAppIcons();

/**
 * TYNN #1103 — "WTF happened to the option for letting genie sites be available in the system browser?"
 *
 * Genie 1 had a per-site switch, "Open in a real browser (Chrome/Edge)". Genie 2 kept only a one-time Deck row (Tynn #743),
 * gone after it was answered or put off, and every site Open went to Genie's own browser. So a person who said Not now, or
 * who wanted the site in their own browser later, had no way back.
 *
 * The contract now:
 * - Every site row and Genie's browser bar on a `.gen` site offer "Open in your browser", its own icon, beside Open (which
 *   stays Genie's browser).
 * - It is the #743 path, not a second one: when the certificate or the hosts entry is still needed it runs the SAME one
 *   prompt (also after a Not now), then opens https://<name>.gen in the person's normal browser, from the window that
 *   asked. A declined prompt opens nothing and says why. Nothing is asked when nothing is due.
 * - The row says whether the site is reachable from the normal browser, from the host's real trust store answer and the
 *   names the hosts file really carries, never assumed.
 */

const site = (over: Partial<HostedSite> = {}): HostedSite =>
    ({ id: 'site_shop', name: 'shop', host: 'shop.gen', workspaceId: 'ws', repoPath: '/w', serve: { mode: 'proxy' }, port: 4101, state: 'running', processIds: ['site_shop'], problem: null, ...over }) as HostedSite;
type FrontDoor = NonNullable<FeatureData['hosting']>['frontDoor'];
const door = (over: { trusted?: boolean | null; resolves?: readonly string[] | null } = {}): FrontDoor => ({
    running: true, caddyfile: '/c', hostsPath: '/etc/hosts', hosts: null, authority: { source: 'created', thumbprint: 'AB' }, trustError: null, certificateError: null,
    trusted: 'trusted' in over ? over.trusted! : true, resolves: 'resolves' in over ? over.resolves! : ['shop.gen'],
}) as FrontDoor;

// ---- The reach state, from real facts ----

describe('siteReach: whether a site opens in the person’s normal browser', () => {
    it('trusted certificate AND the hosts file carries the name → reachable', () => {
        expect(siteReach(door(), 'shop.gen')).toMatchObject({ kind: 'browser', words: 'In your browser' });
    });

    it.each([
        ['the certificate is untrusted', door({ trusted: false }), /trusts its own certificate/],
        ['the trust store has not answered yet (never assumed trusted)', door({ trusted: null }), /trusts its own certificate/],
        ['the hosts file does not carry the name', door({ resolves: ['other.gen'] }), /adds shop\.gen to your hosts file/],
        ['the hosts file has not been read yet (never assumed written)', door({ resolves: null }), /adds shop\.gen to your hosts file/],
    ])('%s → Genie’s browser only, with set up', (_name, frontDoor, why) => {
        const reach = siteReach(frontDoor, 'shop.gen');
        expect(reach).toMatchObject({ kind: 'setup', words: 'Genie’s browser only — set up' });
        expect(reach.why).toMatch(why);
    });

    it('the front door is off → its reason, nothing to set up', () => {
        expect(siteReach({ running: false, reason: 'this install has no bundled Caddy' } as FrontDoor, 'shop.gen')).toEqual({ kind: 'off', words: 'Genie’s browser only', why: 'this install has no bundled Caddy' });
    });
});

// ---- The row ----

describe('the site row offers “Open in your browser” beside Open', () => {
    it('its own action, icon and label; Open stays Genie’s browser', () => {
        const a = siteActions(site(), { editing: false, reach: siteReach(door(), 'shop.gen') });
        const open = a.primary.find((x) => x.id === 'open')!;
        const mine = a.primary.find((x) => x.id === 'open-in-your-browser');
        expect(mine).toMatchObject({ label: 'Open in your browser', acts: [{ kind: 'hosting.openInYourBrowser', siteId: 'site_shop' }] });
        expect(mine!.icon).not.toBe(open.icon);
        expect(open.acts).toEqual([{ kind: 'hosting.openSite', siteId: 'site_shop' }]);
    });

    it('still offered when a setup is due (it runs the setup), disabled only when the front door is off', () => {
        const setup = siteActions(site(), { editing: false, reach: siteReach(door({ trusted: false }), 'shop.gen') });
        expect(setup.primary.find((x) => x.id === 'open-in-your-browser')?.disabled).toBeFalsy();
        const off = siteActions(site(), { editing: false, reach: siteReach({ running: false, reason: 'no Caddy' } as FrontDoor, 'shop.gen') });
        expect(off.primary.find((x) => x.id === 'open-in-your-browser')?.disabled).toBe(true);
    });

    it('the row says the reach state in words: In your browser, or Genie’s browser only — set up', () => {
        const reachable = renderToStaticMarkup(<SiteRow site={site()} editing={null} onAction={() => {}} reach={siteReach(door(), 'shop.gen')} />);
        expect(reachable).toMatch(/data-site-reach="browser"[^>]*>[\s\S]*?In your browser/);
        expect(reachable).toMatch(/data-site-action="open-in-your-browser"[^>]*aria-label="Open in your browser"|aria-label="Open in your browser"[^>]*data-site-action="open-in-your-browser"/);
        const setup = renderToStaticMarkup(<SiteRow site={site()} editing={null} onAction={() => {}} reach={siteReach(door({ trusted: false }), 'shop.gen')} />);
        expect(setup).toMatch(/data-site-reach="setup"[^>]*>[\s\S]*?Genie’s browser only — set up/);
    });

    it('a pending Open in your browser says so on the row (the OS prompt may be waiting)', () => {
        const html = renderToStaticMarkup(<SiteRow site={site()} editing={null} onAction={() => {}} pending="open" reach={siteReach(door({ trusted: false }), 'shop.gen')} />);
        expect(html).toMatch(/data-site-step="opening"/);
    });
});

// ---- Genie's browser bars ----

describe('Genie’s browser bar on a .gen site offers it too', () => {
    const noop = () => {};
    const bar = (over: Record<string, unknown> = {}) => renderToStaticMarkup(<SingleSiteBar host="shop.gen" state={{ canGoBack: false, canGoForward: false, loading: false }} where="panel" onBack={noop} onForward={noop} onReload={noop} onPop={noop} {...over} />);

    it('the one-site bar (panel and its own window): a button with its own label, distinct from Pop out', () => {
        for (const where of ['panel', 'window'] as const) {
            const html = bar({ where, onOpenInYourBrowser: async () => ({ ok: true }) });
            expect(html).toMatch(/data-site-action="open-in-your-browser"/);
            expect(html).toMatch(/Open in your browser/);
        }
    });

    it('CONTROL: no handler (a window driving another machine) → no button', () => {
        expect(bar()).not.toMatch(/open-in-your-browser/);
    });

    const snapshot = (url: string): BrowserSnapshot => ({ notice: null, tabs: [{ id: 't1', url, title: 'Shop', loading: false, canGoBack: false, canGoForward: false, error: null }] as never, active: 't1', presetId: 'fit', presets: [], sites: ['shop.gen'] });
    const chrome = (url: string) => renderToStaticMarkup(<GenieBrowserChrome snapshot={snapshot(url)} refusal={null} onNavigate={noop} onOpen={noop} onActivate={noop} onClose={noop} onNewTab={noop} onBack={noop} onForward={noop} onReload={noop} onPreset={noop} onMachine={noop} onSitesMenu={async () => null} onOpenInYourBrowser={async () => ({ ok: true })} />);

    it('the Genie browser’s toolbar, on a .gen tab', () => {
        expect(chrome('https://shop.gen/cart')).toMatch(/data-browser-nav="open-in-your-browser"/);
    });

    it('a site of another machine: this machine’s own browser cannot reach it, so no button (Tynn #1261)', () => {
        const there = { ...snapshot('https://shop.gen/cart'), elsewhere: true as const };
        expect(renderToStaticMarkup(<GenieBrowserChrome snapshot={there} refusal={null} onNavigate={noop} onOpen={noop} onActivate={noop} onClose={noop} onNewTab={noop} onBack={noop} onForward={noop} onReload={noop} onPreset={noop} onMachine={noop} onSitesMenu={async () => null} onOpenInYourBrowser={async () => ({ ok: true })} />)).not.toMatch(/open-in-your-browser/);
    });

    it('CONTROL: a localhost tab is not a Genie site → no button', () => {
        expect(chrome('http://localhost:3000/')).not.toMatch(/open-in-your-browser/);
    });
});

// ---- Genie's host: the #743 setup, then the normal browser ----

let rig: HostingRig | null = null;
afterEach(async () => { await rig?.close(); rig = null; });

/** As site-reach-743's rig: the hosts file and the trust store change only when a prompt the window approved carried their step. */
async function reachRig(options: { trusted?: boolean; hostsHasShop?: boolean } = {}): Promise<HostingRig & { externalOpened: string[] }> {
    let made: HostingRig | null = null;
    let staged = options.hostsHasShop ? hostsFileBlock(['shop.gen']) : '';
    const carried = (id: string) => (made?.elevationsAsked ?? []).some((b) => b.some((s) => s.id === id));
    const hostsIo: HostsIo = {
        read: async () => (options.hostsHasShop || carried(HOSTS_STEP_ID) ? staged : ''),
        write: async () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); },
        stage: async (next) => { staged = next; return { command: 'cp', args: [] }; },
    };
    const externalOpened: string[] = [];
    const r = await hostingRig({ externalOpened, hosting: { hostsIo, trustStore: { has: async () => options.trusted === true || carried('trust') } } });
    made = r;
    return Object.assign(r, { externalOpened });
}
const settled = async (r: HostingRig) => { await tick(); await r.stack.frontDoorSettled(); await tick(); };
async function shopAdded(r: HostingRig): Promise<string> {
    await r.stack.envelopeSites.create({ name: 'shop', workspaceId: 'ws', repoPath: r.ws, serve: { mode: 'proxy' }, hostPort: 5175 });
    await settled(r);
    return r.stack.sites.list().find((s) => s.host === 'shop.gen')!.id;
}
const reachOf = async (r: HostingRig) => siteReach((await (await r.features()).snapshot()).hosting!.frontDoor, 'shop.gen');

describe('Open in your browser, through genie-host’s features', () => {
    it('setup due → ONE prompt (certificate + hosts file), then https://shop.gen opens in this window’s normal browser', async () => {
        const r = rig = await reachRig();
        await r.window();
        const siteId = await shopAdded(r);
        expect((await reachOf(r)).kind).toBe('setup');
        await (await r.features()).act({ kind: 'hosting.openInYourBrowser', siteId });
        await settled(r);
        expect(r.elevationsAsked.map((b) => b.map((s) => s.id))).toEqual([['trust', HOSTS_STEP_ID]]);
        expect(r.externalOpened).toEqual(['https://shop.gen']);
        // The state follows the real trust store and hosts file.
        expect((await reachOf(r)).kind).toBe('browser');
    });

    it('after Not now on the Deck’s row, it still sets up and opens', async () => {
        const r = rig = await reachRig();
        await r.window();
        const siteId = await shopAdded(r);
        const row = r.stack.trustDeckItems().find((i) => i.id.startsWith(SITE_REACH_DECK_PREFIX))!;
        const stack = r.stack;
        await answerDeck({ kind: 'deck.answer', item: row, optionId: 'later' }, {
            deckItems: () => stack.trustDeckItems(), attention: {} as never, approvals: {} as never, inbox: {} as never,
            trustCertificate: () => stack.trustCertificate(), deferTrustCertificate: () => stack.deferTrustCertificate(),
            syncHosts: () => stack.syncHosts(), deferHosts: () => stack.deferHosts(),
        } as DeckAnswerPorts);
        await settled(r);
        expect(r.stack.trustDeckItems()).toEqual([]);
        expect((await reachOf(r)).kind).toBe('setup');
        await (await r.features()).act({ kind: 'hosting.openInYourBrowser', siteId });
        await settled(r);
        expect(r.elevationsAsked.map((b) => b.map((s) => s.id))).toEqual([['trust', HOSTS_STEP_ID]]);
        expect(r.externalOpened).toEqual(['https://shop.gen']);
    });

    it('nothing due (trusted, hosts file carries it) → no prompt at all, it just opens', async () => {
        const r = rig = await reachRig({ trusted: true, hostsHasShop: true });
        await r.window();
        const siteId = await shopAdded(r);
        expect((await reachOf(r)).kind).toBe('browser');
        await (await r.features()).act({ kind: 'hosting.openInYourBrowser', siteId });
        expect(r.elevationsAsked).toEqual([]);
        expect(r.externalOpened).toEqual(['https://shop.gen']);
    });

    it('by name, as the panel bar sends it', async () => {
        const r = rig = await reachRig({ trusted: true, hostsHasShop: true });
        await r.window();
        await shopAdded(r);
        await (await r.features()).act({ kind: 'hosting.openInYourBrowser', host: 'shop.gen' });
        expect(r.externalOpened).toEqual(['https://shop.gen']);
    });

    it('a declined prompt opens nothing and says why', async () => {
        const r = rig = await reachRig();
        const asked: string[][] = [];
        await r.window({ client: { elevate: async (steps: readonly PrivilegedStep[]): Promise<ElevationOutcome> => { asked.push(steps.map((s) => s.id)); return { ok: false, failed: null, error: 'The operation was canceled by the user.' }; } } as never });
        const siteId = await shopAdded(r);
        await expect((await r.features()).act({ kind: 'hosting.openInYourBrowser', siteId })).rejects.toThrow(/canceled by the user/);
        expect(asked).toEqual([['trust', HOSTS_STEP_ID]]);
        expect(r.externalOpened).toEqual([]);
    });

    it('CONTROL: a name that is not one of this host’s sites is refused, nothing asked or opened', async () => {
        const r = rig = await reachRig();
        await r.window();
        await shopAdded(r);
        await expect((await r.features()).act({ kind: 'hosting.openInYourBrowser', host: 'evil.example' })).rejects.toThrow(/not a site/);
        expect(r.elevationsAsked).toEqual([]);
        expect(r.externalOpened).toEqual([]);
    });
});

describe('the Genie browser window asks genie-host for the same setup', () => {
    it('`openInYourBrowser` runs the host’s setup for a .gen name and answers the URL the browser process opens', async () => {
        const asked: string[] = [];
        const service = new BrowserService({ openInYourBrowser: async (host) => { asked.push(host); return `https://${host}`; } });
        expect(await service.call('openInYourBrowser', ['Shop.gen'], 'browser')).toBe('https://shop.gen');
        expect(asked).toEqual(['shop.gen']);
    });

    it('CONTROL: not a Genie site → refused, the setup never runs', async () => {
        const asked: string[] = [];
        const service = new BrowserService({ openInYourBrowser: async (host) => { asked.push(host); return `https://${host}`; } });
        await expect(service.call('openInYourBrowser', ['example.com'], 'browser')).rejects.toThrow(/not a Genie site/);
        expect(asked).toEqual([]);
    });
});

describe('Hosting’s hosts-file notice runs the same setup (no paste block, nothing by hand)', () => {
    it('`hosting.setUpReach` → the ONE #743 prompt (certificate + hosts file); the site is then reachable; nothing is opened', async () => {
        const r = rig = await reachRig();
        await r.window();
        await shopAdded(r);
        expect((await reachOf(r)).kind).toBe('setup');
        await (await r.features()).act({ kind: 'hosting.setUpReach' });
        await settled(r);
        expect(r.elevationsAsked.map((b) => b.map((s) => s.id))).toEqual([['trust', HOSTS_STEP_ID]]);
        expect((await reachOf(r)).kind).toBe('browser');
        expect(r.externalOpened).toEqual([]);
    });

    it('only the certificate due (the hosts file already lists the site) → the same action, one prompt with only the trust', async () => {
        const r = rig = await reachRig({ hostsHasShop: true });
        await r.window();
        await shopAdded(r);
        expect((await reachOf(r)).kind).toBe('setup');
        await (await r.features()).act({ kind: 'hosting.setUpReach' });
        await settled(r);
        expect(r.elevationsAsked.map((b) => b.map((s) => s.id))).toEqual([['trust']]);
        expect((await reachOf(r)).kind).toBe('browser');
    });

    it('a declined prompt is a refusal with the OS’s reason', async () => {
        const r = rig = await reachRig();
        await r.window({ client: { elevate: async (): Promise<ElevationOutcome> => ({ ok: false, failed: null, error: 'The operation was canceled by the user.' }) } as never });
        await shopAdded(r);
        await expect((await r.features()).act({ kind: 'hosting.setUpReach' })).rejects.toThrow(/canceled by the user/);
    });
});
