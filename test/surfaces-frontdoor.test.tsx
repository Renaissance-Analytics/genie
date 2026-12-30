import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { HostingSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureData, type FrontDoorStatus } from '../src/renderer/features.js';

/**
 * THE FRONT DOOR'S LINES IN HOSTING — each a fact with its fix beside it, shown ONLY when true
 * (§4.5's signal rule): a certificate not yet trusted or a declined hosts-file prompt is ONE line, saying the sites work
 * in Genie's browser and offering Set up (Genie's own one prompt for both, never a paste; Tynn #1103); no bundled Caddy
 * says so. All quiet → no line at all, never "everything fine" furniture.
 */

const running: FrontDoorStatus = {
    running: true, caddyfile: '/h/.genie/runtime/caddy/Caddyfile', hostsPath: '/etc/hosts', hosts: { changed: false, elevated: false }, resolves: [],
    authority: { source: 'adopted-v1', thumbprint: '0123456789ABCDEF0123456789ABCDEF01234567' }, trusted: true, trustError: null, certificateError: null,
};
const render = (frontDoor: FrontDoorStatus) =>
    renderToStaticMarkup(<HostingSurface data={{ ...EMPTY_FEATURES, hosting: { sites: [], processes: [], adding: null, frontDoor } } as FeatureData} onAction={() => {}} onNavigate={() => {}} />);
const lines = (html: string) => html.match(/data-frontdoor-line="[a-z-]+"/g) ?? [];

describe('the front door lines', () => {
    it('all quiet: no line at all', () => {
        expect(lines(render(running))).toEqual([]);
    });

    it('not trusted: the one Set up line (Tynn #1103: no separate Trust certificate line)', () => {
        const html = render({ ...running, trusted: false });
        expect(lines(html)).toEqual(['data-frontdoor-line="set-up"']);
        expect(html).toMatch(/Set up/);
        expect(html).not.toMatch(/Trust certificate/);
        expect(html).toMatch(/permission once/);
    });

    it('trust not read yet (null): no line — the store has not answered, so there is nothing to claim', () => {
        expect(lines(render({ ...running, trusted: null }))).toEqual([]);
    });

    it('a failed Trust: the Set up line keeps its action and says why it failed', () => {
        const html = render({ ...running, trusted: false, trustError: 'Genie could not install its certificate into the trust store: certutil -addstore -f Root C:/g/ca.crt: the elevated run failed (exit 0x80070005)' });
        expect(lines(html)).toEqual(['data-frontdoor-line="set-up"']);
        expect(html).toMatch(/exit 0x80070005/);
        expect(html).toMatch(/Set up/);
    });

    it('a leaf that could not be issued: its own line with the reason', () => {
        const html = render({ ...running, certificateError: 'Genie could not issue the certificate for docs.gen: EACCES' });
        expect(lines(html)).toEqual(['data-frontdoor-line="certificate"']);
        expect(html).toMatch(/could not issue the certificate for docs\.gen: EACCES/);
    });

    it('a declined hosts-file prompt: the sites work in Genie’s browser, and Set up runs the setup — no block to paste by hand', () => {
        const html = render({ ...running, hosts: { changed: false, elevated: false, error: 'Request dismissed', manualBlock: '# >>> genie .gen sites — managed, do not edit between the markers\n127.0.0.1 docs.gen\n# <<< genie .gen sites' } });
        expect(lines(html)).toEqual(['data-frontdoor-line="set-up"']);
        expect(html).toMatch(/Request dismissed/);
        expect(html).toMatch(/in Genie’s browser/);
        expect(html).not.toContain('data-manual-block');
        expect(html).not.toMatch(/127\.0\.0\.1 docs\.gen|\/etc\/hosts|[Pp]aste/);
        expect(html).toMatch(/Set up/);
    });

    it(':443 held by another process: the reason naming the holder, and Try again — not the "off" line with nothing to click', () => {
        const html = render({ running: false, reason: 'another process holds :443 (nginx); https://<name>.gen in external browsers is off until it lets go — the in-app browser still works', blocked: { port: 443, holder: 'nginx' } });
        expect(lines(html)).toEqual(['data-frontdoor-line="blocked"']);
        expect(html).toMatch(/another process holds :443 \(nginx\)/);
        expect(html.match(/Try again/g) ?? []).toHaveLength(1);
        expect(html).not.toMatch(/Trust certificate|Set up/);
    });

    it('a part of Genie is missing: the sentence stands alone, and where it looked is in closed details (Tynn #1648)', () => {
        const html = render({ running: false, reason: 'A part is missing.', detail: 'There is no Caddy at /opt/caddy' });
        expect(lines(html)).toEqual(['data-frontdoor-line="off"']);
        expect(html).toMatch(/A part is missing[.]<[^]*<details(?![^>]* open)[^>]*><summary[^>]*>Details<[^]*There is no Caddy at [/]opt[/]caddy<[^]*<[/]details>/);
    });

    it('no bundled Caddy: the reason, and nothing to click', () => {
        const html = render({ running: false, reason: 'A part of Genie is missing on this machine: no site opens in your own browser, and sites made of files or PHP do not start. Sites with a dev server still open in Genie’s browser.' });
        expect(lines(html)).toEqual(['data-frontdoor-line="off"']);
        expect(html).toMatch(/A part of Genie is missing on this machine/); expect(html).not.toMatch(/Caddy|<details/);
        expect(html).not.toMatch(/Trust certificate|Set up|Try again/);
    });
});
