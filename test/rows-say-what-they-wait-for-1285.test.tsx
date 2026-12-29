// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it } from 'vitest';
import { pressOfFeature } from '../src/core/feature-press.js';
import { HostingSurface, ToolchainSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { hostSays } from '../src/renderer/components/HostButton.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData } from '../src/renderer/features.js';

/** EACH ROW SAYS IN ITS OWN LINE WHAT ONE OF ITS BUTTONS WAITS FOR (Tynn #1285), in a window where nobody pressed: and with it nothing is added beside that line. */
const playwright = (ready: boolean, latest: string | null) => ({ browsersPath: '/data/browsers', totalBytes: 1, sets: [{ version: '1.61.0', ready, browsers: ['chromium'] }], stable: '1.61.0', latest, optional: ['firefox'] });
const page = (selected: string, more: object) => () => renderToStaticMarkup(<ToolchainSurface selected={selected} onNavigate={() => {}} onAction={() => {}} data={{ ...EMPTY_FEATURES, toolchain: { tools: [], checkedAt: 1, ...more } } as unknown as FeatureData} />);
const node = { node: { managed: [{ version: '24.1.0', dir: '/t/24.1.0' }, { version: '22.1.0', dir: '/t/22.1.0' }], system: null, available: [] }, defaults: { node: '24.1.0' } };
const path = (applied: boolean) => page('node', { ...node, machinePath: { applied, where: ['/h/.profile'], entries: ['/t/bin'], targets: ['/h/.profile'] } });
const pg = { id: 'svc_pg', engine: 'postgres', version: '17', scope: { kind: 'dedicated', workspaceId: 'w' }, publishedPort: 54301, credentials: {}, active: true };
const off = { running: false, reason: 'off' };
const hosting = (tab: 'sites' | 'services', more: object, services: object | null = null) => () => renderToStaticMarkup(<HostingSurface tab={tab} onNavigate={() => {}} onAction={() => {}} data={{ ...EMPTY_FEATURES, hosting: { sites: [], processes: [], adding: null, frontDoor: off, ...more }, services } as unknown as FeatureData} />);
const engines = (status: string, docker: object | null) => hosting('services', {}, { instances: [{ instance: pg, status, note: null }], adding: null, updating: null, docker });
const front = { running: true, caddyfile: '/c', hostsPath: '/etc/hosts', resolves: [], hosts: { changed: false, elevated: false }, authority: { source: 'created', thumbprint: 'AB' }, trusted: false, trustError: null, certificateError: null };

const ROWS: Record<string, [draw: () => string, row: string, action: object]> = {
    'the system’s own': [page('node', node), '[data-node-system-row]', { kind: 'toolchain.setDefault', lang: 'node', version: null }],
    'browsers that are gone': [page('playwright', { playwright: playwright(false, null) }), '[data-playwright-version]', { kind: 'toolchain.installPlaywright', version: '1.61.0', browsers: ['chromium'], consent: true }],
    'newer browsers': [page('playwright', { playwright: playwright(true, '1.62.1') }), '[data-playwright-version]', { kind: 'toolchain.installPlaywright', version: '1.62.1', browsers: ['chromium'], consent: true }],
    'another browser': [page('playwright', { playwright: playwright(true, null) }), '[data-playwright-browsers]', { kind: 'toolchain.installPlaywright', version: '1.61.0', browsers: ['firefox'], consent: true }],
    'the PATH, on': [path(false), '[data-machine-path]', { kind: 'toolchain.machinePath', apply: true, consent: true }],
    'the PATH, off': [path(true), '[data-machine-path]', { kind: 'toolchain.machinePath', apply: false }],
    'the front door': [hosting('sites', { frontDoor: { ...off, reason: 'Port 443 is taken', blocked: true } }), '[data-frontdoor-line="blocked"]', { kind: 'hosting.retryFrontDoor' }],
    'sites in the own browser': [hosting('sites', { frontDoor: front }), '[data-frontdoor-line="set-up"]', { kind: 'hosting.setUpReach' }],
    'Docker': [engines('docker-not-running', { state: 'down', why: 'failed', canStart: true, reason: 'it did not answer' }), '[data-services-docker]', { kind: 'services.startDocker' }],
    'a service': [engines('running', null), '[data-service]', { kind: 'services.stop', serviceId: 'svc_pg' }],
    'a site': [hosting('sites', { sites: [{ id: 's1', host: 'docs.gen', url: 'https://docs.gen', enabled: true, state: 'running', problem: null, port: 5173, workspaceId: 'w' }] }), '[data-site]', { kind: 'hosting.removeSite', siteId: 's1' }],
};
const drawn = (html: string) => { const box = document.createElement('div'); box.innerHTML = html; return box; };
afterEach(() => { hostSays({ featuresAtWork: [] }); });

describe.each(Object.keys(ROWS))('%s', (name) => {
    const [draw, row, action] = ROWS[name]!;
    it('says it in its line, once, and what stood there keeps its room', () => {
        const before = drawn(draw()); expect(before.querySelector(row)).not.toBeNull(); expect(before.querySelector('[data-work-held]')).toBeNull();
        hostSays({ featuresAtWork: [{ ...pressOfFeature(action as FeatureAction), waits: 'the Node install', back: true }] });
        const now = drawn(draw()), said = [...now.querySelectorAll('[data-work-held]')];
        // The PATH's card is there twice, above the tools and in the open panel, and one of the two is shown: each says it once, and nothing else does.
        const rows = [...now.querySelectorAll(row)];
        expect(rows.map((one) => [...one.querySelectorAll('[data-work-held]')].map((words) => words.textContent))).toEqual(rows.map(() => ['Waits for the Node install']));
        expect(said).toHaveLength(rows.length);
        const line = said[0]!.parentElement!, index = [...now.querySelectorAll('[data-held-line]')].indexOf(line);
        expect(line.querySelector('.invisible')!.innerHTML).toBe(before.querySelectorAll('[data-held-line]')[index]!.innerHTML);
        expect(now.querySelector('[data-held-own-line]')).toBeNull();
    });
});

describe('a version', () => {
    const update = { managed: [{ version: '24.1.0', dir: '/t/24.1.0' }, { version: '22.1.0', dir: '/t/22.1.0' }], system: null, available: [{ version: '24.1.1', installed: false }, { version: '22.1.1', installed: false }] };
    const row = '[data-node-version="22.1.0"]', draw = page('node', { node: update, defaults: { node: '24.1.0' } });
    it.each([
        ['made the default', { kind: 'toolchain.setDefault', lang: 'node', version: '22.1.0' }],
        ['updated', { kind: 'toolchain.installNode', version: '22.1.1', consent: true, replaces: '22.1.0' }],
        ['removed', { kind: 'toolchain.removeNode', version: '22.1.0' }],
    ])('%s: its words lie over all that stands after the number, once', (_name, action) => {
        const before = drawn(draw()); expect(before.querySelector(`${row} [data-row-end]`)!.className).toBe('contents');
        hostSays({ featuresAtWork: [{ ...pressOfFeature(action as FeatureAction), waits: 'the Node install', back: true }] });
        const now = drawn(draw()), said = [...now.querySelectorAll('[data-work-held]')];
        expect(said.map((one) => [one.textContent, one.closest(row) !== null])).toEqual([['Waits for the Node install', true]]);
        expect(now.querySelector(`${row} [data-row-end]`)!.className).toBe('invisible contents');
    });
});

describe('the default of a language', () => {
    const choose = (version: string | null) => ({ kind: 'toolchain.setDefault', lang: 'node', version }) as FeatureAction;
    const waiting = (...versions: Array<string | null>) => hostSays({ featuresAtWork: versions.map((version) => ({ ...pressOfFeature(choose(version)), waits: 'the Node install', back: true })) });
    const three = { node: { ...node.node, managed: [...node.node.managed, { version: '20.1.0', dir: '/t/20.1.0' }] }, defaults: node.defaults };
    /** The rows in which something is found, by their version. */
    const rowsWith = (now: HTMLElement, what: string) => [...now.querySelectorAll(what)].map((one) => { const row = one.closest('li'); return row?.getAttribute('data-node-version') ?? (row?.hasAttribute('data-node-system-row') ? 'system' : 'no row'); });

    it('two are pressed: each of their rows says it, and no other', () => {
        waiting('22.1.0', null);
        expect(rowsWith(drawn(page('node', three)()), '[data-work-held]')).toEqual(['22.1.0', 'system']);
    });
    it.each([['22.1.0', '22.1.0'], [undefined, 'system'], ['18.1.0', 'no row']])('%s could not be made the default: why is said once, at that row, or above them when it is gone', (version, where) => {
        const now = drawn(page('node', { ...three, refusals: [{ tool: 'node-default', ...(version === undefined ? {} : { version }), reason: 'The link could not be made' }] })());
        expect(rowsWith(now, '[data-default-refusal]')).toEqual([where]);
        expect(now.querySelector('[data-default-refusal]')!.textContent).toContain('The link could not be made');
        expect(now.textContent!.split('The link could not be made')).toHaveLength(2);
        expect(now.querySelector('[data-node-version="24.1.0"] [data-is-default]')).not.toBeNull();
    });
    it('and with another tool’s panel open it is still said, above the tools', () => {
        const now = drawn(page('git', { ...three, tools: [{ tool: 'git', installed: '2.51.0', latest: '2.51.0', tone: 'up-to-date' }], refusals: [{ tool: 'node-default', version: '22.1.0', reason: 'The link could not be made' }] })());
        expect(now.querySelector('[data-toolchain-main] [data-tool-refusal="node-default"]')?.textContent).toContain('The link could not be made');
    });
});

describe('the PATH’s card', () => {
    it('is drawn twice while a panel is open, and at every width one of the two is hidden', () => {
        const [above, inPanel, ...more] = [...drawn(path(true)()).querySelectorAll('[data-machine-path]')];
        expect(more).toEqual([]);
        // The cards' side is there from this width on; the one in the panel until then.
        const side = above!.closest('[data-toolchain-main]')!.className, from = /(?:^| )hidden @min-.([0-9]+)px.:block(?: |$)/.exec(side)?.[1];
        const until = /(?:^| )@min-.([0-9]+)px.:hidden(?: |$)/.exec(inPanel!.closest('[data-toolchain-aside-path]')!.className)?.[1];
        expect(from).toMatch(/^[0-9]+$/); expect(until).toBe(from); expect(inPanel!.closest('[data-toolchain-main]')).toBeNull();
    });
});
