import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { machineFeatureSnapshot } from '../src/main/feature-machine.js';
import { RemoteAccessReplica } from '../src/main/remote-access-replica.js';
import type { RemoteAccessStatus } from '../src/main/remote-access-host.js';
import { SettingsSurface } from '../src/renderer/components/FeatureSurfaces.js';
import { EMPTY_FEATURES, type RemoteSection } from '../src/renderer/features.js';

/*
 * REMOTE ACCESS ON A CLOUD WORKSTATION (Tynn #1567). It is reached through Tynn whatever its settings say, so its page says that,
 * and offers no switch: turned off there, nobody could turn it on again. Its own setting stays off, as on every new machine.
 */
const status = (over: Partial<RemoteAccessStatus> = {}): RemoteAccessStatus => ({ host: 'studio', url: null, unavailable: null, locked: false, pin: null, devices: [], connections: [], pairRequests: [], ...over });

async function drawn(from: RemoteAccessStatus, setting: boolean): Promise<RemoteSection> {
    const replica = new RemoteAccessReplica('studio', async () => from);
    await replica.refresh();
    return machineFeatureSnapshot({
        remote: replica, pairing: replica.pairing, pluginsDir: '', catalogDefinitions: () => [], settings: { snapshot: () => ({ remote_access: setting }) }, plugins: { list: () => [] }, integrations: () => ({}),
    } as never, {} as never, {}).remote as RemoteSection;
}
const page = (remote: RemoteSection) => renderToStaticMarkup(<SettingsSurface data={{ ...EMPTY_FEATURES, settings: { values: {} }, remote }} onAction={() => {}} onNavigate={() => {}} section="remote" workspaces={[]} />);
const SWITCH = 'Let your other machines reach this Genie';

describe('remote access on a cloud workstation', () => {
    it('is on although the setting there is off', async () => {
        expect(await drawn(status({ alwaysOn: true }), false)).toMatchObject({ enabled: true, alwaysOn: true });
    });
    it('a person’s computer: as the setting says, and nothing about always', async () => {
        for (const on of [true, false]) {
            const remote = await drawn(status(), on);
            expect(remote.enabled).toBe(on);
            expect(remote).not.toHaveProperty('alwaysOn');
            expect(page(remote)).toContain(SWITCH);
            expect(page(remote)).not.toContain('data-remote-always-on');
        }
    });
    it('its page says it is on and stays on, with no switch, no Restart and nothing about the tailnet', async () => {
        const html = page({
            ...await drawn(status({ alwaysOn: true, neverLocks: true }), false), firewall: true,
            tynnWorkstation: { registered: true, host: 'https://tynn.example', workstationId: '01kz8m7q2v4x6b8d0f1h3j5n7p', relay: { state: 'reachable', relay: 'wss://relay.example' } },
            tailscale: { state: 'running' } as never,
        });
        expect(html).toContain('Remote access is always on here: studio runs in the cloud and is only reached through Tynn. It cannot be turned off.');
        expect(html).toContain('Reachable through the Tynn relay (relay.example).');
        for (const not of [SWITCH, 'Remote access is off', 'remote-restart', 'tailnet', 'Tailscale', 'Nothing is listening', 'Paired devices', 'irewall']) expect(html).not.toContain(not);
        expect(html).toContain('Connected now');
    });
    it('not on the relay yet: it is connecting, never “turn it on”', async () => {
        const html = page({ ...await drawn(status({ alwaysOn: true }), false), tynnWorkstation: { registered: true, host: 'https://tynn.example', workstationId: 'w', relay: { state: 'off' } } });
        expect(html).toContain('Connecting to the Tynn relay…');
        expect(html).not.toContain('Turn on remote access');
    });
    it('locked in Tynn: it says that nothing can reach it', async () => {
        const html = page(await drawn(status({ alwaysOn: true, machineLock: { tynn: 'tynn.example', url: 'https://tynn.example/w', signedOut: false } as never }), false));
        expect(html).toContain('but nothing can reach studio while it is locked');
    });
    it('genie-host says so of the machine it was given to be, and of no other', () => {
        expect(readFileSync('src/main/genie-host.ts', 'utf8')).toMatch(/\n {4}if \(managed\) remoteAccessHost\.remote\.setAlwaysOn\(\);/);
    });
});
