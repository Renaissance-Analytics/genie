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
 * TYNN #1103 (review) — ONE notice for opening sites in the person's own browser. Hosting used to say "Paste this block into
 * /etc/hosts yourself", and beside it showed a separate "Trust certificate" line. Genie manages every install and
 * elevation itself, and Set up (runReachSetup) already does both parts in one prompt. So whenever either part is due there
 * is exactly one notice, with one Set up button, and its grey line says which parts are due, in sentence case.
 */

const quiet: FrontDoorStatus = {
    running: true, caddyfile: '/c', hostsPath: '/etc/hosts', resolves: [], hosts: { changed: false, elevated: false },
    authority: { source: 'created', thumbprint: 'AB' }, trusted: true, trustError: null, certificateError: null,
};
const hostsRefused = { changed: false, elevated: false, error: 'Request dismissed', manualBlock: '# >>> genie .gen sites\n127.0.0.1 docs.gen\n# <<< genie .gen sites' } as const;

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
const lines = () => [...host!.querySelectorAll('[data-frontdoor-line]')].map((l) => l.getAttribute('data-frontdoor-line'));
const notice = () => host!.querySelector('[data-frontdoor-line="set-up"]');
const due = () => [...host!.querySelectorAll('[data-frontdoor-line="set-up"] [data-setup-due]')].map((d) => d.textContent ?? '');
const sentenceCase = (s: string) => /^[A-Z]/.test(s);

describe('the one Set up notice', () => {
    it('both parts due: ONE notice (no separate Trust certificate line), one Set up button that runs the whole setup', () => {
        const sent = mount({ ...quiet, trusted: false, hosts: hostsRefused });
        expect(lines()).toEqual(['set-up']);
        expect(host!.textContent).not.toMatch(/Trust certificate/);
        const buttons = [...notice()!.querySelectorAll('button')];
        expect(buttons.map((b) => b.textContent?.trim())).toEqual(['Set up']);
        act(() => { (buttons[0] as HTMLButtonElement).click(); });
        expect(sent).toEqual([{ kind: 'hosting.setUpReach' }]);
    });

    it('its words cover both parts; no paste block, no file path, nothing to do by hand', () => {
        mount({ ...quiet, trusted: false, hosts: hostsRefused });
        const text = notice()!.textContent ?? '';
        expect(text).toMatch(/work in Genie’s browser/);
        expect(notice()!.querySelector('[data-manual-block], pre')).toBeNull();
        expect(text).not.toMatch(/paste|yourself|\/etc\/hosts|127\.0\.0\.1/i);
    });

    it('the grey line says which parts are due, in sentence case: both', () => {
        mount({ ...quiet, trusted: false, hosts: hostsRefused });
        const d = due();
        expect(d.join(' ')).toMatch(/certificate/i);
        expect(d.join(' ')).toMatch(/hosts file/i);
        expect(d.join(' ')).toMatch(/Request dismissed/);
        expect(d.every(sentenceCase)).toBe(true);
    });

    it('only the certificate due: the same single notice, its due line names only the certificate', () => {
        const sent = mount({ ...quiet, trusted: false });
        expect(lines()).toEqual(['set-up']);
        expect(due().join(' ')).toMatch(/certificate/i);
        expect(due().join(' ')).not.toMatch(/hosts file/i);
        act(() => { (notice()!.querySelector('button') as HTMLButtonElement).click(); });
        expect(sent).toEqual([{ kind: 'hosting.setUpReach' }]);
    });

    it('a failed trust says why, in sentence case, in the same notice', () => {
        mount({ ...quiet, trusted: false, trustError: 'genie could not install its certificate into the trust store: exit 0x80070005' });
        expect(lines()).toEqual(['set-up']);
        expect(due().join(' ')).toMatch(/exit 0x80070005/);
        expect(due().every(sentenceCase)).toBe(true);
    });

    it('only the hosts file due: its due line names only the hosts file, with the reason in sentence case', () => {
        mount({ ...quiet, hosts: { ...hostsRefused, error: 'waiting for your approval in the Deck' } });
        expect(lines()).toEqual(['set-up']);
        expect(due().join(' ')).toMatch(/hosts file/i);
        expect(due().join(' ')).not.toMatch(/certificate/i);
        expect(due().join(' ')).toMatch(/Waiting for your approval in the Deck/);
        expect(due().every(sentenceCase)).toBe(true);
    });

    it('CONTROL: nothing due (trusted, hosts file fine) → no notice', () => {
        mount(quiet);
        expect(lines()).toEqual([]);
    });

    it('CONTROL: trust not read yet (null) and hosts fine → no notice: nothing is claimed', () => {
        mount({ ...quiet, trusted: null });
        expect(lines()).toEqual([]);
    });
});
