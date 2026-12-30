import { readFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { SectionId } from '../src/core/settings-nav.js';
import { hostUpdateOffered, hostUpdatesFromHere } from '../src/core/host-update-offer.js';
import { CAP_UPDATED_ON_TYNN, capability, hostUpdate, remoteOffer, UPDATED_ON_TYNN, type ProtocolOffer } from '../src/core/protocol-version.js';
import type { TynnUpdateControls } from '../src/core/tynn-update-notice.js';
import { ConnectRemote, SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { TynnMismatchNotice } from '../src/renderer/components/TynnMismatchNotice.js';
import { TynnTooOldNotice } from '../src/renderer/components/TynnTooOldNotice.js';
import { UpdateGenieButton } from '../src/renderer/components/UpdateGenieButton.js';
import { EMPTY_FEATURES } from '../src/renderer/features.js';

/*
 * AN UPDATE OF A CLOUD WORKSTATION IS STARTED ON TYNN.AI (Tynn #1567), and is offered nowhere in Genie: not in its owner's
 * window, not in its own. The machine says so of itself in what it offers, so a window knows it before anything else is asked.
 */
const client = remoteOffer('client');
const old = { schema: '2026.01.01', minSchema: '2025.12.02' };
const host = (cloud: boolean, over: Partial<ProtocolOffer> = {}): ProtocolOffer => ({ ...remoteOffer('host', '2.0.0-beta.70', cloud ? [capability(CAP_UPDATED_ON_TYNN, 1)] : []), ...over });
const window = (offer: ProtocolOffer) => {
    const view = hostUpdate(client, offer);
    return { connected: view.compatible, host: 'studio', isOwner: true, workspaceId: null, driving: true, driver: 'you', locked: false, lastRefusal: null, token: null, hostBuild: '2.0.0-beta.70', hostUpdate: view };
};
const BUTTONS = ['data-action="upgrade-host"', 'data-action="update-host"', 'data-action="update-check"', 'data-tynn-update=""', 'data-remote-host-upgrade'];
const none = (html: string) => { for (const b of BUTTONS) expect(html).not.toContain(b); };

describe('the owner’s window of a cloud workstation', () => {
    it('is offered no update of it, be it older or too old to talk to', () => {
        for (const over of [{}, old]) {
            expect(hostUpdateOffered(window(host(true, over)), '2.0.0-beta.71', [])).toBe(false);
            expect(hostUpdatesFromHere(window(host(true, over)))).toBe(false);
            expect(hostUpdateOffered(window(host(false, over)), '2.0.0-beta.71', [])).toBe(true);
            expect(hostUpdatesFromHere(window(host(false, over)))).toBe(true);
        }
        expect(hostUpdatesFromHere({ ...window(host(false)), viewOnly: true })).toBe(false);
    });

    const connect = (cloud: boolean): Parameters<typeof ConnectRemote>[0] => ({ state: window(host(cloud)), remembered: [], onConnect: () => {}, onDisconnect: () => {}, onUpgradeHost: () => {} }) as never;
    const settings = (section: SectionId, cloud: boolean, onTynn = cloud) => renderToStaticMarkup(
        <SettingsSurface data={{ ...EMPTY_FEATURES, settings: { values: {} } }} onAction={() => {}} onNavigate={() => {}} section={section} workspaces={[]} remoteConnect={connect(cloud) as never} update={{ state: null, onCheck: () => {}, onTynn }} />);

    it('has no Upgrade button for it, in the connected bar and on its Remote access page', () => {
        none(renderToStaticMarkup(<ConnectRemote {...connect(true)} />));
        none(settings('remote', true));
        expect(renderToStaticMarkup(<ConnectRemote {...connect(false)} />)).toContain('data-action="upgrade-host"');
        expect(settings('remote', false)).toContain('data-remote-host-upgrade');
    });

    it('its General page says where an update is started, in place of the check', () => {
        const html = settings('general', true);
        none(html);
        expect(html).toContain(UPDATED_ON_TYNN);
        expect(settings('general', false)).toContain('data-action="update-check"');
        expect(settings('general', false)).not.toContain(UPDATED_ON_TYNN);
    });
});

describe('what says that its Genie is too old for Tynn', () => {
    const controls = (onTynn: boolean): TynnUpdateControls => ({ state: null, check: vi.fn(), download: vi.fn(), install: vi.fn(), openLauncher: vi.fn(), ...(onTynn ? { onTynn } : {}) });
    const all: [string, (u: TynnUpdateControls) => ReactElement][] = [
        ['the notice', (u) => <TynnTooOldNotice tooOld={{ minGenie: null } as never} updates={u} />],
        ['the Tynn tab', (u) => <TynnMismatchNotice shown={{ kind: 'update-genie', reason: 'too old' }} updates={u} onRecheck={() => {}} />],
        ['the line of an agent', (u) => <UpdateGenieButton updates={u} />],
    ];
    it.each(all)('%s names tynn.ai and has no update button', (_, draw) => {
        const html = renderToStaticMarkup(draw(controls(true)));
        none(html);
        expect(html).toContain(UPDATED_ON_TYNN);
        expect(renderToStaticMarkup(draw(controls(false)))).toContain('data-tynn-update=""');
        expect(renderToStaticMarkup(draw(controls(false)))).not.toContain(UPDATED_ON_TYNN);
    });
});

describe('the wiring', () => {
    const read = (file: string) => readFileSync(file, 'utf8');
    it('the machine says it of itself, looks for no update, and answers an older window in words', () => {
        const src = read('src/main/genie-host.ts');
        expect(src).toMatch(/managed \? \[capability\(CAP_UPDATED_ON_TYNN, 1\)\] : \[\]/);
        expect(src).toMatch(/managed \? \{ unavailable: UPDATED_ON_TYNN \}/);
        expect(src).toMatch(/managed \? \{ requestUpdate: async \(\) => \(\{ started: false, reason: UPDATED_ON_TYNN \}\) \}/);
    });
    it('the title bar has the host’s menu and its prompt only where an update is started from here', () => {
        expect(read('src/renderer/App.tsx')).toMatch(/hostUpdatesFromHere\(remote\.state\) \? \{\r?\n\s+update:/);
    });
    it('the window itself shows no update of such a machine', () => {
        const src = read('src/renderer/Shell.tsx');
        expect(src).toMatch(/const onTynn = features\.remote\?\.alwaysOn === true;/);
        expect(src).toMatch(/const updateState = readOnly \|\| onTynn \? null : updaterSays;/);
        expect(src.match(/\.\.\.\(onTynn \? \{ onTynn \} : \{\}\)/g)).toHaveLength(3);
    });
});
