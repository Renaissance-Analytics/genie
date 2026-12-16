// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { HostingSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type FeatureAction, type FeatureData, type FrontDoorStatus } from '../src/renderer/features.js';
import { registerAppIcons } from '../src/renderer/icons.js';

registerAppIcons();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/**
 * TYNN #1103 (review) — Hosting's hosts-file notice used to say "Paste this block into /etc/hosts yourself". Genie manages
 * every install and elevation itself; the person never edits a system file by hand. Now that "Open in your browser" runs
 * the setup on demand, the notice says the site works in Genie's browser, and its one button runs that same setup.
 */

const declined: FrontDoorStatus = {
    running: true, caddyfile: '/c', hostsPath: '/etc/hosts', resolves: [],
    hosts: { changed: false, elevated: false, error: 'Request dismissed', manualBlock: '# >>> genie .gen sites\n127.0.0.1 docs.gen\n# <<< genie .gen sites' },
    authority: { source: 'created', thumbprint: 'AB' }, trusted: true, trustError: null, certificateError: null,
};

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => { act(() => root?.unmount()); host?.remove(); root = null; host = null; });

function mount(frontDoor: FrontDoorStatus): FeatureAction[] {
    const sent: FeatureAction[] = [];
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    act(() => root!.render(<HostingSurface data={{ ...EMPTY_FEATURES, hosting: { sites: [], processes: [], adding: null, frontDoor } } as FeatureData} onAction={(a) => { sent.push(a); }} onNavigate={() => {}} />));
    return sent;
}

describe('the hosts-file notice', () => {
    it('one line: the sites work in Genie’s browser; no paste block, no file path, nothing to do by hand', () => {
        mount(declined);
        const line = host!.querySelector('[data-frontdoor-line="hosts"]')!;
        expect(line).not.toBeNull();
        expect(line.textContent).toMatch(/works? in Genie’s browser/);
        expect(line.querySelector('[data-manual-block], pre')).toBeNull();
        expect(line.textContent).not.toMatch(/paste|yourself|\/etc\/hosts|127\.0\.0\.1/i);
    });

    it('its one button runs the setup (the same as Open in your browser), not a bare hosts retry', () => {
        const sent = mount(declined);
        const buttons = [...host!.querySelectorAll('[data-frontdoor-line="hosts"] button')];
        expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Set up']);
        act(() => { (buttons[0] as HTMLButtonElement).click(); });
        expect(sent).toEqual([{ kind: 'hosting.setUpReach' }]);
    });

    it('CONTROL: hosts file fine → no notice', () => {
        mount({ ...declined, hosts: { changed: false, elevated: false } });
        expect(host!.querySelector('[data-frontdoor-line="hosts"]')).toBeNull();
    });
});
