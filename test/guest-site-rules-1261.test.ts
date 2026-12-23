import { describe, expect, it } from 'vitest';
import { controlsWhole, guestSiteRefusal, OLD_HOST_REFUSAL, sharedSites, siteRefusalWords, type RouteFact, type SiteFact } from '../src/core/shared-sites.js';

/*
 * WHICH NAME A SHARE LINK'S GUEST MAY OPEN (Tynn #1261). Deny by default: only a site the host's own registry places in a
 * workspace the link shares, and only while the front door answers that name with that site. Never the name's shape.
 */

const site = (id: string, host: string, workspaceId: string, port: number | null, state = 'running'): SiteFact => ({ id, name: host.replace(/\.gen$/, ''), host, workspaceId, port, state });
const SITES: readonly SiteFact[] = [
    site('s1', 'tracker.gen', 'shared', 4101),
    site('s2', 'docs.gen', 'shared', 4102, 'external'),
    site('s3', 'payroll.gen', 'other', 4103),
    site('s4', 'asleep.gen', 'shared', 4104, 'stopped'),
];
const up = (sites: readonly SiteFact[]): RouteFact[] => sites.filter((s) => s.state === 'running' || s.state === 'external').map((s) => ({ host: s.host, target: `127.0.0.1:${s.port}` }));
/** Everything else the front door answers (hosting-compose.ts `routes`): Genie's own names, none of them a workspace's site. */
const GENIES_OWN: readonly RouteFact[] = [
    { host: 'websockets.gen', target: '127.0.0.1:6001' },
    { host: 'mail.gen', target: '127.0.0.1:8025' },
    { host: 'shared.mail.gen', target: '127.0.0.1:8026' },
    { host: 'board.apps.gen', target: '127.0.0.1:7100' },
    { host: 'preview-board.apps.gen', target: '127.0.0.1:7101' },
];
const ROUTES = [...up(SITES), ...GENIES_OWN];
const ask = (host: string, workspaceId: string | null, over: { sites?: readonly SiteFact[]; routes?: readonly RouteFact[] } = {}) => guestSiteRefusal({ host, workspaceId, hostName: 'studio', sites: over.sites ?? SITES, routes: over.routes ?? ROUTES });

describe('a link to one workspace', () => {
    it('opens that workspace’s running sites, an external one too, however the name is written', () => {
        expect([ask('tracker.gen', 'shared'), ask('docs.gen', 'shared'), ask('TRACKER.gen', 'shared')]).toEqual([null, null, null]);
    });

    it('is refused another workspace’s site, and the words are those of a name nobody has', () => {
        expect(ask('payroll.gen', 'shared')).toBe('payroll.gen is not a site of the workspace this link shares');
        expect(ask('nobody.gen', 'shared')).toBe('nobody.gen is not a site of the workspace this link shares');
    });

    it('is refused every name of Genie’s own that the front door answers, the one with the workspace’s name in it too', () => {
        const said = GENIES_OWN.map((r) => ask(r.host, 'shared'));
        expect(said).toEqual(GENIES_OWN.map((r) => `${r.host} is not a site of the workspace this link shares`));
    });

    it('a site of its own that is not up is said to be so', () => {
        expect(ask('asleep.gen', 'shared')).toBe('asleep.gen is not running on studio; its owner can start it there');
    });

    it('a name the front door answers with something other than its site is refused', () => {
        const routes = [{ host: 'tracker.gen', target: '127.0.0.1:8025' }];
        expect(ask('tracker.gen', 'shared', { routes })).toBe('tracker.gen is not a site of the workspace this link shares');
        expect(ask('tracker.gen', 'shared', { routes: [...up(SITES), ...routes] })).toBe('tracker.gen is not a site of the workspace this link shares');
    });

    it('two workspaces with one name: the other workspace’s answer is not given', () => {
        const twice = [...SITES, site('s5', 'tracker.gen', 'other', 4105)];
        expect(ask('tracker.gen', 'shared', { sites: twice, routes: up(twice) })).toBe('tracker.gen is not a site of the workspace this link shares');
    });
});

describe('who has the whole workstation’s sites', () => {
    it('the owner, and a link with control of all of it; not one to a workspace, not one that only reads', () => {
        expect(controlsWhole({ isOwner: true, workspaceId: null, readonly: false })).toBe(true);
        expect(controlsWhole({ isOwner: false, workspaceId: null, readonly: false })).toBe(true);
        expect(controlsWhole({ isOwner: false, workspaceId: 'shared', readonly: false })).toBe(false);
        expect(controlsWhole({ isOwner: false, workspaceId: null, readonly: true })).toBe(false);
    });
});

describe('the registry asked for every workspace', () => {
    it('answers every workspace’s site', () => {
        expect([ask('tracker.gen', null), ask('payroll.gen', null)]).toEqual([null, null]);
    });

    it('and none of Genie’s own names', () => {
        const said = [...GENIES_OWN.map((r) => r.host), 'nobody.gen'].map((h) => ask(h, null));
        expect(said).toEqual([...GENIES_OWN.map((r) => r.host), 'nobody.gen'].map((h) => `${h} is not a site of a workspace on studio`));
    });
});

describe('the sites a guest is shown', () => {
    const list = (workspaceId: string | null, refusal: string | null = null) => sharedSites({ workspaceId, sites: SITES, routes: ROUTES, refusal });

    it('one workspace’s own, each saying whether it opens now; never a port, a folder or a command', () => {
        expect(list('shared')).toEqual([
            { id: 's1', name: 'tracker', host: 'tracker.gen', workspaceId: 'shared', state: 'running', open: true },
            { id: 's2', name: 'docs', host: 'docs.gen', workspaceId: 'shared', state: 'external', open: true },
            { id: 's4', name: 'asleep', host: 'asleep.gen', workspaceId: 'shared', state: 'stopped', open: false },
        ]);
    });

    it('every workspace’s for the whole workstation; none opens while the person may open none', () => {
        expect(list(null).map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4']);
        const none = list('shared', 'wren has read-only access to studio');
        expect(none.map((s) => s.open)).toEqual([false, false, false]);
    });
});

describe('the words the browser shows', () => {
    it('the host’s own reason, with the site’s name', () => {
        expect(siteRefusalWords({ host: 'payroll.gen', machine: 'studio', reason: 'payroll.gen is not a site of the workspace this link shares' }))
            .toBe('payroll.gen did not open: payroll.gen is not a site of the workspace this link shares.');
    });

    it('a host up to beta.69: its words stay, and the machine to update is named', () => {
        expect(siteRefusalWords({ host: 'tracker.gen', machine: 'studio', reason: OLD_HOST_REFUSAL }))
            .toBe("tracker.gen did not open: only the owner's own control link may browse this workstation's sites. The Genie on studio needs the update.");
    });

    it('a reason from another machine is text of a sensible length: no control characters, no wall of it', () => {
        const words = siteRefusalWords({ host: 'a.gen', machine: 'studio', reason: `one\u0000\u001b[31m\r\n two ${'x'.repeat(5_000)}` });
        expect(words).toMatch(/^a\.gen did not open: one \[31m two x+…\.$/);
        expect(words.length).toBeLessThan(360);
    });

    it('no reason at all still says that it did not open', () => {
        expect(siteRefusalWords({ host: 'a.gen', machine: 'studio', reason: '  ' })).toBe('a.gen did not open: studio gave no reason.');
    });
});
