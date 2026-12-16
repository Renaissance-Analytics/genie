// @vitest-environment happy-dom
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tooOldReason, type TynnTooOld } from '../src/core/tynn-too-old.js';
import type { TynnUpdateControls, TynnUpdateSignal } from '../src/core/tynn-update-notice.js';
import { RemoteAccess, TynnBlock } from '../src/renderer/components/FeatureSurfaces.js';
import { TynnTab } from '../src/renderer/components/TynnTab.js';
import { TynnTooOldContext, TynnTooOldNotice } from '../src/renderer/components/TynnTooOldNotice.js';
import type { FeatureData, RemoteSection } from '../src/renderer/features.js';

/*
 * GENIE TOO OLD FOR TYNN, SHOWN (Tynn #1106). Wherever Tynn surfaces (Settings → Tynn, the Tynn tab, Remote access), one
 * notice: Genie must update, the oldest Genie Tynn takes when Tynn named it, and ONE button that runs Genie's own update
 * (check, download, restart to install: GC-1's button, tynn-update-notice.ts). Never a download link, never "unreachable".
 */

const TOO_OLD: TynnTooOld = { minGenie: '2.0.0-beta.69', reason: tooOldReason('2.0.0-beta.69') };
const signal = (over: Partial<TynnUpdateSignal> = {}): TynnUpdateSignal => ({ phase: 'idle', version: null, percent: null, error: null, ...over });
const controls = (state: TynnUpdateSignal | null): TynnUpdateControls & { calls: string[] } => {
    const calls: string[] = [];
    return { calls, state, check: () => { calls.push('check'); }, download: () => { calls.push('download'); }, install: () => { calls.push('install'); }, openLauncher: () => { calls.push('launcher'); } };
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; host = document.createElement('div'); document.body.appendChild(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
const render = async (el: ReactElement) => { await act(async () => { root.render(el); }); await act(async () => { await Promise.resolve(); }); };
const within = (el: ReactElement, tooOld: TynnTooOld | null, updates: TynnUpdateControls | null) => (
    <TynnTooOldContext.Provider value={{ tooOld, updates }}>{el}</TynnTooOldContext.Provider>
);

describe('the notice', () => {
    it('says Genie must update, names the minimum version, and its button checks for the update', async () => {
        const c = controls(null);
        await render(<TynnTooOldNotice tooOld={TOO_OLD} updates={c} />);
        const notice = host.querySelector('[data-tynn-too-old]');
        expect(notice).not.toBeNull();
        expect(notice!.querySelector('h2, h3')?.textContent).toBe('Update Genie to use Tynn');
        expect(notice!.querySelector('[data-tynn-too-old-min]')?.textContent).toContain('2.0.0-beta.69');
        expect(notice!.textContent).not.toMatch(/reach/i);
        const button = notice!.querySelector('button[data-tynn-update]') as HTMLButtonElement;
        expect(button.textContent).toContain('Check for a Genie update');
        await act(async () => { button.click(); });
        expect(c.calls).toEqual(['check']);
        // Genie's own updater: never a link to download anything.
        expect(notice!.querySelector('a')).toBeNull();
    });

    it('no minimum named: no version line, still the button', async () => {
        await render(<TynnTooOldNotice tooOld={{ minGenie: null, reason: tooOldReason(null) }} updates={controls(null)} />);
        expect(host.querySelector('[data-tynn-too-old-min]')).toBeNull();
        expect(host.querySelector('button[data-tynn-update]')).not.toBeNull();
    });

    it('an update downloaded: restart to install it', async () => {
        const c = controls(signal({ phase: 'downloaded', version: '2.0.0-beta.69' }));
        await render(<TynnTooOldNotice tooOld={TOO_OLD} updates={c} />);
        const button = host.querySelector('button[data-tynn-update]') as HTMLButtonElement;
        expect(button.textContent).toContain('Restart to install Genie 2.0.0-beta.69');
        await act(async () => { button.click(); });
        expect(c.calls).toEqual(['install']);
    });
});

describe('the Tynn tab', () => {
    const tynn = () => ({ page: vi.fn(async () => ({ ok: false as const, state: 'signed-out' as const, reason: 'Sign in to Tynn' })), board: vi.fn(async () => ({ ok: false as const, state: 'signed-out' as const, reason: 'Sign in to Tynn' })) });

    it('too old: the notice in place of the page, and no page is asked for', async () => {
        const h = tynn();
        await render(within(<TynnTab workspaceId="w1" host={h as never} />, TOO_OLD, controls(null)));
        expect(host.querySelector('[data-tynn-tab] [data-tynn-too-old]')).not.toBeNull();
        expect(host.textContent).not.toContain('Sign in to Tynn');
        expect(h.page).not.toHaveBeenCalled();
        expect(h.board).not.toHaveBeenCalled();
    });

    it('CONTROL: not too old, the page as before', async () => {
        const h = tynn();
        await render(within(<TynnTab workspaceId="w1" host={h as never} />, null, controls(null)));
        expect(host.querySelector('[data-tynn-too-old]')).toBeNull();
    });
});

describe('Settings → Tynn (the sign-in)', () => {
    const integrations = (tooOld: TynnTooOld | null) => ({
        tynnSignedIn: false,
        tynn: { host: 'https://tynn.ai', user: null, signInUrl: null, message: null, tooOld },
        github: {}, gated: [], lastSync: null, mcp: { url: null, verified: null },
    }) as unknown as FeatureData['integrations'];

    it('too old: the notice, and no sign-in that cannot work', async () => {
        await render(within(<TynnBlock integrations={integrations(TOO_OLD)} onAction={() => {}} />, TOO_OLD, controls(null)));
        expect(host.querySelector('[data-tynn-sign-in] [data-tynn-too-old]')).not.toBeNull();
        expect(host.querySelector('[data-action="tynn-sign-in"]')).toBeNull();
    });

    it('CONTROL: not too old, the sign-in as before', async () => {
        await render(within(<TynnBlock integrations={integrations(null)} onAction={() => {}} />, null, controls(null)));
        expect(host.querySelector('[data-tynn-too-old]')).toBeNull();
        expect(host.querySelector('[data-action="tynn-sign-in"]')).not.toBeNull();
    });
});

describe('Remote access', () => {
    const base: RemoteSection = { host: 'alphar', url: 'wss://alphar.tail.ts.net:7421/genie', unavailable: null, locked: false, pin: null, devices: [], connections: [], enabled: true, firewall: false };

    it('not registered because Genie is too old: the notice, not "Not registered" or "unreachable"', async () => {
        const remote = { ...base, tynnWorkstation: { registered: false as const, reason: TOO_OLD.reason, role: null } };
        await render(within(<RemoteAccess remote={remote} workspaces={[]} onAction={() => {}} />, TOO_OLD, controls(null)));
        const row = host.querySelector('[data-tynn-workstation]')!;
        expect(row.querySelector('[data-tynn-too-old]')).not.toBeNull();
        expect(row.textContent).not.toMatch(/Not registered|reach/i);
    });

    it('registered, the relay refused as too old: the notice, not "Not reachable through Tynn"', async () => {
        const remote = { ...base, tynnWorkstation: { registered: true as const, host: 'https://tynn.ai', workstationId: 'ws_me', relay: { state: 'unavailable' as const, reason: TOO_OLD.reason }, role: 'pilot' as const } };
        await render(within(<RemoteAccess remote={remote as never} workspaces={[]} onAction={() => {}} />, TOO_OLD, controls(null)));
        const row = host.querySelector('[data-tynn-workstation]')!;
        expect(row.querySelector('[data-tynn-too-old]')).not.toBeNull();
        expect(row.textContent).not.toMatch(/Not reachable|reach/i);
    });

    it('CONTROL: an ordinary relay failure still says what it is', async () => {
        const remote = { ...base, tynnWorkstation: { registered: true as const, host: 'https://tynn.ai', workstationId: 'ws_me', relay: { state: 'unavailable' as const, reason: 'Tynn could not be reached (offline)' }, role: 'pilot' as const } };
        await render(within(<RemoteAccess remote={remote as never} workspaces={[]} onAction={() => {}} />, null, controls(null)));
        expect(host.querySelector('[data-tynn-too-old]')).toBeNull();
        expect(host.querySelector('[data-tynn-relay]')?.textContent).toContain('Not reachable through Tynn: Tynn could not be reached (offline)');
    });
});
